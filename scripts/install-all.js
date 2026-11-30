#!/usr/bin/env node
'use strict';

const { migrateCodexConfig } = require('./codex-config');
// Cross-platform (Windows, macOS, Linux) hardened, hermetic auto-discovery installer & updater
// for StoryTeller (Narrative Nate / Nora — Nathan <-> Nora).
//
// Discovers and updates all 8 compatible AI coding agent harnesses with multi-plugin Crew
// coexistence safety, zero shell interpolation (`shell: false` always, RT-GATE-10 `.cmd` shim
// resolution), hardened Grok TOML merging (`^[a-z0-9-]+$`), and superseded cache-version pruning:
//   1. Claude Code (`claude`)
//   2. OpenAI Codex (`codex`)
//   3. Grok CLI (`grok`)
//   4. Antigravity CLI (`agy`)
//   5. Gemini CLI (`gemini`)
//   6. GitHub Copilot CLI (`copilot`)
//   7. Pi / Oh My Pi (`pi` / `omp`)
//   8. OpenCode / Kilo Code (`opencode` / `kilo`)

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { syncCursorHarness, mergeCursorHooksJson } = require('./cursor-sync');
const {
  readSafeDescriptorFile,
  getCrewConfigDir,
  MAX_DESCRIPTOR_BYTES,
} = require('../hooks/ensemble');
const { writeAtomic, personaConfigPath } = require('../hooks/lib');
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
  'assets',
  'favicon.ico',
];

