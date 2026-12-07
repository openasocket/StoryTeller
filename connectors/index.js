'use strict';
/**
 * Read-Only API/MCP Connector Registry, Zero-Secret (`INV-16`) Validator,
 * Untrusted Data Fencing (`Compartment Wall`), SSRF-Safe Wayback CDX Builder,
 * and Deterministic Competitor Messaging Diff for StoryTeller (`connectors/index.js`).
 *
 * Hard invariants:
 * - Zero secrets embedded in templates, configs, logs, or status output (`INV-16`).
 * - All connectors default to strictly read-only scopes and `enclaveAllowed: false`,
 *   failing closed whenever an enclave is active.
 * - All external payloads pass through `fenceExternalPayload` (`<= 8192` default,
 *   `<= 16384` hard ceiling, secret-scrubbed, ANSI/bidi/NUL-stripped, closing-tag
 *   and Crew wire-tag neutralized, wrapped in `<untrusted_external_human_data>`).
 * - Zero outbound network calls in this module; Wayback CDX helper builds validated
 *   SSRF-safe request descriptors and performs deterministic offline messaging diffs.
 */

const net = require('net');
const path = require('path');
const {
  readRegularFileBounded,
  parseJsonPlainObject,
} = require('../lib/fs-safe');
const { findSecret } = require('../hooks/guard');
const { stripInvisibleChars } = require('../hooks/ledger');
const {
  scrubSecretsInString,
  truncateUtf8String,
  redactPemBlocksLinear,
} = require('../engine/datasets');
const { resolveEffectiveEnclave } = require('../engine/cli-runner');

const TEMPLATES_PATH = path.join(__dirname, 'templates.json');
const MAX_TEMPLATES_FILE_BYTES = 256 * 1024;
const DEFAULT_MAX_RESPONSE_BYTES = 8192;
const HARD_MAX_RESPONSE_BYTES = 16384;
const MIN_FENCE_BYTES = 256;
const UNTRUSTED_TAG_NAME = 'untrusted_external_human_data';

const SAFE_CONNECTOR_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SAFE_ENV_VAR_NAME_RE = /^[A-Z][A-Z0-9_]{1,127}$/;
const ENV_VAR_REF_RE = /^\$\{?[A-Z][A-Z0-9_]{1,127}\}?$/;
const SENSITIVE_ENV_KEY_RE = /(?:KEY|TOKEN|SECRET|PASS|PWD|AUTH|CRED|JSON|COOKIE|CERT)/i;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const WAYBACK_TIMESTAMP_RE = /^\d{4,14}$/;
const WAYBACK_COLLAPSE_RE = /^(?:timestamp|urlkey|original|mimetype|statuscode|digest|length)(?::\d{1,2})?$/;
const WAYBACK_FILTER_RE = /^!?[a-zA-Z0-9_]+:[a-zA-Z0-9._/+*-]{1,64}$/;
const WAYBACK_MATCH_TYPES = Object.freeze(new Set(['exact', 'prefix', 'host', 'domain']));

const FORBIDDEN_CREDENTIAL_KEYS = Object.freeze(
  new Set([
    'apikey',
    'token',
    'accesstoken',
    'authtoken',
    'refreshtoken',
    'idtoken',
    'bearertoken',
    'personalapikey',
    'secret',
    'clientsecret',
    'secretkey',
    'signingsecret',
    'webhooksecret',
    'password',
    'passwd',
    'passphrase',
    'privatekey',
    'privatekeypem',
    'serviceaccountjson',
    'serviceaccountkey',
    'credentials',
    'authorization',
    'proxyauthorization',
    'cookie',
    'setcookie',
    'xapikey',
    'xauthtoken',
  ])
);

const MUTATING_HTTP_VERBS = Object.freeze(
  new Set(['PUT', 'PATCH', 'DELETE', 'CONNECT', 'TRACE'])
);
const KNOWN_READ_OR_QUERY_VERBS = Object.freeze(new Set(['GET', 'HEAD', 'POST']));
const MUTATING_TOOL_TOKEN_RE =
  /(?:^|[._:-])(create|write|update|delete|remove|drop|insert|patch|put|set|mutate|exec|eval|admin|capture|ingest|submit|publish|destroy|reset|purge)(?:$|[._:-])/i;
const MUTATING_SQL_RE =
  /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|TRUNCATE|CREATE|REPLACE|ATTACH|DETACH|GRANT|REVOKE|MERGE|CALL)\b/i;

const EXTRA_CONNECTOR_SECRET_PATTERNS = Object.freeze([
  ['Google OAuth access token', /\bya29\.[A-Za-z0-9._-]{16,}\b/g],
  ['PostHog API key', /\bph[xc]_[A-Za-z0-9_-]{20,}\b/g],
  ['Bearer authorization token', /\bBearer\s+[A-Za-z0-9._~+/-]{16,}\b/gi],
  ['Basic authorization credentials', /\bBasic\s+[A-Za-z0-9+/=]{16,}\b/gi],
]);

// ANSI escape sequences (OSC, CSI, C1 CSI, 2-byte ESC sequences)
const ANSI_OSC_RE = /\u001B\][^\u0007\u001B]*(?:\u0007|\u001B\\)/g;
const ANSI_CSI_RE = /\u001B\[[0-?]*[ -/]*[@-~]/g;
const ANSI_C1_CSI_RE = /\u009B[0-?]*[ -/]*[@-~]/g;
const ANSI_ESC_RE = /\u001B[@-Z\\-_]/g;
// Unicode bidi overrides/isolates & remaining C0/C1 control chars (preserving \n and \t)
const BIDI_CONTROL_RE = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;
const DISALLOWED_CTRL_RE = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

// Closing/opening untrusted fence breakout neutralization
const UNTRUSTED_TAG_FULL_RE =
  /<\s*\/?\s*(untrusted_(?:external_human|event|cross_effort)_data)\b([^<>]{0,2048})>/gi;
const UNTRUSTED_TAG_PARTIAL_RE =
  /<\s*\/?\s*(untrusted_(?:external_human|event|cross_effort)_data)\b/gi;

// Crew wire-tag smuggling neutralization
const WIRE_TAG_FULL_RE =
  /\[\s*\/?\s*((?:CREW|STORYTELLER|RAINMAKER|MEASUREUP|HEADHONCHO|PROPELLERHEAD|NECKBEARD|HIPSTER|EDGELORD|INFRASMITH|CLOUTCHASER|USERCHAMP|REDLINE|DEALMAKER|TINFOIL)-[A-Z0-9_-]{1,64})\b([^\[\]]{0,2048})\]/gi;
const WIRE_TAG_PARTIAL_RE =
  /\[\s*\/?\s*((?:CREW|STORYTELLER|RAINMAKER|MEASUREUP|HEADHONCHO|PROPELLERHEAD|NECKBEARD|HIPSTER|EDGELORD|INFRASMITH|CLOUTCHASER|USERCHAMP|REDLINE|DEALMAKER|TINFOIL)-[A-Z0-9_-]{1,64})/gi;

const BLOCKED_HOSTNAMES = Object.freeze(
  new Set([
    'localhost',
    'localhost.localdomain',
    'ip6-localhost',
    'ip6-loopback',
    'metadata',
    'metadata.google.internal',
    'metadata.goog',
    'instance-data',
    'instance-data.ec2.internal',
  ])
);

const BLOCKED_HOST_SUFFIXES = Object.freeze([
  '.localhost',
  '.local',
  '.localdomain',
  '.internal',
  '.lan',
  '.home.arpa',
  '.corp',
  '.intranet',
  '.svc.cluster.local',
]);

const CTA_PHRASE_RE =
  /\b(?:get started|start(?: free| now| building| trial)?|try(?: free| now| it)?|book(?: a)? demo|request(?: a)? demo|sign up|signup|install|download|pricing|contact(?: sales| us)?|buy(?: now)?|subscribe|join|launch|deploy|learn more|read(?: the)? docs|upgrade|schedule|claim|watch demo|view demo)\b/i;

const CTA_ATTR_VALUE_RE =
  /\b(?:class|id|role|data-event|data-ph-capture-attribute|data-cta|data-track)[ \t]*=[ \t]*(?:"([^"]{0,1024})"|'([^']{0,1024})')/gi;
const CTA_ATTR_KEYWORD_RE =
  /(?:cta|btn|button|primary|action|signup|demo|trial|install|pricing|hero)/i;

function hasCtaAttribute(attrs) {
  const src = String(attrs || '');
  CTA_ATTR_VALUE_RE.lastIndex = 0;
  let m;
  while ((m = CTA_ATTR_VALUE_RE.exec(src)) !== null) {
    const val = m[1] !== undefined ? m[1] : m[2] || '';
    if (CTA_ATTR_KEYWORD_RE.test(val)) return true;
  }
  return false;
}

let cachedTemplatesDoc = null;

function createConnectorError(message, { code = 'CONNECTOR_ERROR', exitCode = 2 } = {}) {
  const err = new Error(message);
  err.code = code;
  err.exitCode = exitCode;
  return err;
}

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeCredentialKey(key) {
  return String(key || '')
    .trim()
    .toLowerCase()
    .replace(/[-_\s]/g, '');
}

function loadTemplatesDocument(options = {}) {
  const templatesPath = options.templatesPath || TEMPLATES_PATH;
  const useCache = templatesPath === TEMPLATES_PATH && !options.reload;
  if (useCache && cachedTemplatesDoc) {
    return cachedTemplatesDoc;
  }

  const raw = readRegularFileBounded(
    templatesPath,
    MAX_TEMPLATES_FILE_BYTES,
    'connector templates'
  );
  const parsed = parseJsonPlainObject(raw, 'connector templates');
  if (!Array.isArray(parsed.connectors) || parsed.connectors.length === 0) {
    throw createConnectorError('Invalid connector templates: missing non-empty connectors array', {
      code: 'TEMPLATES_INVALID',
      exitCode: 2,
    });
  }

  if (useCache) {
    cachedTemplatesDoc = parsed;
  }
  return parsed;
}

/**
 * Return cloned array of all declarative read-only connector templates.
 */
function listConnectorTemplates(options = {}) {
  const doc = loadTemplatesDocument(options);
  return deepClone(doc.connectors);
}

/**
 * Return cloned descriptor for a single connector ID, or `null` if unknown.
 */
function getConnectorTemplate(id, options = {}) {
  if (typeof id !== 'string') return null;
  const trimmed = id.trim();
  if (!SAFE_CONNECTOR_ID_RE.test(trimmed)) return null;
  const doc = loadTemplatesDocument(options);
  const found = doc.connectors.find((c) => c && c.id === trimmed);
  return found ? deepClone(found) : null;
}

function detectConnectorSecret(text) {
  const raw = String(text || '');
  if (!raw) return null;
  const guardHit = findSecret(raw, 'full');
  if (guardHit) return guardHit.kind;
  for (const [kind, re] of EXTRA_CONNECTOR_SECRET_PATTERNS) {
    re.lastIndex = 0;
    if (re.test(raw)) return kind;
  }
  return null;
}

function scrubConnectorSecretsInLine(line) {
  let out = String(line || '');
  let redactedCount = 0;
  for (const [, re] of EXTRA_CONNECTOR_SECRET_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, () => {
      redactedCount += 1;
      return '[REDACTED_SECRET]';
    });
  }
  const base = scrubSecretsInString(out);
  out = base.text;
  redactedCount += base.redactedCount;
  if (detectConnectorSecret(out)) {
    redactedCount += 1;
    return { text: '[REDACTED_SECRET]', redactedCount };
  }
  return { text: out, redactedCount };
}

