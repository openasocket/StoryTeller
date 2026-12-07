'use strict';
// Single-owner Campaign & Positioning Ledger (.storyteller.json), lock-free .rainmaker-inbox.jsonl writer,
// read-only VIBES & Crew Spark interop, 13-Persona Crew peer discovery, compact token-budgeted digest,
// and all 3 canonical Crew wire envelopes ([STORYTELLER-CAMPAIGN], [CREW-PUSHBACK], [CREW-SYNC]).
// Zero external dependencies, no network calls.

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');
const { execFileSync } = require('child_process');
const {
  normalizePersona,
  personaLabel,
  crewConfigDir,
  writeAtomic,
} = require('./lib');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  readRegularFileBounded,
  appendFileNoFollow,
} = require('../lib/fs-safe');
const {
  MAX_JSONL_BYTES,
  ALLOWED_ENCLAVES,
  REGULATED_ENCLAVES,
  SAFE_SLUG_RE,
  assertCompartmentSafe,
  validateMemoryWriteAuthority,
} = require('./memory');

const STORYTELLER_FILE = '.storyteller.json';
const RAINMAKER_INBOX_FILE = '.rainmaker-inbox.jsonl';
const DIGEST_MAX_CHARS = 3200; // <= 800 tokens hard ceiling

// All 12 sibling single-owner Crew stores for 13-Persona Crew Universe peer discovery.
const CREW_PEER_FILES = {
  headhoncho: '.headhoncho.json',
  rainmaker: '.rainmaker.json',
  propellerhead: '.propellerhead.json',
  neckbeard: '.neckbeard.json',
  hipster: '.hipster.json',
  edgelord: '.edgelord.json',
  infrasmith: '.infrasmith.json',
  cloutchaser: '.cloutchaser.json',
  userchamp: '.userchamp.json',
  redline: '.redline.json',
  measureup: '.measureup.json',
  dealmaker: '.dealmaker.json',
};

