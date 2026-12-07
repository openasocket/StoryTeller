'use strict';
// Unified Crew Universe 3-Tier Memory & Self-Improvement Engine for StoryTeller (Narrative Nate; alt: Narrative Nora).
// Rooted strictly at $CREW_CONFIG_DIR (~/.config/crew default, overridable via CREW_CONFIG_DIR).
// Zero external dependencies, no network calls. Enforces:
//   - Exact unified commercial & regulated enclave path layout (fail-closed slug validation)
//   - Unified < 4096-byte LF-only scrubbed JSONL envelope + YAML-frontmatter learned-skills Markdown
//   - Hard Compliance Compartment Wall (commercial vs cmmc/finsec/hipaa/regulated)
//   - Anti-Memory-Poisoning Gate (Memory Write Authority blocking untrusted wrappers/tiers)
//   - Anti-Rut Exponential Staleness Decay (non-pinned preferences only)
//   - Tier 2 Team Canon & Causal Graph + Tier 3 Training-Free GRPO passive scoring [-10, 10]
//   - Deviation-Driven Top-K Memory Injection (<= 6000 chars default, <= 10000 hard ceiling)
//   - Human Memory Inspector API (inspect | pin | edit | forget | reset)

const fs = require('fs');
const path = require('path');
const { crewConfigDir, writeAtomic } = require('./lib');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  readRegularFileBounded,
  appendFileNoFollow,
} = require('../lib/fs-safe');

const PERSONA_ID = 'storyteller';
const MAX_JSONL_BYTES = 4096;
const DEFAULT_MEMORY_CHARS = 6000;
const MIN_MEMORY_CHARS = 500;
const MAX_MEMORY_CHARS = 10000;
const DEFAULT_HALF_LIFE_DAYS = 30;
const GRPO_MIN = -10;
const GRPO_MAX = 10;

const ALLOWED_ENCLAVES = ['commercial', 'cmmc', 'finsec', 'hipaa', 'regulated'];
const REGULATED_ENCLAVES = ['cmmc', 'finsec', 'hipaa', 'regulated'];
const REGULATED_MARKERS = ['CUI', 'ITAR', 'HIPAA-PHI', 'PCI-PAN', 'FOUO', 'SECRET//'];
const REGULATED_MARKER_PATTERNS = [
  { label: 'CUI', re: /\bCUI\b/i },
  { label: 'ITAR', re: /\bITAR\b/i },
  { label: 'HIPAA-PHI', re: /\bHIPAA[-_ ]?PHI\b/i },
  { label: 'PCI-PAN', re: /\bPCI[-_ ]?PAN\b/i },
  { label: 'FOUO', re: /\bFOUO\b/i },
  { label: 'SECRET//', re: /SECRET\/\//i },
];

const UNTRUSTED_WRAPPERS = [
  '<untrusted_external_human_data',
  '<untrusted_event_data',
  '<untrusted_cross_effort_data',
];
const UNTRUSTED_WRAPPER_RE = /<\/?untrusted_(?:external_human|event|cross_effort)_data\b/i;

const SAFE_SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

const BUCKET_CAPS = {
  preferences: 24,
  insights: 32,
  'learned-skills': 20,
  'dead-ends': 32,
};

const GRPO_OUTCOME_DELTAS = {
  vv_accepted: 1.5,
  claim_verified: 1.0,
  conversion_lift: 2.0,
  user_override: -1.0,
  claim_rejected: -2.0,
  funnel_miss: -1.5,
};

const PEM_MARKER_LINEAR_RE =
  /(-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----)|(-----END [A-Z0-9 ]{0,32}PRIVATE KEY-----)/g;

function redactPemInMemoryText(text) {
  const src = String(text || '');
  if (!src.includes('PRIVATE KEY')) return src;
  const re = new RegExp(PEM_MARKER_LINEAR_RE.source, 'g');
  const out = [];
  let cursor = 0;
  let inBlock = false;
  let blockStart = -1;
  let matched = false;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (m[1]) {
      if (!inBlock) {
        inBlock = true;
        blockStart = m.index;
      }
    } else if (m[2] && inBlock) {
      out.push(src.slice(cursor, blockStart), '[redacted]');
      cursor = m.index + m[0].length;
      inBlock = false;
      blockStart = -1;
      matched = true;
    }
  }
  if (inBlock) {
    const tail = src.slice(cursor);
    out.push(tail.replace(/-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----/g, '[redacted]'));
    cursor = src.length;
    matched = true;
  }
  if (!matched) return src;
  if (cursor < src.length) out.push(src.slice(cursor));
  return out.join('');
}

