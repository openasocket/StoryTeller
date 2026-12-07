#!/usr/bin/env node
'use strict';
/**
 * Enclave-safe offline dataset loader for StoryTeller (`engine/datasets.js`).
 *
 * Resolves offline datasets from `$CREW_CONFIG_DIR/datasets/<id>/` (via `current.json`
 * pointer + SHA-256 verified bundle metadata) or delegates on-demand to
 * `crew datasets query --dataset <id> --json` (`shell: false`, scrubbed child env),
 * falling back cleanly to a compact built-in core (`<= 4 KiB`) when datasets have
 * not yet been synced.
 *
 * Hard invariants:
 * - Reuses `lib/fs-safe.js` and `hooks/guard.js` (`findSecret`).
 * - Zero outbound network calls (strictly offline; `--enclave` enforced).
 * - Rejects symlinks, `..` traversal, null bytes, and SHA-256 mismatches fail-closed.
 * - Scrubs detected secrets before returning any payload.
 * - Strictly caps `queryOfflineDataset` JSON output at `MAX_DATASET_OUTPUT_BYTES = 8192`.
 */

const crypto = require('crypto');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  resolveCrewConfigDir,
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
  parseJsonPlainObject,
} = require('../lib/fs-safe');
const { findSecret } = require('../hooks/guard');
const { findExecutableOnPath } = require('../hooks/tooling');

const MAX_DATASET_OUTPUT_BYTES = 8192;
const MAX_FALLBACK_CORE_BYTES = 4096;
const MAX_POINTER_BYTES = 64 * 1024;
const MAX_DATASET_FILE_BYTES = 4 * 1024 * 1024;
const CREW_CLI_TIMEOUT_MS = 5000;

const SUPPORTED_DATASETS = Object.freeze([
  'schema-org-vocab',
  'storyteller-anti-slop-banlist',
  'storyteller-positioning-frameworks',
]);

const SUPPORTED_DATASET_SET = new Set(SUPPORTED_DATASETS);
const SAFE_DATASET_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/i;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const CMD_BATCH_EXT_RE = /\.(cmd|bat)$/i;

const SCRUBBED_ENV_KEYS = Object.freeze([
  'NODE_OPTIONS',
  'NODE_PATH',
  'NODE_EXTRA_CA_CERTS',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'ELECTRON_RUN_AS_NODE',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'DYLD_INSERT_LIBRARIES',
  'DYLD_LIBRARY_PATH',
  'DYLD_FRAMEWORK_PATH',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'CDPATH',
  'ZDOTDIR',
  'GIT_SSH_COMMAND',
  'GIT_EXEC_PATH',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
]);

const PEM_MARKER_RE =
  /(-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?-----)|(-----END [A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?-----)/gi;

function redactPemBlocksLinear(
  text,
  { replacement = '[REDACTED_SECRET]', redactUnclosedToEnd = true } = {}
) {
  const src = String(text || '');
  if (!src.includes('PRIVATE KEY') && !src.toUpperCase().includes('PRIVATE KEY')) {
    return { text: src, redactedCount: 0 };
  }
  const re = new RegExp(PEM_MARKER_RE.source, 'gi');
  const out = [];
  let cursor = 0;
  let inBlock = false;
  let blockStart = -1;
  let count = 0;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (m[1]) {
      if (!inBlock) {
        inBlock = true;
        blockStart = m.index;
      }
    } else if (m[2]) {
      if (inBlock) {
        out.push(src.slice(cursor, blockStart), replacement);
        cursor = m.index + m[0].length;
        inBlock = false;
        blockStart = -1;
        count += 1;
      } else {
        out.push(src.slice(cursor, m.index), replacement);
        cursor = m.index + m[0].length;
        count += 1;
      }
    }
  }
  if (inBlock) {
    if (redactUnclosedToEnd) {
      out.push(src.slice(cursor, blockStart), replacement);
      cursor = src.length;
      count += 1;
    } else {
      const tail = src.slice(cursor);
      const beginOnly = /-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY(?: BLOCK)?-----/gi;
      out.push(
        tail.replace(beginOnly, () => {
          count += 1;
          return replacement;
        })
      );
      cursor = src.length;
    }
  }
  if (count === 0) return { text: src, redactedCount: 0 };
  if (cursor < src.length) out.push(src.slice(cursor));
  return { text: out.join(''), redactedCount: count };
}

const SECRET_REDACT_PATTERNS = [
  /\b(?:AKIA|ASIA)(?![A-Z0-9]*EXAMPLE)[A-Z0-9]{16}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}/g,
  /\bsk-(?:(?:proj|svcacct)-)?[A-Za-z0-9_-]{20,}/g,
  /\bnpm_[A-Za-z0-9]{20,}\b/g,
];

