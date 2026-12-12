#!/usr/bin/env node
'use strict';
/**
 * Zero-dependency, zero-token daily (24-hour) solo auto-update checker &
 * CLI-harness updater for StoryTeller (`openasocket/StoryTeller`).
 *
 * Design & safety invariants:
 * - Defers cleanly to CrewFlashMob (`status: "deferred_to_flashmob"`) whenever
 *   `$CREW_CONFIG_DIR/registry/personas/flashmob.json` exists AND CrewFlashMob's
 *   `$CREW_CONFIG_DIR/auto-update.json` does not disable `enabled` or `updatePersonas`.
 * - Persists state atomically (0o600, symlink fail-closed via `lstatSync`) in
 *   `$CREW_CONFIG_DIR/auto-update/storyteller.json` with an exclusive `wx` lockfile
 *   (`$CREW_CONFIG_DIR/auto-update/storyteller.lock`, 5-minute stale guard).
 * - Default cadence: 24 hours (`DEFAULT_INTERVAL_HOURS = 24`, configurable 1..168h;
 *   disableable via `CREW_AUTO_UPDATE=0`, `STORYTELLER_AUTO_UPDATE=0`, or config).
 * - Fast (< 1 ms) non-blocking background trigger spawns a detached, unref'd updater
 *   ONLY inside a supported CLI harness (never inside Crew Desktop `CREW_APP=1`,
 *   test context, or enclave/no-network mode) and emits 0 stdout bytes.
 * - Safe HTTPS-only GitHub release check (strict semver tag, 5s timeout, <=256 KiB
 *   body), never overwrites dirty local git worktrees (`update_available`), and uses
 *   hardened git flags (`core.hooksPath=/dev/null`, `core.symlinks=false`,
 *   `protocol.file.allow=never`, `shell: false`) with manifest version verification.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const {
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
  writeAtomicNoFollow,
  resolveCrewConfigDir,
} = require('./fs-safe');

const ROOT = path.resolve(__dirname, '..');
const SELF_CLI_PATH = __filename;

const PERSONA_ID = 'storyteller';
const AUTO_UPDATE_SCHEMA_VERSION = 1;
const DEFAULT_INTERVAL_HOURS = 24;
const MIN_INTERVAL_HOURS = 1;
const MAX_INTERVAL_HOURS = 168;
const MAX_STATE_FILE_BYTES = 16 * 1024;
const MAX_GITHUB_RESPONSE_BYTES = 256 * 1024;
const DEFAULT_HTTP_TIMEOUT_MS = 5000;
const DEFAULT_GIT_TIMEOUT_MS = 20000;
const DEFAULT_INSTALL_TIMEOUT_MS = 45000;
const LOCK_STALE_MS = 5 * 60 * 1000;
const MAX_AUTO_UPDATE_CLI_BYTES = 8192;

const REPO_SLUG = 'openasocket/StoryTeller';
const REPO_GIT_URL = `https://github.com/${REPO_SLUG}.git`;
const GITHUB_LATEST_RELEASE_URL = `https://api.github.com/repos/${REPO_SLUG}/releases/latest`;

const CLI_HARNESS_IDS = Object.freeze(
  new Set([
    'claude',
    'codex',
    'antigravity',
    'grok',
    'gemini',
    'copilot',
    'pi',
    'opencode',
    'cursor',
  ])
);

const VALID_HARNESS_IDS = Object.freeze(new Set([...CLI_HARNESS_IDS, 'crew']));

const ENV_PROBES = Object.freeze([
  { host: 'crew', vars: ['CREW_APP', 'CREW_ACTIVE_PERSONA'] },
  {
    host: 'antigravity',
    vars: [
      'ANTIGRAVITY_CLI',
      'AGY_SESSION_ID',
      'ANTIGRAVITY_SESSION_ID',
      'ANTIGRAVITY_CONVERSATION_ID',
      'ANTIGRAVITY_AGENT',
      'AGY_CONFIG_DIR',
    ],
  },
  { host: 'claude', vars: ['CLAUDE_PLUGIN_ROOT', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT'] },
  { host: 'codex', vars: ['CODEX_THREAD_ID', 'CODEX_SANDBOX', 'CODEX_CI'] },
  { host: 'grok', vars: ['GROK_SESSION_ID', 'GROK_HOOK_EVENT', 'GROK_WORKSPACE_ROOT', 'GROK_LEADER_SOCKET'] },
  { host: 'cursor', vars: ['CURSOR_PLUGIN_ROOT', 'CURSOR_AGENT', 'CURSOR_TRACE_ID'] },
  { host: 'gemini', vars: ['GEMINI_CLI', 'GEMINI_EXTENSION_DIR'] },
  { host: 'copilot', vars: ['COPILOT_CLI', 'GITHUB_COPILOT_CLI'] },
  { host: 'opencode', vars: ['OPENCODE', 'OPENCODE_SESSION_ID'] },
  { host: 'pi', vars: ['PI_CODING_AGENT', 'OMP_SESSION_ID'] },
]);

const HARDENED_GIT_FLAGS = Object.freeze([
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false',
  '-c', 'core.symlinks=false',
  '-c', 'protocol.file.allow=never',
]);

const DANGEROUS_CHILD_ENV_VARS = Object.freeze([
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
]);

const VALID_SEMVER_RE = /^v?(\d{1,5})\.(\d{1,5})\.(\d{1,5})(?:-([0-9A-Za-z.-]{1,32}))?$/;

function sanitizeShortText(raw, maxLen = 160) {
  if (raw === undefined || raw === null) return null;
  const cleaned = String(raw).replace(/[\x00-\x1f\x7f]/g, ' ').trim();
  if (!cleaned) return null;
  return cleaned.length <= maxLen ? cleaned : `${cleaned.slice(0, maxLen - 1)}…`;
}

function scrubChildEnv(env = process.env) {
  const safe = { ...(env && typeof env === 'object' ? env : process.env) };
  for (const key of DANGEROUS_CHILD_ENV_VARS) {
    delete safe[key];
  }
  return safe;
}

function normalizeSemver(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  const match = VALID_SEMVER_RE.exec(trimmed);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) {
    return null;
  }
  const pre = match[4] ? `-${match[4]}` : '';
  return `${major}.${minor}.${patch}${pre}`;
}

function parseSemverParts(raw) {
  const norm = normalizeSemver(raw);
  if (!norm) return null;
  const match = VALID_SEMVER_RE.exec(norm);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] || '',
  };
}

/**
 * Compare two semver strings (`a` vs `b`).
 * Returns 1 if a > b, -1 if a < b, 0 if equal, or null if either is invalid.
 */