// Strictly censored patterns: URLs, IPv4, IPv6, email addresses, internal hostnames, absolute local paths, and API keys/secrets.
const SENSITIVE_TEXT = /(?:https?:\/\/\S+|-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----|\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b|(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}\b|(?<![A-Za-z0-9._-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:internal|corp|local|lan|amazonaws\.com|rds\.amazonaws\.com|svc\.cluster\.local)\b|(?:\/Users\/|\/home\/|\/private\/(?:var|tmp|etc)\/|\/var\/folders\/|\/etc\/|\/tmp\/|\/root\/|\/Volumes\/)\S+|~[A-Za-z0-9._-]*\/\S+|[A-Za-z]:\\(?:Users|Windows|Program Files|Temp|Documents|[^\s"'<>]+)|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{16,}|sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}|(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35})\b)/gi;

// Multi-view RT-GATE-01 de-obfuscation constants (matching Crew/crates/crew-core/src/guard.rs).
const MAX_DECODE_DEPTH = 3;
const MAX_BASE64_CANDIDATES = 128;
const MAX_BASE64_DECODED_BYTES = 4096;
const INVISIBLE_CHAR_RE =
  /[\u0000\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF\uFFA0]|[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;
const BASE64_SPAN_RE = /[A-Za-z0-9+/_-]{12,}={0,2}/g;
const UTF8_FATAL_DECODER = new TextDecoder('utf-8', { fatal: true });

function stripInvisibleChars(input) {
  return String(input || '').replace(INVISIBLE_CHAR_RE, '');
}

function normalizeUnicode(input) {
  return stripInvisibleChars(input)
    .normalize('NFKC')
    .replace(/[\u2215\u2044\u29F8\uFF0F]/g, '/')
    .replace(/[\u29F5\u29F9\uFE68\uFF3C]/g, '\\')
    .replace(/[\u2024\u3002\uFF0E\uFF61]/g, '.');
}

function collapseDoubleEscapedHexPrefixes(input) {
  return String(input || '').replace(/\\\\(?=(?:[uU][0-9a-fA-F]{4}|[xX][0-9a-fA-F]{2}))/g, '\\');
}

function decodeEscapesOnce(input, decodeControlAndSlashes = true) {
  const s = String(input || '');
  let out = '';
  let i = 0;
  const len = s.length;

  while (i < len) {
    if (s[i] === '\\' && i + 1 < len) {
      const next = s[i + 1];
      if ((next === 'u' || next === 'U') && i + 6 <= len) {
        const hex = s.slice(i + 2, i + 6);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          const codeUnit = parseInt(hex, 16);
          if (
            codeUnit >= 0xd800 &&
            codeUnit <= 0xdbff &&
            i + 12 <= len &&
            s[i + 6] === '\\' &&
            (s[i + 7] === 'u' || s[i + 7] === 'U')
          ) {
            const lowHex = s.slice(i + 8, i + 12);
            if (/^[0-9a-fA-F]{4}$/.test(lowHex)) {
              const lowUnit = parseInt(lowHex, 16);
              if (lowUnit >= 0xdc00 && lowUnit <= 0xdfff) {
                const cp = 0x10000 + (((codeUnit - 0xd800) << 10) | (lowUnit - 0xdc00));
                out += String.fromCodePoint(cp);
                i += 12;
                continue;
              }
            }
          }
          out += String.fromCharCode(codeUnit);
          i += 6;
          continue;
        }
      }

      if ((next === 'x' || next === 'X') && i + 4 <= len) {
        const hex = s.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
          continue;
        }
      }

      if (next === '/') {
        out += '/';
        i += 2;
        continue;
      }

      if (decodeControlAndSlashes) {
        if (next === '\\') {
          out += '\\';
          i += 2;
          continue;
        }
        if (next === '"') {
          out += '"';
          i += 2;
          continue;
        }
        if (next === 'n') {
          out += '\n';
          i += 2;
          continue;
        }
        if (next === 'r') {
          out += '\r';
          i += 2;
          continue;
        }
        if (next === 't') {
          out += '\t';
          i += 2;
          continue;
        }
      }
    }
    out += s[i];
    i += 1;
  }

  return out;
}

function decodeJsonEscapes(input, decodeControlAndSlashes = true) {
  let current = stripInvisibleChars(input);
  for (let pass = 0; pass < MAX_DECODE_DEPTH; pass += 1) {
    const pre = collapseDoubleEscapedHexPrefixes(current);
    const next = decodeEscapesOnce(pre, decodeControlAndSlashes);
    if (next === current) break;
    current = next;
  }
  return current;
}

function decodeUrlPercentOnce(input) {
  const s = String(input || '');
  if (!s.includes('%')) return { text: s, changed: false };
  const bytes = [];
  let changed = false;
  for (let i = 0; i < s.length; ) {
    if (s[i] === '%' && i + 2 < s.length && /^[0-9a-fA-F]{2}$/.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      changed = true;
      i += 3;
    } else {
      const cp = s.codePointAt(i);
      const ch = String.fromCodePoint(cp);
      const encoded = Buffer.from(ch, 'utf8');
      for (const b of encoded) bytes.push(b);
      i += ch.length;
    }
  }
  if (!changed) return { text: s, changed: false };
  return { text: Buffer.from(bytes).toString('utf8'), changed: true };
}

function decodeUrlPercent(input) {
  let current = String(input || '');
  for (let pass = 0; pass < MAX_DECODE_DEPTH; pass += 1) {
    const { text, changed } = decodeUrlPercentOnce(current);
    if (!changed || text === current) break;
    current = text;
  }
  return current;
}

function decodeBase64Text(token) {
  const trimmed = String(token || '').trim();
  if (trimmed.length < 12) return null;

  const hasStd = trimmed.includes('+') || trimmed.includes('/');
  const hasUrl = trimmed.includes('-') || trimmed.includes('_');
  if (hasStd && hasUrl) return null;

  const unpadded = trimmed.replace(/(?<!=)=+$/, '');
  const padCount = trimmed.length - unpadded.length;
  if (padCount > 2 || unpadded.includes('=')) return null;
  if (padCount > 0 && trimmed.length % 4 !== 0) return null;
  if (unpadded.length % 4 === 1) return null;

  const estimated = Math.floor((unpadded.length * 3) / 4);
  if (estimated === 0 || estimated > MAX_BASE64_DECODED_BYTES) return null;

  const stdUnpadded = hasUrl ? unpadded.replace(/-/g, '+').replace(/_/g, '/') : unpadded;
  if (!/^[A-Za-z0-9+/]+$/.test(stdUnpadded)) return null;

  const rem = stdUnpadded.length % 4;
  const padded = rem === 0 ? stdUnpadded : stdUnpadded + '='.repeat(4 - rem);
  const raw = Buffer.from(padded, 'base64');
  if (raw.length === 0 || raw.length > MAX_BASE64_DECODED_BYTES) return null;

  let text;
  try {
    text = UTF8_FATAL_DECODER.decode(raw);
  } catch {
    return null;
  }

  let total = 0;
  let printable = 0;
  let cleaned = '';
  for (const ch of text) {
    total += 1;
    const cp = ch.codePointAt(0);
    if (ch === '\t' || ch === '\n' || ch === '\r' || (cp >= 0x20 && cp !== 0x7f && !(cp >= 0x80 && cp <= 0x9f))) {
      printable += 1;
      cleaned += ch;
    } else if (cp === 0) {
      cleaned += ch;
    } else {
      cleaned += ' ';
    }
  }

  if (total < 7 || printable * 100 < total * 85) return null;
  return cleaned;
}

function collectBase64Subtokens(span) {
  const out = [span];
  if (!/[_\-/+]/.test(span)) return out;
  for (const delim of ['_', '-', '/']) {
    const pos = span.indexOf(delim);
    if (pos >= 0) {
      const suffix = span.slice(pos + 1);
      if (suffix.length >= 12 && !out.includes(suffix)) out.push(suffix);
    }
    for (const part of span.split(delim)) {
      if (part.length >= 12 && !out.includes(part)) out.push(part);
    }
  }
  return out;
}

function isPureBase64Line(line) {
  const trimmed = String(line || '').trim();
  if (trimmed.length < 8) return false;
  const unpadded = trimmed.replace(/(?<!=)=+$/, '');
  const pad = trimmed.length - unpadded.length;
  if (pad > 2 || !unpadded) return false;
  return /^[A-Za-z0-9+/_-]+$/.test(unpadded);
}

function extractMultilineBase64Blocks(input) {
  const s = String(input || '');
  if (!s.includes('\n')) return [];
  const blocks = [];
  let current = '';
  let runLines = 0;
  const maxChars = MAX_BASE64_DECODED_BYTES * 2;

  for (const line of s.split('\n')) {
    const trimmed = line.trim();
    if (isPureBase64Line(trimmed) && current.length + trimmed.length <= maxChars) {
      current += trimmed;
      runLines += 1;
    } else {
      if (runLines >= 2 && current.length >= 12) blocks.push(current);
      current = '';
      runLines = 0;
    }
  }
  if (runLines >= 2 && current.length >= 12) blocks.push(current);
  return blocks;
}

function extractBase64DecodedViews(input) {
  const s = String(input || '');
  const decodedViews = [];
  const seenTokens = new Set();
  const seenDecoded = new Set();

  const pushDecoded = (cand) => {
    const decoded = decodeBase64Text(cand);
    if (!decoded) return;
    const normalized = normalizeUnicode(decodeUrlPercent(decodeJsonEscapes(decoded)));
    if (normalized && !seenDecoded.has(normalized)) {
      seenDecoded.add(normalized);
      decodedViews.push(normalized);
      if (decodedViews.length < MAX_BASE64_CANDIDATES) {
        const nestedRe = new RegExp(BASE64_SPAN_RE.source, 'g');
        let nm;
        while ((nm = nestedRe.exec(normalized)) !== null) {
          if (decodedViews.length >= MAX_BASE64_CANDIDATES) break;
          for (const nestedCand of collectBase64Subtokens(nm[0])) {
            const nested = decodeBase64Text(nestedCand);
            if (!nested) continue;
            const nestedNorm = normalizeUnicode(decodeUrlPercent(decodeJsonEscapes(nested)));
            if (nestedNorm && !seenDecoded.has(nestedNorm)) {
              seenDecoded.add(nestedNorm);
              decodedViews.push(nestedNorm);
              break;
            }
          }
        }
      }
    }
  };

  const outerRe = new RegExp(BASE64_SPAN_RE.source, 'g');
  let m;
  while ((m = outerRe.exec(s)) !== null) {
    if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
    for (const cand of collectBase64Subtokens(m[0])) {
      if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
      if (seenTokens.has(cand)) continue;
      seenTokens.add(cand);
      pushDecoded(cand);
    }
  }

  for (const block of extractMultilineBase64Blocks(s)) {
    if (seenTokens.size >= MAX_BASE64_CANDIDATES) break;
    if (seenTokens.has(block)) continue;
    seenTokens.add(block);
    pushDecoded(block);
  }

  return decodedViews;
}

function buildInspectionViews(rawText) {
  const raw = String(rawText || '');
  const views = [];
  const seen = new Set();
  const addView = (view, text) => {
    if (!text || seen.has(text)) return;
    seen.add(text);
    views.push({ view, text });
  };

  addView('raw', raw);
  const normalized = normalizeUnicode(raw);
  addView('normalized', normalized);

  const pathUnescaped = normalizeUnicode(decodeJsonEscapes(raw, false));
  addView('json_unescaped', pathUnescaped);

  const jsonUnescaped = normalizeUnicode(decodeJsonEscapes(raw, true));
  addView('json_unescaped', jsonUnescaped);

  const urlFromPath = normalizeUnicode(decodeUrlPercent(pathUnescaped));
  addView('url_decoded', urlFromPath);

  const urlDecoded = normalizeUnicode(decodeUrlPercent(jsonUnescaped));
  addView('url_decoded', urlDecoded);

  const baseSources = [...views];
  for (const src of baseSources) {
    for (const decoded of extractBase64DecodedViews(src.text)) {
      addView('base64_decoded', decoded);
    }
  }

  return views;
}

function findSensitiveMatch(rawText) {
  for (const { view, text } of buildInspectionViews(rawText)) {
    SENSITIVE_TEXT.lastIndex = 0;
    const hit = SENSITIVE_TEXT.test(text);
    SENSITIVE_TEXT.lastIndex = 0;
    if (hit) return { view };
  }
  return null;
}

// Regulated Copy Lock (INV-DC-10): blocks false formal certification claims in regulated enclaves.
const REGULATED_COPY_LOCK_RE = /\b(?:cmmc|hipaa|pci(?:-?dss)?|soc\s*2|fedramp|iso\s*27001|nist(?:\s*800-171)?|finsec|itar)\s+(?:level\s*\d+\s+)?(?:certified|certification|accredited|approved)\b|\bformally\s+certified\b|\bcertified\s+(?:cmmc|hipaa|pci(?:-?dss)?|soc\s*2|fedramp)\b/i;

const PUSHBACK_SEVERITIES = ['critical', 'strategic', 'hard-block'];
const SYNC_KINDS = ['decision', 'campaign', 'canon'];

function sanitizeText(text, maxLen = 240) {
  if (typeof text !== 'string') return '';
  let working = stripInvisibleChars(text);
  SENSITIVE_TEXT.lastIndex = 0;
  working = working.replace(SENSITIVE_TEXT, '[redacted]');
  SENSITIVE_TEXT.lastIndex = 0;
  // Also redact any obfuscated/encoded token (JSON escape, percent-encoded, or Base64) that decodes to sensitive data.
  if (findSensitiveMatch(working)) {
    working = working.replace(/\S+/g, (tok) => (findSensitiveMatch(tok) ? '[redacted]' : tok));
  }
  const cleaned = working
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return cleaned.slice(0, maxLen);
}

function sanitizeStringList(list, maxItems = 24, maxLen = 180) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const item of list) {
    const clean = sanitizeText(String(item || ''), maxLen);
    if (clean && !out.includes(clean) && out.length < maxItems) {
      out.push(clean);
    }
  }
  return out;
}

function normalizeEnclave(value) {
  const v = String(value || 'commercial').trim().toLowerCase();
  return ALLOWED_ENCLAVES.includes(v) ? v : 'commercial';
}

function normalizeTeamSlug(value) {
  const v = String(value || 'default').trim().toLowerCase();
  return SAFE_SLUG_RE.test(v) ? v : 'default';
}

function sanitizeIcpSegment(seg = {}, index = 0) {
  const sec = Number(seg.secondsToClarity);
  return {
    id: sanitizeText(String(seg.id || `ICP-${String(index + 1).padStart(2, '0')}`), 32),
    segment: sanitizeText(String(seg.segment || ''), 180),
    acutePain: sanitizeText(String(seg.acutePain || ''), 220),
    displacedAlternative: sanitizeText(String(seg.displacedAlternative || ''), 180),
    secondsToClarity: Number.isFinite(sec) && sec > 0 ? Math.min(60, Math.round(sec)) : 5,
  };
}

function sanitizeClaim(claim = {}, index = 0) {
  return {
    id: sanitizeText(String(claim.id || `CLM-${String(index + 1).padStart(2, '0')}`), 32),
    claim: sanitizeText(String(claim.claim || ''), 240),
    shippedEvidence: sanitizeText(String(claim.shippedEvidence || ''), 200),
    verified: Boolean(claim.verified),
    verifiedBy: sanitizeText(String(claim.verifiedBy || 'storyteller').toLowerCase(), 32),
  };
}

function sanitizeSeoCluster(cluster = {}) {
  const allowedIntents = ['informational', 'commercial', 'transactional', 'navigational', 'comparison'];
  const rawIntent = String(cluster.intent || 'commercial').trim().toLowerCase();
  const allowedStatuses = ['planned', 'active', 'published', 'paused'];
  const rawStatus = String(cluster.status || 'planned').trim().toLowerCase();
  return {
    cluster: sanitizeText(String(cluster.cluster || ''), 140),
    intent: allowedIntents.includes(rawIntent) ? rawIntent : 'commercial',
    primarySurface: sanitizeText(String(cluster.primarySurface || 'README.md'), 140),
    status: allowedStatuses.includes(rawStatus) ? rawStatus : 'planned',
  };
}

function sanitizeCampaign(camp = {}, index = 0) {
  const allowedStatuses = ['planned', 'ready', 'active', 'launched', 'paused', 'completed', 'cut'];
  const rawStatus = String(camp.status || 'planned').trim().toLowerCase();
  const rawSpend = Number(camp.paidSpendUsd);
  const attr = camp.attribution && typeof camp.attribution === 'object' ? camp.attribution : {};
  return {
    id: sanitizeText(String(camp.id || `CMP-${String(index + 1).padStart(2, '0')}`), 32),
    title: sanitizeText(String(camp.title || 'Untitled campaign'), 160),
    icpId: sanitizeText(String(camp.icpId || 'ICP-01'), 32),
    wedge: sanitizeText(String(camp.wedge || ''), 240),
    channels: sanitizeStringList(camp.channels, 12, 64),
    paidSpendUsd: Number.isFinite(rawSpend) && rawSpend >= 0 ? +rawSpend.toFixed(2) : 0,
    attribution: {
      utmCampaign: sanitizeText(String(attr.utmCampaign || ''), 96),
      primaryEvent: sanitizeText(String(attr.primaryEvent || ''), 96),
      owner: sanitizeText(String(attr.owner || 'measureup').toLowerCase(), 32),
      wired: Boolean(attr.wired),
    },
    claimIds: sanitizeStringList(camp.claimIds, 24, 32),
    status: allowedStatuses.includes(rawStatus) ? rawStatus : 'planned',
  };
}

function sanitizeLedger(cfg = {}) {
  return {
    shared: cfg.shared !== false,
    persona: normalizePersona(cfg.persona) || 'nate',
    themePosture: sanitizeText(String(cfg.themePosture || 'dual-adaptive'), 40) || 'dual-adaptive',
    enclave: normalizeEnclave(cfg.enclave),
    teamSlug: normalizeTeamSlug(cfg.teamSlug),
    positioningThesis: sanitizeText(String(cfg.positioningThesis || ''), 280),
    icpSegments: Array.isArray(cfg.icpSegments)
      ? cfg.icpSegments.filter((x) => x && typeof x === 'object').slice(0, 16).map(sanitizeIcpSegment)
      : [],
    claimsRegistry: Array.isArray(cfg.claimsRegistry)
      ? cfg.claimsRegistry.filter((x) => x && typeof x === 'object').slice(0, 64).map(sanitizeClaim)
      : [],
    seoAeoClusters: Array.isArray(cfg.seoAeoClusters)
      ? cfg.seoAeoClusters.filter((x) => x && typeof x === 'object').slice(0, 32).map(sanitizeSeoCluster)
      : [],
    campaigns: Array.isArray(cfg.campaigns)
      ? cfg.campaigns.filter((x) => x && typeof x === 'object').slice(0, 32).map(sanitizeCampaign)
      : [],
  };
}

/**
 * Proof-Backed Gate: every active or launched campaign must reference verified claimsRegistry
 * entries with non-empty shippedEvidence (and zero unverified or missing claim references).
 * @returns {string|null} Denial reason when violated, or null when passing.
 */
function checkProofBackedClaims(parsed) {
  if (!parsed || typeof parsed !== 'object') return 'invalid ledger object';
  const campaigns = Array.isArray(parsed.campaigns) ? parsed.campaigns : [];
  const claims = Array.isArray(parsed.claimsRegistry) ? parsed.claimsRegistry : [];
  const claimMap = new Map();
  for (const c of claims) {
    if (c && typeof c === 'object' && c.id) {
      claimMap.set(String(c.id), c);
    }
  }

  for (const camp of campaigns) {
    if (!camp || typeof camp !== 'object') continue;
    const status = String(camp.status || '').trim().toLowerCase();
    if (status !== 'active' && status !== 'launched') continue;

    const cid = String(camp.id || camp.title || 'unknown');
    const claimIds = Array.isArray(camp.claimIds)
      ? camp.claimIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    if (claimIds.length === 0) {
      return `Proof-Backed gate blocked: campaign "${cid}" (status="${status}") has no claimIds mapped to claimsRegistry`;
    }

    let verifiedCount = 0;
    for (const refId of claimIds) {
      const claim = claimMap.get(refId);
      if (!claim) {
        return `Proof-Backed gate blocked: campaign "${cid}" references missing claimId "${refId}"`;
      }
      const evidence = String(claim.shippedEvidence || '').trim();
      if (claim.verified !== true || !evidence) {
        return `Proof-Backed gate blocked: campaign "${cid}" references unverified or evidence-less claim "${refId}"`;
      }
      verifiedCount += 1;
    }

    if (verifiedCount === 0) {
      return `Proof-Backed gate blocked: campaign "${cid}" has no verified claimsRegistry entry with shippedEvidence`;
    }
  }

  return null;
}

/**
 * Attribution-Wired Gate: every launched campaign or campaign with paidSpendUsd > 0
 * must have attribution.wired === true, non-empty utmCampaign, and non-empty primaryEvent.
 * @returns {string|null} Denial reason when violated, or null when passing.
 */
function checkAttributionWired(parsed) {
  if (!parsed || typeof parsed !== 'object') return 'invalid ledger object';
  const campaigns = Array.isArray(parsed.campaigns) ? parsed.campaigns : [];

  for (const camp of campaigns) {
    if (!camp || typeof camp !== 'object') continue;
    const status = String(camp.status || '').trim().toLowerCase();
    const paidSpend = Number(camp.paidSpendUsd) || 0;
    if (status !== 'launched' && paidSpend <= 0) continue;

    const cid = String(camp.id || camp.title || 'unknown');
    const attr = camp.attribution && typeof camp.attribution === 'object' ? camp.attribution : null;
    const utm = attr ? String(attr.utmCampaign || '').trim() : '';
    const primaryEvent = attr ? String(attr.primaryEvent || '').trim() : '';

    if (!attr || attr.wired !== true || !utm || !primaryEvent) {
      return `Attribution-Wired gate blocked: campaign "${cid}" (status="${status}", paidSpendUsd=${paidSpend}) requires attribution.wired=true, non-empty utmCampaign, and non-empty primaryEvent`;
    }
  }

  return null;
}

/**
 * Regulated Copy Lock (INV-DC-10): inside regulated enclaves (cmmc, finsec, hipaa, regulated),
 * blocks false formal regulatory certification claims; requires "Control Readiness & Pre-Assessment Evidence".
 * @returns {string|null} Denial reason when violated, or null when passing.
 */
function checkRegulatedCopyLock(parsed) {
  if (!parsed || typeof parsed !== 'object') return null;
  const enclave = String(parsed.enclave || 'commercial').trim().toLowerCase();
  if (!REGULATED_ENCLAVES.includes(enclave)) return null;

  const inspectFields = [];
  if (typeof parsed.positioningThesis === 'string') {
    inspectFields.push({ field: 'positioningThesis', text: parsed.positioningThesis });
  }
  if (Array.isArray(parsed.claimsRegistry)) {
    for (const c of parsed.claimsRegistry) {
      if (!c || typeof c !== 'object') continue;
      const cid = c.id || 'claim';
      if (typeof c.claim === 'string') inspectFields.push({ field: `claimsRegistry[${cid}].claim`, text: c.claim });
      if (typeof c.shippedEvidence === 'string') {
        inspectFields.push({ field: `claimsRegistry[${cid}].shippedEvidence`, text: c.shippedEvidence });
      }
    }
  }
  if (Array.isArray(parsed.campaigns)) {
    for (const camp of parsed.campaigns) {
      if (!camp || typeof camp !== 'object') continue;
      const cid = camp.id || 'campaign';
      if (typeof camp.title === 'string') inspectFields.push({ field: `campaigns[${cid}].title`, text: camp.title });
      if (typeof camp.wedge === 'string') inspectFields.push({ field: `campaigns[${cid}].wedge`, text: camp.wedge });
    }
  }

  for (const item of inspectFields) {
    const normalizedText = normalizeUnicode(decodeJsonEscapes(item.text));
    REGULATED_COPY_LOCK_RE.lastIndex = 0;
    const match = REGULATED_COPY_LOCK_RE.exec(normalizedText);
    if (match) {
      return `INV-DC-10 Regulated Copy Lock blocked in enclave "${enclave}" (${item.field}): false certification phrase "${match[0]}"; use "Control Readiness & Pre-Assessment Evidence" instead`;
    }
  }

  return null;
}

function hasSensitivePattern(raw) {
  return Boolean(findSensitiveMatch(raw));
}

/**
 * Validates raw JSON content written to .storyteller.json.
 * Runs multi-view RT-GATE-01 censorship (raw, normalized, JSON-unescaped, URL-decoded, Base64-decoded),
 * JSON parse, Compartment Wall, INV-DC-10 Copy Lock, anti-poisoning checks
 * if a memory field is present, and Proof-Backed + Attribution-Wired gates when enforceLaunchGate=true.
 * @returns {string|null} Denial reason when unsafe, or null when valid.
 */
function checkStorytellerJson(rawText, options = {}) {
  const s = String(rawText || '').trim();
  if (!s) return 'empty .storyteller.json file';

  const sensitiveHit = findSensitiveMatch(s);
  if (sensitiveHit) {
    return `censorship gate blocked (${sensitiveHit.view} view): .storyteller.json contains a forbidden URL, internal hostname, IP address, email, secret/token, or absolute local path`;
  }

  let parsed;
  try {
    parsed = JSON.parse(s);
  } catch {
    return 'invalid JSON in .storyteller.json';
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return '.storyteller.json root must be a JSON object';
  }

  const enclave = parsed.enclave !== undefined ? String(parsed.enclave).trim().toLowerCase() : 'commercial';
  if (!ALLOWED_ENCLAVES.includes(enclave)) {
    return `invalid enclave "${enclave}" in .storyteller.json (allowed: ${ALLOWED_ENCLAVES.join(', ')})`;
  }
  if (parsed.teamSlug !== undefined && !SAFE_SLUG_RE.test(String(parsed.teamSlug))) {
    return `invalid teamSlug in .storyteller.json (must match ${SAFE_SLUG_RE})`;
  }

  const targetEnclave = options.targetEnclave ? String(options.targetEnclave).trim().toLowerCase() : enclave;
  const decodedForWall = normalizeUnicode(decodeJsonEscapes(s));
  const compErr = assertCompartmentSafe(enclave, targetEnclave, s) || assertCompartmentSafe(enclave, targetEnclave, decodedForWall);
  if (compErr) return compErr;

  const copyLockErr = checkRegulatedCopyLock(parsed);
  if (copyLockErr) return copyLockErr;

  if (parsed.memory !== undefined) {
    const memStr = JSON.stringify(parsed.memory);
    for (const protectedBucket of ['preferences', 'learned-skills']) {
      const bucketNode =
        parsed.memory && typeof parsed.memory === 'object'
          ? (protectedBucket === 'learned-skills'
              ? (parsed.memory['learned-skills'] || parsed.memory.learnedSkills)
              : parsed.memory[protectedBucket])
          : null;
      const itemsToCheck = Array.isArray(bucketNode) ? bucketNode : [bucketNode];
      for (const item of itemsToCheck) {
        const tier =
          (item && typeof item === 'object' && item.trustTier !== undefined ? item.trustTier : undefined) ??
          (parsed.memory && typeof parsed.memory === 'object' ? parsed.memory.trustTier : undefined);
        const srcTrust =
          (item && typeof item === 'object' && item.sourceTrust !== undefined ? item.sourceTrust : undefined) ??
          (parsed.memory && typeof parsed.memory === 'object' ? parsed.memory.sourceTrust : undefined);
        const authErr = validateMemoryWriteAuthority({
          bucket: protectedBucket,
          payloadText: item && typeof item === 'object' ? JSON.stringify(item) : memStr,
          trustTier: tier,
          sourceTrust: srcTrust,
          rawContext: memStr,
        });
        if (authErr) return authErr;
      }
    }
  }

  if (options.enforceLaunchGate === true) {
    const proofErr = checkProofBackedClaims(parsed);
    if (proofErr) return proofErr;
    const attrErr = checkAttributionWired(parsed);
    if (attrErr) return attrErr;
  }

  return null;
}

/**
 * Validates any Crew store (.storyteller.json, .rainmaker-inbox.jsonl, or all 12 sibling .<persona>.json stores).
 * @returns {string|null} Denial reason when unsafe, or null when valid.
 */
function checkCrewStoreJson(rawText, fileName = '', options = {}) {
  const base = path.basename(String(fileName || ''));
  if (base === STORYTELLER_FILE) {
    return checkStorytellerJson(rawText, options);
  }

  const raw = String(rawText || '');
  if (!raw.trim()) return `empty crew store file (${base || 'unknown'})`;

  if (hasSensitivePattern(raw)) {
    return `censorship gate blocked: ${base || 'crew store'} contains a forbidden URL, internal hostname, IP address, email, secret/token, or absolute local path`;
  }

  if (base.endsWith('.jsonl')) {
    if (raw.includes('\r')) {
      return `${base} must use strict LF-only line endings (CRLF rejected)`;
    }
    const lines = raw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const byteLen = Buffer.byteLength(`${line}\n`, 'utf8');
      if (byteLen >= MAX_JSONL_BYTES) {
        return `${base} line ${i + 1} (${byteLen} bytes) violates strict < ${MAX_JSONL_BYTES}-byte limit`;
      }
      let row;
      try {
        row = JSON.parse(line);
      } catch {
        return `invalid JSONL on line ${i + 1} of ${base}`;
      }
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        return `line ${i + 1} of ${base} must be a JSON object`;
      }
      if (base === RAINMAKER_INBOX_FILE) {
        const srcEnclave = row.enclave || row.scope || 'commercial';
        const compErr = assertCompartmentSafe(srcEnclave, 'commercial', line);
        if (compErr) return compErr;
      }
    }
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return `invalid JSON in ${base || 'crew store'}`;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return `${base || 'crew store'} root must be a JSON object`;
  }
  return null;
}