const SAFE_PLUGIN_ID_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;
const SAFE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const SHELL_METACHAR_RE = /[&|;<>^%!`$\r\n\0"'()\t]/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const CMD_BATCH_EXT_RE = /\.(?:cmd|bat)[\s.]*$/i;
const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);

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

function assertSafeVersion(value, fallback = '0.1.0') {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw || !SAFE_VERSION_RE.test(raw) || raw.includes('..') || raw.includes('/') || raw.includes('\\')) {
    return fallback;
  }
  return raw;
}

function readCurrentVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    return assertSafeVersion(pkg.version, '0.1.0');
  } catch {
    return '0.1.0';
  }
}

function getHomeDir(env = process.env) {
  return (env && (env.HOME || env.USERPROFILE)) || os.homedir();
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

/**
 * Resolves a Windows npm `.cmd` shim (`"%dp0%\...\cli.js"` or `"%~dp0\...\cli.js"`)
 * into a verified, directory-contained Node.js entrypoint so it executes directly via
 * `process.execPath` with `shell: false` (RT-GATE-10, eliminating BatBadBut injection).
 */
function resolveCmdShim(cmdPath) {
  if (typeof cmdPath !== 'string' || !CMD_BATCH_EXT_RE.test(cmdPath)) {
    return null;
  }
  if (/[\s.]$/.test(cmdPath)) {
    return null;
  }
  try {
    const stat = fs.lstatSync(cmdPath);
    if (!stat.isFile() || stat.size > 16384) return null;

    const content = fs.readFileSync(cmdPath, 'utf8');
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
 * Rejects NUL/CR/LF in paths/args, rejects trailing dot/space and shell metacharacters
 * on `.cmd`/`.bat` shims, and refuses unresolvable `.cmd`/`.bat` shims fail-closed.
 */
function buildSafeSpawnSpec(binPath, args) {
  if (typeof binPath !== 'string' || !binPath || !Array.isArray(args)) {
    return { ok: false, error: 'invalid command arguments' };
  }
  if (CONTROL_CHAR_RE.test(binPath)) {
    return { ok: false, error: 'control characters rejected in executable path' };
  }
  for (const arg of args) {
    if (typeof arg !== 'string' || CONTROL_CHAR_RE.test(arg)) {
      return { ok: false, error: 'control characters rejected in command argument' };
    }
  }

  if (CMD_BATCH_EXT_RE.test(binPath)) {
    if (/[\s.]$/.test(binPath)) {
      return { ok: false, error: 'trailing dot/space rejected on .cmd/.bat path (RT-GATE-10)' };
    }
    if (containsShellMetacharacters(binPath)) {
      return { ok: false, error: 'shell metacharacters rejected in .cmd/.bat path (RT-GATE-10)' };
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
    exts = rawExts.map((e) => e.toLowerCase()).filter((e) => SAFE_WIN_PATHEXT.has(e));
    if (exts.length === 0) exts = ['.exe', '.cmd', '.bat'];
  }

  for (const dir of searchDirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, isWin ? `${binaryName}${ext}` : binaryName);
      try {
        const st = fs.statSync(candidate);
        if (st.isFile()) return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

function runCliSafe(binPath, args, env = process.env, timeoutMs = 25000) {
  const spec = buildSafeSpawnSpec(binPath, args);
  if (!spec.ok) {
    return { ok: false, status: -1, stdout: '', stderr: spec.error };
  }
  const res = spawnSync(spec.command, spec.args, {
    cwd: ROOT,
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

function copyTreeFiltered(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const item of SYNC_ITEMS) {
    const srcPath = path.join(srcDir, item);
    if (!fs.existsSync(srcPath)) continue;
    const destPath = path.join(destDir, item);
    fs.cpSync(srcPath, destPath, { recursive: true, force: true });
  }
}

function getLatestCommitSha(env = process.env) {
  const gitBin = findBinaryOnPath('git', env);
  if (!gitBin) return '';
  const res = runCliSafe(gitBin, hardenedGitArgs(['rev-parse', 'HEAD']), env, 5000);
  return res.ok && /^[0-9a-fA-F]{7,40}$/.test(res.stdout) ? res.stdout.slice(0, 40) : '';
}

// ---------------------------------------------------------------------------
// Hardened Grok TOML Merger (^[a-z0-9-]+$ validation + comment/multi-line safe)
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

function extractTomlStringElements(block) {
  const bracketStart = block.indexOf('[');
  const bracketEnd = block.lastIndexOf(']');
  if (bracketStart === -1 || bracketEnd <= bracketStart) return [];
  const inner = block.slice(bracketStart + 1, bracketEnd);
  const items = [];
  let i = 0;
  while (i < inner.length) {
    const ch = inner[i];
    if (ch === '#') {
      while (i < inner.length && inner[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      i += 1;
      let val = '';
      let closed = false;
      while (i < inner.length) {
        const c = inner[i];
        if (quote === '"' && c === '\\' && i + 1 < inner.length) {
          val += '\\' + inner[i + 1];
          i += 2;
          continue;
        }
        if (c === quote) {
          closed = true;
          i += 1;
          break;
        }
        val += c;
        i += 1;
      }
      if (closed) items.push(val);
    } else {
      i += 1;
    }
  }
  return items;
}

function countBracketDeltaOutsideQuotes(text) {
  let delta = 0;
  let inQuote = null;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuote) {
      if (inQuote === '"' && ch === '\\' && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === inQuote) inQuote = null;
    } else if (ch === '"' || ch === "'") {
      inQuote = ch;
    } else if (ch === '#') {
      break;
    } else if (ch === '[') {
      delta += 1;
    } else if (ch === ']') {
      delta -= 1;
    }
  }
  return delta;
}

/**
 * Safely merges a validated plugin ID (`SAFE_PLUGIN_ID_RE`) into Grok's `[plugins]` section's
 * `enabled = [...]` array. Handles comments outside quotes, single-line & multi-line arrays,
 * duplicate `enabled = [...]` keys, and filters every preserved entry through `SAFE_PLUGIN_ID_RE`.
 */
function mergeGrokEnabledPluginsToml(tomlContent, pluginId = PLUGIN_ID) {
  const safePluginId = assertSafePluginId(pluginId, 'pluginId');
  const text = String(tomlContent || '').replace(/\r\n/g, '\n');
  const lines = text.split('\n');

  const hasRealPluginsHeader = lines.some(
    (line) => stripTomlCommentOutsideQuotes(line).trim() === '[plugins]'
  );
  if (!hasRealPluginsHeader) {
    const prefix = text.trimEnd();
    return (prefix ? `${prefix}\n\n` : '') + `[plugins]\nenabled = ["${safePluginId}"]\n`;
  }

  const collected = new Set();
  const collectBlock = (block) => {
    for (const rawItem of extractTomlStringElements(block)) {
      const clean = rawItem.trim();
      if (clean && SAFE_PLUGIN_ID_RE.test(clean) && clean.length <= 64) {
        collected.add(clean);
      }
    }
  };

  // Pass 1: collect valid plugin IDs across all single-line & multi-line enabled arrays in [plugins]
  let scanInPlugins = false;
  let collectingBlock = false;
  let bracketDepth = 0;
  let blockBuf = '';

  for (const line of lines) {
    const code = stripTomlCommentOutsideQuotes(line);
    const trimmed = code.trim();
    if (!collectingBlock && /^\[.+\]$/.test(trimmed)) {
      scanInPlugins = trimmed === '[plugins]';
      continue;
    }
    if (scanInPlugins && !collectingBlock && /^enabled\s*=\s*\[/.test(trimmed)) {
      collectingBlock = true;
      blockBuf = code;
      bracketDepth = countBracketDeltaOutsideQuotes(code);
      if (bracketDepth <= 0) {
        collectBlock(blockBuf);
        collectingBlock = false;
        blockBuf = '';
      }
      continue;
    }
    if (collectingBlock) {
      blockBuf += '\n' + code;
      bracketDepth += countBracketDeltaOutsideQuotes(code);
      if (bracketDepth <= 0) {
        collectBlock(blockBuf);
        collectingBlock = false;
        blockBuf = '';
      }
    }
  }
  if (collectingBlock && blockBuf) {
    collectBlock(blockBuf);
  }

  collected.add(safePluginId);
  const formattedArray = `enabled = [${[...collected].map((p) => `"${p}"`).join(', ')}]`;

  // Pass 2: rewrite [plugins] collapsing all single/multi-line/duplicate enabled arrays into one canonical line
  const out = [];
  let inPlugins = false;
  let skippingBlock = false;
  let skipDepth = 0;
  let insertedEnabledLine = false;

  for (const line of lines) {
    const code = stripTomlCommentOutsideQuotes(line);
    const trimmed = code.trim();

    if (skippingBlock) {
      skipDepth += countBracketDeltaOutsideQuotes(code);
      if (skipDepth <= 0) {
        skippingBlock = false;
        skipDepth = 0;
      }
      continue;
    }

    if (/^\[.+\]$/.test(trimmed)) {
      if (inPlugins && !insertedEnabledLine) {
        out.push(formattedArray);
        insertedEnabledLine = true;
      }
      inPlugins = trimmed === '[plugins]';
      out.push(line);
      continue;
    }

    if (inPlugins && /^enabled\s*=\s*\[/.test(trimmed)) {
      if (!insertedEnabledLine) {
        out.push(formattedArray);
        insertedEnabledLine = true;
      }
      const depth = countBracketDeltaOutsideQuotes(code);
      if (depth > 0) {
        skippingBlock = true;
        skipDepth = depth;
      }
      continue;
    }

    out.push(line);
  }

  if (inPlugins && !insertedEnabledLine) {
    out.push(formattedArray);
  }

  return out.join('\n').replace(/\n+$/, '\n');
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
  const version = assertSafeVersion(opts.version || readCurrentVersion(), '0.1.0');
  const id = assertSafePluginId(opts.pluginId || PLUGIN_ID, 'pluginId');
  const preferredGrokFolder = opts.grokCanonicalFolder || null;

  const pruned = { claude: [], codex: [], grok: [], totalPruned: 0 };

  // 1. Claude Code superseded version pruning
  const claudeRoot = (env && env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude');
  const claudeCacheParent = path.join(claudeRoot, 'plugins', 'cache', id, id);
  const claudeActiveDir = path.join(claudeCacheParent, version);
  if (fs.existsSync(claudeActiveDir) && fs.existsSync(claudeCacheParent)) {
    try {
      for (const entry of fs.readdirSync(claudeCacheParent)) {
        if (entry === version) continue;
        const target = path.join(claudeCacheParent, entry);
        fs.rmSync(target, { recursive: true, force: true });
        pruned.claude.push(entry);
      }
    } catch {
      // Best-effort cache pruning
    }
  }

  // 2. OpenAI Codex superseded version & `plugin-install-*` temp sibling pruning
  const codexRoot = (env && env.CODEX_HOME) || path.join(home, '.codex');
  const codexPersonaRoot = path.join(codexRoot, 'plugins', 'cache', id);
  const codexCacheParent = path.join(codexPersonaRoot, id);
  const codexActiveDir = path.join(codexCacheParent, version);
  if (fs.existsSync(codexActiveDir) && fs.existsSync(codexCacheParent)) {
    try {
      for (const entry of fs.readdirSync(codexCacheParent)) {
        if (entry === version) continue;
        const target = path.join(codexCacheParent, entry);
        fs.rmSync(target, { recursive: true, force: true });
        pruned.codex.push(entry);
      }
    } catch {
      // Best-effort Codex version pruning
    }
  }
  if (fs.existsSync(codexPersonaRoot)) {
    try {
      for (const sibling of fs.readdirSync(codexPersonaRoot)) {
        if (sibling.startsWith('plugin-install-')) {
          fs.rmSync(path.join(codexPersonaRoot, sibling), { recursive: true, force: true });
          pruned.codex.push(sibling);
        }
      }
    } catch {
      // Best-effort Codex temp dir pruning
    }
  }

  // 3. Grok CLI duplicate `storyteller-*` pruning + stale registry.json key cleanup
  const grokInstalledDir = path.join(home, '.grok', 'installed-plugins');
  if (fs.existsSync(grokInstalledDir)) {
    try {
      const regFile = path.join(grokInstalledDir, 'registry.json');
      let reg = null;
      if (fs.existsSync(regFile)) {
        try {
          reg = JSON.parse(fs.readFileSync(regFile, 'utf8'));
        } catch {
          reg = null;
        }
      }

      const matchingDirs = fs
        .readdirSync(grokInstalledDir, { withFileTypes: true })
        .filter((d) => d.isDirectory() && (d.name === id || d.name.startsWith(`${id}-`)))
        .map((d) => {
          const full = path.join(grokInstalledDir, d.name);
          let mtimeMs = 0;
          let hasActiveVersion = false;
          try {
            mtimeMs = fs.statSync(full).mtimeMs;
          } catch {}
          try {
            const pkg = JSON.parse(fs.readFileSync(path.join(full, 'package.json'), 'utf8'));
            hasActiveVersion = pkg && pkg.version === version;
          } catch {}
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
        try {
          fs.rmSync(stale.full, { recursive: true, force: true });
          pruned.grok.push(stale.name);
        } catch {}
      }

      if (reg && reg.repos && typeof reg.repos === 'object') {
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
          fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n', 'utf8');
        }
      }
    } catch {
      // Best-effort Grok pruning
    }
  }

  pruned.totalPruned = pruned.claude.length + pruned.codex.length + pruned.grok.length;
  return pruned;
}

// ---------------------------------------------------------------------------
// Per-Harness Sync Drivers (All 8 Compatible AI Coding Harnesses)
// ---------------------------------------------------------------------------

function syncClaudeCode(binPath, home, version, commitSha, opts) {
  const claudeRoot = (opts.env && opts.env.CLAUDE_CONFIG_DIR) || path.join(home, '.claude');
  const pluginsRoot = path.join(claudeRoot, 'plugins');
  const hasDir = fs.existsSync(claudeRoot);
  if (!binPath && !hasDir) return { harness: 'Claude Code', detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { harness: 'Claude Code', detected: true, binary: binPath || claudeRoot, action: `would update to v${version}` };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    runCliSafe(binPath, ['plugin', 'marketplace', 'update', PLUGIN_ID], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (!up.ok) {
      runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    }
    actions.push('CLI updated');
  }

  if (fs.existsSync(claudeRoot)) {
    fs.mkdirSync(pluginsRoot, { recursive: true });
    const nowIso = new Date().toISOString();
    const mpDir = path.join(pluginsRoot, 'marketplaces', PLUGIN_ID);
    copyTreeFiltered(ROOT, mpDir);

    const cacheParent = path.join(pluginsRoot, 'cache', PLUGIN_ID, PLUGIN_ID);
    const targetCacheDir = path.join(cacheParent, version);
    copyTreeFiltered(ROOT, targetCacheDir);
    pruneSupersededCaches({ home, version, env: opts.env, pluginId: PLUGIN_ID });

    const knownMpFile = path.join(pluginsRoot, 'known_marketplaces.json');
    try {
      const known = fs.existsSync(knownMpFile) ? JSON.parse(fs.readFileSync(knownMpFile, 'utf8')) : {};
      known[PLUGIN_ID] = {
        source: { source: 'github', repo: REPO_SLUG },
        installLocation: mpDir,
        lastUpdated: nowIso,
      };
      fs.writeFileSync(knownMpFile, JSON.stringify(known, null, 2) + '\n', 'utf8');
    } catch {}

    const installedFile = path.join(pluginsRoot, 'installed_plugins.json');
    try {
      const data = fs.existsSync(installedFile) ? JSON.parse(fs.readFileSync(installedFile, 'utf8')) : { version: 2, plugins: {} };
      data.plugins = data.plugins || {};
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
      fs.writeFileSync(installedFile, JSON.stringify(data, null, 2) + '\n', 'utf8');
    } catch {}

    const settingsFile = path.join(claudeRoot, 'settings.json');
    try {
      const s = fs.existsSync(settingsFile) ? JSON.parse(fs.readFileSync(settingsFile, 'utf8')) : {};
      s.enabledPlugins = s.enabledPlugins || {};
      s.enabledPlugins[`${PLUGIN_ID}@${PLUGIN_ID}`] = true;
      s.extraKnownMarketplaces = s.extraKnownMarketplaces || {};
      s.extraKnownMarketplaces[PLUGIN_ID] = {
        source: { source: 'github', repo: REPO_SLUG },
      };
      fs.writeFileSync(settingsFile, JSON.stringify(s, null, 2) + '\n', 'utf8');
    } catch {}

    actions.push(`cache & marketplace synced -> v${version}`);
  }

  return { harness: 'Claude Code', detected: true, binary: binPath || claudeRoot, action: actions.join(' · ') };
}

function syncCodex(binPath, home, version, opts) {
  migrateCodexConfig({ home, env: opts.env, binary: binPath, dryRun: opts.dryRun });
  const codexRoot = (opts.env && opts.env.CODEX_HOME) || path.join(home, '.codex');
  const hasDir = fs.existsSync(codexRoot);
  if (!binPath && !hasDir) return { harness: 'OpenAI Codex', detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { harness: 'OpenAI Codex', detected: true, binary: binPath || codexRoot, action: `would update to v${version}` };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    runCliSafe(binPath, ['plugin', 'add', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
  }

  if (fs.existsSync(codexRoot)) {
    const cacheParent = path.join(codexRoot, 'plugins', 'cache', PLUGIN_ID, PLUGIN_ID);
    const targetCacheDir = path.join(cacheParent, version);
    copyTreeFiltered(ROOT, targetCacheDir);
    pruneSupersededCaches({ home, version, env: opts.env, pluginId: PLUGIN_ID });

    const configToml = path.join(codexRoot, 'config.toml');
    try {
      let toml = fs.existsSync(configToml) ? fs.readFileSync(configToml, 'utf8') : '';
      let changed = false;
      if (!toml.includes(`[marketplaces.${PLUGIN_ID}]`)) {
        toml = (toml.trimEnd() ? `${toml.trimEnd()}\n\n` : '') + `[marketplaces.${PLUGIN_ID}]\nsource_type = "git"\nsource = "${REPO_GIT_URL}"\n`;
        changed = true;
      }
      if (!toml.includes(`[plugins."${PLUGIN_ID}@${PLUGIN_ID}"]`)) {
        toml = (toml.trimEnd() ? `${toml.trimEnd()}\n\n` : '') + `[plugins."${PLUGIN_ID}@${PLUGIN_ID}"]\nenabled = true\n`;
        changed = true;
      } else {
        const updated = toml.replace(
          /(\[plugins\."storyteller@storyteller"\]\s*\n\s*enabled\s*=\s*)false/g,
          '$1true'
        );
        if (updated !== toml) {
          toml = updated;
          changed = true;
        }
      }
      if (changed) fs.writeFileSync(configToml, toml, 'utf8');
    } catch {}

    actions.push(`cache & config synced -> v${version}`);
  }

  return { harness: 'OpenAI Codex', detected: true, binary: binPath || codexRoot, action: actions.join(' · ') || `updated to v${version}` };
}

function syncGrok(binPath, home, version, commitSha, opts) {
  const grokRoot = path.join(home, '.grok');
  const hasDir = fs.existsSync(grokRoot);
  if (!binPath && !hasDir) return { harness: 'Grok CLI', detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { harness: 'Grok CLI', detected: true, binary: binPath || grokRoot, action: `would update to v${version}` };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'install', REPO_SLUG, '--trust'], opts.env);
  }

  if (fs.existsSync(grokRoot)) {
    const nowIso = new Date().toISOString();
    const installedDir = path.join(grokRoot, 'installed-plugins');
    fs.mkdirSync(installedDir, { recursive: true });
    const entries = fs
      .readdirSync(installedDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && (d.name === PLUGIN_ID || d.name.startsWith(`${PLUGIN_ID}-`)))
      .map((d) => d.name)
      .filter((name) => !/(?:^|[-_])(stale|old|tmp|bak|backup)(?:$|[-_])/i.test(name));
    const targetFolder = entries.find((n) => n !== `${PLUGIN_ID}-local`) || entries[0] || `${PLUGIN_ID}-local`;
    const targetPath = path.join(installedDir, targetFolder);
    copyTreeFiltered(ROOT, targetPath);

    const regFile = path.join(installedDir, 'registry.json');
    try {
      const reg = fs.existsSync(regFile) ? JSON.parse(fs.readFileSync(regFile, 'utf8')) : { version: 1, repos: {} };
      reg.version = reg.version || 1;
      reg.repos = reg.repos || {};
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
      fs.writeFileSync(regFile, JSON.stringify(reg, null, 2) + '\n', 'utf8');
    } catch {}

    pruneSupersededCaches({ home, version, env: opts.env, pluginId: PLUGIN_ID, grokCanonicalFolder: targetFolder });
    actions.push(`synced ${targetFolder} -> v${version}`);

    const cfgFile = path.join(grokRoot, 'config.toml');
    try {
      const raw = fs.existsSync(cfgFile) ? fs.readFileSync(cfgFile, 'utf8') : '';
      const merged = mergeGrokEnabledPluginsToml(raw, PLUGIN_ID);
      if (merged !== raw) {
        fs.writeFileSync(cfgFile, merged, 'utf8');
        actions.push('enabled in config.toml');
      }
    } catch {}
  }

  return { harness: 'Grok CLI', detected: true, binary: binPath || grokRoot, action: actions.join(' · ') || `updated to v${version}` };
}

function syncAntigravity(binPath, home, version, opts) {
  const antigravityMode = (opts && opts.antigravityMode) || 'skills';
  const agyPluginsRoot = path.join(home, '.gemini', 'config', 'plugins');
  const agyPluginDir = path.join(agyPluginsRoot, PLUGIN_ID);
  const hasDir = fs.existsSync(agyPluginsRoot);
  if (!binPath && !hasDir) return { harness: 'Antigravity CLI', detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return {
      harness: 'Antigravity CLI',
      detected: true,
      binary: binPath || agyPluginDir,
      action: `would update to v${version} (mode=${antigravityMode})`,
    };
  }

  if (binPath) {
    runCliSafe(binPath, ['plugin', 'install', REPO_URL], opts.env);
  }
  let synced = false;
  if (hasDir || fs.existsSync(agyPluginDir)) {
    assertNotSymlinkIfExists(agyPluginsRoot);
    assertNotSymlinkIfExists(agyPluginDir);
    copyTreeFiltered(ROOT, agyPluginDir);
    synced = true;
  }
  if (synced || fs.existsSync(agyPluginDir)) {
    applyAntigravityPluginMode(agyPluginDir, antigravityMode);
    syncAntigravityGlobalRule(home, antigravityMode);
  }
  return {
    harness: 'Antigravity CLI',
    detected: true,
    binary: binPath || agyPluginDir,
    action: `synced ~/.gemini/config/plugins/${PLUGIN_ID} -> v${version} (mode=${antigravityMode})`,
  };
}

function syncGeminiCli(binPath, home, version, opts) {
  const geminiExtRoot = path.join(home, '.gemini', 'extensions');
  const hasDir = fs.existsSync(geminiExtRoot);
  if (!binPath && !hasDir) return { harness: 'Gemini CLI', detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { harness: 'Gemini CLI', detected: true, binary: binPath || geminiExtRoot, action: `would update to v${version}` };
  }

  const extDir = path.join(geminiExtRoot, PLUGIN_ID);
  if (fs.existsSync(path.join(home, '.gemini'))) {
    copyTreeFiltered(ROOT, extDir);
  }
  return { harness: 'Gemini CLI', detected: true, binary: binPath || extDir, action: `synced ~/.gemini/extensions/${PLUGIN_ID} -> v${version}` };
}

function syncCopilotCli(binPath, home, version, opts) {
  const copilotPluginsRoot = path.join(home, '.copilot', 'plugins');
  const hasDir = fs.existsSync(copilotPluginsRoot);
  if (!binPath && !hasDir) return { harness: 'GitHub Copilot CLI', detected: false, action: 'skipped (not installed)' };
  if (opts.dryRun) {
    return { harness: 'GitHub Copilot CLI', detected: true, binary: binPath || copilotPluginsRoot, action: `would update to v${version}` };
  }

  const actions = [];
  if (binPath) {
    runCliSafe(binPath, ['plugin', 'marketplace', 'add', REPO_SLUG], opts.env);
    const up = runCliSafe(binPath, ['plugin', 'update', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    if (!up.ok) runCliSafe(binPath, ['plugin', 'install', `${PLUGIN_ID}@${PLUGIN_ID}`], opts.env);
    actions.push('CLI updated');
  }
  if (hasDir) {
    copyTreeFiltered(ROOT, path.join(copilotPluginsRoot, PLUGIN_ID));
    actions.push(`synced ~/.copilot/plugins/${PLUGIN_ID}`);
  }
  return { harness: 'GitHub Copilot CLI', detected: true, binary: binPath || copilotPluginsRoot, action: `${actions.join(' · ') || 'updated'} -> v${version}` };
}

function syncPiAndOpenCode(bins, home, version, opts) {
  const results = [];
  const piBin = bins.pi || bins.omp;
  const piDir = path.join(home, '.pi', 'agent', 'extensions');
  if (piBin || fs.existsSync(piDir)) {
    if (opts.dryRun) {
      results.push({ harness: 'Pi / Oh My Pi', detected: true, binary: piBin || piDir, action: `would sync pi-extension -> v${version}` });
    } else {
      if (piBin) runCliSafe(piBin, ['install', ROOT], opts.env);
      if (fs.existsSync(piDir)) {
        copyTreeFiltered(ROOT, path.join(piDir, PLUGIN_ID));
      }
      results.push({ harness: 'Pi / Oh My Pi', detected: true, binary: piBin || piDir, action: `synced pi-extension -> v${version}` });
    }
  } else {
    results.push({ harness: 'Pi / Oh My Pi', detected: false, action: 'skipped (not installed)' });
  }

  const ocBin = bins.opencode || bins.kilo;
  const ocRoot = (opts.env && opts.env.XDG_CONFIG_HOME)
    ? path.join(opts.env.XDG_CONFIG_HOME, 'opencode')
    : path.join(home, '.config', 'opencode');
  const ocDir = path.join(ocRoot, 'plugins');
  if (ocBin || fs.existsSync(ocRoot)) {
    if (opts.dryRun) {
      results.push({ harness: 'OpenCode / Kilo', detected: true, binary: ocBin || ocDir, action: `would sync ${PLUGIN_ID}.mjs -> v${version}` });
    } else {
      fs.mkdirSync(ocDir, { recursive: true });
      fs.copyFileSync(
        path.join(ROOT, '.opencode', 'plugins', `${PLUGIN_ID}.mjs`),
        path.join(ocDir, `${PLUGIN_ID}.mjs`)
      );
      results.push({ harness: 'OpenCode / Kilo', detected: true, binary: ocBin || ocDir, action: `synced ${PLUGIN_ID}.mjs -> v${version}` });
    }
  } else {
    results.push({ harness: 'OpenCode / Kilo', detected: false, action: 'skipped (not installed)' });
  }

  return results;
}

// ---------------------------------------------------------------------------
// §4.5 Dynamic Self-Describing Persona Manifest & Drop-In Presence Registry
// ---------------------------------------------------------------------------

function assertNotSymlinkIfExists(targetPath) {
  try {
    if (fs.lstatSync(targetPath).isSymbolicLink()) {
      throw new Error(`refusing to write through symlink: ${targetPath}`);
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') return;
    throw err;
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

  const descriptorPayload = `${JSON.stringify(descriptor, null, 2)}\n`;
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

  assertNotSymlinkIfExists(crewDir);
  assertNotSymlinkIfExists(registryDir);
  assertNotSymlinkIfExists(personasDir);
  assertNotSymlinkIfExists(personaFile);
  assertNotSymlinkIfExists(presenceFile);

  fs.mkdirSync(personasDir, { recursive: true, mode: 0o700 });
  writeAtomic(personaFile, descriptorPayload);
  fs.appendFileSync(presenceFile, presenceLine, { encoding: 'utf8', mode: 0o600 });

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
    '  --dry-run                          Preview detected harnesses without writing files',
    '  --json                             Emit machine-readable JSON sync report',
    '  --no-pull                          Skip git pull --ff-only before syncing',
    '  --antigravity-mode=<skills|agents> Antigravity mode: skills (1x default) or agents (4x custom)',
    '  --antigravity-skills               Shortcut for --antigravity-mode=skills (1x quota)',
    '  --antigravity-agents               Shortcut for --antigravity-mode=agents (4x custom subagents)',
    '  --sloptimize[=auto|enabled|disabled]',
    '  --no-sloptimize                    Disable SlopTimize (st) command prefixing',
    '  --graph-nav[=auto|enabled|disabled]',
    '  --no-graph-nav                     Disable RustyGraphify graph navigation',
    '  -h, --help                         Show this help message',
  ].join('\n');
}

function parseCliArgs(argv = process.argv.slice(2)) {
  const opts = {
    dryRun: false,
    json: false,
    autoPull: true,
    help: false,
    antigravityMode: undefined,
    sloptimizeMode: undefined,
    graphNavigationMode: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--no-pull') {
      opts.autoPull = false;
    } else if (arg === '--help' || arg === '-h') {
      opts.help = true;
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

  assertNotSymlinkIfExists(crewDir);
  assertNotSymlinkIfExists(personasDir);
  assertNotSymlinkIfExists(personaDir);
  assertNotSymlinkIfExists(cfgPath);

  let existing = {};
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      existing = parsed;
    }
  } catch {
    existing = {};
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
  writeAtomic(cfgPath, `${JSON.stringify(nextConfig, null, 2)}\n`);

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
  const autoPull = options.autoPull !== false && !dryRun;
  const home = getHomeDir(env);
  const antigravityMode = resolveAntigravityMode(options, env);

  const tooling = persistToolingConfig({
    env,
    dryRun,
    sloptimizeMode: options.sloptimizeMode,
    graphNavigationMode: options.graphNavigationMode,
    sloptimizePromptPath: options.sloptimizePromptPath,
    graphNavigationPromptPath: options.graphNavigationPromptPath,
  });

  const gitBin = findBinaryOnPath('git', env);
  if (autoPull && gitBin && fs.existsSync(path.join(ROOT, '.git'))) {
    const statusRes = runCliSafe(gitBin, hardenedGitArgs(['status', '--porcelain']), env, 5000);
    if (statusRes.ok && statusRes.stdout === '') {
      runCliSafe(gitBin, hardenedGitArgs(['pull', '--ff-only', 'origin', 'main', '--tags']), env, 15000);
    }
  }

  const version = readCurrentVersion();
  const commitSha = getLatestCommitSha(env);

  const bins = options.bins && typeof options.bins === 'object'
    ? options.bins
    : {
        claude: findBinaryOnPath('claude', env),
        codex: findBinaryOnPath('codex', env),
        copilot: findBinaryOnPath('copilot', env),
        grok: findBinaryOnPath('grok', env),
        agy: findBinaryOnPath('agy', env),
        gemini: findBinaryOnPath('gemini', env),
        pi: findBinaryOnPath('pi', env),
        omp: findBinaryOnPath('omp', env),
        opencode: findBinaryOnPath('opencode', env),
        kilo: findBinaryOnPath('kilo', env),
      };

  const opts = { env, dryRun, antigravityMode };
  const results = [
    syncClaudeCode(bins.claude, home, version, commitSha, opts),
    syncCodex(bins.codex, home, version, opts),
    syncGrok(bins.grok, home, version, commitSha, opts),
    syncAntigravity(bins.agy, home, version, opts),
    syncGeminiCli(bins.gemini, home, version, opts),
    syncCopilotCli(bins.copilot, home, version, opts),
    ...syncPiAndOpenCode(bins, home, version, opts),
    syncCursorHarness({ rootDir: ROOT, pluginId: 'storyteller', version, env, home, dryRun, syncItems: SYNC_ITEMS }),
  ];

  const harnessesDetected = results.filter((r) => r.detected).length;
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
    const icon = r.detected ? '✓' : '○';
    const name = r.harness.padEnd(20, ' ');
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
  const updatedCount = report.results.filter((r) => r.detected).length;
  lines.push(`  Harnesses updated : ${updatedCount} / ${report.results.length} compatible agent harnesses detected`);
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
  SAFE_PLUGIN_ID_RE,
  MAX_PRESENCE_LINE_BYTES,
  formatUsage,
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
  stripTomlCommentOutsideQuotes,
  mergeGrokEnabledPluginsToml,
  pruneSupersededCaches,
  registerPersonaPresence,
  syncAllHarnesses,
  formatSyncReport,
};