function compareSemver(a, b) {
  const pa = parseSemverParts(a);
  const pb = parseSemverParts(b);
  if (!pa || !pb) return null;
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;
  // Release > prerelease of same core version
  if (!pa.prerelease && pb.prerelease) return 1;
  if (pa.prerelease && !pb.prerelease) return -1;
  if (pa.prerelease === pb.prerelease) return 0;
  return pa.prerelease > pb.prerelease ? 1 : -1;
}

function parseIntervalHours(raw, fallback = DEFAULT_INTERVAL_HOURS) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < MIN_INTERVAL_HOURS || n > MAX_INTERVAL_HOURS) {
    throw new Error(
      `Invalid auto-update interval "${raw}": expected integer hours between ${MIN_INTERVAL_HOURS} and ${MAX_INTERVAL_HOURS}`
    );
  }
  return n;
}

function parseEnvBool(raw) {
  if (raw === undefined || raw === null) return null;
  const s = String(raw).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
  if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  return null;
}

function hasNonEmptyEnv(env, name) {
  return Boolean(env && env[name] !== undefined && String(env[name]).trim() !== '');
}

function isEnclaveOrNoNetwork(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  return (
    parseEnvBool(safeEnv.CREW_ENCLAVE) === true ||
    parseEnvBool(safeEnv.CREW_NO_NETWORK) === true ||
    parseEnvBool(safeEnv.CREW_OFFLINE) === true
  );
}

function isCrewDesktopEnv(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  if (!hasNonEmptyEnv(safeEnv, 'CREW_APP')) return false;
  return parseEnvBool(safeEnv.CREW_APP) !== false;
}

function detectRuntimeHarness(env = process.env, explicitHarness = null) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;

  // Crew Desktop (`CREW_APP=1`) always takes precedence — never treat Desktop as a CLI harness
  if (isCrewDesktopEnv(safeEnv)) {
    return { host: 'crew', source: 'env:CREW_APP' };
  }

  if (explicitHarness !== null && explicitHarness !== undefined && String(explicitHarness).trim() !== '') {
    const val = String(explicitHarness).trim().toLowerCase();
    if (val !== 'auto') {
      if (!VALID_HARNESS_IDS.has(val)) {
        return { host: 'unknown', source: 'invalid' };
      }
      return { host: val, source: 'explicit' };
    }
  }

  if (hasNonEmptyEnv(safeEnv, 'CREW_HARNESS')) {
    const val = String(safeEnv.CREW_HARNESS).trim().toLowerCase();
    if (val && val !== 'auto') {
      if (!VALID_HARNESS_IDS.has(val)) {
        return { host: 'unknown', source: 'invalid' };
      }
      return { host: val, source: 'env:CREW_HARNESS' };
    }
  }

  for (const probe of ENV_PROBES) {
    for (const varName of probe.vars) {
      if (hasNonEmptyEnv(safeEnv, varName)) {
        if (varName === 'CREW_APP' && parseEnvBool(safeEnv[varName]) === false) continue;
        return { host: probe.host, source: `env:${varName}` };
      }
    }
  }

  return { host: 'unknown', source: 'undetected' };
}

function isRunningInCliHarness(env = process.env, explicitHarness = null) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  if (isCrewDesktopEnv(safeEnv)) {
    return { isCliHarness: false, harness: 'crew', source: 'env:CREW_APP' };
  }
  const detected = detectRuntimeHarness(safeEnv, explicitHarness);
  const host = detected && detected.host ? String(detected.host).toLowerCase() : 'unknown';
  return {
    isCliHarness: CLI_HARNESS_IDS.has(host),
    harness: host,
    source: (detected && detected.source) || 'none',
  };
}