const GENERIC_SECRET_GLOBAL_RE =
  /(\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["'`])([^"'`\s]{12,})(["'`])/gi;
const PLACEHOLDER_RE =
  /(example|changeme|change_me|dummy|placeholder|your[_-]|xxxx|\*\*\*\*|<[^<>]+>|\$\{|process\.env|os\.environ|getenv|test|fake|redacted)/i;

/**
 * Compact minimal built-in fallback core (`<= 4 KiB` serialized JSON) so StoryTeller
 * engines stay deterministic offline before `$CREW_CONFIG_DIR/datasets/` is synced.
 */
const FALLBACK_DATASETS = Object.freeze({
  'schema-org-vocab': {
    version: 'fallback-core-1',
    validContexts: ['https://schema.org', 'http://schema.org', 'https://schema.org/', 'http://schema.org/'],
    types: {
      SoftwareApplication: { required: ['name'], recommended: ['applicationCategory', 'operatingSystem', 'offers', 'url'] },
      WebSite: { required: ['name', 'url'], recommended: ['description', 'potentialAction'] },
      WebPage: { required: ['name', 'url'], recommended: ['description', 'isPartOf'] },
      Organization: { required: ['name', 'url'], recommended: ['logo', 'sameAs'] },
      Article: { required: ['headline', 'author', 'datePublished'], recommended: ['image', 'publisher', 'description'] },
      TechArticle: { required: ['headline', 'author', 'datePublished'], recommended: ['proficiencyLevel', 'description'] },
      BlogPosting: { required: ['headline', 'author', 'datePublished'], recommended: ['image', 'publisher'] },
      Product: { required: ['name'], recommended: ['description', 'offers', 'image'] },
      FAQPage: { required: ['mainEntity'], recommended: ['name', 'url'] },
      HowTo: { required: ['name', 'step'], recommended: ['description', 'totalTime'] },
      BreadcrumbList: { required: ['itemListElement'], recommended: ['name'] },
    },
  },
  'storyteller-anti-slop-banlist': {
    version: 'fallback-core-1',
    entries: [
      { phrase: 'delve', category: 'ai-slop', cut: 'use inspect' },
      { phrase: 'tapestry', category: 'ai-slop', cut: 'name parts' },
      { phrase: 'game-changer', category: 'ai-slop', cut: 'state delta' },
      { phrase: 'revolutionize', category: 'ai-slop', cut: 'name replaced flow' },
      { phrase: 'unleash', category: 'ai-slop', cut: 'name capability' },
      { phrase: 'unlock the power', category: 'ai-slop', cut: 'state outcome' },
      { phrase: 'seamless', category: 'ai-slop', cut: 'show setup' },
      { phrase: 'seamlessly', category: 'ai-slop', cut: 'show setup' },
      { phrase: 'supercharge', category: 'ai-slop', cut: 'cite speedup' },
      { phrase: "in today's fast-paced", category: 'ai-slop', cut: 'delete opener' },
      { phrase: 'navigate the landscape', category: 'ai-slop', cut: 'name hurdle' },
      { phrase: 'paradigm shift', category: 'ai-slop', cut: 'state before/after' },
      { phrase: 'synergy', category: 'ai-slop', cut: 'name handoff' },
      { phrase: 'world-class', category: 'hype', cut: 'cite benchmark' },
      { phrase: 'best-in-class', category: 'hype', cut: 'cite comparison' },
      { phrase: 'cutting-edge', category: 'hype', cut: 'cite feature' },
      { phrase: 'next-generation', category: 'hype', cut: 'name replacement' },
      { phrase: 'industry-leading', category: 'hype', cut: 'cite proof' },
      { phrase: 'unparalleled', category: 'hype', cut: 'name wedge' },
      { phrase: 'groundbreaking', category: 'hype', cut: 'cite code' },
      { phrase: 'effortless', category: 'hype', cut: 'state setup time' },
      { phrase: 'it is important to note', category: 'filler', cut: 'delete lead-in' },
      { phrase: 'in order to', category: 'filler', cut: 'use "to"' },
      { phrase: 'leverage', category: 'filler', cut: 'use "use"' },
      { phrase: 'all-in-one platform', category: 'filler', cut: 'lead with 1 wedge' },
    ],
  },
  'storyteller-positioning-frameworks': {
    version: 'fallback-core-1',
    fiveSecondClarity: {
      maxHeadlineWords: 12,
      maxOpeningFoldWords: 30,
      maxReadingSeconds: 5,
      readingWpm: 240,
      maxBulletsBeforeContrast: 3,
    },
    templates: [
      {
        id: 'icp-contrast',
        name: 'ICP Wedge Contrast',
        pattern: 'For [1 ICP] with [pain], [Product] replaces [status quo] with [1 shipped wedge].',
        goal: '1 sharp contrast in <=5s.',
      },
      {
        id: 'aeo-definition',
        name: 'AEO Definition',
        pattern: '[Product] is a [category] for [ICP] that [outcome] via [shipped mechanism].',
        goal: 'Extractable opening-fold answer.',
      },
      {
        id: 'proof-anchor',
        name: 'Proof Anchor',
        pattern: '[Outcome] verified in [shipped file/test] — zero unbacked superlatives.',
        goal: '1:1 claim-to-code parity.',
      },
    ],
    regulatedCopyLock: {
      approvedPhrase: 'Control Readiness & Pre-Assessment Evidence',
      regulatedEnclaves: ['cmmc', 'finsec', 'hipaa', 'regulated'],
    },
  },
});

const ALLOWED_CHILD_ENV_KEYS = Object.freeze([
  'PATH',
  'HOME',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'XDG_DATA_HOME',
  'CREW_CONFIG_DIR',
  'TMPDIR',
  'TEMP',
  'TMP',
  'LANG',
  'TERM',
  'NO_COLOR',
  'COLORTERM',
  'TZ',
  'USER',
  'LOGNAME',
  'SHELL',
  'SYSTEMROOT',
  'COMSPEC',
  'PATHEXT',
  'WINDIR',
  'APPDATA',
  'LOCALAPPDATA',
  'PROGRAMFILES',
  'PROGRAMFILES(X86)',
  'COMMONPROGRAMFILES',
  'GIT_CONFIG_NOSYSTEM',
  'CREW_ENCLAVE',
  'CREW_OFFLINE',
  'NO_NETWORK',
]);

const ALLOWED_CHILD_ENV_SET = new Set(ALLOWED_CHILD_ENV_KEYS);
const SCRUBBED_ENV_SET = new Set(SCRUBBED_ENV_KEYS.map((k) => k.toUpperCase()));
const CANONICAL_UPPER_ENV_KEYS = new Set([
  'PATH',
  'PATHEXT',
  'SYSTEMROOT',
  'APPDATA',
  'LOCALAPPDATA',
  'USERPROFILE',
  'HOME',
  'GIT_CONFIG_NOSYSTEM',
  'CREW_ENCLAVE',
  'CREW_OFFLINE',
  'NO_NETWORK',
]);

function scrubChildEnv(env = process.env, options = {}) {
  const source = env && typeof env === 'object' ? env : {};
  const clean = {};
  for (const [key, val] of Object.entries(source)) {
    if (val === undefined || val === null) continue;
    const upper = key.toUpperCase();
    if (SCRUBBED_ENV_SET.has(upper) || upper.startsWith('DYLD_') || upper.startsWith('LD_')) continue;
    if (!ALLOWED_CHILD_ENV_SET.has(upper) && !upper.startsWith('LC_')) continue;
    const strVal = String(val);
    if (findSecret(strVal, 'full')) continue;
    const outKey = CANONICAL_UPPER_ENV_KEYS.has(upper) ? upper : key;
    clean[outKey] = strVal;
  }
  clean.GIT_CONFIG_NOSYSTEM = '1';
  if (options && options.enclave) {
    clean.CREW_ENCLAVE = '1';
    clean.CREW_OFFLINE = '1';
    clean.NO_NETWORK = '1';
  }
  return clean;
}

function validateDatasetId(id) {
  if (typeof id !== 'string') {
    throw new Error('Invalid dataset id: expected non-empty string');
  }
  const trimmed = id.trim();
  if (
    !trimmed ||
    trimmed.includes('\0') ||
    trimmed.includes('..') ||
    trimmed.includes('/') ||
    trimmed.includes('\\')
  ) {
    throw new Error(`Invalid dataset id: path traversal or forbidden characters (${id})`);
  }
  if (!SAFE_DATASET_ID_RE.test(trimmed)) {
    throw new Error(`Invalid dataset id format: ${trimmed}`);
  }
  if (!SUPPORTED_DATASET_SET.has(trimmed)) {
    throw new Error(
      `Unsupported dataset id "${trimmed}". Supported: ${SUPPORTED_DATASETS.join(', ')}`
    );
  }
  return trimmed;
}

function assertContainedRelativePath(rootDir, relPath, label) {
  if (typeof relPath !== 'string' || !relPath.trim() || CONTROL_CHAR_RE.test(relPath)) {
    throw new Error(`Invalid ${label}: expected clean relative path`);
  }
  const normalized = relPath.replace(/\\/g, '/').trim();
  if (
    normalized.startsWith('/') ||
    /^[A-Za-z]:/.test(normalized) ||
    normalized.split('/').includes('..')
  ) {
    throw new Error(`Invalid ${label}: path traversal or absolute path rejected (${relPath})`);
  }
  const rootResolved = path.resolve(rootDir);
  const targetResolved = path.resolve(rootResolved, normalized);
  const rel = path.relative(rootResolved, targetResolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Invalid ${label}: resolved path escapes dataset root (${relPath})`);
  }
  assertNoAncestorSymlinks(targetResolved, label);
  return targetResolved;
}

