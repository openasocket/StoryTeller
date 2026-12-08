#!/usr/bin/env node
'use strict';

// Cross-platform (Windows, macOS, Linux) hardened, hermetic auto-discovery installer & updater
// for StoryTeller (Narrative Nate; switchable alter-ego: Narrative Nora).
//
// Discovers and updates all 9 compatible AI coding agent harnesses with multi-plugin Crew
// coexistence safety, zero shell interpolation (`shell: false` always, RT-GATE-10 `.cmd` shim
// resolution), hardened TOML merging, fail-closed symlink & bounded-read guards, atomic writes,
// standalone-skill pruning/mirroring, and superseded cache-version pruning:
//   1. Claude Code (`claude`)
//   2. OpenAI Codex (`codex`)
//   3. Grok CLI (`grok`)
//   4. Antigravity CLI (`agy`)
//   5. Gemini CLI (`gemini`)
//   6. GitHub Copilot CLI (`copilot`)
//   7. Pi / Oh My Pi (`pi` / `omp`)
//   8. OpenCode / Kilo Code (`opencode` / `kilo`)
//   9. Cursor (`cursor` / `cursor-agent`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  parseJsonPlainObject,
  writeAtomicNoFollow,
  appendFileNoFollow,
  getHomeDir,
} = require('../lib/fs-safe');
const { migrateCodexConfig } = require('./codex-config');
const { syncCursorHarness, mergeCursorHooksJson } = require('./cursor-sync');
const {
  readSafeDescriptorFile,
  getCrewConfigDir,
  MAX_DESCRIPTOR_BYTES,
} = require('../hooks/ensemble');
const { personaConfigPath } = require('../hooks/lib');
const {
  normalizeToolingMode,
  resolveToolingIntegrationOptions,
} = require('../hooks/tooling');
const {
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
} = require('./antigravity-mode');

const ROOT = path.resolve(__dirname, '..');
const PLUGIN_ID = 'storyteller';
const MAX_PRESENCE_LINE_BYTES = 4096;
const REPO_SLUG = 'openasocket/StoryTeller';
const REPO_URL = 'https://github.com/openasocket/StoryTeller';
const REPO_GIT_URL = 'https://github.com/openasocket/StoryTeller.git';

const SYNC_ITEMS = [
  'AGENTS.md',
  'README.md',
  'CREW_PROTOCOL.md',
  'LICENSE',
  'package.json',
  'plugin.json',
  'crew-persona.json',
  'gemini-extension.json',
  '.claude-plugin',
  '.cursor-plugin',
  'rules',
  '.codex-plugin',
  '.crew',
  '.github',
  '.grok-plugin',
  '.opencode',
  'pi-extension',
  'agents',
  'skills',
  'hooks',
  'lib',
  'assets',
  'favicon.ico',
];

const SAFE_PLUGIN_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const SAFE_PRESERVED_PLUGIN_ID_RE = /^[A-Za-z0-9@][A-Za-z0-9._@/:+-]{0,127}$/;
const SAFE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const SHELL_METACHAR_RE = /[&|;<>^%!`$\r\n\0"'()\t]/;
const BIN_PATH_METACHAR_RE = /[&|;<>^%!`$\r\n\0"'\t]/;
const CMD_SHIM_REJECT_CHAR_RE = /[\r\n\0"%]/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const ASCII_CONTROL_RE = /[\x00-\x1f\x7f]/;
const TRAILING_WIN_DOT_SPACE_RE = /(?<![\s.])[\s.]+$/;
const CMD_BATCH_EXT_RE = /\.(?:cmd|bat)$/i;
const UNSAFE_WIN_SCRIPT_EXT_RE = /\.(?:ps1|vbs|js|jse|wsf|wsh|hta)$/i;
const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);

function stripTrailingWinDotsSpaces(value) {
  return String(value || '').replace(TRAILING_WIN_DOT_SPACE_RE, '');
}

const ALLOWED_HARNESS_IDS = Object.freeze([
  'claude',
  'codex',
  'copilot',
  'grok',
  'antigravity',
  'gemini',
  'pi',
  'opencode',
  'cursor',
]);
const ALLOWED_HARNESS_SET = new Set(ALLOWED_HARNESS_IDS);
const HARNESS_LABELS = Object.freeze({
  claude: 'Claude Code',
  codex: 'OpenAI Codex',
  copilot: 'GitHub Copilot CLI',
  grok: 'Grok CLI',
  antigravity: 'Antigravity CLI',
  gemini: 'Gemini CLI',
  pi: 'Pi / Oh My Pi',
  opencode: 'OpenCode / Kilo',
  cursor: 'Cursor',
});

function parseHarnessList(rawValue, flagName = '--harness') {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    throw new Error(
      `Invalid ${flagName}: expected one or more harness IDs (${ALLOWED_HARNESS_IDS.join(', ')})`
    );
  }
  const parts = rawValue.split(',');
  const parsed = [];
  for (const rawPart of parts) {
    const id = rawPart.trim();
    if (!id) {
      throw new Error(
        `Invalid ${flagName}: empty harness ID in "${rawValue}" (allowed: ${ALLOWED_HARNESS_IDS.join(', ')})`
      );
    }
    if (!ALLOWED_HARNESS_SET.has(id)) {
      throw new Error(
        `Invalid ${flagName}: unknown harness "${id}" (allowed: ${ALLOWED_HARNESS_IDS.join(', ')})`
      );
    }
    if (!parsed.includes(id)) {
      parsed.push(id);
    }
  }
  return parsed;
}

function normalizeSelectedHarnesses(harnesses, flagName = '--harness') {
  if (harnesses === undefined || harnesses === null) return null;
  if (typeof harnesses === 'string') {
    return parseHarnessList(harnesses, flagName);
  }
  if (!Array.isArray(harnesses) || harnesses.length === 0) {
    throw new Error(
      `Invalid ${flagName}: expected a non-empty list of harness IDs (${ALLOWED_HARNESS_IDS.join(', ')})`
    );
  }
  const normalized = [];
  for (const item of harnesses) {
    for (const id of parseHarnessList(item, flagName)) {
      if (!normalized.includes(id)) normalized.push(id);
    }
  }
  return normalized;
}

const DANGEROUS_CHILD_ENV_VARS = [
  'NODE_OPTIONS',
  'NODE_EXTRA_CA_CERTS',
  'NODE_PATH',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'ELECTRON_RUN_AS_NODE',
  'GIT_SSH_COMMAND',
  'GIT_SSH',
  'GIT_CONFIG',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_EXEC_PATH',
  'GIT_EXTERNAL_DIFF',
  'GIT_ASKPASS',
  'SSH_ASKPASS',
  'BASH_ENV',
  'ENV',
  'ZDOTDIR',
];

function assertSafePluginId(value, label = 'pluginId') {
  if (typeof value !== 'string' || value.length === 0 || value.length > 64 || !SAFE_PLUGIN_ID_RE.test(value)) {
    throw new Error(
      `Invalid ${label}: must match ^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$ (1-64 chars), got ${JSON.stringify(String(value).slice(0, 64))}`
    );
  }
  return value;
}

function assertSafeVersion(value, fallback = '0.2.2') {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || !SAFE_VERSION_RE.test(raw) || raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    return fallback;
  }
  return raw;
}

function resolveStopDir(targetPath, candidateStop) {
  if (!candidateStop) return null;
  const resTarget = path.resolve(targetPath);
  const resStop = path.resolve(candidateStop);
  const rel = path.relative(resStop, resTarget);
  if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
    return resStop;
  }
  return null;
}

function assertPlainObjectField(parent, key, label) {
  if (parent[key] === undefined) return {};
  if (!parent[key] || typeof parent[key] !== 'object' || Array.isArray(parent[key])) {
    throw new Error(`Invalid ${label}: "${key}" must be a JSON object`);
  }
  return parent[key];
}

function readCurrentVersion() {
  try {
    const raw = readRegularFileBounded(
      path.join(ROOT, 'package.json'),
      DEFAULT_MAX_CONFIG_BYTES,
      'package.json',
      ROOT
    );
    const pkg = parseJsonPlainObject(raw, 'package.json');
    return assertSafeVersion(pkg.version, '0.2.2');
  } catch {
    return '0.2.2';
  }
}

function scrubChildEnv(env = process.env) {
  const clean = { ...(env || {}) };
  for (const key of DANGEROUS_CHILD_ENV_VARS) {
    delete clean[key];
  }
  clean.GIT_CONFIG_NOSYSTEM = '1';
  return clean;
}

function hardenedGitArgs(subArgs) {
  const nullDev = process.platform === 'win32' ? 'NUL' : '/dev/null';
  return [
    '-c',
    `core.hooksPath=${nullDev}`,
    '-c',
    'core.symlinks=false',
    '-c',
    'core.fsmonitor=false',
    '-c',
    'protocol.file.allow=never',
    '-c',
    'submodule.recurse=false',
    ...subArgs,
  ];
}

function containsShellMetacharacters(value) {
  return typeof value !== 'string' || SHELL_METACHAR_RE.test(value);
}

function containsBinPathMetacharacters(value) {
  return typeof value !== 'string' || BIN_PATH_METACHAR_RE.test(value);
}

/**
 * Resolves a Windows npm `.cmd` shim (`"%dp0%\...\cli.js"` or `"%~dp0\...\cli.js"`)
 * into a verified, directory-contained Node.js entrypoint so it executes directly via
 * `process.execPath` with `shell: false` (RT-GATE-10, eliminating BatBadBut injection).
 */
function resolveCmdShim(cmdPath) {
  if (typeof cmdPath !== 'string' || !cmdPath || CMD_SHIM_REJECT_CHAR_RE.test(cmdPath)) {
    return null;
  }
  if (!CMD_BATCH_EXT_RE.test(stripTrailingWinDotsSpaces(cmdPath))) {
    return null;
  }
  if (/[\s.]$/.test(cmdPath)) {
    return null;
  }
  try {
    const content = readRegularFileBounded(cmdPath, 16384, 'cmd shim');
    const match = content.match(/"(?:%dp0%|%~dp0)[\\/]([^"\r\n]+\.(?:c?js|mjs))"/i);
    if (!match) return null;

    const relScript = match[1].replace(/\\/g, '/');
    if (relScript.startsWith('/') || relScript.includes('\0') || relScript.split('/').includes('..')) {
      return null;
    }

    const baseDir = fs.realpathSync(path.dirname(cmdPath));
    const candidate = path.resolve(baseDir, relScript);
    const resolvedScript = fs.realpathSync(candidate);

    const relCheck = path.relative(baseDir, resolvedScript);
    if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      return null;
    }
    if (!/\.(?:c?js|mjs)$/i.test(resolvedScript)) {
      return null;
    }
    if (!fs.statSync(resolvedScript).isFile()) {
      return null;
    }

    return {
      command: process.execPath,
      scriptPath: resolvedScript,
    };
  } catch {
    return null;
  }
}

/**
 * Builds a shell-free spawn specification (`shell: false` unconditionally, RT-GATE-10).
 * Rejects NUL/CR/LF in paths/args, rejects unsafe Windows script extensions, allows
 * legitimate parentheses in paths like `Program Files (x86)`, rejects trailing dot/space
 * and dangerous shell metacharacters, and refuses unresolvable `.cmd`/`.bat` shims fail-closed.
 */
