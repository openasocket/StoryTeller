#!/usr/bin/env node
'use strict';
/**
 * Deterministic Attribution & UTM Link Hygiene Scanner for StoryTeller (`engine/attribution-lint.js`).
 *
 * Enforces StoryTeller Gate 3 (Attribution-Wired) deterministically with zero network calls:
 *  1. Flags internal relative links polluted with `utm_*` query parameters (which split
 *     analytics sessions in PostHog, Plausible, and GA4).
 *  2. Validates UTM parameters on external/campaign CTA URLs:
 *     - Detects missing `utm_source` / `utm_medium` / `utm_campaign` when `--campaign <id>`
 *       or `--require-utm` is active (or when a URL already has partial `utm_*` params).
 *     - Detects mixed-case UTM keys, whitespace in UTM keys/values, empty UTM values, and
 *       duplicate UTM keys that fragment MeasureUp funnels.
 *     - Verifies `utm_campaign` matches `.storyteller.json` `campaigns[].attribution.utmCampaign`.
 *  3. On HTML surfaces, verifies primary CTA elements declare matching analytics event hooks
 *     (`data-event` or `data-ph-capture-attribute` / `data-ph-capture-attribute-*`) aligned with
 *     `.storyteller.json` `campaigns[].attribution.primaryEvent` when `--check-events` is set.
 *  4. Enforces `lib/fs-safe.js` symlink/containment safety, secret scrubbing, and `<= 8192`-byte
 *     compact JSON stdout (writing full link inventory ONLY to `--out <path>` or `.local/`).
 *
 * Hard invariants:
 *  - Zero network calls, zero child processes, zero mutations to Crew stores.
 *  - Reuses `lib/fs-safe.js`, `engine/datasets.js`, `engine/copy-seo-lint.js`,
 *    `engine/cli-runner.js`, `hooks/guard.js`, and `hooks/ledger.js`.
 *  - Fail-closed exit code `2` on unknown flags, missing arguments, symlink/traversal paths,
 *    protected output paths, invalid ledgers, or unknown `--campaign` IDs.
 */

const crypto = require('crypto');
const path = require('path');
const {
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
  parseJsonPlainObject,
  writeAtomicNoFollow,
  resolveCrewConfigDir,
} = require('../lib/fs-safe');
const {
  MAX_DATASET_OUTPUT_BYTES,
  truncateUtf8String,
  scrubSecretsInString,
  scrubSecretsInValue,
  redactPemBlocksLinear,
} = require('./datasets');
const {
  decodeHtmlEntities,
  detectFormat,
  maskNonProseBlocks,
} = require('./copy-seo-lint');
const {
  resolveLocalTarget,
  resolveOutputFile,
} = require('./cli-runner');
const { findSecret } = require('../hooks/guard');
const {
  STORYTELLER_FILE,
  RAINMAKER_INBOX_FILE,
  CREW_PEER_FILES,
} = require('../hooks/ledger');

const MAX_OUTPUT_BYTES = MAX_DATASET_OUTPUT_BYTES; // 8192
const MAX_TARGET_BYTES = 2 * 1024 * 1024; // 2 MiB
const MAX_LEDGER_BYTES = 1024 * 1024; // 1 MiB
const MAX_STDERR_BYTES = 1024;

const REQUIRED_UTM_KEYS = Object.freeze(['utm_source', 'utm_medium', 'utm_campaign']);
const EVENT_HOOK_ATTRS = Object.freeze(['data-event', 'data-ph-capture-attribute']);

const CONTROL_CHAR_RE = /[\r\n\0]/;
const SPECIAL_SCHEME_RE = /^(?:mailto|tel|javascript|data|blob|about|ftp|file|sms|geo):/i;
const HTTP_SCHEME_RE = /^https?:\/\//i;
const PROTOCOL_RELATIVE_RE = /^\/\/[^/\s]/;
const UTM_KEY_LOOSE_RE = /^\s*utm(?:_|\s+[a-z])/i;
const SENSITIVE_QUERY_KEY_RE =
  /^(?:api[_-]?key|apikey|token|access[_-]?token|auth[_-]?token|id[_-]?token|secret|client[_-]?secret|password|passwd|pwd|private[_-]?key|session[_-]?id|sig|signature)$/i;

const PROTECTED_NON_LEDGER_BASENAMES = new Set(
  [RAINMAKER_INBOX_FILE, '.crew.json', ...Object.values(CREW_PEER_FILES)]
    .map((f) => String(f).toLowerCase())
    .filter((f) => f !== STORYTELLER_FILE.toLowerCase())
);

const EXTRA_SECRET_PATTERNS = Object.freeze([
  /\bya29\.[A-Za-z0-9._-]{16,}\b/g,
  /\bph[xc]_[A-Za-z0-9_-]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}\b/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{16,}\b/gi,
]);

const PRIMARY_CTA_CLASS_RE =
  /\b(?:primary-cta|cta-primary|hero-cta|btn-primary|primary-btn|button-primary|primary-button|cta)\b/i;
const SECONDARY_CTA_CLASS_RE =
  /\b(?:btn|button|action|signup|sign-up|get-started|install|download|pricing-cta|subscribe|try-now|launch)\b/i;
const PRIMARY_CTA_ID_RE = /(?:^|[-_])(?:primary[-_]?cta|hero[-_]?cta|cta)(?:$|[-_])/i;
const CTA_TEXT_RE =
  /\b(?:get started|start free|start now|sign up|signup|install|try now|try free|book a? ?demo|request demo|buy now|upgrade|launch|download|subscribe|join|claim|contact sales|view pricing|deploy|register|free trial|open app|run now)\b/i;
const NON_CTA_BADGE_HOST_RE = /^(?:https?:)?\/\/(?:img\.shields\.io|badgen\.net|badge\.fury\.io)\//i;

function createLintError(message, exitCode = 2, code = 'ATTRIBUTION_LINT_ERROR') {
  const err = new Error(message);
  err.exitCode = exitCode;
  err.code = code;
  return err;
}

function scrubExtraSecrets(raw) {
  const pemRes = redactPemBlocksLinear(String(raw || ''), {
    replacement: '[REDACTED_SECRET]',
    redactUnclosedToEnd: true,
  });
  let out = pemRes.text;
  let extraRedactions = pemRes.redactedCount;
  for (const re of EXTRA_SECRET_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, () => {
      extraRedactions += 1;
      return '[REDACTED_SECRET]';
    });
  }
  const base = scrubSecretsInString(out);
  return {
    text: base.text,
    redactedCount: extraRedactions + base.redactedCount,
  };
}

function scrubRawQuerySensitiveParams(rawQuery) {
  return String(rawQuery || '')
    .split('&')
    .map((part) => {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) return part;
      const key = part.slice(0, eqIdx);
      const val = part.slice(eqIdx + 1);
      const decodedKey = safeDecodeQueryComponent(key).trim();
      if (SENSITIVE_QUERY_KEY_RE.test(decodedKey) && val.length > 0) {
        return `${key}=[REDACTED_SECRET]`;
      }
      return part;
    })
    .join('&');
}

function scrubUrlSensitiveParams(rawUrl) {
  const input = String(rawUrl || '');
  const hashIdx = input.indexOf('#');
  const beforeHash = hashIdx === -1 ? input : input.slice(0, hashIdx);
  let hashPart = hashIdx === -1 ? '' : input.slice(hashIdx);

  let cleanBefore = beforeHash;
  const qIdx = beforeHash.indexOf('?');
  if (qIdx !== -1) {
    const base = beforeHash.slice(0, qIdx);
    const rawQuery = beforeHash.slice(qIdx + 1);
    cleanBefore = `${base}?${scrubRawQuerySensitiveParams(rawQuery)}`;
  }

  if (hashPart) {
    const hqIdx = hashPart.indexOf('?');
    if (hqIdx !== -1) {
      const hBase = hashPart.slice(0, hqIdx);
      const hQuery = hashPart.slice(hqIdx + 1);
      hashPart = `${hBase}?${scrubRawQuerySensitiveParams(hQuery)}`;
    }
  }

  return scrubExtraSecrets(`${cleanBefore}${hashPart}`).text;
}

const MAX_SCRUB_DEPTH = 64;
const MAX_SCRUB_NODES = 50000;

function scrubValueDeep(value) {
  let total = 0;
  let visitedNodes = 0;
  const activeStack = new WeakSet();
  function walk(node, depth) {
    visitedNodes += 1;
    if (visitedNodes > MAX_SCRUB_NODES) {
      return '[TRUNCATED_NODES]';
    }
    if (typeof node === 'string') {
      const res = scrubExtraSecrets(node);
      total += res.redactedCount;
      return res.text;
    }
    if (!node || typeof node !== 'object') {
      return node;
    }
    if (depth >= MAX_SCRUB_DEPTH) {
      return '[TRUNCATED_DEPTH]';
    }
    if (activeStack.has(node)) {
      return '[CIRCULAR]';
    }
    activeStack.add(node);
    try {
      if (Array.isArray(node)) {
        return node.map((item) => walk(item, depth + 1));
      }
      const out = {};
      for (const [k, v] of Object.entries(node)) {
        const keyRes = scrubExtraSecrets(k);
        total += keyRes.redactedCount;
        out[keyRes.text] = walk(v, depth + 1);
      }
      return out;
    } finally {
      activeStack.delete(node);
    }
  }
  return {
    value: walk(value, 0),
    redactedCount: total,
  };
}

function byteLengthJson(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

function createLineIndex(text) {
  const src = String(text || '');
  const lineStarts = [0];
  for (let i = 0; i < src.length; i += 1) {
    if (src.charCodeAt(i) === 10) lineStarts.push(i + 1);
  }
  return lineStarts;
}

function lineAndColAt(text, index, lineStarts = null) {
  const safeIdx = Math.max(0, Math.min(index, text.length));
  if (Array.isArray(lineStarts) && lineStarts.length > 0) {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= safeIdx) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: safeIdx - lineStarts[lo] + 1 };
  }
  const prefix = text.slice(0, safeIdx);
  const lastNl = prefix.lastIndexOf('\n');
  let line = 1;
  for (let i = 0; i < prefix.length; i += 1) {
    if (prefix.charCodeAt(i) === 10) line += 1;
  }
  const column = lastNl === -1 ? safeIdx + 1 : safeIdx - lastNl;
  return { line, column };
}

