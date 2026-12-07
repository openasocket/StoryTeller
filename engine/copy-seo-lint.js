#!/usr/bin/env node
'use strict';
/**
 * Deterministic Copy, SEO & Structured-Data Audit Engine for StoryTeller (`engine/copy-seo-lint.js`).
 *
 * Integrates Crew Foundry's `copy_readability_slop_lint` WASM evaluator when `crew` is on
 * `PATH` (unless `--no-foundry` is set) with deterministic pure-JS parity fallback.
 *
 * Checks:
 *  1. Readability (Flesch-Kincaid grade level, Flesch reading ease, passive-voice ratio)
 *  2. Anti-slop / cliché banlist hits via `engine/datasets.js` (`storyteller-anti-slop-banlist`)
 *  3. Regulated copy lock (`INV-DC-10`) when `.storyteller.json` enclave is regulated or `--enclave`
 *  4. HTML OpenGraph (`og:*`) & Twitter Card (`twitter:*`) metadata validation
 *  5. JSON-LD (`application/ld+json`) syntax, `@context`, `@type`, and required-property checks
 *     against `schema-org-vocab` via `engine/datasets.js`
 *  6. Heading hierarchy audit (single H1, no skipped levels, no empty headings)
 *  7. Deterministic local relative file & `#anchor` broken-link check via `lib/fs-safe.js`
 *     (zero network by default; optional `--use-lychee` runs `lychee --offline --format json`)
 *  8. 5-Second Clarity & AEO Extractability Scorer (`scoreClarityAndAeo` — Gate 1 + AEO)
 *
 * Hard invariants:
 *  - Reuses `engine/datasets.js`, `lib/fs-safe.js`, `hooks/guard.js`, `hooks/ledger.js`, `hooks/tooling.js`.
 *  - `shell: false`, scrubbed child env, `O_NOFOLLOW` containment, zero hardcoded host paths.
 *  - Default stdout JSON strictly capped at `<= 8192` bytes; full reports write only via
 *    `--out <path>` or `--write-full` (`.local/copy-seo-report-<timestamp>.json`) with `writeAtomicNoFollow`.
 */

const path = require('path');
const { spawnSync } = require('child_process');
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
  scrubChildEnv,
  scrubSecretsInString,
  scrubSecretsInValue,
  loadOfflineDataset,
} = require('./datasets');
const { findSecret } = require('../hooks/guard');
const {
  STORYTELLER_FILE,
  RAINMAKER_INBOX_FILE,
  CREW_PEER_FILES,
  REGULATED_COPY_LOCK_RE,
  normalizeUnicode,
  decodeJsonEscapes,
} = require('../hooks/ledger');
const { REGULATED_ENCLAVES } = require('../hooks/memory');
const { findExecutableOnPath } = require('../hooks/tooling');

const MAX_OUTPUT_BYTES = MAX_DATASET_OUTPUT_BYTES; // 8192
const MAX_TARGET_BYTES = 2 * 1024 * 1024;
const MAX_META_FILE_BYTES = 512 * 1024;
const MAX_LINKED_FILES = 128;
const MAX_TOTAL_LINKED_BYTES = 16 * 1024 * 1024;
const MAX_FOUNDRY_INPUT_CHARS = 64 * 1024;
const FOUNDRY_TIMEOUT_MS = 5000;
const LYCHEE_TIMEOUT_MS = 10000;

const PROTECTED_STORE_BASENAMES = new Set(
  [STORYTELLER_FILE, RAINMAKER_INBOX_FILE, '.crew.json', ...Object.values(CREW_PEER_FILES)].map((f) =>
    String(f).toLowerCase()
  )
);

const CONTROL_CHAR_RE = /[\r\n\0]/;
const CMD_BATCH_EXT_RE = /\.(cmd|bat)$/i;

const REQUIRED_OG_TAGS = Object.freeze([
  'og:title',
  'og:description',
  'og:image',
  'og:url',
  'og:type',
]);

const REQUIRED_TWITTER_TAGS = Object.freeze([
  'twitter:card',
  'twitter:title',
  'twitter:description',
]);

const VALID_TWITTER_CARD_TYPES = new Set(['summary', 'summary_large_image', 'app', 'player']);

const APPROVED_REGULATED_PHRASE = 'Control Readiness & Pre-Assessment Evidence';

const IRREGULAR_PAST_PARTICIPLES = new Set([
  'awoken', 'beaten', 'become', 'begun', 'bent', 'bet', 'bitten', 'bled', 'blown', 'born',
  'borne', 'bought', 'bound', 'bred', 'broken', 'brought', 'broadcast', 'built', 'burnt',
  'burst', 'cast', 'caught', 'chosen', 'clung', 'cost', 'crept', 'cut', 'dealt', 'done',
  'drawn', 'dreamt', 'driven', 'drunk', 'dug', 'eaten', 'fallen', 'fed', 'felt', 'fled',
  'flown', 'forbidden', 'forgotten', 'forgiven', 'fought', 'found', 'frozen', 'given',
  'gone', 'gotten', 'ground', 'grown', 'held', 'hidden', 'hit', 'hung', 'hurt', 'kept',
  'knelt', 'known', 'laid', 'lain', 'learnt', 'led', 'left', 'lent', 'let', 'lit', 'lost',
  'made', 'meant', 'met', 'misled', 'misunderstood', 'offset', 'outgrown', 'overcome',
  'overdone', 'overdrawn', 'overheard', 'overridden', 'overseen', 'overtaken', 'overthrown',
  'paid', 'proven', 'put', 'quit', 'read', 'rebuilt', 'redone', 'remade', 'repaid', 'rerun',
  'reset', 'resold', 'retold', 'rewritten', 'ridden', 'risen', 'run', 'rung', 'said', 'seen',
  'sent', 'set', 'sewn', 'shaken', 'shed', 'shone', 'shook', 'shot', 'shown', 'shrunk',
  'shut', 'slain', 'slept', 'slid', 'slung', 'slit', 'smelt', 'sought', 'sown', 'spent',
  'spilt', 'spun', 'spit', 'split', 'spoilt', 'spoken', 'spread', 'sprung', 'stolen',
  'stood', 'struck', 'strung', 'stuck', 'stung', 'stunk', 'sung', 'sunk', 'swept',
  'swollen', 'sworn', 'swum', 'swung', 'taken', 'taught', 'thought', 'thrown', 'thrust',
  'told', 'torn', 'trod', 'trodden', 'undergone', 'understood', 'undertaken', 'undone',
  'unwound', 'upheld', 'upset', 'wed', 'wept', 'withdrawn', 'withheld', 'withstood',
  'woken', 'won', 'worn', 'wound', 'woven', 'wrung', 'written',
]);

const NON_PARTICIPLE_ED_WORDS = new Set([
  'bed', 'beloved', 'bled', 'bred', 'fed', 'hundred', 'indeed', 'led', 'naked', 'need',
  'red', 'sacred', 'seed', 'shed', 'sled', 'speed', 'wed', 'wicked',
]);

const PASSIVE_ADVERBS = new Set([
  'actively', 'already', 'also', 'always', 'automatically', 'commonly', 'completely',
  'consistently', 'continuously', 'currently', 'deterministically', 'directly', 'easily',
  'explicitly', 'fairly', 'fully', 'generally', 'hardly', 'immediately', 'implicitly',
  'just', 'locally', 'largely', 'mostly', 'never', 'not', 'often', 'only', 'partially',
  'properly', 'quickly', 'rarely', 'readily', 'safely', 'seldom', 'simply', 'still',
  'strictly', 'then', 'typically', 'usually', 'widely',
]);

const BE_AUXILIARIES = new Set(['am', 'is', 'are', 'was', 'were', 'be', 'been', 'being']);

const ENTITY_STOPWORDS = new Set([
  'about', 'above', 'after', 'again', 'against', 'also', 'always', 'among', 'another',
  'back', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'build',
  'built', 'could', 'does', 'doing', 'down', 'during', 'each', 'every', 'from', 'have',
  'having', 'here', 'into', 'just', 'like', 'make', 'more', 'most', 'much', 'must',
  'need', 'never', 'only', 'other', 'over', 'same', 'should', 'some', 'such', 'than',
  'that', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through',
  'under', 'until', 'very', 'want', 'were', 'what', 'when', 'where', 'which', 'while',
  'will', 'with', 'without', 'would', 'your', 'zero', 'every', 'ships', 'ship', 'using',
]);

const CONTRAST_SIGNAL_RE =
  /\b(?:instead of|rather than|replaces?|displaces?|unlike\s+[a-z]|versus|vs\.?|before\/after|eliminates?|cuts?\s+(?:feature[- ]soup|unverified|blind|manual|bloat)|zero\s+(?:feature[- ]soup|unshipped|vaporware|untracked|bloat|fluff|config|setup)|not\s+(?:another|just\s+a|a\s+generic))\b/i;

const BUYER_QUESTION_H2_RE =
  /^(?:how|what|why|when|which|who|where|can|does|do|is|are|should|compare|comparing|versus|vs\b)/i;

