#!/usr/bin/env node
'use strict';
/**
 * Deterministic Claim-to-Shipped-Code Parity & Vaporware Verifier (`engine/claim-parity.js`).
 *
 * Enforces StoryTeller Gate 2 (Proof-Backed) deterministically at $0 local cost without
 * mutating any Crew store (`.storyteller.json`, `.rainmaker-inbox.jsonl`, `.crew.json`,
 * `.ai-audit/`, or sibling stores):
 *
 *  1. Parses repo-relative file/directory citations in every `.storyteller.json`
 *     `claimsRegistry[].shippedEvidence` entry and confirms each cited artifact exists inside
 *     the repository via `lib/fs-safe.js` (flagging broken/stale/symlinked/escaping paths
 *     and `verified !== true` or missing claims referenced by active/launched campaigns).
 *  2. Scans target copy surfaces (`README.md`, landing HTML/Markdown, release drafts) for
 *     unbacked quantitative/benchmark/superlative/regulated-certification assertions
 *     (multipliers like `10x`, percentages like `99.9%`, `#1`, `guaranteed`, `zero-latency`,
 *     or regulated certification phrases) that lack a matching verified `CLM-XX` citation.
 *  3. Emits compact structured JSON (`<= 8192` bytes default; full detail only via `--out`
 *     or `--write-full` to `.local/`) including `claimParityRatio`, `staleEvidence[]`,
 *     `unbackedAssertions[]`, and read-only censored `< 4096`-byte LF-only
 *     `rainmakerInboxProposals[]` payloads ready for StoryTeller to append when copy
 *     outruns shipped code.
 *
 * Hard invariants:
 *  - Reuses `lib/fs-safe.js`, `hooks/guard.js`, `hooks/ledger.js`, `hooks/memory.js`,
 *    `engine/datasets.js`, and `engine/copy-seo-lint.js`.
 *  - Zero network calls, zero child processes, zero store mutations, zero hardcoded host paths.
 *  - Fail-closed symlink and `..` path traversal rejection (`O_NOFOLLOW` containment).
 *  - Strict `<= 8192`-byte default stdout JSON cap; secrets scrubbed everywhere.
 */