function readInstalledVersion(rootDir = ROOT) {
  try {
    const resolvedRoot = path.resolve(rootDir);
    const pkgPath = path.join(resolvedRoot, 'package.json');
    assertNoAncestorSymlinks(pkgPath, 'package.json', resolvedRoot);
    const raw = readRegularFileBounded(pkgPath, 65536, 'package.json', resolvedRoot);
    const parsed = JSON.parse(raw);
    const ver = normalizeSemver(parsed && parsed.version);
    return ver || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

function readManifestVersionStrict(rootDir, relFile) {
  const resolvedRoot = path.resolve(rootDir);
  const target = path.join(resolvedRoot, relFile);
  assertNoAncestorSymlinks(target, relFile, resolvedRoot);
  const st = assertNotSymlinkIfExists(target, relFile);
  if (!st || !st.isFile()) return null;
  const raw = readRegularFileBounded(target, 65536, relFile, resolvedRoot);
  const parsed = JSON.parse(raw);
  return normalizeSemver(parsed && parsed.version);
}

function resolveAutoUpdatePaths(env = process.env) {
  const cfgDir = resolveCrewConfigDir(env);
  const autoUpdateDir = path.join(cfgDir, 'auto-update');
  return {
    cfgDir,
    autoUpdateDir,
    statePath: path.join(autoUpdateDir, `${PERSONA_ID}.json`),
    lockPath: path.join(autoUpdateDir, `${PERSONA_ID}.lock`),
    flashmobPersonaPath: path.join(cfgDir, 'registry', 'personas', 'flashmob.json'),
    flashmobConfigPath: path.join(cfgDir, 'auto-update.json'),
  };
}

/**
 * Determine whether CrewFlashMob is installed AND actively owns persona updates.
 *
 * Defers (`deferred: true`) ONLY when:
 *   1. `$CREW_CONFIG_DIR/registry/personas/flashmob.json` exists as a regular non-symlink file, AND
 *   2. CrewFlashMob's `$CREW_CONFIG_DIR/auto-update.json` (plus env overrides) does NOT disable
 *      `enabled` or `updatePersonas`.
 */
function checkFlashmobDeferral(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : process.env;
  const { cfgDir, flashmobPersonaPath, flashmobConfigPath } = resolveAutoUpdatePaths(safeEnv);

  let flashmobInstalled = false;
  try {
    assertNoAncestorSymlinks(flashmobPersonaPath, 'flashmob registry descriptor', cfgDir);
    const st = assertNotSymlinkIfExists(flashmobPersonaPath, 'flashmob registry descriptor');
    flashmobInstalled = Boolean(st && st.isFile());
  } catch {
    flashmobInstalled = false;
  }

  if (!flashmobInstalled) {
    return {
      deferred: false,
      flashmobInstalled: false,
      flashmobEnabled: false,
      flashmobUpdatePersonas: false,
      reason: 'flashmob_not_installed',
    };
  }

  let flashmobEnabled = true;
  let flashmobUpdatePersonas = true;
  try {
    assertNoAncestorSymlinks(flashmobConfigPath, 'flashmob auto-update config', cfgDir);
    const cfgSt = assertNotSymlinkIfExists(flashmobConfigPath, 'flashmob auto-update config');
    if (cfgSt && cfgSt.isFile() && cfgSt.size > 0 && cfgSt.size <= MAX_STATE_FILE_BYTES) {
      const raw = readRegularFileBounded(
        flashmobConfigPath,
        MAX_STATE_FILE_BYTES,
        'flashmob auto-update config',
        cfgDir
      );
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (typeof parsed.enabled === 'boolean') flashmobEnabled = parsed.enabled;
        if (typeof parsed.updatePersonas === 'boolean') flashmobUpdatePersonas = parsed.updatePersonas;
      }
    }
  } catch {
    // Missing or unreadable flashmob config falls back to CrewFlashMob defaults (enabled + updatePersonas)
  }

  if (parseEnvBool(safeEnv.CREW_AUTO_UPDATE) === false) {
    flashmobEnabled = false;
  }
  const envPersonas = parseEnvBool(safeEnv.CREW_AUTO_UPDATE_PERSONAS);
  if (envPersonas === false) {
    flashmobUpdatePersonas = false;
  } else if (envPersonas === true) {
    flashmobUpdatePersonas = true;
  }

  const deferred = flashmobEnabled && flashmobUpdatePersonas;
  return {
    deferred,
    flashmobInstalled: true,
    flashmobEnabled,
    flashmobUpdatePersonas,
    reason: deferred
      ? 'deferred_to_flashmob'
      : !flashmobEnabled
        ? 'flashmob_disabled'
        : 'flashmob_personas_disabled',
  };
}

function defaultAutoUpdateState(rootDir = ROOT) {
  return {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    personaId: PERSONA_ID,
    enabled: true,
    intervalHours: DEFAULT_INTERVAL_HOURS,
    installedVersion: readInstalledVersion(rootDir),
    latestVersion: null,
    lastCheckedAt: null,
    lastCheckStatus: 'idle',
    lastUpdatedAt: null,
    lastUpdatedFrom: null,
    lastHarness: null,
    lastError: null,
    sourceRepo: REPO_SLUG,
  };
}

function readAutoUpdateState(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const defaults = defaultAutoUpdateState(rootDir);
  const { cfgDir, statePath } = resolveAutoUpdatePaths(env);

  let merged = { ...defaults };
  try {
    assertNoAncestorSymlinks(statePath, 'auto-update config', cfgDir);
    const st = assertNotSymlinkIfExists(statePath, 'auto-update config');
    if (st && st.isFile() && st.size > 0 && st.size <= MAX_STATE_FILE_BYTES) {
      const raw = readRegularFileBounded(statePath, MAX_STATE_FILE_BYTES, 'auto-update config', cfgDir);
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const intervalHours =
          Number.isInteger(parsed.intervalHours) &&
          parsed.intervalHours >= MIN_INTERVAL_HOURS &&
          parsed.intervalHours <= MAX_INTERVAL_HOURS
            ? parsed.intervalHours
            : DEFAULT_INTERVAL_HOURS;
        merged = {
          ...defaults,
          enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : defaults.enabled,
          intervalHours,
          installedVersion: defaults.installedVersion,
          latestVersion: normalizeSemver(parsed.latestVersion),
          lastCheckedAt:
            typeof parsed.lastCheckedAt === 'string' && parsed.lastCheckedAt.trim()
              ? parsed.lastCheckedAt.trim()
              : null,
          lastCheckStatus:
            typeof parsed.lastCheckStatus === 'string' && parsed.lastCheckStatus.trim()
              ? sanitizeShortText(parsed.lastCheckStatus, 40)
              : 'idle',
          lastUpdatedAt:
            typeof parsed.lastUpdatedAt === 'string' && parsed.lastUpdatedAt.trim()
              ? parsed.lastUpdatedAt.trim()
              : null,
          lastUpdatedFrom: normalizeSemver(parsed.lastUpdatedFrom),
          lastHarness:
            typeof parsed.lastHarness === 'string' && parsed.lastHarness.trim()
              ? sanitizeShortText(parsed.lastHarness, 32)
              : null,
          lastError: sanitizeShortText(parsed.lastError, 160),
        };
      }
    }
  } catch {
    // Fail safe to defaults when absent, unreadable, or symlinked (never follow symlinks)
  }

  // Env kill-switches always override persisted enabled=true
  if (
    parseEnvBool(env.CREW_AUTO_UPDATE) === false ||
    parseEnvBool(env.STORYTELLER_AUTO_UPDATE) === false
  ) {
    merged.enabled = false;
  }

  return merged;
}

function writeAutoUpdateState(nextState, options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const { cfgDir, autoUpdateDir, statePath } = resolveAutoUpdatePaths(env);

  assertNotSymlinkIfExists(cfgDir, 'CREW_CONFIG_DIR');
  assertNoAncestorSymlinks(statePath, 'auto-update config', cfgDir);
  assertNotSymlinkIfExists(autoUpdateDir, 'auto-update dir');
  assertNotSymlinkIfExists(statePath, 'auto-update config');
  fs.mkdirSync(autoUpdateDir, { recursive: true, mode: 0o700 });

  const defaults = defaultAutoUpdateState(rootDir);
  const src = nextState && typeof nextState === 'object' ? nextState : {};
  const payload = {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    personaId: PERSONA_ID,
    enabled: typeof src.enabled === 'boolean' ? src.enabled : defaults.enabled,
    intervalHours: parseIntervalHours(src.intervalHours, defaults.intervalHours),
    installedVersion: normalizeSemver(src.installedVersion) || defaults.installedVersion,
    latestVersion: normalizeSemver(src.latestVersion),
    lastCheckedAt:
      typeof src.lastCheckedAt === 'string' && src.lastCheckedAt.trim()
        ? src.lastCheckedAt.trim()
        : null,
    lastCheckStatus: sanitizeShortText(src.lastCheckStatus, 40) || 'idle',
    lastUpdatedAt:
      typeof src.lastUpdatedAt === 'string' && src.lastUpdatedAt.trim()
        ? src.lastUpdatedAt.trim()
        : null,
    lastUpdatedFrom: normalizeSemver(src.lastUpdatedFrom),
    lastHarness: sanitizeShortText(src.lastHarness, 32),
    lastError: sanitizeShortText(src.lastError, 160),
    sourceRepo: REPO_SLUG,
  };

  writeAtomicNoFollow(
    statePath,
    `${JSON.stringify(payload, null, 2)}\n`,
    'auto-update config',
    0o600,
    cfgDir
  );
  return payload;
}

