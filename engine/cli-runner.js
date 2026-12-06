#!/usr/bin/env node
'use strict';
/**
 * Safe On-Demand Bounded CLI Runner for StoryTeller (`engine/cli-runner.js`).
 *
 * Wraps optional external CLI accelerators (`lychee`, `lighthouse`, `jq`, `html-validate`)
 * with strict security, enclave, and context-budget guarantees:
 *  - `shell: false` everywhere (strict argv arrays; zero shell interpolation)
 *  - Scrubbed child environment via `engine/datasets.js:scrubChildEnv`
 *  - Windows `.cmd`/`.bat` -> sibling `.ps1` safe invocation via `resolveWindowsSafeInvocation`
 *  - Unconditional Chrome safety flags (`--use-mock-keychain`, `--password-store=basic`)
 *    on every Lighthouse / headless Chrome launch via `CHROME_SAFE_FLAGS` & `buildLighthouseArgs`
 *  - `--enclave` mode blocks live remote URL audits (`lighthouse`, online `lychee`) while
 *    allowing offline local checks (`lychee --offline`, `html-validate`, `jq`)
 *  - Strict `<= 8192`-byte compact JSON stdout summary; bulky raw reports write ONLY to
 *    `.local/` or an explicit `--out <path>` via `lib/fs-safe.js:writeAtomicNoFollow`
 *    (refusing protected Crew stores, `.ai-audit/`, symlinks, and `..` traversal)
 *  - NEVER auto-installs missing tools; returns an explicit opt-in install hint instead.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  resolveCrewConfigDir,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  parseJsonPlainObject,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');
const {
  MAX_DATASET_OUTPUT_BYTES,
  scrubChildEnv,
  truncateUtf8String,
  scrubSecretsInString,
  scrubSecretsInValue,
} = require('./datasets');
const { assertNotProtectedOutputPath } = require('./copy-seo-lint');
const { STORYTELLER_FILE } = require('../hooks/ledger');
const { REGULATED_ENCLAVES } = require('../hooks/memory');
const {
  TOOL_CATALOG,
  findExecutable,
  resolveWindowsSafeInvocation,
} = require('../scripts/install-tools');

const MAX_OUTPUT_BYTES = MAX_DATASET_OUTPUT_BYTES; // 8192
const MAX_RAW_CAPTURE_BYTES = 10 * 1024 * 1024; // 10 MiB bounded spawn capture
const MAX_LEDGER_BYTES = 512 * 1024;
const MAX_STDERR_BYTES = 1024;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//;
const WINDOW_SIZE_VALUE_RE = /^\d{2,5},\d{2,5}$/;
const LANG_VALUE_RE = /^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;
const SCALE_FACTOR_VALUE_RE = /^[1-4](?:\.[0-9]{1,2})?$/;

const BLOCKED_CLOUD_METADATA_HOSTS = Object.freeze(
  new Set([
    '169.254.169.254',
    '169.254.170.2',
    'metadata.google.internal',
    'metadata.goog',
    'fd00:ec2::254',
    '[fd00:ec2::254]',
  ])
);

const ALLOWED_EXTRA_CHROME_BARE_FLAGS = Object.freeze(
  new Set([
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-default-apps',
    '--disable-sync',
    '--mute-audio',
    '--no-first-run',
    '--no-sandbox',
    '--use-mock-keychain',
  ])
);

const SUPPORTED_TOOLS = Object.freeze(['lychee', 'lighthouse', 'jq', 'html-validate']);
const SUPPORTED_TOOL_SET = new Set(SUPPORTED_TOOLS);

const CHROME_SAFE_FLAGS = Object.freeze([
  '--headless=new',
  '--no-sandbox',
  '--use-mock-keychain',
  '--password-store=basic',
]);

const DEFAULT_LIGHTHOUSE_CATEGORIES = Object.freeze([
  'performance',
  'accessibility',
  'best-practices',
  'seo',
]);

const DEFAULT_TIMEOUTS_MS = Object.freeze({
  lychee: 30000,
  lighthouse: 60000,
  jq: 10000,
  'html-validate': 20000,
});

function createRunnerError(message, { exitCode = 1, code = 'RUNNER_ERROR' } = {}) {
  const err = new Error(message);
  err.exitCode = exitCode;
  err.code = code;
  return err;
}

function byteLengthJson(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

function hasPathTraversalSegment(rawPath) {
  const normalized = String(rawPath || '').replace(/\\/g, '/');
  return normalized.split('/').includes('..');
}

function assertCleanPathInput(rawPath, label) {
  if (typeof rawPath !== 'string' || !rawPath.trim() || CONTROL_CHAR_RE.test(rawPath)) {
    throw createRunnerError(
      `Invalid ${label}: expected non-empty path without control characters`,
      { exitCode: 2, code: 'INVALID_PATH' }
    );
  }
  if (hasPathTraversalSegment(rawPath)) {
    throw createRunnerError(`Invalid ${label}: path traversal ("..") rejected (${rawPath})`, {
      exitCode: 2,
      code: 'PATH_TRAVERSAL',
    });
  }
}

function isRemoteTarget(target) {
  if (typeof target !== 'string') return false;
  const trimmed = target.trim();
  return URL_SCHEME_RE.test(trimmed);
}

function validateAuditUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw createRunnerError('Invalid URL: expected non-empty http:// or https:// URL', {
      exitCode: 2,
      code: 'INVALID_URL',
    });
  }
  const trimmed = rawUrl.trim();
  if (CONTROL_CHAR_RE.test(trimmed) || /\s/.test(trimmed) || trimmed.startsWith('-')) {
    throw createRunnerError('Invalid URL: control characters, whitespace, or leading dash rejected', {
      exitCode: 2,
      code: 'INVALID_URL',
    });
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw createRunnerError(`Invalid URL: unable to parse "${trimmed}"`, {
      exitCode: 2,
      code: 'INVALID_URL',
    });
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw createRunnerError(
      `Invalid URL protocol "${parsed.protocol}": only http: and https: are allowed`,
      { exitCode: 2, code: 'INVALID_URL' }
    );
  }
  if (!parsed.hostname) {
    throw createRunnerError('Invalid URL: missing hostname', {
      exitCode: 2,
      code: 'INVALID_URL',
    });
  }
  if (parsed.username || parsed.password) {
    throw createRunnerError('Invalid URL: embedded credentials are not allowed', {
      exitCode: 2,
      code: 'INVALID_URL',
    });
  }
  if (BLOCKED_CLOUD_METADATA_HOSTS.has(parsed.hostname.toLowerCase())) {
    throw createRunnerError(
      `Invalid URL: cloud metadata host "${parsed.hostname}" is blocked`,
      { exitCode: 2, code: 'INVALID_URL' }
    );
  }
  return parsed.toString();
}

function normalizeExtraChromeFlag(rawFlag) {
  const flag = String(rawFlag || '').trim();
  if (!flag) return null;
  if (CONTROL_CHAR_RE.test(flag) || /\s/.test(flag) || !flag.startsWith('--')) {
    throw createRunnerError(`Unsafe Chrome flag rejected: ${flag}`, {
      exitCode: 2,
      code: 'UNSAFE_FLAG',
    });
  }
  const eqIdx = flag.indexOf('=');
  const switchName = (eqIdx === -1 ? flag : flag.slice(0, eqIdx)).toLowerCase();
  const value = eqIdx === -1 ? null : flag.slice(eqIdx + 1);

  if (switchName === '--password-store') {
    if (value !== 'basic') {
      throw createRunnerError(
        'Cannot override --password-store=basic on headless Chrome/Lighthouse launches',
        { exitCode: 2, code: 'UNSAFE_FLAG' }
      );
    }
    return '--password-store=basic';
  }
  if (switchName === '--headless') {
    if (value !== 'new') {
      throw createRunnerError(
        'Cannot override --headless=new on headless Chrome/Lighthouse launches',
        { exitCode: 2, code: 'UNSAFE_FLAG' }
      );
    }
    return '--headless=new';
  }
  if (value === null) {
    if (!ALLOWED_EXTRA_CHROME_BARE_FLAGS.has(switchName)) {
      throw createRunnerError(`Unsafe Chrome flag rejected: ${flag}`, {
        exitCode: 2,
        code: 'UNSAFE_FLAG',
      });
    }
    return switchName;
  }
  if (switchName === '--window-size' && WINDOW_SIZE_VALUE_RE.test(value)) {
    return `--window-size=${value}`;
  }
  if (switchName === '--lang' && LANG_VALUE_RE.test(value)) {
    return `--lang=${value}`;
  }
  if (switchName === '--force-device-scale-factor' && SCALE_FACTOR_VALUE_RE.test(value)) {
    return `--force-device-scale-factor=${value}`;
  }
  throw createRunnerError(`Unsafe Chrome flag rejected: ${flag}`, {
    exitCode: 2,
    code: 'UNSAFE_FLAG',
  });
}

/**
 * Build Lighthouse CLI argv array with unconditional Chrome keychain/password-store
 * safety flags (`--use-mock-keychain`, `--password-store=basic`, `--headless=new`, `--no-sandbox`).
 */