function localLedgerFile(root = process.cwd(), env = process.env) {
  const resolved = path.resolve(root);
  const key = createHash('sha256').update(resolved).digest('hex').slice(0, 16);
  const name = path.basename(resolved).replace(/[^\w.-]/g, '_') || 'project';
  return path.join(crewConfigDir(env), 'projects', 'storyteller', `${name}-${key}.json`);
}

function sharedLedgerFile(root = process.cwd()) {
  return path.join(root, STORYTELLER_FILE);
}

function setGitExclude(root, excluded) {
  try {
    const excludeFile = path.join(root, '.git', 'info', 'exclude');
    if (!fs.existsSync(path.dirname(excludeFile))) return;
    let current = '';
    try {
      current = fs.readFileSync(excludeFile, 'utf8');
    } catch {
      // No exclude file yet
    }
    const lines = current.split('\n').filter((l) => l.trim() !== STORYTELLER_FILE);
    if (excluded) lines.push(STORYTELLER_FILE);
    fs.writeFileSync(excludeFile, `${lines.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`, 'utf8');
  } catch {
    // Best-effort git exclude update
  }
}

function readLedger(root = process.cwd(), env = process.env) {
  const localFile = localLedgerFile(root, env);
  const sharedFile = sharedLedgerFile(root);
  try {
    if (fs.existsSync(localFile)) {
      const raw = readRegularFileBounded(localFile, DEFAULT_MAX_CONFIG_BYTES, 'local storyteller ledger');
      const localCfg = sanitizeLedger(JSON.parse(raw));
      if (localCfg.shared === false) return localCfg;
    }
  } catch {
    // Fall through to shared ledger
  }
  try {
    if (fs.existsSync(sharedFile)) {
      const raw = readRegularFileBounded(sharedFile, DEFAULT_MAX_CONFIG_BYTES, STORYTELLER_FILE);
      return sanitizeLedger(JSON.parse(raw));
    }
  } catch {
    // Missing or invalid shared ledger
  }
  return null;
}