function updateAutoUpdateConfig(patch = {}, options = {}) {
  const current = readAutoUpdateState(options);
  const next = { ...current };
  if (patch.toggle === true) {
    next.enabled = !current.enabled;
  } else if (typeof patch.enabled === 'boolean') {
    next.enabled = patch.enabled;
  }
  if (patch.intervalHours !== undefined) {
    next.intervalHours = parseIntervalHours(patch.intervalHours, current.intervalHours);
  }
  return writeAutoUpdateState(next, options);
}

function isUpdateCheckDue(state, nowMs = Date.now()) {
  const s = state && typeof state === 'object' ? state : defaultAutoUpdateState();
  const intervalHours =
    Number.isInteger(s.intervalHours) &&
    s.intervalHours >= MIN_INTERVAL_HOURS &&
    s.intervalHours <= MAX_INTERVAL_HOURS
      ? s.intervalHours
      : DEFAULT_INTERVAL_HOURS;
  const intervalMs = intervalHours * 60 * 60 * 1000;

  if (!s.enabled) {
    return { due: false, reason: 'disabled', intervalMs, nextCheckAt: null };
  }
  if (!s.lastCheckedAt) {
    return { due: true, reason: 'never_checked', intervalMs, nextCheckAt: new Date(nowMs).toISOString() };
  }
  const lastMs = Date.parse(s.lastCheckedAt);
  if (!Number.isFinite(lastMs)) {
    return { due: true, reason: 'invalid_timestamp', intervalMs, nextCheckAt: new Date(nowMs).toISOString() };
  }
  const nextMs = lastMs + intervalMs;
  if (nowMs >= nextMs) {
    return { due: true, reason: 'interval_elapsed', intervalMs, nextCheckAt: new Date(nextMs).toISOString() };
  }
  return { due: false, reason: 'not_due', intervalMs, nextCheckAt: new Date(nextMs).toISOString() };
}

function tryAcquireUpdateLock(lockPath, autoUpdateDir, cfgDir, nowMs = Date.now()) {
  try {
    assertNotSymlinkIfExists(cfgDir, 'CREW_CONFIG_DIR');
    assertNoAncestorSymlinks(lockPath, 'auto-update lock', cfgDir);
    assertNotSymlinkIfExists(autoUpdateDir, 'auto-update dir');
    fs.mkdirSync(autoUpdateDir, { recursive: true, mode: 0o700 });

    const existing = assertNotSymlinkIfExists(lockPath, 'auto-update lock');
    if (existing) {
      if (!existing.isFile()) return null;
      const ageMs = nowMs - existing.mtimeMs;
      if (ageMs < LOCK_STALE_MS) {
        return null;
      }
      try {
        fs.unlinkSync(lockPath);
      } catch {
        return null;
      }
    }

    const openFlags =
      fs.constants.O_WRONLY |
      fs.constants.O_CREAT |
      fs.constants.O_EXCL |
      (fs.constants.O_NOFOLLOW || 0);
    const fd = fs.openSync(lockPath, openFlags, 0o600);
    try {
      fs.writeSync(
        fd,
        `${JSON.stringify({ pid: process.pid, startedAt: new Date(nowMs).toISOString() })}\n`
      );
    } finally {
      fs.closeSync(fd);
    }
    return () => {
      try {
        const st = fs.lstatSync(lockPath);
        if (!st.isSymbolicLink() && st.isFile()) {
          fs.unlinkSync(lockPath);
        }
      } catch {
        // ignore cleanup races
      }
    };
  } catch {
    return null;
  }
}

function fetchJsonHttps(
  urlString,
  { timeoutMs = DEFAULT_HTTP_TIMEOUT_MS, userAgent = 'storyteller-auto-update', httpsGet = https.get } = {},
  redirectsLeft = 3
) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(urlString);
    } catch (err) {
      reject(new Error(`Invalid URL: ${err.message}`));
      return;
    }
    if (parsedUrl.protocol !== 'https:') {
      reject(new Error('Refusing non-HTTPS update check URL'));
      return;
    }

    const req = httpsGet(
      parsedUrl,
      {
        headers: {
          'User-Agent': userAgent,
          Accept: 'application/vnd.github+json',
        },
        timeout: timeoutMs,
      },
      (res) => {
        const status = res.statusCode || 0;
        if (
          (status === 301 || status === 302 || status === 307 || status === 308) &&
          res.headers &&
          res.headers.location &&
          redirectsLeft > 0
        ) {
          if (typeof res.resume === 'function') res.resume();
          const nextUrl = new URL(res.headers.location, parsedUrl).toString();
          fetchJsonHttps(nextUrl, { timeoutMs, userAgent, httpsGet }, redirectsLeft - 1).then(resolve, reject);
          return;
        }
        if (status < 200 || status >= 300) {
          if (typeof res.resume === 'function') res.resume();
          reject(new Error(`HTTP ${status} from release check`));
          return;
        }
        const chunks = [];
        let total = 0;
        let aborted = false;
        res.on('data', (chunk) => {
          if (aborted) return;
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > MAX_GITHUB_RESPONSE_BYTES) {
            aborted = true;
            const err = new Error('Release metadata exceeded 256 KiB cap');
            if (typeof req.destroy === 'function') req.destroy(err);
            reject(err);
            return;
          }
          chunks.push(buf);
        });
        res.on('end', () => {
          if (aborted) return;
          try {
            const text = Buffer.concat(chunks, total).toString('utf8');
            resolve(JSON.parse(text));
          } catch (err) {
            reject(new Error(`Invalid release JSON: ${err.message}`));
          }
        });
      }
    );
    req.on('timeout', () => {
      const err = new Error(`Release check timed out after ${timeoutMs}ms`);
      if (typeof req.destroy === 'function') req.destroy(err);
      reject(err);
    });
    req.on('error', reject);
  });
}