function buildLighthouseArgs(url, outPath, options = {}) {
  const safeUrl = validateAuditUrl(url);
  assertCleanPathInput(outPath, 'Lighthouse output path');
  const cleanOutPath = outPath.trim();

  const extraFlags = Array.isArray(options.chromeFlags) ? options.chromeFlags : [];
  const mandatorySet = new Set(CHROME_SAFE_FLAGS);
  const validatedExtras = [];
  for (const rawFlag of extraFlags) {
    const normalized = normalizeExtraChromeFlag(rawFlag);
    if (!normalized) continue;
    if (!mandatorySet.has(normalized) && !validatedExtras.includes(normalized)) {
      validatedExtras.push(normalized);
    }
  }
  // Place mandatory keychain/password-store flags LAST so Chromium last-value-wins preserves them
  const mergedFlags = [...validatedExtras, ...CHROME_SAFE_FLAGS];

  const rawCategories = Array.isArray(options.categories) && options.categories.length > 0
    ? options.categories.map((c) => String(c).trim().toLowerCase()).filter(Boolean)
    : [...DEFAULT_LIGHTHOUSE_CATEGORIES];
  const invalidCategories = rawCategories.filter((c) => !DEFAULT_LIGHTHOUSE_CATEGORIES.includes(c));
  if (rawCategories.length === 0 || invalidCategories.length > 0) {
    throw createRunnerError(
      `Invalid Lighthouse categories (${invalidCategories.join(', ') || 'empty'}): expected subset of ${DEFAULT_LIGHTHOUSE_CATEGORIES.join(', ')}`,
      { exitCode: 2, code: 'INVALID_ARG' }
    );
  }
  const validCategories = [...new Set(rawCategories)];

  return [
    safeUrl,
    '--output=json',
    `--output-path=${cleanOutPath}`,
    '--quiet',
    `--only-categories=${validCategories.join(',')}`,
    `--chrome-flags=${mergedFlags.join(' ')}`,
  ];
}

function getEnvValue(env, targetKey) {
  if (!env || typeof env !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(env, targetKey) && env[targetKey] !== undefined) {
    return env[targetKey];
  }
  const upper = String(targetKey).toUpperCase();
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && k.toUpperCase() === upper) {
      return v;
    }
  }
  return undefined;
}