const HTML_ENTITY_MAP = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  hellip: '...',
  middot: '·',
};

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function round4(n) {
  return Math.round(Number(n) * 10000) / 10000;
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function decodeHtmlEntities(text) {
  return String(text || '').replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (full, ent) => {
    if (ent.startsWith('#x') || ent.startsWith('#X')) {
      const cp = parseInt(ent.slice(2), 16);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    if (ent.startsWith('#')) {
      const cp = parseInt(ent.slice(1), 10);
      return Number.isInteger(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
    }
    const lower = ent.toLowerCase();
    return Object.prototype.hasOwnProperty.call(HTML_ENTITY_MAP, lower) ? HTML_ENTITY_MAP[lower] : full;
  });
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

  assertNoAncestorSymlinks(resolved, 'audit target');
  const st = assertNotSymlinkIfExists(resolved, 'audit target');
  if (!st) {
    throw new Error(`Audit target not found: ${targetPath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Invalid audit target: must be a regular file (${targetPath})`);
  }
  return resolved;
}

function assertNotProtectedOutputPath(resolvedPath) {
  const norm = String(resolvedPath || '').replace(/\\/g, '/');
  const segments = norm.split('/').filter(Boolean).map((s) => s.toLowerCase());
  if (segments.includes('.ai-audit')) {
    throw new Error('Refusing --out write into immutable .ai-audit/ directory');
  }
  const base = path.basename(resolvedPath).toLowerCase();
  if (PROTECTED_STORE_BASENAMES.has(base)) {
    throw new Error(`Refusing --out write to protected Crew store: ${path.basename(resolvedPath)}`);
  }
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

function detectFormat(filePath, content = '') {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.html' || ext === '.htm' || ext === '.xhtml') return 'html';
  if (ext === '.md' || ext === '.markdown' || ext === '.mdx' || ext === '.txt') return 'markdown';
  const head = String(content || '').trim().slice(0, 256).toLowerCase();
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return 'html';
  return 'markdown';
}

function maskSpanPreservingNewlines(segment) {
  return segment.replace(/[^\n]/g, ' ');
}

/**
 * O(N) HTML comment replacer using `indexOf` (avoids O(N^2) backtracking on repeated unclosed `<!--`).
 */
function replaceHtmlCommentsLinear(rawText, replacer) {
  const src = String(rawText || '');
  if (!src.includes('<!--')) return src;
  let out = '';
  let pos = 0;
  const len = src.length;
  while (pos < len) {
    const start = src.indexOf('<!--', pos);
    if (start === -1) {
      out += src.slice(pos);
      break;
    }
    const end = src.indexOf('-->', start + 4);
    if (end === -1) {
      out += src.slice(pos);
      break;
    }
    out += src.slice(pos, start);
    const segment = src.slice(start, end + 3);
    out += typeof replacer === 'function' ? replacer(segment) : String(replacer);
    pos = end + 3;
  }
  return out;
}

/**
 * O(N) HTML tag-block scanner using `indexOf` (avoids O(N^2) backtracking on repeated unclosed tags
 * like `<script><script>...` or `<h1><h1>...`).
 */
function scanHtmlTagBlocksLinear(rawText, tagNames) {
  const src = String(rawText || '');
  const lower = src.toLowerCase();
  const tagSet = new Set(tagNames.map((t) => String(t).toLowerCase()));
  const blocks = [];
  const len = src.length;
  let i = 0;

  while (i < len) {
    const lt = lower.indexOf('<', i);
    if (lt === -1) break;
    let p = lt + 1;
    while (p < len && /[a-z0-9]/.test(lower[p])) p += 1;
    const tag = lower.slice(lt + 1, p);
    if (!tagSet.has(tag) || (p < len && !/[\s/>]/.test(lower[p]))) {
      i = lt + 1;
      continue;
    }
    const gt = lower.indexOf('>', p);
    if (gt === -1) break;
    const closeNeedle = `</${tag}`;
    let searchClose = gt + 1;
    let closeStart = -1;
    let closeEnd = -1;
    while (searchClose < len) {
      const cIdx = lower.indexOf(closeNeedle, searchClose);
      if (cIdx === -1) break;
      let cp = cIdx + closeNeedle.length;
      while (cp < len && /[ \t\r\n]/.test(lower[cp])) cp += 1;
      if (cp < len && lower[cp] === '>') {
        closeStart = cIdx;
        closeEnd = cp + 1;
        break;
      }
      searchClose = cIdx + closeNeedle.length;
    }
    if (closeStart === -1) {
      // No closing tag for this tag name anywhere in remaining text; remove from set to keep O(N)
      tagSet.delete(tag);
      if (tagSet.size === 0) break;
      i = gt + 1;
      continue;
    }
    blocks.push({
      tag,
      start: lt,
      end: closeEnd,
      attrText: src.slice(p, gt),
      inner: src.slice(gt + 1, closeStart),
    });
    i = closeEnd;
  }

  return blocks;
}

function replaceHtmlTagBlocksLinear(rawText, tagNames, replacer) {
  const src = String(rawText || '');
  const blocks = scanHtmlTagBlocksLinear(src, tagNames);
  if (blocks.length === 0) return src;
  let out = '';
  let pos = 0;
  for (const blk of blocks) {
    out += src.slice(pos, blk.start);
    const segment = src.slice(blk.start, blk.end);
    out += typeof replacer === 'function' ? replacer(segment, blk) : String(replacer);
    pos = blk.end;
  }
  out += src.slice(pos);
  return out;
}

/**
 * Replaces fenced code blocks (Markdown) or script/style/comment/svg blocks (HTML)
 * with same-length spaces while preserving newlines so line/column offsets remain exact.
 */
function maskNonProseBlocks(rawText, format) {
  const src = String(rawText || '');
  if (format === 'html') {
    const noComments = replaceHtmlCommentsLinear(src, maskSpanPreservingNewlines);
    return replaceHtmlTagBlocksLinear(
      noComments,
      ['script', 'style', 'noscript', 'svg'],
      maskSpanPreservingNewlines
    );
  }

  // Markdown: mask fenced code blocks (``` or ~~~) and HTML comments/scripts
  const lines = src.split('\n');
  let fenceChar = null;
  let fenceLen = 0;
  const maskedLines = lines.map((line) => {
    const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
    if (!fenceChar) {
      if (m) {
        fenceChar = m[1][0];
        fenceLen = m[1].length;
        return ' '.repeat(line.length);
      }
      return line;
    }
    const closeRe = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
    if (closeRe.test(line)) {
      fenceChar = null;
      fenceLen = 0;
    }
    return ' '.repeat(line.length);
  });

  const noComments = replaceHtmlCommentsLinear(maskedLines.join('\n'), maskSpanPreservingNewlines);
  return replaceHtmlTagBlocksLinear(noComments, ['script', 'style'], maskSpanPreservingNewlines);
}

function stripTagsToText(htmlFragment) {
  return decodeHtmlEntities(
    String(htmlFragment || '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(?:p|div|li|tr|h[1-6]|section|article|header|footer|blockquote)>/gi, '\n')
      .replace(/<[^<>]+>/g, ' ')
  );
}

/**
 * Extract readable prose text from Markdown or HTML for readability & passive-voice metrics.
 */
function extractPlainProse(rawText, format, preMasked = null) {
  const masked = typeof preMasked === 'string' ? preMasked : maskNonProseBlocks(rawText, format);
  if (format === 'html') {
    const withoutHead = replaceHtmlTagBlocksLinear(masked, ['head'], ' ');
    return stripTagsToText(withoutHead)
      .replace(/[ \t]+/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // Markdown prose cleanup
  let text = masked
    // Remove HTML picture/img/source/br tags while keeping inner text of other tags
    .replace(/<(?:picture|img|source)\b[^<>]*>/gi, ' ')
    .replace(/<\/picture>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^<>]+>/g, ' ')
    // Images & links (strictly O(N): forbid nested `[` inside label and `(` inside target)
    .replace(/!\[([^\[\]]*)\]\([^()\n]*\)/g, ' ')
    .replace(/\[([^\[\]]+)\]\([^()\n]*\)/g, '$1')
    .replace(/^[ \t]*\[[^\[\]]+\]:[ \t]+\S+.*$/gm, '')
    // Table separator rows & horizontal rules (horizontal whitespace only to prevent quadratic backtracking)
    .replace(/^[ \t]*(?:\|[ \t]*)?:?-{1,}:?[ \t]*(?:\|[ \t]*:?-{1,}:?[ \t]*)+\|?[ \t]*$/gm, '')
    .replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, '')
    // Inline code backticks (keep words inside backticks stripped or plain? Strip backtick delimiters)
    .replace(/`([^`\n]+)`/g, '$1')
    // Heading / blockquote / list markers
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]{0,3}>[ \t]?/gm, '')
    .replace(/^[ \t]*[-*+][ \t]+/gm, '')
    .replace(/^[ \t]*\d+\.[ \t]+/gm, '')
    // Emphasis & table pipes
    .replace(/[*_~]+/g, '')
    .replace(/\|/g, ' ');

  text = decodeHtmlEntities(text);
  return text
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function countSyllables(rawWord) {
  const w = String(rawWord || '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;

  let stem = w;
  // Silent -gue / -que endings (unique, technique, league, dialogue)
  stem = stem.replace(/([gq])ues?$/, '$1');

  // Strip silent -ed (except after t, d, or syllabic consonant+l like enabled/handled)
  if (/(?:[^td])ed$/.test(stem) && !/(?:[^aeiouyl])led$/.test(stem)) {
    stem = stem.slice(0, -2);
  } else if (
    // Keep syllabic -es after sibilants (s, x, z, ch, sh, soft c/g) and consonant+l (tables/articles)
    /(?:[^sxzgc])(?<!ch|sh)es$/.test(stem) &&
    !/(?:[^aeiouyl])les$/.test(stem)
  ) {
    stem = stem.slice(0, -2);
  } else if (stem.endsWith('e') && !/(?:[^aeiouy])le$/.test(stem) && !stem.endsWith('ee')) {
    stem = stem.slice(0, -1);
  }

  // Strip silent interior 'e' before consonant-initial suffixes (-ly, -ment(s), -ness, -ful, -less)
  stem = stem.replace(/([bcdfghjklmnpqrstvwxz])e(?=(?:ly|ment|ments|ness|ful|less)$)/g, (m, c, offset, s) => {
    const before = s.slice(0, offset);
    if (!/[aeiouy]/.test(before)) return m;
    if (c === 'l' && offset > 0 && !/[aeiouy]/.test(s[offset - 1])) return m;
    return c;
  });

  const groups = stem.match(/[aeiouy]+/g);
  let count = groups ? groups.length : 0;

  // Account for vowel hiatus pairs pronounced as two syllables (NIST/CMU calibration)
  const hiatusPatterns = [
    /(?<![cts])ia/g,
    /(?<![gnlv])(?!(?<=[ctsx])io[nu])io/g,
    /(?<![qg])ua/g,
    /(?<![qg])uo/g,
    /(?<!p)eo/g,
    /(?:crea|reac|idea|area|linear|nuclear|scien|clien|quiet|diet|orient|societ|variet|hierarch)/g,
  ];
  for (const re of hiatusPatterns) {
    const matches = stem.match(re);
    if (matches) count += matches.length;
  }

  // Syllabic -ism(s) and -thm(s) (mechanism, algorithm, rhythm)
  if (/[bcdfghjklmnpqrstvwxz]isms?$|thms?$/.test(w)) {
    count += 1;
  }

  if (count <= 0) count = 1;
  return count;
}

function extractWords(text) {
  const matches = String(text || '').match(/[A-Za-z]+(?:['’-][A-Za-z]+)*/g);
  return matches || [];
}

function splitSentences(prose) {
  const protectedText = String(prose || '').replace(
    /\b(e\.g|i\.e|vs|Dr|Mr|Mrs|Ms|Prof|Inc|Ltd|Jr|Sr|etc|U\.S|U\.K|Sec|Rev|No|Fig|Dept|Gov|Vol|St|Jan|Feb|Mar|Apr|Aug|Sept|Oct|Nov|Dec)\./gi,
    '$1<DOT>'
  );

  const sentences = [];
  for (const rawLine of protectedText.split(/\n+/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const chunks = line.split(/(?<=[.!?])\s+/);
    for (const chunk of chunks) {
      const restored = chunk.replace(/<DOT>/g, '.').trim();
      if (extractWords(restored).length > 0) {
        sentences.push(restored);
      }
    }
  }
  return sentences;
}

function isPassiveSentence(sentence) {
  const tokens = String(sentence || '')
    .toLowerCase()
    .match(/[a-z]+(?:-[a-z]+)*/g);
  if (!tokens || tokens.length < 2) return false;

  for (let i = 0; i < tokens.length - 1; i += 1) {
    if (!BE_AUXILIARIES.has(tokens[i])) continue;
    let j = i + 1;
    let advCount = 0;
    while (j < tokens.length && advCount < 2 && PASSIVE_ADVERBS.has(tokens[j])) {
      j += 1;
      advCount += 1;
    }
    if (j >= tokens.length) continue;
    const candidate = tokens[j];
    const tail = candidate.includes('-') ? candidate.split('-').pop() : candidate;
    if (IRREGULAR_PAST_PARTICIPLES.has(tail)) {
      return true;
    }
    if (tail.length >= 4 && tail.endsWith('ed') && !NON_PARTICIPLE_ED_WORDS.has(tail)) {
      return true;
    }
  }
  return false;
}

/**
 * Deterministic Flesch-Kincaid grade level, Flesch reading ease, and passive-voice ratio.
 */
function computeReadability(proseText) {
  const sentences = splitSentences(proseText);
  const words = extractWords(proseText);
  const wordCount = words.length;
  const sentenceCount = wordCount > 0 ? Math.max(1, sentences.length) : 0;

  let syllableCount = 0;
  for (const w of words) {
    syllableCount += countSyllables(w);
  }

  let passiveSentenceCount = 0;
  for (const s of sentences) {
    if (isPassiveSentence(s)) passiveSentenceCount += 1;
  }

  if (wordCount === 0) {
    return {
      wordCount: 0,
      sentenceCount: 0,
      syllableCount: 0,
      wordsPerSentence: 0,
      syllablesPerWord: 0,
      fleschKincaidGrade: 0,
      fleschReadingEase: 0,
      passiveSentenceCount: 0,
      passiveVoiceRatio: 0,
      passivePercent: 0,
    };
  }

  const wordsPerSentence = wordCount / sentenceCount;
  const syllablesPerWord = syllableCount / wordCount;
  const rawEase = 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
  const rawGrade = 0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59;
  const passiveVoiceRatio = sentenceCount > 0 ? passiveSentenceCount / sentenceCount : 0;

  return {
    wordCount,
    sentenceCount,
    syllableCount,
    wordsPerSentence: round2(wordsPerSentence),
    syllablesPerWord: round2(syllablesPerWord),
    fleschKincaidGrade: round2(Math.max(0, rawGrade)),
    fleschReadingEase: round2(Math.max(0, Math.min(100, rawEase))),
    passiveSentenceCount,
    passiveVoiceRatio: round4(passiveVoiceRatio),
    passivePercent: round2(passiveVoiceRatio * 100),
  };
}

/**
 * Detect anti-slop / cliché banlist hits using entries loaded from `engine/datasets.js`.
 */
function detectSlopHits(maskedText, banlistEntries) {
  const text = String(maskedText || '');
  const entries = Array.isArray(banlistEntries) ? banlistEntries : [];
  const hits = [];
  const lineStarts = createLineIndex(text);

  for (const entry of entries) {
    if (!entry || typeof entry.phrase !== 'string' || !entry.phrase.trim()) continue;
    const phrase = entry.phrase.trim();
    const patternBody = escapeRegExp(phrase).replace(/\s+/g, '\\s+');
    const re = new RegExp(`(?<![A-Za-z0-9])(${patternBody})(?![A-Za-z0-9])`, 'gi');
    let m;
    while ((m = re.exec(text)) !== null) {
      const start = m.index;
      const matched = m[1];
      const end = start + matched.length;
      const loc = lineAndColAt(text, start, lineStarts);
      hits.push({
        phrase,
        matched,
        category: String(entry.category || 'ai-slop'),
        cut: String(entry.cut || 'cut or replace with concrete proof'),
        start,
        end,
        line: loc.line,
        column: loc.column,
      });
    }
  }

  hits.sort((a, b) => a.start - b.start || a.phrase.localeCompare(b.phrase));
  return hits;
}

/**
 * Optional Crew Foundry `copy_readability_slop_lint` invocation with `shell: false`,
 * scrubbed child env, and bounded timeout. Returns `null` when unavailable or failed.
 */
function invokeCrewFoundryLint(proseText, options = {}) {
  if (options.noFoundry) {
    return { used: false, mode: 'local-fallback', reason: 'disabled-by-flag', payload: null };
  }
  const env = options.env || process.env;
  const crewBin = findExecutableOnPath('crew', env);
  if (!crewBin) {
    return { used: false, mode: 'local-fallback', reason: 'crew-not-on-path', payload: null };
  }
  if (CONTROL_CHAR_RE.test(crewBin) || CMD_BATCH_EXT_RE.test(crewBin)) {
    return { used: false, mode: 'local-fallback', reason: 'unsafe-crew-binary', payload: null };
  }

  const maxChars =
    process.platform === 'win32' ? Math.min(MAX_FOUNDRY_INPUT_CHARS, 24 * 1024) : MAX_FOUNDRY_INPUT_CHARS;
  const safeProse = scrubSecretsInString(String(proseText || '').slice(0, maxChars)).text;
  const inputPayload = JSON.stringify({
    text: safeProse,
    format: options.format || 'markdown',
    enclave: Boolean(options.enclave),
  });

  const res = spawnSync(
    crewBin,
    ['tool', 'run', 'copy_readability_slop_lint', '--input-json', inputPayload],
    {
      shell: false,
      env: scrubChildEnv(env, { enclave: Boolean(options.enclave) }),
      timeout: FOUNDRY_TIMEOUT_MS,
      maxBuffer: 1024 * 1024,
      encoding: 'utf8',
      windowsHide: true,
    }
  );

  if (res.error || res.status !== 0 || !res.stdout || !res.stdout.trim()) {
    return {
      used: false,
      mode: 'local-fallback',
      reason: res.error ? res.error.code || 'spawn-error' : `exit-${res.status}`,
      payload: null,
    };
  }

  try {
    const parsed = parseJsonPlainObject(res.stdout.trim(), 'crew foundry copy_readability_slop_lint');
    const inner =
      parsed.result && typeof parsed.result === 'object' && !Array.isArray(parsed.result)
        ? parsed.result
        : parsed.output && typeof parsed.output === 'object' && !Array.isArray(parsed.output)
          ? parsed.output
          : parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data)
            ? parsed.data
            : parsed;
    return {
      used: true,
      mode: 'crew-foundry',
      reason: 'ok',
      payload: inner,
    };
  } catch {
    return { used: false, mode: 'local-fallback', reason: 'invalid-foundry-json', payload: null };
  }
}

function mergeFoundryMetrics(localReadability, localSlopHits, foundryResult) {
  const readability = { ...localReadability };
  const slopHits = localSlopHits.slice();
  if (!foundryResult || !foundryResult.used || !foundryResult.payload) {
    return { readability, slopHits };
  }

  const p = foundryResult.payload;
  const m = p.metrics && typeof p.metrics === 'object' ? p.metrics : p;

  const fk = m.fleschKincaidGrade ?? m.flesch_kincaid_grade ?? m.fkGrade ?? m.gradeLevel;
  if (typeof fk === 'number' && Number.isFinite(fk)) {
    readability.fleschKincaidGrade = round2(Math.max(0, fk));
  }
  const ease = m.fleschReadingEase ?? m.flesch_reading_ease ?? m.readingEase;
  if (typeof ease === 'number' && Number.isFinite(ease)) {
    readability.fleschReadingEase = round2(Math.max(0, Math.min(100, ease)));
  }
  let passiveOverridden = false;
  const passive = m.passiveVoiceRatio ?? m.passive_voice_ratio ?? m.passiveRatio;
  if (typeof passive === 'number' && Number.isFinite(passive)) {
    readability.passiveVoiceRatio = round4(Math.max(0, Math.min(1, passive)));
    readability.passivePercent = round2(readability.passiveVoiceRatio * 100);
    passiveOverridden = true;
  }
  let countsOverridden = false;
  const wc = m.wordCount ?? m.word_count;
  if (Number.isInteger(wc) && wc >= 0) {
    readability.wordCount = wc;
    countsOverridden = true;
  }
  const sc = m.sentenceCount ?? m.sentence_count;
  if (Number.isInteger(sc) && sc >= 0) {
    readability.sentenceCount = sc;
    countsOverridden = true;
  }
  const syc = m.syllableCount ?? m.syllable_count;
  if (Number.isInteger(syc) && syc >= 0) {
    readability.syllableCount = syc;
    countsOverridden = true;
  }
  const psc = m.passiveSentenceCount ?? m.passive_sentence_count;
  if (Number.isInteger(psc) && psc >= 0) {
    readability.passiveSentenceCount = psc;
  } else if (passiveOverridden || countsOverridden) {
    readability.passiveSentenceCount = Math.round(
      (readability.passiveVoiceRatio || 0) * (readability.sentenceCount || 0)
    );
  }
  if (countsOverridden) {
    const wps = readability.sentenceCount > 0 ? readability.wordCount / readability.sentenceCount : 0;
    const spw = readability.wordCount > 0 ? readability.syllableCount / readability.wordCount : 0;
    readability.wordsPerSentence = round2(wps);
    readability.syllablesPerWord = round2(spw);
    if (readability.wordCount > 0) {
      if (!(typeof fk === 'number' && Number.isFinite(fk))) {
        readability.fleschKincaidGrade = round2(Math.max(0, 0.39 * wps + 11.8 * spw - 15.59));
      }
      if (!(typeof ease === 'number' && Number.isFinite(ease))) {
        readability.fleschReadingEase = round2(
          Math.max(0, Math.min(100, 206.835 - 1.015 * wps - 84.6 * spw))
        );
      }
    }
  }

  const rawHits = p.slopHits || p.slop_hits || p.clicheHits || p.hits || p.matches;
  if (Array.isArray(rawHits)) {
    // Local hits are indexed in `masked` coordinates while Foundry runs on extracted `prose`,
    // so reconcile shared phrases by count rather than assuming identical character offsets.
    const remainingLocalByPhrase = new Map();
    for (const h of slopHits) {
      const k = String(h.phrase || '').toLowerCase();
      remainingLocalByPhrase.set(k, (remainingLocalByPhrase.get(k) || 0) + 1);
    }
    const seenFoundryKeys = new Set();

    for (const item of rawHits) {
      if (typeof item === 'string' && item.trim()) {
        const phrase = item.trim();
        const lower = phrase.toLowerCase();
        const foundryKey = `${lower}@-1`;
        if (seenFoundryKeys.has(foundryKey)) continue;
        seenFoundryKeys.add(foundryKey);
        const localRem = remainingLocalByPhrase.get(lower) || 0;
        if (localRem > 0) {
          remainingLocalByPhrase.set(lower, localRem - 1);
          continue;
        }
        slopHits.push({
          phrase,
          matched: phrase,
          category: 'foundry-slop',
          cut: 'cut or replace with concrete proof',
          start: -1,
          end: -1,
          line: 0,
          column: 0,
          source: 'crew-foundry',
        });
      } else if (item && typeof item === 'object') {
        const phrase = String(item.phrase || item.term || item.matched || '').trim();
        if (!phrase) continue;
        const lower = phrase.toLowerCase();
        const start = Number.isInteger(item.start) ? item.start : Number.isInteger(item.index) ? item.index : -1;
        const foundryKey = `${lower}@${start}`;
        if (seenFoundryKeys.has(foundryKey)) continue;
        seenFoundryKeys.add(foundryKey);
        const localRem = remainingLocalByPhrase.get(lower) || 0;
        if (localRem > 0) {
          remainingLocalByPhrase.set(lower, localRem - 1);
          continue;
        }
        slopHits.push({
          phrase,
          matched: String(item.matched || phrase),
          category: String(item.category || 'foundry-slop'),
          cut: String(item.cut || item.suggestion || 'cut or replace with concrete proof'),
          start,
          end: Number.isInteger(item.end) ? item.end : start >= 0 ? start + phrase.length : -1,
          line: Number.isInteger(item.line) ? item.line : 0,
          column: Number.isInteger(item.column) ? item.column : 0,
          source: 'crew-foundry',
        });
      }
    }

    slopHits.sort((a, b) => {
      const aNeg = a.start < 0;
      const bNeg = b.start < 0;
      if (aNeg !== bNeg) return aNeg ? 1 : -1;
      if (a.start !== b.start) return a.start - b.start;
      return String(a.phrase || '').localeCompare(String(b.phrase || ''));
    });
  }

  return { readability, slopHits };
}

/**
 * Regulated Copy Lock (`INV-DC-10`) audit reusing `REGULATED_COPY_LOCK_RE` from `hooks/ledger.js`.
 */
function checkRegulatedCopyLockContent(maskedText, options = {}) {
  const enclave = String(options.enclave || 'commercial').trim().toLowerCase();
  const enforced = Boolean(options.forceEnclave) || REGULATED_ENCLAVES.includes(enclave);
  const approvedPhrase = String(options.approvedPhrase || APPROVED_REGULATED_PHRASE);

  if (!enforced) {
    return {
      enforced: false,
      enclave,
      approvedPhrase,
      passed: true,
      violations: [],
    };
  }

  const text = String(maskedText || '');
  const globalRe = new RegExp(REGULATED_COPY_LOCK_RE.source, 'gi');
  const violations = [];
  const seenSpans = new Set();
  const lineStarts = createLineIndex(text);

  let m;
  while ((m = globalRe.exec(text)) !== null) {
    const start = m.index;
    const matched = m[0];
    const loc = lineAndColAt(text, start, lineStarts);
    const key = `${start}:${matched.toLowerCase()}`;
    if (!seenSpans.has(key)) {
      seenSpans.add(key);
      violations.push({
        rule: 'INV-DC-10',
        match: matched,
        start,
        end: start + matched.length,
        line: loc.line,
        column: loc.column,
        recommendation: approvedPhrase,
      });
    }
  }

  // Defense-in-depth: also check Unicode/JSON-escape normalized text if raw found nothing
  const norm = normalizeUnicode(decodeJsonEscapes(text));
  if (violations.length === 0 && norm !== text) {
    const normRe = new RegExp(REGULATED_COPY_LOCK_RE.source, 'gi');
    while ((m = normRe.exec(norm)) !== null) {
      violations.push({
        rule: 'INV-DC-10',
        match: m[0],
        start: m.index,
        end: m.index + m[0].length,
        line: 1,
        column: 1,
        recommendation: approvedPhrase,
      });
    }
  }

  return {
    enforced: true,
    enclave: REGULATED_ENCLAVES.includes(enclave) ? enclave : 'regulated',
    approvedPhrase,
    passed: violations.length === 0,
    violations,
  };
}

function parseHtmlAttributes(attrText) {
  const attrs = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*(?:=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(String(attrText || ''))) !== null) {
    const name = m[1].toLowerCase();
    const val = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
    attrs[name] = decodeHtmlEntities(val).trim();
  }
  return attrs;
}

/**
 * OpenGraph & Twitter Card metadata validation on HTML targets.
 */
function auditSocialMeta(rawText, format) {
  if (format !== 'html') {
    return {
      applicable: false,
      skippedReason: 'markdown-target',
      openGraph: { present: [], missing: [], values: {}, passed: true },
      twitterCard: { present: [], missing: [], values: {}, warnings: [], passed: true },
      passed: true,
    };
  }

  const text = replaceHtmlCommentsLinear(String(rawText || ''), ' ');
  const metaMap = new Map();
  const metaRe = /<meta\b([^<>]*)>/gi;
  let m;
  while ((m = metaRe.exec(text)) !== null) {
    const attrs = parseHtmlAttributes(m[1]);
    const key = (attrs.property || attrs.name || '').toLowerCase();
    const val = typeof attrs.content === 'string' ? attrs.content.trim() : '';
    if (key && val) {
      metaMap.set(key, val);
    }
  }

  const ogPresent = [];
  const ogMissing = [];
  const ogValues = {};
  for (const tag of REQUIRED_OG_TAGS) {
    if (metaMap.has(tag)) {
      ogPresent.push(tag);
      ogValues[tag] = metaMap.get(tag);
    } else {
      ogMissing.push(tag);
    }
  }

  const twPresent = [];
  const twMissing = [];
  const twValues = {};
  const twWarnings = [];
  for (const tag of REQUIRED_TWITTER_TAGS) {
    if (metaMap.has(tag)) {
      twPresent.push(tag);
      twValues[tag] = metaMap.get(tag);
    } else {
      twMissing.push(tag);
    }
  }

  if (twValues['twitter:card'] && !VALID_TWITTER_CARD_TYPES.has(twValues['twitter:card'].toLowerCase())) {
    twWarnings.push(`Unrecognized twitter:card value "${truncateUtf8String(twValues['twitter:card'], 64)}"`);
  }

  const ogPassed = ogMissing.length === 0;
  const twPassed = twMissing.length === 0;

  return {
    applicable: true,
    openGraph: {
      present: ogPresent,
      missing: ogMissing,
      values: ogValues,
      passed: ogPassed,
    },
    twitterCard: {
      present: twPresent,
      missing: twMissing,
      values: twValues,
      warnings: twWarnings,
      passed: twPassed,
    },
    passed: ogPassed && twPassed,
  };
}

function isValidSchemaContext(ctx, validContexts) {
  const validSet = new Set(
    (Array.isArray(validContexts) ? validContexts : ['https://schema.org', 'http://schema.org']).map(
      (c) => String(c).toLowerCase().replace(/(?<!\/)\/+$/, '')
    )
  );
  const checkOne = (val) => {
    if (typeof val === 'string') {
      return validSet.has(val.trim().toLowerCase().replace(/(?<!\/)\/+$/, ''));
    }
    if (val && typeof val === 'object' && !Array.isArray(val) && typeof val['@vocab'] === 'string') {
      return validSet.has(val['@vocab'].trim().toLowerCase().replace(/(?<!\/)\/+$/, ''));
    }
    return false;
  };
  if (Array.isArray(ctx)) return ctx.some(checkOne);
  return checkOne(ctx);
}

function hasNonEmptyProperty(obj, prop) {
  if (!obj || typeof obj !== 'object') return false;
  if (!Object.prototype.hasOwnProperty.call(obj, prop)) return false;
  const val = obj[prop];
  if (val === null || val === undefined) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

function maskMarkdownFencedOnly(rawText) {
  const lines = String(rawText || '').split('\n');
  let fenceChar = null;
  let fenceLen = 0;
  return lines
    .map((line) => {
      const m = line.match(/^\s{0,3}(`{3,}|~{3,})/);
      if (!fenceChar) {
        if (m) {
          fenceChar = m[1][0];
          fenceLen = m[1].length;
          return ' '.repeat(line.length);
        }
        return line;
      }
      const closeRe = new RegExp(`^\\s{0,3}${fenceChar}{${fenceLen},}\\s*$`);
      if (closeRe.test(line)) {
        fenceChar = null;
        fenceLen = 0;
      }
      return ' '.repeat(line.length);
    })
    .join('\n');
}