function scrubConnectorSecrets(text) {
  // 1. Redact full multi-line PEM private key blocks BEFORE splitting on newlines (strictly O(N))
  const pemRes = redactPemBlocksLinear(String(text || ''), {
    replacement: '[REDACTED_SECRET]',
    redactUnclosedToEnd: true,
  });
  let working = pemRes.text;
  let redactedCount = pemRes.redactedCount;

  // 2. Redact connector-specific and base patterns across the whole string
  for (const [, re] of EXTRA_CONNECTOR_SECRET_PATTERNS) {
    re.lastIndex = 0;
    working = working.replace(re, () => {
      redactedCount += 1;
      return '[REDACTED_SECRET]';
    });
  }
  const wholeBase = scrubSecretsInString(working);
  working = wholeBase.text;
  redactedCount += wholeBase.redactedCount;

  // 3. Defense-in-depth line-by-line pass using guard.js findSecret
  const lines = working.split('\n');
  const scrubbedLines = lines.map((line) => {
    const res = scrubConnectorSecretsInLine(line);
    redactedCount += res.redactedCount;
    return res.text;
  });
  let joined = scrubbedLines.join('\n');
  if (detectConnectorSecret(joined)) {
    redactedCount += 1;
    joined = '[REDACTED_SECRET]';
  }
  return { text: joined, redactedCount };
}

function sanitizeSourceId(sourceId, maxLen = 64) {
  const raw = stripInvisibleChars(String(sourceId || ''));
  if (!raw.trim()) {
    return 'external';
  }
  if (detectConnectorSecret(raw)) {
    return 'redacted-source';
  }
  const scrubbed = scrubConnectorSecrets(raw);
  if (scrubbed.redactedCount > 0) {
    return 'redacted-source';
  }
  const cleaned = scrubbed.text
    .replace(/[^a-zA-Z0-9._:/-]/g, '_')
    .replace(/^_+/, '')
    .replace(/(?<!_)_+$/, '')
    .slice(0, Math.max(8, Math.min(64, maxLen)));
  if (!cleaned) {
    return 'external';
  }
  if (detectConnectorSecret(cleaned)) {
    return 'redacted-source';
  }
  return cleaned;
}

function neutralizeTagsAndWireEnvelopes(text) {
  let out = String(text || '');
  for (let pass = 0; pass < 6; pass += 1) {
    const before = out;
    out = out.replace(UNTRUSTED_TAG_FULL_RE, (_, tag) => `(neutralized-tag:${tag.toLowerCase()})`);
    out = out.replace(UNTRUSTED_TAG_PARTIAL_RE, (_, tag) => `(neutralized-tag:${tag.toLowerCase()})`);
    out = out.replace(WIRE_TAG_FULL_RE, (_, tag) => `(neutralized-wire-tag:${tag.toUpperCase()})`);
    out = out.replace(WIRE_TAG_PARTIAL_RE, (_, tag) => `(neutralized-wire-tag:${tag.toUpperCase()})`);
    if (out === before) break;
  }
  return out;
}

/**
 * Fence external untrusted payload with secret scrubbing, ANSI/bidi/NUL stripping,
 * nested closing-tag & Crew wire-tag neutralization, and strict UTF-8 byte cap
 * (`<= 8192` default, `<= 16384` hard ceiling).
 *
 * Returns `{ fenced, bytes, maxBytes, truncated, redactedSecrets, source }`.
 */
function fenceExternalPayloadWithMeta(sourceId, rawText, options = {}) {
  const requestedMax =
    options && options.maxBytes !== undefined ? Number(options.maxBytes) : DEFAULT_MAX_RESPONSE_BYTES;
  const normalizedMax =
    Number.isFinite(requestedMax) && requestedMax > 0
      ? Math.floor(requestedMax)
      : DEFAULT_MAX_RESPONSE_BYTES;
  const effectiveMaxBytes = Math.min(Math.max(MIN_FENCE_BYTES, normalizedMax), HARD_MAX_RESPONSE_BYTES);
  const emptyWrapperOverhead = Buffer.byteLength(
    `<${UNTRUSTED_TAG_NAME} source="">\n\n</${UNTRUSTED_TAG_NAME}>`,
    'utf8'
  );
  const maxSourceLen = Math.max(8, Math.min(64, effectiveMaxBytes - emptyWrapperOverhead - 16));
  const safeSource = sanitizeSourceId(sourceId, maxSourceLen);

  let rawStr;
  if (rawText === null || rawText === undefined) {
    rawStr = '';
  } else if (typeof rawText === 'string') {
    rawStr = rawText;
  } else if (Buffer.isBuffer(rawText)) {
    rawStr = rawText.toString('utf8');
  } else {
    try {
      rawStr = JSON.stringify(rawText);
    } catch {
      rawStr = String(rawText);
    }
  }

  // 1. Strip ANSI escapes, normalize newlines, strip bidi/invisible/NUL/control chars
  let body = rawStr
    .replace(ANSI_OSC_RE, '')
    .replace(ANSI_CSI_RE, '')
    .replace(ANSI_C1_CSI_RE, '')
    .replace(ANSI_ESC_RE, '')
    .replace(/\r\n?/g, '\n');
  body = stripInvisibleChars(body)
    .replace(BIDI_CONTROL_RE, '')
    .replace(DISALLOWED_CTRL_RE, '');

  // 2. Scrub secrets BEFORE truncation so partial secrets cannot leak
  const scrubbed = scrubConnectorSecrets(body);
  body = scrubbed.text;

  // 3. Neutralize nested untrusted fence breakout tags and Crew wire-tag smuggling
  body = neutralizeTagsAndWireEnvelopes(body);

  // 4. Enforce strict UTF-8 byte budget INCLUDING opening and closing fence tags
  const openTag = `<${UNTRUSTED_TAG_NAME} source="${safeSource}">\n`;
  const closeTag = `\n</${UNTRUSTED_TAG_NAME}>`;
  const overheadBytes = Buffer.byteLength(openTag, 'utf8') + Buffer.byteLength(closeTag, 'utf8');
  const bodyBudget = Math.max(0, effectiveMaxBytes - overheadBytes);

  let truncated = false;
  if (Buffer.byteLength(body, 'utf8') > bodyBudget) {
    truncated = true;
    body = truncateUtf8String(body, bodyBudget);
    // Re-neutralize in case truncation boundary created a partial match
    body = neutralizeTagsAndWireEnvelopes(body);
    if (Buffer.byteLength(body, 'utf8') > bodyBudget) {
      body = truncateUtf8String(body, bodyBudget);
    }
  }

  const fenced = `${openTag}${body}${closeTag}`;
  const bytes = Buffer.byteLength(fenced, 'utf8');

  return {
    fenced,
    bytes,
    maxBytes: effectiveMaxBytes,
    truncated,
    redactedSecrets: scrubbed.redactedCount,
    source: safeSource,
  };
}