function runGitSync(args, { cwd, env, timeoutMs = DEFAULT_GIT_TIMEOUT_MS, spawnSyncFn = spawnSync } = {}) {
  const res = spawnSyncFn('git', [...HARDENED_GIT_FLAGS, ...args], {
    cwd,
    env: scrubChildEnv(env),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 512 * 1024,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: Boolean(res && !res.error && res.status === 0),
    status: res && typeof res.status === 'number' ? res.status : 1,
    stdout: res && typeof res.stdout === 'string' ? res.stdout : '',
    stderr:
      res && typeof res.stderr === 'string'
        ? res.stderr
        : res && res.error
          ? res.error.message
          : '',
  };
}

function fetchLatestVersionViaGitTags({ env = process.env, timeoutMs = DEFAULT_GIT_TIMEOUT_MS } = {}) {
  const res = runGitSync(['ls-remote', '--tags', '--refs', REPO_GIT_URL, 'v*'], {
    env,
    timeoutMs,
  });
  if (!res.ok) return null;
  let best = null;
  for (const line of res.stdout.split(/\r?\n/)) {
    const idx = line.indexOf('refs/tags/');
    if (idx < 0) continue;
    const tag = line.slice(idx + 'refs/tags/'.length).trim();
    const ver = normalizeSemver(tag);
    if (!ver || ver.includes('-')) continue;
    if (!best || compareSemver(ver, best) > 0) {
      best = ver;
    }
  }
  return best;
}

async function fetchLatestReleaseVersion(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const installedVersion = opts.installedVersion || readInstalledVersion(opts.rootDir || ROOT);
  const timeoutMs =
    Number.isInteger(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_HTTP_TIMEOUT_MS;
  const fetchJson = typeof opts.fetchJson === 'function' ? opts.fetchJson : fetchJsonHttps;

  try {
    const body = await fetchJson(GITHUB_LATEST_RELEASE_URL, {
      timeoutMs,
      userAgent: `storyteller/${installedVersion}`,
    });
    const ver = normalizeSemver(body && (body.tag_name || body.name));
    if (ver && !ver.includes('-')) {
      return { ok: true, version: ver, source: 'github-releases' };
    }
    return { ok: false, version: null, error: 'Latest release did not contain a valid stable semver tag' };
  } catch (httpErr) {
    if (opts.noGitFallback) {
      return {
        ok: false,
        version: null,
        error: sanitizeShortText(httpErr && httpErr.message ? httpErr.message : String(httpErr), 140),
      };
    }
    const gitVer = fetchLatestVersionViaGitTags({
      env: opts.env || process.env,
      timeoutMs: Math.max(timeoutMs, 10000),
    });
    if (gitVer) {
      return { ok: true, version: gitVer, source: 'git-tags' };
    }
    return {
      ok: false,
      version: null,
      error: sanitizeShortText(httpErr && httpErr.message ? httpErr.message : String(httpErr), 140),
    };
  }
}

function runInstallAllScript(
  installScriptPath,
  { cwd, env, timeoutMs = DEFAULT_INSTALL_TIMEOUT_MS, spawnSyncFn = spawnSync } = {}
) {
  assertNoAncestorSymlinks(installScriptPath, 'scripts/install-all.js', cwd);
  const st = assertNotSymlinkIfExists(installScriptPath, 'scripts/install-all.js');
  if (!st || !st.isFile()) {
    return { ok: false, status: 1, stdout: '', stderr: 'scripts/install-all.js not found' };
  }
  const res = spawnSyncFn(process.execPath, [installScriptPath, '--no-pull'], {
    cwd,
    env: scrubChildEnv(env),
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: 1024 * 1024,
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    ok: Boolean(res && !res.error && res.status === 0),
    status: res && typeof res.status === 'number' ? res.status : 1,
    stdout: res && typeof res.stdout === 'string' ? res.stdout : '',
    stderr:
      res && typeof res.stderr === 'string'
        ? res.stderr
        : res && res.error
          ? res.error.message
          : '',
  };
}

function applyStorytellerUpdate({
  latestVersion,
  rootDir = ROOT,
  env = process.env,
  repoGitUrl = REPO_GIT_URL,
  runGit = runGitSync,
  runInstall = runInstallAllScript,
} = {}) {
  const resolvedRoot = path.resolve(rootDir);
  const hasGitDir = fs.existsSync(path.join(resolvedRoot, '.git'));

  // Strategy 1: Local git checkout — NEVER overwrite dirty worktrees; fast-forward only on clean `main` + `origin`
  if (hasGitDir) {
    const statusRes = runGit(['status', '--porcelain'], { cwd: resolvedRoot, env, timeoutMs: 3000 });
    if (!statusRes.ok || statusRes.stdout.trim() !== '') {
      return {
        ok: false,
        skippedDirtyWorktree: true,
        error: 'Local git checkout has uncommitted changes; skipping automatic update',
      };
    }

    const branchRes = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: resolvedRoot, env, timeoutMs: 3000 });
    const remotesRes = runGit(['remote'], { cwd: resolvedRoot, env, timeoutMs: 3000 });
    const remotes = remotesRes.ok
      ? remotesRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      : [];

    if (branchRes.ok && branchRes.stdout.trim() === 'main' && remotes.includes('origin')) {
      const pullRes = runGit(['pull', '--ff-only', 'origin', 'main', '--tags'], {
        cwd: resolvedRoot,
        env,
        timeoutMs: DEFAULT_GIT_TIMEOUT_MS,
      });
      if (!pullRes.ok) {
        return {
          ok: false,
          error: sanitizeShortText(pullRes.stderr || 'git pull --ff-only failed', 140),
        };
      }
      const installScript = path.join(resolvedRoot, 'scripts', 'install-all.js');
      const syncRes = runInstall(installScript, { cwd: resolvedRoot, env });
      if (!syncRes.ok) {
        return {
          ok: false,
          error: sanitizeShortText(syncRes.stderr || 'install-all sync failed', 140),
        };
      }
      return {
        ok: true,
        method: 'git-ff-install',
        installedVersion: readInstalledVersion(resolvedRoot),
      };
    }
  }

  // Strategy 2: Standalone/installed copy — shallow-clone release tag `v<latest>` into a private temp dir,
  // verify manifest version strictly matches the tag, and sync installed harnesses via scripts/install-all.js
  const safeVer = normalizeSemver(latestVersion);
  if (!safeVer || safeVer.includes('-')) {
    return { ok: false, error: 'Invalid target version for standalone update' };
  }
  let parsedRepoUrl;
  try {
    parsedRepoUrl = new URL(repoGitUrl);
  } catch {
    return { ok: false, error: 'Invalid repository URL for standalone update' };
  }
  if (parsedRepoUrl.protocol !== 'https:') {
    return { ok: false, error: 'Refusing non-HTTPS repository URL for standalone update' };
  }

  const tmpDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `storyteller-auto-update-${crypto.randomBytes(4).toString('hex')}-`)
  );
  try {
    if (process.platform !== 'win32') {
      try {
        fs.chmodSync(tmpDir, 0o700);
      } catch {
        // best-effort private permissions
      }
    }
    const cloneDir = path.join(tmpDir, 'repo');
    const cloneRes = runGit(
      ['clone', '--depth', '1', '--branch', `v${safeVer}`, parsedRepoUrl.toString(), cloneDir],
      { cwd: tmpDir, env, timeoutMs: DEFAULT_GIT_TIMEOUT_MS }
    );
    if (!cloneRes.ok) {
      return {
        ok: false,
        error: sanitizeShortText(cloneRes.stderr || `git clone v${safeVer} failed`, 140),
      };
    }

    const clonedPkgVersion = readManifestVersionStrict(cloneDir, 'package.json');
    if (clonedPkgVersion !== safeVer) {
      return {
        ok: false,
        error: `Cloned tag v${safeVer} package.json version mismatch (${clonedPkgVersion || 'missing'})`,
      };
    }
    const clonedPersonaVersion = readManifestVersionStrict(cloneDir, 'crew-persona.json');
    if (clonedPersonaVersion && clonedPersonaVersion !== safeVer) {
      return {
        ok: false,
        error: `Cloned tag v${safeVer} crew-persona.json version mismatch (${clonedPersonaVersion})`,
      };
    }

    const installScript = path.join(cloneDir, 'scripts', 'install-all.js');
    const syncRes = runInstall(installScript, { cwd: cloneDir, env });
    if (!syncRes.ok) {
      return {
        ok: false,
        error: sanitizeShortText(syncRes.stderr || 'install-all sync failed', 140),
      };
    }
    return {
      ok: true,
      method: 'release-clone-install',
      installedVersion: clonedPkgVersion,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * Check for StoryTeller updates (every `intervalHours`, default 24h) and apply
 * automatically ONLY when running standalone (not deferred to CrewFlashMob),
 * not in enclave/no-network mode, and inside a supported CLI harness.
 */
async function checkAndMaybeAutoUpdate(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const rootDir = opts.rootDir || ROOT;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const force = Boolean(opts.force);
  const checkOnly = Boolean(opts.checkOnly);
  const fetchLatest = typeof opts.fetchLatest === 'function' ? opts.fetchLatest : fetchLatestReleaseVersion;
  const applyUpdate = typeof opts.applyUpdate === 'function' ? opts.applyUpdate : applyStorytellerUpdate;

  const state = readAutoUpdateState({ env, rootDir });
  const installedVersion = readInstalledVersion(rootDir);
  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);

  if (!force && !state.enabled) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'skipped_disabled',
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  if (isEnclaveOrNoNetwork(env)) {
    const nextState = writeAutoUpdateState(
      {
        ...state,
        installedVersion,
        lastCheckStatus: 'skipped_enclave',
        lastHarness: harnessInfo.harness,
        lastError: null,
      },
      { env, rootDir }
    );
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'skipped_enclave',
      installedVersion,
      latestVersion: nextState.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state: nextState,
    };
  }

  // Defer cleanly to CrewFlashMob's 8-hour updater whenever it is installed and active for personas
  if (!opts.ignoreFlashmob) {
    const deferral = checkFlashmobDeferral(env);
    if (deferral.deferred) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          lastCheckStatus: 'deferred_to_flashmob',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: false,
        updated: false,
        deferred: true,
        status: 'deferred_to_flashmob',
        reason: deferral.reason,
        installedVersion,
        latestVersion: nextState.latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }
  }

  const dueInfo = isUpdateCheckDue(state, nowMs);
  if (!force && !dueInfo.due) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: state.lastCheckStatus || 'not_due',
      reason: dueInfo.reason,
      nextCheckAt: dueInfo.nextCheckAt,
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  const { cfgDir, autoUpdateDir, lockPath } = resolveAutoUpdatePaths(env);
  const releaseLock = tryAcquireUpdateLock(lockPath, autoUpdateDir, cfgDir, nowMs);
  if (!releaseLock) {
    return {
      ok: true,
      checked: false,
      updated: false,
      status: 'locked',
      installedVersion,
      latestVersion: state.latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: harnessInfo.isCliHarness,
      state,
    };
  }

  try {
    const latestRes = await fetchLatest({
      installedVersion,
      env,
      rootDir,
      timeoutMs: opts.timeoutMs,
    });
    if (!latestRes || !latestRes.ok || !normalizeSemver(latestRes.version)) {
      const errMsg = sanitizeShortText(
        (latestRes && latestRes.error) || 'Failed to resolve latest release version',
        160
      );
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'error',
          lastHarness: harnessInfo.harness,
          lastError: errMsg,
        },
        { env, rootDir }
      );
      return {
        ok: false,
        checked: true,
        updated: false,
        status: 'error',
        error: errMsg,
        installedVersion,
        latestVersion: nextState.latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    const latestVersion = normalizeSemver(latestRes.version);
    const cmp = compareSemver(latestVersion, installedVersion);

    if (cmp === null || cmp <= 0) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'up_to_date',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        status: 'up_to_date',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    // Newer version is available
    if (checkOnly) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'update_available',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        updateAvailable: true,
        status: 'update_available',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: harnessInfo.isCliHarness,
        state: nextState,
      };
    }

    if (!harnessInfo.isCliHarness && !opts.allowNonCli) {
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'skipped_non_cli',
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: false,
        updateAvailable: true,
        status: 'skipped_non_cli',
        installedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: false,
        state: nextState,
      };
    }

    const applyRes = await applyUpdate({
      installedVersion,
      latestVersion,
      rootDir,
      env,
      harness: harnessInfo.harness,
    });

    if (applyRes && applyRes.ok) {
      const updatedVersion = normalizeSemver(applyRes.installedVersion) || latestVersion;
      const nextState = writeAutoUpdateState(
        {
          ...state,
          installedVersion: updatedVersion,
          latestVersion,
          lastCheckedAt: nowIso,
          lastCheckStatus: 'updated',
          lastUpdatedAt: nowIso,
          lastUpdatedFrom: installedVersion,
          lastHarness: harnessInfo.harness,
          lastError: null,
        },
        { env, rootDir }
      );
      return {
        ok: true,
        checked: true,
        updated: true,
        status: 'updated',
        method: applyRes.method || 'auto',
        previousVersion: installedVersion,
        installedVersion: updatedVersion,
        latestVersion,
        harness: harnessInfo.harness,
        isCliHarness: true,
        state: nextState,
      };
    }

    const applyErr = sanitizeShortText(
      (applyRes && applyRes.error) || 'Failed to apply StoryTeller update',
      160
    );
    const nextStatus = applyRes && applyRes.skippedDirtyWorktree ? 'update_available' : 'error';
    const nextState = writeAutoUpdateState(
      {
        ...state,
        installedVersion,
        latestVersion,
        lastCheckedAt: nowIso,
        lastCheckStatus: nextStatus,
        lastHarness: harnessInfo.harness,
        lastError: applyErr,
      },
      { env, rootDir }
    );
    return {
      ok: nextStatus === 'update_available',
      checked: true,
      updated: false,
      updateAvailable: true,
      status: nextStatus,
      error: applyErr,
      installedVersion,
      latestVersion,
      harness: harnessInfo.harness,
      isCliHarness: true,
      state: nextState,
    };
  } finally {
    releaseLock();
  }
}