/**
 * JSON-LD (`<script type="application/ld+json">`) syntax, `@context`, `@type`,
 * `@graph` container, and Schema.org required-property validation via `schema-org-vocab`.
 */
function auditJsonLd(rawText, schemaVocab, format = 'html') {
  const baseText = format === 'markdown' ? maskMarkdownFencedOnly(rawText) : String(rawText || '');
  const text = replaceHtmlCommentsLinear(baseText, maskSpanPreservingNewlines);
  const lineStarts = createLineIndex(text);
  const validContexts =
    schemaVocab && Array.isArray(schemaVocab.validContexts)
      ? schemaVocab.validContexts
      : ['https://schema.org', 'http://schema.org'];
  const typesMap =
    schemaVocab && schemaVocab.types && typeof schemaVocab.types === 'object' ? schemaVocab.types : {};
  const typesLowerMap = new Map();
  for (const [name, spec] of Object.entries(typesMap)) {
    typesLowerMap.set(name.toLowerCase(), { name, spec });
  }

  const scriptBlocks = scanHtmlTagBlocksLinear(text, ['script']);
  const blocks = [];
  const errors = [];
  const warnings = [];
  let blockIndex = 0;

  for (const sb of scriptBlocks) {
    const attrs = parseHtmlAttributes(sb.attrText);
    const typeAttr = String(attrs.type || '').toLowerCase().split(';')[0].trim();
    if (typeAttr !== 'application/ld+json') continue;

    const loc = lineAndColAt(text, sb.start, lineStarts);
    const rawJson = sb.inner.trim();
    const blockEntry = {
      index: blockIndex,
      line: loc.line,
      validSyntax: false,
      types: [],
      errors: [],
      warnings: [],
    };
    blockIndex += 1;

    if (!rawJson) {
      const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) is empty`;
      blockEntry.errors.push(msg);
      errors.push({ block: blockEntry.index, line: loc.line, kind: 'syntax', message: msg });
      blocks.push(blockEntry);
      continue;
    }

    let parsed;
    try {
      parsed = JSON.parse(rawJson);
      blockEntry.validSyntax = true;
    } catch (err) {
      const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) invalid JSON: ${err.message}`;
      blockEntry.errors.push(msg);
      errors.push({ block: blockEntry.index, line: loc.line, kind: 'syntax', message: msg });
      blocks.push(blockEntry);
      continue;
    }

    const rootNodes = Array.isArray(parsed) ? parsed : [parsed];
    for (const rootNode of rootNodes) {
      if (!rootNode || typeof rootNode !== 'object' || Array.isArray(rootNode)) {
        const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) node must be a JSON object`;
        blockEntry.errors.push(msg);
        errors.push({ block: blockEntry.index, line: loc.line, kind: 'schema', message: msg });
        continue;
      }

      if (!hasNonEmptyProperty(rootNode, '@context')) {
        const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) missing @context`;
        blockEntry.errors.push(msg);
        errors.push({ block: blockEntry.index, line: loc.line, kind: 'context', message: msg });
      } else if (!isValidSchemaContext(rootNode['@context'], validContexts)) {
        const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) invalid @context (expected Schema.org)`;
        blockEntry.errors.push(msg);
        errors.push({ block: blockEntry.index, line: loc.line, kind: 'context', message: msg });
      }

      let nodesToValidate;
      const hasGraph = Object.prototype.hasOwnProperty.call(rootNode, '@graph');
      if (hasGraph) {
        const graphVal = rootNode['@graph'];
        if (Array.isArray(graphVal)) {
          if (graphVal.length === 0) {
            const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) @graph is empty`;
            blockEntry.errors.push(msg);
            errors.push({ block: blockEntry.index, line: loc.line, kind: 'schema', message: msg });
            continue;
          }
          nodesToValidate = graphVal;
        } else if (graphVal && typeof graphVal === 'object') {
          nodesToValidate = [graphVal];
        } else {
          const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) @graph must be an array or object`;
          blockEntry.errors.push(msg);
          errors.push({ block: blockEntry.index, line: loc.line, kind: 'schema', message: msg });
          continue;
        }
      } else {
        nodesToValidate = [rootNode];
      }

      for (const node of nodesToValidate) {
        if (!node || typeof node !== 'object' || Array.isArray(node)) {
          const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) @graph entry must be a JSON object`;
          blockEntry.errors.push(msg);
          errors.push({ block: blockEntry.index, line: loc.line, kind: 'schema', message: msg });
          continue;
        }
        if (
          hasGraph &&
          hasNonEmptyProperty(node, '@context') &&
          !isValidSchemaContext(node['@context'], validContexts)
        ) {
          const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) @graph node has invalid @context (expected Schema.org)`;
          blockEntry.errors.push(msg);
          errors.push({ block: blockEntry.index, line: loc.line, kind: 'context', message: msg });
        }
        const rawType = node['@type'];
        const nodeTypes = Array.isArray(rawType)
          ? rawType.map((t) => String(t || '').trim()).filter(Boolean)
          : typeof rawType === 'string' && rawType.trim()
            ? [rawType.trim()]
            : [];

        if (nodeTypes.length === 0) {
          const msg = `JSON-LD block #${blockEntry.index} (line ${loc.line}) missing @type`;
          blockEntry.errors.push(msg);
          errors.push({ block: blockEntry.index, line: loc.line, kind: 'type', message: msg });
          continue;
        }

        for (const tName of nodeTypes) {
          blockEntry.types.push(tName);
          let spec = typesMap[tName];
          if (!spec) {
            const ciMatch = typesLowerMap.get(tName.toLowerCase());
            if (ciMatch) {
              spec = ciMatch.spec;
              const wmsg = `JSON-LD @type "${tName}" casing differs from "${ciMatch.name}"`;
              blockEntry.warnings.push(wmsg);
              warnings.push({ block: blockEntry.index, line: loc.line, kind: 'casing', message: wmsg });
            }
          }
          if (!spec) {
            const wmsg = `JSON-LD @type "${tName}" not in offline schema-org-vocab`;
            blockEntry.warnings.push(wmsg);
            warnings.push({ block: blockEntry.index, line: loc.line, kind: 'unknown-type', message: wmsg });
            continue;
          }

          for (const reqProp of spec.required || []) {
            if (!hasNonEmptyProperty(node, reqProp)) {
              const msg = `JSON-LD ${tName} (line ${loc.line}) missing required property "${reqProp}"`;
              blockEntry.errors.push(msg);
              errors.push({
                block: blockEntry.index,
                line: loc.line,
                kind: 'missing-required',
                type: tName,
                property: reqProp,
                message: msg,
              });
            }
          }

          for (const recProp of spec.recommended || []) {
            if (!hasNonEmptyProperty(node, recProp)) {
              const wmsg = `JSON-LD ${tName} (line ${loc.line}) missing recommended property "${recProp}"`;
              blockEntry.warnings.push(wmsg);
              warnings.push({
                block: blockEntry.index,
                line: loc.line,
                kind: 'missing-recommended',
                type: tName,
                property: recProp,
                message: wmsg,
              });
            }
          }
        }
      }
    }

    blocks.push(blockEntry);
  }

  const validBlocks = blocks.filter((b) => b.validSyntax && b.errors.length === 0).length;
  return {
    blocksFound: blocks.length,
    validBlocks,
    invalidBlocks: blocks.length - validBlocks,
    errors,
    warnings,
    blocks,
    passed: errors.length === 0,
  };
}