/**
 * Wrap untrusted external text in `<untrusted_external_human_data source="...">...</untrusted_external_human_data>`
 * with strict secret scrubbing, ANSI/bidi/NUL stripping, tag/wire-tag neutralization, and `<= 8192` default cap
 * (`<= 16384` absolute ceiling).
 */
function fenceExternalPayload(sourceId, rawText, options = {}) {
  return fenceExternalPayloadWithMeta(sourceId, rawText, options).fenced;
}

function parseIpv4Octets(host) {
  if (!net.isIPv4(host)) return null;
  const parts = host.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return parts;
}

function isBlockedIpv4(octets) {
  const [a, b, c] = octets;
  if (a === 0) return '0.0.0.0/8 (unspecified network)';
  if (a === 10) return '10.0.0.0/8 (RFC1918 private)';
  if (a === 100 && b >= 64 && b <= 127) return '100.64.0.0/10 (CGNAT private)';
  if (a === 127) return '127.0.0.0/8 (loopback)';
  if (a === 169 && b === 254) return '169.254.0.0/16 (link-local / cloud metadata)';
  if (a === 172 && b >= 16 && b <= 31) return '172.16.0.0/12 (RFC1918 private)';
  if (a === 192 && b === 0 && c === 0) return '192.0.0.0/24 (IETF reserved)';
  if (a === 192 && b === 0 && c === 2) return '192.0.2.0/24 (TEST-NET-1)';
  if (a === 192 && b === 88 && c === 99) return '192.88.99.0/24 (6to4 relay anycast)';
  if (a === 192 && b === 168) return '192.168.0.0/16 (RFC1918 private)';
  if (a === 198 && (b === 18 || b === 19)) return '198.18.0.0/15 (benchmarking)';
  if (a === 198 && b === 51 && c === 100) return '198.51.100.0/24 (TEST-NET-2)';
  if (a === 203 && b === 0 && c === 113) return '203.0.113.0/24 (TEST-NET-3)';
  if (a >= 224) return '224.0.0.0/4+ (multicast / reserved / broadcast)';
  return null;
}