function buildSafeSpawnSpec(binPath, args) {
  if (typeof binPath !== 'string' || !binPath || !Array.isArray(args)) {
    return { ok: false, error: 'invalid command arguments' };
  }
  if (CONTROL_CHAR_RE.test(binPath)) {
    return { ok: false, error: 'control characters rejected in executable path' };
  }
  const normalizedBinExtPath = stripTrailingWinDotsSpaces(binPath);
  if (UNSAFE_WIN_SCRIPT_EXT_RE.test(normalizedBinExtPath)) {
    return { ok: false, error: 'unsafe Windows script extension rejected (RT-GATE-10)' };
  }
  if (containsBinPathMetacharacters(binPath)) {
    return { ok: false, error: 'shell metacharacters rejected in executable path (RT-GATE-10)' };
  }
  for (const arg of args) {
    if (typeof arg !== 'string' || CONTROL_CHAR_RE.test(arg)) {
      return { ok: false, error: 'control characters rejected in command argument' };
    }
  }

  if (CMD_BATCH_EXT_RE.test(normalizedBinExtPath)) {
    if (/[\s.]$/.test(binPath)) {
      return { ok: false, error: 'trailing dot/space rejected on .cmd/.bat path (RT-GATE-10)' };
    }
    for (const arg of args) {
      if (containsShellMetacharacters(arg)) {
        return { ok: false, error: 'shell metacharacters rejected in .cmd/.bat arguments (RT-GATE-10)' };
      }
    }
    const resolved = resolveCmdShim(binPath);
    if (!resolved) {
      return {
        ok: false,
        error: 'refused to execute unresolvable .cmd/.bat shim without verified Node entrypoint (RT-GATE-10)',
      };
    }
    return {
      ok: true,
      command: resolved.command,
      args: [resolved.scriptPath, ...args],
      shell: false,
      resolvedFromShim: true,
    };
  }

  return {
    ok: true,
    command: binPath,
    args: [...args],
    shell: false,
    resolvedFromShim: false,
  };
}

function findBinaryOnPath(binaryName, env = process.env) {
  if (typeof binaryName !== 'string' || !/^[A-Za-z0-9._-]+$/.test(binaryName)) {
    return null;
  }
  const isWin = process.platform === 'win32';
  const home = getHomeDir(env);
  const pathSep = isWin ? ';' : ':';
  const rawDirs = ((env && env.PATH) || '').split(pathSep).filter(Boolean);
  const extraDirs = isWin
    ? [
        path.join(home, '.grok', 'bin'),
        path.join(home, 'AppData', 'Roaming', 'npm'),
        path.join(home, 'AppData', 'Local', 'Programs'),
      ]
    : [
        path.join(home, '.grok', 'bin'),
        path.join(home, '.local', 'bin'),
        '/opt/homebrew/bin',
        '/usr/local/bin',
      ];
  const searchDirs = [...new Set([...rawDirs, ...extraDirs])];

  let exts = [''];
  if (isWin) {
    const rawExts = env && env.PATHEXT ? env.PATHEXT.split(';').filter(Boolean) : ['.exe', '.cmd', '.bat'];
    exts = rawExts.map((e) => e.trim().toLowerCase()).filter((e) => SAFE_WIN_PATHEXT.has(e));
    if (exts.length === 0) exts = ['.exe', '.cmd', '.bat'];
  }

  for (const dir of searchDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, isWin ? `${binaryName}${ext}` : binaryName);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (!isWin) {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

function runCliSafe(binPath, args, env = process.env, timeoutMs = 25000, cwd = ROOT) {
  const spec = buildSafeSpawnSpec(binPath, args);
  if (!spec.ok) {
    return { ok: false, status: -1, stdout: '', stderr: spec.error };
  }
  const res = spawnSync(spec.command, spec.args, {
    cwd,
    env: scrubChildEnv(env),
    encoding: 'utf8',
    timeout: timeoutMs,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: res.status === 0,
    status: res.status ?? -1,
    stdout: String(res.stdout || '').trim(),
    stderr: String(res.stderr || '').trim(),
  };
}

function copyTreeFiltered(srcDir, destDir, stopDir = null) {
  assertNoAncestorSymlinks(destDir, 'destination directory', stopDir);
  const existingDest = assertNoSymlinksInTree(destDir, 'destination directory');
  if (existingDest && !existingDest.isDirectory()) {
    throw new Error(`Invalid destination directory: ${destDir} exists and is not a directory`);
  }
  fs.mkdirSync(destDir, { recursive: true });
  for (const item of SYNC_ITEMS) {
    const srcPath = path.join(srcDir, item);
    const srcStat = assertNotSymlinkIfExists(srcPath, `source item (${item})`);
    if (!srcStat) continue;
    assertNoSymlinksInTree(srcPath, `source item (${item})`);
    const destPath = path.join(destDir, item);
    assertNoSymlinksInTree(destPath, `destination item (${item})`);
    fs.cpSync(srcPath, destPath, { recursive: true, force: true, dereference: false });
  }
}

function listOwnedSkillIds(srcRoot = ROOT) {
  const srcSkills = path.join(srcRoot, 'skills');
  if (!fs.existsSync(srcSkills)) return [];
  const ids = [];
  for (const ent of fs.readdirSync(srcSkills, { withFileTypes: true })) {
    if (!ent.isDirectory()) continue;
    if (!SAFE_PLUGIN_ID_RE.test(ent.name)) continue;
    if (!fs.existsSync(path.join(srcSkills, ent.name, 'SKILL.md'))) continue;
    ids.push(ent.name);
  }
  return ids.sort();
}

function syncStandaloneSkillsDir(srcRoot, destSkillsDir, stopDir = null) {
  const skillIds = listOwnedSkillIds(srcRoot);
  if (skillIds.length === 0) return [];
  const srcSkills = path.join(srcRoot, 'skills');
  assertNoAncestorSymlinks(destSkillsDir, 'standalone skills dir', stopDir);
  const existingRoot = assertNotSymlinkIfExists(destSkillsDir, 'standalone skills dir');
  if (existingRoot && !existingRoot.isDirectory()) {
    throw new Error(`Invalid standalone skills dir: ${destSkillsDir} is not a directory`);
  }
  fs.mkdirSync(destSkillsDir, { recursive: true });
  const synced = [];
  for (const skillId of skillIds) {
    const srcSkillDir = path.join(srcSkills, skillId);
    const destSkillDir = path.join(destSkillsDir, skillId);
    assertNoSymlinksInTree(srcSkillDir, `source skill (${skillId})`);
    assertNoSymlinksInTree(destSkillDir, `standalone skill (${skillId})`);
    fs.cpSync(srcSkillDir, destSkillDir, { recursive: true, force: true, dereference: false });
    synced.push(skillId);
  }
  return synced;
}

function pruneDuplicateStandaloneSkills(srcRoot, destSkillsDir, stopDir = null) {
  const skillIds = listOwnedSkillIds(srcRoot);
  if (skillIds.length === 0) return [];
  assertNoAncestorSymlinks(destSkillsDir, 'standalone skills dir', stopDir);
  const existingRoot = assertNotSymlinkIfExists(destSkillsDir, 'standalone skills dir');
  if (!existingRoot || !existingRoot.isDirectory()) return [];
  const pruned = [];
  for (const skillId of skillIds) {
    const target = path.join(destSkillsDir, skillId);
    const targetSt = assertNoSymlinksInTree(target, `standalone skill (${skillId})`);
    if (!targetSt) continue;
    fs.rmSync(target, { recursive: true, force: true });
    pruned.push(skillId);
  }
  return pruned;
}

function trySafeAutoPull(gitBin, env = process.env, rootDir = ROOT) {
  if (!gitBin) {
    return { attempted: false, ok: false, skippedReason: 'git binary not found', error: null };
  }
  if (!fs.existsSync(path.join(rootDir, '.git'))) {
    return { attempted: false, ok: false, skippedReason: 'not a git repository', error: null };
  }
  const branchRes = runCliSafe(gitBin, hardenedGitArgs(['rev-parse', '--abbrev-ref', 'HEAD']), env, 5000, rootDir);
  if (!branchRes.ok) {
    return {
      attempted: false,
      ok: false,
      skippedReason: 'unable to determine current branch',
      error: branchRes.stderr || 'git rev-parse failed',
    };
  }
  if (branchRes.stdout === 'HEAD') {
    return { attempted: false, ok: false, skippedReason: 'detached HEAD', error: null };
  }
  if (branchRes.stdout !== 'main') {
    return { attempted: false, ok: false, skippedReason: `non-main branch (${branchRes.stdout})`, error: null };
  }
  const remoteRes = runCliSafe(gitBin, hardenedGitArgs(['remote', 'get-url', 'origin']), env, 5000, rootDir);
  if (!remoteRes.ok || !remoteRes.stdout) {
    return { attempted: false, ok: false, skippedReason: 'no origin remote configured', error: null };
  }
  const statusRes = runCliSafe(gitBin, hardenedGitArgs(['status', '--porcelain']), env, 5000, rootDir);
  if (!statusRes.ok) {
    return {
      attempted: false,
      ok: false,
      skippedReason: 'unable to check git status',
      error: statusRes.stderr || 'git status failed',
    };
  }
  if (statusRes.stdout !== '') {
    return { attempted: false, ok: false, skippedReason: 'dirty working tree', error: null };
  }
  const pullRes = runCliSafe(
    gitBin,
    hardenedGitArgs(['pull', '--ff-only', 'origin', 'main', '--tags']),
    env,
    15000,
    rootDir
  );
  if (!pullRes.ok) {
    return {
      attempted: true,
      ok: false,
      skippedReason: null,
      error: pullRes.stderr || pullRes.stdout || 'git pull --ff-only failed',
    };
  }
  return { attempted: true, ok: true, skippedReason: null, error: null };
}

function getLatestCommitSha(env = process.env) {
  const gitBin = findBinaryOnPath('git', env);
  if (!gitBin) return '';
  const res = runCliSafe(gitBin, hardenedGitArgs(['rev-parse', 'HEAD']), env, 5000);
  return res.ok && /^[0-9a-fA-F]{7,40}$/.test(res.stdout) ? res.stdout.slice(0, 40) : '';
}

// ---------------------------------------------------------------------------
// Hardened TOML Scanner & Mergers (Grok & Codex — multiline/comment/quote safe)
// ---------------------------------------------------------------------------

function stripTomlCommentOutsideQuotes(line) {
  let inQuote = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === inQuote) {
        inQuote = null;
      }
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '#') {
      return line.slice(0, i);
    }
  }
  return line;
}

function decodeTomlBasicString(inner, label = 'TOML') {
  let out = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    if (i + 1 >= inner.length) {
      throw new Error(`Invalid ${label}: dangling escape in string`);
    }
    const next = inner[i + 1];
    switch (next) {
      case 'b':
        out += '\b';
        i += 1;
        break;
      case 't':
        out += '\t';
        i += 1;
        break;
      case 'n':
        out += '\n';
        i += 1;
        break;
      case 'f':
        out += '\f';
        i += 1;
        break;
      case 'r':
        out += '\r';
        i += 1;
        break;
      case '"':
        out += '"';
        i += 1;
        break;
      case '\\':
        out += '\\';
        i += 1;
        break;
      case 'u': {
        const hex = inner.slice(i + 2, i + 6);
        if (!/^[0-9A-Fa-f]{4}$/.test(hex)) {
          throw new Error(`Invalid ${label}: malformed \\u escape`);
        }
        out += String.fromCodePoint(parseInt(hex, 16));
        i += 5;
        break;
      }
      case 'U': {
        const hex = inner.slice(i + 2, i + 10);
        if (!/^[0-9A-Fa-f]{8}$/.test(hex)) {
          throw new Error(`Invalid ${label}: malformed \\U escape`);
        }
        const cp = parseInt(hex, 16);
        if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
          throw new Error(`Invalid ${label}: out-of-range \\U escape`);
        }
        out += String.fromCodePoint(cp);
        i += 9;
        break;
      }
      default:
        throw new Error(`Invalid ${label}: unknown escape sequence \\${next}`);
    }
  }
  return out;
}

