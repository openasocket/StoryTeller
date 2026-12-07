'use strict';

// Canonical Crew installer module; standalone personas vendor this file unchanged.
// Let Codex parse/edit TOML: regex replacements can corrupt quoted keys and strings.
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
  parseJsonPlainObject,
  getHomeDir,
} = require('../lib/fs-safe');

const MAX_BYTES = Math.min(1024 * 1024, DEFAULT_MAX_CONFIG_BYTES);
const MAX_SHIM_BYTES = 16 * 1024;
const TIMEOUT_MS = 10000;

const CONTROL_CHAR_RE = /[\r\n\0]/;
const TRAILING_DOT_SPACE_RE = /(?<![.\s])[.\s]+$/;
const UNSAFE_SCRIPT_EXT_RE = /\.(ps1|vbs|js|wsf)$/i;
const CMD_BATCH_EXT_RE = /\.(cmd|bat)$/i;

const HAZARDOUS_CHILD_ENV_VARS = [
  'NODE_OPTIONS',
  'NODE_PATH',
  'NODE_EXTRA_CA_CERTS',
  'ELECTRON_RUN_AS_NODE',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'BASH_ENV',
  'ENV',
  'CDPATH',
  'ZDOTDIR',
];

function scrubChildEnv(env = process.env) {
  const clean = { ...(env || {}) };
  for (const key of HAZARDOUS_CHILD_ENV_VARS) {
    delete clean[key];
  }
  return clean;
}

function readCodexConfigFile(file) {
  assertNoAncestorSymlinks(file, 'Codex config.toml');
  return readRegularFileBounded(file, MAX_BYTES, 'Codex config.toml');
}

function resolveCodexBinary(binary) {
  if (typeof binary !== 'string' || !binary.trim()) {
    throw new Error('Invalid Codex binary path.');
  }
  if (CONTROL_CHAR_RE.test(binary)) {
    throw new Error('Codex binary path contains forbidden control characters.');
  }
  if (TRAILING_DOT_SPACE_RE.test(binary)) {
    throw new Error('Codex binary path must not end with trailing dots or whitespace.');
  }
  if (UNSAFE_SCRIPT_EXT_RE.test(binary)) {
    throw new Error('Refusing unsafe Codex script extension.');
  }

  // npm's Windows shim cannot be executed with shell:false. Resolve the verified
  // Node entry point contained inside the shim's package root, never interpret a
  // batch file or interpolate a shell command.
  if (CMD_BATCH_EXT_RE.test(binary)) {
    assertNoAncestorSymlinks(binary, 'Codex .cmd shim');
    const shimContent = readRegularFileBounded(binary, MAX_SHIM_BYTES, 'Codex .cmd shim');
    const shimDir = path.dirname(binary);
    const jsMatch = shimContent.match(/"(?:%dp0%|%~dp0)[\\/]([^"\r\n]+\.(?:c?js|mjs))"/i);
    let candidate;
    if (jsMatch) {
      const relScript = jsMatch[1].replace(/\\/g, '/');
      if (
        relScript.startsWith('/') ||
        relScript.includes('\0') ||
        relScript.split('/').includes('..')
      ) {
        throw new Error('Codex shim entry point escapes package root.');
      }
      candidate = path.resolve(shimDir, relScript);
    } else {
      candidate = path.join(shimDir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    }

    if (!fs.existsSync(candidate)) {
      throw new Error('Codex npm entry point unavailable.');
    }
    const baseDir = fs.realpathSync(shimDir);
    const resolvedEntry = fs.realpathSync(candidate);
    const rel = path.relative(baseDir, resolvedEntry);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error('Codex shim entry point escapes package root.');
    }
    if (!/\.(?:c?js|mjs)$/i.test(resolvedEntry)) {
      throw new Error('Codex shim entry point must be a .js, .cjs, or .mjs file.');
    }
    const entryStat = fs.statSync(resolvedEntry);
    if (!entryStat.isFile()) {
      throw new Error('Codex shim entry point must be a regular file.');
    }
    return {
      command: process.execPath,
      args: [resolvedEntry, 'app-server'],
    };
  }

  return {
    command: binary,
    args: ['app-server'],
  };
}

function parseMigrationResult(rawStdout) {
  return parseJsonPlainObject(rawStdout, 'Codex app-server migration response');
}

function migrationEdits(config) {
  const legacy = config.features?.multi_agent;
  if (typeof legacy !== 'boolean') return [];
  const features = { ...config.features };
  delete features.multi_agent;
  const edits = [];
  // Explicit modern preferences always win, including an intentional V2 opt-in.
  if (config.agents?.enabled === undefined) {
    if (config.agents) edits.push({ keyPath: 'agents', value: null, mergeStrategy: 'replace' });
    edits.push({ keyPath: 'agents', value: { ...config.agents, enabled: legacy }, mergeStrategy: 'replace' });
    if (!legacy && config.features.multi_agent_v2 === undefined) {
      features.multi_agent_v2 = false;
    }
  }
  // Codex 0.172's nested edits can corrupt a commented inline table. Remove and
  // recreate only the affected table in one batch; retain every other setting.
  // Comments within those migrated tables may be normalized by Codex.
  return [
    { keyPath: 'features', value: null, mergeStrategy: 'replace' },
    ...(Object.keys(features).length ? [{ keyPath: 'features', value: features, mergeStrategy: 'replace' }] : []),
    ...edits,
  ];
}