function resolveDatasetDir(id, env = process.env) {
  const safeId = validateDatasetId(id);
  const crewDir = resolveCrewConfigDir(env);
  const datasetsRoot = path.join(crewDir, 'datasets');
  const datasetDir = path.join(datasetsRoot, safeId);
  const rel = path.relative(path.resolve(datasetsRoot), path.resolve(datasetDir));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`Invalid dataset directory: escapes datasets root (${safeId})`);
  }
  return { crewDir, datasetsRoot, datasetDir };
}

function verifySha256(rawContent, expectedHash, label) {
  if (typeof expectedHash !== 'string' || !expectedHash.trim()) {
    throw new Error(`Invalid ${label}: expected non-empty sha256 string`);
  }
  const cleaned = expectedHash.trim().replace(/^sha256:/i, '');
  if (!SHA256_HEX_RE.test(cleaned)) {
    throw new Error(`Invalid ${label}: malformed sha256 digest`);
  }
  const actual = crypto.createHash('sha256').update(rawContent, 'utf8').digest('hex');
  const expectedBuf = Buffer.from(cleaned.toLowerCase(), 'hex');
  const actualBuf = Buffer.from(actual.toLowerCase(), 'hex');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    throw new Error(
      `SHA-256 verification failed for ${label}: expected ${cleaned.toLowerCase()}, got ${actual}`
    );
  }
  return actual;
}