function hasPathTraversalSegment(rawPath) {
  const normalized = String(rawPath || '').replace(/\\/g, '/');
  return normalized.split('/').includes('..');
}

function assertCleanPathInput(rawPath, label) {
  if (typeof rawPath !== 'string' || !rawPath.trim() || CONTROL_CHAR_RE.test(rawPath)) {
    throw createLintError(
      `Invalid ${label}: expected non-empty path without control characters`,
      2,
      'INVALID_PATH'
    );
  }
  if (hasPathTraversalSegment(rawPath)) {
    throw createLintError(
      `Invalid ${label}: path traversal ("..") rejected (${rawPath})`,
      2,
      'PATH_TRAVERSAL'
    );
  }
}

function displayRelativePath(absPath, cwd = process.cwd()) {
  if (!absPath) return null;
  const rel = path
    .relative(path.resolve(cwd || process.cwd()), path.resolve(absPath))
    .replace(/\\/g, '/');
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? rel : path.basename(absPath);
}

function assertSafeExplicitLedgerPath(resolvedPath, env = process.env) {
  const norm = String(resolvedPath || '').replace(/\\/g, '/');
  const segments = norm.split('/').filter(Boolean).map((s) => s.toLowerCase());
  const base = path.basename(resolvedPath).toLowerCase();
  if (
    PROTECTED_NON_LEDGER_BASENAMES.has(base) ||
    segments.includes('.ai-audit') ||
    segments.includes('.crew') ||
    segments.includes('.git')
  ) {
    throw createLintError(
      `Refusing protected non-ledger path for --ledger (${path.basename(resolvedPath)})`,
      2,
      'PROTECTED_PATH'
    );
  }
  try {
    const crewConfigDir = path.resolve(resolveCrewConfigDir(env || process.env));
    const relCrew = path.relative(crewConfigDir, path.resolve(resolvedPath));
    if (relCrew === '' || (!relCrew.startsWith('..') && !path.isAbsolute(relCrew))) {
      throw createLintError(
        'Refusing --ledger inside protected $CREW_CONFIG_DIR',
        2,
        'PROTECTED_PATH'
      );
    }
  } catch (err) {
    if (err && err.code === 'PROTECTED_PATH') throw err;
  }
}

/**
 * Safely load `.storyteller.json` (read-only) with fail-closed symlink, containment,
 * size-bound, and JSON plain-object validation.
 */
function readLedgerSafely(cwd, explicitLedgerPath = null, env = process.env) {
  const baseDir = path.resolve(cwd || process.cwd());
  let ledgerPath;

  if (explicitLedgerPath) {
    assertCleanPathInput(explicitLedgerPath, '--ledger path');
    const trimmed = explicitLedgerPath.trim();
    const resolved = path.isAbsolute(trimmed)
      ? path.resolve(trimmed)
      : path.resolve(baseDir, trimmed);
    const rel = path.relative(baseDir, resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw createLintError(
        `Invalid --ledger path: resolved path escapes working directory (${explicitLedgerPath})`,
        2,
        'PATH_TRAVERSAL'
      );
    }
    assertSafeExplicitLedgerPath(resolved, env);
    ledgerPath = resolved;
  } else {
    ledgerPath = path.join(baseDir, STORYTELLER_FILE);
  }

  let st;
  try {
    assertNoAncestorSymlinks(ledgerPath, STORYTELLER_FILE);
    st = assertNotSymlinkIfExists(ledgerPath, STORYTELLER_FILE);
  } catch (err) {
    throw createLintError(
      `Refusing symlinked ledger: ${err && err.message ? err.message : String(err)}`,
      2,
      'SYMLINK_REJECTED'
    );
  }

  if (!st) {
    if (explicitLedgerPath) {
      throw createLintError(`Ledger file not found: ${explicitLedgerPath}`, 2, 'ENOENT');
    }
    return { found: false, ledgerPath: null, ledger: null };
  }

  if (!st.isFile()) {
    throw createLintError(
      `Invalid ledger: must be a regular file (${displayRelativePath(ledgerPath, baseDir)})`,
      2,
      'INVALID_LEDGER'
    );
  }

  try {
    const raw = readRegularFileBounded(ledgerPath, MAX_LEDGER_BYTES, STORYTELLER_FILE);
    const ledger = parseJsonPlainObject(raw, STORYTELLER_FILE);
    return {
      found: true,
      ledgerPath: displayRelativePath(ledgerPath, baseDir),
      ledger,
    };
  } catch (err) {
    throw createLintError(
      `Invalid ledger (${displayRelativePath(ledgerPath, baseDir)}): ${err && err.message ? err.message : String(err)}`,
      2,
      'INVALID_LEDGER'
    );
  }
}

/**
 * Mask Markdown inline code spans (`...` or ``...``) while preserving length & newlines
 * so code documentation examples don't trigger false-positive link findings.
 */
function maskMarkdownInlineCode(text) {
  const src = String(text || '');
  const len = src.length;
  const failedTickLens = new Set();
  const out = [];
  let i = 0;
  while (i < len) {
    if (src[i] === '`') {
      let tickLen = 0;
      while (i + tickLen < len && src[i + tickLen] === '`') {
        tickLen += 1;
      }
      if (failedTickLens.has(tickLen)) {
        out.push(src.slice(i, i + tickLen));
        i += tickLen;
        continue;
      }
      const closeSeq = '`'.repeat(tickLen);
      let searchIdx = i + tickLen;
      let closeIdx = -1;
      while (searchIdx < len) {
        const candidate = src.indexOf(closeSeq, searchIdx);
        if (candidate === -1) break;
        const beforeOk = candidate === i + tickLen || src[candidate - 1] !== '`';
        const afterOk = candidate + tickLen >= len || src[candidate + tickLen] !== '`';
        if (beforeOk && afterOk) {
          closeIdx = candidate;
          break;
        }
        // Skip past the entire contiguous run of backticks to stay strictly O(N)
        let runEnd = candidate + tickLen;
        while (runEnd < len && src[runEnd] === '`') runEnd += 1;
        searchIdx = runEnd;
      }
      if (closeIdx !== -1) {
        const span = src.slice(i, closeIdx + tickLen);
        out.push(span.replace(/[^\n]/g, ' '));
        i = closeIdx + tickLen;
        continue;
      }
      failedTickLens.add(tickLen);
      out.push(src.slice(i, i + tickLen));
      i += tickLen;
      continue;
    }
    const nextTick = src.indexOf('`', i);
    if (nextTick === -1) {
      out.push(src.slice(i));
      break;
    }
    out.push(src.slice(i, nextTick));
    i = nextTick;
  }
  return out.join('');
}

function safeDecodeQueryComponent(raw) {
  const s = String(raw || '').replace(/\+/g, ' ');
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * Classify a link href into `anchor`, `special`, `external`, or `internal`.
 */
function classifyHref(rawHref) {
  const trimmed = String(rawHref || '').trim();
  if (!trimmed) {
    return 'anchor';
  }
  if (trimmed.startsWith('#/') || trimmed.startsWith('#!/')) {
    return 'internal';
  }
  if (trimmed.startsWith('#')) {
    return 'anchor';
  }
  if (HTTP_SCHEME_RE.test(trimmed) || PROTOCOL_RELATIVE_RE.test(trimmed)) {
    return 'external';
  }
  if (SPECIAL_SCHEME_RE.test(trimmed)) {
    return 'special';
  }
  // Reject unknown schemes (e.g. `custom-scheme:foo`) from being misclassified as internal
  if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
    return 'special';
  }
  return 'internal';
}

function parseRawQuerySegment(rawQuery, inFragment) {
  const params = [];
  if (!rawQuery) return params;
  const parts = rawQuery.split('&');
  for (const part of parts) {
    if (!part) continue;
    const eqIdx = part.indexOf('=');
    const rawKeyEncoded = eqIdx === -1 ? part : part.slice(0, eqIdx);
    const rawValueEncoded = eqIdx === -1 ? '' : part.slice(eqIdx + 1);
    const rawKey = safeDecodeQueryComponent(rawKeyEncoded);
    const rawValue = safeDecodeQueryComponent(rawValueEncoded);
    const normalizedKey = rawKey.trim().toLowerCase().replace(/\s+/g, '_');
    const isUtm = UTM_KEY_LOOSE_RE.test(rawKey) || normalizedKey.startsWith('utm_');

    params.push({
      rawKey,
      rawKeyEncoded,
      normalizedKey,
      rawValue,
      rawValueEncoded,
      hasEquals: eqIdx !== -1,
      isUtm,
      inFragment,
    });
  }
  return params;
}

/**
 * Deterministically parse raw query parameters from any relative or absolute href
 * (including query strings placed after URL `#` fragments), preserving raw keys/values,
 * casing, whitespace, encoding, and duplicates.
 */
function parseQueryParams(rawHref) {
  const href = String(rawHref || '').trim();
  const hashIdx = href.indexOf('#');
  const beforeHash = hashIdx === -1 ? href : href.slice(0, hashIdx);
  const hashPart = hashIdx === -1 ? '' : href.slice(hashIdx + 1);

  const qIdx = beforeHash.indexOf('?');
  const hasBeforeQuery = qIdx !== -1;
  const rawQuery = hasBeforeQuery ? beforeHash.slice(qIdx + 1) : '';

  const fqIdx = hashPart.indexOf('?');
  const hasFragmentQuery = fqIdx !== -1;
  const rawFragmentQuery = hasFragmentQuery ? hashPart.slice(fqIdx + 1) : '';

  if (!hasBeforeQuery && !hasFragmentQuery) {
    return {
      hasQuery: false,
      hasFragmentQuery: false,
      rawQuery: '',
      rawFragmentQuery: '',
      params: [],
      utmParams: [],
      fragmentUtmParams: [],
    };
  }

  const params = [
    ...parseRawQuerySegment(rawQuery, false),
    ...parseRawQuerySegment(rawFragmentQuery, true),
  ];

  const utmParams = params.filter((p) => p.isUtm);
  const fragmentUtmParams = utmParams.filter((p) => p.inFragment);

  return {
    hasQuery: true,
    hasFragmentQuery,
    rawQuery,
    rawFragmentQuery,
    params,
    utmParams,
    fragmentUtmParams,
  };
}