const path = require('path');
const {
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  readRegularFileBounded,
  parseJsonPlainObject,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');
const {
  MAX_DATASET_OUTPUT_BYTES,
  truncateUtf8String,
  scrubSecretsInString,
  scrubSecretsInValue,
} = require('./datasets');
const {
  APPROVED_REGULATED_PHRASE,
  assertNotProtectedOutputPath,
  collectAnchors,
  detectFormat,
  maskNonProseBlocks,
} = require('./copy-seo-lint');
const { findSecret } = require('../hooks/guard');
const {
  STORYTELLER_FILE,
  RAINMAKER_INBOX_FILE,
  REGULATED_COPY_LOCK_RE,
  sanitizeText,
  normalizeUnicode,
  decodeJsonEscapes,
  findSensitiveMatch,
  checkCrewStoreJson,
} = require('../hooks/ledger');
const {
  MAX_JSONL_BYTES,
  REGULATED_ENCLAVES,
  assertCompartmentSafe,
} = require('../hooks/memory');
const { normalizePersona, personaLabel } = require('../hooks/lib');

const MAX_OUTPUT_BYTES = MAX_DATASET_OUTPUT_BYTES; // 8192
const MAX_TARGET_BYTES = 2 * 1024 * 1024;
const MAX_LEDGER_BYTES = 1024 * 1024;
const MAX_EVIDENCE_FILES = 256;
const MAX_TOTAL_EVIDENCE_BYTES = 16 * 1024 * 1024;
const MAX_PROPOSALS_FULL = 24;

const CONTROL_CHAR_RE = /[\r\n\0]/;
const CLAIM_ID_RE = /\bCLM-\d{1,6}\b/gi;
const WINDOWS_ABS_RE = /^[A-Za-z]:[\\/]/;

const KNOWN_EXTENSIONLESS_FILES = new Set([
  'LICENSE',
  'Makefile',
  'Dockerfile',
  'Procfile',
  'Justfile',
  'Rakefile',
  'Gemfile',
  'CODEOWNERS',
  'CHANGELOG',
  'README',
  'NOTICE',
  'AUTHORS',
]);

const KNOWN_REPO_DIR_PREFIXES = new Set([
  'src',
  'lib',
  'engine',
  'hooks',
  'scripts',
  'test',
  'tests',
  'docs',
  'skills',
  'agents',
  'rules',
  'assets',
  'crates',
  'packages',
  'apps',
  'bin',
  'cmd',
  'pkg',
  'internal',
  'web',
  'api',
  'pi-extension',
  '.github',
  '.crew',
  '.maestro',
  '.claude',
  '.claude-plugin',
  '.codex-plugin',
  '.cursor-plugin',
  '.grok-plugin',
  '.opencode',
  '.agents',
  '.grok',
]);

const KNOWN_FILE_EXT_RE =
  /\.(?:md|markdown|mdx|txt|html|htm|xhtml|css|scss|js|mjs|cjs|ts|tsx|jsx|json|jsonl|yaml|yml|toml|xml|svg|png|jpg|jpeg|webp|ico|py|rs|go|rb|sh|bash|zsh|ps1|sql|mdc|wasm|env|example|lock|cfg|ini|conf|csv|tsv|gitignore)$/i;

const REGULATED_MARKER_SCRUB_RE = /\b(?:CUI|ITAR|HIPAA[-_ ]?PHI|PCI[-_ ]?PAN|FOUO)\b|SECRET\/\//gi;

const NON_RANK_HASH1_PREFIX_RE =
  /\b(?:issue|pr|pull\s+request|bug|ticket|task|step|rule|gate|rung|phase|item|stage|part|section|chapter|line|commit|case|test|example|option|slice|wave|sprint|week|day|month|tier|level|priority|p|no\.?|number|fig\.?|figure|table|row|col|column|entry|claim|check)\s*$/i;

const ASSERTION_RULES = Object.freeze([
  {
    category: 'regulated-certification',
    severity: 'high',
    re: new RegExp(REGULATED_COPY_LOCK_RE.source, 'gi'),
    recommendation: `Replace certification claim with "${APPROVED_REGULATED_PHRASE}" (INV-DC-10) or cite verified CLM-XX in commercial scope.`,
  },
  {
    category: 'multiplier',
    severity: 'high',
    re: /(?<![A-Za-z0-9._@])(?:[2-9]\d*(?:\.\d+)?|1\d+(?:\.\d+)?|1\.\d+)[x×](?![A-Za-z0-9])/gi,
    recommendation: 'Cite a verified CLM-XX benchmark in .storyteller.json or replace the multiplier with shipped proof.',
  },
  {
    category: 'percentage',
    severity: 'medium',
    re: /(?<![A-Za-z0-9.])\d{1,3}(?:\.\d+)?%/g,
    recommendation: 'Cite a verified CLM-XX metric in .storyteller.json or cut the unbacked percentage.',
  },
  {
    category: 'benchmark',
    severity: 'high',
    re: /\b(?:zero[- ]latency|zero[- ]downtime|sub[- ]?(?:millisecond|ms|second)\s*(?:latency|response|p99|p95|startup|boot)?|instantaneous(?:\s+(?:sync|deploy|response|execution|results?))?|millisecond\s+latency|five[- ]nines|four[- ]nines)\b|(?:(?:<|\b(?:under|below|less\s+than))\s*\d+(?:\.\d+)?\s*(?:ms|μs|us|ns)\b)/gi,
    recommendation: 'Cite a verified CLM-XX reproducible benchmark artifact in .storyteller.json or remove the latency/uptime claim.',
  },
  {
    category: 'guarantee',
    severity: 'high',
    re: /\b(?:100%\s+guaranteed|guaranteed|money[- ]back\s+guarantee|never\s+fails?|fail[- ]proof|fool[- ]proof|unbreakable|bulletproof|risk[- ]free)\b/gi,
    recommendation: 'Cut absolute guarantee phrasing or cite a verified CLM-XX contract/test in .storyteller.json.',
  },
  {
    category: 'superlative',
    severity: 'high',
    re: /(?<![A-Za-z0-9_/#])#1(?![0-9A-Za-z_-])|\b(?:ranked\s+#?1|number[- ]one|best[- ]in[- ]class|world[- ]class|industry[- ]leading|market[- ]leading|category[- ]leading|top[- ]rated|first[- ]ever|most\s+advanced|most\s+powerful|fastest\s+(?:in\s+the\s+(?:world|industry|market)|ever)|only\s+(?:platform|tool|solution|product)\s+that|unrivaled|unmatched|unbeatable|unparalleled)\b/gi,
    recommendation: 'Cut unbacked superlative or cite a verified CLM-XX comparison in .storyteller.json.',
  },
]);

function round4(n) {
  return Math.round(Number(n) * 10000) / 10000;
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
    throw new Error(`Invalid ${label}: expected non-empty path without control characters`);
  }
  if (hasPathTraversalSegment(rawPath)) {
    throw new Error(`Invalid ${label}: path traversal ("..") rejected (${rawPath})`);
  }
}

function resolveTargetFile(targetPath, cwd = process.cwd()) {
  assertCleanPathInput(targetPath, 'target path');
  const trimmed = targetPath.trim();
  const baseDir = path.resolve(cwd || process.cwd());
  const resolved = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(baseDir, trimmed);

  if (!path.isAbsolute(trimmed)) {
    const rel = path.relative(baseDir, resolved);
    if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Invalid target path: resolved path escapes working directory (${targetPath})`);
    }
  }

  assertNoAncestorSymlinks(resolved, 'target file');
  const st = assertNotSymlinkIfExists(resolved, 'target file');
  if (!st) {
    throw new Error(`Target file not found: ${targetPath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Invalid target file: must be a regular file (${targetPath})`);
  }
  return resolved;
}

function resolveLedgerFile(ledgerPath, cwd = process.cwd()) {
  const baseDir = path.resolve(cwd || process.cwd());
  const explicit = typeof ledgerPath === 'string' && ledgerPath.trim() !== '';

  if (explicit) {
    assertCleanPathInput(ledgerPath, 'ledger path');
    const trimmed = ledgerPath.trim();
    const resolved = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(baseDir, trimmed);
    if (!path.isAbsolute(trimmed)) {
      const rel = path.relative(baseDir, resolved);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
        throw new Error(`Invalid ledger path: resolved path escapes working directory (${ledgerPath})`);
      }
    }
    assertNoAncestorSymlinks(resolved, 'storyteller ledger');
    const st = assertNotSymlinkIfExists(resolved, 'storyteller ledger');
    if (!st) {
      throw new Error(`Ledger file not found: ${ledgerPath}`);
    }
    if (!st.isFile()) {
      throw new Error(`Invalid ledger file: must be a regular file (${ledgerPath})`);
    }
    const raw = readRegularFileBounded(resolved, MAX_LEDGER_BYTES, 'storyteller ledger');
    const parsed = parseJsonPlainObject(raw, 'storyteller ledger');
    return { exists: true, resolved, raw, ledger: parsed };
  }

  const defaultPath = path.join(baseDir, STORYTELLER_FILE);
  assertNoAncestorSymlinks(defaultPath, 'storyteller ledger');
  const st = assertNotSymlinkIfExists(defaultPath, 'storyteller ledger');
  if (!st) {
    return { exists: false, resolved: defaultPath, raw: '', ledger: null };
  }
  if (!st.isFile()) {
    throw new Error(`Invalid ledger file: ${STORYTELLER_FILE} must be a regular file`);
  }
  const raw = readRegularFileBounded(defaultPath, MAX_LEDGER_BYTES, 'storyteller ledger');
  const parsed = parseJsonPlainObject(raw, 'storyteller ledger');
  return { exists: true, resolved: defaultPath, raw, ledger: parsed };
}

function resolveOutputFile(outPath, cwd = process.cwd()) {
  assertCleanPathInput(outPath, '--out path');
  const trimmed = outPath.trim();
  const baseDir = path.resolve(cwd || process.cwd());
  const resolved = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(baseDir, trimmed);
  assertNotProtectedOutputPath(resolved);
  assertNoAncestorSymlinks(resolved, '--out report');
  assertNotSymlinkIfExists(resolved, '--out report');
  return resolved;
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

function maskSpanPreservingNewlines(segment) {
  return segment.replace(/[^\n]/g, ' ');
}

/**
 * Strip surrounding delimiters and trailing `:line` qualifiers while preserving
 * cross-file `#anchor` / `#L1-L20` references for anchor verification and keeping
 * Windows drive prefixes intact for explicit rejection.
 */
function stripTrailingLineQualifier(filePart) {
  let s = String(filePart || '').replace(/(?<!:):+$/, '');
  // O(N) backward strip of trailing `:line`, `:line-line`, or `:line:col` segments
  let end = s.length;
  while (end > 0) {
    let p = end;
    while (p > 0 && s.charCodeAt(p - 1) >= 48 && s.charCodeAt(p - 1) <= 57) p -= 1;
    if (p === end || p === 0) break;
    const sep = s[p - 1];
    if (sep === ':') {
      end = p - 1;
      continue;
    }
    if (sep === '-') {
      let q = p - 1;
      while (q > 0 && s.charCodeAt(q - 1) >= 48 && s.charCodeAt(q - 1) <= 57) q -= 1;
      if (q < p - 1 && q > 0 && s[q - 1] === ':') {
        end = q - 1;
        continue;
      }
    }
    break;
  }
  return s.slice(0, end).replace(/(?<!:):+$/, '').trim();
}

function normalizeEvidenceToken(rawToken) {
  let tok = String(rawToken || '').trim();
  if (!tok) return '';
  tok = tok
    .replace(/^[`"'(\[{<]+/, '')
    .replace(/(?<![`"')\]}>.,;])[`"')\]}>.,;]+$/, '');
  if (!tok) return '';
  if (/^https?:\/\//i.test(tok) || /^mailto:/i.test(tok)) return '';
  if (tok.startsWith('-')) return '';
  if (/^[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/.test(tok)) return '';

  // Keep absolute paths & Windows paths intact so caller rejects them explicitly
  if (tok.startsWith('/') || WINDOWS_ABS_RE.test(tok)) {
    return tok.replace(/(?<!:):+$/, '');
  }

  const hashIdx = tok.indexOf('#');
  let filePart = hashIdx > 0 ? tok.slice(0, hashIdx) : tok;
  const anchorPart = hashIdx > 0 ? tok.slice(hashIdx + 1).trim() : '';

  // Strip trailing :line or :line-line or :line:col from filePart
  filePart = stripTrailingLineQualifier(filePart);
  if (!filePart) return '';
  return anchorPart ? `${filePart}#${anchorPart}` : filePart;
}

function isLikelyPathCitation(token, repoRoot = null) {
  if (!token) return false;
  const hashIdx = token.indexOf('#');
  const pathOnly = hashIdx > 0 ? token.slice(0, hashIdx) : token;
  const norm = pathOnly.replace(/\\/g, '/');

  // Always capture traversal or absolute paths so they are explicitly flagged/rejected
  if (norm.startsWith('/') || WINDOWS_ABS_RE.test(pathOnly) || norm.split('/').includes('..')) {
    return true;
  }

  if (norm.startsWith('./')) {
    return norm.length > 2;
  }

  // Explicit directory citation (`hooks/`, `skills/storyteller-copy/`)
  if (norm.endsWith('/') && norm.length > 1) {
    return /^[A-Za-z0-9._-][A-Za-z0-9._/-]*\/$/.test(norm);
  }

  // Multi-segment relative path (`dir/file.ext` or `dir/sub`)
  if (norm.includes('/')) {
    const parts = norm.split('/').filter(Boolean);
    if (parts.length < 2) return false;
    const first = parts[0];
    const last = parts[parts.length - 1];
    // File with extension in path (excluding numeric version segments)
    if (/\.[A-Za-z][A-Za-z0-9_-]{0,9}$/.test(last)) return true;
    // Dot-prefixed directory/file (`.github/workflows`, `.crew/sparks.yaml`)
    if (first.startsWith('.') && first.length > 1) return true;
    // Known repo top-level directories
    if (KNOWN_REPO_DIR_PREFIXES.has(first.toLowerCase())) return true;
    // Check if the first path segment actually exists as a directory inside repoRoot
    if (repoRoot && /^[A-Za-z0-9._-]+$/.test(first)) {
      try {
        const candidateDir = path.resolve(repoRoot, first);
        const rel = path.relative(path.resolve(repoRoot), candidateDir);
        if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
          const st = assertNotSymlinkIfExists(candidateDir, 'evidence root');
          if (st && st.isDirectory()) return true;
        }
      } catch {
        // Symlink or invalid dir — still treat as path citation so verifier rejects it
        return true;
      }
    }
    return false;
  }

  // Single-segment filename
  if (KNOWN_EXTENSIONLESS_FILES.has(norm)) return true;
  if (norm.startsWith('.') && norm.length > 2 && /\.[A-Za-z][A-Za-z0-9_-]{0,9}$/.test(norm)) {
    return true;
  }
  if (KNOWN_FILE_EXT_RE.test(norm) && !/^(?:e\.g|i\.e|v\d)/i.test(norm)) {
    return true;
  }
  return false;
}

/**
 * Parse repo-relative (and explicitly unsafe) file/directory citations from a
 * `claimsRegistry[].shippedEvidence` string or array.
 */
function extractEvidenceCitations(shippedEvidence, repoRoot = null) {
  const inputs = Array.isArray(shippedEvidence)
    ? shippedEvidence.map((item) => String(item || ''))
    : [String(shippedEvidence || '')];

  const citations = [];
  const seen = new Set();

  for (const raw of inputs) {
    if (!raw.trim()) continue;
    // Split on whitespace and common separators (+, comma, semicolon, pipe)
    const rawTokens = raw.split(/[\s,;|+]+/);
    for (const piece of rawTokens) {
      if (!piece || piece === '&' || piece.toLowerCase() === 'and') continue;
      const cleaned = normalizeEvidenceToken(piece);
      if (!cleaned) continue;
      if (isLikelyPathCitation(cleaned, repoRoot)) {
        if (!seen.has(cleaned)) {
          seen.add(cleaned);
          citations.push(cleaned);
        }
      }
    }

    // Fallback: if the entire trimmed evidence string is a single safe directory name that exists in repoRoot
    if (citations.length === 0 && repoRoot) {
      const single = normalizeEvidenceToken(raw.trim());
      if (single && /^[A-Za-z0-9._-]+$/.test(single) && !single.includes('..')) {
        try {
          const resolved = path.resolve(repoRoot, single);
          const rel = path.relative(path.resolve(repoRoot), resolved);
          if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
            const st = assertNotSymlinkIfExists(resolved, 'shippedEvidence');
            if (st && (st.isFile() || st.isDirectory())) {
              citations.push(single);
            }
          }
        } catch {
          citations.push(single);
        }
      }
    }
  }

  return citations;
}

const ANCHOR_DOC_EXTS = new Set(['.md', '.markdown', '.mdx', '.html', '.htm', '.xhtml']);
const LINE_RANGE_ANCHOR_RE = /^L(\d+)(?:-L?(\d+))?$/i;

/**
 * Verify a single `shippedEvidence` citation (including optional `#anchor` or `#L10-L25`
 * cross-file reference) against `repoRoot` using `lib/fs-safe.js`.
 * Never follows symlinks or resolves paths outside `repoRoot`.
 */
function verifyEvidenceCitation(citation, repoRoot, anchorCache = null, readBudget = null) {
  const raw = String(citation || '').trim();
  const rootResolved = path.resolve(repoRoot);

  if (!raw || CONTROL_CHAR_RE.test(raw)) {
    return {
      citation: sanitizeText(raw, 120),
      exists: false,
      kind: null,
      reason: 'invalid-citation',
      detail: 'Evidence citation contains empty value or control characters',
    };
  }

  const hashIdx = raw.indexOf('#');
  const rawPathPart = hashIdx > 0 ? raw.slice(0, hashIdx).trim() : raw;
  const rawAnchorPart = hashIdx > 0 ? raw.slice(hashIdx + 1).trim() : '';

  if (rawPathPart.startsWith('/') || WINDOWS_ABS_RE.test(rawPathPart)) {
    return {
      citation: sanitizeText(raw, 120) || '[redacted-absolute-path]',
      exists: false,
      kind: null,
      reason: 'absolute-path-rejected',
      detail: 'shippedEvidence must use repo-relative paths, not absolute host paths',
    };
  }

  if (hasPathTraversalSegment(rawPathPart)) {
    return {
      citation: sanitizeText(raw, 120),
      exists: false,
      kind: null,
      reason: 'path-traversal-rejected',
      detail: 'shippedEvidence path traversal ("..") rejected',
    };
  }

  const normalized = rawPathPart.replace(/\\/g, '/').replace(/(?<!\/)\/+$/, '');
  const resolved = path.resolve(rootResolved, normalized);
  const rel = path.relative(rootResolved, resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) {
    return {
      citation: sanitizeText(raw, 120),
      exists: false,
      kind: null,
      reason: 'path-traversal-rejected',
      detail: 'shippedEvidence resolved path escapes repository root',
    };
  }

  const displayRel = rel.replace(/\\/g, '/');
  const displayCitation = rawAnchorPart ? `${displayRel}#${rawAnchorPart}` : displayRel;

  try {
    assertNoAncestorSymlinks(resolved, 'shippedEvidence', rootResolved);
    const st = assertNotSymlinkIfExists(resolved, 'shippedEvidence');
    if (!st) {
      return {
        citation: displayCitation,
        exists: false,
        kind: null,
        reason: 'missing-artifact',
        detail: `Cited shippedEvidence path does not exist: ${displayRel}`,
      };
    }
    if (!st.isFile() && !st.isDirectory()) {
      return {
        citation: displayCitation,
        exists: false,
        kind: 'other',
        reason: 'non-regular-artifact',
        detail: `Cited shippedEvidence path is not a regular file or directory: ${displayRel}`,
      };
    }

    if (rawAnchorPart && st.isFile()) {
      let decodedAnchor = rawAnchorPart;
      try {
        decodedAnchor = decodeURIComponent(rawAnchorPart);
      } catch {
        decodedAnchor = rawAnchorPart;
      }
      if (CONTROL_CHAR_RE.test(decodedAnchor)) {
        return {
          citation: sanitizeText(displayCitation, 120),
          exists: false,
          kind: 'file',
          reason: 'invalid-citation',
          detail: 'Evidence anchor contains control characters',
        };
      }

      const lineMatch = LINE_RANGE_ANCHOR_RE.exec(decodedAnchor);
      const ext = path.extname(resolved).toLowerCase();
      if (lineMatch) {
        const startLine = Number(lineMatch[1]);
        const endLine = lineMatch[2] ? Number(lineMatch[2]) : startLine;
        const canRead =
          !readBudget ||
          (readBudget.files < MAX_EVIDENCE_FILES && readBudget.bytes < MAX_TOTAL_EVIDENCE_BYTES);
        if (canRead) {
          const remaining = readBudget
            ? Math.min(MAX_TARGET_BYTES, MAX_TOTAL_EVIDENCE_BYTES - readBudget.bytes)
            : MAX_TARGET_BYTES;
          const content = readRegularFileBounded(resolved, remaining, 'shippedEvidence', rootResolved);
          if (readBudget) {
            readBudget.files += 1;
            readBudget.bytes += Buffer.byteLength(content, 'utf8');
          }
          const lineCount = content.split('\n').length;
          if (startLine < 1 || endLine < startLine || endLine > lineCount) {
            return {
              citation: displayCitation,
              exists: false,
              kind: 'file',
              reason: 'invalid-line-anchor',
              detail: `Cited line range #${decodedAnchor} is out of bounds for ${displayRel} (${lineCount} lines)`,
            };
          }
        }
      } else if (ANCHOR_DOC_EXTS.has(ext)) {
        let anchors = anchorCache ? anchorCache.get(resolved) : null;
        if (!anchors) {
          const canRead =
            !readBudget ||
            (readBudget.files < MAX_EVIDENCE_FILES && readBudget.bytes < MAX_TOTAL_EVIDENCE_BYTES);
          if (canRead) {
            const remaining = readBudget
              ? Math.min(MAX_TARGET_BYTES, MAX_TOTAL_EVIDENCE_BYTES - readBudget.bytes)
              : MAX_TARGET_BYTES;
            const content = readRegularFileBounded(resolved, remaining, 'shippedEvidence', rootResolved);
            if (readBudget) {
              readBudget.files += 1;
              readBudget.bytes += Buffer.byteLength(content, 'utf8');
            }
            anchors = collectAnchors(content, detectFormat(resolved, content));
            if (anchorCache) anchorCache.set(resolved, anchors);
          }
        }
        if (anchors && !anchors.has(decodedAnchor) && !anchors.has(decodedAnchor.toLowerCase())) {
          return {
            citation: displayCitation,
            exists: false,
            kind: 'file',
            reason: 'missing-anchor',
            detail: `Cited anchor "#${decodedAnchor}" not found in ${displayRel}`,
          };
        }
      }
    }

    return {
      citation: displayCitation,
      exists: true,
      kind: st.isDirectory() ? 'directory' : 'file',
      reason: null,
      detail: null,
    };
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    const isSymlink = /symlink/i.test(msg);
    return {
      citation: displayCitation,
      exists: false,
      kind: null,
      reason: isSymlink ? 'symlink-rejected' : 'fs-error',
      detail: isSymlink
        ? `Refusing symlink in shippedEvidence: ${displayRel}`
        : `Failed to verify shippedEvidence: ${sanitizeText(msg, 120)}`,
    };
  }
}

/**
 * Audit `.storyteller.json` `claimsRegistry` and cross-check active/launched campaigns.
 */
function verifyClaimsRegistry(ledger, repoRoot) {
  const claims = ledger && Array.isArray(ledger.claimsRegistry) ? ledger.claimsRegistry : [];
  const campaigns = ledger && Array.isArray(ledger.campaigns) ? ledger.campaigns : [];

  // Map claimId -> active/launched campaign IDs referencing it
  const activeCampaignRefs = new Map();
  for (const camp of campaigns) {
    if (!camp || typeof camp !== 'object') continue;
    const status = String(camp.status || '').trim().toLowerCase();
    if (status !== 'active' && status !== 'launched') continue;
    const campId = String(camp.id || camp.title || 'unknown');
    const claimIds = Array.isArray(camp.claimIds)
      ? camp.claimIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    for (const cid of claimIds) {
      if (!activeCampaignRefs.has(cid)) activeCampaignRefs.set(cid, []);
      activeCampaignRefs.get(cid).push(campId);
    }
  }

  const claimResults = [];
  const staleEvidence = [];
  const unverifiedClaims = [];
  const claimMap = new Map();
  const verifiedLiveClaimIds = new Set();
  const anchorCache = new Map();
  const readBudget = { files: 0, bytes: 0 };

  for (let idx = 0; idx < claims.length; idx += 1) {
    const entry = claims[idx];
    if (!entry || typeof entry !== 'object') continue;
    const claimId = String(entry.id || `CLM-${String(idx + 1).padStart(2, '0')}`).trim();
    const verified = entry.verified === true;
    const activeCampaignIds = activeCampaignRefs.get(claimId) || [];
    const referencedByActiveCampaign = activeCampaignIds.length > 0;

    const rawEvidence = entry.shippedEvidence;
    const evidenceText = Array.isArray(rawEvidence)
      ? rawEvidence.join(' + ').trim()
      : String(rawEvidence || '').trim();

    const citations = extractEvidenceCitations(rawEvidence, repoRoot);
    const verifiedArtifacts = [];
    const brokenArtifacts = [];

    if (!evidenceText) {
      const issue = {
        claimId,
        verified,
        referencedByActiveCampaign,
        activeCampaignIds,
        citation: '',
        reason: 'empty-shipped-evidence',
        detail: `Claim ${claimId} has empty shippedEvidence`,
      };
      brokenArtifacts.push(issue);
      staleEvidence.push(issue);
    } else if (citations.length === 0) {
      const issue = {
        claimId,
        verified,
        referencedByActiveCampaign,
        activeCampaignIds,
        citation: sanitizeText(evidenceText, 100),
        reason: 'no-file-citation',
        detail: `Claim ${claimId} shippedEvidence contains no resolvable repo-relative file/directory citation`,
      };
      brokenArtifacts.push(issue);
      staleEvidence.push(issue);
    } else {
      for (const cit of citations) {
        const res = verifyEvidenceCitation(cit, repoRoot, anchorCache, readBudget);
        if (res.exists) {
          verifiedArtifacts.push({ citation: res.citation, kind: res.kind });
        } else {
          const issue = {
            claimId,
            verified,
            referencedByActiveCampaign,
            activeCampaignIds,
            citation: res.citation,
            reason: res.reason,
            detail: res.detail,
          };
          brokenArtifacts.push(issue);
          staleEvidence.push(issue);
        }
      }
    }

    const evidenceLive = verifiedArtifacts.length > 0 && brokenArtifacts.length === 0;
    const liveVerified = verified && evidenceLive;

    if (!verified) {
      unverifiedClaims.push({
        claimId,
        claim: sanitizeText(String(entry.claim || ''), 160),
        verified: false,
        evidenceLive,
        referencedByActiveCampaign,
        activeCampaignIds,
      });
    }

    if (liveVerified) {
      verifiedLiveClaimIds.add(claimId.toUpperCase());
    }

    const record = {
      id: claimId,
      verified,
      evidenceLive,
      liveVerified,
      verifiedArtifacts,
      brokenCount: brokenArtifacts.length,
      referencedByActiveCampaign,
      activeCampaignIds,
    };
    claimResults.push(record);
    claimMap.set(claimId.toUpperCase(), { entry, record });
  }

  // Cross-check active/launched campaigns against claimsRegistry
  const campaignGateIssues = [];
  for (const camp of campaigns) {
    if (!camp || typeof camp !== 'object') continue;
    const status = String(camp.status || '').trim().toLowerCase();
    if (status !== 'active' && status !== 'launched') continue;

    const campaignId = String(camp.id || camp.title || 'unknown').trim();
    const claimIds = Array.isArray(camp.claimIds)
      ? camp.claimIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];

    if (claimIds.length === 0) {
      campaignGateIssues.push({
        campaignId,
        status,
        claimId: null,
        reason: 'campaign-missing-claim-ids',
        detail: `Active/launched campaign "${campaignId}" has no claimIds mapped to claimsRegistry`,
      });
      continue;
    }

    for (const cid of claimIds) {
      const found = claimMap.get(cid.toUpperCase());
      if (!found) {
        campaignGateIssues.push({
          campaignId,
          status,
          claimId: cid,
          reason: 'missing-claim-id',
          detail: `Active/launched campaign "${campaignId}" references missing claim "${cid}"`,
        });
      } else if (!found.record.verified) {
        campaignGateIssues.push({
          campaignId,
          status,
          claimId: found.record.id,
          reason: 'unverified-claim-in-active-campaign',
          detail: `Active/launched campaign "${campaignId}" references unverified claim "${found.record.id}" (verified !== true)`,
        });
      } else if (!found.record.evidenceLive) {
        campaignGateIssues.push({
          campaignId,
          status,
          claimId: found.record.id,
          reason: 'stale-evidence-in-active-campaign',
          detail: `Active/launched campaign "${campaignId}" references claim "${found.record.id}" with broken/stale shippedEvidence`,
        });
      }
    }
  }

  return {
    totalClaims: claimResults.length,
    liveVerifiedCount: verifiedLiveClaimIds.size,
    unverifiedCount: unverifiedClaims.length,
    staleEvidence,
    unverifiedClaims,
    campaignGateIssues,
    claims: claimResults,
    claimMap,
    verifiedLiveClaimIds,
  };
}

/**
 * Prepare scannable copy text preserving exact line/column positions while masking
 * fenced code blocks, inline code spans, HTML tags/attributes, and Markdown link URLs.
 */
function maskMarkdownLinkDestinationsLinear(text) {
  const src = String(text || '');
  if (!src.includes('](')) return src;
  let out = '';
  let pos = 0;
  const len = src.length;
  while (pos < len) {
    const start = src.indexOf('](', pos);
    if (start === -1) {
      out += src.slice(pos);
      break;
    }
    const nl = src.indexOf('\n', start + 2);
    const close = src.indexOf(')', start + 2);
    if (close !== -1 && (nl === -1 || close < nl)) {
      out += src.slice(pos, start + 2) + ' '.repeat(close - (start + 2)) + ')';
      pos = close + 1;
    } else {
      // No `)` on this line -> jump to end of line to keep strictly O(N)
      const jumpTo = nl === -1 ? len : nl + 1;
      out += src.slice(pos, jumpTo);
      pos = jumpTo;
    }
  }
  return out;
}

function prepareScannableCopy(rawText, format) {
  let masked = maskNonProseBlocks(rawText, format);

  if (format === 'html') {
    const lower = masked.toLowerCase();
    const headStart = lower.indexOf('<head');
    if (headStart !== -1) {
      const headClose = lower.indexOf('</head>', headStart);
      if (headClose !== -1) {
        masked =
          masked.slice(0, headStart) +
          maskSpanPreservingNewlines(masked.slice(headStart, headClose + 7)) +
          masked.slice(headClose + 7);
      }
    }
    masked = masked.replace(/<[^<>]+>/g, maskSpanPreservingNewlines);
    return masked;
  }

  // Markdown: mask inline code spans (`...`), HTML tags (<...>), URLs, and link destinations
  masked = masked
    .replace(/`[^`\n]+`/g, maskSpanPreservingNewlines)
    .replace(/<[^<>]+>/g, maskSpanPreservingNewlines);
  masked = maskMarkdownLinkDestinationsLinear(masked);
  masked = masked
    .replace(/^[ \t]*\[[^\[\]]+\]:[ \t]+\S+.*$/gm, maskSpanPreservingNewlines)
    .replace(/https?:\/\/[^\s)>"']+/gi, maskSpanPreservingNewlines);

  return masked;
}

function extractFootnoteClaimIds(rawText) {
  const footnotes = new Map();
  const lines = String(rawText || '').split('\n');
  for (const line of lines) {
    const m = line.match(/^\s*\[\^([^\]]+)\]:\s*(.+)$/);
    if (!m) continue;
    const key = m[1].trim();
    const ids = (m[2].match(CLAIM_ID_RE) || []).map((id) => id.toUpperCase());
    if (ids.length > 0) {
      footnotes.set(key, [...new Set(ids)]);
    }
  }
  return footnotes;
}

function buildHtmlRowLineRanges(rawLines) {
  const ranges = new Map();
  let openStart = -1;
  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] || '';
    const hasOpen = /<tr\b/i.test(line);
    const hasClose = /<\/tr\s*>/i.test(line);
    if (hasOpen && hasClose) {
      ranges.set(i, { startIdx: i, endIdx: i });
      openStart = -1;
    } else if (hasOpen) {
      openStart = i;
    } else if (hasClose && openStart !== -1) {
      for (let k = openStart; k <= i; k += 1) {
        ranges.set(k, { startIdx: openStart, endIdx: i });
      }
      openStart = -1;
    }
  }
  return ranges;
}

const NEW_BLOCK_OR_ITEM_RE =
  /^[ \t]*(?:\||#{1,6}[ \t]|(?:[-*+]|\d+\.)[ \t]+|\[\^[^\[\]]+\]:|<(?:tr|li|p|h[1-6]|div|section|article|table|thead|tbody|blockquote)\b)/i;
const EXPLICIT_CITATION_CONT_RE =
  /^[ \t]*(?:\(?CLM-\d{1,6}\b|\[\^[^\[\]]+\]|backed\s+by\s+CLM-|evidence\s*:|source\s*:)/i;
const CLOSING_HTML_BLOCK_END_RE = /<\/(?:p|li|tr|td|th|h[1-6]|div)>$/i;

function isCompletedLineEnd(line) {
  const trimmed = String(line || '').trimEnd();
  if (!trimmed) return false;
  if (CLOSING_HTML_BLOCK_END_RE.test(trimmed)) return true;
  let i = trimmed.length - 1;
  while (i >= 0 && ')"\'\]*'.includes(trimmed[i])) i -= 1;
  return i >= 0 && (trimmed[i] === '.' || trimmed[i] === '!' || trimmed[i] === '?');
}

function findCitedClaimIdsNearLine(rawLines, lineNumber, footnoteMap, htmlRowRanges = null) {
  const idx = Math.max(0, lineNumber - 1);
  const currentLine = rawLines[idx] || '';
  let windowLines;

  const rowRange = htmlRowRanges ? htmlRowRanges.get(idx) : null;
  if (rowRange) {
    // Scope strictly to the enclosing HTML <tr>...</tr> row (handles multi-line <tr> cells
    // without ever bleeding citations from adjacent <tr> rows).
    windowLines = rawLines.slice(rowRange.startIdx, rowRange.endIdx + 1);
  } else if (/^\s*\|/.test(currentLine)) {
    // Markdown table row: scope strictly to this single table row.
    windowLines = [currentLine];
  } else {
    windowLines = [currentLine];
    // Allow citation on the immediately following continuation line ONLY when it is truly a
    // continuation (not a new table row, list item, heading, HTML block, or independent sentence).
    if (idx + 1 < rawLines.length) {
      const nextLine = rawLines[idx + 1] || '';
      const nextTrimmed = nextLine.trim();
      if (nextTrimmed !== '' && !NEW_BLOCK_OR_ITEM_RE.test(nextLine)) {
        const isExplicitCont = EXPLICIT_CITATION_CONT_RE.test(nextLine);
        const currentEnded = isCompletedLineEnd(currentLine);
        if (isExplicitCont || !currentEnded) {
          windowLines.push(nextLine);
        }
      }
    }
  }

  const combined = windowLines.join(' ');
  const found = new Set();

  const direct = combined.match(CLAIM_ID_RE) || [];
  for (const id of direct) {
    found.add(id.toUpperCase());
  }

  // Also resolve Markdown footnote citations like [^fn1] within the scoped lines
  const fnRe = /\[\^([^\[\]]+)\]/g;
  let fm;
  while ((fm = fnRe.exec(combined)) !== null) {
    const mapped = footnoteMap.get(fm[1].trim());
    if (mapped) {
      for (const id of mapped) found.add(id);
    }
  }

  return [...found];
}

function extractNumericValuesForCategory(category, text) {
  const src = String(text || '');
  const values = [];
  if (category === 'multiplier') {
    const re = /(?<![A-Za-z0-9._@])(\d+(?:\.\d+)?)[x×](?![A-Za-z0-9])/gi;
    let m;
    while ((m = re.exec(src)) !== null) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) values.push(n);
    }
  } else if (category === 'percentage') {
    const re = /(?<![A-Za-z0-9.])(\d{1,3}(?:\.\d+)?)%/g;
    let m;
    while ((m = re.exec(src)) !== null) {
      const n = Number(m[1]);
      if (Number.isFinite(n)) values.push(n);
    }
  } else if (category === 'benchmark') {
    const re = /(\d+(?:\.\d+)?)\s*(ms|μs|us|ns)\b/gi;
    let m;
    while ((m = re.exec(src)) !== null) {
      const rawNum = Number(m[1]);
      const unit = m[2].toLowerCase();
      if (!Number.isFinite(rawNum)) continue;
      const ms = unit === 'ms' ? rawNum : unit === 'ns' ? rawNum * 1e-6 : rawNum * 1e-3;
      values.push(ms);
    }
  }
  return values;
}

function hasClaimQuantitativeMismatch(hit, liveCitedIds, claimMap) {
  if (!['multiplier', 'percentage', 'benchmark'].includes(hit.category)) {
    return false;
  }
  const hitVals = extractNumericValuesForCategory(hit.category, hit.match);
  if (hitVals.length === 0) return false;
  const targetVal = hitVals[0];

  let sawExplicitClaimNumbers = false;
  for (const id of liveCitedIds) {
    const rec = claimMap.get(id);
    const claimText = rec && rec.entry && typeof rec.entry.claim === 'string' ? rec.entry.claim : '';
    const claimVals = extractNumericValuesForCategory(hit.category, claimText);
    if (claimVals.length === 0) {
      // Cited claim is qualitative (no conflicting numeric value of this category)
      return false;
    }
    sawExplicitClaimNumbers = true;
    if (claimVals.some((v) => Math.abs(v - targetVal) <= 1e-6)) {
      return false;
    }
  }
  return sawExplicitClaimNumbers;
}

function buildSafeExcerpt(rawLine, column) {
  const line = String(rawLine || '');
  const start = Math.max(0, column - 40);
  const slice = line.slice(start, start + 140).trim();
  const scrubbed = scrubSecretsInString(slice).text;
  return sanitizeText(scrubbed, 140);
}

/**
 * Scan target copy surface for quantitative, benchmark, superlative, guarantee, and
 * regulated-certification assertions that lack a matching verified `CLM-XX` citation.
 */
function scanCopyAssertions(rawText, format, claimsAudit, options = {}) {
  const raw = String(rawText || '');
  const rawLines = raw.split('\n');
  const masked = prepareScannableCopy(raw, format);
  const lineStarts = createLineIndex(masked);
  const htmlRowRanges = buildHtmlRowLineRanges(rawLines);
  const footnoteMap = extractFootnoteClaimIds(raw);

  const enclave = String(options.enclave || 'commercial').trim().toLowerCase();
  const regulatedEnforced = Boolean(options.forceEnclave) || REGULATED_ENCLAVES.includes(enclave);

  const candidates = [];

  for (const rule of ASSERTION_RULES) {
    const re = new RegExp(rule.re.source, rule.re.flags);
    let m;
    while ((m = re.exec(masked)) !== null) {
      const start = m.index;
      const matched = m[0];
      const end = start + matched.length;

      // Filter benign non-ranking `#1` references (e.g., "issue #1", "step #1", "gate #1")
      if (rule.category === 'superlative' && matched === '#1') {
        const before = masked.slice(Math.max(0, start - 24), start);
        if (NON_RANK_HASH1_PREFIX_RE.test(before)) continue;
      }

      const loc = lineAndColAt(masked, start, lineStarts);
      candidates.push({
        category: rule.category,
        severity:
          rule.category === 'regulated-certification' && regulatedEnforced
            ? 'critical'
            : rule.severity,
        match: matched,
        start,
        end,
        line: loc.line,
        column: loc.column,
        recommendation: rule.recommendation,
      });
    }
  }

  // Defense-in-depth for obfuscated INV-DC-10 regulated phrases in regulated enclaves
  if (regulatedEnforced) {
    const norm = normalizeUnicode(decodeJsonEscapes(masked));
    if (norm !== masked) {
      const regRe = new RegExp(REGULATED_COPY_LOCK_RE.source, 'gi');
      let rm;
      while ((rm = regRe.exec(norm)) !== null) {
        const already = candidates.some(
          (c) => c.category === 'regulated-certification' && c.match.toLowerCase() === rm[0].toLowerCase()
        );
        if (!already) {
          candidates.push({
            category: 'regulated-certification',
            severity: 'critical',
            match: rm[0],
            start: rm.index,
            end: rm.index + rm[0].length,
            line: 1,
            column: 1,
            recommendation: `Use "${APPROVED_REGULATED_PHRASE}" (INV-DC-10).`,
          });
        }
      }
    }
  }

  // Sort by start offset, prefer longer span on identical start, deduplicate overlapping spans in O(K)
  candidates.sort((a, b) => a.start - b.start || b.end - a.end);
  const deduped = [];
  let lastEnd = -1;
  for (const cand of candidates) {
    if (cand.start >= lastEnd) {
      deduped.push(cand);
      lastEnd = cand.end;
    }
  }

  const unbackedAssertions = [];
  const backedAssertions = [];

  for (const hit of deduped) {
    const citedIds = findCitedClaimIdsNearLine(rawLines, hit.line, footnoteMap, htmlRowRanges);
    const liveCited = citedIds.filter((id) => claimsAudit.verifiedLiveClaimIds.has(id));
    const excerpt = buildSafeExcerpt(rawLines[hit.line - 1] || '', hit.column);

    if (hit.category === 'regulated-certification' && regulatedEnforced) {
      unbackedAssertions.push({
        category: hit.category,
        severity: 'critical',
        match: hit.match,
        line: hit.line,
        column: hit.column,
        excerpt,
        reason: 'regulated-copy-lock-violation',
        citedClaimIds: citedIds,
        recommendation: `INV-DC-10: replace "${hit.match}" with "${APPROVED_REGULATED_PHRASE}".`,
      });
      continue;
    }

    if (liveCited.length > 0) {
      if (hasClaimQuantitativeMismatch(hit, liveCited, claimsAudit.claimMap)) {
        unbackedAssertions.push({
          category: hit.category,
          severity: hit.severity,
          match: hit.match,
          line: hit.line,
          column: hit.column,
          excerpt,
          reason: 'cited-claim-value-mismatch',
          citedClaimIds: citedIds,
          recommendation: `Copy value "${hit.match}" mismatches cited ${liveCited.join(', ')} in .storyteller.json; align copy with shipped proof.`,
        });
        continue;
      }
      backedAssertions.push({
        category: hit.category,
        match: hit.match,
        line: hit.line,
        column: hit.column,
        backedBy: liveCited,
      });
      continue;
    }

    let reason = 'missing-claim-citation';
    if (citedIds.length > 0) {
      const anyExists = citedIds.some((id) => claimsAudit.claimMap.has(id));
      reason = anyExists ? 'cited-claim-unverified-or-stale' : 'cited-claim-missing';
    }

    unbackedAssertions.push({
      category: hit.category,
      severity: hit.severity,
      match: hit.match,
      line: hit.line,
      column: hit.column,
      excerpt,
      reason,
      citedClaimIds: citedIds,
      recommendation: hit.recommendation,
    });
  }

  return {
    totalAssertions: deduped.length,
    backedCount: backedAssertions.length,
    unbackedCount: unbackedAssertions.length,
    backedAssertions,
    unbackedAssertions,
  };
}

/**
 * Scrub regulated markers, secrets, URLs, IPs, emails, internal hostnames, and absolute paths
 * from a proposal summary string so it is guaranteed safe for `.rainmaker-inbox.jsonl`.
 */
function censorProposalText(text, maxLen = 400) {
  let s = String(text || '');
  s = scrubSecretsInString(s).text;
  s = s.replace(REGULATED_MARKER_SCRUB_RE, '[redacted-marker]');
  s = sanitizeText(s, maxLen);
  if (s.length > 0) {
    const lastCode = s.charCodeAt(s.length - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      s = s.slice(0, -1);
    }
  }
  return s;
}

/**
 * Construct a single read-only `.rainmaker-inbox.jsonl` proposal object guaranteed to:
 *  - contain zero `\r` or `\n` when JSON-serialized
 *  - satisfy `Buffer.byteLength(JSON.stringify(record) + '\n', 'utf8') < 4096`
 *  - pass `checkCrewStoreJson(line + '\n', '.rainmaker-inbox.jsonl') === null`
 *  - contain zero secrets or sensitive patterns
 */
function buildCensoredInboxProposal(fields = {}) {
  const persona = normalizePersona(fields.persona || 'nate') || 'nate';
  const record = {
    id: censorProposalText(String(fields.id || 'st-parity-01'), 32) || 'st-parity-01',
    timestampIso: String(fields.timestampIso || new Date().toISOString()),
    from: 'storyteller',
    persona: personaLabel(persona),
    kind: censorProposalText(String(fields.kind || 'claim-gap'), 32) || 'claim-gap',
    boundary: censorProposalText(String(fields.boundary || 'positioning/claims'), 80) || 'positioning/claims',
    ePatch: censorProposalText(String(fields.ePatch || '30m'), 48) || '30m',
    summary: censorProposalText(String(fields.summary || 'Claim parity gap detected'), 1200),
    ...(fields.claimId ? { claimId: censorProposalText(String(fields.claimId), 32) } : {}),
    ...(fields.campaignId ? { campaignId: censorProposalText(String(fields.campaignId), 32) } : {}),
    userImpact: Number.isFinite(Number(fields.userImpact)) ? Number(fields.userImpact) : 4,
    urgency: Number.isFinite(Number(fields.urgency)) ? Number(fields.urgency) : 4,
    isSafeGateFailure: true,
    status: 'pending',
  };

  if (!record.summary) {
    record.summary = 'Claim parity gap detected between copy and shipped code';
  }

  // Binary-search trim summary to strictly guarantee < 4096 bytes LF-only even with multi-byte UTF-8
  const fits = (obj) => {
    const serialized = JSON.stringify(obj);
    return (
      !serialized.includes('\r') &&
      !serialized.includes('\n') &&
      Buffer.byteLength(`${serialized}\n`, 'utf8') < MAX_JSONL_BYTES
    );
  };

  if (!fits(record)) {
    const original = record.summary;
    const safePrefix = (str, len) => {
      let end = Math.max(0, Math.min(len, str.length));
      if (end > 0 && end < str.length) {
        const code = str.charCodeAt(end - 1);
        if (code >= 0xd800 && code <= 0xdbff) end -= 1;
      }
      return str.slice(0, end);
    };
    let lo = 0;
    let hi = original.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      record.summary = `${safePrefix(original, mid)}...`;
      if (fits(record)) lo = mid;
      else hi = mid - 1;
    }
    const trimmed = safePrefix(original, lo);
    record.summary = trimmed ? `${trimmed}...` : 'Claim parity gap';
  }

  // Final censorship verification via hooks/ledger.js & hooks/guard.js
  const serialized = JSON.stringify(record);
  if (findSensitiveMatch(serialized) || findSecret(serialized, 'full')) {
    record.summary = 'Claim parity gap detected (details redacted by censorship gate)';
  }

  const finalLine = JSON.stringify(record);
  const storeErr = checkCrewStoreJson(`${finalLine}\n`, RAINMAKER_INBOX_FILE);
  if (storeErr) {
    return null;
  }

  return record;
}

/**
 * Generate read-only censored `< 4096`-byte LF-only `.rainmaker-inbox.jsonl` proposals
 * when copy outruns shipped code or `claimsRegistry` evidence is stale/unverified.
 * Respects the Compliance Compartment Wall: regulated enclaves never emit proposals for
 * the commercial `.rainmaker-inbox.jsonl` store.
 */
function buildRainmakerInboxProposals({
  targetLabel,
  effectiveEnclave,
  persona,
  staleEvidence,
  campaignGateIssues,
  unbackedAssertions,
  timestampIso,
}) {
  const compErr = assertCompartmentSafe(effectiveEnclave, 'commercial', '');
  if (compErr) {
    return {
      proposals: [],
      compartmentBlocked: true,
      compartmentReason: compErr,
    };
  }

  const ts = timestampIso || new Date().toISOString();
  const safeTarget = censorProposalText(targetLabel || 'target-copy', 80) || 'target-copy';
  const proposals = [];
  let seq = 1;
  const nextId = () => `st-parity-${String(seq++).padStart(2, '0')}`;

  // 1. Proposals for stale/broken shippedEvidence claims (grouped per claimId)
  const staleByClaim = new Map();
  for (const item of staleEvidence || []) {
    const cid = item.claimId || 'CLM-UNKNOWN';
    if (!staleByClaim.has(cid)) staleByClaim.set(cid, []);
    staleByClaim.get(cid).push(item);
  }
  for (const [claimId, items] of staleByClaim.entries()) {
    if (proposals.length >= MAX_PROPOSALS_FULL) break;
    const reasons = [...new Set(items.map((x) => x.reason))].join(', ');
    const paths = items.map((x) => x.citation).filter(Boolean).slice(0, 3).join(', ');
    const activeCamp = items.find((x) => x.activeCampaignIds && x.activeCampaignIds.length > 0);
    const prop = buildCensoredInboxProposal({
      id: nextId(),
      timestampIso: ts,
      persona,
      kind: 'stale-evidence',
      boundary: 'positioning/claims',
      ePatch: '30m',
      claimId,
      campaignId: activeCamp ? activeCamp.activeCampaignIds[0] : undefined,
      userImpact: activeCamp ? 5 : 4,
      urgency: activeCamp ? 5 : 3,
      summary: `Claim ${claimId} has stale shippedEvidence (${reasons}${paths ? `: ${paths}` : ''}); ship missing artifact or update .storyteller.json claimsRegistry`,
    });
    if (prop) proposals.push(prop);
  }

  // 2. Proposals for unverified/missing claims referenced by active/launched campaigns
  for (const issue of campaignGateIssues || []) {
    if (proposals.length >= MAX_PROPOSALS_FULL) break;
    if (issue.reason === 'stale-evidence-in-active-campaign') continue; // Already covered above
    const prop = buildCensoredInboxProposal({
      id: nextId(),
      timestampIso: ts,
      persona,
      kind: 'claim-gap',
      boundary: 'positioning/claims',
      ePatch: '30m',
      claimId: issue.claimId || undefined,
      campaignId: issue.campaignId,
      userImpact: 5,
      urgency: 5,
      summary: `${issue.detail}; verify shipped code evidence before keeping campaign ${issue.campaignId} active`,
    });
    if (prop) proposals.push(prop);
  }

  // 3. Proposals for unbacked copy assertions (grouped by category to keep inbox concise)
  const unbackedByCategory = new Map();
  for (const hit of unbackedAssertions || []) {
    const cat = hit.category || 'assertion';
    if (!unbackedByCategory.has(cat)) unbackedByCategory.set(cat, []);
    unbackedByCategory.get(cat).push(hit);
  }
  for (const [category, hits] of unbackedByCategory.entries()) {
    if (proposals.length >= MAX_PROPOSALS_FULL) break;
    const sample = hits
      .slice(0, 4)
      .map((h) => `"${h.match}" (L${h.line})`)
      .join(', ');
    const extra = hits.length > 4 ? ` +${hits.length - 4} more` : '';
    const prop = buildCensoredInboxProposal({
      id: nextId(),
      timestampIso: ts,
      persona,
      kind: 'claim-gap',
      boundary: 'positioning/claims',
      ePatch: '30m',
      userImpact: category === 'regulated-certification' ? 5 : 4,
      urgency: category === 'regulated-certification' ? 5 : 3,
      summary: `${hits.length} unbacked ${category} assertion(s) in ${safeTarget} (${sample}${extra}) lack verified CLM-XX shippedEvidence in .storyteller.json; ship proof or cut copy`,
    });
    if (prop) proposals.push(prop);
  }

  return {
    proposals,
    compartmentBlocked: false,
    compartmentReason: null,
  };
}

/**
 * Serialize proposals into strict LF-only `< 4096`-byte-per-line JSONL text (read-only helper).
 */
function formatRainmakerInboxJsonl(proposals) {
  if (!Array.isArray(proposals) || proposals.length === 0) return '';
  const lines = [];
  for (const p of proposals) {
    if (!p || typeof p !== 'object') continue;
    const line = JSON.stringify(p);
    if (line.includes('\r') || line.includes('\n')) {
      throw new Error('Proposal serialization contained CR/LF control character');
    }
    const bytes = Buffer.byteLength(`${line}\n`, 'utf8');
    if (bytes >= MAX_JSONL_BYTES) {
      throw new Error(`Proposal line (${bytes} bytes) violates strict < ${MAX_JSONL_BYTES}-byte limit`);
    }
    lines.push(line);
  }
  return lines.length > 0 ? `${lines.join('\n')}\n` : '';
}

/**
 * Compact report to strictly `<= maxBytes` (`8192` default) with `truncated: true`
 * and deterministic top-K array trimming.
 */
function compactParityReport(fullReport, maxBytes = MAX_OUTPUT_BYTES) {
  const cap = Math.min(Math.max(512, Number(maxBytes) || MAX_OUTPUT_BYTES), MAX_OUTPUT_BYTES);
  const out = JSON.parse(JSON.stringify(fullReport));

  if (byteLengthJson(out) <= cap) {
    return out;
  }

  out.truncated = true;

  // Stage 1: Drop verbose per-claim & backedAssertions detail arrays (counts remain in summary)
  if (out.claimsRegistry && Array.isArray(out.claimsRegistry.claims)) {
    delete out.claimsRegistry.claims;
  }
  if (out.copyAudit && Array.isArray(out.copyAudit.backedAssertions)) {
    delete out.copyAudit.backedAssertions;
  }

  if (byteLengthJson(out) <= cap) {
    return out;
  }

  // Stage 2: Progressively trim top-level finding arrays to top-K until <= cap
  const trimKeys = [
    'unbackedAssertions',
    'staleEvidence',
    'rainmakerInboxProposals',
    'campaignGateIssues',
    'unverifiedClaims',
  ];

  for (const limit of [15, 10, 5, 3, 2, 1]) {
    if (byteLengthJson(out) <= cap) break;
    for (const key of trimKeys) {
      if (Array.isArray(out[key]) && out[key].length > limit) {
        out[key] = out[key].slice(0, limit);
      }
      if (byteLengthJson(out) <= cap) break;
    }
  }

  // Stage 3: Compact long string fields and remaining items before emptying arrays
  if (byteLengthJson(out) > cap) {
    for (const field of ['target', 'ledgerPath', 'fullReportPath', 'enclave']) {
      if (typeof out[field] === 'string') {
        out[field] = truncateUtf8String(out[field], field === 'enclave' ? 48 : 100);
      }
    }
    if (Array.isArray(out.unbackedAssertions)) {
      out.unbackedAssertions = out.unbackedAssertions.map((item) => ({
        category: item.category,
        match: truncateUtf8String(item.match || '', 40),
        line: item.line,
        reason: item.reason,
      }));
    }
    if (Array.isArray(out.rainmakerInboxProposals)) {
      out.rainmakerInboxProposals = out.rainmakerInboxProposals.slice(0, 1).map((p) => ({
        ...p,
        summary: truncateUtf8String(p.summary || '', 120),
      }));
    }
    if (byteLengthJson(out) > cap) {
      for (const key of trimKeys) {
        if (Array.isArray(out[key]) && out[key].length > 0) {
          out[key] = [];
        }
        if (byteLengthJson(out) <= cap) break;
      }
    }
  }

  // Stage 4: Ultimate guaranteed bound skeleton (strictly <= cap for all adversarial inputs)
  if (byteLengthJson(out) > cap) {
    const skeleton = {
      ok: true,
      engine: 'storyteller-claim-parity',
      enclave: truncateUtf8String(out.enclave || 'commercial', 48),
      truncated: true,
      claimParityRatio: out.claimParityRatio,
      staleEvidence: [],
      unbackedAssertions: [],
      rainmakerInboxProposals: [],
      summary: out.summary,
      security: out.security,
    };
    if (byteLengthJson(skeleton) <= cap) {
      return skeleton;
    }
    return {
      ok: true,
      engine: 'storyteller-claim-parity',
      truncated: true,
      claimParityRatio: out.claimParityRatio,
      summary: out.summary,
    };
  }

  return out;
}

/**
 * Core in-memory claim parity verification pipeline (reusable by tests & CLI).
 * Strictly read-only: never mutates `.storyteller.json` or `.rainmaker-inbox.jsonl`.
 */
function verifyClaimParity(input = {}) {
  const cwd = path.resolve(input.cwd || process.cwd());
  const repoRoot = path.resolve(input.repoRoot || cwd);
  const ledger = input.ledger && typeof input.ledger === 'object' ? input.ledger : null;
  const hasTarget = typeof input.content === 'string';
  const rawContent = hasTarget ? input.content : '';
  const filePath = input.filePath || input.target || null;
  const format = hasTarget ? input.format || detectFormat(filePath || 'inline.md', rawContent) : null;

  const ledgerEnclave =
    ledger && typeof ledger.enclave === 'string'
      ? ledger.enclave.trim().toLowerCase()
      : 'commercial';
  const explicitEnclave =
    typeof input.enclave === 'string' && input.enclave.trim()
      ? input.enclave.trim().toLowerCase()
      : null;
  const isEnclaveFlag = Boolean(input.enclave);
  const effectiveEnclave = explicitEnclave
    ? explicitEnclave
    : REGULATED_ENCLAVES.includes(ledgerEnclave)
      ? ledgerEnclave
      : isEnclaveFlag
        ? 'regulated'
        : 'commercial';

  const claimsAudit = verifyClaimsRegistry(ledger, repoRoot);

  const copyAudit = hasTarget
    ? scanCopyAssertions(rawContent, format, claimsAudit, {
        enclave: effectiveEnclave,
        forceEnclave: isEnclaveFlag,
      })
    : {
        totalAssertions: 0,
        backedCount: 0,
        unbackedCount: 0,
        backedAssertions: [],
        unbackedAssertions: [],
      };

  const totalClaims = claimsAudit.totalClaims;
  const liveVerifiedClaims = claimsAudit.liveVerifiedCount;
  const registryParityRatio = totalClaims > 0 ? round4(liveVerifiedClaims / totalClaims) : 1;
  const copyParityRatio =
    copyAudit.totalAssertions > 0
      ? round4(copyAudit.backedCount / copyAudit.totalAssertions)
      : 1;

  const denom = totalClaims + copyAudit.totalAssertions;
  const claimParityRatio =
    denom > 0 ? round4((liveVerifiedClaims + copyAudit.backedCount) / denom) : 1;

  const displayTarget = input.targetResolved
    ? path.relative(cwd, input.targetResolved).replace(/\\/g, '/') || path.basename(input.targetResolved)
    : filePath
      ? String(filePath).replace(/\\/g, '/')
      : null;
  const safeDisplayTarget =
    displayTarget && displayTarget.startsWith('..') ? path.basename(displayTarget) : displayTarget;

  const displayLedger = input.ledgerResolved
    ? path.relative(cwd, input.ledgerResolved).replace(/\\/g, '/') || path.basename(input.ledgerResolved)
    : STORYTELLER_FILE;
  const safeDisplayLedger =
    displayLedger && displayLedger.startsWith('..') ? path.basename(displayLedger) : displayLedger;

  const inboxResult = buildRainmakerInboxProposals({
    targetLabel: safeDisplayTarget || safeDisplayLedger,
    effectiveEnclave,
    persona: (ledger && ledger.persona) || 'nate',
    staleEvidence: claimsAudit.staleEvidence,
    campaignGateIssues: claimsAudit.campaignGateIssues,
    unbackedAssertions: copyAudit.unbackedAssertions,
    timestampIso: input.timestampIso,
  });

  const maxProposalLineBytes = inboxResult.proposals.reduce((max, p) => {
    const bytes = Buffer.byteLength(`${JSON.stringify(p)}\n`, 'utf8');
    return Math.max(max, bytes);
  }, 0);

  const secretHitTarget = hasTarget ? findSecret(rawContent, 'full') : null;
  const secretHitLedger = input.ledgerRaw ? findSecret(input.ledgerRaw, 'full') : null;
  const secretHit = secretHitTarget || secretHitLedger;

  const passed =
    claimsAudit.staleEvidence.length === 0 &&
    claimsAudit.campaignGateIssues.length === 0 &&
    copyAudit.unbackedAssertions.length === 0;

  const rawReport = {
    ok: true,
    engine: 'storyteller-claim-parity',
    target: safeDisplayTarget,
    format,
    ledgerPath: safeDisplayLedger,
    ledgerPresent: Boolean(ledger),
    enclave: effectiveEnclave,
    readOnly: true,
    truncated: false,
    claimParityRatio,
    claimsRegistry: {
      totalClaims,
      liveVerifiedCount: liveVerifiedClaims,
      unverifiedCount: claimsAudit.unverifiedCount,
      staleEvidenceCount: claimsAudit.staleEvidence.length,
      campaignGateIssueCount: claimsAudit.campaignGateIssues.length,
      registryParityRatio,
      claims: claimsAudit.claims,
    },
    copyAudit: {
      scanned: hasTarget,
      totalAssertions: copyAudit.totalAssertions,
      backedCount: copyAudit.backedCount,
      unbackedCount: copyAudit.unbackedCount,
      copyParityRatio,
      backedAssertions: copyAudit.backedAssertions,
    },
    staleEvidence: claimsAudit.staleEvidence,
    unverifiedClaims: claimsAudit.unverifiedClaims,
    campaignGateIssues: claimsAudit.campaignGateIssues,
    unbackedAssertions: copyAudit.unbackedAssertions,
    rainmakerInboxProposals: inboxResult.proposals,
    rainmakerInboxMeta: {
      readOnly: true,
      mutated: false,
      proposalCount: inboxResult.proposals.length,
      maxLineBytes: maxProposalLineBytes,
      lineByteLimit: MAX_JSONL_BYTES,
      lfOnly: true,
      compartmentBlocked: inboxResult.compartmentBlocked,
      ...(inboxResult.compartmentReason ? { compartmentReason: inboxResult.compartmentReason } : {}),
    },
    security: {
      secretDetectedInInput: Boolean(secretHit),
      secretKind: secretHit ? secretHit.kind : null,
      redactedSecrets: 0,
    },
    summary: {
      passed,
      claimParityRatio,
      registryParityRatio,
      copyParityRatio,
      totalClaims,
      liveVerifiedClaims,
      staleEvidenceCount: claimsAudit.staleEvidence.length,
      campaignGateIssueCount: claimsAudit.campaignGateIssues.length,
      unbackedAssertionsCount: copyAudit.unbackedAssertions.length,
      rainmakerProposalsCount: inboxResult.proposals.length,
    },
  };

  const scrubbed = scrubSecretsInValue(rawReport);
  scrubbed.value.security.redactedSecrets = scrubbed.redactedCount;
  return scrubbed.value;
}

/**
 * File-based verification entry point with fail-closed `lib/fs-safe.js` reads and
 * optional atomic full-report output (`--out` or `--write-full` to `.local/`).
 */
function verifyClaimParityFiles(options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const repoRoot = path.resolve(options.repoRoot || cwd);

  const ledgerInfo = resolveLedgerFile(options.ledger || null, cwd);

  let targetResolved = null;
  let targetContent;
  if (options.target) {
    targetResolved = resolveTargetFile(options.target, cwd);
    targetContent = readRegularFileBounded(targetResolved, MAX_TARGET_BYTES, 'target file');
  }

  const fullReport = verifyClaimParity({
    cwd,
    repoRoot,
    ledger: ledgerInfo.ledger,
    ledgerRaw: ledgerInfo.raw,
    ledgerResolved: ledgerInfo.resolved,
    filePath: options.target || null,
    targetResolved,
    content: targetContent,
    enclave: options.enclave,
    timestampIso: options.timestampIso,
  });

  let fullReportPath = null;
  if (options.out || options.writeFull) {
    let destResolved;
    if (options.out) {
      destResolved = resolveOutputFile(options.out, cwd);
    } else {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      destResolved = resolveOutputFile(path.join('.local', `claim-parity-report-${ts}.json`), cwd);
    }
    writeAtomicNoFollow(
      destResolved,
      `${JSON.stringify(fullReport, null, 2)}\n`,
      'claim-parity full report',
      0o600
    );
    const relOut = path.relative(cwd, destResolved).replace(/\\/g, '/');
    fullReportPath = relOut && !relOut.startsWith('..') ? relOut : path.basename(destResolved);
    fullReport.fullReportPath = fullReportPath;
  }

  const compact = compactParityReport(fullReport, options.maxBytes || MAX_OUTPUT_BYTES);
  return { compact, full: fullReport, fullReportPath };
}

function parseCliArgs(argv) {
  const opts = {
    target: null,
    ledger: null,
    enclave: false,
    out: null,
    writeFull: false,
    json: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--target' && i + 1 < argv.length) {
      opts.target = argv[++i];
    } else if (arg.startsWith('--target=')) {
      opts.target = arg.slice('--target='.length);
    } else if (arg === '--ledger' && i + 1 < argv.length) {
      opts.ledger = argv[++i];
    } else if (arg.startsWith('--ledger=')) {
      opts.ledger = arg.slice('--ledger='.length);
    } else if (arg === '--enclave') {
      opts.enclave = true;
    } else if (arg.startsWith('--enclave=')) {
      const val = arg.slice('--enclave='.length).trim().toLowerCase();
      opts.enclave = val || true;
    } else if (arg === '--out' && i + 1 < argv.length) {
      opts.out = argv[++i];
    } else if (arg.startsWith('--out=')) {
      opts.out = arg.slice('--out='.length);
    } else if (arg === '--write-full') {
      opts.writeFull = true;
    } else if (arg === '--json') {
      opts.json = true;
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
    'Usage: node engine/claim-parity.js [--target <path>] [--ledger <path>] [--enclave[=<id>]] [--out <path>] [--write-full] [--json] [-h|--help]',
    '',
    'Verifies .storyteller.json claimsRegistry shippedEvidence citations against the repository,',
    'flags unverified/stale claims in active/launched campaigns, scans target copy for unbacked',
    'quantitative/benchmark/superlative/regulated assertions lacking verified CLM-XX citations,',
    'and emits read-only censored < 4096-byte LF-only rainmakerInboxProposals. Compact stdout',
    'JSON is strictly <= 8192 bytes.',
  ].join('\n');
}

function formatHumanSummary(report) {
  const lines = [
    `StoryTeller Claim-Parity Verifier — target=${report.target || '(ledger-only)'} | ledger=${report.ledgerPath} | enclave=${report.enclave}`,
    `Parity: claimParityRatio=${report.claimParityRatio} (registry=${report.summary.registryParityRatio}, copy=${report.summary.copyParityRatio}) | Gate 2 passed=${report.summary.passed}`,
    `Claims: ${report.summary.liveVerifiedClaims}/${report.summary.totalClaims} live-verified | Stale evidence: ${report.summary.staleEvidenceCount} | Active-campaign issues: ${report.summary.campaignGateIssueCount}`,
    `Copy assertions: ${report.summary.unbackedAssertionsCount} unbacked | Read-only RainMaker inbox proposals: ${report.summary.rainmakerProposalsCount}`,
  ];
  if (report.fullReportPath) {
    lines.push(`Full report written to: ${report.fullReportPath}`);
  }
  return scrubSecretsInString(lines.join('\n')).text;
}

function main(argv = process.argv.slice(2), options = {}) {
  try {
    const opts = parseCliArgs(argv);
    if (opts.help || (!opts.target && !opts.ledger)) {
      process.stdout.write(`${usageText()}\n`);
      return opts.help ? 0 : 2;
    }

    const { compact } = verifyClaimParityFiles({
      cwd: options.cwd || process.cwd(),
      repoRoot: options.repoRoot || options.cwd || process.cwd(),
      target: opts.target,
      ledger: opts.ledger,
      enclave: opts.enclave,
      out: opts.out,
      writeFull: opts.writeFull,
      maxBytes: MAX_OUTPUT_BYTES - 1,
    });

    if (opts.json) {
      const serialized = JSON.stringify(compact);
      if (Buffer.byteLength(serialized, 'utf8') >= MAX_OUTPUT_BYTES) {
        const ultraCompact = compactParityReport(compact, MAX_OUTPUT_BYTES - 1);
        process.stdout.write(`${JSON.stringify(ultraCompact)}\n`);
      } else {
        process.stdout.write(`${serialized}\n`);
      }
    } else {
      process.stdout.write(`${formatHumanSummary(compact)}\n`);
    }
    return 0;
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 1;
    const safeMsg = scrubSecretsInString(err && err.message ? err.message : String(err)).text;
    process.stderr.write(`${safeMsg}\n`);
    return code;
  }
}

module.exports = {
  MAX_OUTPUT_BYTES,
  MAX_TARGET_BYTES,
  MAX_LEDGER_BYTES,
  ASSERTION_RULES,
  extractEvidenceCitations,
  verifyEvidenceCitation,
  verifyClaimsRegistry,
  prepareScannableCopy,
  scanCopyAssertions,
  buildCensoredInboxProposal,
  buildRainmakerInboxProposals,
  formatRainmakerInboxJsonl,
  compactParityReport,
  verifyClaimParity,
  verifyClaimParityFiles,
  parseCliArgs,
  main,
};

if (require.main === module) {
  process.exit(main());
}