function writeLedger(root = process.cwd(), patch = {}, env = process.env) {
  const existing = readLedger(root, env) || sanitizeLedger({});
  const merged = sanitizeLedger({
    shared: patch.shared !== undefined ? patch.shared : existing.shared,
    persona: patch.persona !== undefined ? patch.persona : existing.persona,
    themePosture: patch.themePosture !== undefined ? patch.themePosture : existing.themePosture,
    enclave: patch.enclave !== undefined ? patch.enclave : existing.enclave,
    teamSlug: patch.teamSlug !== undefined ? patch.teamSlug : existing.teamSlug,
    positioningThesis: patch.positioningThesis !== undefined ? patch.positioningThesis : existing.positioningThesis,
    icpSegments: patch.icpSegments !== undefined ? patch.icpSegments : existing.icpSegments,
    claimsRegistry: patch.claimsRegistry !== undefined ? patch.claimsRegistry : existing.claimsRegistry,
    seoAeoClusters: patch.seoAeoClusters !== undefined ? patch.seoAeoClusters : existing.seoAeoClusters,
    campaigns: patch.campaigns !== undefined ? patch.campaigns : existing.campaigns,
  });

  const serialized = `${JSON.stringify(merged, null, 2)}\n`;
  const validationErr = checkStorytellerJson(serialized);
  if (validationErr) {
    throw new Error(validationErr);
  }

  const localFile = localLedgerFile(root, env);
  const sharedFile = sharedLedgerFile(root);

  if (merged.shared === false) {
    writeAtomic(localFile, serialized);
    try { if (fs.existsSync(sharedFile)) fs.unlinkSync(sharedFile); } catch { /* ignore */ }
    try {
      execFileSync('git', ['rm', '--cached', '-f', STORYTELLER_FILE], {
        cwd: root,
        stdio: 'ignore',
        timeout: 1500,
      });
    } catch {
      // File may not be tracked in git
    }
    setGitExclude(root, true);
  } else {
    setGitExclude(root, false);
    writeAtomic(sharedFile, serialized);
    try { if (fs.existsSync(localFile)) fs.unlinkSync(localFile); } catch { /* ignore */ }
  }

  return merged;
}