function unwrapJsxStringLiteral(expr) {
  const s = String(expr || '').trim();
  if (s.length < 2) return null;
  const first = s[0];
  const last = s[s.length - 1];
  if ((first === '"' || first === "'" || first === '`') && last === first) {
    // Verify no unescaped closing quote earlier in the expression (e.g. "a" + "b")
    for (let k = 1; k < s.length - 1; k += 1) {
      if (s[k] === '\\') {
        k += 1;
        continue;
      }
      if (s[k] === first) return null;
    }
    return decodeHtmlEntities(s.slice(1, -1));
  }
  return null;
}

/**
 * Strictly O(N) character-level parser for flat JSX router object literals
 * (`{ pathname: "...", search: "...", hash: "...", query: { k: "v" } }`).
 * Avoids regex string/quote backtracking on adversarial inputs.
 */
function parseSimpleJsObjectLiteral(inner, allowNestedQuery = false) {
  const fields = Object.create(null);
  const src = String(inner || '');
  const len = src.length;
  let i = 0;

  const isWs = (c) => c === ' ' || c === '\t' || c === '\n' || c === '\r';
  const isIdentChar = (c) =>
    (c >= 'a' && c <= 'z') ||
    (c >= 'A' && c <= 'Z') ||
    (c >= '0' && c <= '9') ||
    c === '_' ||
    c === '.' ||
    c === '-';

  const readQuoted = () => {
    const q = src[i];
    const start = i;
    i += 1;
    while (i < len) {
      const ch = src[i];
      if (ch === '\\') {
        i += 2;
        continue;
      }
      if (ch === q) {
        i += 1;
        return src.slice(start, i);
      }
      i += 1;
    }
    return null;
  };

  while (i < len) {
    while (i < len && (isWs(src[i]) || src[i] === ',')) i += 1;
    if (i >= len) break;

    let key = '';
    if (src[i] === '"' || src[i] === "'") {
      const rawKey = readQuoted();
      if (!rawKey) break;
      key = rawKey.slice(1, -1);
    } else {
      const keyStart = i;
      while (i < len && isIdentChar(src[i])) i += 1;
      key = src.slice(keyStart, i);
    }
    if (!key) {
      i += 1;
      continue;
    }

    while (i < len && isWs(src[i])) i += 1;
    if (i >= len || src[i] !== ':') {
      // Skip until next comma at depth 0
      while (i < len && src[i] !== ',') i += 1;
      continue;
    }
    i += 1;
    while (i < len && isWs(src[i])) i += 1;
    if (i >= len) break;

    const ch = src[i];
    if (ch === '"' || ch === "'" || ch === '`') {
      const rawVal = readQuoted();
      if (!rawVal) break;
      const decoded = unwrapJsxStringLiteral(rawVal);
      if (decoded !== null && !(key in fields)) {
        fields[key] = decoded;
      }
    } else if (ch === '{') {
      const objStart = i + 1;
      let depth = 1;
      i += 1;
      let q = null;
      while (i < len && depth > 0) {
        const c = src[i];
        if (q) {
          if (c === '\\') {
            i += 2;
            continue;
          }
          if (c === q) q = null;
        } else if (c === '"' || c === "'" || c === '`') {
          q = c;
        } else if (c === '{') {
          depth += 1;
        } else if (c === '}') {
          depth -= 1;
          if (depth === 0) break;
        }
        i += 1;
      }
      const nestedRaw = src.slice(objStart, i);
      if (i < len && src[i] === '}') i += 1;
      if (allowNestedQuery && key === 'query' && !('query' in fields)) {
        fields.query = parseSimpleJsObjectLiteral(nestedRaw, false);
      }
    } else {
      // Skip arbitrary non-string value cleanly respecting quotes and balanced delimiters
      let depth = 0;
      let q = null;
      while (i < len) {
        const c = src[i];
        if (q) {
          if (c === '\\') {
            i += 2;
            continue;
          }
          if (c === q) q = null;
        } else if (c === '"' || c === "'" || c === '`') {
          q = c;
        } else if (c === '(' || c === '[' || c === '{') {
          depth += 1;
        } else if (c === ')' || c === ']' || c === '}') {
          if (depth > 0) depth -= 1;
        } else if (c === ',' && depth === 0) {
          break;
        }
        i += 1;
      }
    }
  }
  return fields;
}

function unwrapJsxRouterObject(expr) {
  const s = String(expr || '').trim();
  if (!s.startsWith('{') || !s.endsWith('}')) return null;
  const inner = s.slice(1, -1);
  const parsed = parseSimpleJsObjectLiteral(inner, true);
  const pathname = typeof parsed.pathname === 'string' ? parsed.pathname : null;
  let search = typeof parsed.search === 'string' ? parsed.search : null;
  const hash = typeof parsed.hash === 'string' ? parsed.hash : null;

  if (!search && parsed.query && typeof parsed.query === 'object') {
    const pairs = [];
    for (const [k, v] of Object.entries(parsed.query)) {
      if (k && typeof v === 'string') {
        pairs.push(`${k}=${v}`);
      }
    }
    if (pairs.length > 0) {
      search = `?${pairs.join('&')}`;
    }
  }

  if (!pathname && !search && !hash) return null;
  const cleanSearch = search ? (search.startsWith('?') ? search : `?${search}`) : '';
  const cleanHash = hash ? (hash.startsWith('#') ? hash : `#${hash}`) : '';
  return `${pathname || ''}${cleanSearch}${cleanHash}`;
}

function unwrapJsxAttrValue(rawExpr) {
  const trimmed = String(rawExpr || '').trim();
  const strVal = unwrapJsxStringLiteral(trimmed);
  if (strVal !== null) return strVal;
  const objVal = unwrapJsxRouterObject(trimmed);
  if (objVal !== null) return objVal;
  return null;
}

/**
 * Parse HTML & JSX tag attributes from the inner attribute string
 * (e.g. `href="..." data-event="foo"`, `to={"/pricing?utm_source=nav"}`, `className="btn-primary"`).
 */