function scrubSecretsInString(text) {
  const input = String(text);
  const pemRes = redactPemBlocksLinear(input, {
    replacement: '[REDACTED_SECRET]',
    redactUnclosedToEnd: true,
  });
  let out = pemRes.text;
  let count = pemRes.redactedCount;

  for (const re of SECRET_REDACT_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, () => {
      count += 1;
      return '[REDACTED_SECRET]';
    });
  }

  GENERIC_SECRET_GLOBAL_RE.lastIndex = 0;
  out = out.replace(GENERIC_SECRET_GLOBAL_RE, (full, prefix, secretVal, suffix) => {
    if (PLACEHOLDER_RE.test(secretVal)) return full;
    count += 1;
    return `${prefix}[REDACTED_SECRET]${suffix}`;
  });

  if (findSecret(out, 'full')) {
    count += 1;
    return { text: '[REDACTED_SECRET]', redactedCount: count };
  }

  return { text: out, redactedCount: count };
}

const MAX_WALK_DEPTH = 64;
const MAX_WALK_NODES = 50000;

function scrubSecretsInValue(value) {
  let totalRedacted = 0;
  let visitedNodes = 0;
  const activeStack = new WeakSet();

  function walk(node, depth) {
    visitedNodes += 1;
    if (visitedNodes > MAX_WALK_NODES) {
      return '[TRUNCATED_MAX_NODES]';
    }
    if (typeof node === 'string') {
      const res = scrubSecretsInString(node);
      totalRedacted += res.redactedCount;
      return res.text;
    }
    if (!node || typeof node !== 'object') {
      return node;
    }
    if (depth >= MAX_WALK_DEPTH) {
      return '[TRUNCATED_MAX_DEPTH]';
    }
    if (activeStack.has(node)) {
      return '[Circular]';
    }
    activeStack.add(node);
    try {
      if (Array.isArray(node)) {
        const outArr = [];
        for (let i = 0; i < node.length; i += 1) {
          if (visitedNodes > MAX_WALK_NODES) break;
          outArr.push(walk(node[i], depth + 1));
        }
        return outArr;
      }
      const cleanObj = {};
      for (const [k, v] of Object.entries(node)) {
        if (visitedNodes > MAX_WALK_NODES) break;
        const keyRes = scrubSecretsInString(k);
        totalRedacted += keyRes.redactedCount;
        cleanObj[keyRes.text] = walk(v, depth + 1);
      }
      return cleanObj;
    } finally {
      activeStack.delete(node);
    }
  }

  return { value: walk(value, 0), redactedCount: totalRedacted };
}

function loadFromOfflineDir(id, env) {
  const { datasetDir } = resolveDatasetDir(id, env);
  assertNoAncestorSymlinks(datasetDir, `dataset directory (${id})`);
  const dirStat = assertNotSymlinkIfExists(datasetDir, `dataset directory (${id})`);
  if (!dirStat) {
    return null;
  }
  if (!dirStat.isDirectory()) {
    throw new Error(`Invalid dataset path for "${id}": expected directory`);
  }

  const currentPath = path.join(datasetDir, 'current.json');
  const currentStat = assertNotSymlinkIfExists(currentPath, `dataset current.json (${id})`);

  if (currentStat) {
    const rawPointer = readRegularFileBounded(
      currentPath,
      MAX_POINTER_BYTES,
      `dataset current.json (${id})`
    );
    const pointer = parseJsonPlainObject(rawPointer, `dataset current.json (${id})`);
    const relBundle =
      pointer.bundlePath ||
      pointer.file ||
      pointer.path ||
      pointer.dataFile ||
      pointer.snapshot ||
      null;
    const expectedSha = pointer.sha256 || pointer.checksum || pointer.digest || null;

    if (relBundle !== null) {
      const bundlePath = assertContainedRelativePath(
        datasetDir,
        relBundle,
        `dataset bundle (${id})`
      );
      const rawBundle = readRegularFileBounded(
        bundlePath,
        MAX_DATASET_FILE_BYTES,
        `dataset bundle (${id})`
      );
      const actualSha = expectedSha
        ? verifySha256(rawBundle, expectedSha, `dataset bundle (${id})`)
        : crypto.createHash('sha256').update(rawBundle, 'utf8').digest('hex');
      const bundleObj = parseJsonPlainObject(rawBundle, `dataset bundle (${id})`);
      return {
        source: 'offline-bundle',
        version: String(bundleObj.version || pointer.version || 'offline'),
        sha256: actualSha,
        payload: bundleObj,
      };
    }

    // Inline pointer payload or implicit sibling data.json / bundle.json
    const hasInlineData =
      pointer.types ||
      pointer.entries ||
      pointer.banlist ||
      pointer.templates ||
      pointer.frameworks ||
      pointer.data;
    if (hasInlineData) {
      const actualSha = crypto.createHash('sha256').update(rawPointer, 'utf8').digest('hex');
      const payload =
        pointer.data && typeof pointer.data === 'object' && !Array.isArray(pointer.data)
          ? pointer.data
          : pointer;
      return {
        source: 'offline-bundle',
        version: String(pointer.version || payload.version || 'offline'),
        sha256: actualSha,
        payload,
      };
    }

    for (const candidateName of ['data.json', 'bundle.json']) {
      const candidatePath = path.join(datasetDir, candidateName);
      const candStat = assertNotSymlinkIfExists(candidatePath, `dataset ${candidateName} (${id})`);
      if (candStat) {
        const rawBundle = readRegularFileBounded(
          candidatePath,
          MAX_DATASET_FILE_BYTES,
          `dataset ${candidateName} (${id})`
        );
        const actualSha = expectedSha
          ? verifySha256(rawBundle, expectedSha, `dataset ${candidateName} (${id})`)
          : crypto.createHash('sha256').update(rawBundle, 'utf8').digest('hex');
        const bundleObj = parseJsonPlainObject(rawBundle, `dataset ${candidateName} (${id})`);
        return {
          source: 'offline-bundle',
          version: String(bundleObj.version || pointer.version || 'offline'),
          sha256: actualSha,
          payload: bundleObj,
        };
      }
    }

    throw new Error(`Invalid dataset current.json (${id}): missing bundle path or inline payload`);
  }

  // Fallback direct bundle layout (`data.json` or `bundle.json` without `current.json`)
  for (const candidateName of ['data.json', 'bundle.json']) {
    const candidatePath = path.join(datasetDir, candidateName);
    const candStat = assertNotSymlinkIfExists(candidatePath, `dataset ${candidateName} (${id})`);
    if (candStat) {
      const rawBundle = readRegularFileBounded(
        candidatePath,
        MAX_DATASET_FILE_BYTES,
        `dataset ${candidateName} (${id})`
      );
      const actualSha = crypto.createHash('sha256').update(rawBundle, 'utf8').digest('hex');
      const bundleObj = parseJsonPlainObject(rawBundle, `dataset ${candidateName} (${id})`);
      return {
        source: 'offline-bundle',
        version: String(bundleObj.version || 'offline'),
        sha256: actualSha,
        payload: bundleObj,
      };
    }
  }

  return null;
}