// Strictly scrubs secrets, API keys, URLs, IPv4, emails, internal hostnames, and local paths.
const SENSITIVE_SCRUB_PATTERNS = [
  /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
  /\bsk-ant-[A-Za-z0-9_-]{16,}\b/g,
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g,
  /\bnpm_[A-Za-z0-9]{20,}\b/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\bhttps?:\/\/[^\s"'<>]+/gi,
  /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}\b/g,
  /\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b/g,
  /(?<![A-Za-z0-9._-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:internal|corp|local|lan|amazonaws\.com|rds\.amazonaws\.com|svc\.cluster\.local)\b/gi,
  /(?:^|[\s"'(=])(?:\/Users\/|\/home\/|\/private\/(?:var|tmp|etc)\/|\/var\/folders\/)[^\s"'<>)]+/g,
  /\b[A-Za-z]:\\(?:Users|Windows|Program Files|Temp|Documents)[^\s"'<>)]*/gi,
];

function clamp(value, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.min(max, Math.max(min, num));
}

function round4(value) {
  return Math.round(value * 10000) / 10000;
}

function validateSlug(value, label = 'slug') {
  if (typeof value !== 'string') {
    throw new Error(`Invalid ${label}: must be a string matching ${SAFE_SLUG_RE}`);
  }
  if (!SAFE_SLUG_RE.test(value) || value.includes('..') || value.includes('/') || value.includes('\\')) {
    throw new Error(`Invalid ${label} "${value}": must match ${SAFE_SLUG_RE}`);
  }
  return value;
}

function normalizeBucketName(bucket) {
  const raw = String(bucket || '').trim();
  const low = raw.toLowerCase();
  if (low === 'preference' || low === 'preferences') return 'preferences';
  if (low === 'insight' || low === 'insights') return 'insights';
  if (low === 'learned-skills' || low === 'learned_skills' || low === 'learnedskills' || low === 'skills') {
    return 'learned-skills';
  }
  if (low === 'dead-ends' || low === 'dead_ends' || low === 'deadends') return 'dead-ends';
  if (low === 'causal-graph' || low === 'causal_graph') return 'causal-graph';
  if (low === 'grpo-signals' || low === 'grpo_signals' || low === 'grpo') return 'grpo-signals';
  return low;
}

function detectRegulatedMarker(text) {
  const s = String(text == null ? '' : text);
  for (const { label, re } of REGULATED_MARKER_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(s)) return label;
  }
  return null;
}

function scrubMemoryText(text, { preserveNewlines = false } = {}) {
  let out = String(text == null ? '' : text);
  out = out.replace(/<\/?untrusted_(?:external_human|event|cross_effort)_data\b[^<>]*>/gi, '');
  out = redactPemInMemoryText(out);
  for (const pattern of SENSITIVE_SCRUB_PATTERNS) {
    pattern.lastIndex = 0;
    out = out.replace(pattern, (match) => (/^[\s"'(=]/.test(match) ? `${match[0]}[redacted]` : '[redacted]'));
  }
  out = out.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!preserveNewlines) {
    out = out.replace(/\n+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  } else {
    out = out.trim();
  }
  return out;
}

function sanitizeTags(tags) {
  if (!Array.isArray(tags)) return [];
  const out = [];
  const seen = new Set();
  for (const raw of tags) {
    const clean = scrubMemoryText(String(raw || ''))
      .toLowerCase()
      .replace(/[^a-z0-9._:-]+/g, '-')
      .replace(/^-+/, '')
      .replace(/(?<!-)-+$/, '')
      .slice(0, 48);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
    if (out.length >= 12) break;
  }
  return out;
}

/**
 * Resolves canonical unified $CREW_CONFIG_DIR paths for Tier 1, Tier 2, and Tier 3 memory.
 * Fails closed on any invalid personaId, teamSlug, or enclave slug (blocks ../ traversal).
 */
function resolveMemoryPaths({
  env = process.env,
  enclave = 'commercial',
  teamSlug = 'default',
  personaId = PERSONA_ID,
} = {}) {
  const safePersona = validateSlug(personaId, 'personaId');
  const safeTeam = validateSlug(teamSlug, 'teamSlug');
  const safeEnclave = validateSlug(enclave, 'enclave');

  if (!ALLOWED_ENCLAVES.includes(safeEnclave)) {
    throw new Error(`Unsupported enclave "${safeEnclave}". Allowed: ${ALLOWED_ENCLAVES.join(', ')}`);
  }

  const crewRoot = crewConfigDir(env);
  const isRegulated = REGULATED_ENCLAVES.includes(safeEnclave);

  if (isRegulated) {
    const scopeRoot = path.join(crewRoot, 'enclaves', safeEnclave);
    const agentDir = path.join(scopeRoot, 'memory', 'agents', safePersona);
    const teamDir = path.join(scopeRoot, 'team-memory');
    return {
      crewRoot,
      enclave: safeEnclave,
      isRegulated: true,
      teamSlug: safeTeam,
      personaId: safePersona,
      scopeRoot,
      agentDir,
      preferencesFile: path.join(agentDir, 'preferences.jsonl'),
      insightsFile: path.join(agentDir, 'insights.jsonl'),
      learnedSkillsDir: path.join(agentDir, 'learned-skills'),
      deadEndsFile: path.join(agentDir, 'dead-ends.jsonl'),
      teamDir,
      canonTruthFile: path.join(teamDir, 'canon-truth.json'),
      causalGraphFile: path.join(teamDir, 'causal-graph.jsonl'),
      grpoSignalsFile: path.join(scopeRoot, 'grpo-signals.jsonl'),
    };
  }

  const scopeRoot = path.join(crewRoot, 'memory');
  const agentDir = path.join(scopeRoot, 'agents', safePersona);
  const teamDir = path.join(scopeRoot, 'teams', safeTeam);
  return {
    crewRoot,
    enclave: 'commercial',
    isRegulated: false,
    teamSlug: safeTeam,
    personaId: safePersona,
    scopeRoot,
    agentDir,
    preferencesFile: path.join(agentDir, 'preferences.jsonl'),
    insightsFile: path.join(agentDir, 'insights.jsonl'),
    learnedSkillsDir: path.join(agentDir, 'learned-skills'),
    deadEndsFile: path.join(agentDir, 'dead-ends.jsonl'),
    teamDir,
    canonTruthFile: path.join(teamDir, 'canon-truth.json'),
    causalGraphFile: path.join(teamDir, 'causal-graph.jsonl'),
    grpoSignalsFile: path.join(scopeRoot, 'grpo-signals.jsonl'),
  };
}

/**
 * Compliance Compartment Wall validator.
 * @returns {string|null} Non-empty denial reason when blocked, or null when safe.
 */
function assertCompartmentSafe(sourceEnclave = 'commercial', targetEnclave = 'commercial', payloadText = '') {
  const src = String(sourceEnclave || 'commercial').trim().toLowerCase();
  const tgt = String(targetEnclave || 'commercial').trim().toLowerCase();

  if (!ALLOWED_ENCLAVES.includes(src)) {
    return `Compliance Compartment Wall: unrecognized source enclave "${src}"`;
  }
  if (tgt !== 'global' && !ALLOWED_ENCLAVES.includes(tgt)) {
    return `Compliance Compartment Wall: unrecognized target enclave "${tgt}"`;
  }

  const srcRegulated = REGULATED_ENCLAVES.includes(src);
  const tgtCommercialOrGlobal = tgt === 'commercial' || tgt === 'global';

  if (srcRegulated && tgtCommercialOrGlobal) {
    return `Compliance Compartment Wall: regulated enclave "${src}" cannot write or export into "${tgt}" store`;
  }
  if (srcRegulated && !tgtCommercialOrGlobal && src !== tgt) {
    return `Compliance Compartment Wall: regulated enclave "${src}" cannot cross-bleed into "${tgt}" enclave`;
  }

  const rawText = typeof payloadText === 'string' ? payloadText : JSON.stringify(payloadText || '');
  if (tgtCommercialOrGlobal) {
    const marker = detectRegulatedMarker(rawText);
    if (marker) {
      return `Compliance Compartment Wall: regulated marker "${marker}" blocked from entering "${tgt}" store`;
    }
  }

  return null;
}

/**
 * Anti-Memory-Poisoning Gate (Memory Write Authority).
 * Fails closed whenever untrusted XML wrappers or non-'trusted' trustTier/sourceTrust
 * attempt to mutate preferences or learned-skills.
 * @returns {string|null} Non-empty denial reason when blocked, or null when authorized.
 */
function validateMemoryWriteAuthority({
  bucket,
  payloadText = '',
  trustTier,
  sourceTrust,
  rawContext = '',
} = {}) {
  const normalizedBucket = normalizeBucketName(bucket);
  const protectedBucket = normalizedBucket === 'preferences' || normalizedBucket === 'learned-skills';
  if (!protectedBucket) return null;

  const combinedText = [
    typeof payloadText === 'string' ? payloadText : JSON.stringify(payloadText == null ? '' : payloadText),
    typeof rawContext === 'string' ? rawContext : JSON.stringify(rawContext == null ? '' : rawContext),
  ].join('\n');

  const lowerText = combinedText.toLowerCase();
  if (UNTRUSTED_WRAPPER_RE.test(combinedText) || UNTRUSTED_WRAPPERS.some((w) => lowerText.includes(w))) {
    return `Memory Write Authority blocked: untrusted data wrapper detected; external/event payloads cannot directly mutate "${normalizedBucket}"`;
  }

  if (trustTier !== undefined) {
    const normTier = String(trustTier == null ? '' : trustTier).trim().toLowerCase();
    if (normTier !== 'trusted') {
      return `Memory Write Authority blocked: trustTier="${normTier || 'unset'}" cannot directly mutate "${normalizedBucket}" (requires "trusted")`;
    }
  }

  if (sourceTrust !== undefined) {
    const normSource = String(sourceTrust == null ? '' : sourceTrust).trim().toLowerCase();
    if (normSource !== 'trusted') {
      return `Memory Write Authority blocked: sourceTrust="${normSource || 'unset'}" cannot directly mutate "${normalizedBucket}" (requires "trusted")`;
    }
  }

  return null;
}

/**
 * Exponential anti-rut staleness decay for non-pinned preferences.
 * Never decays entries where pinned === true.
 */
function decayStalePreferences(records, nowIso, halfLifeDays = DEFAULT_HALF_LIFE_DAYS) {
  if (!Array.isArray(records)) return [];
  const parsedNow = nowIso ? Date.parse(nowIso) : Date.now();
  const nowMs = Number.isFinite(parsedNow) ? parsedNow : Date.now();
  const halfLife = Number(halfLifeDays) > 0 ? Number(halfLifeDays) : DEFAULT_HALF_LIFE_DAYS;
  const msPerDay = 24 * 60 * 60 * 1000;

  return records.map((rec) => {
    if (!rec || typeof rec !== 'object') return rec;
    if (rec.pinned === true) return Object.assign({}, rec);
    const refMs = Date.parse(rec.lastConfirmedIso || rec.createdAtIso || '');
    if (!Number.isFinite(refMs)) return Object.assign({}, rec);
    const ageDays = Math.max(0, (nowMs - refMs) / msPerDay);
    if (ageDays <= 0) return Object.assign({}, rec);
    const baseConf = clamp(rec.confidence !== undefined ? rec.confidence : 0.8, 0, 1);
    if (baseConf === 0) return Object.assign({}, rec);
    const decayed = round4(clamp(baseConf * Math.pow(0.5, ageDays / halfLife), 0.05, 1));
    return Object.assign({}, rec, { confidence: decayed });
  });
}

function serializeJsonlRecord(record) {
  const clone = Object.assign({}, record);
  const fits = (obj) => {
    const line = JSON.stringify(obj);
    return !line.includes('\r') && !line.includes('\n') && Buffer.byteLength(`${line}\n`, 'utf8') < MAX_JSONL_BYTES;
  };

  if (fits(clone)) return JSON.stringify(clone);

  const trimOrder = ['verifiedOutcome', 'action', 'hypothesis', 'context', 'lesson', 'value', 'summary'];
  for (const field of trimOrder) {
    if (typeof clone[field] === 'string' && clone[field].length > 64) {
      const original = clone[field];
      let lo = 0;
      let hi = original.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        clone[field] = `${original.slice(0, mid)}...`;
        if (fits(clone)) lo = mid;
        else hi = mid - 1;
      }
      clone[field] = lo > 0 ? `${original.slice(0, lo)}...` : '';
      if (fits(clone)) return JSON.stringify(clone);
    }
  }

  if (Array.isArray(clone.tags) && clone.tags.length > 3) {
    clone.tags = clone.tags.slice(0, 3);
    if (fits(clone)) return JSON.stringify(clone);
  }

  const finalLine = JSON.stringify(clone);
  if (finalLine.includes('\r') || finalLine.includes('\n') || Buffer.byteLength(`${finalLine}\n`, 'utf8') >= MAX_JSONL_BYTES) {
    throw new Error(`JSONL record "${clone.id || 'unknown'}" exceeds strict < ${MAX_JSONL_BYTES}-byte LF-only limit`);
  }
  return finalLine;
}

function appendJsonlLineSafe(filePath, line) {
  if (line.includes('\r') || line.includes('\n')) {
    throw new Error('JSONL line must be strict LF-only without embedded CR/LF');
  }
  const withLf = `${line}\n`;
  const byteLen = Buffer.byteLength(withLf, 'utf8');
  if (byteLen >= MAX_JSONL_BYTES) {
    throw new Error(`JSONL line (${byteLen} bytes) violates strict < ${MAX_JSONL_BYTES}-byte limit`);
  }
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  appendFileNoFollow(filePath, withLf, 'memory JSONL file', 0o600);
}

function writeJsonlFileAtomic(filePath, records) {
  const lines = records.map((rec) => serializeJsonlRecord(rec));
  const payload = lines.length > 0 ? `${lines.join('\n')}\n` : '';
  writeAtomic(filePath, payload);
}

function readJsonlFile(filePath, targetEnclave = 'commercial') {
  if (!fs.existsSync(filePath)) return [];
  let raw = '';
  try {
    raw = readRegularFileBounded(filePath, DEFAULT_MAX_CONFIG_BYTES, 'memory JSONL file');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of raw.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const srcScope = parsed.scope || targetEnclave;
      if (assertCompartmentSafe(srcScope, targetEnclave, JSON.stringify(parsed)) !== null) {
        continue;
      }
      rows.push(parsed);
    } catch {
      // Skip malformed line defensively
    }
  }
  return rows;
}

function bucketFilePath(bucket, paths) {
  const b = normalizeBucketName(bucket);
  if (b === 'preferences') return paths.preferencesFile;
  if (b === 'insights') return paths.insightsFile;
  if (b === 'dead-ends') return paths.deadEndsFile;
  if (b === 'causal-graph') return paths.causalGraphFile;
  if (b === 'grpo-signals') return paths.grpoSignalsFile;
  throw new Error(`Unsupported JSONL bucket "${bucket}"`);
}

function defaultIdPrefix(bucket) {
  const b = normalizeBucketName(bucket);
  if (b === 'preferences') return 'st-pref';
  if (b === 'insights') return 'st-ins';
  if (b === 'dead-ends') return 'st-de';
  if (b === 'causal-graph') return 'st-cg';
  if (b === 'grpo-signals') return 'st-grpo';
  return 'st-mem';
}

function buildUnifiedRecord(bucket, input, paths, existingCount = 0) {
  const b = normalizeBucketName(bucket);
  const nowIso = new Date().toISOString();
  const rec = typeof input === 'string' ? { summary: input } : Object.assign({}, input || {});

  const idPrefix = defaultIdPrefix(b);
  const id = scrubMemoryText(
    rec.id || `${idPrefix}-${String(existingCount + 1).padStart(3, '0')}`
  ).slice(0, 64);

  const scope = paths.enclave;
  const trustTier = scrubMemoryText(rec.trustTier || 'trusted').toLowerCase() || 'trusted';
  const classification = scrubMemoryText(
    rec.classification || (paths.isRegulated ? `${paths.enclave}-enclave` : 'public-safe')
  ).slice(0, 48);
  const confidence = round4(clamp(rec.confidence !== undefined ? rec.confidence : 0.8, 0, 1));
  const grpoScore = round4(clamp(rec.grpoScore !== undefined ? rec.grpoScore : 0, GRPO_MIN, GRPO_MAX));
  const supersedes = rec.supersedes ? scrubMemoryText(String(rec.supersedes)).slice(0, 64) : null;
  const createdAtIso = rec.createdAtIso ? String(rec.createdAtIso).trim() : nowIso;
  const lastConfirmedIso = rec.lastConfirmedIso ? String(rec.lastConfirmedIso).trim() : nowIso;
  const summary = scrubMemoryText(
    rec.summary || rec.lesson || rec.value || rec.title || rec.text || ''
  );
  const tags = sanitizeTags(rec.tags);

  const envelope = {
    id,
    personaId: paths.personaId,
    bucket: b,
    scope,
    trustTier,
    classification,
    confidence,
    grpoScore,
    supersedes,
    createdAtIso,
    lastConfirmedIso,
    summary,
    tags,
  };

  if (rec.pinned !== undefined) envelope.pinned = Boolean(rec.pinned);

  // Compact bucket-specific optional fields
  const textFields = [
    'key',
    'value',
    'context',
    'hypothesis',
    'action',
    'verifiedOutcome',
    'failureHash',
    'signature',
    'lesson',
    'fromPersona',
    'toPersona',
    'relation',
    'campaignId',
    'signalType',
    'outcome',
    'entryId',
    'memoryId',
  ];
  for (const field of textFields) {
    if (rec[field] !== undefined && rec[field] !== null && String(rec[field]).trim() !== '') {
      envelope[field] = scrubMemoryText(String(rec[field])).slice(0, 512);
    }
  }
  if (rec.occurrences !== undefined && Number.isFinite(Number(rec.occurrences))) {
    envelope.occurrences = Math.max(1, Math.floor(Number(rec.occurrences)));
  } else if (b === 'dead-ends') {
    envelope.occurrences = 1;
  }
  if (rec.delta !== undefined && Number.isFinite(Number(rec.delta))) {
    envelope.delta = round4(clamp(Number(rec.delta), GRPO_MIN, GRPO_MAX));
  }

  return envelope;
}

function evictToCap(records, cap) {
  if (!cap || records.length <= cap) return records;
  const indexed = records.map((rec, idx) => ({ rec, idx }));
  const sorted = indexed.slice().sort((a, b) => {
    const pinDiff = (a.rec.pinned ? 1 : 0) - (b.rec.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    const scoreA = (Number(a.rec.confidence) || 0.5) + (Number(a.rec.grpoScore) || 0) / 10;
    const scoreB = (Number(b.rec.confidence) || 0.5) + (Number(b.rec.grpoScore) || 0) / 10;
    if (scoreA !== scoreB) return scoreA - scoreB;
    const timeA = Date.parse(a.rec.lastConfirmedIso || a.rec.createdAtIso || 0) || 0;
    const timeB = Date.parse(b.rec.lastConfirmedIso || b.rec.createdAtIso || 0) || 0;
    if (timeA !== timeB) return timeA - timeB;
    return a.idx - b.idx;
  });

  const dropSet = new Set(sorted.slice(0, records.length - cap).map((item) => item.idx));
  return records.filter((_, idx) => !dropSet.has(idx));
}

function parseLearnedSkillMd(rawText, slug, filePath) {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const match = normalized.match(/^---\n([\s\S]{0,16384}?)\n---\n?([\s\S]*)$/);
  const meta = {};
  let body = normalized.trim();
  if (match) {
    for (const line of match[1].split('\n')) {
      const kv = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
      if (!kv) continue;
      const key = kv[1].trim();
      const val = kv[2].trim();
      if (val === 'true') meta[key] = true;
      else if (val === 'false') meta[key] = false;
      else if (val === 'null' || val === '') meta[key] = null;
      else if (val.startsWith('[') && val.endsWith(']')) {
        meta[key] = val
          .slice(1, -1)
          .split(',')
          .map((s) => s.trim().replace(/^["']|["']$/g, ''))
          .filter(Boolean);
      } else if (/^-?\d+(?:\.\d+)?$/.test(val)) {
        meta[key] = Number(val);
      } else {
        meta[key] = val.replace(/^["']|["']$/g, '');
      }
    }
    body = match[2].trim();
  }

  const heading = body.match(/^#\s+(.+)$/m);
  const title = meta.title || (heading ? heading[1].trim() : slug);
  const firstLine = body
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && !l.startsWith('#'));

  return {
    id: meta.id || slug,
    slug,
    personaId: meta.personaId || PERSONA_ID,
    bucket: 'learned-skills',
    scope: meta.scope || 'commercial',
    trustTier: meta.trustTier || 'trusted',
    classification: meta.classification || 'public-safe',
    confidence: round4(clamp(meta.confidence !== undefined ? meta.confidence : 0.85, 0, 1)),
    grpoScore: round4(clamp(meta.grpoScore !== undefined ? meta.grpoScore : 0, GRPO_MIN, GRPO_MAX)),
    supersedes: meta.supersedes || null,
    pinned: Boolean(meta.pinned),
    createdAtIso: meta.createdAtIso || new Date(0).toISOString(),
    lastConfirmedIso: meta.lastConfirmedIso || meta.createdAtIso || new Date(0).toISOString(),
    title,
    summary: meta.summary || firstLine || title,
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    body,
    filePath,
  };
}

function readLearnedSkills(options = {}) {
  const paths = resolveMemoryPaths(options);
  if (!fs.existsSync(paths.learnedSkillsDir)) return [];
  let names = [];
  try {
    names = fs.readdirSync(paths.learnedSkillsDir).sort();
  } catch {
    return [];
  }
  const skills = [];
  for (const name of names) {
    if (!name.endsWith('.md')) continue;
    const slug = name.slice(0, -3);
    if (!SAFE_SLUG_RE.test(slug)) continue;
    const fp = path.join(paths.learnedSkillsDir, name);
    try {
      const raw = readRegularFileBounded(fp, DEFAULT_MAX_CONFIG_BYTES, 'learned skill');
      const parsed = parseLearnedSkillMd(raw, slug, fp);
      if (assertCompartmentSafe(parsed.scope, paths.enclave, raw) !== null) continue;
      skills.push(parsed);
    } catch {
      // Ignore unreadable file
    }
  }
  return skills;
}

function writeLearnedSkill(slug, input, options = {}) {
  const safeSlug = validateSlug(slug, 'learned-skill slug');
  const paths = resolveMemoryPaths(options);

  const rec = typeof input === 'string' ? { summary: input, body: input } : Object.assign({}, input || {});
  const rawPayload = JSON.stringify(rec);

  const authErr = validateMemoryWriteAuthority({
    bucket: 'learned-skills',
    payloadText: rawPayload,
    trustTier: rec.trustTier !== undefined ? rec.trustTier : options.trustTier,
    sourceTrust: rec.sourceTrust !== undefined ? rec.sourceTrust : options.sourceTrust,
    rawContext: options.rawContext || '',
  });
  if (authErr) throw new Error(authErr);

  const sourceEnclave = rec.enclave || rec.scope || options.sourceEnclave || paths.enclave;
  const compErr = assertCompartmentSafe(sourceEnclave, paths.enclave, rawPayload);
  if (compErr) throw new Error(compErr);

  const existing = readLearnedSkills(options);
  const prev = existing.find((s) => s.slug === safeSlug);

  if (!prev && existing.length >= BUCKET_CAPS['learned-skills']) {
    const victims = evictToCap(existing, BUCKET_CAPS['learned-skills'] - 1);
    const keepSet = new Set(victims.map((v) => v.slug));
    for (const item of existing) {
      if (!keepSet.has(item.slug)) {
        try { fs.unlinkSync(item.filePath); } catch { /* ignore */ }
      }
    }
  }

  const nowIso = new Date().toISOString();
  const title = scrubMemoryText(rec.title || (prev && prev.title) || safeSlug);
  const rawBody = rec.body !== undefined ? rec.body : (rec.checklist !== undefined ? rec.checklist : (rec.summary || ''));
  const body = scrubMemoryText(rawBody, { preserveNewlines: true });
  const summary = scrubMemoryText(
    rec.summary || body.split('\n').find((l) => l.trim() && !l.trim().startsWith('#')) || title
  ).slice(0, 280);
  const tags = sanitizeTags(rec.tags !== undefined ? rec.tags : (prev && prev.tags) || []);
  const confidence = round4(
    clamp(rec.confidence !== undefined ? rec.confidence : (prev ? prev.confidence : 0.85), 0, 1)
  );
  const grpoScore = round4(
    clamp(rec.grpoScore !== undefined ? rec.grpoScore : (prev ? prev.grpoScore : 0), GRPO_MIN, GRPO_MAX)
  );
  const pinned = rec.pinned !== undefined ? Boolean(rec.pinned) : Boolean(prev && prev.pinned);
  const supersedes = rec.supersedes ? scrubMemoryText(String(rec.supersedes)).slice(0, 64) : (prev ? prev.supersedes : null);
  const classification = scrubMemoryText(
    rec.classification || (paths.isRegulated ? `${paths.enclave}-enclave` : 'public-safe')
  ).slice(0, 48);
  const createdAtIso = (prev && prev.createdAtIso) || rec.createdAtIso || nowIso;
  const lastConfirmedIso = rec.lastConfirmedIso || nowIso;
  const id = scrubMemoryText(rec.id || (prev && prev.id) || safeSlug).slice(0, 64);

  const bodySection = body.startsWith('#') ? body : `# ${title}\n\n${body || `- [ ] ${summary}`}`;
  const md = [
    '---',
    `id: ${id}`,
    `slug: ${safeSlug}`,
    `personaId: ${paths.personaId}`,
    'bucket: learned-skills',
    `scope: ${paths.enclave}`,
    'trustTier: trusted',
    `classification: ${classification}`,
    `confidence: ${confidence}`,
    `grpoScore: ${grpoScore}`,
    `supersedes: ${supersedes || 'null'}`,
    `pinned: ${pinned}`,
    `createdAtIso: ${createdAtIso}`,
    `lastConfirmedIso: ${lastConfirmedIso}`,
    `summary: "${summary.replace(/"/g, '\\"')}"`,
    `tags: [${tags.join(', ')}]`,
    '---',
    '',
    bodySection,
    '',
  ].join('\n');

  const targetFile = path.join(paths.learnedSkillsDir, `${safeSlug}.md`);
  writeAtomic(targetFile, md);
  return parseLearnedSkillMd(md, safeSlug, targetFile);
}

function readTeamCanon(options = {}) {
  const paths = resolveMemoryPaths(options);
  const empty = {
    enclave: paths.enclave,
    teamSlug: paths.teamSlug,
    positioningThesis: '',
    brandVoice: [],
    complianceFloor: [],
    decisions: [],
    updatedAtIso: null,
  };
  if (!fs.existsSync(paths.canonTruthFile)) return empty;
  try {
    const raw = readRegularFileBounded(paths.canonTruthFile, DEFAULT_MAX_CONFIG_BYTES, 'team canon');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return empty;
    const compErr = assertCompartmentSafe(parsed.enclave || parsed.scope || paths.enclave, paths.enclave, raw);
    if (compErr) throw new Error(compErr);
    return Object.assign({}, empty, parsed, { enclave: paths.enclave, teamSlug: paths.teamSlug });
  } catch (err) {
    if (err && String(err.message || '').includes('Compliance Compartment Wall')) throw err;
    return empty;
  }
}

function writeTeamCanon(canonData = {}, options = {}) {
  const paths = resolveMemoryPaths(options);
  const rawStr = JSON.stringify(canonData || {});
  const sourceEnclave = canonData.enclave || canonData.scope || options.sourceEnclave || paths.enclave;
  const compErr = assertCompartmentSafe(sourceEnclave, paths.enclave, rawStr);
  if (compErr) throw new Error(compErr);

  const cleanList = (arr, limit = 20) =>
    Array.isArray(arr)
      ? arr.map((v) => scrubMemoryText(String(v || '')).slice(0, 200)).filter(Boolean).slice(0, limit)
      : [];

  const payload = {
    enclave: paths.enclave,
    teamSlug: paths.teamSlug,
    positioningThesis: scrubMemoryText(String(canonData.positioningThesis || '')).slice(0, 280),
    brandVoice: cleanList(canonData.brandVoice, 16),
    complianceFloor: cleanList(canonData.complianceFloor, 16),
    decisions: cleanList(canonData.decisions, 24),
    updatedAtIso: new Date().toISOString(),
  };

  writeAtomic(paths.canonTruthFile, `${JSON.stringify(payload, null, 2)}\n`);
  return payload;
}

function readCausalGraph(options = {}) {
  const paths = resolveMemoryPaths(options);
  return readJsonlFile(paths.causalGraphFile, paths.enclave);
}

function appendCausalLink(link = {}, options = {}) {
  const paths = resolveMemoryPaths(options);
  const rawStr = JSON.stringify(link || {});
  const sourceEnclave = link.enclave || link.scope || options.sourceEnclave || paths.enclave;
  const compErr = assertCompartmentSafe(sourceEnclave, paths.enclave, rawStr);
  if (compErr) throw new Error(compErr);

  const existing = readCausalGraph(options);
  const record = buildUnifiedRecord(
    'causal-graph',
    Object.assign({ fromPersona: paths.personaId }, link || {}),
    paths,
    existing.length
  );
  const line = serializeJsonlRecord(record);
  appendJsonlLineSafe(paths.causalGraphFile, line);
  return record;
}

function readGrpoSignals(options = {}) {
  const paths = resolveMemoryPaths(options);
  return readJsonlFile(paths.grpoSignalsFile, paths.enclave);
}

function scoreMemoryOutcome(entryId, outcomeOrDelta, options = {}) {
  const targetId = String(entryId || '').trim();
  if (!targetId) return { ok: false, id: '', error: 'Missing entryId' };

  const paths = resolveMemoryPaths(options);
  let delta = 0;
  let signalType = 'custom';
  if (typeof outcomeOrDelta === 'number' && Number.isFinite(outcomeOrDelta)) {
    delta = outcomeOrDelta;
  } else if (typeof outcomeOrDelta === 'string') {
    signalType = outcomeOrDelta.trim().toLowerCase();
    delta = Object.prototype.hasOwnProperty.call(GRPO_OUTCOME_DELTAS, signalType)
      ? GRPO_OUTCOME_DELTAS[signalType]
      : (Number.isFinite(Number(outcomeOrDelta)) ? Number(outcomeOrDelta) : 0);
  } else if (outcomeOrDelta && typeof outcomeOrDelta === 'object') {
    signalType = String(outcomeOrDelta.signalType || outcomeOrDelta.outcome || 'custom').trim().toLowerCase();
    if (outcomeOrDelta.delta !== undefined && Number.isFinite(Number(outcomeOrDelta.delta))) {
      delta = Number(outcomeOrDelta.delta);
    } else if (Object.prototype.hasOwnProperty.call(GRPO_OUTCOME_DELTAS, signalType)) {
      delta = GRPO_OUTCOME_DELTAS[signalType];
    }
  }

  for (const bucket of ['preferences', 'insights', 'dead-ends']) {
    const file = bucketFilePath(bucket, paths);
    const records = readJsonlFile(file, paths.enclave);
    const idx = records.findIndex((r) => r.id === targetId);
    if (idx >= 0) {
      const prevScore = Number.isFinite(Number(records[idx].grpoScore)) ? Number(records[idx].grpoScore) : 0;
      const nextScore = round4(clamp(prevScore + delta, GRPO_MIN, GRPO_MAX));
      records[idx] = Object.assign({}, records[idx], {
        grpoScore: nextScore,
        lastConfirmedIso: delta > 0 ? new Date().toISOString() : records[idx].lastConfirmedIso,
      });
      writeJsonlFileAtomic(file, records);
      return { ok: true, id: targetId, bucket, previousScore: prevScore, grpoScore: nextScore, entry: records[idx] };
    }
  }

  const skills = readLearnedSkills(options);
  const skill = skills.find((s) => s.id === targetId || s.slug === targetId);
  if (skill) {
    const prevScore = Number.isFinite(Number(skill.grpoScore)) ? Number(skill.grpoScore) : 0;
    const nextScore = round4(clamp(prevScore + delta, GRPO_MIN, GRPO_MAX));
    const updated = writeLearnedSkill(
      skill.slug,
      Object.assign({}, skill, {
        grpoScore: nextScore,
        lastConfirmedIso: delta > 0 ? new Date().toISOString() : skill.lastConfirmedIso,
      }),
      options
    );
    return { ok: true, id: targetId, bucket: 'learned-skills', previousScore: prevScore, grpoScore: nextScore, entry: updated };
  }

  return { ok: false, id: targetId, error: `Memory entry "${targetId}" not found in scope "${paths.enclave}"` };
}

function recordGrpoSignal(signal = {}, options = {}) {
  const paths = resolveMemoryPaths(options);
  const input = typeof signal === 'string' ? { signalType: signal } : Object.assign({}, signal || {});
  const sourceEnclave = input.enclave || input.scope || options.sourceEnclave || paths.enclave;
  const targetEnclave = options.exportToGlobal
    ? 'global'
    : (options.targetEnclave || paths.enclave);

  const compErr = assertCompartmentSafe(sourceEnclave, targetEnclave, JSON.stringify(input));
  if (compErr) throw new Error(compErr);

  const signalType = String(input.signalType || input.outcome || 'claim_verified').trim().toLowerCase();
  const defaultDelta = Object.prototype.hasOwnProperty.call(GRPO_OUTCOME_DELTAS, signalType)
    ? GRPO_OUTCOME_DELTAS[signalType]
    : 0;
  const delta = round4(
    clamp(input.delta !== undefined ? Number(input.delta) : defaultDelta, GRPO_MIN, GRPO_MAX)
  );

  const entryId = input.entryId || input.memoryId || null;
  let scoreResult = null;
  if (entryId && options.updateEntry !== false) {
    scoreResult = scoreMemoryOutcome(entryId, { signalType, delta }, options);
  }

  const grpoScore = scoreResult && scoreResult.ok
    ? scoreResult.grpoScore
    : round4(clamp(input.grpoScore !== undefined ? Number(input.grpoScore) : delta, GRPO_MIN, GRPO_MAX));

  const existing = readGrpoSignals(options);
  const record = buildUnifiedRecord(
    'grpo-signals',
    {
      id: input.id || `st-grpo-${String(existing.length + 1).padStart(3, '0')}`,
      trustTier: 'trusted',
      confidence: input.confidence !== undefined ? input.confidence : 0.9,
      grpoScore,
      signalType,
      outcome: signalType,
      delta,
      entryId: entryId || undefined,
      campaignId: input.campaignId || undefined,
      summary:
        input.summary ||
        `GRPO ${signalType} (${delta >= 0 ? '+' : ''}${delta})${entryId ? ` for ${entryId}` : ''}`,
      tags: Array.isArray(input.tags) ? input.tags : ['grpo', signalType],
    },
    paths,
    existing.length
  );

  const line = serializeJsonlRecord(record);
  appendJsonlLineSafe(paths.grpoSignalsFile, line);
  return {
    signal: record,
    updatedEntry: scoreResult && scoreResult.ok ? scoreResult.entry : null,
    grpoScore,
    file: paths.grpoSignalsFile,
  };
}

function readMemoryStore(options = {}) {
  const paths = resolveMemoryPaths(options);
  const preferences = readJsonlFile(paths.preferencesFile, paths.enclave);
  const insights = readJsonlFile(paths.insightsFile, paths.enclave);
  const learnedSkills = readLearnedSkills(options);
  const deadEnds = readJsonlFile(paths.deadEndsFile, paths.enclave);
  const teamCanon = readTeamCanon(options);
  const causalGraph = readCausalGraph(options);
  const grpoSignals = readGrpoSignals(options);

  return {
    enclave: paths.enclave,
    isRegulated: paths.isRegulated,
    teamSlug: paths.teamSlug,
    personaId: paths.personaId,
    paths,
    caps: Object.assign({}, BUCKET_CAPS),
    counts: {
      preferences: preferences.length,
      insights: insights.length,
      'learned-skills': learnedSkills.length,
      'dead-ends': deadEnds.length,
      'causal-graph': causalGraph.length,
      'grpo-signals': grpoSignals.length,
    },
    buckets: {
      preferences,
      insights,
      'learned-skills': learnedSkills,
      'dead-ends': deadEnds,
    },
    teamCanon,
    causalGraph,
    grpoSignals,
  };
}

function addMemoryEntry(bucket, entry, options = {}) {
  const b = normalizeBucketName(bucket);
  if (!Object.prototype.hasOwnProperty.call(BUCKET_CAPS, b)) {
    throw new Error(`Unsupported Tier 1 memory bucket "${bucket}". Allowed: ${Object.keys(BUCKET_CAPS).join(', ')}`);
  }

  if (b === 'learned-skills') {
    const slug = (entry && typeof entry === 'object' && (entry.slug || entry.id)) || options.slug;
    if (!slug) throw new Error('learned-skills entry requires a valid slug');
    return writeLearnedSkill(slug, entry, options);
  }

  const paths = resolveMemoryPaths(options);
  const rec = typeof entry === 'string' ? { summary: entry } : Object.assign({}, entry || {});
  const rawPayload = JSON.stringify(rec);

  const authErr = validateMemoryWriteAuthority({
    bucket: b,
    payloadText: rawPayload,
    trustTier: rec.trustTier !== undefined ? rec.trustTier : options.trustTier,
    sourceTrust: rec.sourceTrust !== undefined ? rec.sourceTrust : options.sourceTrust,
    rawContext: options.rawContext || '',
  });
  if (authErr) throw new Error(authErr);

  const sourceEnclave = rec.enclave || rec.scope || options.sourceEnclave || paths.enclave;
  const compErr = assertCompartmentSafe(sourceEnclave, paths.enclave, rawPayload);
  if (compErr) throw new Error(compErr);

  const filePath = bucketFilePath(b, paths);
  const existing = readJsonlFile(filePath, paths.enclave);
  const envelope = buildUnifiedRecord(b, rec, paths, existing.length);

  const normSummary = envelope.summary.toLowerCase();
  const matchIdx = existing.findIndex((item) => {
    if (item.id === envelope.id) return true;
    if (b === 'dead-ends' && envelope.failureHash && item.failureHash === envelope.failureHash) return true;
    return Boolean(normSummary && String(item.summary || '').toLowerCase() === normSummary);
  });

  let nextList;
  let needsRewrite = false;
  let saved = envelope;

  if (matchIdx >= 0) {
    const prev = existing[matchIdx];
    saved = Object.assign({}, prev, envelope, {
      id: prev.id,
      createdAtIso: prev.createdAtIso || envelope.createdAtIso,
      lastConfirmedIso: envelope.lastConfirmedIso,
      pinned: envelope.pinned !== undefined ? envelope.pinned : Boolean(prev.pinned),
      confidence: round4(Math.max(Number(prev.confidence) || 0, Number(envelope.confidence) || 0)),
      grpoScore: rec.grpoScore !== undefined ? envelope.grpoScore : (Number(prev.grpoScore) || 0),
      tags: Array.from(new Set([...(prev.tags || []), ...(envelope.tags || [])])).slice(0, 12),
    });
    if (b === 'dead-ends') {
      saved.occurrences = (Number(prev.occurrences) || 1) + 1;
    }
    nextList = existing.slice();
    nextList[matchIdx] = saved;
    needsRewrite = true;
  } else {
    nextList = existing.slice();
    if (envelope.supersedes) {
      const supIdx = nextList.findIndex((item) => item.id === envelope.supersedes);
      if (supIdx >= 0) {
        nextList.splice(supIdx, 1);
        needsRewrite = true;
      }
    }
    nextList.push(saved);
  }

  const cap = BUCKET_CAPS[b];
  if (nextList.length > cap) {
    nextList = evictToCap(nextList, cap);
    needsRewrite = true;
  }

  if (needsRewrite) {
    writeJsonlFileAtomic(filePath, nextList);
  } else {
    const line = serializeJsonlRecord(saved);
    appendJsonlLineSafe(filePath, line);
  }

  return saved;
}

function tokenize(text) {
  return String(text || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 2);
}

/**
 * Deviation-Driven Memory Injection bounded strictly to [500, 10000] chars
 * (default 6000 chars ~ 1,500 tokens, hard ceiling 10000 chars ~ 2,500 tokens).
 */
function selectMemoryForTurn(options = {}) {
  const env = options.env || process.env;
  const paths = resolveMemoryPaths(options);
  const rawMax = options.maxChars !== undefined
    ? Number(options.maxChars)
    : (env.STORYTELLER_MEMORY_CHARS !== undefined ? Number(env.STORYTELLER_MEMORY_CHARS) : DEFAULT_MEMORY_CHARS);
  const maxChars = Math.floor(
    clamp(Number.isFinite(rawMax) ? rawMax : DEFAULT_MEMORY_CHARS, MIN_MEMORY_CHARS, MAX_MEMORY_CHARS)
  );
  const topK = Math.max(1, Number(options.topK) || 12);

  const store = readMemoryStore(options);
  const decayedPrefs = decayStalePreferences(store.buckets.preferences, options.nowIso, options.halfLifeDays);
  const allEntries = [
    ...decayedPrefs,
    ...store.buckets.insights,
    ...store.buckets['learned-skills'],
    ...store.buckets['dead-ends'],
  ];

  const queryParts = [
    options.task || '',
    options.query || '',
    options.icp || '',
    options.failureSignature || '',
    ...(Array.isArray(options.tags) ? options.tags : []),
  ];
  const queryTokens = new Set(tokenize(queryParts.join(' ')));
  const failureSigLow = String(options.failureSignature || '').trim().toLowerCase();
  const icpLow = String(options.icp || '').trim().toLowerCase();

  const scored = allEntries.map((entry) => {
    const haystack = [
      entry.summary,
      entry.title,
      entry.key,
      entry.value,
      entry.context,
      entry.hypothesis,
      entry.action,
      entry.verifiedOutcome,
      entry.failureHash,
      entry.signature,
      entry.lesson,
      ...(Array.isArray(entry.tags) ? entry.tags : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();

    let hits = 0;
    if (queryTokens.size > 0) {
      const entryTokens = new Set(tokenize(haystack));
      for (const tok of queryTokens) {
        if (entryTokens.has(tok) || haystack.includes(tok)) hits += 1;
      }
    }
    const overlap = queryTokens.size > 0 ? hits / queryTokens.size : 0;
    const failureBoost =
      failureSigLow &&
      ((entry.failureHash && String(entry.failureHash).toLowerCase() === failureSigLow) ||
        (entry.signature && String(entry.signature).toLowerCase().includes(failureSigLow)) ||
        haystack.includes(failureSigLow))
        ? 2.0
        : 0;
    const icpBoost = icpLow && haystack.includes(icpLow) ? 1.0 : 0;
    const pinBonus = entry.pinned ? 1.2 : 0;
    const conf = clamp(entry.confidence !== undefined ? entry.confidence : 0.7, 0, 1);
    const normGrpo = clamp(entry.grpoScore !== undefined ? entry.grpoScore : 0, GRPO_MIN, GRPO_MAX) / 10;

    const score = round4(overlap * 3.5 + failureBoost + icpBoost + pinBonus + conf * 0.8 + normGrpo * 1.0);
    return { entry, score, hits };
  });

  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const pinDiff = (b.entry.pinned ? 1 : 0) - (a.entry.pinned ? 1 : 0);
    if (pinDiff !== 0) return pinDiff;
    return (Number(b.entry.grpoScore) || 0) - (Number(a.entry.grpoScore) || 0);
  });

  const headerLines = [`StoryTeller 3-Tier Memory [scope=${paths.enclave}, team=${paths.teamSlug}]:`];
  const canon = store.teamCanon;
  if (canon && (canon.positioningThesis || (canon.complianceFloor && canon.complianceFloor.length > 0))) {
    const parts = [];
    if (canon.positioningThesis) parts.push(`thesis="${canon.positioningThesis.slice(0, 140)}"`);
    if (Array.isArray(canon.complianceFloor) && canon.complianceFloor.length > 0) {
      parts.push(`floor=[${canon.complianceFloor.slice(0, 3).join('; ')}]`);
    }
    headerLines.push(`Team Canon: ${parts.join(' | ')}`);
  }

  let text = `${headerLines.join('\n')}\n`;
  const selected = [];

  for (const item of scored) {
    if (selected.length >= topK) break;
    const e = item.entry;
    const pinTag = e.pinned ? ' [PIN]' : '';
    const tagStr = Array.isArray(e.tags) && e.tags.length > 0 ? ` {${e.tags.slice(0, 4).join(',')}}` : '';
    const line = `- [${e.bucket}/${e.id}]${pinTag} (conf=${e.confidence}, grpo=${e.grpoScore})${tagStr}: ${e.summary}\n`;
    if (text.length + line.length > maxChars) {
      if (selected.length === 0) {
        const room = maxChars - text.length - 4;
        if (room > 20) {
          text += `${line.slice(0, room)}...\n`;
          selected.push(e);
        }
      }
      break;
    }
    text += line;
    selected.push(e);
  }

  if (selected.length === 0) {
    text = `${text}- (no stored memories in active scope)\n`;
  }

  const finalText = text.trimEnd().slice(0, maxChars);
  return {
    enclave: paths.enclave,
    teamSlug: paths.teamSlug,
    maxChars,
    selected,
    canon,
    text: finalText,
    charCount: finalText.length,
  };
}

function inspectMemory(options = {}) {
  const store = readMemoryStore(options);
  const snapshot = {
    enclave: store.enclave,
    isRegulated: store.isRegulated,
    teamSlug: store.teamSlug,
    paths: store.paths,
    caps: store.caps,
    counts: store.counts,
    buckets: store.buckets,
    teamCanon: store.teamCanon,
    recentGrpoSignals: store.grpoSignals.slice(-5),
  };
  snapshot.formatted = formatMemoryInspector('inspect', snapshot);
  return snapshot;
}

function pinMemoryEntry(entryId, options = {}) {
  const targetId = String(entryId || '').trim();
  if (!targetId) return { ok: false, id: '', error: 'Missing memory entry id' };

  const paths = resolveMemoryPaths(options);
  const pinned = options.pinned !== undefined ? Boolean(options.pinned) : true;
  const nowIso = new Date().toISOString();

  for (const bucket of ['preferences', 'insights', 'dead-ends']) {
    const file = bucketFilePath(bucket, paths);
    const records = readJsonlFile(file, paths.enclave);
    const idx = records.findIndex((r) => r.id === targetId);
    if (idx >= 0) {
      records[idx] = Object.assign({}, records[idx], {
        pinned,
        lastConfirmedIso: pinned ? nowIso : records[idx].lastConfirmedIso,
      });
      writeJsonlFileAtomic(file, records);
      return { ok: true, id: targetId, bucket, pinned, entry: records[idx] };
    }
  }

  const skills = readLearnedSkills(options);
  const skill = skills.find((s) => s.id === targetId || s.slug === targetId);
  if (skill) {
    const updated = writeLearnedSkill(
      skill.slug,
      Object.assign({}, skill, { pinned, lastConfirmedIso: pinned ? nowIso : skill.lastConfirmedIso }),
      options
    );
    return { ok: true, id: targetId, bucket: 'learned-skills', pinned, entry: updated };
  }

  return { ok: false, id: targetId, error: `Memory entry "${targetId}" not found` };
}

function editMemoryEntry(entryId, newTextOrPatch, options = {}) {
  const targetId = String(entryId || '').trim();
  if (!targetId) return { ok: false, id: '', error: 'Missing memory entry id' };

  const patch = typeof newTextOrPatch === 'string'
    ? { summary: newTextOrPatch }
    : Object.assign({}, newTextOrPatch || {});
  const nextSummary = String(patch.summary || patch.text || '').trim();
  if (!nextSummary) return { ok: false, id: targetId, error: 'Missing updated memory text' };

  const paths = resolveMemoryPaths(options);
  const rawPayload = JSON.stringify(patch);
  const nowIso = new Date().toISOString();

  for (const bucket of ['preferences', 'insights', 'dead-ends']) {
    const file = bucketFilePath(bucket, paths);
    const records = readJsonlFile(file, paths.enclave);
    const idx = records.findIndex((r) => r.id === targetId);
    if (idx >= 0) {
      const authErr = validateMemoryWriteAuthority({
        bucket,
        payloadText: rawPayload,
        trustTier: patch.trustTier !== undefined ? patch.trustTier : options.trustTier,
        sourceTrust: patch.sourceTrust !== undefined ? patch.sourceTrust : options.sourceTrust,
        rawContext: options.rawContext || '',
      });
      if (authErr) return { ok: false, id: targetId, bucket, blocked: true, error: authErr };

      const compErr = assertCompartmentSafe(
        patch.enclave || options.sourceEnclave || paths.enclave,
        paths.enclave,
        rawPayload
      );
      if (compErr) return { ok: false, id: targetId, bucket, blocked: true, error: compErr };

      records[idx] = Object.assign({}, records[idx], {
        summary: scrubMemoryText(nextSummary),
        ...(patch.tags !== undefined ? { tags: sanitizeTags(patch.tags) } : {}),
        lastConfirmedIso: nowIso,
      });
      writeJsonlFileAtomic(file, records);
      return { ok: true, id: targetId, bucket, entry: records[idx] };
    }
  }

  const skills = readLearnedSkills(options);
  const skill = skills.find((s) => s.id === targetId || s.slug === targetId);
  if (skill) {
    const authErr = validateMemoryWriteAuthority({
      bucket: 'learned-skills',
      payloadText: rawPayload,
      trustTier: patch.trustTier !== undefined ? patch.trustTier : options.trustTier,
      sourceTrust: patch.sourceTrust !== undefined ? patch.sourceTrust : options.sourceTrust,
      rawContext: options.rawContext || '',
    });
    if (authErr) return { ok: false, id: targetId, bucket: 'learned-skills', blocked: true, error: authErr };

    const compErr = assertCompartmentSafe(
      patch.enclave || options.sourceEnclave || paths.enclave,
      paths.enclave,
      rawPayload
    );
    if (compErr) return { ok: false, id: targetId, bucket: 'learned-skills', blocked: true, error: compErr };

    const updated = writeLearnedSkill(
      skill.slug,
      Object.assign({}, skill, {
        summary: scrubMemoryText(nextSummary),
        body: scrubMemoryText(patch.body !== undefined ? patch.body : nextSummary, { preserveNewlines: true }),
        ...(patch.tags !== undefined ? { tags: sanitizeTags(patch.tags) } : {}),
        lastConfirmedIso: nowIso,
      }),
      options
    );
    return { ok: true, id: targetId, bucket: 'learned-skills', entry: updated };
  }

  return { ok: false, id: targetId, error: `Memory entry "${targetId}" not found` };
}

function forgetMemoryEntry(entryId, options = {}) {
  const targetId = String(entryId || '').trim();
  if (!targetId) return { ok: false, id: '', error: 'Missing memory entry id' };

  const paths = resolveMemoryPaths(options);

  for (const bucket of ['preferences', 'insights', 'dead-ends']) {
    const file = bucketFilePath(bucket, paths);
    const records = readJsonlFile(file, paths.enclave);
    const idx = records.findIndex((r) => r.id === targetId);
    if (idx >= 0) {
      const [removed] = records.splice(idx, 1);
      writeJsonlFileAtomic(file, records);
      return { ok: true, id: targetId, bucket, removed };
    }
  }

  const skills = readLearnedSkills(options);
  const skill = skills.find((s) => s.id === targetId || s.slug === targetId);
  if (skill) {
    try { fs.unlinkSync(skill.filePath); } catch { /* already gone */ }
    return { ok: true, id: targetId, bucket: 'learned-skills', removed: skill };
  }

  return { ok: false, id: targetId, error: `Memory entry "${targetId}" not found` };
}

function resetMemoryStore(options = {}) {
  const paths = resolveMemoryPaths(options);
  const target = normalizeBucketName(options.bucket || 'all');
  const cleared = [];

  const unlinkIfPresent = (fp, name) => {
    if (fs.existsSync(fp)) {
      fs.unlinkSync(fp);
      cleared.push(name);
    }
  };

  const clearSkills = () => {
    if (fs.existsSync(paths.learnedSkillsDir)) {
      let removedAny = false;
      for (const name of fs.readdirSync(paths.learnedSkillsDir)) {
        if (name.endsWith('.md')) {
          fs.unlinkSync(path.join(paths.learnedSkillsDir, name));
          removedAny = true;
        }
      }
      if (removedAny) cleared.push('learned-skills');
    }
  };

  if (target === 'all') {
    unlinkIfPresent(paths.preferencesFile, 'preferences');
    unlinkIfPresent(paths.insightsFile, 'insights');
    unlinkIfPresent(paths.deadEndsFile, 'dead-ends');
    clearSkills();
  } else if (target === 'preferences') {
    unlinkIfPresent(paths.preferencesFile, 'preferences');
  } else if (target === 'insights') {
    unlinkIfPresent(paths.insightsFile, 'insights');
  } else if (target === 'dead-ends') {
    unlinkIfPresent(paths.deadEndsFile, 'dead-ends');
  } else if (target === 'learned-skills') {
    clearSkills();
  } else {
    return { ok: false, enclave: paths.enclave, cleared: [], error: `Unknown memory bucket "${options.bucket}"` };
  }

  return { ok: true, enclave: paths.enclave, teamSlug: paths.teamSlug, cleared };
}

function formatMemoryInspector(verbOrSnapshot, result) {
  let verb = 'inspect';
  let payload = result;

  if (verbOrSnapshot && typeof verbOrSnapshot === 'object') {
    verb = 'inspect';
    payload = verbOrSnapshot;
  } else {
    verb = String(verbOrSnapshot || 'inspect').trim().toLowerCase();
  }

  if (verb === 'inspect' || verb === 'list') {
    const snap = payload && payload.counts ? payload : inspectMemory(payload || {});
    const scopeLabel = snap.isRegulated ? `enclaves/${snap.enclave}` : 'commercial';
    const lines = [
      `StoryTeller 3-Tier Memory Inspector [scope=${scopeLabel} · team=${snap.teamSlug}]`,
      `Buckets: preferences ${snap.counts.preferences}/${BUCKET_CAPS.preferences} | insights ${snap.counts.insights}/${BUCKET_CAPS.insights} | learned-skills ${snap.counts['learned-skills']}/${BUCKET_CAPS['learned-skills']} | dead-ends ${snap.counts['dead-ends']}/${BUCKET_CAPS['dead-ends']} | grpo-signals ${snap.counts['grpo-signals']}`,
    ];
    for (const [label, key] of [
      ['Preferences', 'preferences'],
      ['Insights', 'insights'],
      ['Learned Skills', 'learned-skills'],
      ['Dead Ends', 'dead-ends'],
    ]) {
      const items = (snap.buckets && snap.buckets[key]) || [];
      if (items.length === 0) continue;
      lines.push(`${label}:`);
      for (const item of items.slice(0, 6)) {
        const pin = item.pinned ? ' [PIN]' : '';
        lines.push(`- ${item.id}${pin} (conf=${item.confidence}, grpo=${item.grpoScore}): ${item.summary}`);
      }
    }
    if (lines.length === 2) {
      lines.push('- (empty — no entries recorded in active scope)');
    }
    return lines.join('\n');
  }

  if (!payload || typeof payload !== 'object') {
    return `StoryTeller Memory Inspector (${verb}): no result payload.`;
  }
  if (!payload.ok) {
    return `StoryTeller Memory Inspector (${verb}) failed: ${payload.error || 'unknown error'}`;
  }
  if (verb === 'pin') {
    return `Pinned memory entry "${payload.id}" in ${payload.bucket} (anti-rut decay disabled).`;
  }
  if (verb === 'edit') {
    return `Updated memory entry "${payload.id}" in ${payload.bucket}: ${payload.entry && payload.entry.summary ? payload.entry.summary : 'saved'}.`;
  }
  if (verb === 'forget') {
    return `Forgot memory entry "${payload.id}" from ${payload.bucket}.`;
  }
  if (verb === 'reset') {
    const list = Array.isArray(payload.cleared) && payload.cleared.length > 0 ? payload.cleared.join(', ') : 'none (already empty)';
    return `Reset StoryTeller Tier 1 memory in scope "${payload.enclave}": cleared [${list}].`;
  }
  return `StoryTeller Memory Inspector (${verb}): ok.`;
}

module.exports = {
  PERSONA_ID,
  MAX_JSONL_BYTES,
  DEFAULT_MEMORY_CHARS,
  MIN_MEMORY_CHARS,
  MAX_MEMORY_CHARS,
  DEFAULT_HALF_LIFE_DAYS,
  GRPO_MIN,
  GRPO_MAX,
  ALLOWED_ENCLAVES,
  REGULATED_ENCLAVES,
  REGULATED_MARKERS,
  UNTRUSTED_WRAPPERS,
  SAFE_SLUG_RE,
  BUCKET_CAPS,
  GRPO_OUTCOME_DELTAS,
  validateSlug,
  normalizeBucketName,
  detectRegulatedMarker,
  scrubMemoryText,
  resolveMemoryPaths,
  assertCompartmentSafe,
  validateMemoryWriteAuthority,
  decayStalePreferences,
  serializeJsonlRecord,
  readMemoryStore,
  addMemoryEntry,
  readLearnedSkills,
  writeLearnedSkill,
  readTeamCanon,
  writeTeamCanon,
  readCausalGraph,
  appendCausalLink,
  readGrpoSignals,
  recordGrpoSignal,
  scoreMemoryOutcome,
  selectMemoryForTurn,
  inspectMemory,
  pinMemoryEntry,
  editMemoryEntry,
  forgetMemoryEntry,
  resetMemoryStore,
  formatMemoryInspector,
};