/**
 * Lock-free intake writer to .rainmaker-inbox.jsonl (never mutates .rainmaker.json).
 * Enforces Compliance Compartment Wall (blocks regulated -> commercial bleed), strict censorship,
 * LF-only single-line JSON, and guaranteed < 4096 bytes per line.
 */
function appendRainmakerInbox(root = process.cwd(), proposal = {}, options = {}) {
  const existingLedger = readLedger(root, options.env);
  const enclave = String(
    options.enclave ||
      (proposal && (proposal.enclave || proposal.scope)) ||
      (existingLedger && existingLedger.enclave) ||
      'commercial'
  )
    .trim()
    .toLowerCase();

  const rawProposalText = JSON.stringify(proposal || {});
  const compErr = assertCompartmentSafe(enclave, 'commercial', rawProposalText);
  if (compErr) {
    throw new Error(compErr);
  }

  const persona = normalizePersona((proposal && proposal.persona) || (existingLedger && existingLedger.persona) || 'nate') || 'nate';
  const rawSummary = String((proposal && (proposal.summary || proposal.title)) || '');
  const cleanSummary = sanitizeText(rawSummary, 1600);
  if (!cleanSummary) {
    throw new Error('appendRainmakerInbox requires a non-empty summary');
  }

  const record = {
    id: sanitizeText(String((proposal && proposal.id) || `st-${Date.now().toString(36)}`), 32),
    timestampIso: (proposal && proposal.timestampIso) || new Date().toISOString(),
    from: 'storyteller',
    persona: personaLabel(persona),
    kind: sanitizeText(String((proposal && proposal.kind) || 'claim-gap'), 32),
    boundary: sanitizeText(String((proposal && proposal.boundary) || 'positioning/claims'), 80),
    ePatch: sanitizeText(String((proposal && proposal.ePatch) || '30m'), 48),
    summary: cleanSummary,
    ...(proposal && proposal.claimId ? { claimId: sanitizeText(String(proposal.claimId), 32) } : {}),
    ...(proposal && proposal.campaignId ? { campaignId: sanitizeText(String(proposal.campaignId), 32) } : {}),
    ...(proposal && proposal.userImpact !== undefined ? { userImpact: Number(proposal.userImpact) } : {}),
    ...(proposal && proposal.urgency !== undefined ? { urgency: Number(proposal.urgency) } : {}),
    ...(proposal && proposal.isSafeGateFailure !== undefined
      ? { isSafeGateFailure: Boolean(proposal.isSafeGateFailure) }
      : {}),
    status: sanitizeText(String((proposal && proposal.status) || 'pending'), 24),
  };

  // Guarantee Buffer.byteLength(line + '\n', 'utf8') < 4096 even with multi-byte UTF-8
  const fits = (obj) => {
    const s = JSON.stringify(obj);
    return !s.includes('\r') && !s.includes('\n') && Buffer.byteLength(`${s}\n`, 'utf8') < MAX_JSONL_BYTES;
  };

  if (!fits(record)) {
    const original = record.summary;
    let lo = 0;
    let hi = original.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      record.summary = `${original.slice(0, mid)}...`;
      if (fits(record)) lo = mid;
      else hi = mid - 1;
    }
    record.summary = lo > 0 ? `${original.slice(0, lo)}...` : '';
  }

  const line = JSON.stringify(record);
  if (line.includes('\r') || line.includes('\n') || Buffer.byteLength(`${line}\n`, 'utf8') >= MAX_JSONL_BYTES) {
    throw new Error(`Inbox record exceeds strict < ${MAX_JSONL_BYTES}-byte LF-only limit`);
  }

  const inboxPath = path.join(root, RAINMAKER_INBOX_FILE);
  appendFileNoFollow(inboxPath, `${line}\n`, RAINMAKER_INBOX_FILE, 0o600);
  return record;
}

/**
 * Strictly read-only VIBES (.ai-audit/) summary reader (zero mutations).
 */
function readVibesSummary(root = process.cwd()) {
  const auditDir = path.join(root, '.ai-audit');
  const manifestFile = path.join(auditDir, 'manifest.json');
  const annotationsFile = path.join(auditDir, 'annotations.jsonl');

  const manifestPresent = fs.existsSync(manifestFile);
  const annotationsPresent = fs.existsSync(annotationsFile);
  let schemaVersion = null;
  let totalTurns = 0;
  let verifiedTurns = 0;
  let tokensTotal = 0;
  let costUsd = 0;
  const evidenceSet = new Set();

  if (manifestPresent) {
    try {
      const m = JSON.parse(readRegularFileBounded(manifestFile, DEFAULT_MAX_CONFIG_BYTES, 'VIBES manifest'));
      if (m && typeof m === 'object') {
        schemaVersion = m.schemaVersion || m.version || null;
        if (Array.isArray(m.artifacts)) {
          for (const a of m.artifacts) {
            const label = typeof a === 'string' ? a : (a && (a.id || a.name || a.path));
            if (label) evidenceSet.add(sanitizeText(String(label), 64));
          }
        }
      }
    } catch {
      // Ignore unreadable manifest
    }
  }

  if (annotationsPresent) {
    try {
      const raw = readRegularFileBounded(annotationsFile, DEFAULT_MAX_CONFIG_BYTES, 'VIBES annotations');
      for (const line of raw.split('\n')) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const row = JSON.parse(trimmed);
          if (!row || typeof row !== 'object') continue;
          totalTurns += 1;
          if (row.verified === true || row.status === 'verified') verifiedTurns += 1;
          tokensTotal += Number(row.tokens_total || row.tokensTotal) || 0;
          costUsd += Number(row.cost_usd || row.costUsd) || 0;
          if (row.evidence || row.artifactId) {
            evidenceSet.add(sanitizeText(String(row.evidence || row.artifactId), 64));
          }
          if (Array.isArray(row.evidenceArtifacts)) {
            for (const item of row.evidenceArtifacts) {
              if (item) evidenceSet.add(sanitizeText(String(item), 64));
            }
          }
        } catch {
          // Skip malformed line
        }
      }
    } catch {
      // Ignore unreadable annotations
    }
  }

  return {
    present: manifestPresent || annotationsPresent,
    manifestPresent,
    annotationsPresent,
    schemaVersion,
    totalTurns,
    verifiedTurns,
    evidenceCount: evidenceSet.size,
    tokensTotal,
    costUsd: +costUsd.toFixed(4),
  };
}