/**
 * Fast (< 1 ms) non-blocking trigger called by StoryTeller's lightweight hook
 * (`hooks/session-start.js`). Emits strictly 0 stdout bytes and spawns a detached,
 * unref'd background updater ONLY when:
 *   1. Not in test context (`NODE_TEST_CONTEXT`)
 *   2. Not in enclave / no-network mode (`CREW_ENCLAVE=1` / `CREW_NO_NETWORK=1` / `CREW_OFFLINE=1`)
 *   3. Running inside a supported CLI harness (never Crew Desktop `CREW_APP=1`)
 *   4. CrewFlashMob is NOT actively managing persona updates
 *   5. Auto-update is enabled and >= `intervalHours` (default 24h) have elapsed
 *   6. No active (< 5m) update lock exists
 */
function maybeSpawnBackgroundUpdateCheck(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const spawnFn = typeof opts.spawn === 'function' ? opts.spawn : spawn;

  if (
    env.NODE_TEST_CONTEXT &&
    !opts.allowInTest &&
    parseEnvBool(env.CREW_AUTO_UPDATE_ALLOW_IN_TEST) !== true
  ) {
    return { spawned: false, reason: 'test_context' };
  }
  if (isEnclaveOrNoNetwork(env)) {
    return { spawned: false, reason: 'enclave' };
  }

  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);
  if (!harnessInfo.isCliHarness) {
    return { spawned: false, reason: 'non_cli_harness', harness: harnessInfo.harness };
  }

  const state = readAutoUpdateState({ env, rootDir: opts.rootDir || ROOT });
  if (!state.enabled) {
    return { spawned: false, reason: 'disabled', nextCheckAt: null };
  }

  const deferral = checkFlashmobDeferral(env);
  if (deferral.deferred) {
    return { spawned: false, reason: 'deferred_to_flashmob', harness: harnessInfo.harness };
  }

  const due = isUpdateCheckDue(state, nowMs);
  if (!due.due) {
    return { spawned: false, reason: due.reason, nextCheckAt: due.nextCheckAt };
  }

  const { cfgDir, lockPath } = resolveAutoUpdatePaths(env);
  try {
    assertNoAncestorSymlinks(lockPath, 'auto-update lock', cfgDir);
    const lockSt = assertNotSymlinkIfExists(lockPath, 'auto-update lock');
    if (lockSt) {
      if (!lockSt.isFile()) return { spawned: false, reason: 'lock_error' };
      if (nowMs - lockSt.mtimeMs < LOCK_STALE_MS) {
        return { spawned: false, reason: 'locked' };
      }
    }
  } catch {
    return { spawned: false, reason: 'lock_error' };
  }

  const cliPath = opts.cliPath || SELF_CLI_PATH;
  const child = spawnFn(
    process.execPath,
    [cliPath, 'check', '--background', '--harness', harnessInfo.harness],
    {
      detached: true,
      stdio: 'ignore',
      env: scrubChildEnv(env),
      shell: false,
      windowsHide: true,
    }
  );
  if (child && typeof child.unref === 'function') {
    child.unref();
  }
  return { spawned: true, reason: due.reason, harness: harnessInfo.harness };
}