function migrateCodexConfig({ home, env = process.env, binary, dryRun = false } = {}) {
  if (dryRun) return { changed: false };
  const safeEnv = env || process.env;
  const resolvedHome = home || getHomeDir(safeEnv);
  const codexHome = path.resolve(safeEnv.CODEX_HOME || path.join(resolvedHome, '.codex'));
  const file = path.join(codexHome, 'config.toml');
  let rawConfig;
  try {
    rawConfig = readCodexConfigFile(file);
  } catch (error) {
    if (error && error.code === 'ENOENT') return { changed: false };
    throw error;
  }
  // This is only a cheap skip, never a TOML parser. Escaped quoted keys go to Codex too.
  if (!/multi_agent(?![\w])|\\[uU]/.test(rawConfig)) return { changed: false };
  if (!binary) throw new Error('Install Codex to migrate its legacy subagent config, then retry.');
  // Validate binary fail-closed before spawning the helper process.
  resolveCodexBinary(binary);
  const result = spawnSync(process.execPath, [__filename, '--migrate'], {
    input: JSON.stringify({ binary, codexHome }),
    env: scrubChildEnv(safeEnv),
    encoding: 'utf8',
    timeout: TIMEOUT_MS + 5000,
    maxBuffer: MAX_BYTES,
    shell: false,
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    throw new Error('Codex config migration failed; check the config and update Codex, then retry.');
  }
  return parseMigrationResult(result.stdout);
}

async function migrateWithAppServer({ binary, codexHome }) {
  const file = path.join(codexHome, 'config.toml');
  const original = readCodexConfigFile(file);
  const spawnSpec = resolveCodexBinary(binary);
  const child = spawn(spawnSpec.command, spawnSpec.args, {
    cwd: codexHome,
    env: { ...scrubChildEnv(process.env), CODEX_HOME: codexHome },
    stdio: ['pipe', 'pipe', 'ignore'],
    shell: false,
    windowsHide: true,
  });
  let sequence = 0;
  let buffer = '';
  let receivedBytes = 0;
  const pending = new Map();
  let killTimer;
  const stop = () => {
    // EOF also reaches the native child of npm's Codex launcher. Killing only
    // that launcher can leave an orphaned app-server behind.
    child.stdin.end();
    killTimer ||= setTimeout(() => child.kill('SIGKILL'), 1000);
  };
  child.once('close', () => {
    clearTimeout(killTimer);
    fail(new Error('Codex app-server exited before completing migration.'));
  });
  const fail = (error) => {
    for (const { reject } of pending.values()) reject(error);
    pending.clear();
  };
  const timer = setTimeout(() => { fail(new Error('Codex config migration timed out.')); stop(); }, TIMEOUT_MS);
  process.once('SIGTERM', stop);
  child.on('error', fail);
  child.stdin.on('error', (error) => {
    if (!error || error.code !== 'EPIPE') fail(error);
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    receivedBytes += Buffer.byteLength(chunk);
    if (receivedBytes > 8 * MAX_BYTES) { fail(new Error('Codex config response exceeds limit.')); stop(); return; }
    buffer += chunk;
    let end;
    while ((end = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      try {
        const message = parseJsonPlainObject(line, 'Codex app-server JSON-RPC message');
        const request = pending.get(message.id);
        if (!request) continue;
        pending.delete(message.id);
        if (message.error) request.reject(new Error('Codex rejected configuration migration.'));
        else request.resolve(message.result);
      } catch (error) { fail(error); stop(); }
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
  });
  try {
    await request('initialize', { clientInfo: { name: 'crew_config_migration', version: '1.0.0' } });
    child.stdin.write(JSON.stringify({ method: 'initialized' }) + '\n');
    const { layers } = await request('config/read', { includeLayers: true });
    const user = layers?.find((layer) => layer.name.type === 'user' && layer.name.file === file);
    if (!user || typeof user.version !== 'string') throw new Error('Codex user config layer unavailable.');
    const edits = migrationEdits(user.config);
    if (!edits.length) return { changed: false };
    const current = readCodexConfigFile(file);
    if (original !== current) throw new Error('Codex config changed; retry migration.');
    await request('config/batchWrite', { filePath: file, expectedVersion: user.version, edits });
    return { changed: true };
  } finally {
    clearTimeout(timer);
    process.removeListener('SIGTERM', stop);
    stop();
  }
}

if (require.main === module) {
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    input += chunk;
    if (Buffer.byteLength(input, 'utf8') > MAX_BYTES) process.exit(1);
  });
  process.stdin.on('end', async () => {
    try {
      const payload = parseJsonPlainObject(input, 'Codex migration stdin payload');
      process.stdout.write(JSON.stringify(await migrateWithAppServer(payload)));
    } catch {
      process.exitCode = 1;
    }
  });
}

module.exports = {
  migrateCodexConfig,
  migrateWithAppServer,
  migrationEdits,
  resolveCodexBinary,
  scrubChildEnv,
  parseMigrationResult,
};