function queryViaCrewCli(id, query, options = {}) {
  const env = options.env || process.env;
  const crewBin = findExecutableOnPath('crew', env);
  if (!crewBin) return null;
  if (CONTROL_CHAR_RE.test(crewBin) || CMD_BATCH_EXT_RE.test(crewBin)) {
    return null;
  }

  const args = ['datasets', 'query', '--dataset', id, '--json'];
  if (options.enclave) {
    args.push('--offline');
  }
  if (typeof query === 'string' && query.trim() && !CONTROL_CHAR_RE.test(query)) {
    args.push('--query', query.trim().slice(0, 256));
  } else if (
    query &&
    typeof query === 'object' &&
    typeof query.search === 'string' &&
    query.search.trim() &&
    !CONTROL_CHAR_RE.test(query.search)
  ) {
    args.push('--query', query.search.trim().slice(0, 256));
  }

  const res = spawnSync(crewBin, args, {
    shell: false,
    env: scrubChildEnv(env, { enclave: Boolean(options.enclave) }),
    timeout: CREW_CLI_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
    encoding: 'utf8',
    windowsHide: true,
  });

  if (res.error || res.status !== 0 || !res.stdout || !res.stdout.trim()) {
    return null;
  }

  try {
    const parsed = parseJsonPlainObject(res.stdout.trim(), `crew datasets query (${id})`);
    const payload =
      parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
        ? parsed.data
        : parsed;
    return {
      source: 'crew-cli',
      version: String(parsed.version || payload.version || 'crew-cli'),
      sha256: typeof parsed.sha256 === 'string' ? parsed.sha256 : null,
      payload,
    };
  } catch {
    return null;
  }
}

function normalizeDatasetPayload(id, rawPayload) {
  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};

  if (id === 'schema-org-vocab') {
    const validContexts = Array.isArray(payload.validContexts)
      ? payload.validContexts.filter((c) => typeof c === 'string')
      : FALLBACK_DATASETS['schema-org-vocab'].validContexts.slice();
    const types = {};
    if (payload.types && typeof payload.types === 'object' && !Array.isArray(payload.types)) {
      for (const [typeName, spec] of Object.entries(payload.types)) {
        if (!spec || typeof spec !== 'object') continue;
        types[typeName] = {
          required: Array.isArray(spec.required) ? spec.required.map(String) : [],
          recommended: Array.isArray(spec.recommended) ? spec.recommended.map(String) : [],
        };
      }
    } else if (Array.isArray(payload.types || payload.items)) {
      for (const item of payload.types || payload.items) {
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name || item.type || '').trim();
        if (!name) continue;
        types[name] = {
          required: Array.isArray(item.required) ? item.required.map(String) : [],
          recommended: Array.isArray(item.recommended) ? item.recommended.map(String) : [],
        };
      }
    }
    return { validContexts, types };
  }

  if (id === 'storyteller-anti-slop-banlist') {
    const rawList = Array.isArray(payload.entries)
      ? payload.entries
      : Array.isArray(payload.banlist)
        ? payload.banlist
        : Array.isArray(payload.phrases)
          ? payload.phrases
          : Array.isArray(payload.items)
            ? payload.items
            : [];
    const entries = [];
    for (const item of rawList) {
      if (typeof item === 'string' && item.trim()) {
        entries.push({ phrase: item.trim(), category: 'ai-slop', cut: 'cut or replace with concrete proof' });
      } else if (item && typeof item === 'object') {
        const phrase = String(item.phrase || item.term || item.p || '').trim();
        if (!phrase) continue;
        entries.push({
          phrase,
          category: String(item.category || item.c || 'ai-slop'),
          cut: String(item.cut || item.suggestion || item.s || 'replace with concrete proof'),
        });
      }
    }
    return { entries };
  }

  if (id === 'storyteller-positioning-frameworks') {
    const fallback = FALLBACK_DATASETS['storyteller-positioning-frameworks'];
    const fiveSecondClarity =
      payload.fiveSecondClarity && typeof payload.fiveSecondClarity === 'object'
        ? { ...fallback.fiveSecondClarity, ...payload.fiveSecondClarity }
        : { ...fallback.fiveSecondClarity };
    const rawTemplates = Array.isArray(payload.templates)
      ? payload.templates
      : Array.isArray(payload.wedgeTemplates)
        ? payload.wedgeTemplates
        : Array.isArray(payload.frameworks)
          ? payload.frameworks
          : fallback.templates;
    const templates = rawTemplates
      .filter((t) => t && typeof t === 'object' && (t.id || t.name))
      .map((t) => ({
        id: String(t.id || t.name),
        name: String(t.name || t.id),
        pattern: String(t.pattern || ''),
        goal: String(t.goal || ''),
      }));
    const regulatedCopyLock =
      payload.regulatedCopyLock && typeof payload.regulatedCopyLock === 'object'
        ? { ...fallback.regulatedCopyLock, ...payload.regulatedCopyLock }
        : { ...fallback.regulatedCopyLock };
    return { fiveSecondClarity, templates, regulatedCopyLock };
  }

  return payload;
}