function getAutoUpdateStatusSummary(options = {}) {
  const opts = options && typeof options === 'object' ? options : {};
  const env = opts.env && typeof opts.env === 'object' ? opts.env : process.env;
  const nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const state = readAutoUpdateState({ env, rootDir: opts.rootDir || ROOT });
  const due = isUpdateCheckDue(state, nowMs);
  const harnessInfo = isRunningInCliHarness(env, opts.harness || null);
  const deferral = checkFlashmobDeferral(env);
  return {
    schemaVersion: AUTO_UPDATE_SCHEMA_VERSION,
    personaId: PERSONA_ID,
    enabled: state.enabled,
    intervalHours: state.intervalHours,
    installedVersion: state.installedVersion,
    latestVersion: state.latestVersion,
    lastCheckedAt: state.lastCheckedAt,
    nextCheckAt: due.nextCheckAt,
    checkDue: !deferral.deferred && due.due,
    status: deferral.deferred ? 'deferred_to_flashmob' : state.lastCheckStatus,
    deferredToFlashmob: deferral.deferred,
    flashmobInstalled: deferral.flashmobInstalled,
    lastUpdatedAt: state.lastUpdatedAt,
    lastUpdatedFrom: state.lastUpdatedFrom,
    lastError: state.lastError,
    harness: harnessInfo.harness,
    isCliHarness: harnessInfo.isCliHarness,
    enclaveBlocked: isEnclaveOrNoNetwork(env),
  };
}

function formatBoundedJson(obj) {
  const raw = `${JSON.stringify(obj, null, 2)}\n`;
  if (Buffer.byteLength(raw, 'utf8') <= MAX_AUTO_UPDATE_CLI_BYTES) return raw;
  const compact = `${JSON.stringify(obj)}\n`;
  if (Buffer.byteLength(compact, 'utf8') <= MAX_AUTO_UPDATE_CLI_BYTES) return compact;
  return `${JSON.stringify({
    ok: Boolean(obj && obj.ok !== false),
    status: (obj && obj.status) || 'truncated',
    error: 'Output exceeded 8 KiB CLI cap',
  })}\n`;
}

function formatHumanStatus(summary) {
  const lines = [
    `StoryTeller Solo Auto-Update (v${summary.installedVersion})`,
    `  enabled           : ${summary.enabled ? 'ENABLED' : 'DISABLED'} (interval: ${summary.intervalHours}h)`,
    `  status            : ${summary.status}`,
    `  flashmob deferral : ${summary.deferredToFlashmob ? 'DEFERRED (CrewFlashMob 8h updater owns persona updates)' : summary.flashmobInstalled ? 'ACTIVE (FlashMob present but persona updates disabled)' : 'SOLO (standalone 24h mode)'}`,
    `  harness           : ${summary.harness} (${summary.isCliHarness ? 'CLI' : 'non-CLI'})`,
    `  enclave/offline   : ${summary.enclaveBlocked ? 'BLOCKED' : 'open'}`,
    `  latest version    : ${summary.latestVersion || 'unknown'}`,
    `  last checked      : ${summary.lastCheckedAt || 'never'}`,
    `  next check        : ${summary.nextCheckAt || 'n/a'}`,
  ];
  if (summary.lastError) {
    lines.push(`  last error        : ${summary.lastError}`);
  }
  return `${lines.join('\n')}\n`;
}