/**
 * Resolves Crew Spark automation config strictly read-only:
 * prefers .crew/sparks.yaml (primary), falling back read-only to .maestro/cue.yaml if present.
 * @returns {string|null} Absolute path to active config file, or null if neither exists.
 */
function resolveSparkConfigPath(root = process.cwd()) {
  const sparkPath = path.join(root, '.crew', 'sparks.yaml');
  if (fs.existsSync(sparkPath)) return sparkPath;
  const cueFallbackPath = path.join(root, '.maestro', 'cue.yaml');
  if (fs.existsSync(cueFallbackPath)) return cueFallbackPath;
  return null;
}

function readInboxPendingCount(root = process.cwd()) {
  const fp = path.join(root, RAINMAKER_INBOX_FILE);
  if (!fs.existsSync(fp)) return { pending: 0, total: 0 };
  let total = 0;
  let pending = 0;
  try {
    const raw = readRegularFileBounded(fp, DEFAULT_MAX_CONFIG_BYTES, RAINMAKER_INBOX_FILE);
    for (const line of raw.split('\n')) {
      const t = line.trim();
      if (!t.startsWith('{')) continue;
      try {
        const row = JSON.parse(t);
        if (!row || typeof row !== 'object') continue;
        total += 1;
        const st = String(row.status || 'pending').toLowerCase();
        if (st === 'pending' || st === 'proposed') pending += 1;
      } catch {
        // Skip malformed line
      }
    }
  } catch {
    // Ignore unreadable inbox
  }
  return { pending, total };
}

function readCrewPeerStores(root = process.cwd()) {
  const peers = {};
  for (const [key, relFile] of Object.entries(CREW_PEER_FILES)) {
    const fp = path.join(root, relFile);
    if (!fs.existsSync(fp)) continue;
    try {
      const parsed = JSON.parse(readRegularFileBounded(fp, DEFAULT_MAX_CONFIG_BYTES, relFile));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        peers[key] = parsed;
      }
    } catch {
      // Ignore malformed peer store
    }
  }
  const { pending, total } = readInboxPendingCount(root);
  return {
    peers,
    peerNames: Object.keys(peers),
    inboxPending: pending,
    inboxTotal: total,
  };
}

function formatCrewContext(root = process.cwd()) {
  const { peers } = readCrewPeerStores(root);
  const parts = [];

  if (peers.headhoncho) {
    const hh = peers.headhoncho;
    parts.push(`HeadHoncho(Mike): ${sanitizeText(String(hh.mode || hh.charter || 'armed'), 40)}`);
  }
  if (peers.rainmaker) {
    const rm = peers.rainmaker;
    const focus = sanitizeText(String(rm.activeOutcome || rm.northStar || rm.targetSegment || 'armed'), 48);
    parts.push(`RainMaker(Val): ${focus}`);
  }
  if (peers.propellerhead) {
    const ph = peers.propellerhead;
    parts.push(`PropellerHead(Danny): ${sanitizeText(String(ph.activeSlice || ph.activeInvariant || 'armed'), 40)}`);
  }
  if (peers.neckbeard) {
    const nb = peers.neckbeard;
    parts.push(`NeckBeard(Larry): load=${sanitizeText(String(nb.load || 'unset'), 32)}`);
  }
  if (peers.hipster) {
    const hp = peers.hipster;
    parts.push(`Hipster(Sammy): ${sanitizeText(String(hp.glassStatus || hp.activeFlow || 'armed'), 36)}`);
  }
  if (peers.edgelord) {
    const el = peers.edgelord;
    const open = Number(el.openBreaches || (Array.isArray(el.breaches) ? el.breaches.length : 0)) || 0;
    parts.push(`EdgeLord(Ronnie): ${open} open breach(es)`);
  }
  if (peers.infrasmith) {
    const is = peers.infrasmith;
    parts.push(`InfraSmith(Zack): ${sanitizeText(String(is.environment || is.deployState || 'armed'), 36)}`);
  }
  if (peers.cloutchaser) {
    const cc = peers.cloutchaser;
    parts.push(`CloutChaser(Vic): ${sanitizeText(String(cc.trustLadder || cc.voice || 'draft-only'), 36)}`);
  }
  if (peers.userchamp) {
    const uc = peers.userchamp;
    parts.push(`UserChamp(Ray): ${sanitizeText(String(uc.queueState || 'armed'), 36)}`);
  }
  if (peers.redline) {
    const rl = peers.redline;
    parts.push(`RedLine(Jules): ${sanitizeText(String(rl.posture || rl.policyState || 'armed'), 36)}`);
  }
  if (peers.measureup) {
    const mu = peers.measureup;
    parts.push(`MeasureUp(Dave): ${sanitizeText(String(mu.primaryMetric || mu.attributionState || 'armed'), 40)}`);
  }
  if (peers.dealmaker) {
    const dm = peers.dealmaker;
    parts.push(`DealMaker(Quinn): ${sanitizeText(String(dm.icp || dm.pipelineStage || 'armed'), 40)}`);
  }

  return parts.length > 0 ? `Crew Peers [active] ${parts.join(' | ')}` : '';
}

/**
 * Compact summary-first ledger digest strictly capped at <= 3200 chars (<= 800 tokens).
 * Never dumps raw JSON store arrays.
 */
function formatLedgerContext(root = process.cwd(), env = process.env, options = {}) {
  const rawLimit = options.maxChars !== undefined
    ? Number(options.maxChars)
    : Number(env.STORYTELLER_CONTEXT_CHARS || DIGEST_MAX_CHARS);
  const maxChars = Math.min(
    DIGEST_MAX_CHARS,
    Math.max(256, Number.isFinite(rawLimit) ? Math.floor(rawLimit) : DIGEST_MAX_CHARS)
  );

  const cfg = readLedger(root, env);
  const { inboxPending } = readCrewPeerStores(root);
  const vibes = readVibesSummary(root);
  const sparkPath = resolveSparkConfigPath(root);
  const lines = [];

  if (cfg) {
    const mode = cfg.shared === false ? 'local' : '.storyteller.json, shared';
    const label = personaLabel(cfg.persona);
    lines.push(`StoryTeller Ledger (${mode} · ${label} · enclave=${cfg.enclave} · team=${cfg.teamSlug}):`);
    if (cfg.positioningThesis) {
      lines.push(`Thesis: ${cfg.positioningThesis.slice(0, 200)}`);
    }
    if (cfg.icpSegments.length > 0) {
      const topIcps = cfg.icpSegments
        .slice(0, 2)
        .map((s) => `${s.id}[${s.secondsToClarity}s]: ${s.segment.slice(0, 80)}`)
        .join(' | ');
      lines.push(`ICPs (${cfg.icpSegments.length}): ${topIcps}`);
    }
    if (cfg.claimsRegistry.length > 0) {
      const verified = cfg.claimsRegistry.filter((c) => c.verified && c.shippedEvidence);
      const topClaims = cfg.claimsRegistry
        .slice(0, 3)
        .map((c) => `${c.id}[${c.verified ? 'verified' : 'unverified'}]: ${c.claim.slice(0, 65)}`)
        .join(' | ');
      lines.push(`Claims (${verified.length}/${cfg.claimsRegistry.length} verified): ${topClaims}`);
    }
    if (cfg.seoAeoClusters.length > 0) {
      const topClusters = cfg.seoAeoClusters
        .slice(0, 3)
        .map((c) => `${c.cluster} (${c.intent}/${c.status} -> ${c.primarySurface})`)
        .join(' | ');
      lines.push(`SEO/AEO (${cfg.seoAeoClusters.length}): ${topClusters}`);
    }
    if (cfg.campaigns.length > 0) {
      const topCamps = cfg.campaigns
        .slice(0, 3)
        .map((c) => {
          const attrTag = c.attribution && c.attribution.wired ? 'attr=wired' : 'attr=unwired';
          return `${c.id}[${c.status}·${attrTag}·$${c.paidSpendUsd}]: ${c.title.slice(0, 60)}`;
        })
        .join(' | ');
      lines.push(`Campaigns (${cfg.campaigns.length}): ${topCamps}`);
    }
  } else if (!options.omitEmpty) {
    lines.push('StoryTeller Ledger: uninitialized (set thesis with /storyteller thesis <text> or /storyteller icp <text>)');
  }

  if (vibes.present) {
    lines.push(`VIBES Provenance (read-only): ${vibes.verifiedTurns}/${vibes.totalTurns} verified turns · ${vibes.evidenceCount} evidence artifact(s)`);
  }
  if (sparkPath) {
    const sparkKind = sparkPath.endsWith(path.join('.crew', 'sparks.yaml'))
      ? '.crew/sparks.yaml (Crew Spark)'
      : '.maestro/cue.yaml (read-fallback)';
    lines.push(`Automation Config: ${sparkKind}`);
  }
  if (inboxPending > 0) {
    lines.push(`Shared Crew Inbox (.rainmaker-inbox.jsonl): ${inboxPending} pending proposal(s)`);
  }
  if (options.includeCrewPeers !== false) {
    const crewLine = formatCrewContext(root);
    if (crewLine) lines.push(crewLine);
  }

  if (lines.length === 0) return '';

  let out = '';
  for (const line of lines) {
    const candidate = out ? `${out}\n${line}` : line;
    if (candidate.length > maxChars) {
      const remaining = maxChars - out.length - (out ? 1 : 0);
      if (remaining > 24) {
        out = out ? `${out}\n${line.slice(0, remaining - 3)}...` : `${line.slice(0, remaining - 3)}...`;
      }
      break;
    }
    out = candidate;
  }

  return out.slice(0, maxChars);
}