/**
 * GitHub Flavored Markdown heading slugifier matching GitHub anchor links.
 */
function slugifyHeading(rawHeadingText) {
  const plain = decodeHtmlEntities(
    String(rawHeadingText || '')
      .replace(/<[^<>]+>/g, '')
      .replace(/!\[([^\[\]]*)\]\([^()\n]*\)/g, '$1')
      .replace(/\[([^\[\]]+)\]\([^()\n]*\)/g, '$1')
      .replace(/[`*_~]/g, '')
  )
    .trim()
    .toLowerCase();

  return plain
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-');
}

function cleanHeadingText(raw) {
  return decodeHtmlEntities(
    String(raw || '')
      .replace(/<[^<>]+>/g, ' ')
      .replace(/!\[([^\[\]]*)\]\([^()\n]*\)/g, '$1')
      .replace(/\[([^\[\]]+)\]\([^()\n]*\)/g, '$1')
      .replace(/[`*_~]/g, '')
      .replace(/\s+/g, ' ')
  ).trim();
}

function stripTrailingAtxHashes(text) {
  let end = text.length;
  while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end -= 1;
  let hashStart = end;
  while (hashStart > 0 && text[hashStart - 1] === '#') hashStart -= 1;
  if (hashStart < end && (hashStart === 0 || text[hashStart - 1] === ' ' || text[hashStart - 1] === '\t')) {
    end = hashStart;
    while (end > 0 && (text[end - 1] === ' ' || text[end - 1] === '\t')) end -= 1;
  }
  return text.slice(0, end);
}