async function runCli(argv = process.argv.slice(2), options = {}) {
  const args = Array.isArray(argv) ? argv.map(String) : [];
  const env = options.env && typeof options.env === 'object' ? options.env : process.env;
  const rootDir = options.rootDir || ROOT;
  const sub = args[0] && !args[0].startsWith('-') ? args[0].toLowerCase() : 'status';
  const rest = args[0] && !args[0].startsWith('-') ? args.slice(1) : args;

  let json = false;
  let background = false;
  let force = false;
  let checkOnly = false;
  let ignoreFlashmob = false;
  let harness = null;
  let enableFlag = false;
  let disableFlag = false;
  let toggleFlag = false;
  let intervalHours = undefined;

  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    if (arg === '--json') json = true;
    else if (arg === '--background') background = true;
    else if (arg === '--force') force = true;
    else if (arg === '--check-only') checkOnly = true;
    else if (arg === '--ignore-flashmob') ignoreFlashmob = true;
    else if (arg === '--enable') enableFlag = true;
    else if (arg === '--disable') disableFlag = true;
    else if (arg === '--toggle') toggleFlag = true;
    else if (arg === '--harness') {
      harness = rest[i + 1] || null;
      i += 1;
    } else if (arg.startsWith('--harness=')) {
      harness = arg.slice('--harness='.length);
    } else if (arg === '--interval-hours') {
      intervalHours = rest[i + 1];
      i += 1;
    } else if (arg.startsWith('--interval-hours=')) {
      intervalHours = arg.slice('--interval-hours='.length);
    } else if (arg === '--help' || arg === '-h') {
      return {
        ok: true,
        exitCode: 0,
        stdout: [
          'Usage: node lib/auto-update.js <status|check|config> [options]',
          '',
          'Commands:',
          '  status                         Show current solo auto-update status & deferral state',
          '  check                          Run 24h auto-update check (and apply in CLI harnesses)',
          '  config                         Update persisted enabled/intervalHours settings',
          '',
          'Options:',
          '  --json                         Emit compact JSON (<= 8 KiB)',
          '  --background                   Run quietly (0 stdout bytes)',
          '  --force                        Bypass 24h cadence throttle',
          '  --check-only                   Check latest version without applying updates',
          '  --ignore-flashmob              Run even if CrewFlashMob persona updater is active',
          '  --harness <id>                 Explicit harness ID',
          '  --enable | --disable | --toggle  Configure auto-update enabled state',
          '  --interval-hours <1..168>      Set check interval in hours (default: 24)',
        ].join('\n') + '\n',
      };
    } else {
      throw new Error(`Unknown auto-update option: ${arg}`);
    }
  }

  if (sub === 'status') {
    const summary = getAutoUpdateStatusSummary({ env, rootDir, harness });
    return {
      ok: true,
      exitCode: 0,
      data: summary,
      stdout: background ? '' : json ? formatBoundedJson(summary) : formatHumanStatus(summary),
    };
  }

  if (sub === 'config') {
    const modeCount = [enableFlag, disableFlag, toggleFlag].filter(Boolean).length;
    if (modeCount > 1) {
      throw new Error('Specify at most one of --enable, --disable, or --toggle');
    }
    const patch = {};
    if (enableFlag) patch.enabled = true;
    if (disableFlag) patch.enabled = false;
    if (toggleFlag) patch.toggle = true;
    if (intervalHours !== undefined) patch.intervalHours = parseIntervalHours(intervalHours);
    const saved = updateAutoUpdateConfig(patch, { env, rootDir });
    return {
      ok: true,
      exitCode: 0,
      data: saved,
      stdout: background ? '' : json ? formatBoundedJson(saved) : formatHumanStatus(getAutoUpdateStatusSummary({ env, rootDir, harness })),
    };
  }

  if (sub === 'check') {
    const res = await checkAndMaybeAutoUpdate({
      env,
      rootDir,
      force,
      checkOnly,
      ignoreFlashmob,
      harness,
      ...(typeof options.fetchLatest === 'function' ? { fetchLatest: options.fetchLatest } : {}),
      ...(typeof options.applyUpdate === 'function' ? { applyUpdate: options.applyUpdate } : {}),
    });
    return {
      ok: Boolean(res.ok),
      exitCode: res.ok ? 0 : 1,
      data: res,
      stdout: background ? '' : json ? formatBoundedJson(res) : formatHumanStatus(getAutoUpdateStatusSummary({ env, rootDir, harness })),
    };
  }

  throw new Error(`Unknown auto-update command: ${sub} (expected status, check, or config)`);
}

module.exports = {
  PERSONA_ID,
  AUTO_UPDATE_SCHEMA_VERSION,
  DEFAULT_INTERVAL_HOURS,
  MIN_INTERVAL_HOURS,
  MAX_INTERVAL_HOURS,
  MAX_STATE_FILE_BYTES,
  MAX_GITHUB_RESPONSE_BYTES,
  DEFAULT_HTTP_TIMEOUT_MS,
  LOCK_STALE_MS,
  MAX_AUTO_UPDATE_CLI_BYTES,
  CLI_HARNESS_IDS,
  HARDENED_GIT_FLAGS,
  REPO_SLUG,
  REPO_GIT_URL,
  GITHUB_LATEST_RELEASE_URL,
  readInstalledVersion,
  normalizeSemver,
  compareSemver,
  parseIntervalHours,
  parseEnvBool,
  isEnclaveOrNoNetwork,
  isCrewDesktopEnv,
  detectRuntimeHarness,
  isRunningInCliHarness,
  resolveAutoUpdatePaths,
  checkFlashmobDeferral,
  defaultAutoUpdateState,
  readAutoUpdateState,
  writeAutoUpdateState,
  updateAutoUpdateConfig,
  isUpdateCheckDue,
  tryAcquireUpdateLock,
  fetchJsonHttps,
  fetchLatestReleaseVersion,
  applyStorytellerUpdate,
  checkAndMaybeAutoUpdate,
  maybeSpawnBackgroundUpdateCheck,
  getAutoUpdateStatusSummary,
  runCli,
};

if (require.main === module) {
  runCli(process.argv.slice(2))
    .then((res) => {
      if (res && res.stdout) process.stdout.write(res.stdout);
      process.exitCode = res && typeof res.exitCode === 'number' ? res.exitCode : 0;
    })
    .catch((err) => {
      if (!process.argv.includes('--background')) {
        process.stderr.write(`${err && err.message ? err.message : String(err)}\n`);
      }
      process.exitCode = 1;
    });
}