/**
 * Load and verify an offline dataset by ID.
 * Throws fail-closed on invalid ID, path traversal, symlink, malformed disk bundle, or SHA-256 mismatch.
 * Falls back cleanly to built-in compact core (`<= 4 KiB`) when dataset has not been synced yet.
 */
function loadOfflineDataset(id, options = {}) {
  const safeId = validateDatasetId(id);
  const env = options.env || process.env;
  const enclave = Boolean(options.enclave);
  const useCrewCli = options.useCrewCli !== false;

  // 1. Prefer local `$CREW_CONFIG_DIR/datasets/<id>/` (strictly offline, SHA-256 verified)
  let loaded = loadFromOfflineDir(safeId, env);

  // 2. Delegate on-demand to `crew datasets query` when local dir is absent and `crew` is on PATH
  if (!loaded && useCrewCli) {
    loaded = queryViaCrewCli(safeId, options.query || null, { env, enclave });
  }

  // 3. Deterministic built-in fallback core (`<= 4 KiB`)
  if (!loaded) {
    const fb = FALLBACK_DATASETS[safeId];
    loaded = {
      source: 'fallback-core',
      version: fb.version,
      sha256: null,
      payload: fb,
    };
  }

  const normalized = normalizeDatasetPayload(safeId, loaded.payload);
  const scrubbed = scrubSecretsInValue(normalized);

  return {
    dataset: safeId,
    source: loaded.source,
    version: loaded.version,
    sha256: loaded.sha256,
    enclave,
    redactedSecrets: scrubbed.redactedCount,
    data: scrubbed.value,
  };
}