/**
 * Heading hierarchy audit: single H1, no skipped heading levels (e.g. H1 -> H3), no empty headings.
 */
function auditHeadings(rawText, format, preMasked = null) {
  const masked = typeof preMasked === 'string' ? preMasked : maskNonProseBlocks(rawText, format);
  const headings = [];

  if (format === 'html') {
    const lineStarts = createLineIndex(masked);
    for (const blk of scanHtmlTagBlocksLinear(masked, ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])) {
      const loc = lineAndColAt(masked, blk.start, lineStarts);
      headings.push({
        level: Number(blk.tag[1]),
        text: cleanHeadingText(blk.inner),
        line: loc.line,
        offset: blk.start,
      });
    }
  } else {
    const lines = masked.split('\n');
    let charOffset = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const lineNo = i + 1;

      const atxPrefix = line.match(/^[ \t]{0,3}(#{1,6})(?:[ \t]+|$)/);
      if (atxPrefix) {
        const rest = stripTrailingAtxHashes(line.slice(atxPrefix[0].length));
        headings.push({
          level: atxPrefix[1].length,
          text: cleanHeadingText(rest),
          line: lineNo,
          offset: charOffset,
        });
      } else if (i + 1 < lines.length) {
        const nextLine = lines[i + 1];
        const trimmed = line.trim();
        const isPlainTextLine =
          trimmed.length > 0 &&
          !/^[<#>\-*+|`]/.test(trimmed) &&
          !/^---+$/.test(trimmed) &&
          !/^\d+\.\s/.test(trimmed);
        if (isPlainTextLine && /^[ \t]{0,3}(=+|-+)[ \t]*$/.test(nextLine)) {
          const level = nextLine.trim()[0] === '=' ? 1 : 2;
          headings.push({
            level,
            text: cleanHeadingText(trimmed),
            line: lineNo,
            offset: charOffset,
          });
        }
      }

      // Also detect inline HTML headings inside Markdown (e.g. `<h1 align="center">...</h1>`)
      if (line.includes('<')) {
        for (const blk of scanHtmlTagBlocksLinear(line, ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'])) {
          headings.push({
            level: Number(blk.tag[1]),
            text: cleanHeadingText(blk.inner),
            line: lineNo,
            offset: charOffset + blk.start,
          });
        }
      }

      charOffset += line.length + 1;
    }
    headings.sort((a, b) => a.offset - b.offset);
  }

  const h1Count = headings.filter((h) => h.level === 1).length;
  const skippedLevels = [];
  const emptyHeadings = [];
  const issues = [];

  if (h1Count === 0) {
    issues.push({ kind: 'missing-h1', line: 1, message: 'Document has no H1 heading' });
  } else if (h1Count > 1) {
    const extraH1Lines = headings.filter((h) => h.level === 1).map((h) => h.line);
    issues.push({
      kind: 'multiple-h1',
      line: extraH1Lines[1] || 1,
      message: `Document has ${h1Count} H1 headings (expected exactly 1; lines: ${extraH1Lines.join(', ')})`,
    });
  }

  let prevLevel = null;
  for (const h of headings) {
    if (!h.text) {
      emptyHeadings.push({ level: h.level, line: h.line });
      issues.push({
        kind: 'empty-heading',
        line: h.line,
        level: h.level,
        message: `Empty H${h.level} heading on line ${h.line}`,
      });
    }
    if (prevLevel !== null && h.level > prevLevel + 1) {
      skippedLevels.push({
        fromLevel: prevLevel,
        toLevel: h.level,
        line: h.line,
        text: h.text,
      });
      issues.push({
        kind: 'skipped-level',
        line: h.line,
        fromLevel: prevLevel,
        toLevel: h.level,
        message: `Heading level skipped from H${prevLevel} to H${h.level} on line ${h.line} ("${h.text}")`,
      });
    }
    prevLevel = h.level;
  }

  const publicHeadings = headings.map(({ level, text, line }) => ({ level, text, line }));
  return {
    count: publicHeadings.length,
    h1Count,
    headings: publicHeadings,
    skippedLevels,
    emptyHeadings,
    issues,
    passed: issues.length === 0,
  };
}

function collectAnchors(rawText, format, options = {}) {
  const anchors = new Set();
  const slugCounts = new Map();
  const masked = typeof options.masked === 'string' ? options.masked : maskNonProseBlocks(rawText, format);
  const headingAudit = options.headingsAudit || auditHeadings(rawText, format, masked);

  for (const h of headingAudit.headings) {
    let headingText = String(h.text || '').trimEnd();
    if (headingText.endsWith('}')) {
      const openIdx = headingText.lastIndexOf('{#');
      if (openIdx !== -1) {
        const candidateId = headingText.slice(openIdx + 2, -1);
        if (/^[A-Za-z0-9._:-]+$/.test(candidateId)) {
          anchors.add(candidateId);
          anchors.add(candidateId.toLowerCase());
          headingText = headingText.slice(0, openIdx).trimEnd();
        }
      }
    }
    const base = slugifyHeading(headingText);
    if (!base) continue;
    const prev = slugCounts.get(base) || 0;
    const slug = prev === 0 ? base : `${base}-${prev}`;
    slugCounts.set(base, prev + 1);
    anchors.add(slug);
  }

  const idRe = /\b(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s"'=<>`]+))/gi;
  let m;
  while ((m = idRe.exec(masked)) !== null) {
    const idVal = decodeHtmlEntities(m[1] || m[2] || m[3] || '').trim();
    if (idVal) {
      anchors.add(idVal);
      anchors.add(idVal.toLowerCase());
    }
  }
  return anchors;
}

function isExternalOrSpecialHref(href) {
  const trimmed = String(href || '').trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('//')) return true;
  return /^(?:https?|mailto|tel|javascript|data|blob|about|ftp|file):/i.test(trimmed);
}

function normalizeMarkdownHref(rawTarget) {
  let s = String(rawTarget || '').trim();
  if (!s) return '';
  if (s.startsWith('<') && s.includes('>')) {
    return s.slice(1, s.indexOf('>')).trim();
  }
  // Strip optional Markdown link title: `path "title"` or `path 'title'`
  const spaceIdx = s.search(/(?<!\s)\s+["'(]/);
  if (spaceIdx !== -1) {
    s = s.slice(0, spaceIdx).trim();
  }
  return s;
}

function maskMarkdownInlineCodeSpans(text) {
  return String(text || '').replace(/`[^`\n]+`/g, maskSpanPreservingNewlines);
}

function extractLocalLinks(rawText, format, preMasked = null) {
  const baseMasked = typeof preMasked === 'string' ? preMasked : maskNonProseBlocks(rawText, format);
  const masked = format === 'markdown' ? maskMarkdownInlineCodeSpans(baseMasked) : baseMasked;
  const lineStarts = createLineIndex(masked);
  const links = [];

  if (format === 'markdown') {
    // Markdown inline links & images: [text](target) and ![alt](target) (strictly O(N))
    const mdLinkRe = /!?\[[^\[\]\n]*\]\(([^()\n]+)\)/g;
    let m;
    while ((m = mdLinkRe.exec(masked)) !== null) {
      const href = normalizeMarkdownHref(m[1]);
      if (!href || isExternalOrSpecialHref(href)) continue;
      const loc = lineAndColAt(masked, m.index, lineStarts);
      links.push({ href, line: loc.line, source: 'markdown' });
    }

    // Markdown reference definitions: [id]: target
    const refDefRe = /^[ \t]{0,3}\[[^\[\]]+\]:[ \t]*(\S+)/gm;
    while ((m = refDefRe.exec(masked)) !== null) {
      const href = normalizeMarkdownHref(m[1]);
      if (!href || isExternalOrSpecialHref(href)) continue;
      const loc = lineAndColAt(masked, m.index, lineStarts);
      links.push({ href, line: loc.line, source: 'markdown-ref' });
    }
  }

  // HTML href/src attributes (in both HTML and inline HTML inside Markdown)
  const attrRe = /<(?:a|img|link|script|source|iframe)\b([^<>]*)>/gi;
  let am;
  while ((am = attrRe.exec(masked)) !== null) {
    const attrs = parseHtmlAttributes(am[1]);
    const loc = lineAndColAt(masked, am.index, lineStarts);
    for (const key of ['href', 'src']) {
      if (attrs[key] && !isExternalOrSpecialHref(attrs[key])) {
        links.push({ href: attrs[key], line: loc.line, source: `html-${key}` });
      }
    }
    if (attrs.srcset) {
      for (const candidate of attrs.srcset.split(',')) {
        const urlPart = candidate.trim().split(/\s+/)[0];
        if (urlPart && !isExternalOrSpecialHref(urlPart)) {
          links.push({ href: urlPart, line: loc.line, source: 'html-srcset' });
        }
      }
    }
  }

  return links;
}

function invokeLycheeOffline(targetResolved, options = {}) {
  if (!options.useLychee) {
    return { used: false, reason: 'not-requested' };
  }
  const env = options.env || process.env;
  const lycheeBin = findExecutableOnPath('lychee', env);
  if (!lycheeBin) {
    return { used: false, reason: 'lychee-not-installed' };
  }
  if (CONTROL_CHAR_RE.test(lycheeBin) || CMD_BATCH_EXT_RE.test(lycheeBin)) {
    return { used: false, reason: 'unsafe-lychee-binary' };
  }

  const res = spawnSync(lycheeBin, ['--offline', '--format', 'json', targetResolved], {
    shell: false,
    env: scrubChildEnv(env, { enclave: Boolean(options.enclave) }),
    timeout: LYCHEE_TIMEOUT_MS,
    maxBuffer: 1024 * 1024,
    encoding: 'utf8',
    windowsHide: true,
  });

  if (res.error || (!res.stdout && res.status !== 0)) {
    return {
      used: false,
      reason: res.error ? res.error.code || 'spawn-error' : `exit-${res.status}`,
    };
  }

  try {
    const parsed = parseJsonPlainObject(res.stdout.trim(), 'lychee offline output');
    return {
      used: true,
      exitCode: res.status,
      total: Number(parsed.total) || 0,
      successful: Number(parsed.successful) || 0,
      errors: Number(parsed.errors) || 0,
    };
  } catch {
    return { used: false, reason: 'invalid-lychee-json' };
  }
}

/**
 * Deterministic local relative file & `#anchor` broken-link check via `lib/fs-safe.js`.
 */
function auditLocalLinks(rawText, format, options = {}) {
  const targetResolved = options.targetResolved ? path.resolve(options.targetResolved) : null;
  const baseDir = targetResolved
    ? path.dirname(targetResolved)
    : path.resolve(options.cwd || process.cwd());
  const rootDir = path.resolve(options.rootDir || options.cwd || baseDir);

  const preMasked = typeof options.masked === 'string' ? options.masked : maskNonProseBlocks(rawText, format);
  const links = extractLocalLinks(rawText, format, preMasked);
  const selfAnchors = collectAnchors(rawText, format, { masked: preMasked, headingsAudit: options.headingsAudit });
  const remoteAnchorCache = new Map();
  const statCache = new Map();
  const brokenLinks = [];
  let linkedFilesRead = 0;
  let totalLinkedBytesRead = 0;

  for (const link of links) {
    const rawHref = link.href;
    if (CONTROL_CHAR_RE.test(rawHref)) {
      brokenLinks.push({ kind: 'invalid-href', href: rawHref, line: link.line });
      continue;
    }

    const hashIdx = rawHref.indexOf('#');
    const rawPathPart = hashIdx === -1 ? rawHref : rawHref.slice(0, hashIdx);
    const rawAnchorPart = hashIdx === -1 ? '' : rawHref.slice(hashIdx + 1);
    const pathNoQuery = rawPathPart.split('?')[0];

    let decodedPath = pathNoQuery;
    try {
      decodedPath = decodeURIComponent(pathNoQuery);
    } catch {
      decodedPath = pathNoQuery;
    }

    let decodedAnchor = rawAnchorPart;
    try {
      decodedAnchor = decodeURIComponent(rawAnchorPart);
    } catch {
      decodedAnchor = rawAnchorPart;
    }

    if (CONTROL_CHAR_RE.test(decodedPath) || CONTROL_CHAR_RE.test(decodedAnchor)) {
      brokenLinks.push({ kind: 'invalid-href', href: rawHref, line: link.line });
      continue;
    }

    // Same-document `#anchor` check
    if (!decodedPath) {
      if (decodedAnchor) {
        const lower = decodedAnchor.toLowerCase();
        if (!selfAnchors.has(decodedAnchor) && !selfAnchors.has(lower)) {
          brokenLinks.push({
            kind: 'missing-anchor',
            href: rawHref,
            anchor: decodedAnchor,
            line: link.line,
          });
        }
      }
      continue;
    }

    // Resolve local relative (or root-relative `/...`) path without escaping rootDir
    const candidatePath = decodedPath.startsWith('/')
      ? path.resolve(rootDir, decodedPath.replace(/^\/+/, ''))
      : path.resolve(baseDir, decodedPath);

    const relToRoot = path.relative(rootDir, candidatePath);
    if (relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) {
      brokenLinks.push({
        kind: 'path-traversal-rejected',
        href: rawHref,
        line: link.line,
      });
      continue;
    }

    let statEntry = statCache.get(candidatePath);
    if (!statEntry) {
      try {
        assertNoAncestorSymlinks(candidatePath, `linked target (${rawHref})`, rootDir);
        const stRes = assertNotSymlinkIfExists(candidatePath, `linked target (${rawHref})`);
        statEntry = { ok: true, st: stRes };
      } catch {
        statEntry = { ok: false, st: null };
      }
      statCache.set(candidatePath, statEntry);
    }
    if (!statEntry.ok) {
      brokenLinks.push({
        kind: 'symlink-rejected',
        href: rawHref,
        line: link.line,
      });
      continue;
    }
    const st = statEntry.st;

    if (!st) {
      brokenLinks.push({
        kind: 'missing-file',
        href: rawHref,
        line: link.line,
      });
      continue;
    }

    if (decodedAnchor && st.isFile()) {
      const ext = path.extname(candidatePath).toLowerCase();
      if (['.md', '.markdown', '.mdx', '.html', '.htm', '.xhtml'].includes(ext)) {
        let anchors = remoteAnchorCache.get(candidatePath);
        if (!anchors && linkedFilesRead < MAX_LINKED_FILES && totalLinkedBytesRead < MAX_TOTAL_LINKED_BYTES) {
          try {
            const targetContent = readRegularFileBounded(
              candidatePath,
              Math.min(MAX_TARGET_BYTES, MAX_TOTAL_LINKED_BYTES - totalLinkedBytesRead),
              `linked target (${rawHref})`,
              rootDir
            );
            linkedFilesRead += 1;
            totalLinkedBytesRead += Buffer.byteLength(targetContent, 'utf8');
            anchors = collectAnchors(targetContent, detectFormat(candidatePath, targetContent));
            remoteAnchorCache.set(candidatePath, anchors);
          } catch {
            anchors = null;
          }
        }
        if (anchors && !anchors.has(decodedAnchor) && !anchors.has(decodedAnchor.toLowerCase())) {
          brokenLinks.push({
            kind: 'missing-anchor',
            href: rawHref,
            anchor: decodedAnchor,
            line: link.line,
          });
        }
      }
    }
  }

  const lychee = targetResolved ? invokeLycheeOffline(targetResolved, options) : { used: false, reason: 'in-memory' };

  return {
    checkedCount: links.length,
    brokenCount: brokenLinks.length,
    brokenLinks,
    lychee,
    passed: brokenLinks.length === 0,
  };
}

function readOptionalJsonInDir(dir, fileName) {
  try {
    const filePath = path.join(path.resolve(dir), fileName);
    const st = assertNotSymlinkIfExists(filePath, fileName);
    if (!st || !st.isFile()) return null;
    const raw = readRegularFileBounded(filePath, MAX_META_FILE_BYTES, fileName, path.resolve(dir));
    return parseJsonPlainObject(raw, fileName);
  } catch {
    return null;
  }
}

function extractOpeningFold(rawText, format, headings, preMasked = null) {
  const h1 = headings.find((h) => h.level === 1);
  const h1Text = h1 ? h1.text : '';
  const masked = typeof preMasked === 'string' ? preMasked : maskNonProseBlocks(rawText, format);

  if (format === 'html') {
    const bodyBlocks = scanHtmlTagBlocksLinear(masked, ['body']);
    const body = bodyBlocks.length > 0 ? bodyBlocks[0].inner : masked;
    const h1Blocks = scanHtmlTagBlocksLinear(body, ['h1']);
    const h1Blk = h1Blocks[0] || null;
    const afterH1 = h1Blk ? body.slice(h1Blk.end) : body;
    const beforeH2 = afterH1.split(/<h2\b/i)[0];

    let subheadText = '';
    for (const blk of scanHtmlTagBlocksLinear(beforeH2, ['p', 'div', 'blockquote'])) {
      const cleaned = stripTagsToText(blk.inner).replace(/\s+/g, ' ').trim();
      if (extractWords(cleaned).length >= 3) {
        subheadText = cleaned;
        break;
      }
    }

    const openingText = stripTagsToText(
      (h1Blk ? body.slice(h1Blk.start, h1Blk.end) + '\n' : '') + beforeH2
    )
      .replace(/\s+/g, ' ')
      .trim();

    // Count <li> bullets before first contrast signal in opening fold
    const contrastIdx = beforeH2.search(CONTRAST_SIGNAL_RE);
    const preContrastHtml = contrastIdx === -1 ? beforeH2 : beforeH2.slice(0, contrastIdx);
    const bulletsBeforeContrast = (preContrastHtml.match(/<li\b/gi) || []).length;
    const totalOpeningBullets = (beforeH2.match(/<li\b/gi) || []).length;

    return {
      h1Text,
      subheadText,
      openingText,
      bulletsBeforeContrast,
      totalOpeningBullets,
      hasValueContrast: CONTRAST_SIGNAL_RE.test(openingText) || CONTRAST_SIGNAL_RE.test(stripTagsToText(body).slice(0, 1800)),
    };
  }

  // Markdown opening fold
  const lines = masked.split('\n');
  const h1LineIdx = h1 ? Math.max(0, h1.line - 1) : 0;
  const h2 = headings.find((h) => h.level === 2 && h.line > (h1 ? h1.line : 0));
  const foldEndIdx = h2 ? Math.min(lines.length, h2.line - 1) : Math.min(lines.length, h1LineIdx + 45);
  const afterH1Lines = lines.slice(h1 ? h1LineIdx + 1 : 0, foldEndIdx);

  // Extract first meaningful prose paragraph after H1 (skipping badge/image-only blocks and rules)
  let subheadText = '';
  const paragraphs = [];
  let curPara = [];
  const flushPara = () => {
    if (curPara.length === 0) return;
    const joined = curPara.join(' ');
    const cleaned = extractPlainProse(joined, 'markdown').replace(/\s+/g, ' ').trim();
    if (extractWords(cleaned).length >= 3) {
      paragraphs.push(cleaned);
    }
    curPara = [];
  };

  for (const line of afterH1Lines) {
    const trimmed = line.trim();
    if (
      !trimmed ||
      /^---+$/.test(trimmed) ||
      /^<\/?(?:p|picture|source|img|div)\b/i.test(trimmed)
    ) {
      // Inline single-line `<p><em>...</em></p>` still carries prose
      if (/^<p\b/i.test(trimmed)) {
        const inner = stripTagsToText(trimmed).replace(/\s+/g, ' ').trim();
        if (extractWords(inner).length >= 3) {
          curPara.push(inner);
          continue;
        }
      }
      flushPara();
      continue;
    }
    if (/^\s*(?:[-*+]|\d+\.)\s+/.test(line)) {
      flushPara();
      continue;
    }
    curPara.push(trimmed);
  }
  flushPara();
  subheadText = paragraphs[0] || '';

  // Count bullets before first contrast signal in the opening fold (up to 60 lines after H1)
  const scanWindow = lines.slice(h1 ? h1LineIdx : 0, Math.min(lines.length, h1LineIdx + 60));
  let bulletsBeforeContrast = 0;
  let totalOpeningBullets = 0;
  let contrastSeen = false;
  for (const line of scanWindow) {
    const isBullet = /^\s*(?:[-*+]|\d+\.)\s+\S/.test(line);
    const plainLine = extractPlainProse(line, 'markdown');
    if (CONTRAST_SIGNAL_RE.test(plainLine)) {
      contrastSeen = true;
    }
    if (isBullet) {
      totalOpeningBullets += 1;
      if (!contrastSeen) bulletsBeforeContrast += 1;
    }
  }

  const openingText = [h1Text, ...paragraphs.slice(0, 3)].filter(Boolean).join(' ');
  const hasValueContrast =
    contrastSeen ||
    CONTRAST_SIGNAL_RE.test(openingText) ||
    CONTRAST_SIGNAL_RE.test(extractPlainProse(lines.slice(0, 80).join('\n'), 'markdown'));

  return {
    h1Text,
    subheadText,
    openingText,
    bulletsBeforeContrast,
    totalOpeningBullets,
    hasValueContrast,
  };
}

function extractEntityTerms(ledger, pkg) {
  const terms = new Set();
  const addFromText = (text) => {
    for (const w of extractWords(text)) {
      const lower = w.toLowerCase();
      if (lower.length >= 4 && !ENTITY_STOPWORDS.has(lower)) {
        terms.add(lower);
      }
    }
  };

  if (pkg && typeof pkg.name === 'string' && pkg.name.trim()) {
    const cleanName = pkg.name.replace(/^@[^/]+\//, '').trim();
    addFromText(cleanName);
    for (const part of cleanName.split(/[-_]+/)) {
      if (part.length >= 3) terms.add(part.toLowerCase());
    }
  }
  if (ledger && typeof ledger.positioningThesis === 'string') {
    addFromText(ledger.positioningThesis);
  }
  if (ledger && Array.isArray(ledger.icpSegments)) {
    for (const seg of ledger.icpSegments.slice(0, 3)) {
      if (seg && typeof seg.segment === 'string') addFromText(seg.segment);
    }
  }
  if (terms.size === 0 && pkg && typeof pkg.description === 'string') {
    addFromText(pkg.description);
  }

  return Array.from(terms).slice(0, 24);
}

/**
 * 5-Second Clarity & AEO Extractability Scorer (`scoreClarityAndAeo` — Gate 1 Differentiated + AEO).
 */
function scoreClarityAndAeo(rawText, format, options = {}) {
  const headingsAudit = options.headingsAudit || auditHeadings(rawText, format);
  const headings = headingsAudit.headings || [];
  const frameworks =
    options.frameworks && options.frameworks.fiveSecondClarity
      ? options.frameworks.fiveSecondClarity
      : {
          maxHeadlineWords: 12,
          maxOpeningFoldWords: 30,
          maxReadingSeconds: 5,
          readingWpm: 240,
          maxBulletsBeforeContrast: 3,
        };

  const maxHeadlineWords = Number(frameworks.maxHeadlineWords) || 12;
  const maxOpeningFoldWords = Number(frameworks.maxOpeningFoldWords) || 30;
  const maxReadingSeconds = Number(frameworks.maxReadingSeconds) || 5;
  const baseReadingWpm = Number(frameworks.readingWpm) || 240;
  const scanningWpm = Math.max(
    baseReadingWpm,
    Math.round((maxOpeningFoldWords / maxReadingSeconds) * 60)
  );
  const maxBulletsBeforeContrast = Number(frameworks.maxBulletsBeforeContrast) || 3;

  const fold = extractOpeningFold(rawText, format, headings, options.masked || null);
  const headlineWords = extractWords(fold.h1Text).length;
  const subheadWords = extractWords(fold.subheadText).length;
  const openingFoldWords = headlineWords + subheadWords;
  const readingSeconds = round2((openingFoldWords / scanningWpm) * 60);
  const withinFiveSecondBudget =
    openingFoldWords > 0 &&
    openingFoldWords <= maxOpeningFoldWords &&
    readingSeconds <= maxReadingSeconds;

  const featureSoupDetected = fold.bulletsBeforeContrast > maxBulletsBeforeContrast;
  const featureSoupRatio =
    fold.totalOpeningBullets > 0
      ? round4(fold.bulletsBeforeContrast / fold.totalOpeningBullets)
      : 0;

  // Entity consistency against `.storyteller.json` positioningThesis / `package.json`
  const ledger = options.ledger || null;
  const pkg = options.pkg || null;
  const entityTerms = extractEntityTerms(ledger, pkg);
  const docSurface = `${fold.openingText} ${headings.map((h) => h.text).join(' ')}`.toLowerCase();
  const matchedTerms = entityTerms.filter((t) => docSurface.includes(t));
  const entitySource = ledger && pkg ? 'ledger+package' : ledger ? 'ledger' : pkg ? 'package' : 'none';
  const entityMatchRatio =
    entityTerms.length > 0 ? round4(matchedTerms.length / entityTerms.length) : 1;

  // AEO direct-answer extractability
  const openingProse = fold.openingText || '';
  const openingSentences = splitSentences(openingProse);
  const firstDefSentence = openingSentences.find((s) => {
    const wc = extractWords(s).length;
    return wc >= 6 && wc <= 45 && /\b(?:is a|is an|are|replaces|drops|helps|enables|audits|verifies|provides|maps|gives)\b/i.test(s);
  });
  const hasCanonicalDefinition = Boolean(firstDefSentence);

  const h2Headings = headings.filter((h) => h.level === 2);
  const buyerQuestionH2s = h2Headings.filter(
    (h) => h.text.endsWith('?') || BUYER_QUESTION_H2_RE.test(h.text)
  );
  const buyerQuestionH2Density =
    h2Headings.length > 0 ? round4(buyerQuestionH2s.length / h2Headings.length) : 0;

  // Compute deterministic 0-100 scores
  let clarityScore = 100;
  const recommendations = [];

  if (headlineWords === 0) {
    clarityScore -= 30;
    recommendations.push('Add a clear H1 headline naming the product and core wedge.');
  } else if (headlineWords > maxHeadlineWords) {
    clarityScore -= Math.min(20, (headlineWords - maxHeadlineWords) * 2);
    recommendations.push(
      `Tighten H1 headline to <= ${maxHeadlineWords} words (currently ${headlineWords}).`
    );
  }

  if (subheadWords === 0) {
    clarityScore -= 20;
    recommendations.push('Add a crisp 1-sentence subhead directly below the H1.');
  } else if (!withinFiveSecondBudget) {
    clarityScore -= Math.min(25, Math.max(8, Math.ceil((openingFoldWords - maxOpeningFoldWords) * 0.8)));
    recommendations.push(
      `Trim opening fold (H1 + subhead) to <= ${maxOpeningFoldWords} words / <= ${maxReadingSeconds}s (currently ${openingFoldWords} words, ${readingSeconds}s).`
    );
  }

  if (featureSoupDetected) {
    clarityScore -= Math.min(35, 15 + (fold.bulletsBeforeContrast - maxBulletsBeforeContrast) * 5);
    recommendations.push(
      `Cut feature-soup bloat: ${fold.bulletsBeforeContrast} bullets appear before a value contrast (max ${maxBulletsBeforeContrast}).`
    );
  }
  if (!fold.hasValueContrast) {
    clarityScore -= 15;
    recommendations.push('State 1 sharp before/after contrast against the displaced status quo in the opening fold.');
  }

  if (entityTerms.length > 0 && entityMatchRatio < 0.25) {
    clarityScore -= 10;
    recommendations.push('Align opening-fold terms with .storyteller.json positioningThesis / package.json.');
  }
  clarityScore = Math.max(0, Math.min(100, Math.round(clarityScore)));

  let aeoScore = 40;
  if (hasCanonicalDefinition) {
    aeoScore += 35;
  } else {
    recommendations.push('Add a crisp <= 45-word canonical definition sentence in the opening fold for AEO extraction.');
  }
  if (buyerQuestionH2s.length > 0) {
    aeoScore += Math.min(25, Math.round(15 + buyerQuestionH2Density * 20));
  } else if (h2Headings.length > 0) {
    recommendations.push('Phrase at least one H2 as a direct buyer question (How/What/Why) to improve AEO extractability.');
  }
  aeoScore = Math.max(0, Math.min(100, Math.round(aeoScore)));

  const overallScore = Math.round(clarityScore * 0.65 + aeoScore * 0.35);

  return {
    headlineWords,
    subheadWords,
    openingFoldWords,
    readingSeconds,
    budget: {
      maxHeadlineWords,
      maxOpeningFoldWords,
      maxReadingSeconds,
      maxBulletsBeforeContrast,
    },
    withinFiveSecondBudget,
    bulletsBeforeContrast: fold.bulletsBeforeContrast,
    totalOpeningBullets: fold.totalOpeningBullets,
    featureSoupRatio,
    featureSoupDetected,
    hasValueContrast: fold.hasValueContrast,
    entityConsistency: {
      source: entitySource,
      matchedCount: matchedTerms.length,
      totalTerms: entityTerms.length,
      ratio: entityMatchRatio,
      matchedTerms: matchedTerms.slice(0, 12),
    },
    aeo: {
      hasCanonicalDefinition,
      h2Count: h2Headings.length,
      buyerQuestionH2Count: buyerQuestionH2s.length,
      buyerQuestionH2Density,
    },
    clarityScore,
    aeoScore,
    overallScore,
    passed: withinFiveSecondBudget && !featureSoupDetected && fold.hasValueContrast,
    recommendations,
  };
}

/**
 * Guarantee compact JSON output strictly `<= maxBytes` (`8192` default) with
 * `truncated: true` and deterministic top-K trimming when capped.
 */
function compactAuditReport(fullReport, maxBytes = MAX_OUTPUT_BYTES) {
  const cap = Math.min(Math.max(512, Number(maxBytes) || MAX_OUTPUT_BYTES), MAX_OUTPUT_BYTES);
  const out = JSON.parse(JSON.stringify(fullReport));

  // Always drop verbose per-block / full-heading arrays from default compact payload if needed,
  // keeping summary counts intact.
  if (out.headings && Array.isArray(out.headings.headings) && out.headings.headings.length > 20) {
    out.headings.headings = out.headings.headings.slice(0, 20);
    out.truncated = true;
  }

  if (byteLengthJson(out) <= cap) {
    return out;
  }

  out.truncated = true;

  // Step 1: Drop redundant full heading listing and verbose jsonLd block mirrors while keeping errors/counts
  if (out.headings && Array.isArray(out.headings.headings)) {
    delete out.headings.headings;
  }
  if (out.jsonLd && Array.isArray(out.jsonLd.blocks)) {
    delete out.jsonLd.blocks;
  }
  if (out.socialMeta && out.socialMeta.openGraph && out.socialMeta.openGraph.values) {
    delete out.socialMeta.openGraph.values;
  }
  if (out.socialMeta && out.socialMeta.twitterCard && out.socialMeta.twitterCard.values) {
    delete out.socialMeta.twitterCard.values;
  }

  if (byteLengthJson(out) <= cap) {
    return out;
  }

  // Step 2: Progressively trim finding arrays to top-K until <= cap
  const trimTargets = [
    () => (out.slop && Array.isArray(out.slop.hits) ? { holder: out.slop, key: 'hits' } : null),
    () => (out.links && Array.isArray(out.links.brokenLinks) ? { holder: out.links, key: 'brokenLinks' } : null),
    () => (out.jsonLd && Array.isArray(out.jsonLd.warnings) ? { holder: out.jsonLd, key: 'warnings' } : null),
    () => (out.jsonLd && Array.isArray(out.jsonLd.errors) ? { holder: out.jsonLd, key: 'errors' } : null),
    () => (out.headings && Array.isArray(out.headings.skippedLevels) ? { holder: out.headings, key: 'skippedLevels' } : null),
    () => (out.headings && Array.isArray(out.headings.emptyHeadings) ? { holder: out.headings, key: 'emptyHeadings' } : null),
    () => (out.headings && Array.isArray(out.headings.issues) ? { holder: out.headings, key: 'issues' } : null),
    () =>
      out.regulatedCopyLock && Array.isArray(out.regulatedCopyLock.violations)
        ? { holder: out.regulatedCopyLock, key: 'violations' }
        : null,
    () =>
      out.clarityAndAeo && Array.isArray(out.clarityAndAeo.recommendations)
        ? { holder: out.clarityAndAeo, key: 'recommendations' }
        : null,
    () =>
      out.socialMeta && out.socialMeta.twitterCard && Array.isArray(out.socialMeta.twitterCard.warnings)
        ? { holder: out.socialMeta.twitterCard, key: 'warnings' }
        : null,
    () =>
      out.clarityAndAeo &&
      out.clarityAndAeo.entityConsistency &&
      Array.isArray(out.clarityAndAeo.entityConsistency.matchedTerms)
        ? { holder: out.clarityAndAeo.entityConsistency, key: 'matchedTerms' }
        : null,
  ];

  // First cap every array to at most 10 items, then 5, then 2, then 1, then 0 if still over cap
  for (const limit of [10, 5, 2, 1, 0]) {
    if (byteLengthJson(out) <= cap) break;
    for (const getTarget of trimTargets) {
      const target = getTarget();
      if (!target) continue;
      const arr = target.holder[target.key];
      if (arr.length > limit) {
        target.holder[target.key] = arr.slice(0, limit);
      }
      if (byteLengthJson(out) <= cap) break;
    }
  }

  // Step 3: Truncate oversized scalar strings if adversarial metadata pushed past cap
  if (byteLengthJson(out) > cap) {
    if (typeof out.target === 'string') out.target = truncateUtf8String(out.target, 120);
    if (typeof out.enclave === 'string') out.enclave = truncateUtf8String(out.enclave, 64);
    if (typeof out.fullReportPath === 'string') out.fullReportPath = truncateUtf8String(out.fullReportPath, 120);
    if (out.datasets && typeof out.datasets === 'object') {
      for (const ds of Object.values(out.datasets)) {
        if (ds && typeof ds === 'object' && typeof ds.version === 'string') {
          ds.version = truncateUtf8String(ds.version, 64);
        }
      }
    }
    if (out.regulatedCopyLock && typeof out.regulatedCopyLock.approvedPhrase === 'string') {
      out.regulatedCopyLock.approvedPhrase = truncateUtf8String(out.regulatedCopyLock.approvedPhrase, 120);
    }
    if (out.socialMeta && out.socialMeta.openGraph && Array.isArray(out.socialMeta.openGraph.missing)) {
      out.socialMeta.openGraph.missing = out.socialMeta.openGraph.missing.slice(0, 5);
    }
    if (out.socialMeta && out.socialMeta.twitterCard && Array.isArray(out.socialMeta.twitterCard.warnings)) {
      out.socialMeta.twitterCard.warnings = out.socialMeta.twitterCard.warnings
        .slice(0, 2)
        .map((w) => truncateUtf8String(w, 120));
    }
  }

  // Step 4: Ultimate guaranteed-bound skeleton (strictly <= cap for all adversarial inputs)
  if (byteLengthJson(out) > cap) {
    const skeleton = {
      ok: true,
      engine: 'storyteller-copy-seo-lint',
      target: truncateUtf8String(out.target || '', 80),
      format: truncateUtf8String(out.format || 'markdown', 24),
      enclave: truncateUtf8String(out.enclave || 'commercial', 48),
      truncated: true,
      ...(out.fullReportPath ? { fullReportPath: truncateUtf8String(out.fullReportPath, 80) } : {}),
      summary: out.summary,
      security: out.security,
    };
    if (byteLengthJson(skeleton) <= cap) {
      return skeleton;
    }
    return {
      ok: true,
      engine: 'storyteller-copy-seo-lint',
      truncated: true,
      summary: out.summary,
    };
  }

  return out;
}

/**
 * Core in-memory audit pipeline (reusable by tests & CLI).
 */
function auditCopyAndSeo(input = {}) {
  const rawContent = String(input.content || '');
  const cwd = path.resolve(input.cwd || process.cwd());
  const env = input.env || process.env;
  const filePath = input.filePath || input.target || 'inline.md';
  const format = input.format || detectFormat(filePath, rawContent);

  const ledger = input.ledger !== undefined ? input.ledger : readOptionalJsonInDir(cwd, '.storyteller.json');
  const pkg = input.pkg !== undefined ? input.pkg : readOptionalJsonInDir(cwd, 'package.json');

  const ledgerEnclave = ledger && typeof ledger.enclave === 'string'
    ? ledger.enclave.trim().toLowerCase()
    : 'commercial';
  const explicitEnclave = typeof input.enclave === 'string' && input.enclave.trim()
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

  const datasetOpts = {
    env,
    enclave: isEnclaveFlag || REGULATED_ENCLAVES.includes(effectiveEnclave),
    useCrewCli: !input.noFoundry && !input.noCrewCli,
  };

  const banlistDs = loadOfflineDataset('storyteller-anti-slop-banlist', datasetOpts);
  const schemaDs = loadOfflineDataset('schema-org-vocab', datasetOpts);
  const frameworksDs = loadOfflineDataset('storyteller-positioning-frameworks', datasetOpts);

  const masked = maskNonProseBlocks(rawContent, format);
  const prose = extractPlainProse(rawContent, format, masked);

  const localReadability = computeReadability(prose);
  const localSlopHits = detectSlopHits(masked, banlistDs.data.entries);
  const foundryResult = invokeCrewFoundryLint(prose, {
    env,
    format,
    enclave: datasetOpts.enclave,
    noFoundry: Boolean(input.noFoundry),
  });
  const merged = mergeFoundryMetrics(localReadability, localSlopHits, foundryResult);

  const approvedPhrase =
    frameworksDs.data &&
    frameworksDs.data.regulatedCopyLock &&
    frameworksDs.data.regulatedCopyLock.approvedPhrase
      ? frameworksDs.data.regulatedCopyLock.approvedPhrase
      : APPROVED_REGULATED_PHRASE;

  const regulatedCopyLock = checkRegulatedCopyLockContent(masked, {
    enclave: effectiveEnclave,
    forceEnclave: isEnclaveFlag,
    approvedPhrase,
  });

  const socialMeta = auditSocialMeta(rawContent, format);
  const jsonLd = auditJsonLd(rawContent, schemaDs.data, format);
  const headings = auditHeadings(rawContent, format, masked);
  const links = auditLocalLinks(rawContent, format, {
    cwd,
    rootDir: input.rootDir || cwd,
    targetResolved: input.targetResolved || null,
    useLychee: Boolean(input.useLychee),
    enclave: datasetOpts.enclave,
    env,
    masked,
    headingsAudit: headings,
  });

  const clarityAndAeo = scoreClarityAndAeo(rawContent, format, {
    headingsAudit: headings,
    masked,
    frameworks: frameworksDs.data,
    ledger,
    pkg,
  });

  const secretHit = findSecret(rawContent, 'full');
  const displayTarget = input.targetResolved
    ? path.relative(cwd, input.targetResolved).replace(/\\/g, '/') || path.basename(input.targetResolved)
    : String(filePath).replace(/\\/g, '/');

  const rawReport = {
    ok: true,
    engine: 'storyteller-copy-seo-lint',
    target: displayTarget.startsWith('..') ? path.basename(displayTarget) : displayTarget,
    format,
    enclave: effectiveEnclave,
    truncated: false,
    foundry: {
      tool: 'copy_readability_slop_lint',
      used: foundryResult.used,
      mode: foundryResult.mode,
      reason: foundryResult.reason,
    },
    datasets: {
      banlist: { source: banlistDs.source, version: banlistDs.version },
      schemaOrg: { source: schemaDs.source, version: schemaDs.version },
      frameworks: { source: frameworksDs.source, version: frameworksDs.version },
    },
    readability: merged.readability,
    slop: {
      hitCount: merged.slopHits.length,
      hits: merged.slopHits,
      passed: merged.slopHits.length === 0,
    },
    regulatedCopyLock,
    socialMeta,
    jsonLd,
    headings,
    links,
    clarityAndAeo,
    security: {
      secretDetectedInInput: Boolean(secretHit),
      secretKind: secretHit ? secretHit.kind : null,
      redactedSecrets: 0,
    },
    summary: {
      passed:
        regulatedCopyLock.passed &&
        socialMeta.passed &&
        jsonLd.passed &&
        headings.passed &&
        links.passed,
      slopHits: merged.slopHits.length,
      regulatedViolations: regulatedCopyLock.violations.length,
      jsonLdErrors: jsonLd.errors.length,
      headingIssues: headings.issues.length,
      brokenLinks: links.brokenCount,
      clarityScore: clarityAndAeo.clarityScore,
      aeoScore: clarityAndAeo.aeoScore,
    },
  };

  const scrubbed = scrubSecretsInValue(rawReport);
  scrubbed.value.security.redactedSecrets = scrubbed.redactedCount;
  return scrubbed.value;
}

/**
 * File-based audit entry point with fail-closed `lib/fs-safe.js` reads and optional atomic full write.
 */
function auditFile(targetPath, options = {}) {
  const cwd = path.resolve(options.cwd || process.cwd());
  const targetResolved = resolveTargetFile(targetPath, cwd);
  const rawContent = readRegularFileBounded(targetResolved, MAX_TARGET_BYTES, 'audit target');

  const fullReport = auditCopyAndSeo({
    ...options,
    cwd,
    rootDir: options.rootDir || (path.relative(cwd, targetResolved).startsWith('..') ? path.dirname(targetResolved) : cwd),
    filePath: targetPath,
    targetResolved,
    content: rawContent,
  });

  let fullReportPath = null;
  if (options.out || options.writeFull) {
    let destResolved;
    if (options.out) {
      destResolved = resolveOutputFile(options.out, cwd);
    } else {
      const ts = new Date().toISOString().replace(/[:.]/g, '-');
      destResolved = resolveOutputFile(path.join('.local', `copy-seo-report-${ts}.json`), cwd);
    }
    writeAtomicNoFollow(
      destResolved,
      `${JSON.stringify(fullReport, null, 2)}\n`,
      'copy-seo-lint full report',
      0o600
    );
    const relOut = path.relative(cwd, destResolved).replace(/\\/g, '/');
    fullReportPath = relOut && !relOut.startsWith('..') ? relOut : path.basename(destResolved);
    fullReport.fullReportPath = fullReportPath;
  }

  const compact = compactAuditReport(fullReport, options.maxBytes || MAX_OUTPUT_BYTES);
  return { compact, full: fullReport, fullReportPath };
}

function parseCliArgs(argv) {
  const opts = {
    target: null,
    enclave: false,
    noFoundry: false,
    useLychee: false,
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
    } else if (arg === '--enclave') {
      opts.enclave = true;
    } else if (arg.startsWith('--enclave=')) {
      const val = arg.slice('--enclave='.length).trim().toLowerCase();
      opts.enclave = val || true;
    } else if (arg === '--no-foundry') {
      opts.noFoundry = true;
    } else if (arg === '--use-lychee') {
      opts.useLychee = true;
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
    'Usage: node engine/copy-seo-lint.js --target <path> [--enclave[=<id>]] [--no-foundry] [--use-lychee] [--out <path>] [--write-full] [--json] [-h|--help]',
    '',
    'Audits Markdown or HTML copy for readability, anti-slop clichés, INV-DC-10 regulated copy lock,',
    'OpenGraph/Twitter cards, JSON-LD Schema.org compliance, heading hierarchy, local broken links,',
    'and 5-second clarity / AEO extractability. Compact stdout JSON is strictly <= 8192 bytes.',
  ].join('\n');
}

function formatHumanSummary(report) {
  const lines = [
    `StoryTeller Copy/SEO Lint — ${report.target} (${report.format}, enclave=${report.enclave})`,
    `Readability: FK grade=${report.readability.fleschKincaidGrade}, ease=${report.readability.fleschReadingEase}, passive=${report.readability.passivePercent}% (${report.readability.wordCount} words, ${report.readability.sentenceCount} sentences)`,
    `Clarity & AEO: clarity=${report.clarityAndAeo.clarityScore}/100, aeo=${report.clarityAndAeo.aeoScore}/100, opening=${report.clarityAndAeo.openingFoldWords}w (${report.clarityAndAeo.readingSeconds}s), bulletsBeforeContrast=${report.clarityAndAeo.bulletsBeforeContrast}`,
    `Slop hits: ${report.slop.hitCount} | INV-DC-10 violations: ${report.regulatedCopyLock.violations.length} | JSON-LD errors: ${report.jsonLd.errors.length} | Heading issues: ${report.headings.issues.length} | Broken local links: ${report.links.brokenCount}`,
    `Foundry: ${report.foundry.mode} (${report.foundry.reason}) | Overall gates passed: ${report.summary.passed}`,
  ];
  if (report.fullReportPath) {
    lines.push(`Full report written to: ${report.fullReportPath}`);
  }
  return scrubSecretsInString(lines.join('\n')).text;
}

function main(argv = process.argv.slice(2), options = {}) {
  try {
    const opts = parseCliArgs(argv);
    if (opts.help || !opts.target) {
      process.stdout.write(`${usageText()}\n`);
      return opts.help ? 0 : 2;
    }

    const { compact } = auditFile(opts.target, {
      cwd: options.cwd || process.cwd(),
      env: options.env || process.env,
      enclave: opts.enclave,
      noFoundry: opts.noFoundry,
      useLychee: opts.useLychee,
      out: opts.out,
      writeFull: opts.writeFull,
      maxBytes: MAX_OUTPUT_BYTES - 1,
    });

    if (opts.json) {
      const serialized = JSON.stringify(compact);
      if (Buffer.byteLength(serialized, 'utf8') >= MAX_OUTPUT_BYTES) {
        const ultraCompact = compactAuditReport(compact, MAX_OUTPUT_BYTES - 1);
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
  REQUIRED_OG_TAGS,
  REQUIRED_TWITTER_TAGS,
  APPROVED_REGULATED_PHRASE,
  assertNotProtectedOutputPath,
  decodeHtmlEntities,
  detectFormat,
  maskNonProseBlocks,
  extractPlainProse,
  countSyllables,
  computeReadability,
  detectSlopHits,
  invokeCrewFoundryLint,
  mergeFoundryMetrics,
  checkRegulatedCopyLockContent,
  auditSocialMeta,
  auditJsonLd,
  slugifyHeading,
  collectAnchors,
  auditHeadings,
  auditLocalLinks,
  invokeLycheeOffline,
  scoreClarityAndAeo,
  compactAuditReport,
  auditCopyAndSeo,
  auditFile,
  parseCliArgs,
  main,
};

if (require.main === module) {
  process.exit(main());
}