function expandIpv6ToHextets(rawIp) {
  const zoneIdx = rawIp.indexOf('%');
  const ip = (zoneIdx === -1 ? rawIp : rawIp.slice(0, zoneIdx)).toLowerCase();
  if (!net.isIPv6(ip)) return null;

  let work = ip;
  // Convert trailing embedded IPv4 (e.g. ::ffff:127.0.0.1) to two hex groups
  const lastColon = work.lastIndexOf(':');
  if (lastColon !== -1 && work.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4Octets(work.slice(lastColon + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    work = `${work.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = work.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':').filter(Boolean) : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':').filter(Boolean) : [];
  const missing = 8 - (left.length + right.length);
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;

  const groups = [...left, ...Array(missing).fill('0'), ...right];
  if (groups.length !== 8) return null;
  const hextets = groups.map((g) => parseInt(g, 16));
  if (hextets.some((n) => !Number.isInteger(n) || n < 0 || n > 0xffff)) return null;
  return hextets;
}

function isBlockedIpv6(rawIp) {
  const h = expandIpv6ToHextets(rawIp);
  if (!h) return 'malformed IPv6 address';
  const allZero = h.every((x) => x === 0);
  if (allZero) return '::/128 (unspecified)';
  if (h.slice(0, 7).every((x) => x === 0) && h[7] === 1) return '::1/128 (loopback)';
  // IPv4-mapped ::ffff:0:0/96 or IPv4-compatible ::0:0/96
  if (
    h.slice(0, 5).every((x) => x === 0) &&
    (h[5] === 0xffff || h[5] === 0)
  ) {
    const octets = [(h[6] >> 8) & 0xff, h[6] & 0xff, (h[7] >> 8) & 0xff, h[7] & 0xff];
    const v4Reason = isBlockedIpv4(octets);
    if (v4Reason) return `IPv4-mapped ${v4Reason}`;
  }
  // IPv4-translated ::ffff:0:0:0/96 (RFC 2765 / SIIT)
  if (h.slice(0, 4).every((x) => x === 0) && h[4] === 0xffff && h[5] === 0) {
    return '::ffff:0:0:0/96 (IPv4-translated)';
  }
  // NAT64 well-known prefix 64:ff9b::/96
  if (h[0] === 0x0064 && h[1] === 0xff9b && h.slice(2, 6).every((x) => x === 0)) {
    const octets = [(h[6] >> 8) & 0xff, h[6] & 0xff, (h[7] >> 8) & 0xff, h[7] & 0xff];
    const v4Reason = isBlockedIpv4(octets);
    if (v4Reason) return `NAT64 ${v4Reason}`;
  }
  // NAT64 local-use prefix 64:ff9b:1::/48 (RFC 8215)
  if (h[0] === 0x0064 && h[1] === 0xff9b && h[2] === 0x0001) {
    return '64:ff9b:1::/48 (NAT64 local-use)';
  }
  // 6to4 tunneling prefix 2002::/16 (RFC 3056)
  if (h[0] === 0x2002) return '2002::/16 (6to4 tunneling)';
  // Teredo tunneling prefix 2001:0000::/32 (RFC 4380)
  if (h[0] === 0x2001 && h[1] === 0x0000) return '2001::/32 (Teredo tunneling)';
  // IETF special-purpose benchmarking & ORCHID ranges
  if (h[0] === 0x2001 && h[1] === 0x0002 && h[2] === 0x0000) return '2001:2::/48 (benchmarking)';
  if (h[0] === 0x2001 && (h[1] & 0xfff0) === 0x0010) return '2001:10::/28 (ORCHID)';
  if (h[0] === 0x2001 && (h[1] & 0xfff0) === 0x0020) return '2001:20::/28 (ORCHIDv2)';
  if ((h[0] & 0xfe00) === 0xfc00) return 'fc00::/7 (unique local / private)';
  if ((h[0] & 0xffc0) === 0xfe80) return 'fe80::/10 (link-local)';
  if ((h[0] & 0xffc0) === 0xfec0) return 'fec0::/10 (deprecated site-local)';
  if ((h[0] & 0xff00) === 0xff00) return 'ff00::/8 (multicast)';
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return '100::/64 (discard)';
  if (h[0] === 0x2001 && h[1] === 0x0db8) return '2001:db8::/32 (documentation)';
  return null;
}

/**
 * SSRF-safe public HTTP/HTTPS URL validator.
 * Rejects non-http(s) schemes (`file:`, etc.), credentials in URL, `localhost`,
 * loopback/private/link-local/metadata IPv4 & IPv6 literals, and internal suffixes.
 */
function validatePublicHttpUrl(rawUrl, label = 'targetUrl') {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw createConnectorError(`Invalid ${label}: expected non-empty http:// or https:// URL`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }
  const trimmed = rawUrl.trim();
  if (trimmed.length > 2048 || CONTROL_CHAR_RE.test(trimmed) || /\s/.test(trimmed)) {
    throw createConnectorError(`Invalid ${label}: whitespace, control chars, or excessive length rejected`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw createConnectorError(`Invalid ${label}: malformed URL`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }

  const safeDisplay = (val) => scrubConnectorSecrets(String(val || '')).text.slice(0, 80);

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw createConnectorError(
      `Invalid ${label}: protocol "${safeDisplay(parsed.protocol)}" blocked (only public http: and https: allowed)`,
      { code: 'SSRF_BLOCKED', exitCode: 2 }
    );
  }

  // Reject any embedded credentials (including empty `user:@host` or `@host`)
  const schemeEnd = trimmed.indexOf('://');
  const authorityPart = schemeEnd !== -1 ? trimmed.slice(schemeEnd + 3).split(/[/?#]/)[0] : '';
  if (parsed.username || parsed.password || authorityPart.includes('@')) {
    throw createConnectorError(`Invalid ${label}: embedded URL credentials are not allowed`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }

  const rawHost = parsed.hostname;
  if (!rawHost) {
    throw createConnectorError(`Invalid ${label}: missing hostname`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }

  const unbracketed =
    rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;
  const host = unbracketed.replace(/(?<!\.)\.+$/, '').toLowerCase();

  if (!host) {
    throw createConnectorError(`Invalid ${label}: empty hostname`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }

  if (BLOCKED_HOSTNAMES.has(host) || BLOCKED_HOST_SUFFIXES.some((s) => host.endsWith(s))) {
    throw createConnectorError(`SSRF blocked for ${label}: internal or local hostname "${safeDisplay(host)}"`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }

  const v4 = parseIpv4Octets(host);
  if (v4) {
    const reason = isBlockedIpv4(v4);
    if (reason) {
      throw createConnectorError(`SSRF blocked for ${label}: IPv4 address in ${reason}`, {
        code: 'SSRF_BLOCKED',
        exitCode: 2,
      });
    }
    return parsed.toString();
  }

  if (net.isIPv6(host) || rawHost.startsWith('[')) {
    const reason = isBlockedIpv6(host);
    if (reason) {
      throw createConnectorError(`SSRF blocked for ${label}: IPv6 address in ${reason}`, {
        code: 'SSRF_BLOCKED',
        exitCode: 2,
      });
    }
    return parsed.toString();
  }

  // Reject single-label non-public hostnames (e.g. `intranet`, `db`, `redis`)
  if (!host.includes('.')) {
    throw createConnectorError(`SSRF blocked for ${label}: single-label internal hostname "${safeDisplay(host)}"`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }

  const tld = host.slice(host.lastIndexOf('.') + 1);
  if (!/^[a-z0-9-]{2,63}$/.test(tld) || /^\d+$/.test(tld)) {
    throw createConnectorError(`SSRF blocked for ${label}: invalid public domain TLD "${safeDisplay(tld)}"`, {
      code: 'SSRF_BLOCKED',
      exitCode: 2,
    });
  }

  return parsed.toString();
}

function normalizeEndpointPathPattern(templatePath) {
  return String(templatePath || '')
    .trim()
    .replace(/\{[^}]+\}/g, '[^/]+');
}

function endpointMatchesTemplate(template, method, reqPath, tool) {
  const upperMethod = String(method || '').trim().toUpperCase();
  const endpoints = Array.isArray(template.readOnlyEndpoints) ? template.readOnlyEndpoints : [];
  const hasTool = typeof tool === 'string' && tool.trim().length > 0;
  const cleanTool = hasTool ? tool.trim() : null;
  const hasPath = typeof reqPath === 'string' && reqPath.trim().length > 0;
  let cleanReqPath = null;
  if (hasPath) {
    cleanReqPath = reqPath.trim().split(/[?#]/)[0];
    if (cleanReqPath.split('/').includes('..') || cleanReqPath.includes('\\')) {
      return false;
    }
  }
  if (!hasTool && !hasPath) return false;

  return endpoints.some((ep) => {
    if (!ep || ep.readOnlyQuery !== true) return false;
    if (String(ep.method || '').toUpperCase() !== upperMethod) return false;
    const toolOk = !hasTool || ep.tool === cleanTool;
    if (!toolOk) return false;
    if (!hasPath) return true;
    if (cleanReqPath === ep.path) return true;
    const pattern = new RegExp(`^${normalizeEndpointPathPattern(ep.path)}$`);
    return pattern.test(cleanReqPath);
  });
}

function resolveConnectorEnclave(options = {}) {
  try {
    return resolveEffectiveEnclave({
      enclave: options.enclave,
      cwd: options.cwd || process.cwd(),
      env: options.env || process.env,
    });
  } catch (err) {
    return {
      active: true,
      id: 'enclave-fail-closed',
      error: err && err.message ? err.message : String(err),
    };
  }
}

/**
 * Fail-closed validator for a connector ID and optional config object.
 * Rejects unknown IDs, active enclaves (`enclaveAllowed === false`), embedded secrets,
 * raw credential fields, mutating/non-allowlisted tools or HTTP verbs, and SSRF host overrides.
 */
function validateConnectorConfig(id, config = {}, options = {}) {
  const errors = [];
  const warnings = [];
  const template = getConnectorTemplate(id, options);

  if (!template) {
    const safeId = scrubConnectorSecrets(String(id || '')).text.slice(0, 80);
    return {
      ok: false,
      valid: false,
      connectorId: safeId,
      enclaveBlocked: false,
      enclave: 'unknown',
      errors: [`Unknown connector id "${safeId}"`],
      warnings,
      template: null,
    };
  }

  // 1. Enclave fail-closed check
  const enclaveInfo = resolveConnectorEnclave(options);
  let enclaveBlocked = false;
  if (enclaveInfo.error) {
    enclaveBlocked = true;
    errors.push(scrubConnectorSecrets(enclaveInfo.error).text);
  } else if (enclaveInfo.active && template.enclaveAllowed !== true) {
    enclaveBlocked = true;
    errors.push(
      `Enclave mode (${enclaveInfo.id}) blocks external connector "${template.id}" (enclaveAllowed: false)`
    );
  }

  // 2. Config shape check
  if (config !== null && config !== undefined) {
    if (typeof config !== 'object' || Array.isArray(config)) {
      errors.push('Invalid connector config: expected a plain JSON object');
      return {
        ok: false,
        valid: false,
        connectorId: template.id,
        enclaveBlocked,
        enclave: enclaveInfo.id,
        errors,
        warnings,
        template: {
          id: template.id,
          accessMode: template.accessMode,
          authMode: template.authMode,
          owningPersonas: template.owningPersonas,
          enclaveAllowed: template.enclaveAllowed,
          maxResponseBytes: template.maxResponseBytes,
        },
      };
    }
  }
  const cfg = config && typeof config === 'object' ? config : {};

  // 3. Access / enclave / auth / byte-cap invariants
  if (cfg.enclaveAllowed === true && template.enclaveAllowed === false) {
    errors.push(`Cannot override enclaveAllowed=false on connector "${template.id}"`);
  }
  if (cfg.readOnly === false) {
    errors.push(`Cannot disable readOnly mode on connector "${template.id}"`);
  }
  if (cfg.accessMode !== undefined && String(cfg.accessMode).trim().toLowerCase() !== 'read-only') {
    errors.push(`Connector "${template.id}" only permits accessMode="read-only"`);
  }
  if (cfg.authMode !== undefined && String(cfg.authMode).trim() !== template.authMode) {
    errors.push(
      `Connector "${template.id}" requires authMode="${template.authMode}" (received "${scrubConnectorSecrets(String(cfg.authMode)).text}")`
    );
  }
  if (cfg.maxResponseBytes !== undefined) {
    if (
      !Number.isInteger(cfg.maxResponseBytes) ||
      cfg.maxResponseBytes <= 0 ||
      cfg.maxResponseBytes > HARD_MAX_RESPONSE_BYTES
    ) {
      errors.push(
        `Invalid maxResponseBytes: must be an integer between 1 and ${HARD_MAX_RESPONSE_BYTES}`
      );
    }
  }

  // 4. Deep recursive zero-secret (`INV-16`) & raw-credential-field scan
  const seen = new WeakSet();
  const MAX_CONFIG_WALK_NODES = 50000;
  let walkedNodes = 0;
  let nodeCapExceeded = false;
  const knownSensitiveEnvVars = new Set([
    ...(template.requiredEnvVars || []),
    ...(template.authEnvVarOneOf || []),
  ]);

  function walkConfig(node, keyPath, depth) {
    walkedNodes += 1;
    if (walkedNodes > MAX_CONFIG_WALK_NODES) {
      if (!nodeCapExceeded) {
        nodeCapExceeded = true;
        errors.push(`Connector config exceeds maximum node cap (${MAX_CONFIG_WALK_NODES})`);
      }
      return;
    }
    if (depth > 16) {
      errors.push(`Connector config nesting too deep at ${keyPath}`);
      return;
    }
    if (typeof node === 'string') {
      const secretKind = detectConnectorSecret(node);
      if (secretKind) {
        errors.push(`INV-16 secret violation at "${keyPath}": embedded ${secretKind} rejected`);
      }
      return;
    }
    if (!node || typeof node !== 'object') return;
    if (seen.has(node)) {
      errors.push(`Circular reference detected in connector config at "${keyPath}"`);
      return;
    }
    seen.add(node);

    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i += 1) {
        walkConfig(node[i], `${keyPath}[${i}]`, depth + 1);
      }
      return;
    }

    for (const [k, v] of Object.entries(node)) {
      const keySecret = detectConnectorSecret(k);
      const safeKey = keySecret
        ? '[REDACTED_SECRET]'
        : scrubConnectorSecrets(k).text.slice(0, 80);
      const childPath = keyPath ? `${keyPath}.${safeKey}` : safeKey;
      const normKey = normalizeCredentialKey(k);
      if (FORBIDDEN_CREDENTIAL_KEYS.has(normKey)) {
        errors.push(
          `INV-16 violation: raw credential field "${safeKey}" is forbidden at "${childPath}"; reference environment variable names only`
        );
      }
      if (keySecret) {
        errors.push(`INV-16 secret violation in config key at "${childPath}": embedded ${keySecret} rejected`);
      }
      walkConfig(v, childPath, depth + 1);
    }
  }

  walkConfig(cfg, 'config', 0);

  // Defense-in-depth whole-object secret scan (catches key=value forms across serialized JSON)
  try {
    const serialized = JSON.stringify(cfg);
    const wholeHit = detectConnectorSecret(serialized);
    if (wholeHit && !errors.some((e) => e.includes('INV-16 secret violation'))) {
      errors.push(`INV-16 secret violation: embedded ${wholeHit} detected in connector config`);
    }
  } catch {
    errors.push('Invalid connector config: unable to serialize config to JSON');
  }

  // Validate `env` map references env var placeholders ONLY (INV-16 strict zero-literal)
  function validateEnvMap(envObj, label) {
    if (!envObj || typeof envObj !== 'object' || Array.isArray(envObj)) {
      errors.push(`Invalid ${label}: expected plain object mapping env var names to \${ENV_VAR} references`);
      return;
    }
    for (const [envKey, envVal] of Object.entries(envObj)) {
      if (!SAFE_ENV_VAR_NAME_RE.test(envKey)) {
        errors.push(`Invalid env var name in ${label}: "${scrubConnectorSecrets(envKey).text.slice(0, 80)}"`);
        continue;
      }
      if (typeof envVal !== 'string') {
        errors.push(`Invalid ${label}.${envKey}: expected string \${ENV_VAR} reference`);
        continue;
      }
      if (!ENV_VAR_REF_RE.test(envVal.trim())) {
        const isSensitiveKey = knownSensitiveEnvVars.has(envKey) || SENSITIVE_ENV_KEY_RE.test(envKey);
        errors.push(
          `INV-16 violation at ${label}.${envKey}: raw literal${isSensitiveKey ? ' secret/credential' : ''} value rejected; use "\${${envKey}}" env-var reference only`
        );
      }
    }
  }

  if (cfg.env !== undefined) {
    validateEnvMap(cfg.env, 'config.env');
  }

  // Validate env-var name lists if present in config
  for (const listField of ['requiredEnvVars', 'optionalEnvVars', 'authEnvVarOneOf', 'envVars']) {
    if (cfg[listField] !== undefined) {
      if (!Array.isArray(cfg[listField])) {
        errors.push(`Invalid config.${listField}: expected array of env var names`);
      } else {
        for (const entry of cfg[listField]) {
          if (typeof entry !== 'string' || !SAFE_ENV_VAR_NAME_RE.test(entry.trim())) {
            errors.push(
              `INV-16 violation in config.${listField}: entries must be uppercase env var names only`
            );
          }
        }
      }
    }
  }

  // 5. Tool allowlist & mutating tool rejection
  const allowlistSet = new Set(template.readOnlyToolsAllowlist || []);
  const requestedTools = [];
  if (cfg.tool !== undefined) requestedTools.push(cfg.tool);
  for (const field of ['tools', 'allowedTools', 'readOnlyToolsAllowlist']) {
    if (cfg[field] !== undefined) {
      if (!Array.isArray(cfg[field])) {
        errors.push(`Invalid config.${field}: expected array of read-only tool names`);
      } else {
        requestedTools.push(...cfg[field]);
      }
    }
  }
  for (const rawTool of requestedTools) {
    if (typeof rawTool !== 'string' || !rawTool.trim()) {
      errors.push('Invalid tool entry: expected non-empty string');
      continue;
    }
    const t = rawTool.trim();
    if (!allowlistSet.has(t)) {
      const mutatingHint = MUTATING_TOOL_TOKEN_RE.test(t) ? ' (mutating tool blocked)' : '';
      errors.push(
        `Tool "${scrubConnectorSecrets(t).text}" is not in readOnlyToolsAllowlist for "${template.id}"${mutatingHint}`
      );
    }
  }

  // 6. HTTP verb & endpoint read-only enforcement
  const allowedMethods = new Set((template.allowedHttpMethods || ['GET']).map((m) => m.toUpperCase()));

  function checkMethodEntry(rawMethod, contextLabel, reqPath = null, toolName = null) {
    if (typeof rawMethod !== 'string' || !rawMethod.trim()) {
      errors.push(`Invalid HTTP method at ${contextLabel}`);
      return;
    }
    const verb = rawMethod.trim().toUpperCase();
    if (MUTATING_HTTP_VERBS.has(verb)) {
      errors.push(`Mutating HTTP verb "${verb}" is forbidden on read-only connector "${template.id}" (${contextLabel})`);
      return;
    }
    if (!KNOWN_READ_OR_QUERY_VERBS.has(verb)) {
      errors.push(`Unsupported HTTP verb "${scrubConnectorSecrets(verb).text}" at ${contextLabel}`);
      return;
    }
    if (!allowedMethods.has(verb)) {
      errors.push(
        `HTTP verb "${verb}" is not permitted on connector "${template.id}" (allowed: ${[...allowedMethods].join(', ')})`
      );
      return;
    }
    if (verb === 'POST') {
      const matched = endpointMatchesTemplate(template, 'POST', reqPath, toolName);
      if (!matched) {
        errors.push(
          `POST is restricted to allowlisted read-only query endpoints on "${template.id}" (${contextLabel})`
        );
      }
    }
  }

  if (cfg.method !== undefined) {
    checkMethodEntry(cfg.method, 'config.method', cfg.path || cfg.endpoint || null, cfg.tool || null);
  }
  if (cfg.httpMethod !== undefined) {
    checkMethodEntry(
      cfg.httpMethod,
      'config.httpMethod',
      cfg.path || cfg.endpoint || null,
      cfg.tool || null
    );
  }
  for (const field of ['methods', 'allowedHttpMethods']) {
    if (cfg[field] !== undefined) {
      if (!Array.isArray(cfg[field])) {
        errors.push(`Invalid config.${field}: expected array of HTTP methods`);
      } else {
        for (const m of cfg[field]) {
          checkMethodEntry(m, `config.${field}`, null, null);
        }
      }
    }
  }
  for (const field of ['endpoints', 'requests', 'readOnlyEndpoints']) {
    if (cfg[field] !== undefined) {
      if (!Array.isArray(cfg[field])) {
        errors.push(`Invalid config.${field}: expected array of endpoint descriptors`);
      } else {
        cfg[field].forEach((ep, idx) => {
          const itemLabel = `config.${field}[${idx}]`;
          if (!ep || typeof ep !== 'object' || Array.isArray(ep)) {
            errors.push(`Invalid ${itemLabel}: expected object`);
            return;
          }
          if (ep.readOnly === false) {
            errors.push(`Cannot disable readOnly mode at ${itemLabel}`);
          }
          if (ep.enclaveAllowed === true && template.enclaveAllowed === false) {
            errors.push(`Cannot override enclaveAllowed=false at ${itemLabel}`);
          }
          if (ep.readOnlyQuery === false || (field === 'readOnlyEndpoints' && ep.readOnlyQuery !== true)) {
            errors.push(`Endpoint at ${itemLabel} must declare readOnlyQuery=true`);
          }
          const epMethod = ep.method !== undefined ? ep.method : ep.httpMethod;
          if (epMethod !== undefined) {
            checkMethodEntry(epMethod, itemLabel, ep.path || ep.endpoint || null, ep.tool || null);
          }
          if (ep.tool !== undefined && !allowlistSet.has(String(ep.tool).trim())) {
            errors.push(
              `Tool "${scrubConnectorSecrets(String(ep.tool)).text}" at ${itemLabel} is not in readOnlyToolsAllowlist`
            );
          }
          for (const queryField of ['query', 'hogql', 'sql']) {
            if (typeof ep[queryField] === 'string' && MUTATING_SQL_RE.test(ep[queryField])) {
              errors.push(
                `Mutating query keyword rejected at ${itemLabel}.${queryField} (strictly read-only queries allowed)`
              );
            }
          }
          for (const urlField of ['host', 'baseUrl', 'url', 'siteUrl']) {
            if (ep[urlField] !== undefined) {
              const val = String(ep[urlField]).trim();
              if (!ENV_VAR_REF_RE.test(val)) {
                try {
                  validatePublicHttpUrl(val, `${itemLabel}.${urlField}`);
                } catch (err) {
                  errors.push(scrubConnectorSecrets(err.message).text);
                }
              }
            }
          }
        });
      }
    }
  }

  // Validate nested `mcpServerTemplate` overrides if provided
  if (cfg.mcpServerTemplate !== undefined) {
    const tplCfg = cfg.mcpServerTemplate;
    if (!tplCfg || typeof tplCfg !== 'object' || Array.isArray(tplCfg)) {
      errors.push('Invalid config.mcpServerTemplate: expected plain object');
    } else {
      if (tplCfg.readOnly === false) {
        errors.push(`Cannot disable readOnly mode in config.mcpServerTemplate on connector "${template.id}"`);
      }
      if (tplCfg.enclaveAllowed === true && template.enclaveAllowed === false) {
        errors.push(`Cannot override enclaveAllowed=false in config.mcpServerTemplate on connector "${template.id}"`);
      }
      if (tplCfg.accessMode !== undefined && String(tplCfg.accessMode).trim().toLowerCase() !== 'read-only') {
        errors.push(`config.mcpServerTemplate only permits accessMode="read-only" on connector "${template.id}"`);
      }
      if (tplCfg.maxResponseBytes !== undefined) {
        if (
          !Number.isInteger(tplCfg.maxResponseBytes) ||
          tplCfg.maxResponseBytes <= 0 ||
          tplCfg.maxResponseBytes > HARD_MAX_RESPONSE_BYTES
        ) {
          errors.push(
            `Invalid config.mcpServerTemplate.maxResponseBytes: must be an integer between 1 and ${HARD_MAX_RESPONSE_BYTES}`
          );
        }
      }
      if (tplCfg.env !== undefined) {
        validateEnvMap(tplCfg.env, 'config.mcpServerTemplate.env');
      }
      if (tplCfg.envVars !== undefined) {
        if (!Array.isArray(tplCfg.envVars)) {
          errors.push('Invalid config.mcpServerTemplate.envVars: expected array of env var names');
        } else {
          for (const entry of tplCfg.envVars) {
            if (typeof entry !== 'string' || !SAFE_ENV_VAR_NAME_RE.test(entry.trim())) {
              errors.push(
                'INV-16 violation in config.mcpServerTemplate.envVars: entries must be uppercase env var names only'
              );
            }
          }
        }
      }
    }
  }

  // 7. Reject mutating HogQL / SQL queries if passed in config
  for (const queryField of ['query', 'hogql', 'sql']) {
    if (typeof cfg[queryField] === 'string' && MUTATING_SQL_RE.test(cfg[queryField])) {
      errors.push(`Mutating query keyword rejected at config.${queryField} (strictly read-only queries allowed)`);
    }
  }

  // 8. Validate any concrete URL/host fields against SSRF rules
  for (const urlField of ['host', 'baseUrl', 'url', 'siteUrl']) {
    if (cfg[urlField] !== undefined) {
      const val = String(cfg[urlField]).trim();
      if (!ENV_VAR_REF_RE.test(val)) {
        try {
          validatePublicHttpUrl(val, `config.${urlField}`);
        } catch (err) {
          errors.push(scrubConnectorSecrets(err.message).text);
        }
      }
    }
  }

  const scrubbedErrors = errors.map((e) => scrubConnectorSecrets(e).text);
  const scrubbedWarnings = warnings.map((w) => scrubConnectorSecrets(w).text);

  return {
    ok: scrubbedErrors.length === 0,
    valid: scrubbedErrors.length === 0,
    connectorId: template.id,
    enclaveBlocked,
    enclave: enclaveInfo.id,
    errors: scrubbedErrors,
    warnings: scrubbedWarnings,
    template: {
      id: template.id,
      accessMode: template.accessMode,
      authMode: template.authMode,
      owningPersonas: template.owningPersonas,
      enclaveAllowed: template.enclaveAllowed,
      maxResponseBytes: template.maxResponseBytes,
    },
  };
}

function hasEnvVarPresent(envObj, varName) {
  if (!envObj || typeof envObj !== 'object') return false;
  if (Object.prototype.hasOwnProperty.call(envObj, varName)) {
    const val = envObj[varName];
    return typeof val === 'string' && val.trim().length > 0;
  }
  if (process.platform === 'win32') {
    const upper = varName.toUpperCase();
    for (const [k, v] of Object.entries(envObj)) {
      if (k.toUpperCase() === upper && typeof v === 'string' && v.trim().length > 0) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Inspect connector env-var readiness returning boolean presence per env var NAME ONLY.
 * NEVER echoes, logs, or retains any env var values.
 */
function checkConnectorEnvReadiness(env = process.env, options = {}) {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const templates = listConnectorTemplates(options);
  const enclaveInfo = resolveConnectorEnclave({ ...options, env: safeEnv });

  let readyCount = 0;
  const connectors = templates.map((tpl) => {
    const requiredPresence = {};
    const missingRequired = [];
    for (const varName of tpl.requiredEnvVars || []) {
      const present = Boolean(hasEnvVarPresent(safeEnv, varName));
      requiredPresence[varName] = present;
      if (!present) missingRequired.push(varName);
    }

    const authOneOfPresence = {};
    const authOneOfList = tpl.authEnvVarOneOf || [];
    let authOneOfSatisfied = authOneOfList.length === 0;
    for (const varName of authOneOfList) {
      const present = Boolean(hasEnvVarPresent(safeEnv, varName));
      authOneOfPresence[varName] = present;
      if (present) authOneOfSatisfied = true;
    }

    const optionalPresence = {};
    for (const varName of tpl.optionalEnvVars || []) {
      optionalPresence[varName] = Boolean(hasEnvVarPresent(safeEnv, varName));
    }

    const envReady = missingRequired.length === 0 && authOneOfSatisfied;
    const enclaveBlocked = Boolean(enclaveInfo.active && tpl.enclaveAllowed !== true);
    const ready = envReady && !enclaveBlocked;
    if (ready) readyCount += 1;

    return {
      id: tpl.id,
      owningPersonas: tpl.owningPersonas,
      authMode: tpl.authMode,
      enclaveAllowed: tpl.enclaveAllowed,
      enclaveBlocked,
      ready,
      envReady,
      requiredEnvVars: requiredPresence,
      authEnvVarOneOf: authOneOfPresence,
      optionalEnvVars: optionalPresence,
      missingRequired,
      missingAuthOneOf: authOneOfSatisfied ? [] : [...authOneOfList],
    };
  });

  return {
    ok: true,
    secretValuesExposed: false,
    enclave: {
      active: Boolean(enclaveInfo.active),
      id: enclaveInfo.id,
    },
    summary: {
      total: connectors.length,
      ready: readyCount,
      notReady: connectors.length - readyCount,
    },
    connectors,
  };
}

/**
 * Build a validated, SSRF-safe read-only Wayback Machine CDX API request descriptor.
 * Fails closed when enclave mode is active or when `targetUrl` is not a clean public http/https URL.
 */
function buildWaybackCdxRequest(targetUrl, options = {}) {
  const enclaveInfo = resolveConnectorEnclave(options);
  if (enclaveInfo.error) {
    throw createConnectorError(scrubConnectorSecrets(enclaveInfo.error).text, {
      code: 'ENCLAVE_BLOCKED',
      exitCode: 2,
    });
  }
  if (enclaveInfo.active) {
    throw createConnectorError(
      `Enclave mode (${enclaveInfo.id}) blocks wayback-cdx external requests (enclaveAllowed: false)`,
      { code: 'ENCLAVE_BLOCKED', exitCode: 2 }
    );
  }

  const safeTargetUrl = validatePublicHttpUrl(targetUrl, 'targetUrl');

  const limitRaw = options.limit !== undefined ? Number(options.limit) : 10;
  if (!Number.isInteger(limitRaw) || limitRaw < 1 || limitRaw > 50) {
    throw createConnectorError('Invalid Wayback CDX limit: expected integer between 1 and 50', {
      code: 'INVALID_ARG',
      exitCode: 2,
    });
  }

  const safeArg = (val) => scrubConnectorSecrets(String(val || '')).text.slice(0, 80);

  const matchType = options.matchType !== undefined ? String(options.matchType).trim() : 'exact';
  if (!WAYBACK_MATCH_TYPES.has(matchType)) {
    throw createConnectorError(
      `Invalid Wayback CDX matchType "${safeArg(matchType)}": expected one of ${[...WAYBACK_MATCH_TYPES].join(', ')}`,
      { code: 'INVALID_ARG', exitCode: 2 }
    );
  }

  const collapse = options.collapse !== undefined ? String(options.collapse).trim() : 'timestamp:6';
  if (collapse && !WAYBACK_COLLAPSE_RE.test(collapse)) {
    throw createConnectorError(`Invalid Wayback CDX collapse parameter "${safeArg(collapse)}"`, {
      code: 'INVALID_ARG',
      exitCode: 2,
    });
  }

  const params = new URLSearchParams();
  params.set('url', safeTargetUrl);
  params.set('output', 'json');
  params.set('fl', 'timestamp,original,statuscode,mimetype,digest');
  params.set('matchType', matchType);
  params.set('limit', String(limitRaw));
  if (collapse) {
    params.set('collapse', collapse);
  }

  if (options.from !== undefined && options.from !== null && String(options.from).trim() !== '') {
    const fromVal = String(options.from).trim();
    if (!WAYBACK_TIMESTAMP_RE.test(fromVal)) {
      throw createConnectorError('Invalid Wayback CDX "from" timestamp: expected 4-14 digits (YYYY[MM[DD...]])', {
        code: 'INVALID_ARG',
        exitCode: 2,
      });
    }
    params.set('from', fromVal);
  }

  if (options.to !== undefined && options.to !== null && String(options.to).trim() !== '') {
    const toVal = String(options.to).trim();
    if (!WAYBACK_TIMESTAMP_RE.test(toVal)) {
      throw createConnectorError('Invalid Wayback CDX "to" timestamp: expected 4-14 digits (YYYY[MM[DD...]])', {
        code: 'INVALID_ARG',
        exitCode: 2,
      });
    }
    params.set('to', toVal);
  }

  const filters =
    options.filters !== undefined
      ? Array.isArray(options.filters)
        ? options.filters
        : [options.filters]
      : ['statuscode:200', 'mimetype:text/html'];
  for (const f of filters) {
    const cleanFilter = String(f || '').trim();
    if (!WAYBACK_FILTER_RE.test(cleanFilter)) {
      throw createConnectorError(`Invalid Wayback CDX filter "${safeArg(cleanFilter)}"`, {
        code: 'INVALID_ARG',
        exitCode: 2,
      });
    }
    params.append('filter', cleanFilter);
  }

  const rawUa =
    typeof options.userAgent === 'string' && options.userAgent.trim()
      ? options.userAgent.trim()
      : 'StoryTeller-ReadOnly-CDX/1.0';
  if (CONTROL_CHAR_RE.test(rawUa) || detectConnectorSecret(rawUa)) {
    throw createConnectorError('Invalid Wayback CDX userAgent: control characters or secrets rejected', {
      code: 'INVALID_ARG',
      exitCode: 2,
    });
  }

  return {
    connectorId: 'wayback-cdx',
    tool: 'cdx.snapshots',
    method: 'GET',
    readOnly: true,
    enclaveAllowed: false,
    maxResponseBytes: DEFAULT_MAX_RESPONSE_BYTES,
    targetUrl: safeTargetUrl,
    url: `https://web.archive.org/cdx/search/cdx?${params.toString()}`,
    headers: {
      Accept: 'application/json',
      'User-Agent': rawUa.slice(0, 128),
    },
  };
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#x([0-9a-fA-F]{1,6});/g, (_, hex) => {
      const cp = parseInt(hex, 16);
      return cp >= 0x20 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    })
    .replace(/&#(\d{1,7});/g, (_, dec) => {
      const cp = parseInt(dec, 10);
      return cp >= 0x20 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ' ';
    });
}

function cleanTextFragment(raw, maxLen = 240) {
  const withoutTags = String(raw || '').replace(/<[^<>]+>/g, ' ');
  const decoded = decodeHtmlEntities(withoutTags);
  return decoded.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function pushUnique(arr, item, maxItems = 30) {
  if (!item || arr.length >= maxItems) return;
  if (!arr.includes(item)) arr.push(item);
}

function extractMetaContent(html, attrName, attrValue) {
  const metaRe = /<meta\b([^<>]*)>/gi;
  const keyRe = new RegExp(`\\b${attrName}[ \\t]*=[ \\t]*(?:"([^"]*)"|'([^']*)')`, 'i');
  let m;
  while ((m = metaRe.exec(html)) !== null) {
    const attrs = m[1];
    const keyMatch = keyRe.exec(attrs);
    const matchedVal = keyMatch ? (keyMatch[1] ?? keyMatch[2] ?? '').trim().toLowerCase() : '';
    if (matchedVal !== attrValue.toLowerCase()) continue;
    const contentMatch = /\bcontent[ \t]*=[ \t]*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    if (contentMatch) {
      const val = cleanTextFragment(contentMatch[1] ?? contentMatch[2] ?? '', 300);
      if (val) return val;
    }
  }
  return '';
}

function stripHtmlCommentsLinear(html) {
  const src = String(html || '');
  let pos = 0;
  let idx = src.indexOf('<!--', pos);
  if (idx === -1) return src;
  const out = [];
  while (idx !== -1) {
    out.push(src.slice(pos, idx));
    const endIdx = src.indexOf('-->', idx + 4);
    if (endIdx === -1) {
      out.push(src.slice(idx));
      return out.join('');
    }
    out.push(' ');
    pos = endIdx + 3;
    idx = src.indexOf('<!--', pos);
  }
  out.push(src.slice(pos));
  return out.join('');
}

function stripHtmlBlockTagsLinear(html, tagNames) {
  let current = String(html || '');
  for (const tag of tagNames) {
    const lower = current.toLowerCase();
    const openNeedle = `<${tag}`;
    const closeNeedle = `</${tag}`;
    let pos = 0;
    let openIdx = lower.indexOf(openNeedle, pos);
    if (openIdx === -1) continue;
    const out = [];
    while (openIdx !== -1) {
      const afterNameIdx = openIdx + openNeedle.length;
      const boundaryCh = afterNameIdx < current.length ? lower[afterNameIdx] : '';
      const validBoundary =
        boundaryCh === '>' ||
        boundaryCh === '/' ||
        boundaryCh === ' ' ||
        boundaryCh === '\t' ||
        boundaryCh === '\n' ||
        boundaryCh === '\r';
      if (!validBoundary) {
        out.push(current.slice(pos, afterNameIdx));
        pos = afterNameIdx;
        openIdx = lower.indexOf(openNeedle, pos);
        continue;
      }
      const gtIdx = current.indexOf('>', afterNameIdx);
      if (gtIdx === -1) {
        out.push(current.slice(pos));
        pos = current.length;
        break;
      }
      const closeIdx = lower.indexOf(closeNeedle, gtIdx + 1);
      if (closeIdx === -1) {
        out.push(current.slice(pos));
        pos = current.length;
        break;
      }
      const closeGt = current.indexOf('>', closeIdx + closeNeedle.length);
      if (closeGt === -1) {
        out.push(current.slice(pos));
        pos = current.length;
        break;
      }
      out.push(current.slice(pos, openIdx), ' ');
      pos = closeGt + 1;
      openIdx = lower.indexOf(openNeedle, pos);
    }
    if (pos < current.length) out.push(current.slice(pos));
    current = out.join('');
  }
  return current;
}

function extractHtmlTagBlocksLinear(html, tagName) {
  const src = String(html || '');
  const lower = src.toLowerCase();
  const openNeedle = `<${tagName}`;
  const closeNeedle = `</${tagName}`;
  const blocks = [];
  let pos = 0;
  let openIdx = lower.indexOf(openNeedle, pos);
  while (openIdx !== -1) {
    const afterNameIdx = openIdx + openNeedle.length;
    const boundaryCh = afterNameIdx < src.length ? lower[afterNameIdx] : '';
    const validBoundary =
      boundaryCh === '>' ||
      boundaryCh === '/' ||
      boundaryCh === ' ' ||
      boundaryCh === '\t' ||
      boundaryCh === '\n' ||
      boundaryCh === '\r';
    if (!validBoundary) {
      pos = afterNameIdx;
      openIdx = lower.indexOf(openNeedle, pos);
      continue;
    }
    const gtIdx = src.indexOf('>', afterNameIdx);
    if (gtIdx === -1) break;
    // Skip unclosed/malformed opening tag containing another `<` before `>`
    const nestedLt = src.indexOf('<', afterNameIdx);
    if (nestedLt !== -1 && nestedLt < gtIdx) {
      pos = nestedLt;
      openIdx = lower.indexOf(openNeedle, pos);
      continue;
    }
    const closeIdx = lower.indexOf(closeNeedle, gtIdx + 1);
    if (closeIdx === -1) break;
    const closeGt = src.indexOf('>', closeIdx + closeNeedle.length);
    if (closeGt === -1) break;
    blocks.push({
      attrs: src.slice(afterNameIdx, gtIdx),
      inner: src.slice(gtIdx + 1, closeIdx),
    });
    pos = closeGt + 1;
    openIdx = lower.indexOf(openNeedle, pos);
  }
  return blocks;
}

function extractFrontmatterField(raw, fieldName) {
  const src = String(raw || '');
  const nl = src.indexOf('\n');
  if (nl === -1) return '';
  if (!/^---[ \t]*\r?$/.test(src.slice(0, nl))) return '';
  const windowText = src.slice(nl + 1, Math.min(src.length, 16384));
  const lines = windowText.split(/\r?\n/);
  const prefixRe = new RegExp(`^${fieldName}[ \\t]*:[ \\t]*["']?([^\\n"']+)["']?`, 'i');
  for (const line of lines) {
    if (/^---[ \t]*$/.test(line)) break;
    const fm = prefixRe.exec(line);
    if (fm) return fm[1];
  }
  return '';
}

function stripTrailingAtxHashesLinear(rawTitle) {
  let end = rawTitle.length;
  while (end > 0 && (rawTitle[end - 1] === ' ' || rawTitle[end - 1] === '\t')) end -= 1;
  let hashStart = end;
  while (hashStart > 0 && rawTitle[hashStart - 1] === '#') hashStart -= 1;
  if (hashStart < end && (hashStart === 0 || rawTitle[hashStart - 1] === ' ' || rawTitle[hashStart - 1] === '\t')) {
    end = hashStart;
    while (end > 0 && (rawTitle[end - 1] === ' ' || rawTitle[end - 1] === '\t')) end -= 1;
  }
  return rawTitle.slice(0, end);
}

function stripMarkdownFencedCode(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let inFence = false;
  for (const line of lines) {
    if (/^[ \t]*(?:```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) out.push(line);
  }
  return out.join('\n');
}

/**
 * Deterministically extract title, meta description, OG title, H1/H2 headlines, and CTAs
 * from HTML or Markdown/plain text.
 */
function extractMessagingSignals(rawHtmlOrText) {
  const raw = String(rawHtmlOrText || '');
  const strippedHtml = stripHtmlBlockTagsLinear(
    stripHtmlCommentsLinear(raw),
    ['script', 'style', 'noscript', 'svg']
  );

  let title = '';
  const titleBlocks = extractHtmlTagBlocksLinear(strippedHtml, 'title');
  if (titleBlocks.length > 0) {
    title = cleanTextFragment(titleBlocks[0].inner, 240);
  } else {
    const fmTitle = extractFrontmatterField(raw, 'title');
    if (fmTitle) title = cleanTextFragment(fmTitle, 240);
  }

  let metaDescription = extractMetaContent(strippedHtml, 'name', 'description');
  if (!metaDescription) {
    metaDescription = extractMetaContent(strippedHtml, 'property', 'og:description');
  }
  if (!metaDescription) {
    const fmDesc = extractFrontmatterField(raw, 'description');
    if (fmDesc) metaDescription = cleanTextFragment(fmDesc, 300);
  }

  const ogTitle = extractMetaContent(strippedHtml, 'property', 'og:title');

  const h1 = [];
  const h2 = [];
  const ctas = [];

  // HTML H1 & H2
  for (const blk of extractHtmlTagBlocksLinear(strippedHtml, 'h1')) {
    pushUnique(h1, cleanTextFragment(blk.inner, 240));
  }
  for (const blk of extractHtmlTagBlocksLinear(strippedHtml, 'h2')) {
    pushUnique(h2, cleanTextFragment(blk.inner, 240));
  }

  // HTML CTAs: buttons, submit inputs, and CTA-like links
  for (const blk of extractHtmlTagBlocksLinear(strippedHtml, 'button')) {
    pushUnique(ctas, cleanTextFragment(blk.inner, 140));
  }
  const inputRe = /<input\b([^<>]*)>/gi;
  let m;
  while ((m = inputRe.exec(strippedHtml)) !== null) {
    const attrs = m[1];
    if (!/\btype[ \t]*=[ \t]*(?:"submit"|'submit'|submit\b)/i.test(attrs)) continue;
    const valMatch = /\bvalue[ \t]*=[ \t]*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    if (valMatch) pushUnique(ctas, cleanTextFragment(valMatch[1] ?? valMatch[2] ?? '', 140));
  }
  for (const blk of extractHtmlTagBlocksLinear(strippedHtml, 'a')) {
    const label = cleanTextFragment(blk.inner, 140);
    if (!label) continue;
    if (hasCtaAttribute(blk.attrs) || CTA_PHRASE_RE.test(label)) {
      pushUnique(ctas, label);
    }
  }

  // Markdown H1, H2, and CTA links (outside fenced code blocks)
  const mdBody = stripMarkdownFencedCode(raw);
  for (const line of mdBody.split('\n')) {
    const mdH1 = /^[ \t]*#[ \t]+(.+)$/.exec(line);
    if (mdH1) {
      pushUnique(h1, cleanTextFragment(stripTrailingAtxHashesLinear(mdH1[1]), 240));
      continue;
    }
    const mdH2 = /^[ \t]*##[ \t]+(.+)$/.exec(line);
    if (mdH2) {
      pushUnique(h2, cleanTextFragment(stripTrailingAtxHashesLinear(mdH2[1]), 240));
      continue;
    }
  }

  const mdLinkRe = /\[([^\[\]\n]{1,140})\]\(([^()\s]+)\)/g;
  while ((m = mdLinkRe.exec(mdBody)) !== null) {
    const label = cleanTextFragment(m[1].replace(/[*_`]/g, ''), 140);
    if (label && CTA_PHRASE_RE.test(label)) {
      pushUnique(ctas, label);
    }
  }

  return {
    title,
    metaDescription,
    ogTitle,
    h1,
    h2,
    ctas,
  };
}

function diffStringList(beforeList, afterList) {
  const beforeSet = new Set(beforeList);
  const afterSet = new Set(afterList);
  const added = afterList.filter((item) => !beforeSet.has(item));
  const removed = beforeList.filter((item) => !afterSet.has(item));
  const unchangedCount = afterList.length - added.length;
  return { added, removed, unchangedCount };
}

function diffScalar(beforeVal, afterVal) {
  return {
    before: beforeVal || '',
    after: afterVal || '',
    changed: (beforeVal || '') !== (afterVal || ''),
  };
}

/**
 * Deterministic headline/H1-H2/meta/CTA messaging diff between two HTML/Markdown snapshots.
 * All untrusted content is serialized and wrapped exclusively inside `fenceExternalPayload(..., { maxBytes })`.
 */
function diffCompetitorMessaging(olderHtmlOrText, newerHtmlOrText, options = {}) {
  const sourceId = options.source || 'wayback-cdx:messaging-diff';
  const maxBytes =
    options && options.maxBytes !== undefined ? options.maxBytes : DEFAULT_MAX_RESPONSE_BYTES;

  const before = extractMessagingSignals(olderHtmlOrText);
  const after = extractMessagingSignals(newerHtmlOrText);

  const titleDiff = diffScalar(before.title, after.title);
  const metaDescDiff = diffScalar(before.metaDescription, after.metaDescription);
  const ogTitleDiff = diffScalar(before.ogTitle, after.ogTitle);
  const h1Diff = diffStringList(before.h1, after.h1);
  const h2Diff = diffStringList(before.h2, after.h2);
  const ctaDiff = diffStringList(before.ctas, after.ctas);

  const metaChanged = Number(titleDiff.changed) + Number(metaDescDiff.changed) + Number(ogTitleDiff.changed);
  const hasChanges =
    metaChanged > 0 ||
    h1Diff.added.length > 0 ||
    h1Diff.removed.length > 0 ||
    h2Diff.added.length > 0 ||
    h2Diff.removed.length > 0 ||
    ctaDiff.added.length > 0 ||
    ctaDiff.removed.length > 0;

  const diffPayload = {
    meta: {
      title: titleDiff,
      description: metaDescDiff,
      ogTitle: ogTitleDiff,
    },
    h1: h1Diff,
    h2: h2Diff,
    ctas: ctaDiff,
  };

  const fencedMeta = fenceExternalPayloadWithMeta(sourceId, JSON.stringify(diffPayload), {
    maxBytes,
  });

  return {
    ok: true,
    source: fencedMeta.source,
    hasChanges,
    counts: {
      metaChanged,
      h1Added: h1Diff.added.length,
      h1Removed: h1Diff.removed.length,
      h2Added: h2Diff.added.length,
      h2Removed: h2Diff.removed.length,
      ctaAdded: ctaDiff.added.length,
      ctaRemoved: ctaDiff.removed.length,
    },
    bytes: fencedMeta.bytes,
    truncated: fencedMeta.truncated,
    redactedSecrets: fencedMeta.redactedSecrets,
    fenced: fencedMeta.fenced,
  };
}

module.exports = {
  TEMPLATES_PATH,
  DEFAULT_MAX_RESPONSE_BYTES,
  HARD_MAX_RESPONSE_BYTES,
  MIN_FENCE_BYTES,
  UNTRUSTED_TAG_NAME,
  FORBIDDEN_CREDENTIAL_KEYS,
  listConnectorTemplates,
  getConnectorTemplate,
  validateConnectorConfig,
  checkConnectorEnvReadiness,
  fenceExternalPayload,
  fenceExternalPayloadWithMeta,
  validatePublicHttpUrl,
  buildWaybackCdxRequest,
  extractMessagingSignals,
  diffCompetitorMessaging,
};