function scanTomlLineState(line, initialMultilineQuote, label = 'TOML') {
  let multilineQuote = initialMultilineQuote;
  const startedInMultiline = initialMultilineQuote !== null;
  let bracketDelta = 0;
  let braceDelta = 0;
  let i = 0;

  while (i < line.length) {
    if (multilineQuote === '"""') {
      if (line[i] === '\\') {
        i += i + 1 < line.length ? 2 : 1;
        continue;
      }
      if (line.startsWith('"""', i)) {
        let qCount = 0;
        while (i + qCount < line.length && line[i + qCount] === '"') qCount += 1;
        if (qCount > 5) {
          throw new Error(`Invalid ${label}: malformed triple-quoted string`);
        }
        multilineQuote = null;
        i += qCount;
        continue;
      }
      i += 1;
      continue;
    }

    if (multilineQuote === "'''") {
      if (line.startsWith("'''", i)) {
        let qCount = 0;
        while (i + qCount < line.length && line[i + qCount] === "'") qCount += 1;
        if (qCount > 5) {
          throw new Error(`Invalid ${label}: malformed triple-quoted literal string`);
        }
        multilineQuote = null;
        i += qCount;
        continue;
      }
      i += 1;
      continue;
    }

    const ch = line[i];
    if (ch === '#') {
      return {
        code: line.slice(0, i),
        comment: line.slice(i),
        startedInMultiline,
        endedInMultiline: null,
        bracketDelta,
        braceDelta,
      };
    }
    if (line.startsWith('"""', i)) {
      multilineQuote = '"""';
      i += 3;
      continue;
    }
    if (line.startsWith("'''", i)) {
      multilineQuote = "'''";
      i += 3;
      continue;
    }
    if (ch === '"') {
      i += 1;
      let closed = false;
      while (i < line.length) {
        if (line[i] === '\\' && i + 1 < line.length) {
          i += 2;
          continue;
        }
        if (line[i] === '"') {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error(`Invalid ${label}: unclosed string quote`);
      }
      continue;
    }
    if (ch === "'") {
      i += 1;
      let closed = false;
      while (i < line.length) {
        if (line[i] === "'") {
          closed = true;
          i += 1;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error(`Invalid ${label}: unclosed string quote`);
      }
      continue;
    }
    if (ch === '[') {
      bracketDelta += 1;
    } else if (ch === ']') {
      bracketDelta -= 1;
    } else if (ch === '{') {
      braceDelta += 1;
    } else if (ch === '}') {
      braceDelta -= 1;
    }
    i += 1;
  }

  return {
    code: line,
    comment: '',
    startedInMultiline,
    endedInMultiline: multilineQuote,
    bracketDelta,
    braceDelta,
  };
}

function validateTomlKeyValueLine(code, label = 'TOML') {
  let inQuote = null;
  let eqIdx = -1;
  for (let i = 0; i < code.length; i += 1) {
    const ch = code[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < code.length) {
        i += 1;
        continue;
      }
      if (ch === inQuote) inQuote = null;
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '=') {
      eqIdx = i;
      break;
    }
  }
  if (eqIdx === -1) {
    throw new Error(`Invalid ${label}: expected key = value assignment`);
  }
  const lhs = code.slice(0, eqIdx).trim();
  const rhs = code.slice(eqIdx + 1).trim();
  if (!parseTomlKeyPath(lhs, label)) {
    throw new Error(`Invalid ${label}: malformed key in assignment`);
  }
  if (!rhs) {
    throw new Error(`Invalid ${label}: missing value after "="`);
  }
}

function parseTomlKeyPath(raw, label = 'TOML') {
  const keys = [];
  let i = 0;
  const skipWs = () => {
    while (i < raw.length && (raw[i] === ' ' || raw[i] === '\t')) i += 1;
  };
  skipWs();
  if (i >= raw.length) return null;
  while (i < raw.length) {
    skipWs();
    if (i >= raw.length) return null;
    const ch = raw[i];
    if (ch === '"') {
      i += 1;
      const start = i;
      let closed = false;
      while (i < raw.length) {
        if (raw[i] === '\\' && i + 1 < raw.length) {
          i += 2;
          continue;
        }
        if (raw[i] === '"') {
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        throw new Error(`Invalid ${label}: unclosed quoted key in table header`);
      }
      keys.push(decodeTomlBasicString(raw.slice(start, i), label));
      i += 1;
    } else if (ch === "'") {
      i += 1;
      const start = i;
      while (i < raw.length && raw[i] !== "'") i += 1;
      if (i >= raw.length) {
        throw new Error(`Invalid ${label}: unclosed literal key in table header`);
      }
      keys.push(raw.slice(start, i));
      i += 1;
    } else {
      const start = i;
      while (i < raw.length && /[A-Za-z0-9_-]/.test(raw[i])) i += 1;
      if (i === start) return null;
      keys.push(raw.slice(start, i));
    }
    skipWs();
    if (i >= raw.length) break;
    if (raw[i] !== '.') return null;
    i += 1;
    skipWs();
    if (i >= raw.length) return null;
  }
  return keys.length > 0 ? keys : null;
}

function parseTomlTableHeader(trimmedCode, label = 'TOML') {
  if (!trimmedCode || !trimmedCode.startsWith('[')) return null;
  if (trimmedCode.startsWith('[[')) {
    if (!trimmedCode.endsWith(']]')) {
      throw new Error(`Invalid ${label}: unclosed array-of-tables header`);
    }
    const keys = parseTomlKeyPath(trimmedCode.slice(2, -2), label);
    if (!keys) throw new Error(`Invalid ${label}: malformed array-of-tables header`);
    return { isArrayTable: true, keys };
  }
  if (!trimmedCode.endsWith(']')) {
    throw new Error(`Invalid ${label}: unclosed table header`);
  }
  const keys = parseTomlKeyPath(trimmedCode.slice(1, -1), label);
  if (!keys) throw new Error(`Invalid ${label}: malformed table header`);
  return { isArrayTable: false, keys };
}

function parseTomlStringArrayFromLines(lines, startLineIdx, startColAfterBracket, label = 'Grok config.toml') {
  const items = [];
  let expecting = 'value_or_end';

  for (let lineIdx = startLineIdx; lineIdx < lines.length; lineIdx += 1) {
    const line = lines[lineIdx];
    let col = lineIdx === startLineIdx ? startColAfterBracket : 0;

    while (col < line.length) {
      const ch = line[col];
      if (ch === ' ' || ch === '\t') {
        col += 1;
        continue;
      }
      if (ch === '#') {
        break;
      }
      if (ch === ']') {
        let tail = col + 1;
        while (tail < line.length && (line[tail] === ' ' || line[tail] === '\t')) tail += 1;
        if (tail < line.length && line[tail] !== '#') {
          throw new Error(`Invalid ${label}: unexpected trailing content after [plugins].enabled array`);
        }
        return { items, endLineIdx: lineIdx };
      }

      if (expecting === 'comma_or_end') {
        if (ch === ',') {
          expecting = 'value_or_end';
          col += 1;
          continue;
        }
        throw new Error(`Invalid ${label}: expected "," or "]" in [plugins].enabled array`);
      }

      if (ch === ',') {
        throw new Error(`Invalid ${label}: unexpected "," in [plugins].enabled array`);
      }
      if (ch === '[') {
        throw new Error(`Invalid ${label}: unclosed [plugins].enabled array or unexpected "[" token`);
      }

      if (ch === '"') {
        if (line.startsWith('"""', col)) {
          throw new Error(`Invalid ${label}: multiline strings are not allowed in [plugins].enabled array`);
        }
        col += 1;
        const start = col;
        let closed = false;
        while (col < line.length) {
          if (line[col] === '\\' && col + 1 < line.length) {
            col += 2;
            continue;
          }
          if (line[col] === '"') {
            closed = true;
            break;
          }
          col += 1;
        }
        if (!closed) {
          throw new Error(`Invalid ${label}: unclosed string quote in [plugins].enabled array`);
        }
        const decoded = decodeTomlBasicString(line.slice(start, col), label);
        if (ASCII_CONTROL_RE.test(decoded)) {
          throw new Error(`Invalid ${label}: control character rejected in [plugins].enabled plugin ID`);
        }
        items.push(decoded);
        col += 1;
        expecting = 'comma_or_end';
        continue;
      }

      if (ch === "'") {
        if (line.startsWith("'''", col)) {
          throw new Error(`Invalid ${label}: multiline strings are not allowed in [plugins].enabled array`);
        }
        col += 1;
        const start = col;
        while (col < line.length && line[col] !== "'") col += 1;
        if (col >= line.length) {
          throw new Error(`Invalid ${label}: unclosed string quote in [plugins].enabled array`);
        }
        const literal = line.slice(start, col);
        if (ASCII_CONTROL_RE.test(literal)) {
          throw new Error(`Invalid ${label}: control character rejected in [plugins].enabled plugin ID`);
        }
        items.push(literal);
        col += 1;
        expecting = 'comma_or_end';
        continue;
      }

      throw new Error(`Invalid ${label}: [plugins].enabled array must contain only quoted strings`);
    }
  }

  throw new Error(`Invalid ${label}: unclosed [plugins].enabled array`);
}

/**
 * Safely merges a validated plugin ID (`SAFE_PLUGIN_ID_RE`) into Grok's `[plugins]` section's
 * `enabled = [...]` array. Handles `[ plugins ]` whitespace, triple-quoted multiline strings,
 * `#` comments outside quotes, single-line & multi-line arrays, duplicate `enabled = [...]`
 * keys, and preserves valid third-party plugin IDs while failing closed on malformed TOML.
 */
function mergeGrokEnabledPluginsToml(tomlContent, pluginId = PLUGIN_ID) {
  const safePluginId = assertSafePluginId(pluginId, 'pluginId');
  const text = String(tomlContent || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const label = 'Grok config.toml';

  let multilineQuote = null;
  let bracketDepth = 0;
  let braceDepth = 0;
  let inPlugins = false;
  let hasPluginsSection = false;
  let firstPluginsEndIdx = -1;
  const enabledRanges = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    if (multilineQuote !== null) {
      const st = scanTomlLineState(line, multilineQuote, label);
      multilineQuote = st.endedInMultiline;
      bracketDepth += st.bracketDelta;
      braceDepth += st.braceDelta;
      if (bracketDepth < 0 || braceDepth < 0) {
        throw new Error(`Invalid ${label}: unmatched closing delimiter`);
      }
      continue;
    }

    if (inPlugins && bracketDepth === 0 && braceDepth === 0 && /^\s*enabled\s*=/.test(line)) {
      const eqIdx = line.indexOf('=');
      let pos = eqIdx + 1;
      while (pos < line.length && (line[pos] === ' ' || line[pos] === '\t')) pos += 1;
      if (line[pos] !== '[') {
        throw new Error(`Invalid ${label}: [plugins].enabled must be an array of strings`);
      }
      const parsed = parseTomlStringArrayFromLines(lines, idx, pos + 1, label);
      enabledRanges.push({ start: idx, end: parsed.endLineIdx, items: parsed.items });
      idx = parsed.endLineIdx;
      continue;
    }

    const st = scanTomlLineState(line, null, label);
    multilineQuote = st.endedInMultiline;
    const trimmed = st.code.trim();

    if (bracketDepth === 0 && braceDepth === 0 && trimmed.startsWith('[')) {
      const hdr = parseTomlTableHeader(trimmed, label);
      if (hdr) {
        if (inPlugins && firstPluginsEndIdx === -1) {
          firstPluginsEndIdx = idx;
        }
        inPlugins = !hdr.isArrayTable && hdr.keys.length === 1 && hdr.keys[0] === 'plugins';
        if (inPlugins) hasPluginsSection = true;
        continue;
      }
    }

    if (bracketDepth === 0 && braceDepth === 0 && trimmed !== '') {
      validateTomlKeyValueLine(trimmed, label);
    }

    bracketDepth += st.bracketDelta;
    braceDepth += st.braceDelta;
    if (bracketDepth < 0 || braceDepth < 0) {
      throw new Error(`Invalid ${label}: unmatched closing delimiter`);
    }
  }

  if (multilineQuote !== null) {
    throw new Error(`Invalid ${label}: unclosed multiline string`);
  }
  if (bracketDepth !== 0) {
    throw new Error(`Invalid ${label}: unclosed array bracket`);
  }
  if (braceDepth !== 0) {
    throw new Error(`Invalid ${label}: unclosed inline table brace`);
  }

  if (!hasPluginsSection) {
    const prefix = text.trimEnd();
    return (prefix ? `${prefix}\n\n` : '') + `[plugins]\nenabled = ["${safePluginId}"]\n`;
  }

  const collected = new Set();
  for (const range of enabledRanges) {
    for (const rawItem of range.items) {
      const clean = rawItem.trim();
      if (!clean) continue;
      if (ASCII_CONTROL_RE.test(clean)) {
        throw new Error(`Invalid ${label}: control character rejected in [plugins].enabled plugin ID`);
      }
      if (clean.includes('..') || !SAFE_PRESERVED_PLUGIN_ID_RE.test(clean)) {
        continue;
      }
      collected.add(clean);
    }
  }
  collected.add(safePluginId);
  const formattedArray = `enabled = [${[...collected].map((p) => JSON.stringify(p)).join(', ')}]`;

  if (enabledRanges.length > 0) {
    const out = [];
    let rangeIdx = 0;
    for (let idx = 0; idx < lines.length; idx += 1) {
      if (rangeIdx < enabledRanges.length && idx === enabledRanges[rangeIdx].start) {
        if (rangeIdx === 0) {
          out.push(formattedArray);
        }
        idx = enabledRanges[rangeIdx].end;
        rangeIdx += 1;
        continue;
      }
      out.push(lines[idx]);
    }
    return out.join('\n').replace(/(?<!\n)\n+$/, '\n');
  }

  const insertAt = firstPluginsEndIdx === -1 ? lines.length : firstPluginsEndIdx;
  let adjustedInsertAt = insertAt;
  while (adjustedInsertAt > 0 && lines[adjustedInsertAt - 1].trim() === '') {
    adjustedInsertAt -= 1;
  }
  const out = [...lines.slice(0, adjustedInsertAt), formattedArray, ...lines.slice(adjustedInsertAt)];
  return out.join('\n').replace(/(?<!\n)\n+$/, '\n');
}

/**
 * Safely merges `[marketplaces.<pluginId>]` and `[plugins."<pluginId>@<pluginId>"]` into
 * Codex's `config.toml`. Tracks triple-quoted multiline strings and `#` comments so commented
 * or string-embedded headers never bypass activation, flips `enabled = false` past comments
 * or sibling keys, inserts `enabled = true` if missing, and fails closed on malformed TOML.
 */
function mergeCodexConfigToml(rawToml, marketplacePath = REPO_GIT_URL, pluginId = PLUGIN_ID) {
  const safePluginId = assertSafePluginId(pluginId, 'pluginId');
  const marketplaceSource =
    marketplacePath === undefined || marketplacePath === null ? REPO_GIT_URL : String(marketplacePath);
  if (!marketplaceSource || CONTROL_CHAR_RE.test(marketplaceSource)) {
    throw new Error('Invalid Codex marketplace source: must be a non-empty string without control characters');
  }

  const text = String(rawToml || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');
  const label = 'Codex config.toml';
  const pluginKey = `${safePluginId}@${safePluginId}`;

  let multilineQuote = null;
  let bracketDepth = 0;
  let braceDepth = 0;
  let hasMarketplace = false;
  let pluginTableFound = false;
  let inPluginTable = false;
  let firstPluginTableEndIdx = -1;
  let hasEnabledInPluginTable = false;
  const enabledLineEdits = new Map();

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx];
    const st = scanTomlLineState(line, multilineQuote, label);
    multilineQuote = st.endedInMultiline;
    if (st.startedInMultiline) {
      bracketDepth += st.bracketDelta;
      braceDepth += st.braceDelta;
      if (bracketDepth < 0 || braceDepth < 0) {
        throw new Error(`Invalid ${label}: unmatched closing delimiter`);
      }
      continue;
    }

    const trimmed = st.code.trim();
    if (bracketDepth === 0 && braceDepth === 0 && trimmed.startsWith('[')) {
      const hdr = parseTomlTableHeader(trimmed, label);
      if (hdr) {
        if (inPluginTable && firstPluginTableEndIdx === -1) {
          firstPluginTableEndIdx = idx;
        }
        inPluginTable = false;
        if (!hdr.isArrayTable && hdr.keys.length === 2 && hdr.keys[0] === 'marketplaces' && hdr.keys[1] === safePluginId) {
          hasMarketplace = true;
        } else if (!hdr.isArrayTable && hdr.keys.length === 2 && hdr.keys[0] === 'plugins' && hdr.keys[1] === pluginKey) {
          inPluginTable = true;
          pluginTableFound = true;
        }
        continue;
      }
    }

    if (inPluginTable && bracketDepth === 0 && braceDepth === 0 && /^\s*enabled\s*=/.test(st.code)) {
      const eqIdx = st.code.indexOf('=');
      const val = st.code.slice(eqIdx + 1).trim();
      if (val === 'true') {
        hasEnabledInPluginTable = true;
      } else if (val === 'false') {
        hasEnabledInPluginTable = true;
        const updatedCode = st.code.replace(/^(\s*enabled\s*=\s*)false(\s*)$/, '$1true$2');
        enabledLineEdits.set(idx, updatedCode + st.comment);
      } else {
        throw new Error(`Invalid ${label}: [plugins."${pluginKey}"].enabled must be boolean true or false`);
      }
      continue;
    }

    if (bracketDepth === 0 && braceDepth === 0 && trimmed !== '') {
      validateTomlKeyValueLine(trimmed, label);
    }

    bracketDepth += st.bracketDelta;
    braceDepth += st.braceDelta;
    if (bracketDepth < 0 || braceDepth < 0) {
      throw new Error(`Invalid ${label}: unmatched closing delimiter`);
    }
  }

  if (multilineQuote !== null) {
    throw new Error(`Invalid ${label}: unclosed multiline string`);
  }
  if (bracketDepth !== 0) {
    throw new Error(`Invalid ${label}: unclosed array bracket`);
  }
  if (braceDepth !== 0) {
    throw new Error(`Invalid ${label}: unclosed inline table brace`);
  }

  let out = lines.map((line, idx) => (enabledLineEdits.has(idx) ? enabledLineEdits.get(idx) : line));
  if (pluginTableFound && !hasEnabledInPluginTable) {
    const insertAt = firstPluginTableEndIdx === -1 ? out.length : firstPluginTableEndIdx;
    let adjustedInsertAt = insertAt;
    while (adjustedInsertAt > 0 && out[adjustedInsertAt - 1].trim() === '') {
      adjustedInsertAt -= 1;
    }
    out = [...out.slice(0, adjustedInsertAt), 'enabled = true', ...out.slice(adjustedInsertAt)];
  }

  let result = out.join('\n');
  if (!hasMarketplace) {
    const prefix = result.trimEnd();
    result =
      (prefix ? `${prefix}\n\n` : '') +
      `[marketplaces.${safePluginId}]\nsource_type = "git"\nsource = ${JSON.stringify(marketplaceSource)}\n`;
  }
  if (!pluginTableFound) {
    const prefix = result.trimEnd();
    result = (prefix ? `${prefix}\n\n` : '') + `[plugins."${pluginKey}"]\nenabled = true\n`;
  }

  return result.replace(/(?<!\n)\n+$/, '\n');
}

// ---------------------------------------------------------------------------
// Superseded Cache-Version Pruning (Claude Code, OpenAI Codex, Grok CLI)
// ---------------------------------------------------------------------------

/**
 * Prunes superseded cached versions and stale temp/duplicate directories across:
 *   - Claude Code: `$CLAUDE_CONFIG_DIR/plugins/cache/<id>/<id>/` (keeps `<version>`)
 *   - OpenAI Codex: `$CODEX_HOME/plugins/cache/<id>/<id>/` (keeps `<version>`) + removes sibling `plugin-install-*`
 *   - Grok CLI: `~/.grok/installed-plugins/` (keeps canonical `<id>-*`, removes stale duplicates & registry keys)
 */
function pruneSupersededCaches(arg1 = {}, arg2, arg3) {
  let opts;
  if (typeof arg1 === 'string') {
    opts = { home: arg1, version: arg2, env: arg3 };
  } else {
    opts = arg1 && typeof arg1 === 'object' ? arg1 : {};
  }

  const env = opts.env || process.env;
  const home = opts.home || getHomeDir(env);
  const version = assertSafeVersion(opts.version || readCurrentVersion(), '0.2.2');
  const id = assertSafePluginId(opts.pluginId || PLUGIN_ID, 'pluginId');
  const preferredGrokFolder = opts.grokCanonicalFolder || null;
  const targetSet =
    Array.isArray(opts.harnesses) && opts.harnesses.length > 0
      ? new Set(opts.harnesses)
      : null;
  const shouldPrune = (h) => !targetSet || targetSet.has(h);

  const pruned = { claude: [], codex: [], grok: [], totalPruned: 0 };

  // 1. Claude Code superseded version pruning
  const claudeRoot = (env && env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude');
  const claudeCacheParent = path.join(claudeRoot, 'plugins', 'cache', id, id);
  const claudeActiveDir = path.join(claudeCacheParent, version);
  if (shouldPrune('claude')) {
    assertNoAncestorSymlinks(claudeCacheParent, 'Claude cache dir');
    const parentSt = assertNotSymlinkIfExists(claudeCacheParent, 'Claude cache dir');
    if (parentSt && parentSt.isDirectory() && fs.existsSync(claudeActiveDir)) {
      for (const entry of fs.readdirSync(claudeCacheParent)) {
        if (entry === version) continue;
        const target = path.join(claudeCacheParent, entry);
        assertNotSymlinkIfExists(target, 'Claude cache entry');
        fs.rmSync(target, { recursive: true, force: true });
        pruned.claude.push(entry);
      }
    }
  }

  // 2. OpenAI Codex superseded version & `plugin-install-*` temp sibling pruning
  const codexRoot = (env && env.CODEX_HOME) || path.join(home, '.codex');
  const codexPersonaRoot = path.join(codexRoot, 'plugins', 'cache', id);
  const codexCacheParent = path.join(codexPersonaRoot, id);
  const codexActiveDir = path.join(codexCacheParent, version);
  if (shouldPrune('codex')) {
    assertNoAncestorSymlinks(codexPersonaRoot, 'Codex persona cache dir');
    const personaSt = assertNotSymlinkIfExists(codexPersonaRoot, 'Codex persona cache dir');
    if (personaSt && personaSt.isDirectory()) {
      assertNoAncestorSymlinks(codexCacheParent, 'Codex cache dir', codexPersonaRoot);
      const cacheSt = assertNotSymlinkIfExists(codexCacheParent, 'Codex cache dir');
      if (cacheSt && cacheSt.isDirectory() && fs.existsSync(codexActiveDir)) {
        for (const entry of fs.readdirSync(codexCacheParent)) {
          if (entry === version) continue;
          const target = path.join(codexCacheParent, entry);
          assertNotSymlinkIfExists(target, 'Codex cache entry');
          fs.rmSync(target, { recursive: true, force: true });
          pruned.codex.push(entry);
        }
      }
      for (const sibling of fs.readdirSync(codexPersonaRoot)) {
        if (sibling.startsWith('plugin-install-')) {
          const target = path.join(codexPersonaRoot, sibling);
          assertNotSymlinkIfExists(target, 'Codex temp cache entry');
          fs.rmSync(target, { recursive: true, force: true });
          pruned.codex.push(sibling);
        }
      }
    }
  }

  // 3. Grok CLI duplicate `storyteller-*` pruning + stale registry.json key cleanup
  const grokInstalledDir = path.join(home, '.grok', 'installed-plugins');
  if (shouldPrune('grok')) {
    assertNoAncestorSymlinks(grokInstalledDir, 'Grok installed-plugins dir');
    const grokDirSt = assertNotSymlinkIfExists(grokInstalledDir, 'Grok installed-plugins dir');
    if (grokDirSt && grokDirSt.isDirectory()) {
      const regFile = path.join(grokInstalledDir, 'registry.json');
      let reg = null;
      const regStat = assertNotSymlinkIfExists(regFile, 'Grok registry.json');
      if (regStat) {
        const rawReg = readRegularFileBounded(
          regFile,
          DEFAULT_MAX_CONFIG_BYTES,
          'Grok registry.json',
          grokInstalledDir
        );
        reg = parseJsonPlainObject(rawReg, 'Grok registry.json');
        assertPlainObjectField(reg, 'repos', 'Grok registry.json');
      }

      const matchingDirs = fs
        .readdirSync(grokInstalledDir, { withFileTypes: true })
        .filter((d) => !d.isSymbolicLink() && d.isDirectory() && (d.name === id || d.name.startsWith(`${id}-`)))
        .map((d) => {
          const full = path.join(grokInstalledDir, d.name);
          let mtimeMs = 0;
          let hasActiveVersion = false;
          try {
            mtimeMs = fs.lstatSync(full).mtimeMs;
          } catch {
            mtimeMs = 0;
          }
          const pkgFile = path.join(full, 'package.json');
          const pkgStat = assertNotSymlinkIfExists(pkgFile, 'Grok plugin package.json');
          if (pkgStat && pkgStat.isFile()) {
            try {
              const rawPkg = readRegularFileBounded(
                pkgFile,
                DEFAULT_MAX_CONFIG_BYTES,
                'Grok plugin package.json',
                full
              );
              const pkg = parseJsonPlainObject(rawPkg, 'Grok plugin package.json');
              hasActiveVersion = pkg.version === version;
            } catch {
              hasActiveVersion = false;
            }
          }
          const isStaleNamed = /(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(d.name);
          const isPreferred = Boolean(preferredGrokFolder && d.name === preferredGrokFolder);
          const isRegistered = Boolean(reg && reg.repos && Object.prototype.hasOwnProperty.call(reg.repos, d.name));
          const isLocalFallback = d.name === `${id}-local`;
          return {
            name: d.name,
            full,
            mtimeMs,
            hasActiveVersion,
            isStaleNamed,
            isPreferred,
            isRegistered,
            isLocalFallback,
          };
        })
        .sort((a, b) => {
          if (a.isPreferred !== b.isPreferred) return a.isPreferred ? -1 : 1;
          if (a.isStaleNamed !== b.isStaleNamed) return a.isStaleNamed ? 1 : -1;
          if (a.hasActiveVersion !== b.hasActiveVersion) return a.hasActiveVersion ? -1 : 1;
          if (a.isRegistered !== b.isRegistered) return a.isRegistered ? -1 : 1;
          if (a.isLocalFallback !== b.isLocalFallback) return a.isLocalFallback ? 1 : -1;
          return b.mtimeMs - a.mtimeMs;
        });

      const canonical = matchingDirs[0] || null;
      const canonicalName = canonical ? canonical.name : null;

      for (const stale of matchingDirs.slice(1)) {
        assertNotSymlinkIfExists(stale.full, 'Grok stale plugin dir');
        fs.rmSync(stale.full, { recursive: true, force: true });
        pruned.grok.push(stale.name);
      }

      if (reg && reg.repos && typeof reg.repos === 'object' && !Array.isArray(reg.repos)) {
        let regDirty = false;
        for (const regKey of Object.keys(reg.repos)) {
          const matchesId = regKey === id || regKey.startsWith(`${id}-`);
          if (!matchesId) continue;
          const existsOnDisk = fs.existsSync(path.join(grokInstalledDir, regKey));
          if ((canonicalName && regKey !== canonicalName) || !existsOnDisk) {
            delete reg.repos[regKey];
            regDirty = true;
            if (!pruned.grok.includes(regKey)) {
              pruned.grok.push(`registry:${regKey}`);
            }
          }
        }
        if (regDirty) {
          writeAtomicNoFollow(
            regFile,
            JSON.stringify(reg, null, 2) + '\n',
            'Grok registry.json',
            0o600,
            grokInstalledDir
          );
        }
      }
    }
  }

  pruned.totalPruned = pruned.claude.length + pruned.codex.length + pruned.grok.length;
  return pruned;
}

// ---------------------------------------------------------------------------
// Per-Harness Sync Drivers (All 9 Compatible AI Coding Harnesses)
// ---------------------------------------------------------------------------

function syncClaudeCode(binPath, home, version, commitSha, opts) {
  const claudeRoot = (opts.env && opts.env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude');
  const pluginsRoot = path.join(claudeRoot, 'plugins');
  const hasDir = fs.existsSync(claudeRoot);
  if (!binPath && !hasDir) return { id: 'claude', harness: HARNESS_LABELS.claude, detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { id: 'claude', harness: HARNESS_LABELS.claude, detected: true, binary: binPath || claudeRoot, action: `would update to v${version}` };
  }

  assertNoAncestorSymlinks(claudeRoot, 'Claude config dir');
  assertNotSymlinkIfExists(claudeRoot, 'Claude config dir');

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    runCliSafe(binPath, ['plugin', 'marketplace', 'update', PLUGIN_ID], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    let cliOk = up.ok;
    if (!up.ok) {
      const inst = runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
      cliOk = inst.ok;
    }
    if (cliOk) {
      actions.push('CLI updated');
    }
  }

  assertNoAncestorSymlinks(pluginsRoot, 'Claude plugins dir');
  fs.mkdirSync(pluginsRoot, { recursive: true });
  const nowIso = new Date().toISOString();
  const mpDir = path.join(pluginsRoot, 'marketplaces', PLUGIN_ID);
  copyTreeFiltered(ROOT, mpDir);

  const cacheParent = path.join(pluginsRoot, 'cache', PLUGIN_ID, PLUGIN_ID);
  const targetCacheDir = path.join(cacheParent, version);
  copyTreeFiltered(ROOT, targetCacheDir);
  pruneSupersededCaches({ home, version, env: opts.env, pluginId: PLUGIN_ID, harnesses: ['claude'] });

  const knownMpFile = path.join(pluginsRoot, 'known_marketplaces.json');
  assertNoAncestorSymlinks(knownMpFile, 'Claude known_marketplaces.json');
  const knownMpStat = assertNotSymlinkIfExists(knownMpFile, 'Claude known_marketplaces.json');
  const known = knownMpStat
    ? parseJsonPlainObject(
        readRegularFileBounded(knownMpFile, DEFAULT_MAX_CONFIG_BYTES, 'Claude known_marketplaces.json'),
        'Claude known_marketplaces.json'
      )
    : {};
  known[PLUGIN_ID] = {
    source: { source: 'github', repo: REPO_SLUG },
    installLocation: mpDir,
    lastUpdated: nowIso,
  };
  writeAtomicNoFollow(knownMpFile, JSON.stringify(known, null, 2) + '\n', 'Claude known_marketplaces.json', 0o600);

  const installedFile = path.join(pluginsRoot, 'installed_plugins.json');
  assertNoAncestorSymlinks(installedFile, 'Claude installed_plugins.json');
  const installedStat = assertNotSymlinkIfExists(installedFile, 'Claude installed_plugins.json');
  const data = installedStat
    ? parseJsonPlainObject(
        readRegularFileBounded(installedFile, DEFAULT_MAX_CONFIG_BYTES, 'Claude installed_plugins.json'),
        'Claude installed_plugins.json'
      )
    : { version: 2, plugins: {} };
  data.plugins = assertPlainObjectField(data, 'plugins', 'Claude installed_plugins.json');
  const key = `${PLUGIN_ID}@${PLUGIN_ID}`;
  const prevEntry = Array.isArray(data.plugins[key]) && data.plugins[key][0];
  data.plugins[key] = [
    {
      scope: (prevEntry && prevEntry.scope) || 'user',
      installPath: targetCacheDir,
      version,
      installedAt: (prevEntry && prevEntry.installedAt) || nowIso,
      lastUpdated: nowIso,
      ...(commitSha ? { gitCommitSha: commitSha } : {}),
    },
  ];
  writeAtomicNoFollow(installedFile, JSON.stringify(data, null, 2) + '\n', 'Claude installed_plugins.json', 0o600);

  const settingsFile = path.join(claudeRoot, 'settings.json');
  assertNoAncestorSymlinks(settingsFile, 'Claude settings.json');
  const settingsStat = assertNotSymlinkIfExists(settingsFile, 'Claude settings.json');
  const s = settingsStat
    ? parseJsonPlainObject(
        readRegularFileBounded(settingsFile, DEFAULT_MAX_CONFIG_BYTES, 'Claude settings.json'),
        'Claude settings.json'
      )
    : {};
  s.enabledPlugins = assertPlainObjectField(s, 'enabledPlugins', 'Claude settings.json');
  s.enabledPlugins[`${PLUGIN_ID}@${PLUGIN_ID}`] = true;
  s.extraKnownMarketplaces = assertPlainObjectField(s, 'extraKnownMarketplaces', 'Claude settings.json');
  s.extraKnownMarketplaces[PLUGIN_ID] = {
    source: { source: 'github', repo: REPO_SLUG },
  };
  writeAtomicNoFollow(settingsFile, JSON.stringify(s, null, 2) + '\n', 'Claude settings.json', 0o600);

  const claudeSkillsDir = path.join(claudeRoot, 'skills');
  if (opts.mirrorSkills) {
    const mirrored = syncStandaloneSkillsDir(ROOT, claudeSkillsDir);
    if (mirrored.length > 0) actions.push(`mirrored ${mirrored.length} standalone skills`);
  } else {
    const prunedSkills = pruneDuplicateStandaloneSkills(ROOT, claudeSkillsDir);
    if (prunedSkills.length > 0) actions.push(`pruned ${prunedSkills.length} duplicate standalone skills`);
  }

  actions.push(`cache & marketplace synced -> v${version}`);

  return { id: 'claude', harness: HARNESS_LABELS.claude, detected: true, binary: binPath || claudeRoot, action: actions.join(' · ') };
}

function syncCodex(binPath, home, version, opts) {
  const codexRoot = (opts.env && opts.env.CODEX_HOME) || path.join(home, '.codex');
  const hasDir = fs.existsSync(codexRoot);
  if (!binPath && !hasDir) return { id: 'codex', harness: HARNESS_LABELS.codex, detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { id: 'codex', harness: HARNESS_LABELS.codex, detected: true, binary: binPath || codexRoot, action: `would update to v${version}` };
  }

  assertNoAncestorSymlinks(codexRoot, 'Codex config dir');
  assertNotSymlinkIfExists(codexRoot, 'Codex config dir');

  migrateCodexConfig({ home, env: opts.env, binary: binPath, dryRun: opts.dryRun });

  const actions = [];
  if (binPath) {
    const mpRes = runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    const addRes = runCliSafe(binPath, ['plugin', 'add', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (mpRes.ok || addRes.ok) {
      actions.push('CLI updated');
    }
  }

  fs.mkdirSync(codexRoot, { recursive: true });
  const cacheParent = path.join(codexRoot, 'plugins', 'cache', PLUGIN_ID, PLUGIN_ID);
  const targetCacheDir = path.join(cacheParent, version);
  copyTreeFiltered(ROOT, targetCacheDir);
  pruneSupersededCaches({ home, version, env: opts.env, pluginId: PLUGIN_ID, harnesses: ['codex'] });

  const configToml = path.join(codexRoot, 'config.toml');
  assertNoAncestorSymlinks(configToml, 'Codex config.toml');
  const existingTomlStat = assertNotSymlinkIfExists(configToml, 'Codex config.toml');
  const rawToml = existingTomlStat
    ? readRegularFileBounded(configToml, DEFAULT_MAX_CONFIG_BYTES, 'Codex config.toml')
    : '';
  const mergedToml = mergeCodexConfigToml(rawToml, REPO_GIT_URL, PLUGIN_ID);
  if (!existingTomlStat || mergedToml !== rawToml) {
    writeAtomicNoFollow(configToml, mergedToml, 'Codex config.toml', 0o600);
  }

  const codexSkillsDir = path.join(codexRoot, 'skills');
  if (opts.mirrorSkills) {
    const mirrored = syncStandaloneSkillsDir(ROOT, codexSkillsDir);
    if (mirrored.length > 0) actions.push(`mirrored ${mirrored.length} standalone skills`);
  } else {
    const prunedSkills = pruneDuplicateStandaloneSkills(ROOT, codexSkillsDir);
    if (prunedSkills.length > 0) actions.push(`pruned ${prunedSkills.length} duplicate standalone skills`);
  }

  actions.push(`cache & config synced -> v${version}`);

  return { id: 'codex', harness: HARNESS_LABELS.codex, detected: true, binary: binPath || codexRoot, action: actions.join(' · ') || `updated to v${version}` };
}

function syncGrok(binPath, home, version, commitSha, opts) {
  const grokRoot = path.join(home, '.grok');
  const hasDir = fs.existsSync(grokRoot);
  if (!binPath && !hasDir) return { id: 'grok', harness: HARNESS_LABELS.grok, detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { id: 'grok', harness: HARNESS_LABELS.grok, detected: true, binary: binPath || grokRoot, action: `would update to v${version}` };
  }

  assertNoAncestorSymlinks(grokRoot, 'Grok config dir');
  assertNotSymlinkIfExists(grokRoot, 'Grok config dir');

  const actions = [];
  if (binPath) {
    const instRes = runCliSafe(binPath, ['plugin', 'install', REPO_SLUG, '--trust'], opts.env);
    if (instRes.ok) {
      actions.push('CLI updated');
    }
  }

  const nowIso = new Date().toISOString();
  const installedDir = path.join(grokRoot, 'installed-plugins');
  assertNoAncestorSymlinks(installedDir, 'Grok installed-plugins dir');
  assertNotSymlinkIfExists(installedDir, 'Grok installed-plugins dir');
  fs.mkdirSync(installedDir, { recursive: true });
  const entries = fs
    .readdirSync(installedDir, { withFileTypes: true })
    .filter((d) => !d.isSymbolicLink() && d.isDirectory() && (d.name === PLUGIN_ID || d.name.startsWith(`${PLUGIN_ID}-`)))
    .map((d) => d.name)
    .filter((name) => !/(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(name));
  const targetFolder = entries.find((n) => n !== `${PLUGIN_ID}-local`) || entries[0] || `${PLUGIN_ID}-local`;
  const targetPath = path.join(installedDir, targetFolder);
  copyTreeFiltered(ROOT, targetPath);

  const regFile = path.join(installedDir, 'registry.json');
  assertNoAncestorSymlinks(regFile, 'Grok registry.json');
  const regStat = assertNotSymlinkIfExists(regFile, 'Grok registry.json');
  const reg = regStat
    ? parseJsonPlainObject(
        readRegularFileBounded(regFile, DEFAULT_MAX_CONFIG_BYTES, 'Grok registry.json'),
        'Grok registry.json'
      )
    : { version: 1, repos: {} };
  reg.version = reg.version || 1;
  reg.repos = assertPlainObjectField(reg, 'repos', 'Grok registry.json');
  const existing = reg.repos[targetFolder];
  reg.repos[targetFolder] = {
    kind: {
      type: 'Git',
      url: REPO_URL,
      commit: commitSha || (existing && existing.kind && existing.kind.commit) || 'HEAD',
    },
    installed_at: (existing && existing.installed_at) || nowIso,
    updated_at: nowIso,
    path: targetPath,
    plugins: { [PLUGIN_ID]: {} },
  };
  writeAtomicNoFollow(regFile, JSON.stringify(reg, null, 2) + '\n', 'Grok registry.json', 0o600);

  pruneSupersededCaches({ home, version, env: opts.env, pluginId: PLUGIN_ID, grokCanonicalFolder: targetFolder, harnesses: ['grok'] });
  actions.push(`synced ${targetFolder} -> v${version}`);

  const cfgFile = path.join(grokRoot, 'config.toml');
  assertNoAncestorSymlinks(cfgFile, 'Grok config.toml');
  const cfgStat = assertNotSymlinkIfExists(cfgFile, 'Grok config.toml');
  const raw = cfgStat
    ? readRegularFileBounded(cfgFile, DEFAULT_MAX_CONFIG_BYTES, 'Grok config.toml')
    : '';
  const merged = mergeGrokEnabledPluginsToml(raw, PLUGIN_ID);
  if (!cfgStat || merged !== raw) {
    writeAtomicNoFollow(cfgFile, merged, 'Grok config.toml', 0o600);
    actions.push('enabled in config.toml');
  }

  const grokSkillsDir = path.join(grokRoot, 'skills');
  if (opts.mirrorSkills) {
    const mirrored = syncStandaloneSkillsDir(ROOT, grokSkillsDir);
    if (mirrored.length > 0) actions.push(`mirrored ${mirrored.length} standalone skills`);
  } else {
    const prunedSkills = pruneDuplicateStandaloneSkills(ROOT, grokSkillsDir);
    if (prunedSkills.length > 0) actions.push(`pruned ${prunedSkills.length} duplicate standalone skills`);
  }

  return { id: 'grok', harness: HARNESS_LABELS.grok, detected: true, binary: binPath || grokRoot, action: actions.join(' · ') || `updated to v${version}` };
}

function syncAntigravity(binPath, home, version, opts) {
  const antigravityMode = (opts && opts.antigravityMode) || 'skills';
  const agyPluginsRoot = path.join(home, '.gemini', 'config', 'plugins');
  const agyPluginDir = path.join(agyPluginsRoot, PLUGIN_ID);
  const hasDir = fs.existsSync(agyPluginsRoot);
  if (!binPath && !hasDir) return { id: 'antigravity', harness: HARNESS_LABELS.antigravity, detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return {
      id: 'antigravity',
      harness: HARNESS_LABELS.antigravity,
      detected: true,
      binary: binPath || agyPluginDir,
      action: `would update to v${version} (mode=${antigravityMode})`,
    };
  }

  const actions = [];
  let cliOk = false;
  if (binPath) {
    const cliRes = runCliSafe(binPath, ['plugin', 'install', REPO_URL], opts.env);
    cliOk = cliRes.ok;
    if (cliOk) actions.push('CLI updated');
  }
  let synced = false;
  if (hasDir || cliOk || fs.existsSync(agyPluginDir)) {
    assertNoAncestorSymlinks(agyPluginsRoot, 'Antigravity plugins dir');
    assertNotSymlinkIfExists(agyPluginsRoot, 'Antigravity plugins dir');
    assertNotSymlinkIfExists(agyPluginDir, 'Antigravity plugin dir');
    fs.mkdirSync(agyPluginsRoot, { recursive: true });
    copyTreeFiltered(ROOT, agyPluginDir);
    synced = true;
  }
  if (synced || fs.existsSync(agyPluginDir)) {
    applyAntigravityPluginMode(agyPluginDir, antigravityMode);
    syncAntigravityGlobalRule(home, antigravityMode);
    actions.push(`synced ~/.gemini/config/plugins/${PLUGIN_ID} -> v${version} (mode=${antigravityMode})`);
  } else {
    actions.push('CLI install failed (plugin dir not present)');
  }
  return {
    id: 'antigravity',
    harness: HARNESS_LABELS.antigravity,
    detected: true,
    binary: binPath || agyPluginDir,
    action: actions.join(' · '),
  };
}

function syncGeminiCli(binPath, home, version, opts) {
  const geminiExtRoot = path.join(home, '.gemini', 'extensions');
  const hasDir = fs.existsSync(geminiExtRoot);
  if (!binPath && !hasDir) return { id: 'gemini', harness: HARNESS_LABELS.gemini, detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { id: 'gemini', harness: HARNESS_LABELS.gemini, detected: true, binary: binPath || geminiExtRoot, action: `would update to v${version}` };
  }

  const extDir = path.join(geminiExtRoot, PLUGIN_ID);
  assertNoAncestorSymlinks(extDir, 'Gemini extension dir');
  copyTreeFiltered(ROOT, extDir);
  return { id: 'gemini', harness: HARNESS_LABELS.gemini, detected: true, binary: binPath || extDir, action: `synced ~/.gemini/extensions/${PLUGIN_ID} -> v${version}` };
}

function syncCopilotCli(binPath, home, version, opts) {
  const copilotRoot = path.join(home, '.copilot');
  const copilotPluginsRoot = path.join(copilotRoot, 'plugins');
  const hasDir = fs.existsSync(copilotPluginsRoot) || fs.existsSync(copilotRoot);
  if (!binPath && !hasDir) return { id: 'copilot', harness: HARNESS_LABELS.copilot, detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { id: 'copilot', harness: HARNESS_LABELS.copilot, detected: true, binary: binPath || copilotPluginsRoot, action: `would update to v${version}` };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    let cliOk = up.ok;
    if (!up.ok) {
      const inst = runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
      cliOk = inst.ok;
    }
    if (cliOk) {
      actions.push('CLI updated');
    }
  }
  assertNoAncestorSymlinks(copilotPluginsRoot, 'Copilot plugins dir');
  assertNotSymlinkIfExists(copilotPluginsRoot, 'Copilot plugins dir');
  fs.mkdirSync(copilotPluginsRoot, { recursive: true });
  copyTreeFiltered(ROOT, path.join(copilotPluginsRoot, PLUGIN_ID));
  actions.push(`synced ~/.copilot/plugins/${PLUGIN_ID}`);
  return { id: 'copilot', harness: HARNESS_LABELS.copilot, detected: true, binary: binPath || copilotPluginsRoot, action: `${actions.join(' · ') || 'updated'} -> v${version}` };
}

function syncPi(bins, home, version, opts) {
  const piBin = bins.pi || bins.omp;
  const piRoot = path.join(home, '.pi');
  const piDir = path.join(piRoot, 'agent', 'extensions');
  const hasDir = fs.existsSync(piDir) || fs.existsSync(piRoot);
  if (!piBin && !hasDir) {
    return { id: 'pi', harness: HARNESS_LABELS.pi, detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return { id: 'pi', harness: HARNESS_LABELS.pi, detected: true, binary: piBin || piDir, action: `would sync pi-extension -> v${version}` };
  }
  const actions = [];
  if (piBin) {
    const cliRes = runCliSafe(piBin, ['install', ROOT], opts.env);
    if (cliRes.ok) actions.push('CLI updated');
  }
  assertNoAncestorSymlinks(piDir, 'Pi extensions dir');
  assertNotSymlinkIfExists(piDir, 'Pi extensions dir');
  fs.mkdirSync(piDir, { recursive: true });
  copyTreeFiltered(ROOT, path.join(piDir, PLUGIN_ID));
  actions.push(`synced pi-extension -> v${version}`);
  return { id: 'pi', harness: HARNESS_LABELS.pi, detected: true, binary: piBin || piDir, action: actions.join(' · ') };
}

function syncOpenCode(bins, home, version, opts) {
  const ocBin = bins.opencode || bins.kilo;
  const ocRoot = (opts.env && opts.env.XDG_CONFIG_HOME)
    ? path.join(opts.env.XDG_CONFIG_HOME, 'opencode')
    : path.join(home, '.config', 'opencode');
  const ocDir = path.join(ocRoot, 'plugins');
  if (!ocBin && !fs.existsSync(ocRoot)) {
    return { id: 'opencode', harness: HARNESS_LABELS.opencode, detected: false, action: 'skipped (not installed)' };
  }
  if (opts.dryRun) {
    return { id: 'opencode', harness: HARNESS_LABELS.opencode, detected: true, binary: ocBin || ocDir, action: `would sync ${PLUGIN_ID}.mjs -> v${version}` };
  }
  const targetFile = path.join(ocDir, `${PLUGIN_ID}.mjs`);
  assertNoAncestorSymlinks(ocRoot, 'OpenCode config dir');
  assertNotSymlinkIfExists(ocRoot, 'OpenCode config dir');
  assertNoAncestorSymlinks(ocDir, 'OpenCode plugins dir');
  assertNotSymlinkIfExists(ocDir, 'OpenCode plugins dir');
  assertNotSymlinkIfExists(targetFile, 'OpenCode plugin file');
  const srcFile = path.join(ROOT, '.opencode', 'plugins', `${PLUGIN_ID}.mjs`);
  const srcContent = readRegularFileBounded(srcFile, DEFAULT_MAX_CONFIG_BYTES, 'OpenCode plugin source', ROOT);
  writeAtomicNoFollow(targetFile, srcContent, 'OpenCode plugin file', 0o644);
  return { id: 'opencode', harness: HARNESS_LABELS.opencode, detected: true, binary: ocBin || ocDir, action: `synced ${PLUGIN_ID}.mjs -> v${version}` };
}

function syncPiAndOpenCode(bins, home, version, opts) {
  return [
    syncPi(bins, home, version, opts),
    syncOpenCode(bins, home, version, opts),
  ];
}

// ---------------------------------------------------------------------------
// §4.5 Dynamic Self-Describing Persona Manifest & Drop-In Presence Registry
// ---------------------------------------------------------------------------

const SAFE_TOOLING_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/i;

function isSafeRepoRelativePath(value) {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed !== value) return false;
  if (ASCII_CONTROL_RE.test(trimmed)) return false;
  if (trimmed.startsWith('/') || trimmed.includes('\\') || /^[A-Za-z]:/.test(trimmed)) return false;
  if (path.isAbsolute(trimmed)) return false;
  const segments = trimmed.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return false;
  return true;
}

function validatePersonaTooling(tooling) {
  if (tooling === undefined) return;
  if (!tooling || typeof tooling !== 'object' || Array.isArray(tooling)) {
    throw new Error('Invalid crew-persona.json: tooling must be a JSON object');
  }
  for (const pathKey of ['engine', 'toolInstaller', 'connectors']) {
    if (tooling[pathKey] !== undefined && !isSafeRepoRelativePath(tooling[pathKey])) {
      throw new Error(`Invalid crew-persona.json: tooling.${pathKey} must be a safe repo-relative POSIX path`);
    }
  }
  if (tooling.engines !== undefined) {
    if (!Array.isArray(tooling.engines) || tooling.engines.length === 0 || tooling.engines.some((p) => !isSafeRepoRelativePath(p))) {
      throw new Error('Invalid crew-persona.json: tooling.engines must be a non-empty array of safe repo-relative POSIX paths');
    }
  }
  for (const idListKey of ['datasets', 'foundryBuiltins']) {
    if (tooling[idListKey] !== undefined) {
      if (
        !Array.isArray(tooling[idListKey]) ||
        tooling[idListKey].some((item) => typeof item !== 'string' || !SAFE_TOOLING_ID_RE.test(item))
      ) {
        throw new Error(`Invalid crew-persona.json: tooling.${idListKey} must be an array of safe identifier strings`);
      }
    }
  }
}

/**
 * Validates repo-root `crew-persona.json` against §4.5 invariants, and on non-dry-run
 * atomically writes ONLY `$CREW_CONFIG_DIR/registry/personas/storyteller.json` and appends
 * a single `< 4096B` LF-only presence line to `$CREW_CONFIG_DIR/registry/presence.jsonl`.
 * Writes nothing on `dryRun: true`.
 */
function registerPersonaPresence(options = {}) {
  const env = options.env || process.env;
  const dryRun = Boolean(options.dryRun);
  const root = options.root || ROOT;
  const expectedId = assertSafePluginId(options.pluginId || PLUGIN_ID, 'pluginId');
  const descriptorPath = path.join(root, 'crew-persona.json');

  readRegularFileBounded(descriptorPath, MAX_DESCRIPTOR_BYTES, 'crew-persona.json', root);
  const validation = readSafeDescriptorFile(descriptorPath, { strict: true });
  if (!validation.ok) {
    throw new Error(`Invalid crew-persona.json: ${validation.error}`);
  }
  const descriptor = validation.descriptor;
  if (descriptor.id !== expectedId) {
    throw new Error(`Invalid crew-persona.json: id must equal "${expectedId}", got "${descriptor.id}"`);
  }
  if (descriptor.storeFile !== `.${expectedId}.json`) {
    throw new Error(`Invalid crew-persona.json: storeFile must equal ".${expectedId}.json"`);
  }
  validatePersonaTooling(descriptor.tooling);

  // Strip repo-local installerTargets and tooling before writing drop-in descriptor so Rust
  // #[serde(deny_unknown_fields)] in registry_discovery.rs accepts it cleanly.
  const dropInDescriptor = { ...descriptor };
  delete dropInDescriptor.installerTargets;
  delete dropInDescriptor.tooling;

  const descriptorPayload = `${JSON.stringify(dropInDescriptor, null, 2)}\n`;
  if (Buffer.byteLength(descriptorPayload, 'utf8') > MAX_DESCRIPTOR_BYTES) {
    throw new Error(`Serialized crew-persona.json exceeds ${MAX_DESCRIPTOR_BYTES} bytes`);
  }

  const crewDir = getCrewConfigDir(env);
  const registryDir = path.join(crewDir, 'registry');
  const personasDir = path.join(registryDir, 'personas');
  const personaFile = path.join(personasDir, `${descriptor.id}.json`);
  const presenceFile = path.join(registryDir, 'presence.jsonl');

  const commitSha =
    typeof options.commitSha === 'string' && /^[0-9a-fA-F]{7,40}$/.test(options.commitSha)
      ? options.commitSha.slice(0, 40)
      : '';

  const presenceRecord = {
    schemaVersion: 1,
    event: 'persona.registered',
    id: descriptor.id,
    handle: descriptor.handle,
    version: descriptor.version,
    kind: descriptor.kind,
    squad: descriptor.squad,
    pipelinePriority: descriptor.pipelinePriority,
    storeFile: descriptor.storeFile,
    wireEnvelope: descriptor.wireEnvelope,
    themePosture: descriptor.themePosture,
    enclaveAware: descriptor.enclaveAware,
    harnessesDetected: Number(options.harnessesDetected) || 0,
    ...(commitSha ? { commitSha } : {}),
    timestampIso: new Date().toISOString(),
  };

  const presenceLine = `${JSON.stringify(presenceRecord)}\n`;
  const presenceBytes = Buffer.byteLength(presenceLine, 'utf8');
  if (presenceLine.includes('\r') || presenceLine.indexOf('\n') !== presenceLine.length - 1 || presenceBytes >= MAX_PRESENCE_LINE_BYTES) {
    throw new Error(`Presence record violates strict < ${MAX_PRESENCE_LINE_BYTES}-byte LF-only invariant (${presenceBytes} bytes)`);
  }

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      id: descriptor.id,
      version: descriptor.version,
      pipelinePriority: descriptor.pipelinePriority,
      personaFile,
      presenceFile,
      presenceBytes,
      action: `validated crew-persona.json (dry-run; would register ${descriptor.id}.json)`,
    };
  }

  assertNoAncestorSymlinks(personaFile, 'persona descriptor');
  assertNoAncestorSymlinks(presenceFile, 'presence.jsonl');
  assertNotSymlinkIfExists(crewDir, 'CREW_CONFIG_DIR');
  assertNotSymlinkIfExists(registryDir, 'registry dir');
  assertNotSymlinkIfExists(personasDir, 'personas dir');
  assertNotSymlinkIfExists(personaFile, 'persona descriptor');
  assertNotSymlinkIfExists(presenceFile, 'presence.jsonl');

  fs.mkdirSync(personasDir, { recursive: true, mode: 0o700 });
  writeAtomicNoFollow(personaFile, descriptorPayload, 'persona descriptor', 0o600);
  appendFileNoFollow(presenceFile, presenceLine, 'presence.jsonl', 0o600);

  return {
    ok: true,
    dryRun: false,
    id: descriptor.id,
    version: descriptor.version,
    pipelinePriority: descriptor.pipelinePriority,
    personaFile,
    presenceFile,
    presenceBytes,
    action: `registered ${descriptor.id}.json & appended presence.jsonl (${presenceBytes}B)`,
  };
}

function formatUsage() {
  return [
    'Usage: node scripts/install-all.js [options]',
    '',
    'Options:',
    '  --harness <id[,id...]>             Target only selected harness(es), repeatable or CSV',
    `                                     Allowed: ${ALLOWED_HARNESS_IDS.join(', ')}`,
    '  --harnesses <id[,id...]>           Alias for --harness <id[,id...]>',
    '  --dry-run                          Preview detected harnesses without writing files',
    '  --json                             Emit machine-readable JSON sync report',
    '  --pull                             Run guarded git pull --ff-only origin main before syncing (default: off)',
    '  --no-pull                          Skip git pull before syncing (default, kept for compatibility)',
    '  --mirror-skills                    Mirror StoryTeller skills into standalone ~/.{claude,codex,grok,cursor}/skills/ (default: prune duplicates)',
    '  --antigravity-mode=<skills|agents> Antigravity mode: skills (1x default) or agents (4x custom)',
    '  --antigravity-skills               Shortcut for --antigravity-mode=skills (1x quota)',
    '  --antigravity-agents               Shortcut for --antigravity-mode=agents (4x custom subagents)',
    '  --sloptimize[=auto|enabled|disabled]',
    '  --no-sloptimize                    Disable SlopTimize (st) command prefixing',
    '  --graph-nav[=auto|enabled|disabled]',
    '  --no-graph-nav                     Disable CrewGraph (crew-graph) graph navigation',
    '  -h, --help                         Show this help message',
  ].join('\n');
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = {
    dryRun: false,
    json: false,
    autoPull: false,
    mirrorSkills: false,
    help: false,
    harnesses: undefined,
    antigravityMode: undefined,
    sloptimizeMode: undefined,
    graphNavigationMode: undefined,
  };

  const addHarnesses = (rawValue, flagName) => {
    const parsed = parseHarnessList(rawValue, flagName);
    if (!opts.harnesses) opts.harnesses = [];
    for (const id of parsed) {
      if (!opts.harnesses.includes(id)) opts.harnesses.push(id);
    }
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--pull') {
      opts.autoPull = true;
    } else if (arg === '--no-pull') {
      opts.autoPull = false;
    } else if (arg === '--mirror-skills') {
      opts.mirrorSkills = true;
    } else if (arg === '--no-mirror-skills') {
      opts.mirrorSkills = false;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--harness' || arg === '--harnesses') {
      const next = argv[i + 1];
      if (typeof next !== 'string' || !next.trim() || next.startsWith('-')) {
        throw new Error(
          `Invalid ${arg}: expected one or more harness IDs (${ALLOWED_HARNESS_IDS.join(', ')})`
        );
      }
      addHarnesses(next, arg);
      i += 1;
    } else if (arg.startsWith('--harness=')) {
      addHarnesses(arg.slice('--harness='.length), '--harness');
    } else if (arg.startsWith('--harnesses=')) {
      addHarnesses(arg.slice('--harnesses='.length), '--harnesses');
    } else if (arg === '--antigravity-skills') {
      opts.antigravityMode = 'skills';
    } else if (arg === '--antigravity-agents') {
      opts.antigravityMode = 'agents';
    } else if (arg === '--antigravity-mode') {
      const next = argv[i + 1];
      if (typeof next === 'string' && next.length > 0 && !next.startsWith('-')) {
        opts.antigravityMode = normalizeAntigravityMode(next, '--antigravity-mode', { requireValue: true });
        i += 1;
      } else {
        throw new Error('Invalid --antigravity-mode: expected skills or agents');
      }
    } else if (arg.startsWith('--antigravity-mode=')) {
      const val = arg.slice('--antigravity-mode='.length);
      opts.antigravityMode = normalizeAntigravityMode(val, '--antigravity-mode', { requireValue: true });
    } else if (arg === '--sloptimize') {
      const next = argv[i + 1];
      if (typeof next === 'string' && next.length > 0 && !next.startsWith('-')) {
        opts.sloptimizeMode = normalizeToolingMode(next, '--sloptimize');
        i += 1;
      } else {
        opts.sloptimizeMode = 'enabled';
      }
    } else if (arg === '--no-sloptimize') {
      opts.sloptimizeMode = 'disabled';
    } else if (arg.startsWith('--sloptimize=')) {
      const val = arg.slice('--sloptimize='.length);
      if (!val.trim()) {
        throw new Error('Invalid --sloptimize: expected auto, enabled, or disabled');
      }
      opts.sloptimizeMode = normalizeToolingMode(val, '--sloptimize');
    } else if (arg === '--graph-nav') {
      const next = argv[i + 1];
      if (typeof next === 'string' && next.length > 0 && !next.startsWith('-')) {
        opts.graphNavigationMode = normalizeToolingMode(next, '--graph-nav');
        i += 1;
      } else {
        opts.graphNavigationMode = 'enabled';
      }
    } else if (arg === '--no-graph-nav') {
      opts.graphNavigationMode = 'disabled';
    } else if (arg.startsWith('--graph-nav=')) {
      const val = arg.slice('--graph-nav='.length);
      if (!val.trim()) {
        throw new Error('Invalid --graph-nav: expected auto, enabled, or disabled');
      }
      opts.graphNavigationMode = normalizeToolingMode(val, '--graph-nav');
    }
  }

  return opts;
}

/**
 * Persists resolved SlopTimize (`st`) & Graph Navigation modes to StoryTeller's standalone config
 * (`$CREW_CONFIG_DIR/personas/storyteller/config.json`) without mutating sibling stores or
 * `$CREW_CONFIG_DIR/registry.json`. Writes nothing on `dryRun: true`.
 */
function persistToolingConfig(options = {}) {
  const env = options.env || process.env;
  const dryRun = Boolean(options.dryRun);
  const resolved = resolveToolingIntegrationOptions({ ...options, env });
  const cfgPath = personaConfigPath(env);
  const summary = `sloptimize=${resolved.sloptimize} · graph-nav=${resolved.graphNavigation}`;

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      persisted: false,
      configPath: cfgPath,
      ...resolved,
      action: `dry-run (${summary}; would persist to personas/${PLUGIN_ID}/config.json)`,
    };
  }

  const crewDir = getCrewConfigDir(env);
  const personasDir = path.join(crewDir, 'personas');
  const personaDir = path.join(personasDir, PLUGIN_ID);

  assertNoAncestorSymlinks(cfgPath, 'StoryTeller tooling config');
  assertNotSymlinkIfExists(crewDir, 'CREW_CONFIG_DIR');
  assertNotSymlinkIfExists(personasDir, 'personas dir');
  assertNotSymlinkIfExists(personaDir, 'persona dir');
  const cfgStat = assertNotSymlinkIfExists(cfgPath, 'StoryTeller tooling config');

  let existing = {};
  if (cfgStat) {
    const raw = readRegularFileBounded(cfgPath, DEFAULT_MAX_CONFIG_BYTES, 'StoryTeller tooling config');
    existing = parseJsonPlainObject(raw, 'StoryTeller tooling config');
  }

  const nextConfig = {
    ...existing,
    tooling: {
      sloptimize: resolved.sloptimize,
      graphNavigation: resolved.graphNavigation,
      sloptimizePromptPath: resolved.sloptimizePromptPath,
      graphNavigationPromptPath: resolved.graphNavigationPromptPath,
      updatedAt: new Date().toISOString(),
    },
  };

  fs.mkdirSync(personaDir, { recursive: true, mode: 0o700 });
  writeAtomicNoFollow(cfgPath, `${JSON.stringify(nextConfig, null, 2)}\n`, 'StoryTeller tooling config', 0o600);

  return {
    ok: true,
    dryRun: false,
    persisted: true,
    configPath: cfgPath,
    ...resolved,
    action: `persisted ${summary} -> personas/${PLUGIN_ID}/config.json`,
  };
}

function syncAllHarnesses(options = {}) {
  const env = options.env || process.env;
  const dryRun = Boolean(options.dryRun);
  const autoPull = options.autoPull === true && !dryRun;
  const mirrorSkills = Boolean(options.mirrorSkills);
  const home = getHomeDir(env);
  const selectedHarnesses = normalizeSelectedHarnesses(
    options.harnesses !== undefined ? options.harnesses : options.targetHarnesses,
    '--harness'
  );
  const selectedSet = selectedHarnesses ? new Set(selectedHarnesses) : null;
  const isSelected = (id) => !selectedSet || selectedSet.has(id);
  const antigravityMode = resolveAntigravityMode(options, env);

  const tooling = persistToolingConfig({
    env,
    dryRun,
    sloptimizeMode: options.sloptimizeMode,
    graphNavigationMode: options.graphNavigationMode,
    sloptimizePromptPath: options.sloptimizePromptPath,
    graphNavigationPromptPath: options.graphNavigationPromptPath,
  });

  let autoPullResult = {
    attempted: false,
    ok: false,
    skippedReason: dryRun ? 'dry-run' : 'disabled by default (pass --pull to enable)',
    error: null,
  };
  if (autoPull) {
    const gitBin = findBinaryOnPath('git', env);
    autoPullResult = trySafeAutoPull(gitBin, env, ROOT);
  }

  const version = readCurrentVersion();
  const commitSha = getLatestCommitSha(env);

  const bins = options.bins && typeof options.bins === 'object'
    ? options.bins
    : {
        claude: isSelected('claude') ? findBinaryOnPath('claude', env) : null,
        codex: isSelected('codex') ? findBinaryOnPath('codex', env) : null,
        copilot: isSelected('copilot') ? findBinaryOnPath('copilot', env) : null,
        grok: isSelected('grok') ? findBinaryOnPath('grok', env) : null,
        agy: isSelected('antigravity') ? (findBinaryOnPath('agy', env) || findBinaryOnPath('antigravity', env)) : null,
        gemini: isSelected('gemini') ? findBinaryOnPath('gemini', env) : null,
        pi: isSelected('pi') ? findBinaryOnPath('pi', env) : null,
        omp: isSelected('pi') ? findBinaryOnPath('omp', env) : null,
        opencode: isSelected('opencode') ? findBinaryOnPath('opencode', env) : null,
        kilo: isSelected('opencode') ? findBinaryOnPath('kilo', env) : null,
      };

  const opts = { env, dryRun, antigravityMode, mirrorSkills };
  const skippedResult = (id) => ({
    id,
    harness: HARNESS_LABELS[id] || id,
    detected: false,
    skipped: true,
    action: 'skipped (not selected)',
  });

  const runIsolated = (id, fn) => {
    if (!isSelected(id)) return skippedResult(id);
    try {
      return fn();
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      return {
        id,
        harness: HARNESS_LABELS[id] || id,
        detected: true,
        status: 'error',
        error: msg,
        action: `error: ${msg}`,
      };
    }
  };

  const results = [
    runIsolated('claude', () => syncClaudeCode(bins.claude, home, version, commitSha, opts)),
    runIsolated('codex', () => syncCodex(bins.codex, home, version, opts)),
    runIsolated('grok', () => syncGrok(bins.grok, home, version, commitSha, opts)),
    runIsolated('antigravity', () => syncAntigravity(bins.agy || bins.antigravity, home, version, opts)),
    runIsolated('gemini', () => syncGeminiCli(bins.gemini, home, version, opts)),
    runIsolated('copilot', () => syncCopilotCli(bins.copilot, home, version, opts)),
    runIsolated('pi', () => syncPi(bins, home, version, opts)),
    runIsolated('opencode', () => syncOpenCode(bins, home, version, opts)),
    runIsolated('cursor', () =>
      syncCursorHarness({
        rootDir: ROOT,
        pluginId: PLUGIN_ID,
        version,
        env,
        home,
        dryRun,
        syncItems: SYNC_ITEMS,
        mirrorSkills,
      })
    ),
  ];

  const harnessesDetected = results.filter((r) => r.detected && r.status !== 'error').length;
  const registry = registerPersonaPresence({
    env,
    dryRun,
    root: ROOT,
    pluginId: PLUGIN_ID,
    commitSha,
    harnessesDetected,
  });

  return {
    version,
    platform: `${process.platform} (${os.arch()})`,
    dryRun,
    mirrorSkills,
    autoPullResult,
    selectedHarnesses,
    antigravityMode,
    results,
    registry,
    tooling,
  };
}

function formatSyncReport(report) {
  const lines = [
    `StoryTeller Multi-Harness Installer & Updater (v${report.version} · ${report.platform}${report.dryRun ? ' · DRY RUN' : ''})`,
    '─'.repeat(86),
  ];
  for (const r of report.results) {
    const icon = r.status === 'error' ? '✗' : r.detected ? '✓' : '○';
    const label = r.harness || HARNESS_LABELS[r.id] || r.id || 'Unknown';
    const name = label.padEnd(20, ' ');
    lines.push(`  ${icon} ${name} : ${r.action}`);
  }
  if (report.registry) {
    lines.push(`  ✓ ${'Crew Registry'.padEnd(20, ' ')} : ${report.registry.action}`);
  }
  if (report.tooling) {
    lines.push(`  ✓ ${'Tooling Policy'.padEnd(20, ' ')} : ${report.tooling.action}`);
  }
  if (report.antigravityMode) {
    const modeDesc =
      report.antigravityMode === 'skills'
        ? 'skills (1x quota, agents -> agents.disabled)'
        : 'agents (4x custom subagents active)';
    lines.push(`  ✓ ${'Antigravity Mode'.padEnd(20, ' ')} : ${modeDesc}`);
  }
  lines.push('─'.repeat(86));
  const updatedCount = report.results.filter((r) => r.detected && r.status !== 'error').length;
  const errorCount = report.results.filter((r) => r.status === 'error').length;
  if (Array.isArray(report.selectedHarnesses) && report.selectedHarnesses.length > 0) {
    lines.push(
      `  Harnesses updated : ${updatedCount} / ${report.selectedHarnesses.length} selected harnesses detected (${report.selectedHarnesses.join(', ')})${errorCount > 0 ? ` · ${errorCount} error(s)` : ''}`
    );
  } else {
    lines.push(
      `  Harnesses updated : ${updatedCount} / ${report.results.length} compatible agent harnesses detected${errorCount > 0 ? ` · ${errorCount} error(s)` : ''}`
    );
  }
  return lines.join('\n');
}

if (require.main === module) {
  let cliOpts;
  try {
    cliOpts = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    process.stderr.write(`${err && err.message ? err.message : String(err)}\n`);
    process.exit(1);
  }

  if (cliOpts.help) {
    process.stdout.write(formatUsage() + '\n');
    process.exit(0);
  }

  let report;
  try {
    report = syncAllHarnesses({
      dryRun: cliOpts.dryRun,
      autoPull: cliOpts.autoPull,
      mirrorSkills: cliOpts.mirrorSkills,
      harnesses: cliOpts.harnesses,
      antigravityMode: cliOpts.antigravityMode,
      sloptimizeMode: cliOpts.sloptimizeMode,
      graphNavigationMode: cliOpts.graphNavigationMode,
    });
  } catch (err) {
    process.stderr.write(`${err && err.message ? err.message : String(err)}\n`);
    process.exit(1);
  }
  if (cliOpts.json) {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  } else {
    process.stdout.write(formatSyncReport(report) + '\n');
  }
}

module.exports = {
  syncCursorHarness,
  mergeCursorHooksJson,
  REPO_SLUG,
  REPO_URL,
  REPO_GIT_URL,
  SYNC_ITEMS,
  ALLOWED_HARNESS_IDS,
  HARNESS_LABELS,
  SAFE_PLUGIN_ID_RE,
  MAX_PRESENCE_LINE_BYTES,
  formatUsage,
  parseHarnessList,
  normalizeSelectedHarnesses,
  parseCliArgs,
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
  normalizeToolingMode,
  resolveToolingIntegrationOptions,
  persistToolingConfig,
  scrubChildEnv,
  findBinaryOnPath,
  resolveCmdShim,
  buildSafeSpawnSpec,
  runCliSafe,
  copyTreeFiltered,
  listOwnedSkillIds,
  syncStandaloneSkillsDir,
  pruneDuplicateStandaloneSkills,
  trySafeAutoPull,
  stripTomlCommentOutsideQuotes,
  mergeGrokEnabledPluginsToml,
  mergeCodexConfigToml,
  pruneSupersededCaches,
  registerPersonaPresence,
  syncAllHarnesses,
  formatSyncReport,
};