/**
 * Canonical Wire Envelope 1: [STORYTELLER-CAMPAIGN] + mandatory 3-line footer.
 */
function formatCampaignEnvelope(campaign = {}, ledger = {}) {
  const id = sanitizeText(String(campaign.id || 'CMP-01'), 32);
  const icpId = sanitizeText(String(campaign.icpId || 'ICP-01'), 32);
  const status = sanitizeText(String(campaign.status || 'ready').toLowerCase(), 24);
  const claimIds = Array.isArray(campaign.claimIds) && campaign.claimIds.length > 0
    ? campaign.claimIds.map((c) => sanitizeText(String(c), 32)).filter(Boolean)
    : ['CLM-01'];

  const attr = campaign.attribution && typeof campaign.attribution === 'object' ? campaign.attribution : {};
  const attrWired = attr.wired === true && Boolean(String(attr.utmCampaign || '').trim()) && Boolean(String(attr.primaryEvent || '').trim());
  const attrState = attrWired ? 'wired' : 'unwired';
  const paidNum = Number(campaign.paidSpendUsd) || 0;
  const paidStr = `$${Number.isInteger(paidNum) ? paidNum : paidNum.toFixed(2)}`;

  const assignList = Array.isArray(campaign.assign) && campaign.assign.length > 0
    ? campaign.assign.map((a) => sanitizeText(String(a).toLowerCase(), 24)).filter(Boolean)
    : ['cloutchaser', 'measureup', 'redline', 'dealmaker'];

  const wedge = sanitizeText(
    String(campaign.wedge || (ledger && ledger.positioningThesis) || 'Proof-backed launch narrative tied to shipped code'),
    220
  );

  // Look up claim evidence from ledger if available
  const claimRegistry = ledger && Array.isArray(ledger.claimsRegistry) ? ledger.claimsRegistry : [];
  const matchedEvidence = claimIds
    .map((cid) => {
      const entry = claimRegistry.find((c) => c && c.id === cid);
      return entry && entry.shippedEvidence
        ? `${cid} verified against ${sanitizeText(entry.shippedEvidence, 90)}`
        : `${cid}`;
    })
    .join('; ');

  const shippedProof = sanitizeText(
    String(campaign.shippedProof || matchedEvidence || 'Mapped 1:1 to claimsRegistry'),
    220
  );
  const utm = sanitizeText(String(attr.utmCampaign || 'unset'), 64);
  const primaryEvent = sanitizeText(String(attr.primaryEvent || 'unset'), 64);
  const owner = sanitizeText(String(attr.owner || 'measureup'), 32);
  const attributionWiring = `utm_campaign=${utm} -> primary_event=${primaryEvent} (${owner} ledger)`;
  const pushbackOrCut = sanitizeText(
    String(campaign.pushbackOrCut || 'Cut unverified superlatives and gated paid spend behind wired attribution'),
    220
  );

  const icpEntry = ledger && Array.isArray(ledger.icpSegments)
    ? ledger.icpSegments.find((s) => s && s.id === icpId)
    : null;
  const icpSummary = sanitizeText(
    String(campaign.icpSummary || (icpEntry ? `${icpEntry.segment} — ${wedge}` : `${icpId} — ${wedge}`)),
    220
  );

  return [
    `[STORYTELLER-CAMPAIGN id=${id} icp=${icpId} status=${status} claims=${claimIds.join(',')} attribution=${attrState} paid=${paidStr} assign=${assignList.join(',')}]`,
    `Wedge: ${wedge}`,
    `Shipped Proof: ${shippedProof}`,
    `Attribution Wiring: ${attributionWiring}`,
    `Pushback / Cut: ${pushbackOrCut}`,
    '',
    `ICP & wedge: ${icpSummary}`,
    `Shipped proof: ${shippedProof}`,
    `Attribution signal: ${primaryEvent} wired via utm_campaign=${utm} (${attrState}).`,
  ].join('\n');
}

/**
 * Canonical Wire Envelope 2: [CREW-PUSHBACK id=... from=storyteller severity=critical|strategic|hard-block]
 */
function formatPushbackEnvelope(pushback = {}) {
  const id = sanitizeText(String(pushback.id || 'PB-ST-01'), 32);
  const rawSeverity = String(pushback.severity || 'strategic').trim().toLowerCase();
  const severity = PUSHBACK_SEVERITIES.includes(rawSeverity) ? rawSeverity : 'strategic';

  const askChallenged = sanitizeText(
    String(pushback.askChallenged || pushback.ask || 'Unscoped or unverified launch request'),
    240
  );
  const reason = sanitizeText(
    String(pushback.reason || pushback.why || 'Violates Differentiated, Proof-Backed, or Attribution-Wired StoryTeller gates'),
    280
  );
  const recommendedCall = sanitizeText(
    String(pushback.recommendedCall || pushback.recommendation || 'Ship a proof-backed organic narrative with wired MeasureUp attribution first'),
    240
  );
  const impactDelta = sanitizeText(
    String(pushback.impactDelta || 'Eliminates unverified claim risk and prevents untracked spend waste'),
    220
  );

  const customOpts = Array.isArray(pushback.options) ? pushback.options : [];
  const opt1 = sanitizeText(
    String(customOpts[0] || `Approve Crew's Call — ${recommendedCall}`),
    220
  ).replace(/^\(Recommended\)\s*/i, '');
  const defaultOpt2 = severity === 'hard-block'
    ? 'Executive Override — Not permitted on Proof-Backed misrepresentation, untracked paid spend, or INV-DC-10 compliance hard-blocks without verified evidence and sign-off.'
    : 'Executive Override — Proceed with explicit risk acknowledgement and logged owner accountability.';
  const opt2 = sanitizeText(String(customOpts[1] || defaultOpt2), 220);

  return [
    `[CREW-PUSHBACK id=${id} from=storyteller severity=${severity}]`,
    `Executive Ask Challenged: ${askChallenged}`,
    `Why the Crew Is Pushing Back: ${reason}`,
    `Crew's Recommended Call: ${recommendedCall}`,
    `Impact Delta: ${impactDelta}`,
    'Options:',
    `1. (Recommended) ${opt1}`,
    `2. ${opt2}`,
  ].join('\n');
}

/**
 * Canonical Wire Envelope 3: [CREW-SYNC id=... from=storyteller to=... kind=decision|campaign|canon vv=...]
 */