function applyDatasetQuery(id, data, query) {
  const q =
    typeof query === 'string'
      ? { search: query.trim() }
      : query && typeof query === 'object' && !Array.isArray(query)
        ? query
        : {};
  const searchLower = typeof q.search === 'string' ? q.search.trim().toLowerCase() : '';
  const limit = Number.isInteger(q.limit) && q.limit > 0 ? q.limit : null;

  if (id === 'schema-org-vocab') {
    const allTypes = data.types || {};
    const wantedSet = new Set();
    if (typeof q.type === 'string' && q.type.trim()) {
      wantedSet.add(q.type.trim().toLowerCase());
    }
    if (Array.isArray(q.types)) {
      for (const t of q.types) {
        if (typeof t === 'string' && t.trim()) wantedSet.add(t.trim().toLowerCase());
      }
    }

    const matchedEntries = Object.entries(allTypes).filter(([name, spec]) => {
      const lower = name.toLowerCase();
      if (wantedSet.size > 0 && !wantedSet.has(lower)) return false;
      if (searchLower) {
        const hay = `${lower} ${(spec.required || []).join(' ')} ${(spec.recommended || []).join(' ')}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const totalMatches = matchedEntries.length;
    const sliced = limit ? matchedEntries.slice(0, limit) : matchedEntries;
    const types = {};
    for (const [k, v] of sliced) types[k] = v;
    return {
      totalMatches,
      returnedCount: sliced.length,
      truncated: sliced.length < totalMatches,
      data: { validContexts: data.validContexts || [], types },
    };
  }

  if (id === 'storyteller-anti-slop-banlist') {
    const allEntries = Array.isArray(data.entries) ? data.entries : [];
    const catLower = typeof q.category === 'string' ? q.category.trim().toLowerCase() : '';
    const phraseSet = Array.isArray(q.phrases)
      ? new Set(q.phrases.map((p) => String(p).trim().toLowerCase()).filter(Boolean))
      : null;

    const matched = allEntries.filter((entry) => {
      if (catLower && String(entry.category || '').toLowerCase() !== catLower) return false;
      if (phraseSet && phraseSet.size > 0 && !phraseSet.has(String(entry.phrase || '').toLowerCase())) {
        return false;
      }
      if (searchLower) {
        const hay = `${entry.phrase} ${entry.category} ${entry.cut}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const totalMatches = matched.length;
    const sliced = limit ? matched.slice(0, limit) : matched;
    return {
      totalMatches,
      returnedCount: sliced.length,
      truncated: sliced.length < totalMatches,
      data: { entries: sliced },
    };
  }

  if (id === 'storyteller-positioning-frameworks') {
    const allTemplates = Array.isArray(data.templates) ? data.templates : [];
    const idLower = typeof q.templateId === 'string' ? q.templateId.trim().toLowerCase() : '';
    const matched = allTemplates.filter((tpl) => {
      if (idLower && String(tpl.id || '').toLowerCase() !== idLower) return false;
      if (searchLower) {
        const hay = `${tpl.id} ${tpl.name} ${tpl.pattern} ${tpl.goal}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });

    const totalMatches = matched.length;
    const sliced = limit ? matched.slice(0, limit) : matched;
    return {
      totalMatches,
      returnedCount: sliced.length,
      truncated: sliced.length < totalMatches,
      data: {
        fiveSecondClarity: data.fiveSecondClarity,
        templates: sliced,
        regulatedCopyLock: data.regulatedCopyLock,
      },
    };
  }

  return { totalMatches: 1, returnedCount: 1, truncated: false, data };
}

function byteLengthJson(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

function truncateUtf8String(value, maxBytes) {
  const str = String(value == null ? '' : value);
  if (Buffer.byteLength(str, 'utf8') <= maxBytes) return str;
  const suffix = maxBytes >= 6 ? '...' : '';
  const target = Math.max(0, maxBytes - Buffer.byteLength(suffix, 'utf8'));
  let lo = 0;
  let hi = str.length;
  while (lo < hi) {
    let mid = Math.ceil((lo + hi) / 2);
    if (mid > 0 && mid < str.length) {
      const code = str.charCodeAt(mid - 1);
      if (code >= 0xd800 && code <= 0xdbff) mid -= 1;
    }
    if (mid <= lo) break;
    if (Buffer.byteLength(str.slice(0, mid), 'utf8') <= target) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  let safeEnd = lo;
  if (safeEnd > 0 && safeEnd < str.length) {
    const code = str.charCodeAt(safeEnd - 1);
    if (code >= 0xd800 && code <= 0xdbff) safeEnd -= 1;
  }
  return `${str.slice(0, safeEnd)}${suffix}`;
}

/**
 * Strictly enforce `<= maxBytes` UTF-8 JSON ceiling on a dataset response object.
 */
function enforceJsonByteCap(envelope, maxBytes = MAX_DATASET_OUTPUT_BYTES) {
  const cap = Math.min(Math.max(256, Number(maxBytes) || MAX_DATASET_OUTPUT_BYTES), MAX_DATASET_OUTPUT_BYTES);
  const out = JSON.parse(JSON.stringify(envelope));

  if (byteLengthJson(out) <= cap) {
    return out;
  }

  out.truncated = true;

  // Trim top-level `datasets` array (used by `listOfflineDatasets`)
  if (Array.isArray(out.datasets) && byteLengthJson(out) > cap) {
    out.datasets = out.datasets.map((item) =>
      item && typeof item === 'object'
        ? {
            ...item,
            ...(typeof item.version === 'string' ? { version: truncateUtf8String(item.version, 64) } : {}),
          }
        : item
    );
    if (byteLengthJson(out) > cap) {
      const arr = out.datasets;
      let lo = 0;
      let hi = arr.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        out.datasets = arr.slice(0, mid);
        if (byteLengthJson(out) <= cap) lo = mid;
        else hi = mid - 1;
      }
      out.datasets = arr.slice(0, lo);
    }
  }

  // Trim array collections inside `out.data` (`entries`, `templates`, `items`)
  if (out.data && typeof out.data === 'object') {
    for (const arrayKey of ['entries', 'templates', 'items']) {
      if (Array.isArray(out.data[arrayKey]) && byteLengthJson(out) > cap) {
        const arr = out.data[arrayKey];
        let lo = 0;
        let hi = arr.length;
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2);
          out.data[arrayKey] = arr.slice(0, mid);
          out.returnedCount = mid;
          if (byteLengthJson(out) <= cap) {
            lo = mid;
          } else {
            hi = mid - 1;
          }
        }
        out.data[arrayKey] = arr.slice(0, lo);
        out.returnedCount = lo;
      }
    }

    // Trim `types` object map for `schema-org-vocab`
    if (
      out.data.types &&
      typeof out.data.types === 'object' &&
      !Array.isArray(out.data.types) &&
      byteLengthJson(out) > cap
    ) {
      const pairs = Object.entries(out.data.types);
      let lo = 0;
      let hi = pairs.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        const nextTypes = {};
        for (let i = 0; i < mid; i += 1) {
          nextTypes[pairs[i][0]] = pairs[i][1];
        }
        out.data.types = nextTypes;
        out.returnedCount = mid;
        if (byteLengthJson(out) <= cap) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      const finalTypes = {};
      for (let i = 0; i < lo; i += 1) {
        finalTypes[pairs[i][0]] = pairs[i][1];
      }
      out.data.types = finalTypes;
      out.returnedCount = lo;
    }
  }

  // Trim oversized scalar metadata fields if still above cap
  if (byteLengthJson(out) > cap) {
    if (typeof out.version === 'string') out.version = truncateUtf8String(out.version, 64);
    if (typeof out.source === 'string') out.source = truncateUtf8String(out.source, 32);
    if (typeof out.dataset === 'string') out.dataset = truncateUtf8String(out.dataset, 64);
    delete out.sha256;
  }

  // Final defense: airtight bounded skeleton guaranteed <= cap
  if (byteLengthJson(out) > cap) {
    const skeleton = {
      ok: Boolean(out.ok),
      ...(out.dataset ? { dataset: truncateUtf8String(out.dataset, 48) } : {}),
      ...(out.source ? { source: truncateUtf8String(out.source, 24) } : {}),
      ...(out.version ? { version: truncateUtf8String(out.version, 32) } : {}),
      enclave: Boolean(out.enclave),
      truncated: true,
      ...(Array.isArray(out.datasets) ? { datasets: [] } : { returnedCount: 0, data: {} }),
    };
    if (byteLengthJson(skeleton) <= cap) {
      return skeleton;
    }
    return { ok: Boolean(out.ok), truncated: true };
  }

  return out;
}

/**
 * Query a StoryTeller offline dataset with strict `<= 8192` byte JSON output cap.
 */
function queryOfflineDataset(id, query = {}, options = {}) {
  const safeId = validateDatasetId(id);
  const maxBytes = Math.min(
    Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_DATASET_OUTPUT_BYTES,
    MAX_DATASET_OUTPUT_BYTES
  );
  const loaded = loadOfflineDataset(safeId, { ...options, query });
  const filtered = applyDatasetQuery(safeId, loaded.data, query);

  const envelope = {
    ok: true,
    dataset: safeId,
    source: loaded.source,
    version: loaded.version,
    sha256: loaded.sha256,
    enclave: loaded.enclave,
    totalMatches: filtered.totalMatches,
    returnedCount: filtered.returnedCount,
    truncated: filtered.truncated,
    redactedSecrets: loaded.redactedSecrets,
    data: filtered.data,
  };

  return enforceJsonByteCap(envelope, maxBytes);
}

function listOfflineDatasets(options = {}) {
  const env = options.env || process.env;
  const enclave = Boolean(options.enclave);
  const maxBytes = Math.min(
    Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_DATASET_OUTPUT_BYTES,
    MAX_DATASET_OUTPUT_BYTES
  );
  const items = SUPPORTED_DATASETS.map((id) => {
    const loaded = loadOfflineDataset(id, { env, enclave, useCrewCli: false });
    return {
      id,
      source: loaded.source,
      version: loaded.version,
      sha256: loaded.sha256,
    };
  });
  return enforceJsonByteCap({ ok: true, enclave, datasets: items }, maxBytes);
}

function parseCliArgs(argv) {
  const opts = {
    list: false,
    dataset: null,
    query: '',
    enclave: false,
    noCrewCli: false,
    json: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--list') {
      opts.list = true;
    } else if (arg === '--enclave') {
      opts.enclave = true;
    } else if (arg === '--no-crew-cli') {
      opts.noCrewCli = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else if (arg === '--dataset' && i + 1 < argv.length) {
      opts.dataset = argv[++i];
    } else if (arg.startsWith('--dataset=')) {
      opts.dataset = arg.slice('--dataset='.length);
    } else if (arg === '--query' && i + 1 < argv.length) {
      opts.query = argv[++i];
    } else if (arg.startsWith('--query=')) {
      opts.query = arg.slice('--query='.length);
    } else {
      const err = new Error(`Unknown argument: ${arg}`);
      err.exitCode = 2;
      throw err;
    }
  }
  return opts;
}

function usageText() {
  return [
    'Usage: node engine/datasets.js [--list] [--dataset <id>] [--query <text>] [--enclave] [--no-crew-cli] [--json]',
    `Supported datasets: ${SUPPORTED_DATASETS.join(', ')}`,
  ].join('\n');
}

function main(argv = process.argv.slice(2)) {
  try {
    const opts = parseCliArgs(argv);
    if (opts.help || (!opts.list && !opts.dataset)) {
      process.stdout.write(`${usageText()}\n`);
      return 0;
    }
    const result = opts.list
      ? listOfflineDatasets({ enclave: opts.enclave, maxBytes: MAX_DATASET_OUTPUT_BYTES - 1 })
      : queryOfflineDataset(opts.dataset, opts.query, {
          enclave: opts.enclave,
          useCrewCli: !opts.noCrewCli,
          maxBytes: MAX_DATASET_OUTPUT_BYTES - 1,
        });
    process.stdout.write(`${JSON.stringify(result)}\n`);
    return 0;
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 1;
    const safeMsg = scrubSecretsInString(err && err.message ? err.message : String(err)).text;
    process.stderr.write(`${safeMsg}\n`);
    return code;
  }
}

module.exports = {
  MAX_DATASET_OUTPUT_BYTES,
  MAX_FALLBACK_CORE_BYTES,
  MAX_DATASET_FILE_BYTES,
  SUPPORTED_DATASETS,
  FALLBACK_DATASETS,
  SCRUBBED_ENV_KEYS,
  ALLOWED_CHILD_ENV_KEYS,
  truncateUtf8String,
  scrubChildEnv,
  scrubSecretsInString,
  scrubSecretsInValue,
  redactPemBlocksLinear,
  validateDatasetId,
  resolveDatasetDir,
  verifySha256,
  loadOfflineDataset,
  queryOfflineDataset,
  listOfflineDatasets,
  enforceJsonByteCap,
  parseCliArgs,
};

if (require.main === module) {
  process.exit(main());
}