function parseHtmlAttributes(attrText) {
  const attrs = Object.create(null);
  const src = String(attrText || '');
  let i = 0;
  const len = src.length;

  while (i < len) {
    while (i < len && /[\s/]/.test(src[i])) i += 1;
    if (i >= len) break;

    // Skip JSX spread attributes `{...props}`
    if (src[i] === '{') {
      let depth = 1;
      i += 1;
      let q = null;
      while (i < len && depth > 0) {
        const ch = src[i];
        if (q) {
          if (ch === '\\') {
            i += 2;
            continue;
          }
          if (ch === q) q = null;
        } else if (ch === '"' || ch === "'" || ch === '`') {
          q = ch;
        } else if (ch === '{') {
          depth += 1;
        } else if (ch === '}') {
          depth -= 1;
        }
        i += 1;
      }
      continue;
    }

    const nameStart = i;
    while (i < len && !/[\s=/>"'`{}]/.test(src[i])) i += 1;
    const name = src.slice(nameStart, i).toLowerCase();
    if (!name) {
      i += 1;
      continue;
    }

    while (i < len && /\s/.test(src[i])) i += 1;
    if (i < len && src[i] === '=') {
      i += 1;
      while (i < len && /\s/.test(src[i])) i += 1;
      let val = '';
      if (i < len && (src[i] === '"' || src[i] === "'")) {
        const quote = src[i];
        i += 1;
        const valStart = i;
        while (i < len && src[i] !== quote) i += 1;
        val = decodeHtmlEntities(src.slice(valStart, i));
        if (i < len && src[i] === quote) i += 1;
      } else if (i < len && src[i] === '{') {
        i += 1;
        const exprStart = i;
        let depth = 1;
        let q = null;
        while (i < len && depth > 0) {
          const ch = src[i];
          if (q) {
            if (ch === '\\') {
              i += 2;
              continue;
            }
            if (ch === q) q = null;
          } else if (ch === '"' || ch === "'" || ch === '`') {
            q = ch;
          } else if (ch === '{') {
            depth += 1;
          } else if (ch === '}') {
            depth -= 1;
            if (depth === 0) break;
          }
          i += 1;
        }
        const rawExpr = src.slice(exprStart, i);
        if (i < len && src[i] === '}') i += 1;
        const unwrapped = unwrapJsxAttrValue(rawExpr);
        val = unwrapped !== null ? unwrapped : null;
      } else {
        const valStart = i;
        while (i < len && !/[\s>]/.test(src[i])) i += 1;
        val = decodeHtmlEntities(src.slice(valStart, i));
      }
      if (val !== null) {
        attrs[name] = val;
      }
    } else {
      attrs[name] = '';
    }
  }
  return attrs;
}

function stripInnerHtmlToText(fragment) {
  return decodeHtmlEntities(String(fragment || '').replace(/<[^<>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeMarkdownHref(rawTarget) {
  let s = String(rawTarget || '').trim();
  if (!s) return '';
  if (s.startsWith('<') && s.includes('>')) {
    return s.slice(1, s.indexOf('>')).trim();
  }
  const spaceIdx = s.search(/(?<!\s)\s+["'(]/);
  if (spaceIdx !== -1) {
    s = s.slice(0, spaceIdx).trim();
  }
  return s;
}

/**
 * Scan balanced Markdown links (`[label](target)` and linked images `[![alt](img)](target)`),
 * skipping standalone images (`![alt](src)`).
 */
function scanMarkdownInlineLinks(maskedText, lineStarts = null) {
  const results = [];
  const src = String(maskedText || '');
  const len = src.length;
  const linesIdx = lineStarts || createLineIndex(src);

  // Pre-compute matching `]` index for every `[` in a single strictly O(N) stack pass
  // (resetting on paragraph breaks `\n\n` and skipping backslash-escaped chars).
  const closeForOpen = new Map();
  const stack = [];
  for (let p = 0; p < len; p += 1) {
    const ch = src[p];
    if (ch === '\\' && p + 1 < len) {
      p += 1;
      continue;
    }
    if (ch === '\n' && p + 1 < len && src[p + 1] === '\n') {
      stack.length = 0;
      continue;
    }
    if (ch === '[') {
      stack.push(p);
    } else if (ch === ']') {
      if (stack.length > 0) {
        closeForOpen.set(stack.pop(), p);
      }
    }
  }

  if (closeForOpen.size === 0) {
    return results;
  }

  const lastCloseParen = src.lastIndexOf(')');
  const MAX_LINK_TARGET_LEN = 4096;
  let i = 0;

  while (i < len) {
    if (src[i] === '[') {
      // Skip standalone image syntax `![alt](src)` (unless nested inside outer `[...]`)
      if (i > 0 && src[i - 1] === '!') {
        i += 1;
        continue;
      }
      const labelEnd = closeForOpen.get(i);
      if (labelEnd === undefined) {
        i += 1;
        continue;
      }
      const j = labelEnd + 1;
      if (j < len && src[j] === '(' && j < lastCloseParen) {
        // Parse target inside `(...)` with balanced parentheses or `<...>` (bounded to stay O(N))
        let k = j + 1;
        while (k < len && (src[k] === ' ' || src[k] === '\t')) k += 1;
        let rawTarget = '';
        let endParen = -1;
        const maxScan = Math.min(len, j + 1 + MAX_LINK_TARGET_LEN);
        if (k < maxScan && src[k] === '<') {
          const gt = src.indexOf('>', k + 1);
          if (gt !== -1 && gt < maxScan) {
            rawTarget = src.slice(k, gt + 1);
            const closeP = src.indexOf(')', gt + 1);
            if (closeP !== -1 && closeP < maxScan) endParen = closeP;
          }
        } else {
          let pDepth = 1;
          let m = j + 1;
          let inQuote = null;
          while (m < maxScan && pDepth > 0) {
            const ch = src[m];
            if (ch === '\n') break;
            if (ch === '\\' && m + 1 < maxScan) {
              m += 2;
              continue;
            }
            if (inQuote) {
              if (ch === inQuote) inQuote = null;
            } else if (ch === '"' || ch === "'") {
              inQuote = ch;
            } else if (ch === '(') {
              pDepth += 1;
            } else if (ch === ')') {
              pDepth -= 1;
              if (pDepth === 0) {
                endParen = m;
                break;
              }
            }
            m += 1;
          }
          if (endParen !== -1) {
            rawTarget = src.slice(j + 1, endParen);
          }
        }

        if (endParen !== -1) {
          const href = normalizeMarkdownHref(rawTarget);
          const rawLabel = src.slice(i + 1, labelEnd);
          // For linked images `[![alt](img)](url)`, extract alt text
          const cleanLabel = rawLabel
            .replace(/!\[([^\[\]]*)\]\([^()\n]*\)/g, '$1')
            .replace(/[*_`~]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
          if (href) {
            const loc = lineAndColAt(src, i, linesIdx);
            results.push({
              href,
              text: cleanLabel,
              line: loc.line,
              source: 'markdown',
            });
          }
          i = endParen + 1;
          continue;
        }
      }
    }
    i += 1;
  }

  return results;
}

const HTML_ELEMENT_TAGS = new Set(['a', 'button', 'input', 'form', 'area', 'router-link', 'nuxt-link']);
const JSX_COMPONENT_TAGS = new Set(['Link', 'NavLink', 'RouterLink', 'NuxtLink', 'Button']);
const INNER_TEXT_TAGS = new Set(['a', 'button', 'link', 'navlink', 'routerlink', 'nuxtlink', 'router-link', 'nuxt-link']);

/**
 * Scan HTML and JSX/SPA opening tags (`a`, `button`, `input`, `form`, `area`, `router-link`,
 * `nuxt-link`, `<Link>`, `<NavLink>`, `<RouterLink>`, `<NuxtLink>`, `<Button>`) accurately across
 * multiple lines, quoted attributes, and JSX `{...}` expressions containing `>`.
 */
function scanHtmlElements(maskedText, lineStarts = null) {
  const elements = [];
  const src = String(maskedText || '');
  const len = src.length;
  const lastGt = src.lastIndexOf('>');
  if (lastGt === -1) return elements;
  const lastCloseBrace = src.lastIndexOf('}');
  const linesIdx = lineStarts || createLineIndex(src);
  const MAX_TAG_ATTR_SCAN = 16384;
  const MAX_JSX_BRACE_DEPTH = 32;
  let i = 0;

  while (i < len && i < lastGt) {
    const lt = src.indexOf('<', i);
    if (lt === -1 || lt > lastGt) break;

    // Match opening tag name
    let pos = lt + 1;
    if (pos >= len || src[pos] === '/' || src[pos] === '!' || src[pos] === '?') {
      i = lt + 1;
      continue;
    }
    const nameStart = pos;
    while (pos < len && /[a-zA-Z0-9-]/.test(src[pos])) pos += 1;
    const rawTag = src.slice(nameStart, pos);
    const tag = rawTag.toLowerCase();
    const isJsxComponent = JSX_COMPONENT_TAGS.has(rawTag);
    const isSupportedTag = isJsxComponent || HTML_ELEMENT_TAGS.has(tag);
    if (!isSupportedTag || (pos < len && !/[\s/>]/.test(src[pos]))) {
      i = lt + 1;
      continue;
    }

    // Scan to closing `>` respecting quotes and balanced JSX `{...}` expressions
    // (bounded & aborts on unquoted/unbraced `<` so malformed `<a <a ...` stays strictly O(N))
    const attrStart = pos;
    const maxPos = Math.min(len, attrStart + MAX_TAG_ATTR_SCAN);
    let quote = null;
    let braceDepth = 0;
    let hitNestedLt = -1;
    while (pos < maxPos) {
      const ch = src[pos];
      if (quote) {
        if (ch === '\\' && braceDepth > 0 && pos + 1 < maxPos) {
          pos += 2;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'" || (braceDepth > 0 && ch === '`')) {
        quote = ch;
      } else if (ch === '{') {
        braceDepth += 1;
        if (braceDepth > MAX_JSX_BRACE_DEPTH || pos > lastCloseBrace) {
          break;
        }
      } else if (ch === '}' && braceDepth > 0) {
        braceDepth -= 1;
      } else if (ch === '<' && braceDepth === 0) {
        hitNestedLt = pos;
        break;
      } else if (ch === '>' && braceDepth === 0) {
        break;
      }
      pos += 1;
    }
    if (hitNestedLt !== -1) {
      i = hitNestedLt;
      continue;
    }
    if (pos >= len || src[pos] !== '>') {
      i = lt + 1;
      continue;
    }

    const selfClosing = src[pos - 1] === '/' || tag === 'input' || tag === 'area';
    const attrText = src.slice(attrStart, selfClosing && src[pos - 1] === '/' ? pos - 1 : pos);
    const attrs = parseHtmlAttributes(attrText);
    const loc = lineAndColAt(src, lt, linesIdx);

    let innerText = '';
    if (!selfClosing && INNER_TEXT_TAGS.has(tag)) {
      const closeRe = new RegExp(`</${rawTag}\\s*>`, 'i');
      const rest = src.slice(pos + 1, Math.min(len, pos + 1 + 4096));
      const cm = closeRe.exec(rest);
      if (cm) {
        innerText = stripInnerHtmlToText(rest.slice(0, cm.index));
      }
    } else if (tag === 'input') {
      innerText = String(attrs.value || attrs['aria-label'] || '').trim();
    } else if (tag === 'area') {
      innerText = String(attrs.alt || attrs['aria-label'] || '').trim();
    }

    elements.push({
      tag,
      rawTag,
      isJsxComponent,
      attrs,
      text: innerText || String(attrs['aria-label'] || attrs.title || '').trim(),
      line: loc.line,
      offset: lt,
    });
    i = pos + 1;
  }

  return elements;
}

const EVENT_HOOK_ATTR_SET = new Set([
  'data-event',
  'data-ph-capture-attribute',
  'data-ph-capture-attribute-event',
  'data-ph-capture-attribute-name',
]);

function extractEventHooksFromAttrs(attrs) {
  if (!attrs || typeof attrs !== 'object') return [];
  const hooks = [];
  for (const [key, value] of Object.entries(attrs)) {
    const lower = key.toLowerCase();
    if (EVENT_HOOK_ATTR_SET.has(lower)) {
      hooks.push({
        attribute: lower,
        value: String(value || '').trim(),
      });
    }
  }
  return hooks;
}

function isLinkMarkedIgnore(attrs) {
  if (!attrs || typeof attrs !== 'object') return false;
  return (
    Object.prototype.hasOwnProperty.call(attrs, 'data-no-utm') ||
    Object.prototype.hasOwnProperty.call(attrs, 'data-attribution-ignore')
  );
}

function classifyHtmlElementCtaTier(el) {
  const attrs = el.attrs || {};
  if (
    Object.prototype.hasOwnProperty.call(attrs, 'data-no-event') ||
    Object.prototype.hasOwnProperty.call(attrs, 'data-attribution-ignore')
  ) {
    return { tier: 'ignore', isPrimaryCta: false, isCtaLink: false };
  }

  const dataCta = Object.prototype.hasOwnProperty.call(attrs, 'data-cta')
    ? String(attrs['data-cta'] || '').trim().toLowerCase()
    : null;
  if (dataCta === 'false' || dataCta === 'none') {
    return { tier: 'ignore', isPrimaryCta: false, isCtaLink: false };
  }
  if (dataCta === 'secondary') {
    return { tier: 'secondary', isPrimaryCta: false, isCtaLink: true };
  }

  const classAttr = String(attrs.class || attrs.classname || '');
  const idAttr = String(attrs.id || '');
  const roleAttr = String(attrs.role || '').trim().toLowerCase();
  const typeAttr = String(attrs.type || '').trim().toLowerCase();
  const text = String(el.text || '');
  const hooks = extractEventHooksFromAttrs(attrs);

  const isSubmitInput = el.tag === 'input' && (typeAttr === 'submit' || typeAttr === 'button');
  if (el.tag === 'input' && !isSubmitInput) {
    return { tier: 'none', isPrimaryCta: false, isCtaLink: false };
  }
  if (el.tag === 'form') {
    const hasExplicitMarker =
      dataCta === 'primary' ||
      dataCta === '' ||
      Object.prototype.hasOwnProperty.call(attrs, 'data-primary-cta') ||
      PRIMARY_CTA_CLASS_RE.test(classAttr) ||
      PRIMARY_CTA_ID_RE.test(idAttr) ||
      hooks.length > 0;
    return {
      tier: hasExplicitMarker ? 'explicit-primary' : 'none',
      isPrimaryCta: hasExplicitMarker,
      isCtaLink: false,
    };
  }

  const explicitPrimary =
    dataCta === 'primary' ||
    dataCta === '' ||
    (dataCta !== null && dataCta !== 'secondary') ||
    Object.prototype.hasOwnProperty.call(attrs, 'data-primary-cta') ||
    PRIMARY_CTA_CLASS_RE.test(classAttr) ||
    PRIMARY_CTA_ID_RE.test(idAttr) ||
    hooks.length > 0;

  if (explicitPrimary) {
    return { tier: 'explicit-primary', isPrimaryCta: true, isCtaLink: true };
  }

  const secondaryOrButton =
    el.tag === 'button' ||
    isSubmitInput ||
    roleAttr === 'button' ||
    SECONDARY_CTA_CLASS_RE.test(classAttr);

  if (secondaryOrButton) {
    return { tier: 'button-candidate', isPrimaryCta: false, isCtaLink: true };
  }

  if (CTA_TEXT_RE.test(text)) {
    return { tier: 'text-candidate', isPrimaryCta: false, isCtaLink: true };
  }

  return { tier: 'none', isPrimaryCta: false, isCtaLink: false };
}

function detectAttributionFormat(filePath, rawContent = '') {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.jsx' || ext === '.tsx') return 'jsx';
  return detectFormat(filePath, rawContent);
}

function maskBlockDelimitedLinear(text, openToken, closeToken) {
  const src = String(text || '');
  let pos = 0;
  let idx = src.indexOf(openToken, pos);
  if (idx === -1) return src;
  const out = [];
  while (idx !== -1) {
    out.push(src.slice(pos, idx));
    const endIdx = src.indexOf(closeToken, idx + openToken.length);
    if (endIdx === -1) {
      out.push(src.slice(idx));
      return out.join('');
    }
    const span = src.slice(idx, endIdx + closeToken.length);
    out.push(span.replace(/[^\n]/g, ' '));
    pos = endIdx + closeToken.length;
    idx = src.indexOf(openToken, pos);
  }
  out.push(src.slice(pos));
  return out.join('');
}

function prepareAttributionScanText(rawText, format = 'markdown') {
  if (format === 'jsx') {
    const noJsxComments = maskBlockDelimitedLinear(rawText, '{/*', '*/}');
    return maskBlockDelimitedLinear(noJsxComments, '/*', '*/');
  }
  const baseMasked = maskNonProseBlocks(rawText, format);
  return format === 'markdown' ? maskMarkdownInlineCode(baseMasked) : baseMasked;
}

function extractElementHref(el) {
  if (!el || !el.attrs) return null;
  if (el.tag === 'form') {
    return typeof el.attrs.action === 'string' && el.attrs.action.trim() ? el.attrs.action.trim() : null;
  }
  if (typeof el.attrs.href === 'string' && el.attrs.href.trim()) {
    return el.attrs.href.trim();
  }
  if (typeof el.attrs.to === 'string' && el.attrs.to.trim()) {
    return el.attrs.to.trim();
  }
  return null;
}

function buildLinksAndHtmlElements(rawText, format = 'markdown') {
  const scanText = prepareAttributionScanText(rawText, format);
  const lineStarts = createLineIndex(scanText);
  const links = [];

  if (format === 'markdown') {
    // 1. Inline Markdown links `[text](href)` and linked badges `[![alt](img)](href)`
    for (const item of scanMarkdownInlineLinks(scanText, lineStarts)) {
      const kind = classifyHref(item.href);
      const parsed = parseQueryParams(item.href);
      const isBadgeOnly = NON_CTA_BADGE_HOST_RE.test(item.href);
      const isCta =
        kind === 'external' &&
        !isBadgeOnly &&
        (parsed.utmParams.length > 0 || CTA_TEXT_RE.test(item.text));
      links.push({
        href: item.href,
        text: item.text,
        line: item.line,
        source: item.source,
        kind,
        isCta,
        ignoreUtm: false,
        query: parsed,
      });
    }

    // 2. Reference-style definitions `[id]: href`
    const refUsageText = new Map();
    const refUsageRe = /\[([^\[\]]+)\]\[([^\[\]]*)\]/g;
    let um;
    while ((um = refUsageRe.exec(scanText)) !== null) {
      const refId = (um[2] || um[1]).trim().toLowerCase();
      if (!refUsageText.has(refId)) {
        refUsageText.set(refId, um[1].trim());
      }
    }
    const refDefRe = /^[ \t]{0,3}\[([^\[\]]+)\]:[ \t]*(\S+)/gm;
    let rm;
    while ((rm = refDefRe.exec(scanText)) !== null) {
      const refId = rm[1].trim().toLowerCase();
      const href = normalizeMarkdownHref(rm[2]);
      if (!href) continue;
      const loc = lineAndColAt(scanText, rm.index, lineStarts);
      const text = refUsageText.get(refId) || rm[1].trim();
      const kind = classifyHref(href);
      const parsed = parseQueryParams(href);
      const isCta =
        kind === 'external' &&
        !NON_CTA_BADGE_HOST_RE.test(href) &&
        (parsed.utmParams.length > 0 || CTA_TEXT_RE.test(text));
      links.push({
        href,
        text,
        line: loc.line,
        source: 'markdown-ref',
        kind,
        isCta,
        ignoreUtm: false,
        query: parsed,
      });
    }

    // 3. Markdown autolinks `<https://...>`
    const autoRe = /<(https?:\/\/[^\s<>]+)>/gi;
    let am;
    while ((am = autoRe.exec(scanText)) !== null) {
      const href = am[1].trim();
      const loc = lineAndColAt(scanText, am.index, lineStarts);
      const parsed = parseQueryParams(href);
      links.push({
        href,
        text: '',
        line: loc.line,
        source: 'markdown-autolink',
        kind: 'external',
        isCta: parsed.utmParams.length > 0,
        ignoreUtm: false,
        query: parsed,
      });
    }
  }

  // 4. HTML & JSX/SPA elements (`<a>`, `<area>`, `<form>`, `<Link>`, `<NavLink>`, `<router-link>`, `<NuxtLink>`)
  const htmlElements = scanHtmlElements(scanText, lineStarts);
  for (const el of htmlElements) {
    const href = extractElementHref(el);
    if (!href) continue;
    const kind = classifyHref(href);
    const parsed = parseQueryParams(href);
    const ctaTier = classifyHtmlElementCtaTier(el);
    const ignoreUtm = isLinkMarkedIgnore(el.attrs);
    const isCta =
      kind === 'external' &&
      !ignoreUtm &&
      !NON_CTA_BADGE_HOST_RE.test(href) &&
      (ctaTier.isCtaLink || parsed.utmParams.length > 0);
    const sourcePrefix = el.isJsxComponent ? 'jsx' : 'html';
    links.push({
      href,
      text: el.text,
      line: el.line,
      source: `${sourcePrefix}-${el.tag}`,
      kind,
      isCta,
      ignoreUtm,
      query: parsed,
    });
  }

  links.sort((a, b) => a.line - b.line);
  return { links, htmlElements };
}

/**
 * Extract all clickable links from Markdown, HTML, or JSX/SPA surfaces with zero network I/O.
 */
function extractLinks(rawText, format = 'markdown') {
  return buildLinksAndHtmlElements(rawText, format).links;
}

function analyzeHtmlCtaElements(htmlElements) {
  const analyzed = htmlElements.map((el) => {
    const ctaTier = classifyHtmlElementCtaTier(el);
    const hooks = extractEventHooksFromAttrs(el.attrs);
    const href = extractElementHref(el);
    const hasUtm = href ? parseQueryParams(href).utmParams.length > 0 : false;
    return {
      tag: el.tag,
      line: el.line,
      text: el.text,
      href,
      tier: ctaTier.tier,
      hooks,
      hasUtm,
    };
  });

  const explicitPrimary = analyzed.filter((el) => el.tier === 'explicit-primary');
  let primaryCtas;
  if (explicitPrimary.length > 0) {
    primaryCtas = explicitPrimary;
  } else {
    const buttonCandidates = analyzed.filter(
      (el) => el.tier === 'button-candidate' || el.hasUtm
    );
    if (buttonCandidates.length > 0) {
      primaryCtas = buttonCandidates;
    } else {
      primaryCtas = analyzed.filter((el) => el.tier === 'text-candidate');
    }
  }

  return {
    allHtmlElementsCount: analyzed.length,
    primaryCtas,
  };
}

/**
 * Extract HTML/JSX CTA elements and resolve which elements constitute primary CTAs
 * for `--check-events` validation.
 */
function extractHtmlCtaElements(rawText, format = 'html') {
  const scanText = prepareAttributionScanText(rawText, format);
  const htmlElements = scanHtmlElements(scanText);
  return analyzeHtmlCtaElements(htmlElements);
}

/**
 * Resolve campaign attribution expectations from `.storyteller.json` and CLI options.
 */
function resolveCampaignContext(ledger, options = {}) {
  const campaigns =
    ledger && Array.isArray(ledger.campaigns)
      ? ledger.campaigns.filter((c) => c && typeof c === 'object')
      : [];

  const knownUtmCampaigns = [];
  const knownPrimaryEvents = [];
  for (const c of campaigns) {
    const attr = c.attribution && typeof c.attribution === 'object' ? c.attribution : {};
    if (typeof attr.utmCampaign === 'string' && attr.utmCampaign.trim()) {
      const val = attr.utmCampaign.trim();
      if (!knownUtmCampaigns.includes(val)) knownUtmCampaigns.push(val);
    }
    if (typeof attr.primaryEvent === 'string' && attr.primaryEvent.trim()) {
      const val = attr.primaryEvent.trim();
      if (!knownPrimaryEvents.includes(val)) knownPrimaryEvents.push(val);
    }
  }

  const requestedId =
    typeof options.campaignId === 'string' && options.campaignId.trim()
      ? options.campaignId.trim()
      : null;

  let matchedCampaign = null;
  if (requestedId) {
    matchedCampaign =
      campaigns.find(
        (c) => typeof c.id === 'string' && c.id.trim().toLowerCase() === requestedId.toLowerCase()
      ) || null;
    if (!matchedCampaign && !options.expectedUtmCampaign && !options.expectedPrimaryEvent) {
      throw createLintError(
        `Campaign "${requestedId}" not found in ${STORYTELLER_FILE}`,
        2,
        'UNKNOWN_CAMPAIGN'
      );
    }
  }

  const matchedAttr =
    matchedCampaign && matchedCampaign.attribution && typeof matchedCampaign.attribution === 'object'
      ? matchedCampaign.attribution
      : {};

  const expectedUtmCampaign =
    typeof options.expectedUtmCampaign === 'string' && options.expectedUtmCampaign.trim()
      ? options.expectedUtmCampaign.trim()
      : typeof matchedAttr.utmCampaign === 'string' && matchedAttr.utmCampaign.trim()
        ? matchedAttr.utmCampaign.trim()
        : null;

  const expectedPrimaryEvent =
    typeof options.expectedPrimaryEvent === 'string' && options.expectedPrimaryEvent.trim()
      ? options.expectedPrimaryEvent.trim()
      : typeof matchedAttr.primaryEvent === 'string' && matchedAttr.primaryEvent.trim()
        ? matchedAttr.primaryEvent.trim()
        : null;

  return {
    ledgerFound: Boolean(ledger),
    ledgerPath: options.ledgerPath || null,
    id: matchedCampaign ? matchedCampaign.id : requestedId,
    expectedUtmCampaign,
    knownUtmCampaigns: expectedUtmCampaign
      ? [expectedUtmCampaign]
      : knownUtmCampaigns,
    expectedPrimaryEvent,
    knownPrimaryEvents: expectedPrimaryEvent
      ? [expectedPrimaryEvent]
      : knownPrimaryEvents,
    wired: typeof matchedAttr.wired === 'boolean' ? matchedAttr.wired : null,
  };
}

/**
 * Core deterministic in-memory attribution & UTM hygiene audit (zero network calls).
 */
function auditAttribution(input = {}) {
  const rawContent = String(input.content || '');
  const cwd = path.resolve(input.cwd || process.cwd());
  const filePath = input.filePath || input.target || 'inline.md';
  const format = input.format || detectAttributionFormat(filePath, rawContent);
  const requireUtm = Boolean(input.requireUtm);
  const checkEvents = Boolean(input.checkEvents);
  const campaignId =
    typeof input.campaignId === 'string' && input.campaignId.trim()
      ? input.campaignId.trim()
      : typeof input.campaign === 'string' && input.campaign.trim()
        ? input.campaign.trim()
        : null;

  let ledgerInfo;
  if (input.ledger !== undefined) {
    ledgerInfo = {
      found: Boolean(input.ledger),
      ledgerPath: input.ledgerPath || (input.ledger ? STORYTELLER_FILE : null),
      ledger: input.ledger,
    };
  } else {
    ledgerInfo = readLedgerSafely(cwd, input.ledgerPath || null, input.env || process.env);
  }

  const campaign = resolveCampaignContext(ledgerInfo.ledger, {
    campaignId,
    ledgerPath: ledgerInfo.ledgerPath,
    expectedUtmCampaign: input.expectedUtmCampaign,
    expectedPrimaryEvent: input.expectedPrimaryEvent,
  });

  const { links, htmlElements } = buildLinksAndHtmlElements(rawContent, format);
  const internalLinks = links.filter((l) => l.kind === 'internal');
  const externalLinks = links.filter((l) => l.kind === 'external');

  // 1. Flag internal relative links, SPA hash routes, and same-page anchors polluted with utm_* parameters
  const internalUtmFindings = [];
  for (const link of links) {
    if (link.kind !== 'internal' && link.kind !== 'anchor') continue;
    if (link.query.utmParams.length > 0) {
      const utmKeys = link.query.utmParams.map((p) => p.rawKey);
      internalUtmFindings.push({
        kind: 'internal-link-utm-pollution',
        severity: 'error',
        line: link.line,
        source: link.source,
        href: scrubUrlSensitiveParams(link.href),
        utmKeys,
        message: `Internal relative link polluted with UTM parameter(s) (${utmKeys.join(', ')}); strip utm_* from internal navigation to prevent session splits`,
      });
    }
  }

  // 2. Validate UTM hygiene & .storyteller.json utmCampaign parity on external/campaign CTA URLs
  const utmFindings = [];
  const requireOnCampaignSurface = Boolean(requireUtm || campaignId);
  const explicitCtaExternalLinks = externalLinks.filter((l) => l.isCta && !l.ignoreUtm);
  const campaignTargets = requireUtm
    ? externalLinks.filter((l) => !l.ignoreUtm && !NON_CTA_BADGE_HOST_RE.test(l.href))
    : campaignId
      ? explicitCtaExternalLinks.length > 0
        ? explicitCtaExternalLinks
        : externalLinks.filter((l) => !l.ignoreUtm && !NON_CTA_BADGE_HOST_RE.test(l.href))
      : explicitCtaExternalLinks;
  const campaignTargetSet = new Set(campaignTargets);

  let linksWithUtmCount = 0;
  for (const link of externalLinks) {
    const utmParams = link.query.utmParams;
    const hasAnyUtm = utmParams.length > 0;
    if (hasAnyUtm) linksWithUtmCount += 1;
    const mustHaveRequiredUtm =
      hasAnyUtm || (requireOnCampaignSurface && campaignTargetSet.has(link));

    if (!hasAnyUtm && !mustHaveRequiredUtm) {
      continue;
    }

    const safeHref = scrubUrlSensitiveParams(link.href);
    const keyCounts = new Map();
    const presentRequired = new Set();
    const mixedCaseKeys = [];
    const whitespaceKeys = [];
    const whitespaceValues = [];
    const emptyValueKeys = [];
    const mixedCaseValueKeys = [];
    const utmCampaignValues = [];

    for (const p of utmParams) {
      const normKey = p.normalizedKey;
      keyCounts.set(normKey, (keyCounts.get(normKey) || 0) + 1);

      if (p.rawKey !== p.rawKey.toLowerCase()) {
        mixedCaseKeys.push(p.rawKey);
      }
      if (/\s/.test(p.rawKey) || /(?:%20|\+)/i.test(p.rawKeyEncoded)) {
        whitespaceKeys.push(p.rawKey);
      }
      if (/\s/.test(p.rawValue) || /(?:%20|\+)/i.test(p.rawValueEncoded)) {
        whitespaceValues.push(p.rawKey);
      }
      if (!p.rawValue.trim()) {
        emptyValueKeys.push(p.rawKey);
      } else {
        if (REQUIRED_UTM_KEYS.includes(normKey)) {
          presentRequired.add(normKey);
        }
        if (normKey === 'utm_campaign') {
          utmCampaignValues.push(p.rawValue.trim());
        } else if (p.rawValue !== p.rawValue.toLowerCase()) {
          mixedCaseValueKeys.push(`${normKey}=${p.rawValue}`);
        }
      }
    }

    const duplicateKeys = [...keyCounts.entries()]
      .filter(([, count]) => count > 1)
      .map(([k]) => k);

    if (link.query.fragmentUtmParams && link.query.fragmentUtmParams.length > 0) {
      const fragKeys = link.query.fragmentUtmParams.map((p) => p.rawKey);
      utmFindings.push({
        kind: 'utm-after-fragment',
        severity: 'error',
        line: link.line,
        source: link.source,
        href: safeHref,
        keys: fragKeys,
        message: `UTM parameter(s) (${fragKeys.join(', ')}) appear after URL fragment "#"; move "?utm_*" before "#" so browsers and analytics capture attribution`,
      });
    }

    if (mixedCaseKeys.length > 0) {
      utmFindings.push({
        kind: 'utm-mixed-case-key',
        severity: 'error',
        line: link.line,
        source: link.source,
        href: safeHref,
        keys: mixedCaseKeys,
        message: `Mixed-case UTM key(s) (${mixedCaseKeys.join(', ')}) fragment MeasureUp funnels; use lowercase utm_* keys`,
      });
    }

    if (whitespaceKeys.length > 0) {
      utmFindings.push({
        kind: 'utm-whitespace-key',
        severity: 'error',
        line: link.line,
        source: link.source,
        href: safeHref,
        keys: whitespaceKeys,
        message: `Whitespace in UTM key(s) (${whitespaceKeys.map((k) => JSON.stringify(k)).join(', ')}) corrupts attribution parsing`,
      });
    }

    if (whitespaceValues.length > 0) {
      utmFindings.push({
        kind: 'utm-whitespace-value',
        severity: 'error',
        line: link.line,
        source: link.source,
        href: safeHref,
        keys: whitespaceValues,
        message: `Whitespace in UTM value for ${whitespaceValues.join(', ')}; use lowercase snake_case or kebab-case tokens`,
      });
    }

    if (duplicateKeys.length > 0) {
      utmFindings.push({
        kind: 'utm-duplicate-key',
        severity: 'error',
        line: link.line,
        source: link.source,
        href: safeHref,
        keys: duplicateKeys,
        message: `Duplicate UTM key(s) (${duplicateKeys.join(', ')}) cause inconsistent funnel attribution across analytics tools`,
      });
    }

    if (emptyValueKeys.length > 0) {
      utmFindings.push({
        kind: 'utm-empty-value',
        severity: 'error',
        line: link.line,
        source: link.source,
        href: safeHref,
        keys: emptyValueKeys,
        message: `Empty UTM parameter value(s) for ${emptyValueKeys.join(', ')}`,
      });
    }

    if (mustHaveRequiredUtm) {
      const missing = REQUIRED_UTM_KEYS.filter((k) => !presentRequired.has(k));
      if (missing.length > 0) {
        utmFindings.push({
          kind: 'utm-missing-required',
          severity: 'error',
          line: link.line,
          source: link.source,
          href: safeHref,
          missing,
          message: `Campaign CTA URL missing required UTM parameter(s): ${missing.join(', ')}`,
        });
      }
    }

    // Verify utm_campaign matches .storyteller.json campaigns[].attribution.utmCampaign
    if (utmCampaignValues.length > 0 && campaign.knownUtmCampaigns.length > 0) {
      for (const actualCampaign of utmCampaignValues) {
        if (!campaign.knownUtmCampaigns.includes(actualCampaign)) {
          utmFindings.push({
            kind: 'utm-campaign-mismatch',
            severity: 'error',
            line: link.line,
            source: link.source,
            href: safeHref,
            actual: actualCampaign,
            expected: campaign.expectedUtmCampaign || campaign.knownUtmCampaigns,
            message: `utm_campaign "${actualCampaign}" does not match .storyteller.json campaigns[].attribution.utmCampaign (${campaign.knownUtmCampaigns.join(' | ')})`,
          });
        }
      }
    } else if (
      utmCampaignValues.length > 0 &&
      utmCampaignValues.some((v) => v !== v.toLowerCase())
    ) {
      for (const val of utmCampaignValues) {
        if (val !== val.toLowerCase()) {
          mixedCaseValueKeys.push(`utm_campaign=${val}`);
        }
      }
    }

    if (mixedCaseValueKeys.length > 0) {
      utmFindings.push({
        kind: 'utm-mixed-case-value',
        severity: 'warning',
        line: link.line,
        source: link.source,
        href: safeHref,
        keys: mixedCaseValueKeys,
        message: `Mixed-case UTM value(s) (${mixedCaseValueKeys.join(', ')}) may split attribution buckets; prefer lowercase`,
      });
    }
  }

  // 3. HTML/JSX primary CTA analytics event hook verification (`--check-events`)
  const htmlCtaAnalysis = analyzeHtmlCtaElements(htmlElements);
  const ctaEventFindings = [];
  const eventsApplicable =
    checkEvents && (format === 'html' || format === 'jsx' || htmlCtaAnalysis.primaryCtas.length > 0);
  let instrumentedCount = 0;
  let matchedEventCount = 0;

  if (eventsApplicable) {
    const expectedEvents = campaign.knownPrimaryEvents;
    if (htmlCtaAnalysis.primaryCtas.length === 0) {
      if (expectedEvents.length > 0) {
        ctaEventFindings.push({
          kind: 'cta-no-primary-cta',
          severity: 'error',
          line: 1,
          tag: null,
          text: '',
          href: null,
          hooks: [],
          expected: expectedEvents,
          message: `No primary CTA element with analytics event hook (${expectedEvents.join(' | ')}) found on HTML surface`,
        });
      }
    } else {
      for (const cta of htmlCtaAnalysis.primaryCtas) {
        const nonEmptyHooks = cta.hooks.filter((h) => h.value.length > 0);
        const safeHref = cta.href ? scrubUrlSensitiveParams(cta.href) : null;
        if (nonEmptyHooks.length === 0) {
          ctaEventFindings.push({
            kind: 'cta-missing-event-hook',
            severity: 'error',
            line: cta.line,
            tag: cta.tag,
            text: truncateUtf8String(cta.text, 80),
            href: safeHref,
            hooks: [],
            expected: expectedEvents,
            message: `Primary CTA <${cta.tag}> ("${truncateUtf8String(cta.text || safeHref || 'cta', 40)}") missing data-event or data-ph-capture-attribute hook`,
          });
          continue;
        }

        instrumentedCount += 1;
        if (expectedEvents.length > 0) {
          const hookValues = nonEmptyHooks.map((h) => h.value);
          const mismatched = nonEmptyHooks.filter((h) => !expectedEvents.includes(h.value));
          const hasMatch = nonEmptyHooks.some((h) => expectedEvents.includes(h.value));
          if (!hasMatch || mismatched.length > 0) {
            ctaEventFindings.push({
              kind: 'cta-event-mismatch',
              severity: 'error',
              line: cta.line,
              tag: cta.tag,
              text: truncateUtf8String(cta.text, 80),
              href: safeHref,
              hooks: nonEmptyHooks,
              actual: hookValues,
              expected: expectedEvents,
              message: `Primary CTA <${cta.tag}> event hook (${hookValues.join(', ')}) does not match .storyteller.json campaigns[].attribution.primaryEvent (${expectedEvents.join(' | ')})`,
            });
          } else {
            matchedEventCount += 1;
          }
        } else {
          matchedEventCount += 1;
        }
      }
    }
  }

  const utmErrorCount = utmFindings.filter((f) => f.severity === 'error').length;
  const utmWarningCount = utmFindings.filter((f) => f.severity === 'warning').length;
  const ctaEventErrorCount = ctaEventFindings.filter((f) => f.severity === 'error').length;
  const totalErrors = internalUtmFindings.length + utmErrorCount + ctaEventErrorCount;
  const totalWarnings = utmWarningCount;

  let secretHit = findSecret(rawContent, 'full');
  if (!secretHit) {
    for (const re of EXTRA_SECRET_PATTERNS) {
      re.lastIndex = 0;
      if (re.test(rawContent)) {
        secretHit = { kind: 'bearer-or-analytics-token' };
        break;
      }
    }
  }
  const displayTarget = input.targetResolved
    ? displayRelativePath(input.targetResolved, cwd)
    : String(filePath).replace(/\\/g, '/');

  const fullLinksInventory = links.map((l) => ({
    line: l.line,
    source: l.source,
    kind: l.kind,
    isCta: l.isCta,
    href: scrubUrlSensitiveParams(l.href),
    text: truncateUtf8String(l.text || '', 120),
    utmKeys: l.query.utmParams.map((p) => p.rawKey),
  }));

  const fullCtaInventory = htmlCtaAnalysis.primaryCtas.map((c) => ({
    line: c.line,
    tag: c.tag,
    tier: c.tier,
    text: truncateUtf8String(c.text || '', 120),
    href: c.href ? scrubUrlSensitiveParams(c.href) : null,
    hooks: c.hooks,
  }));

  const rawReport = {
    ok: true,
    engine: 'storyteller-attribution-lint',
    target: displayTarget.startsWith('..') ? path.basename(displayTarget) : displayTarget,
    format,
    truncated: false,
    fullReportPath: null,
    options: {
      campaignId: campaign.id,
      requireUtm,
      checkEvents,
    },
    campaign,
    internalUtmPollution: {
      count: internalUtmFindings.length,
      passed: internalUtmFindings.length === 0,
      findings: internalUtmFindings,
    },
    utmHygiene: {
      checkedExternalLinks: externalLinks.length,
      checkedCtaLinks: campaignTargets.length,
      linksWithUtm: linksWithUtmCount,
      errorCount: utmErrorCount,
      warningCount: utmWarningCount,
      passed: utmErrorCount === 0,
      findings: utmFindings,
    },
    ctaEvents: {
      enabled: checkEvents,
      applicable: eventsApplicable,
      primaryCtaCount: htmlCtaAnalysis.primaryCtas.length,
      instrumentedCount,
      matchedCount: matchedEventCount,
      errorCount: ctaEventErrorCount,
      passed: ctaEventErrorCount === 0,
      findings: ctaEventFindings,
    },
    inventory: {
      totalLinks: links.length,
      internalLinks: internalLinks.length,
      externalLinks: externalLinks.length,
      ctaLinks: explicitCtaExternalLinks.length,
      htmlCtaElements: htmlCtaAnalysis.primaryCtas.length,
      writtenToFullReport: false,
      links: fullLinksInventory,
      htmlCtaElementsList: fullCtaInventory,
    },
    security: {
      secretDetectedInInput: Boolean(secretHit),
      secretKind: secretHit ? secretHit.kind : null,
      redactedSecrets: 0,
    },
    summary: {
      passed: totalErrors === 0,
      totalLinks: links.length,
      internalLinks: internalLinks.length,
      externalLinks: externalLinks.length,
      internalUtmPollutionCount: internalUtmFindings.length,
      utmErrorCount,
      utmWarningCount,
      ctaEventErrorCount,
      totalErrors,
      totalWarnings,
    },
  };

  const scrubbed = scrubValueDeep(rawReport);
  scrubbed.value.security.redactedSecrets = scrubbed.redactedCount;
  return scrubbed.value;
}

/**
 * Produce compact JSON output strictly `<= maxBytes` (`8192` default), ALWAYS omitting the
 * full link inventory (`inventory.links` / `inventory.htmlCtaElementsList`) so full link
 * inventories write ONLY to `--out <path>` or `.local/`.
 */
function compactAttributionReport(fullReport, maxBytes = MAX_OUTPUT_BYTES) {
  const cap = Math.min(Math.max(512, Number(maxBytes) || MAX_OUTPUT_BYTES), MAX_OUTPUT_BYTES);
  const out = JSON.parse(JSON.stringify(fullReport));

  // Full link inventory is NEVER emitted on default compact stdout
  if (out.inventory && typeof out.inventory === 'object') {
    delete out.inventory.links;
    delete out.inventory.htmlCtaElementsList;
  }

  if (byteLengthJson(out) <= cap) {
    return out;
  }

  out.truncated = true;

  // Step 1: Trim verbose finding strings & href fields inside findings
  const findingBuckets = [
    () => (out.internalUtmPollution && Array.isArray(out.internalUtmPollution.findings)
      ? { holder: out.internalUtmPollution, key: 'findings' }
      : null),
    () => (out.utmHygiene && Array.isArray(out.utmHygiene.findings)
      ? { holder: out.utmHygiene, key: 'findings' }
      : null),
    () => (out.ctaEvents && Array.isArray(out.ctaEvents.findings)
      ? { holder: out.ctaEvents, key: 'findings' }
      : null),
  ];

  for (const getBucket of findingBuckets) {
    const bucket = getBucket();
    if (!bucket) continue;
    bucket.holder[bucket.key] = bucket.holder[bucket.key].map((item) => {
      if (!item || typeof item !== 'object') return item;
      const copy = { ...item };
      if (typeof copy.href === 'string' && Buffer.byteLength(copy.href, 'utf8') > 160) {
        copy.href = truncateUtf8String(copy.href, 160);
      }
      if (typeof copy.message === 'string' && Buffer.byteLength(copy.message, 'utf8') > 180) {
        copy.message = truncateUtf8String(copy.message, 180);
      }
      if (typeof copy.text === 'string' && Buffer.byteLength(copy.text, 'utf8') > 80) {
        copy.text = truncateUtf8String(copy.text, 80);
      }
      return copy;
    });
  }

  if (byteLengthJson(out) <= cap) {
    return out;
  }

  // Step 2: Progressively cap finding arrays to top-K until <= cap
  for (const limit of [15, 10, 5, 3, 2, 1, 0]) {
    if (byteLengthJson(out) <= cap) break;
    for (const getBucket of findingBuckets) {
      const bucket = getBucket();
      if (!bucket) continue;
      if (bucket.holder[bucket.key].length > limit) {
        bucket.holder[bucket.key] = bucket.holder[bucket.key].slice(0, limit);
      }
      if (byteLengthJson(out) <= cap) break;
    }
  }

  // Step 3: Trim oversized campaign metadata or paths
  if (byteLengthJson(out) > cap) {
    if (typeof out.target === 'string') out.target = truncateUtf8String(out.target, 120);
    if (typeof out.fullReportPath === 'string') {
      out.fullReportPath = truncateUtf8String(out.fullReportPath, 120);
    }
    if (out.campaign && typeof out.campaign === 'object') {
      if (Array.isArray(out.campaign.knownUtmCampaigns)) {
        out.campaign.knownUtmCampaigns = out.campaign.knownUtmCampaigns
          .slice(0, 5)
          .map((s) => truncateUtf8String(s, 64));
      }
      if (Array.isArray(out.campaign.knownPrimaryEvents)) {
        out.campaign.knownPrimaryEvents = out.campaign.knownPrimaryEvents
          .slice(0, 5)
          .map((s) => truncateUtf8String(s, 64));
      }
      if (typeof out.campaign.expectedUtmCampaign === 'string') {
        out.campaign.expectedUtmCampaign = truncateUtf8String(out.campaign.expectedUtmCampaign, 64);
      }
      if (typeof out.campaign.expectedPrimaryEvent === 'string') {
        out.campaign.expectedPrimaryEvent = truncateUtf8String(out.campaign.expectedPrimaryEvent, 64);
      }
    }
  }

  // Step 4: Ultimate guaranteed-bound skeleton (strictly <= cap for all adversarial inputs)
  if (byteLengthJson(out) > cap) {
    const skeleton = {
      ok: true,
      engine: 'storyteller-attribution-lint',
      target: truncateUtf8String(out.target || '', 80),
      format: truncateUtf8String(out.format || 'markdown', 24),
      truncated: true,
      ...(out.fullReportPath
        ? { fullReportPath: truncateUtf8String(out.fullReportPath, 80) }
        : {}),
      summary: out.summary,
      security: out.security,
    };
    if (byteLengthJson(skeleton) <= cap) {
      return skeleton;
    }
    return {
      ok: true,
      engine: 'storyteller-attribution-lint',
      truncated: true,
      summary: out.summary,
    };
  }

  return out;
}

/**
 * File-based attribution audit entry point enforcing `lib/fs-safe.js` containment & symlink
 * checks, secret scrubbing, optional atomic full-inventory write (`--out` or `.local/`), and
 * `<= 8192`-byte compact JSON output.
 */
function auditAttributionFile(targetPath, options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const env = options.env || process.env;
  const targetResolved = resolveLocalTarget(targetPath, cwd, { allowDir: false, env });
  const rawContent = readRegularFileBounded(
    targetResolved,
    MAX_TARGET_BYTES,
    'attribution lint target'
  );

  const fullReport = auditAttribution({
    ...options,
    cwd,
    env,
    filePath: targetPath,
    targetResolved,
    content: rawContent,
  });

  let fullReportPath = null;
  if (options.out || options.writeFull) {
    let destResolved;
    if (options.out) {
      destResolved = resolveOutputFile(options.out, cwd, env);
      const relOut = path.relative(cwd, destResolved);
      if (!relOut || relOut.startsWith('..') || path.isAbsolute(relOut)) {
        throw createLintError(
          `Invalid --out path: resolved destination escapes working directory (${options.out})`,
          2,
          'PATH_TRAVERSAL'
        );
      }
    } else {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      const suffix = crypto.randomBytes(3).toString('hex');
      destResolved = resolveOutputFile(
        path.join('.local', `attribution-lint-${ts}-${suffix}.json`),
        cwd,
        env
      );
    }
    fullReport.inventory.writtenToFullReport = true;
    fullReportPath = displayRelativePath(destResolved, cwd);
    fullReport.fullReportPath = fullReportPath;

    writeAtomicNoFollow(
      destResolved,
      `${JSON.stringify(fullReport, null, 2)}\n`,
      'attribution-lint full report',
      0o600
    );
  }

  const compact = compactAttributionReport(fullReport, options.maxBytes || MAX_OUTPUT_BYTES);
  return { compact, full: fullReport, fullReportPath };
}

function parseCliArgs(argv = []) {
  const opts = {
    target: null,
    campaignId: null,
    ledger: null,
    requireUtm: false,
    checkEvents: false,
    out: null,
    writeFull: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--target') {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith('-')) {
        throw createLintError('Flag --target requires a file <path>', 2, 'INVALID_ARG');
      }
      opts.target = argv[++i];
    } else if (arg.startsWith('--target=')) {
      const val = arg.slice('--target='.length);
      if (!val.trim()) {
        throw createLintError('Flag --target= requires a non-empty file <path>', 2, 'INVALID_ARG');
      }
      opts.target = val;
    } else if (arg === '--campaign') {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith('-')) {
        throw createLintError('Flag --campaign requires a campaign <id>', 2, 'INVALID_ARG');
      }
      const val = argv[++i].trim();
      if (!val || CONTROL_CHAR_RE.test(val)) {
        throw createLintError('Flag --campaign requires a valid campaign <id>', 2, 'INVALID_ARG');
      }
      opts.campaignId = val;
    } else if (arg.startsWith('--campaign=')) {
      const val = arg.slice('--campaign='.length).trim();
      if (!val || CONTROL_CHAR_RE.test(val)) {
        throw createLintError('Flag --campaign= requires a valid campaign <id>', 2, 'INVALID_ARG');
      }
      opts.campaignId = val;
    } else if (arg === '--ledger') {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith('-')) {
        throw createLintError('Flag --ledger requires a <path>', 2, 'INVALID_ARG');
      }
      opts.ledger = argv[++i];
    } else if (arg.startsWith('--ledger=')) {
      const val = arg.slice('--ledger='.length);
      if (!val.trim()) {
        throw createLintError('Flag --ledger= requires a non-empty <path>', 2, 'INVALID_ARG');
      }
      opts.ledger = val;
    } else if (arg === '--require-utm') {
      opts.requireUtm = true;
    } else if (arg === '--check-events') {
      opts.checkEvents = true;
    } else if (arg === '--out') {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith('-')) {
        throw createLintError('Flag --out requires a destination <path>', 2, 'INVALID_ARG');
      }
      opts.out = argv[++i];
    } else if (arg.startsWith('--out=')) {
      const val = arg.slice('--out='.length);
      if (!val.trim()) {
        throw createLintError('Flag --out= requires a non-empty destination <path>', 2, 'INVALID_ARG');
      }
      opts.out = val;
    } else if (arg === '--write-full') {
      opts.writeFull = true;
    } else if (arg === '--json') {
      opts.json = true;
    } else {
      throw createLintError(`Unknown argument: ${arg}`, 2, 'UNKNOWN_ARG');
    }
  }

  return opts;
}

function usageText() {
  return [
    'StoryTeller Attribution & UTM Link Hygiene Scanner (`engine/attribution-lint.js`)',
    '',
    'Usage: node engine/attribution-lint.js --target <path> [options]',
    '',
    'Options:',
    '  --target <path>      Markdown or HTML launch surface to audit (required; symlink/traversal rejected)',
    '  --campaign <id>      Campaign ID in .storyteller.json (activates CTA UTM & utmCampaign parity)',
    '  --ledger <path>      Optional path to .storyteller.json (defaults to <cwd>/.storyteller.json)',
    '  --require-utm        Require utm_source, utm_medium, and utm_campaign on campaign CTA URLs',
    '  --check-events       On HTML surfaces, verify primary CTAs declare data-event or',
    '                       data-ph-capture-attribute matching campaigns[].attribution.primaryEvent',
    '  --out <path>         Write full link inventory JSON to <path> atomically (protected paths rejected)',
    '  --write-full         Write full link inventory JSON to .local/attribution-lint-<ts>.json',
    '  --json               Emit compact JSON output strictly <= 8192 bytes',
    '  -h, --help           Show this help text',
    '',
    'Invariants: zero network calls, lib/fs-safe.js containment/symlink safety, <= 8 KiB JSON stdout.',
  ].join('\n');
}

function formatHumanSummary(report) {
  const lines = [
    `StoryTeller Attribution Lint — ${report.target} (${report.format})`,
    `Links: total=${report.summary.totalLinks} (internal=${report.summary.internalLinks}, external=${report.summary.externalLinks}) | Gate 3 passed=${report.summary.passed}`,
    `Internal UTM pollution: ${report.summary.internalUtmPollutionCount} | UTM errors: ${report.summary.utmErrorCount} (warnings: ${report.summary.utmWarningCount}) | HTML CTA event errors: ${report.summary.ctaEventErrorCount}`,
  ];
  if (report.campaign && report.campaign.id) {
    lines.push(
      `Campaign: ${report.campaign.id} (utmCampaign=${report.campaign.expectedUtmCampaign || 'n/a'}, primaryEvent=${report.campaign.expectedPrimaryEvent || 'n/a'})`
    );
  }
  if (report.fullReportPath) {
    lines.push(`Full inventory written to: ${report.fullReportPath}`);
  }
  return truncateUtf8String(scrubExtraSecrets(lines.join('\n')).text, MAX_OUTPUT_BYTES - 1);
}

function main(argv = process.argv.slice(2), options = {}) {
  try {
    const opts = parseCliArgs(argv);
    if (opts.help || !opts.target) {
      process.stdout.write(`${usageText()}\n`);
      return opts.help ? 0 : 2;
    }

    const { compact } = auditAttributionFile(opts.target, {
      cwd: options.cwd || process.cwd(),
      env: options.env || process.env,
      campaignId: opts.campaignId,
      ledgerPath: opts.ledger,
      requireUtm: opts.requireUtm,
      checkEvents: opts.checkEvents,
      out: opts.out,
      writeFull: opts.writeFull,
      maxBytes: MAX_OUTPUT_BYTES - 1,
    });

    if (opts.json) {
      let serialized = JSON.stringify(compact);
      if (Buffer.byteLength(serialized, 'utf8') >= MAX_OUTPUT_BYTES) {
        const ultra = compactAttributionReport(compact, MAX_OUTPUT_BYTES - 1);
        serialized = JSON.stringify(ultra);
      }
      process.stdout.write(`${serialized}\n`);
    } else {
      process.stdout.write(`${formatHumanSummary(compact)}\n`);
    }
    return 0;
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 2;
    const rawMsg = scrubExtraSecrets(err && err.message ? err.message : String(err)).text;
    const msg = truncateUtf8String(rawMsg, MAX_STDERR_BYTES);
    process.stderr.write(`[storyteller-attribution-lint] ${msg}\n`);
    return code;
  }
}

module.exports = {
  MAX_OUTPUT_BYTES,
  MAX_TARGET_BYTES,
  MAX_LEDGER_BYTES,
  REQUIRED_UTM_KEYS,
  EVENT_HOOK_ATTRS,
  classifyHref,
  parseQueryParams,
  parseHtmlAttributes,
  extractLinks,
  extractHtmlCtaElements,
  resolveCampaignContext,
  auditAttribution,
  compactAttributionReport,
  auditAttributionFile,
  parseCliArgs,
  usageText,
  formatHumanSummary,
  main,
};

if (require.main === module) {
  process.exit(main());
}