function formatSyncEnvelope(sync = {}) {
  const id = sanitizeText(String(sync.id || 'SYNC-ST-01'), 32);
  const rawKind = String(sync.kind || 'campaign').trim().toLowerCase();
  const kind = SYNC_KINDS.includes(rawKind) ? rawKind : 'campaign';
  const toList = Array.isArray(sync.to)
    ? sync.to.map((t) => sanitizeText(String(t).toLowerCase(), 32)).filter(Boolean)
    : sanitizeText(String(sync.to || 'rainmaker,cloutchaser,measureup').toLowerCase(), 160)
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
  const toStr = toList.length > 0 ? toList.join(',') : 'rainmaker';
  const vvNum = Number(sync.vv);
  const vvStr = Number.isFinite(vvNum) ? String(vvNum) : '0';

  const topic = sanitizeText(String(sync.topic || 'StoryTeller positioning and launch alignment'), 180);
  const impact = sanitizeText(String(sync.impact || 'Align downstream peers on verified ICP wedge, proof matrix, and attribution events'), 220);
  const action = sanitizeText(String(sync.action || 'Triage via Value Val or inspect .storyteller.json'), 180);

  return [
    `[CREW-SYNC id=${id} from=storyteller to=${toStr} kind=${kind} vv=${vvStr}]`,
    `Topic: ${topic}`,
    `Impact: ${impact}`,
    `Action: ${action}`,
  ].join('\n');
}

/**
 * Standing 4-Part Launch Delta Brief (`Done · Waiting on You · Failed · Cost/Attribution`).
 * Generated deterministically at $0 LLM cost from `.storyteller.json` + read-only VIBES metrics,
 * or from explicit caller fields, strictly censored via sanitizeText.
 */
function formatLaunchDeltaBrief(brief = {}, ledger = null, options = {}) {
  const cfg = ledger && typeof ledger === 'object' ? ledger : null;
  const claims = cfg && Array.isArray(cfg.claimsRegistry) ? cfg.claimsRegistry : [];
  const campaigns = cfg && Array.isArray(cfg.campaigns) ? cfg.campaigns : [];
  const verifiedClaims = claims.filter((c) => c && c.verified && String(c.shippedEvidence || '').trim());
  const unverifiedClaims = claims.filter((c) => c && (!c.verified || !String(c.shippedEvidence || '').trim()));

  let doneText = typeof brief.done === 'string' && brief.done.trim() ? brief.done : '';
  if (!doneText) {
    const shippedCamps = campaigns
      .filter((c) => c && ['ready', 'active', 'launched', 'completed'].includes(String(c.status || '').toLowerCase()))
      .slice(0, 4)
      .map((c) => `${c.id}[${c.status}]: ${c.title}`);
    const parts = [];
    if (claims.length > 0) parts.push(`${verifiedClaims.length}/${claims.length} verified claims`);
    if (shippedCamps.length > 0) parts.push(shippedCamps.join('; '));
    doneText = parts.length > 0 ? parts.join(' · ') : 'No shipped campaign deltas recorded yet';
  }

  let waitingText = typeof brief.waitingOnYou === 'string' && brief.waitingOnYou.trim() ? brief.waitingOnYou : '';
  if (!waitingText) {
    const waitingParts = [];
    const plannedCamps = campaigns
      .filter((c) => c && String(c.status || '').toLowerCase() === 'planned')
      .slice(0, 3)
      .map((c) => `${c.id} (${c.title})`);
    if (plannedCamps.length > 0) {
      waitingParts.push(`Launch approval (alwaysConfirmActions): ${plannedCamps.join(', ')}`);
    }
    const unwiredCamps = campaigns
      .filter((c) => {
        const a = c && c.attribution && typeof c.attribution === 'object' ? c.attribution : {};
        return !a.wired || !String(a.utmCampaign || '').trim() || !String(a.primaryEvent || '').trim();
      })
      .slice(0, 3)
      .map((c) => c.id);
    if (unwiredCamps.length > 0) {
      waitingParts.push(`MeasureUp attribution wiring needed: ${unwiredCamps.join(', ')}`);
    }
    if (unverifiedClaims.length > 0) {
      waitingParts.push(`${unverifiedClaims.length} unverified claim(s) awaiting shipped evidence`);
    }
    waitingText = waitingParts.length > 0 ? waitingParts.join(' · ') : 'None — no pending confirmations';
  }

  let failedText = typeof brief.failed === 'string' && brief.failed.trim() ? brief.failed : '';
  if (!failedText) {
    const failures = [];
    if (cfg) {
      const proofErr = checkProofBackedClaims(cfg);
      if (proofErr) failures.push(proofErr);
      const attrErr = checkAttributionWired(cfg);
      if (attrErr) failures.push(attrErr);
      const copyLockErr = checkRegulatedCopyLock(cfg);
      if (copyLockErr) failures.push(copyLockErr);
    }
    const stalled = campaigns
      .filter((c) => c && ['paused', 'cut'].includes(String(c.status || '').toLowerCase()))
      .slice(0, 3)
      .map((c) => `${c.id}[${c.status}]`);
    if (stalled.length > 0) failures.push(`Paused/cut: ${stalled.join(', ')}`);
    failedText = failures.length > 0 ? failures.join(' · ') : 'None — all StoryTeller gates clear';
  }

  let costAttrText = typeof brief.costAttribution === 'string' && brief.costAttribution.trim() ? brief.costAttribution : '';
  if (!costAttrText) {
    const tierNote = sanitizeText(String(brief.modelTier || 'docsCopy/local for routine docs & digests; frontier for positioning'), 96);
    const totalPaid = campaigns.reduce((sum, c) => sum + (Number(c && c.paidSpendUsd) || 0), 0);
    const wiredCamps = campaigns.filter((c) => {
      const a = c && c.attribution && typeof c.attribution === 'object' ? c.attribution : {};
      return a.wired === true && Boolean(String(a.utmCampaign || '').trim()) && Boolean(String(a.primaryEvent || '').trim());
    });
    const attrSummary = wiredCamps.length > 0
      ? wiredCamps
          .slice(0, 2)
          .map((c) => `${c.attribution.utmCampaign}->${c.attribution.primaryEvent}`)
          .join(', ')
      : 'unwired';
    const costParts = [
      `tiers=${tierNote}`,
      `paid=$${Number.isInteger(totalPaid) ? totalPaid : totalPaid.toFixed(2)}`,
      `attribution=${wiredCamps.length}/${campaigns.length} wired (${attrSummary})`,
    ];
    const vibes = options && options.vibes && typeof options.vibes === 'object' ? options.vibes : null;
    if (vibes && vibes.present) {
      costParts.push(`VIBES=$${vibes.costUsd} (${vibes.tokensTotal} tok)`);
    }
    costAttrText = costParts.join(' · ');
  }

  return [
    '[STORYTELLER-DELTA-BRIEF]',
    `Done: ${sanitizeText(doneText, 240)}`,
    `Waiting on You: ${sanitizeText(waitingText, 240)}`,
    `Failed: ${sanitizeText(failedText, 240)}`,
    `Cost/Attribution: ${sanitizeText(costAttrText, 240)}`,
  ].join('\n');
}

module.exports = {
  STORYTELLER_FILE,
  RAINMAKER_INBOX_FILE,
  DIGEST_MAX_CHARS,
  CREW_PEER_FILES,
  SENSITIVE_TEXT,
  REGULATED_COPY_LOCK_RE,
  PUSHBACK_SEVERITIES,
  SYNC_KINDS,
  stripInvisibleChars,
  normalizeUnicode,
  decodeJsonEscapes,
  decodeUrlPercent,
  decodeBase64Text,
  extractBase64DecodedViews,
  buildInspectionViews,
  findSensitiveMatch,
  hasSensitivePattern,
  sanitizeText,
  sanitizeStringList,
  sanitizeLedger,
  checkProofBackedClaims,
  checkAttributionWired,
  checkRegulatedCopyLock,
  checkStorytellerJson,
  checkCrewStoreJson,
  localLedgerFile,
  sharedLedgerFile,
  readLedger,
  writeLedger,
  appendRainmakerInbox,
  readVibesSummary,
  resolveSparkConfigPath,
  readCrewPeerStores,
  formatCrewContext,
  formatLedgerContext,
  formatCampaignEnvelope,
  formatPushbackEnvelope,
  formatSyncEnvelope,
  formatLaunchDeltaBrief,
};