function readLedgerEnclave(cwd) {
  let current = path.resolve(cwd || process.cwd());
  for (let depth = 0; depth < 25; depth += 1) {
    const ledgerPath = path.join(current, STORYTELLER_FILE);
    let st;
    try {
      st = assertNotSymlinkIfExists(ledgerPath, STORYTELLER_FILE);
    } catch (err) {
      throw createRunnerError(
        `Fail-closed enclave check: ${err && err.message ? err.message : String(err)}`,
        { exitCode: 2, code: 'ENCLAVE_LEDGER_INVALID' }
      );
    }
    if (st) {
      if (!st.isFile()) {
        throw createRunnerError(
          `Fail-closed enclave check: ${STORYTELLER_FILE} must be a regular file`,
          { exitCode: 2, code: 'ENCLAVE_LEDGER_INVALID' }
        );
      }
      try {
        const raw = readRegularFileBounded(ledgerPath, MAX_LEDGER_BYTES, STORYTELLER_FILE, current);
        const parsed = parseJsonPlainObject(raw, STORYTELLER_FILE);
        if (parsed.enclave !== undefined && parsed.enclave !== null) {
          if (typeof parsed.enclave !== 'string' || !parsed.enclave.trim()) {
            throw createRunnerError(
              `Fail-closed enclave check: ${STORYTELLER_FILE} "enclave" must be a non-empty string`,
              { exitCode: 2, code: 'ENCLAVE_LEDGER_INVALID' }
            );
          }
          return parsed.enclave.trim().toLowerCase();
        }
        return null;
      } catch (err) {
        throw createRunnerError(
          `Fail-closed enclave check: unable to parse ${STORYTELLER_FILE}: ${err && err.message ? err.message : String(err)}`,
          { exitCode: 2, code: 'ENCLAVE_LEDGER_INVALID' }
        );
      }
    }
    if (fs.existsSync(path.join(current, '.git'))) {
      break;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

function resolveEnvEnclave(env = process.env) {
  const crewEnclaveRaw = getEnvValue(env, 'CREW_ENCLAVE');
  if (typeof crewEnclaveRaw === 'string' && crewEnclaveRaw.trim()) {
    const v = crewEnclaveRaw.trim().toLowerCase();
    if (!['0', 'false', 'off', 'commercial'].includes(v)) {
      return { active: true, id: v === '1' || v === 'true' ? 'regulated' : v };
    }
  }
  const crewOfflineRaw = getEnvValue(env, 'CREW_OFFLINE');
  if (typeof crewOfflineRaw === 'string' && ['1', 'true'].includes(crewOfflineRaw.trim().toLowerCase())) {
    return { active: true, id: 'offline-enclave' };
  }
  const noNetRaw = getEnvValue(env, 'NO_NETWORK');
  if (typeof noNetRaw === 'string' && ['1', 'true'].includes(noNetRaw.trim().toLowerCase())) {
    return { active: true, id: 'offline-enclave' };
  }
  return null;
}

function resolveEffectiveEnclave(options = {}) {
  const cwd = options.cwd || process.cwd();
  const env = options.env || process.env;
  const ledgerEnclave = readLedgerEnclave(cwd);
  const ledgerActive = Boolean(
    ledgerEnclave &&
      (REGULATED_ENCLAVES.includes(ledgerEnclave) || ledgerEnclave !== 'commercial')
  );
  const envEnclave = resolveEnvEnclave(env);

  let cliRequested = null;
  const raw = options.enclave;
  if (raw === true) {
    cliRequested = { active: true, id: 'regulated' };
  } else if (typeof raw === 'string' && raw.trim()) {
    const id = raw.trim().toLowerCase();
    if (id !== 'commercial' && id !== 'off' && id !== 'false') {
      cliRequested = { active: true, id };
    }
  }

  // Never allow --enclave=off/commercial/false to downgrade an active ledger or env enclave
  if (ledgerActive) {
    return cliRequested && cliRequested.active ? cliRequested : { active: true, id: ledgerEnclave };
  }
  if (envEnclave && envEnclave.active) {
    return cliRequested && cliRequested.active ? cliRequested : envEnclave;
  }
  if (cliRequested && cliRequested.active) {
    return cliRequested;
  }
  return { active: false, id: 'commercial' };
}

function assertEnclaveAllows(tool, { target = null, url = null, offline = true, enclaveInfo }) {
  if (!enclaveInfo || !enclaveInfo.active) return;

  if (tool === 'lighthouse') {
    throw createRunnerError(
      `Enclave mode (${enclaveInfo.id}) blocks live remote URL audits with lighthouse`,
      { exitCode: 2, code: 'ENCLAVE_BLOCKED' }
    );
  }
  if (tool === 'lychee') {
    if (url || isRemoteTarget(target)) {
      throw createRunnerError(
        `Enclave mode (${enclaveInfo.id}) blocks remote URL audits with lychee; pass a local file with --offline`,
        { exitCode: 2, code: 'ENCLAVE_BLOCKED' }
      );
    }
    if (offline === false) {
      throw createRunnerError(
        `Enclave mode (${enclaveInfo.id}) blocks online lychee checks; use --offline for local files`,
        { exitCode: 2, code: 'ENCLAVE_BLOCKED' }
      );
    }
  }
}

function assertNotProtectedRunnerPath(resolvedPath, env = process.env, label = 'path') {
  try {
    assertNotProtectedOutputPath(resolvedPath);
  } catch (err) {
    throw createRunnerError(err.message, { exitCode: 2, code: 'PROTECTED_PATH' });
  }
  const norm = String(resolvedPath || '').replace(/\\/g, '/');
  const segments = norm.split('/').filter(Boolean).map((s) => s.toLowerCase());
  if (segments.includes('.crew') || segments.includes('.git')) {
    throw createRunnerError(
      `Refusing ${label} inside protected .crew/ or .git/ directory`,
      { exitCode: 2, code: 'PROTECTED_PATH' }
    );
  }
  try {
    const crewConfigDir = path.resolve(resolveCrewConfigDir(env || process.env));
    const relCrew = path.relative(crewConfigDir, path.resolve(resolvedPath));
    if (relCrew === '' || (!relCrew.startsWith('..') && !path.isAbsolute(relCrew))) {
      throw createRunnerError(
        `Refusing ${label} inside protected $CREW_CONFIG_DIR`,
        { exitCode: 2, code: 'PROTECTED_PATH' }
      );
    }
  } catch (err) {
    if (err && err.code === 'PROTECTED_PATH') throw err;
  }
}

function resolveLocalTarget(targetPath, cwd = process.cwd(), { allowDir = false, env = process.env } = {}) {
  assertCleanPathInput(targetPath, 'target path');
  const trimmed = targetPath.trim();
  const baseDir = path.resolve(cwd || process.cwd());
  const resolved = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(baseDir, trimmed);

  const rel = path.relative(baseDir, resolved);
  if ((!allowDir && !rel) || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw createRunnerError(
      `Invalid target path: resolved path escapes working directory (${targetPath})`,
      { exitCode: 2, code: 'PATH_TRAVERSAL' }
    );
  }

  assertNotProtectedRunnerPath(resolved, env, 'target');

  let st;
  try {
    assertNoAncestorSymlinks(resolved, 'CLI runner target');
    st = assertNotSymlinkIfExists(resolved, 'CLI runner target');
  } catch (err) {
    throw createRunnerError(err.message, { exitCode: 2, code: 'SYMLINK_REJECTED' });
  }
  if (!st) {
    throw createRunnerError(`Target not found: ${targetPath}`, {
      exitCode: 2,
      code: 'ENOENT',
    });
  }
  if (!st.isFile() && !(allowDir && st.isDirectory())) {
    throw createRunnerError(
      `Invalid target: must be a ${allowDir ? 'regular file or directory' : 'regular file'} (${targetPath})`,
      { exitCode: 2, code: 'INVALID_TARGET' }
    );
  }
  if (st.isDirectory()) {
    try {
      assertNoSymlinksInTree(resolved, 'CLI runner target');
    } catch (err) {
      throw createRunnerError(err.message, { exitCode: 2, code: 'SYMLINK_REJECTED' });
    }
  }
  return resolved;
}

function resolveOutputFile(outPath, cwd = process.cwd(), env = process.env) {
  assertCleanPathInput(outPath, '--out path');
  const trimmed = outPath.trim();
  const baseDir = path.resolve(cwd || process.cwd());
  const resolved = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(baseDir, trimmed);
  assertNotProtectedRunnerPath(resolved, env, '--out');
  let st;
  try {
    assertNoAncestorSymlinks(resolved, '--out report');
    st = assertNotSymlinkIfExists(resolved, '--out report');
  } catch (err) {
    throw createRunnerError(err.message, { exitCode: 2, code: 'INVALID_PATH' });
  }
  if (st && !st.isFile()) {
    throw createRunnerError(
      `Invalid --out path: target already exists and is not a regular file (${outPath})`,
      { exitCode: 2, code: 'INVALID_PATH' }
    );
  }
  return resolved;
}

function buildDefaultLocalOutPath(tool, cwd = process.cwd(), env = process.env) {
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const suffix = crypto.randomBytes(3).toString('hex');
  return resolveOutputFile(path.join('.local', `cli-runner-${tool}-${ts}-${suffix}.json`), cwd, env);
}

function displayRelativePath(absPath, cwd = process.cwd()) {
  if (!absPath) return null;
  const rel = path.relative(path.resolve(cwd || process.cwd()), path.resolve(absPath)).replace(/\\/g, '/');
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : path.basename(absPath);
}

function clampTimeout(tool, rawTimeout) {
  const fallback = DEFAULT_TIMEOUTS_MS[tool] || 20000;
  if (rawTimeout === undefined || rawTimeout === null || rawTimeout === '') return fallback;
  const n = Number(rawTimeout);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(1000, Math.min(180000, Math.floor(n)));
}

function resolveToolBinary(tool, options = {}) {
  if (typeof options.binary === 'string' && options.binary.trim()) {
    if (CONTROL_CHAR_RE.test(options.binary)) {
      throw createRunnerError('Unsafe binary path: control characters rejected', {
        exitCode: 2,
        code: 'UNSAFE_BINARY',
      });
    }
    return options.binary.trim();
  }
  const spec = TOOL_CATALOG[tool];
  if (!spec) return null;
  const env = options.env || process.env;
  for (const bin of spec.binaries) {
    const found = findExecutable(bin, env, {
      platform: options.platform || process.platform,
      includeDefaultDirs: options.includeDefaultDirs,
    });
    if (found) return found;
  }
  return null;
}

function invokeExternalBinary(binary, args, options = {}) {
  const env = scrubChildEnv(options.env || process.env, {
    enclave: Boolean(options.enclaveActive),
  });
  const platform = options.platform || process.platform;
  const inv = resolveWindowsSafeInvocation(binary, args, env, {
    platform,
    includeDefaultDirs: options.includeDefaultDirs,
  });
  const spawnFn = options.spawnFn || spawnSync;
  const spawnOpts = {
    env,
    shell: false,
    encoding: 'utf8',
    timeout: options.timeoutMs,
    maxBuffer: MAX_RAW_CAPTURE_BYTES,
    windowsHide: true,
  };
  if (typeof options.input === 'string') {
    spawnOpts.input = options.input;
  }
  const res = spawnFn(inv.binary, inv.args, spawnOpts);
  return { res, invocation: inv };
}

function persistRawOutput(
  rawContent,
  { tool, out, cwd, env = process.env, forceWrite = false, noWriteRaw = false }
) {
  const rawStr = typeof rawContent === 'string' ? rawContent : `${JSON.stringify(rawContent, null, 2)}\n`;
  const rawBytes = Buffer.byteLength(rawStr, 'utf8');
  const shouldWrite = Boolean(out) || (!noWriteRaw && (forceWrite || rawBytes > MAX_OUTPUT_BYTES));
  if (!shouldWrite) {
    return { written: false, absPath: null, displayPath: null, rawBytes };
  }
  const destResolved = out
    ? resolveOutputFile(out, cwd, env)
    : buildDefaultLocalOutPath(tool, cwd, env);
  const sanitized = scrubSecretsInString(rawStr).text;
  writeAtomicNoFollow(destResolved, sanitized, `${tool} raw output`, 0o600);
  return {
    written: true,
    absPath: destResolved,
    displayPath: displayRelativePath(destResolved, cwd),
    rawBytes: Buffer.byteLength(sanitized, 'utf8'),
  };
}

function compactCliSummary(report, maxBytes = MAX_OUTPUT_BYTES) {
  const cap = Math.min(MAX_OUTPUT_BYTES, Math.max(512, Number(maxBytes) || MAX_OUTPUT_BYTES));
  const scrubbed = scrubSecretsInValue(report).value;
  if (byteLengthJson(scrubbed) <= cap) {
    return scrubbed;
  }

  const out = JSON.parse(JSON.stringify(scrubbed));
  out.truncated = true;

  // Stage 1: shrink detail arrays and long string fields
  const shrinkListFields = ['failures', 'messages', 'failedAudits', 'items', 'warnings'];
  for (const field of shrinkListFields) {
    if (Array.isArray(out[field])) {
      out[field] = out[field].slice(0, 8).map((entry) => {
        if (typeof entry === 'string') return truncateUtf8String(entry, 160);
        if (entry && typeof entry === 'object') {
          const slim = {};
          for (const [k, v] of Object.entries(entry)) {
            slim[k] = typeof v === 'string' ? truncateUtf8String(v, 140) : v;
          }
          return slim;
        }
        return entry;
      });
    }
  }
  if (typeof out.outputPreview === 'string') {
    out.outputPreview = truncateUtf8String(out.outputPreview, 512);
  }
  if (typeof out.error === 'string') {
    out.error = truncateUtf8String(out.error, 240);
  }
  if (byteLengthJson(out) <= cap) {
    return out;
  }

  // Stage 2: drop bulky detail arrays & outputPreview, keep counts/metrics/rawOutputPath
  for (const field of shrinkListFields) {
    if (Array.isArray(out[field])) {
      out[field] = [];
    }
  }
  if (typeof out.outputPreview === 'string') {
    out.outputPreview = truncateUtf8String(out.outputPreview, 120);
  }
  if (typeof out.target === 'string') {
    out.target = truncateUtf8String(out.target, 120);
  }
  if (typeof out.url === 'string') {
    out.url = truncateUtf8String(out.url, 160);
  }
  if (byteLengthJson(out) <= cap) {
    return out;
  }

  // Stage 3: guaranteed-bound minimal skeleton
  const skeleton = {
    ok: Boolean(out.ok),
    engine: 'storyteller-cli-runner',
    tool: truncateUtf8String(String(out.tool || ''), 32),
    status: truncateUtf8String(String(out.status || 'completed'), 32),
    enclave: truncateUtf8String(String(out.enclave || 'commercial'), 32),
    truncated: true,
    ...(out.rawOutputPath ? { rawOutputPath: truncateUtf8String(String(out.rawOutputPath), 120) } : {}),
    ...(out.metrics && typeof out.metrics === 'object' ? { metrics: out.metrics } : {}),
  };
  if (byteLengthJson(skeleton) <= cap) {
    return skeleton;
  }

  return {
    ok: Boolean(out.ok),
    engine: 'storyteller-cli-runner',
    tool: truncateUtf8String(String(out.tool || ''), 32),
    status: truncateUtf8String(String(out.status || 'completed'), 32),
    truncated: true,
  };
}

function buildNotInstalledReport(tool, enclaveInfo) {
  return {
    ok: false,
    engine: 'storyteller-cli-runner',
    tool,
    status: 'tool-not-installed',
    enclave: enclaveInfo.id,
    truncated: false,
    error: `Tool "${tool}" is not installed on PATH.`,
    installHint: `node scripts/install-tools.js --tools ${tool}`,
  };
}

function buildEnclaveBlockedReport(tool, enclaveInfo, message) {
  return {
    ok: false,
    engine: 'storyteller-cli-runner',
    tool,
    status: 'enclave-blocked',
    blocked: true,
    enclave: enclaveInfo.id,
    truncated: false,
    error: message,
  };
}

function extractLighthouseSummary(lhr) {
  const categories = {};
  if (lhr && lhr.categories && typeof lhr.categories === 'object') {
    for (const key of DEFAULT_LIGHTHOUSE_CATEGORIES) {
      const cat = lhr.categories[key];
      if (cat && typeof cat.score === 'number') {
        categories[key] = Math.round(cat.score * 100);
      }
    }
  }

  const audits = lhr && lhr.audits && typeof lhr.audits === 'object' ? lhr.audits : {};
  const metricKeys = {
    fcpMs: 'first-contentful-paint',
    lcpMs: 'largest-contentful-paint',
    tbtMs: 'total-blocking-time',
    cls: 'cumulative-layout-shift',
    siMs: 'speed-index',
  };
  const coreWebVitals = {};
  for (const [shortKey, auditId] of Object.entries(metricKeys)) {
    const a = audits[auditId];
    if (a && typeof a.numericValue === 'number' && Number.isFinite(a.numericValue)) {
      coreWebVitals[shortKey] = Math.round(a.numericValue * 1000) / 1000;
    }
  }

  const failedAudits = [];
  for (const [id, audit] of Object.entries(audits)) {
    if (!audit || typeof audit !== 'object') continue;
    if (typeof audit.score === 'number' && audit.score < 0.9) {
      failedAudits.push({
        id,
        title: typeof audit.title === 'string' ? truncateUtf8String(audit.title, 120) : id,
        score: Math.round(audit.score * 100),
      });
    }
  }
  failedAudits.sort((a, b) => a.score - b.score || a.id.localeCompare(b.id));

  return {
    finalUrl: typeof lhr.finalDisplayedUrl === 'string'
      ? lhr.finalDisplayedUrl
      : typeof lhr.requestedUrl === 'string'
        ? lhr.requestedUrl
        : null,
    categories,
    coreWebVitals,
    failedAuditCount: failedAudits.length,
    failedAudits: failedAudits.slice(0, 12),
  };
}

function runLighthouse(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const env = options.env || process.env;
  const enclaveInfo = resolveEffectiveEnclave({ enclave: options.enclave, cwd, env });
  const rawUrl = options.url || options.target;

  try {
    assertEnclaveAllows('lighthouse', { url: rawUrl, enclaveInfo });
  } catch (err) {
    return compactCliSummary(
      buildEnclaveBlockedReport('lighthouse', enclaveInfo, err.message),
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const safeUrl = validateAuditUrl(rawUrl);
  // Raw Lighthouse report ALWAYS writes only to explicit `--out` or `.local/` (validate eagerly)
  const rawOutAbs = options.out
    ? resolveOutputFile(options.out, cwd, env)
    : buildDefaultLocalOutPath('lighthouse', cwd, env);

  const binary = resolveToolBinary('lighthouse', options);
  if (!binary) {
    return compactCliSummary(
      buildNotInstalledReport('lighthouse', enclaveInfo),
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  // Stage Lighthouse raw output in a private 0o700 temp dir (0o600 file) so an unredacted
  // file is never left behind at `rawOutAbs` on failure/timeout/oversize.
  const stagingDir = fs.mkdtempSync(path.join(os.tmpdir(), 'storyteller-lh-'));
  try {
    fs.chmodSync(stagingDir, 0o700);
  } catch {
    // Best-effort on platforms that ignore POSIX chmod
  }
  const stagingOutAbs = path.join(stagingDir, 'report.json');
  fs.writeFileSync(stagingOutAbs, '', { mode: 0o600 });

  let args;
  let effectiveChromeFlags = [...CHROME_SAFE_FLAGS];
  let res;
  let rawJsonText = '';
  try {
    args = buildLighthouseArgs(safeUrl, stagingOutAbs, {
      chromeFlags: options.chromeFlags,
      categories: options.categories,
    });
    const chromeFlagsArg = args.find((a) => a.startsWith('--chrome-flags='));
    if (chromeFlagsArg) {
      effectiveChromeFlags = chromeFlagsArg
        .slice('--chrome-flags='.length)
        .split(' ')
        .filter(Boolean);
    }

    ({ res } = invokeExternalBinary(binary, args, {
      env,
      platform: options.platform,
      includeDefaultDirs: options.includeDefaultDirs,
      enclaveActive: enclaveInfo.active,
      timeoutMs: clampTimeout('lighthouse', options.timeoutMs),
      spawnFn: options.spawnFn,
    }));

    if (res.error || res.status !== 0) {
      const errMsg = res.error
        ? res.error.message
        : String(res.stderr || res.stdout || `lighthouse exited with status ${res.status}`).trim();
      const scrubbedErr = scrubSecretsInString(errMsg).text;
      return compactCliSummary(
        {
          ok: false,
          engine: 'storyteller-cli-runner',
          tool: 'lighthouse',
          status: 'failed',
          enclave: enclaveInfo.id,
          url: safeUrl,
          exitCode: typeof res.status === 'number' ? res.status : -1,
          error: truncateUtf8String(scrubbedErr, 320),
          chromeFlags: effectiveChromeFlags,
          truncated: false,
        },
        options.maxBytes || MAX_OUTPUT_BYTES
      );
    }

    const diskStat = assertNotSymlinkIfExists(stagingOutAbs, 'lighthouse raw report');
    if (diskStat && diskStat.isFile() && diskStat.size > 0) {
      rawJsonText = readRegularFileBounded(
        stagingOutAbs,
        MAX_RAW_CAPTURE_BYTES,
        'lighthouse raw report'
      );
    } else if (typeof res.stdout === 'string' && res.stdout.trim()) {
      rawJsonText = res.stdout.trim();
    } else {
      return compactCliSummary(
        {
          ok: false,
          engine: 'storyteller-cli-runner',
          tool: 'lighthouse',
          status: 'failed',
          enclave: enclaveInfo.id,
          url: safeUrl,
          error: 'Lighthouse exited 0 but produced no JSON report',
          chromeFlags: effectiveChromeFlags,
          truncated: false,
        },
        options.maxBytes || MAX_OUTPUT_BYTES
      );
    }
  } finally {
    try {
      fs.rmSync(stagingDir, { recursive: true, force: true });
    } catch {
      // Ignore cleanup errors on temp staging dir
    }
  }

  // Persist sanitized raw Lighthouse JSON atomically via writeAtomicNoFollow
  const sanitizedRaw = scrubSecretsInString(rawJsonText).text;
  writeAtomicNoFollow(
    rawOutAbs,
    sanitizedRaw.endsWith('\n') ? sanitizedRaw : `${sanitizedRaw}\n`,
    'lighthouse raw report',
    0o600
  );

  let parsed;
  try {
    parsed = parseJsonPlainObject(sanitizedRaw, 'lighthouse JSON report');
  } catch (err) {
    return compactCliSummary(
      {
        ok: false,
        engine: 'storyteller-cli-runner',
        tool: 'lighthouse',
        status: 'invalid-output',
        enclave: enclaveInfo.id,
        url: safeUrl,
        rawOutputPath: displayRelativePath(rawOutAbs, cwd),
        error: err.message,
        chromeFlags: effectiveChromeFlags,
        truncated: false,
      },
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const extracted = extractLighthouseSummary(parsed);
  return compactCliSummary(
    {
      ok: true,
      engine: 'storyteller-cli-runner',
      tool: 'lighthouse',
      status: 'completed',
      enclave: enclaveInfo.id,
      url: safeUrl,
      finalUrl: extracted.finalUrl,
      chromeFlags: effectiveChromeFlags,
      rawOutputPath: displayRelativePath(rawOutAbs, cwd),
      rawBytes: Buffer.byteLength(sanitizedRaw, 'utf8'),
      metrics: {
        categories: extracted.categories,
        coreWebVitals: extracted.coreWebVitals,
        failedAuditCount: extracted.failedAuditCount,
      },
      failedAudits: extracted.failedAudits,
      truncated: false,
    },
    options.maxBytes || MAX_OUTPUT_BYTES
  );
}

function runLychee(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const env = options.env || process.env;
  const enclaveInfo = resolveEffectiveEnclave({ enclave: options.enclave, cwd, env });
  const rawTarget = options.target || options.url;
  if (!rawTarget || typeof rawTarget !== 'string' || !rawTarget.trim()) {
    throw createRunnerError('lychee requires --target <path-or-url>', {
      exitCode: 2,
      code: 'MISSING_ARG',
    });
  }

  const remote = isRemoteTarget(rawTarget);
  const offline = options.online === true ? false : options.offline !== false && !remote;

  try {
    assertEnclaveAllows('lychee', {
      target: rawTarget,
      url: remote ? rawTarget : null,
      offline,
      enclaveInfo,
    });
  } catch (err) {
    return compactCliSummary(
      buildEnclaveBlockedReport('lychee', enclaveInfo, err.message),
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const validatedTarget = remote
    ? validateAuditUrl(rawTarget)
    : resolveLocalTarget(rawTarget, cwd, { allowDir: true, env });
  if (options.out) {
    resolveOutputFile(options.out, cwd, env);
  }

  const binary = resolveToolBinary('lychee', options);
  if (!binary) {
    return compactCliSummary(
      buildNotInstalledReport('lychee', enclaveInfo),
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const args = ['--format', 'json', '--no-progress'];
  if (offline) args.push('--offline', '--root-dir', cwd);
  args.push('--', validatedTarget);

  const { res } = invokeExternalBinary(binary, args, {
    env,
    platform: options.platform,
    includeDefaultDirs: options.includeDefaultDirs,
    enclaveActive: enclaveInfo.active,
    timeoutMs: clampTimeout('lychee', options.timeoutMs),
    spawnFn: options.spawnFn,
  });

  // lychee exits 0 (no broken links) or 2 (broken links found) with valid JSON on stdout
  const stdout = typeof res.stdout === 'string' ? res.stdout.trim() : '';
  if (res.error || (!stdout && res.status !== 0)) {
    const errMsg = res.error
      ? res.error.message
      : String(res.stderr || `lychee exited with status ${res.status}`).trim();
    const scrubbedErr = scrubSecretsInString(errMsg).text;
    return compactCliSummary(
      {
        ok: false,
        engine: 'storyteller-cli-runner',
        tool: 'lychee',
        status: 'failed',
        enclave: enclaveInfo.id,
        offline,
        target: remote ? validatedTarget : displayRelativePath(validatedTarget, cwd),
        exitCode: typeof res.status === 'number' ? res.status : -1,
        error: truncateUtf8String(scrubbedErr, 320),
        truncated: false,
      },
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const persisted = persistRawOutput(stdout || '{}', {
    tool: 'lychee',
    out: options.out,
    cwd,
    env,
    forceWrite: Boolean(options.writeRaw),
    noWriteRaw: Boolean(options.noWriteRaw),
  });

  let parsed;
  try {
    parsed = parseJsonPlainObject(stdout || '{}', 'lychee JSON output');
  } catch (err) {
    return compactCliSummary(
      {
        ok: false,
        engine: 'storyteller-cli-runner',
        tool: 'lychee',
        status: 'invalid-output',
        enclave: enclaveInfo.id,
        offline,
        target: remote ? validatedTarget : displayRelativePath(validatedTarget, cwd),
        ...(persisted.displayPath ? { rawOutputPath: persisted.displayPath } : {}),
        error: err.message,
        truncated: false,
      },
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const failures = [];
  if (parsed.fail_map && typeof parsed.fail_map === 'object') {
    for (const [source, list] of Object.entries(parsed.fail_map)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        failures.push({
          source: displayRelativePath(source, cwd) || String(source),
          url: item && item.url ? String(item.url) : '',
          status: item && item.status ? String(item.status.text || item.status.code || item.status) : 'error',
        });
      }
    }
  }

  const errorsCount = Number(parsed.errors) || failures.length;
  return compactCliSummary(
    {
      ok: true,
      passed: errorsCount === 0,
      engine: 'storyteller-cli-runner',
      tool: 'lychee',
      status: 'completed',
      enclave: enclaveInfo.id,
      offline,
      target: remote ? validatedTarget : displayRelativePath(validatedTarget, cwd),
      ...(persisted.displayPath ? { rawOutputPath: persisted.displayPath } : {}),
      metrics: {
        total: Number(parsed.total) || 0,
        successful: Number(parsed.successful) || 0,
        errors: errorsCount,
        excludes: Number(parsed.excludes) || 0,
        timeouts: Number(parsed.timeouts) || 0,
      },
      failures: failures.slice(0, 20),
      truncated: false,
    },
    options.maxBytes || MAX_OUTPUT_BYTES
  );
}

function runHtmlValidate(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const env = options.env || process.env;
  const enclaveInfo = resolveEffectiveEnclave({ enclave: options.enclave, cwd, env });
  const rawTarget = options.target;
  if (!rawTarget || typeof rawTarget !== 'string' || !rawTarget.trim()) {
    throw createRunnerError('html-validate requires --target <local-path>', {
      exitCode: 2,
      code: 'MISSING_ARG',
    });
  }
  if (isRemoteTarget(rawTarget)) {
    throw createRunnerError('html-validate only audits local files or directories (URLs rejected)', {
      exitCode: 2,
      code: 'INVALID_TARGET',
    });
  }

  const targetResolved = resolveLocalTarget(rawTarget, cwd, { allowDir: true, env });
  if (options.out) {
    resolveOutputFile(options.out, cwd, env);
  }
  const binary = resolveToolBinary('html-validate', options);
  if (!binary) {
    return compactCliSummary(
      buildNotInstalledReport('html-validate', enclaveInfo),
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const args = ['--formatter', 'json', '--', targetResolved];
  const { res } = invokeExternalBinary(binary, args, {
    env,
    platform: options.platform,
    includeDefaultDirs: options.includeDefaultDirs,
    enclaveActive: enclaveInfo.active,
    timeoutMs: clampTimeout('html-validate', options.timeoutMs),
    spawnFn: options.spawnFn,
  });

  // html-validate exits 0 (valid) or 1 (validation errors found) with JSON array on stdout
  const stdout = typeof res.stdout === 'string' ? res.stdout.trim() : '';
  if (res.error || (!stdout && res.status !== 0)) {
    const errMsg = res.error
      ? res.error.message
      : String(res.stderr || `html-validate exited with status ${res.status}`).trim();
    const scrubbedErr = scrubSecretsInString(errMsg).text;
    return compactCliSummary(
      {
        ok: false,
        engine: 'storyteller-cli-runner',
        tool: 'html-validate',
        status: 'failed',
        enclave: enclaveInfo.id,
        target: displayRelativePath(targetResolved, cwd),
        exitCode: typeof res.status === 'number' ? res.status : -1,
        error: truncateUtf8String(scrubbedErr, 320),
        truncated: false,
      },
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const persisted = persistRawOutput(stdout || '[]', {
    tool: 'html-validate',
    out: options.out,
    cwd,
    env,
    forceWrite: Boolean(options.writeRaw),
    noWriteRaw: Boolean(options.noWriteRaw),
  });

  let parsed;
  try {
    parsed = JSON.parse(stdout || '[]');
    if (!Array.isArray(parsed)) {
      throw new Error('expected top-level JSON array from html-validate');
    }
  } catch (err) {
    return compactCliSummary(
      {
        ok: false,
        engine: 'storyteller-cli-runner',
        tool: 'html-validate',
        status: 'invalid-output',
        enclave: enclaveInfo.id,
        target: displayRelativePath(targetResolved, cwd),
        ...(persisted.displayPath ? { rawOutputPath: persisted.displayPath } : {}),
        error: err.message,
        truncated: false,
      },
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  let errorCount = 0;
  let warningCount = 0;
  const messages = [];
  for (const fileEntry of parsed) {
    if (!fileEntry || typeof fileEntry !== 'object') continue;
    errorCount += Number(fileEntry.errorCount) || 0;
    warningCount += Number(fileEntry.warningCount) || 0;
    const fileLabel = displayRelativePath(fileEntry.filePath || targetResolved, cwd);
    if (Array.isArray(fileEntry.messages)) {
      for (const m of fileEntry.messages) {
        messages.push({
          file: fileLabel,
          ruleId: m && m.ruleId ? String(m.ruleId) : 'unknown',
          severity: m && m.severity === 2 ? 'error' : 'warning',
          line: m && Number.isInteger(m.line) ? m.line : 0,
          message: m && m.message ? String(m.message) : '',
        });
      }
    }
  }

  return compactCliSummary(
    {
      ok: true,
      passed: errorCount === 0,
      engine: 'storyteller-cli-runner',
      tool: 'html-validate',
      status: 'completed',
      enclave: enclaveInfo.id,
      target: displayRelativePath(targetResolved, cwd),
      ...(persisted.displayPath ? { rawOutputPath: persisted.displayPath } : {}),
      metrics: {
        filesChecked: parsed.length,
        errorCount,
        warningCount,
      },
      messages: messages.slice(0, 20),
      truncated: false,
    },
    options.maxBytes || MAX_OUTPUT_BYTES
  );
}

function runJq(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const env = options.env || process.env;
  const enclaveInfo = resolveEffectiveEnclave({ enclave: options.enclave, cwd, env });
  const filter = typeof options.filter === 'string' && options.filter.trim() ? options.filter.trim() : '.';
  if (filter.includes('\0') || filter.length > 2048) {
    throw createRunnerError('Invalid jq filter: null bytes or excessive length rejected', {
      exitCode: 2,
      code: 'INVALID_ARG',
    });
  }

  const hasTarget = typeof options.target === 'string' && options.target.trim() !== '';
  const hasInputJson = typeof options.inputJson === 'string';
  if (!hasTarget && !hasInputJson) {
    throw createRunnerError('jq requires --target <json-file> or --input-json <json>', {
      exitCode: 2,
      code: 'MISSING_ARG',
    });
  }
  if (hasTarget && isRemoteTarget(options.target)) {
    throw createRunnerError('jq only reads local JSON files (remote URLs rejected)', {
      exitCode: 2,
      code: 'INVALID_TARGET',
    });
  }

  const targetResolved = hasTarget ? resolveLocalTarget(options.target, cwd, { allowDir: false, env }) : null;
  if (options.out) {
    resolveOutputFile(options.out, cwd, env);
  }
  const binary = resolveToolBinary('jq', options);
  if (!binary) {
    return compactCliSummary(
      buildNotInstalledReport('jq', enclaveInfo),
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  // Always insert `--` before filter so leading `-` filters cannot inject jq CLI flags
  const args = ['-c', '--', filter];
  if (targetResolved) args.push(targetResolved);

  const { res } = invokeExternalBinary(binary, args, {
    env,
    platform: options.platform,
    includeDefaultDirs: options.includeDefaultDirs,
    enclaveActive: enclaveInfo.active,
    timeoutMs: clampTimeout('jq', options.timeoutMs),
    input: targetResolved ? undefined : options.inputJson,
    spawnFn: options.spawnFn,
  });

  if (res.error || res.status !== 0) {
    const errMsg = res.error
      ? res.error.message
      : String(res.stderr || `jq exited with status ${res.status}`).trim();
    const scrubbedErr = scrubSecretsInString(errMsg).text;
    return compactCliSummary(
      {
        ok: false,
        engine: 'storyteller-cli-runner',
        tool: 'jq',
        status: 'failed',
        enclave: enclaveInfo.id,
        target: targetResolved ? displayRelativePath(targetResolved, cwd) : 'inline-json',
        exitCode: typeof res.status === 'number' ? res.status : -1,
        error: truncateUtf8String(scrubbedErr, 320),
        truncated: false,
      },
      options.maxBytes || MAX_OUTPUT_BYTES
    );
  }

  const rawOut = typeof res.stdout === 'string' ? res.stdout : '';
  const persisted = persistRawOutput(rawOut, {
    tool: 'jq',
    out: options.out,
    cwd,
    env,
    forceWrite: Boolean(options.writeRaw),
    noWriteRaw: Boolean(options.noWriteRaw),
  });

  const scrubbedOut = scrubSecretsInString(rawOut).text;
  const rawBytes = Buffer.byteLength(scrubbedOut, 'utf8');
  const trimmed = scrubbedOut.trim();
  const lines = trimmed ? trimmed.split('\n') : [];
  const previewCap = 2048;

  return compactCliSummary(
    {
      ok: true,
      engine: 'storyteller-cli-runner',
      tool: 'jq',
      status: 'completed',
      enclave: enclaveInfo.id,
      target: targetResolved ? displayRelativePath(targetResolved, cwd) : 'inline-json',
      filter: truncateUtf8String(scrubSecretsInString(filter).text, 160),
      ...(persisted.displayPath ? { rawOutputPath: persisted.displayPath } : {}),
      metrics: {
        lineCount: lines.length,
        rawBytes,
      },
      outputPreview: truncateUtf8String(trimmed, previewCap),
      truncated: rawBytes > previewCap,
    },
    options.maxBytes || MAX_OUTPUT_BYTES
  );
}

function runTool(tool, options = {}) {
  const normalized = String(tool || '').trim().toLowerCase();
  if (!SUPPORTED_TOOL_SET.has(normalized)) {
    throw createRunnerError(
      `Unknown tool "${tool}". Supported tools: ${SUPPORTED_TOOLS.join(', ')}`,
      { exitCode: 2, code: 'UNKNOWN_TOOL' }
    );
  }
  if (normalized === 'lighthouse') return runLighthouse(options);
  if (normalized === 'lychee') return runLychee(options);
  if (normalized === 'html-validate') return runHtmlValidate(options);
  return runJq(options);
}

function parseCliArgs(argv = []) {
  const opts = {
    tool: null,
    target: null,
    url: null,
    filter: null,
    inputJson: null,
    out: null,
    writeRaw: false,
    noWriteRaw: false,
    offline: true,
    online: false,
    enclave: undefined,
    timeoutMs: undefined,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      opts.help = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--write-raw') {
      opts.writeRaw = true;
    } else if (a === '--no-write-raw') {
      opts.noWriteRaw = true;
    } else if (a === '--offline') {
      opts.offline = true;
      opts.online = false;
    } else if (a === '--online') {
      opts.online = true;
      opts.offline = false;
    } else if (a === '--enclave') {
      opts.enclave = true;
    } else if (a.startsWith('--enclave=')) {
      const val = a.slice('--enclave='.length).trim().toLowerCase();
      opts.enclave = val || true;
    } else if (a === '--tool') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        throw createRunnerError('Flag --tool requires a value', { exitCode: 2 });
      }
      opts.tool = argv[++i].trim().toLowerCase();
    } else if (a.startsWith('--tool=')) {
      const val = a.slice('--tool='.length).trim().toLowerCase();
      if (!val) throw createRunnerError('Flag --tool requires a value', { exitCode: 2 });
      opts.tool = val;
    } else if (a === '--target') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        throw createRunnerError('Flag --target requires a value', { exitCode: 2 });
      }
      opts.target = argv[++i];
    } else if (a.startsWith('--target=')) {
      const val = a.slice('--target='.length);
      if (!val.trim()) throw createRunnerError('Flag --target requires a value', { exitCode: 2 });
      opts.target = val;
    } else if (a === '--url') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        throw createRunnerError('Flag --url requires a value', { exitCode: 2 });
      }
      opts.url = argv[++i];
    } else if (a.startsWith('--url=')) {
      const val = a.slice('--url='.length);
      if (!val.trim()) throw createRunnerError('Flag --url requires a value', { exitCode: 2 });
      opts.url = val;
    } else if (a === '--filter') {
      if (i + 1 >= argv.length) {
        throw createRunnerError('Flag --filter requires a value', { exitCode: 2 });
      }
      opts.filter = argv[++i];
    } else if (a.startsWith('--filter=')) {
      const val = a.slice('--filter='.length);
      if (!val.trim()) throw createRunnerError('Flag --filter requires a value', { exitCode: 2 });
      opts.filter = val;
    } else if (a === '--input-json') {
      if (i + 1 >= argv.length) {
        throw createRunnerError('Flag --input-json requires a value', { exitCode: 2 });
      }
      opts.inputJson = argv[++i];
    } else if (a.startsWith('--input-json=')) {
      opts.inputJson = a.slice('--input-json='.length);
    } else if (a === '--out') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        throw createRunnerError('Flag --out requires a path', { exitCode: 2 });
      }
      opts.out = argv[++i];
    } else if (a.startsWith('--out=')) {
      const val = a.slice('--out='.length);
      if (!val.trim()) throw createRunnerError('Flag --out requires a path', { exitCode: 2 });
      opts.out = val;
    } else if (a === '--timeout') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        throw createRunnerError('Flag --timeout requires milliseconds', { exitCode: 2 });
      }
      const n = Number(argv[++i]);
      if (!Number.isFinite(n) || n <= 0) {
        throw createRunnerError('Invalid --timeout: expected positive milliseconds', {
          exitCode: 2,
          code: 'INVALID_ARG',
        });
      }
      opts.timeoutMs = n;
    } else if (a.startsWith('--timeout=')) {
      const rawTimeout = a.slice('--timeout='.length).trim();
      const n = Number(rawTimeout);
      if (!rawTimeout || !Number.isFinite(n) || n <= 0) {
        throw createRunnerError('Invalid --timeout: expected positive milliseconds', {
          exitCode: 2,
          code: 'INVALID_ARG',
        });
      }
      opts.timeoutMs = n;
    } else if (!a.startsWith('-') && !opts.tool) {
      opts.tool = a.trim().toLowerCase();
    } else {
      throw createRunnerError(`Unknown option: ${a}`, { exitCode: 2, code: 'UNKNOWN_ARG' });
    }
  }
  return opts;
}

function usageText() {
  return [
    'StoryTeller Bounded CLI Runner (`engine/cli-runner.js`)',
    '',
    'Usage: node engine/cli-runner.js <lychee|lighthouse|jq|html-validate> [options]',
    '',
    'Options:',
    '  --target <path>        Local file/directory (lychee, html-validate, jq)',
    '  --url <http(s)://...>  URL to audit (lighthouse or online lychee; blocked in --enclave)',
    '  --filter <expr>        jq filter expression (default: ".")',
    '  --input-json <json>    Inline JSON input for jq',
    '  --offline / --online   Toggle lychee network mode (default: --offline for local files)',
    '  --enclave[=<id>]       Enforce enclave mode (blocks lighthouse & online lychee)',
    '  --out <path>           Write raw tool output atomically to <path> (refuses Crew stores)',
    '  --write-raw            Force writing raw output into .local/',
    '  --timeout <ms>         Bounded execution timeout (1000..180000 ms)',
    '  --json                 Emit compact JSON summary strictly <= 8192 bytes',
    '  -h, --help             Show this help text',
  ].join('\n');
}

function formatHumanSummary(report) {
  const lines = [
    `StoryTeller CLI Runner — ${report.tool} (${report.status}, enclave=${report.enclave})`,
  ];
  if (report.error) lines.push(`Error: ${report.error}`);
  if (report.installHint) lines.push(`Install (opt-in): ${report.installHint}`);
  if (report.metrics) lines.push(`Metrics: ${JSON.stringify(report.metrics)}`);
  if (report.rawOutputPath) lines.push(`Raw output: ${report.rawOutputPath}`);
  return scrubSecretsInString(lines.join('\n')).text;
}

function main(argv = process.argv.slice(2), options = {}) {
  try {
    const opts = parseCliArgs(argv);
    if (opts.help || !opts.tool) {
      process.stdout.write(`${usageText()}\n`);
      return opts.help ? 0 : 2;
    }

    const report = runTool(opts.tool, {
      cwd: options.cwd || process.cwd(),
      env: options.env || process.env,
      target: opts.target,
      url: opts.url,
      filter: opts.filter,
      inputJson: opts.inputJson,
      out: opts.out,
      writeRaw: opts.writeRaw,
      noWriteRaw: opts.noWriteRaw,
      offline: opts.offline,
      online: opts.online,
      enclave: opts.enclave,
      timeoutMs: opts.timeoutMs,
      maxBytes: MAX_OUTPUT_BYTES - 1,
    });

    const compact = compactCliSummary(report, MAX_OUTPUT_BYTES - 1);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(compact)}\n`);
    } else {
      process.stdout.write(`${formatHumanSummary(compact)}\n`);
    }

    if (compact.status === 'enclave-blocked') return 2;
    return compact.ok ? 0 : 1;
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 1;
    const rawMsg = scrubSecretsInString(err && err.message ? err.message : String(err)).text;
    const msg = truncateUtf8String(rawMsg, MAX_STDERR_BYTES);
    process.stderr.write(`[storyteller-cli-runner] ${msg}\n`);
    return code;
  }
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  MAX_OUTPUT_BYTES,
  MAX_RAW_CAPTURE_BYTES,
  SUPPORTED_TOOLS,
  CHROME_SAFE_FLAGS,
  DEFAULT_LIGHTHOUSE_CATEGORIES,
  DEFAULT_TIMEOUTS_MS,
  validateAuditUrl,
  isRemoteTarget,
  buildLighthouseArgs,
  resolveEffectiveEnclave,
  assertEnclaveAllows,
  resolveLocalTarget,
  resolveOutputFile,
  buildDefaultLocalOutPath,
  compactCliSummary,
  runLighthouse,
  runLychee,
  runHtmlValidate,
  runJq,
  runTool,
  parseCliArgs,
  usageText,
  main,
};
