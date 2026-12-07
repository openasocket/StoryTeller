'use strict';
// Crew Universe Singleton vs. Dynamic N-Persona Ensemble Coexistence Helper (`hooks/ensemble.js`)
//
// Implements §4.5 Dynamic Self-Describing Persona Manifest (`crew-persona.json`) & Drop-In Presence Registry:
// 1. Dynamically loads `$CREW_CONFIG_DIR/registry/personas/*.json` merged with the 13-persona built-in fallback.
// 2. Enforces all mandatory anti-hijack invariants on load:
//    - Rejects symlinks (`lstatSync().isSymbolicLink()` + `O_NOFOLLOW`), non-regular files, and files > 32768 bytes.
//    - Rejects secrets, URLs, internal hostnames, IPs, emails, and absolute local paths inside descriptors.
//    - Rejects invalid `id` (`!/^[a-z][a-z0-9-]{1,47}$/`), `RESERVED_PERSONA_IDS`, and `storeFile !== '.' + id + '.json'`.
//    - Clamps any non-core/unsigned `pipelinePriority < 200` to `200`.
//    - Sorts deterministically by `(pipelinePriority ASC, id ASC)`.
// 3. Singleton / Solo Persona (1 persona detected, or CREW_SOLO_PERSONA=storyteller):
//    - Emits the full solo StoryTeller ruleset and mandatory 3-line footer unchanged.
// 4. Multi-Peer Ensemble (2+ Crew personas installed or active in workspace):
//    - Elects a single deterministic Ensemble Leader in `(pipelinePriority ASC, id ASC)` order.
//    - Adapts "End every reply with ..." into domain-routed Ensemble mode so N installed plugins
//      never demand competing reply footers at once.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { DEFAULT_MAX_CONFIG_BYTES, readRegularFileBounded } = require('../lib/fs-safe');

const SUPPORTED_ENSEMBLE_HARNESSES = [
  'claude',
  'codex',
  'copilot',
  'grok',
  'antigravity',
  'gemini',
  'pi',
  'opencode',
  'cursor',
];

const HARNESS_ALIASES = Object.freeze({
  claude: 'claude',
  'claude-code': 'claude',
  claudecode: 'claude',
  codex: 'codex',
  'openai-codex': 'codex',
  grok: 'grok',
  'grok-cli': 'grok',
  antigravity: 'antigravity',
  agy: 'antigravity',
  'antigravity-cli': 'antigravity',
  cursor: 'cursor',
  'cursor-agent': 'cursor',
  copilot: 'copilot',
  'github-copilot': 'copilot',
  gemini: 'gemini',
  'gemini-cli': 'gemini',
  pi: 'pi',
  omp: 'pi',
  'oh-my-pi': 'pi',
  opencode: 'opencode',
  kilo: 'opencode',
  kilocode: 'opencode',
  crew: 'crew',
  'crew-app': 'crew',
});

/**
 * Layer 2 (<1 ms) runtime harness detection matching Crew/scripts/crew-ensemble.js.
 * Zero filesystem reads, zero child processes.
 */
function detectHarness(env = process.env) {
  const safe = env || {};
  if (safe.CREW_HARNESS) {
    const key = String(safe.CREW_HARNESS).trim().toLowerCase().replace(/[_\s]+/g, '-');
    if (Object.prototype.hasOwnProperty.call(HARNESS_ALIASES, key)) return HARNESS_ALIASES[key];
    return key || null;
  }
  if (safe.CLAUDE_PLUGIN_ROOT || safe.CLAUDECODE || safe.CLAUDE_CODE_ENTRYPOINT) return 'claude';
  if (safe.CODEX_THREAD_ID || safe.CODEX_SANDBOX || safe.CODEX_CI) return 'codex';
  if (safe.GROK_SESSION_ID || safe.GROK_WORKSPACE_ROOT || safe.GROK_HOOK_EVENT) return 'grok';
  if (safe.ANTIGRAVITY_CLI || safe.ANTIGRAVITY_AGENT || safe.AGY_SESSION_ID) return 'antigravity';
  if (safe.CURSOR_PLUGIN_ROOT || safe.CURSOR_TRACE_ID) return 'cursor';
  if (safe.COPILOT_CLI || safe.GITHUB_COPILOT_CLI) return 'copilot';
  if (safe.GEMINI_CLI || safe.GEMINI_EXTENSION_ROOT) return 'gemini';
  if (safe.PI_CODING_AGENT_DIR || safe.OMP_SESSION_ID) return 'pi';
  if (safe.OPENCODE_SESSION_ID || safe.KILO_SESSION_ID) return 'opencode';
  if (safe.CREW_APP || safe.CREW_RUN_ID) return 'crew';
  return null;
}

const CREW_PIPELINE_ORDER = [
  'headhoncho',
  'rainmaker',
  'propellerhead',
  'neckbeard',
  'hipster',
  'edgelord',
  'infrasmith',
  'storyteller',
  'cloutchaser',
  'userchamp',
  'redline',
  'measureup',
  'dealmaker',
];

const OFFICIAL_CORE_PRIORITIES = {
  headhoncho: 10,
  rainmaker: 20,
  propellerhead: 30,
  neckbeard: 40,
  hipster: 50,
  edgelord: 60,
  infrasmith: 70,
  storyteller: 80,
  cloutchaser: 90,
  userchamp: 100,
  redline: 110,
  measureup: 120,
  dealmaker: 130,
};

const OFFICIAL_CORE_IDS = new Set(Object.keys(OFFICIAL_CORE_PRIORITIES));

const CREW_STORE_FILES = {
  headhoncho: '.headhoncho.json',
  rainmaker: '.rainmaker.json',
  propellerhead: '.propellerhead.json',
  neckbeard: '.neckbeard.json',
  hipster: '.hipster.json',
  edgelord: '.edgelord.json',
  infrasmith: '.infrasmith.json',
  storyteller: '.storyteller.json',
  cloutchaser: '.cloutchaser.json',
  userchamp: '.userchamp.json',
  redline: '.redline.json',
  measureup: '.measureup.json',
  dealmaker: '.dealmaker.json',
};

const PERSONA_ID_RE = /^[a-z][a-z0-9-]{1,47}$/;
const SAFE_VERSION_RE = /^[0-9A-Za-z][0-9A-Za-z._-]{0,63}$/;
const RESERVED_PERSONA_IDS = new Set(['crew', 'ai-audit', 'maestro', 'all', 'coordinator']);
const MAX_DESCRIPTOR_BYTES = 32768;
const NON_CORE_MIN_PRIORITY = 200;

const INVISIBLE_CHAR_RE =
  /[\u0000\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF\uFFA0]|[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]/gu;

const DESCRIPTOR_SENSITIVE_RE =
  /(?:https?:\/\/\S+|-----BEGIN [A-Z0-9 ]{0,32}PRIVATE KEY-----|\b(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\b|(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}\b|(?<![A-Za-z0-9._-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:internal|corp|local|lan|amazonaws\.com|rds\.amazonaws\.com|svc\.cluster\.local)\b|(?:\/Users\/|\/home\/|\/private\/(?:var|tmp|etc)\/|\/var\/folders\/|\/etc\/|\/tmp\/|\/root\/|\/Volumes\/)\S+|~[A-Za-z0-9._-]*\/\S+|[A-Za-z]:\\(?:Users|Windows|Program Files|Temp|Documents|[^\s"'<>]+)|\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-ant-[A-Za-z0-9_-]{16,}|sk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{20,}|(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}|xox[baprs]-[A-Za-z0-9-]{10,}|npm_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35})\b)/i;

function getHomeDir(env = process.env) {
  const safeEnv = env || process.env;
  return safeEnv.HOME || safeEnv.USERPROFILE || os.homedir();
}

function getCrewConfigDir(env = process.env) {
  const safeEnv = env || process.env;
  if (safeEnv.CREW_CONFIG_DIR) return safeEnv.CREW_CONFIG_DIR;
  const xdg = safeEnv.XDG_CONFIG_HOME || path.join(getHomeDir(safeEnv), '.config');
  return path.join(xdg, 'crew');
}

function getRegistryPersonasDir(env = process.env) {
  return path.join(getCrewConfigDir(env), 'registry', 'personas');
}

function hasSensitiveDescriptorText(text) {
  const raw = String(text || '');
  if (DESCRIPTOR_SENSITIVE_RE.test(raw)) return true;
  const normalized = raw
    .replace(INVISIBLE_CHAR_RE, '')
    .normalize('NFKC')
    .replace(/[\u2215\u2044\u29F8\uFF0F]/g, '/')
    .replace(/[\u29F5\u29F9\uFE68\uFF3C]/g, '\\')
    .replace(/[\u2024\u3002\uFF0E\uFF61]/g, '.');
  return DESCRIPTOR_SENSITIVE_RE.test(normalized);
}

function comparePersonas(a, b) {
  if (a.pipelinePriority !== b.pipelinePriority) {
    return a.pipelinePriority - b.pipelinePriority;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Validates a §4.5 persona descriptor object and enforces all anti-hijack invariants:
 * - size <= 32768 bytes
 * - zero secrets, URLs, internal hostnames, IPs, emails, or absolute local paths
 * - `id` matches /^[a-z][a-z0-9-]{1,47}$/ and is not in RESERVED_PERSONA_IDS
 * - `storeFile === '.' + id + '.json'`
 * - clamps any non-core/unsigned `pipelinePriority < 200` to `200`
 *
 * When `options.strict === true` (used for repo-root `crew-persona.json`), also validates
 * all required self-descriptor manifest fields.
 */
function validatePersonaDescriptor(parsed, rawText = '', options = {}) {
  const strict = Boolean(options && options.strict);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'descriptor must be a JSON object' };
  }

  const serialized = JSON.stringify(parsed);
  if (rawText && Buffer.byteLength(String(rawText), 'utf8') > MAX_DESCRIPTOR_BYTES) {
    return { ok: false, error: `descriptor exceeds ${MAX_DESCRIPTOR_BYTES} bytes` };
  }
  if (Buffer.byteLength(serialized, 'utf8') > MAX_DESCRIPTOR_BYTES) {
    return { ok: false, error: `descriptor exceeds ${MAX_DESCRIPTOR_BYTES} bytes` };
  }

  if ((rawText && hasSensitiveDescriptorText(rawText)) || hasSensitiveDescriptorText(serialized)) {
    return { ok: false, error: 'descriptor contains forbidden secret, URL, internal hostname, IP, email, or absolute local path' };
  }

  if (strict) {
    if (parsed.schemaVersion !== 1) {
      return { ok: false, error: 'schemaVersion must equal 1' };
    }
  } else if (parsed.schemaVersion !== undefined && parsed.schemaVersion !== 1) {
    return { ok: false, error: 'schemaVersion must equal 1' };
  }

  const id = parsed.id;
  if (typeof id !== 'string' || !PERSONA_ID_RE.test(id)) {
    return { ok: false, error: `invalid id: must match ${PERSONA_ID_RE}` };
  }
  if (RESERVED_PERSONA_IDS.has(id)) {
    return { ok: false, error: `reserved persona id rejected: ${id}` };
  }

  const expectedStoreFile = `.${id}.json`;
  if (typeof parsed.storeFile !== 'string' || parsed.storeFile !== expectedStoreFile) {
    return { ok: false, error: `storeFile must strictly equal ${expectedStoreFile}` };
  }

  if (strict) {
    if (typeof parsed.handle !== 'string' || !parsed.handle.trim()) {
      return { ok: false, error: 'handle must be a non-empty string' };
    }
    if (typeof parsed.version !== 'string' || !SAFE_VERSION_RE.test(parsed.version) || parsed.version.includes('..')) {
      return { ok: false, error: 'version must be a safe version string' };
    }
    if (typeof parsed.kind !== 'string' || !parsed.kind.trim()) {
      return { ok: false, error: 'kind must be a non-empty string' };
    }
    if (typeof parsed.squad !== 'string' || !parsed.squad.trim()) {
      return { ok: false, error: 'squad must be a non-empty string' };
    }
    if (typeof parsed.pipelinePriority !== 'number' || !Number.isInteger(parsed.pipelinePriority) || parsed.pipelinePriority < 0) {
      return { ok: false, error: 'pipelinePriority must be a non-negative integer' };
    }
    if (typeof parsed.wireEnvelope !== 'string' || !/^\[[A-Z0-9-]+\]$/.test(parsed.wireEnvelope)) {
      return { ok: false, error: 'wireEnvelope must match ^\\[[A-Z0-9-]+\\]$' };
    }
    if (
      !Array.isArray(parsed.alterEgos) ||
      parsed.alterEgos.length === 0 ||
      parsed.alterEgos.some((a) => !a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id.trim() || typeof a.name !== 'string' || !a.name.trim())
    ) {
      return { ok: false, error: 'alterEgos must be a non-empty array of { id, name } objects' };
    }
    if (typeof parsed.themePosture !== 'string' || !parsed.themePosture.trim()) {
      return { ok: false, error: 'themePosture must be a non-empty string' };
    }
    if (!Array.isArray(parsed.gates) || parsed.gates.length === 0 || parsed.gates.some((g) => typeof g !== 'string' || !g.trim())) {
      return { ok: false, error: 'gates must be a non-empty array of strings' };
    }
    if (typeof parsed.pushbackDomain !== 'string' || !parsed.pushbackDomain.trim()) {
      return { ok: false, error: 'pushbackDomain must be a non-empty string' };
    }
    if (!Array.isArray(parsed.skills) || parsed.skills.length === 0 || parsed.skills.some((s) => typeof s !== 'string' || !s.trim())) {
      return { ok: false, error: 'skills must be a non-empty array of strings' };
    }
    if (typeof parsed.memoryNamespace !== 'string' || parsed.memoryNamespace !== `memory/agents/${id}`) {
      return { ok: false, error: `memoryNamespace must equal memory/agents/${id}` };
    }
    if (typeof parsed.enclaveAware !== 'boolean') {
      return { ok: false, error: 'enclaveAware must be a boolean' };
    }
    if (
      typeof parsed.installerScript !== 'string' ||
      !parsed.installerScript.trim() ||
      parsed.installerScript.startsWith('/') ||
      parsed.installerScript.includes('..') ||
      parsed.installerScript.includes('\\')
    ) {
      return { ok: false, error: 'installerScript must be a safe relative POSIX path' };
    }
  }

  const kind = typeof parsed.kind === 'string' && parsed.kind.trim() ? parsed.kind.trim().toLowerCase() : 'domaincraft';
  const isOfficialCore =
    OFFICIAL_CORE_IDS.has(id) &&
    (kind === 'universal' || (id === 'headhoncho' && kind === 'governance'));

  const rawPriority = parsed.pipelinePriority === undefined || parsed.pipelinePriority === null
    ? NaN
    : Number(parsed.pipelinePriority);

  let effectivePriority;
  let priorityClamped = false;

  if (isOfficialCore) {
    const officialFloor = OFFICIAL_CORE_PRIORITIES[id];
    if (Number.isFinite(rawPriority) && Math.floor(rawPriority) >= officialFloor) {
      effectivePriority = Math.floor(rawPriority);
    } else {
      effectivePriority = officialFloor;
      if (Number.isFinite(rawPriority) && rawPriority < officialFloor) {
        priorityClamped = true;
      }
    }
  } else {
    const candidate = Number.isFinite(rawPriority) ? Math.floor(rawPriority) : NON_CORE_MIN_PRIORITY;
    if (candidate < NON_CORE_MIN_PRIORITY) {
      effectivePriority = NON_CORE_MIN_PRIORITY;
      priorityClamped = true;
    } else {
      effectivePriority = candidate;
    }
  }

  const normalized = {
    ...parsed,
    schemaVersion: 1,
    id,
    handle: typeof parsed.handle === 'string' && parsed.handle.trim() ? parsed.handle.trim() : id,
    kind,
    pipelinePriority: effectivePriority,
    storeFile: expectedStoreFile,
  };

  return {
    ok: true,
    descriptor: normalized,
    priorityClamped,
    rawPriority: Number.isFinite(rawPriority) ? rawPriority : null,
  };
}

/**
 * Safely reads & validates a persona descriptor file with symlink (`lstatSync` + `O_NOFOLLOW`)
 * and 32 KiB bounded-read protection.
 */
function readSafeDescriptorFile(filePath, options = {}) {
  let lst;
  try {
    lst = fs.lstatSync(filePath);
  } catch (err) {
    return { ok: false, error: `unreadable descriptor: ${err.code || err.message}` };
  }
  if (lst.isSymbolicLink()) {
    return { ok: false, error: 'symlink descriptor rejected' };
  }
  if (!lst.isFile()) {
    return { ok: false, error: 'non-file descriptor rejected' };
  }
  if (lst.size > MAX_DESCRIPTOR_BYTES) {
    return { ok: false, error: `descriptor exceeds ${MAX_DESCRIPTOR_BYTES} bytes (${lst.size} bytes)` };
  }

  let raw;
  let fd = null;
  try {
    const flags =
      fs.constants.O_RDONLY | (typeof fs.constants.O_NOFOLLOW === 'number' ? fs.constants.O_NOFOLLOW : 0);
    fd = fs.openSync(filePath, flags);
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.size > MAX_DESCRIPTOR_BYTES) {
      return { ok: false, error: `descriptor exceeds ${MAX_DESCRIPTOR_BYTES} bytes or is not a regular file` };
    }
    const buf = Buffer.allocUnsafe(MAX_DESCRIPTOR_BYTES + 1);
    let offset = 0;
    while (offset < buf.length) {
      const bytesRead = fs.readSync(fd, buf, offset, buf.length - offset, null);
      if (bytesRead <= 0) break;
      offset += bytesRead;
    }
    if (offset > MAX_DESCRIPTOR_BYTES) {
      return { ok: false, error: `descriptor exceeds ${MAX_DESCRIPTOR_BYTES} bytes` };
    }
    raw = buf.subarray(0, offset).toString('utf8');
  } catch (err) {
    return { ok: false, error: `descriptor open/read rejected: ${err.code || err.message}` };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error
      }
    }
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'malformed JSON descriptor' };
  }

  return validatePersonaDescriptor(parsed, raw, options);
}

/**
 * Dynamically loads `$CREW_CONFIG_DIR/registry/personas/*.json` merged with the built-in
 * 13-persona fallback, enforcing all §4.5 anti-hijack invariants and `(pipelinePriority ASC, id ASC)` sort order.
 */
function loadPersonaRegistry(env = process.env) {
  const safeEnv = env || process.env;
  const registryDir = getRegistryPersonasDir(safeEnv);
  const personas = new Map();

  for (const id of CREW_PIPELINE_ORDER) {
    personas.set(id, {
      schemaVersion: 1,
      id,
      handle: id,
      kind: 'universal',
      pipelinePriority: OFFICIAL_CORE_PRIORITIES[id],
      storeFile: CREW_STORE_FILES[id],
      source: 'builtin',
      registered: false,
      priorityClamped: false,
    });
  }

  const registeredIds = new Set();
  const rejected = [];

  try {
    const dirStat = fs.lstatSync(registryDir);
    if (!dirStat.isSymbolicLink() && dirStat.isDirectory()) {
      const entries = fs
        .readdirSync(registryDir)
        .filter((name) => name.endsWith('.json'))
        .sort();
      for (const entry of entries) {
        const fullPath = path.join(registryDir, entry);
        const res = readSafeDescriptorFile(fullPath, { strict: false });
        if (!res.ok) {
          rejected.push({ file: entry, reason: res.error });
          continue;
        }
        const desc = res.descriptor;
        personas.set(desc.id, {
          ...desc,
          source: 'registry',
          registered: true,
          priorityClamped: Boolean(res.priorityClamped),
        });
        registeredIds.add(desc.id);
      }
    } else if (dirStat.isSymbolicLink()) {
      rejected.push({ file: registryDir, reason: 'symlink registry directory rejected' });
    }
  } catch {
    // Registry directory absent or unreadable -> fall back cleanly to built-in 13 personas
  }

  const orderedList = [...personas.values()].sort(comparePersonas);
  const storeFiles = {};
  const priorities = {};
  for (const p of orderedList) {
    storeFiles[p.id] = p.storeFile;
    priorities[p.id] = p.pipelinePriority;
  }

  return {
    registryDir,
    personas,
    orderedList,
    registeredIds,
    rejected,
    storeFiles,
    priorities,
  };
}

/**
 * Returns a Map<lowercaseStoreFile, ownerId> of every sibling persona store file
 * (built-in 13 fallback merged with valid `$CREW_CONFIG_DIR/registry/personas/*.json`),
 * excluding `selfId`.
 */
function getDynamicSiblingStores(selfId = 'storyteller', env = process.env) {
  const normalizedSelf = String(selfId || 'storyteller').toLowerCase().trim() || 'storyteller';
  const reg = loadPersonaRegistry(env);
  const siblingStores = new Map();
  for (const persona of reg.orderedList) {
    if (persona.id === normalizedSelf) continue;
    if (persona.storeFile) {
      siblingStores.set(String(persona.storeFile).toLowerCase(), persona.id);
    }
  }
  return siblingStores;
}

function detectCrewEnsemble(selfId = 'storyteller', cwd = process.cwd(), env = process.env) {
  const normalizedSelf = String(selfId || 'storyteller').toLowerCase().trim() || 'storyteller';
  const safeEnv = env || process.env;

  if (
    safeEnv.CREW_SOLO_PERSONA &&
    String(safeEnv.CREW_SOLO_PERSONA).toLowerCase().trim() === normalizedSelf
  ) {
    const selfPrio = OFFICIAL_CORE_PRIORITIES[normalizedSelf] ?? NON_CORE_MIN_PRIORITY;
    return {
      selfId: normalizedSelf,
      installedPeers: [normalizedSelf],
      peers: [normalizedSelf],
      peerCount: 1,
      isEnsemble: false,
      isEnsembleLeader: true,
      leaderId: normalizedSelf,
      leader: normalizedSelf,
      order: [normalizedSelf],
      priorities: { [normalizedSelf]: selfPrio },
      descriptors: [
        {
          id: normalizedSelf,
          handle: normalizedSelf,
          kind: OFFICIAL_CORE_IDS.has(normalizedSelf) ? 'universal' : 'custom',
          pipelinePriority: selfPrio,
          storeFile: `.${normalizedSelf}.json`,
          source: 'solo',
          priorityClamped: false,
        },
      ],
      rejected: [],
    };
  }

  const reg = loadPersonaRegistry(safeEnv);
  const home = getHomeDir(safeEnv);
  const claudeRoot = safeEnv.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const codexRoot = safeEnv.CODEX_HOME || path.join(home, '.codex');
  const opencodePluginsDirs = [path.join(home, '.config', 'opencode', 'plugins')];
  if (safeEnv.XDG_CONFIG_HOME) {
    const xdgDir = path.join(safeEnv.XDG_CONFIG_HOME, 'opencode', 'plugins');
    if (!opencodePluginsDirs.includes(xdgDir)) opencodePluginsDirs.push(xdgDir);
  }

  const detected = new Set();
  if (reg.personas.has(normalizedSelf) || PERSONA_ID_RE.test(normalizedSelf)) {
    detected.add(normalizedSelf);
  }
  for (const regId of reg.registeredIds) {
    detected.add(regId);
  }

  const cursorBase = (safeEnv && safeEnv.CURSOR_CONFIG_DIR)
    ? path.resolve(String(safeEnv.CURSOR_CONFIG_DIR))
    : path.join(home, '.cursor');

  // Layer 2 (<1 ms) harness scoping: when running inside a known harness, scan ONLY that
  // harness's config/plugin dir (+ current workspace stores) instead of stat'ing all 8 harnesses.
  // If CREW_HARNESS is not explicitly forced and the ambient harness root doesn't exist in this
  // HOME (e.g., running cross-harness tests from inside an Antigravity/Claude shell), fall back.
  const activeHarness = detectHarness(safeEnv);
  const explicitOverride = Boolean(safeEnv && safeEnv.CREW_HARNESS && String(safeEnv.CREW_HARNESS).trim());
  const harnessRootExists = (h) => {
    switch (h) {
      case 'claude': return fs.existsSync(claudeRoot);
      case 'codex': return fs.existsSync(codexRoot);
      case 'copilot': return fs.existsSync(path.join(home, '.copilot'));
      case 'grok': return fs.existsSync(path.join(home, '.grok'));
      case 'antigravity': return fs.existsSync(path.join(home, '.gemini', 'config', 'plugins'));
      case 'gemini': return fs.existsSync(path.join(home, '.gemini', 'extensions'));
      case 'pi': return fs.existsSync(path.join(home, '.pi'));
      case 'opencode': return opencodePluginsDirs.some((d) => fs.existsSync(d));
      case 'cursor': return fs.existsSync(cursorBase);
      default: return false;
    }
  };
  const scopedHarness =
    activeHarness &&
    SUPPORTED_ENSEMBLE_HARNESSES.includes(activeHarness) &&
    (explicitOverride || harnessRootExists(activeHarness))
      ? activeHarness
      : null;
  const shouldScan = (h) => !scopedHarness || scopedHarness === h;

  let claudeEnabled = null;
  if (shouldScan('claude')) {
    const claudeSettingsPath = path.join(claudeRoot, 'settings.json');
    if (fs.existsSync(claudeSettingsPath)) {
      try {
        const parsed = JSON.parse(readRegularFileBounded(claudeSettingsPath, DEFAULT_MAX_CONFIG_BYTES, 'Claude settings.json'));
        if (parsed && parsed.enabledPlugins && typeof parsed.enabledPlugins === 'object') {
          claudeEnabled = parsed.enabledPlugins;
        }
      } catch {
        // Ignore malformed settings.json
      }
    }
  }

  let grokEntries = null;
  if (shouldScan('grok')) {
    const grokInstalledDir = path.join(home, '.grok', 'installed-plugins');
    if (fs.existsSync(grokInstalledDir)) {
      try {
        grokEntries = fs.readdirSync(grokInstalledDir).map((e) => e.toLowerCase());
      } catch {
        // Ignore unreadable directory
      }
    }
  }

  for (const persona of reg.orderedList) {
    const id = persona.id;
    if (detected.has(id)) continue;

    // 1. Claude Code settings.json enabledPlugins
    if (shouldScan('claude') && claudeEnabled && claudeEnabled[`${id}@${id}`] === true) {
      detected.add(id);
      continue;
    }
    // 2. Claude Code marketplaces
    if (shouldScan('claude') && fs.existsSync(path.join(claudeRoot, 'plugins', 'marketplaces', id))) {
      if (!claudeEnabled || claudeEnabled[`${id}@${id}`] !== false) {
        detected.add(id);
        continue;
      }
    }
    // 3. OpenAI Codex cache
    if (shouldScan('codex') && fs.existsSync(path.join(codexRoot, 'plugins', 'cache', id))) {
      detected.add(id);
      continue;
    }
    // 4. GitHub Copilot CLI plugins
    if (shouldScan('copilot') && fs.existsSync(path.join(home, '.copilot', 'plugins', id))) {
      detected.add(id);
      continue;
    }
    // 5. Antigravity CLI plugins
    if (shouldScan('antigravity') && fs.existsSync(path.join(home, '.gemini', 'config', 'plugins', id))) {
      detected.add(id);
      continue;
    }
    // 6. Gemini CLI extensions
    if (shouldScan('gemini') && fs.existsSync(path.join(home, '.gemini', 'extensions', id))) {
      detected.add(id);
      continue;
    }
    // 7. Pi / Oh My Pi extensions
    if (
      shouldScan('pi') &&
      (fs.existsSync(path.join(home, '.pi', 'agent', 'extensions', id)) ||
        fs.existsSync(path.join(home, '.pi', 'agent', 'extensions', `${id}.js`)) ||
        fs.existsSync(path.join(home, '.pi', 'agent', 'extensions', `${id}.mjs`)))
    ) {
      detected.add(id);
      continue;
    }
    // 8. OpenCode / Kilo Code plugins
    if (shouldScan('opencode') && opencodePluginsDirs.some((dir) => fs.existsSync(path.join(dir, `${id}.mjs`)))) {
      detected.add(id);
      continue;
    }
    // 9. Grok CLI installed-plugins
    if (shouldScan('grok') && grokEntries && grokEntries.some((entry) => entry === id || entry.startsWith(`${id}-`))) {
      detected.add(id);
      continue;
    }
    // Cursor IDE / CLI (.cursor/plugins/<id> & .cursor/skills/<id>)
    if (
      shouldScan('cursor') &&
      (fs.existsSync(path.join(cursorBase, 'plugins', id)) || fs.existsSync(path.join(cursorBase, 'skills', id)))
    ) {
      detected.add(id);
      continue;
    }

    // 10. Repo-local single-owner .<id>.json stores
    if (cwd && persona.storeFile && fs.existsSync(path.join(cwd, persona.storeFile))) {
      detected.add(id);
    }
  }

  const detectedPersonas = [...detected].map((id) => {
    const entry = reg.personas.get(id);
    if (entry) return entry;
    return {
      schemaVersion: 1,
      id,
      handle: id,
      kind: 'custom',
      pipelinePriority: OFFICIAL_CORE_PRIORITIES[id] ?? NON_CORE_MIN_PRIORITY,
      storeFile: `.${id}.json`,
      source: 'fallback',
      registered: false,
      priorityClamped: false,
    };
  });

  detectedPersonas.sort(comparePersonas);
  const installedPeers = detectedPersonas.map((p) => p.id);
  if (installedPeers.length === 0) installedPeers.push(normalizedSelf);

  const leaderId = installedPeers[0] || normalizedSelf;
  const isEnsemble = installedPeers.length >= 2;
  const isEnsembleLeader = leaderId === normalizedSelf;

  const priorities = {};
  const descriptors = detectedPersonas.map((p) => {
    priorities[p.id] = p.pipelinePriority;
    return {
      id: p.id,
      handle: p.handle,
      kind: p.kind,
      pipelinePriority: p.pipelinePriority,
      storeFile: p.storeFile,
      source: p.source,
      priorityClamped: Boolean(p.priorityClamped),
    };
  });

  return {
    selfId: normalizedSelf,
    installedPeers,
    peers: installedPeers,
    peerCount: installedPeers.length,
    isEnsemble,
    isEnsembleLeader,
    leaderId,
    leader: leaderId,
    order: installedPeers,
    priorities,
    descriptors,
    rejected: reg.rejected,
  };
}

function formatEnsembleRules(rawRulesText, ensembleInfo) {
  const text = String(rawRulesText || '');
  if (!ensembleInfo || !ensembleInfo.isEnsemble) {
    return text;
  }

  const adapted = text.replace(
    /End every reply with ([^.\n]+)\./i,
    'When acting as the lead specialist for this domain (or when invoked directly via its slash command / subagent), end your reply with $1.'
  );

  if (ensembleInfo.isEnsembleLeader) {
    const peers = Array.isArray(ensembleInfo.installedPeers)
      ? ensembleInfo.installedPeers
      : Array.isArray(ensembleInfo.peers)
        ? ensembleInfo.peers
        : [];
    const hasDynamicPeers = peers.some((id) => !OFFICIAL_CORE_IDS.has(id));
    const bannerLabel = hasDynamicPeers
      ? `[Crew Ensemble Active (${peers.length} peers): ${peers.join(' -> ')}]`
      : `[13-Persona Crew Ensemble Active: ${peers.join(' -> ')}]`;
    const header =
      `${bannerLabel}\n` +
      'Multiple Crew Universe personas are installed in unison on this harness. Apply every active persona\'s 3 Gates to its domain ' +
      '(HeadHoncho for governance/charter, RainMaker for scope/cutline/ROI, PropellerHead for DAG decomposition & root-cause invariants, ' +
      'NeckBeard for Safe/Fast@Load/Done engineering, Hipster for <5s UX/DX & live-glass verification, EdgeLord for red-team & chaos QA, ' +
      'InfraSmith for IaC/SRE/FinOps, StoryTeller for ICP positioning/proof-backed copy/attribution, CloutChaser for social voice, ' +
      'UserChamp for support closure, RedLine for legal/privacy parity, MeasureUp for analytics/margin truth, DealMaker for pipeline/sales, ' +
      'plus any dynamically registered DomainCraft specialists). ' +
      'Emit only the 3-line footer of the persona owning the primary task domain instead of stacking competing footers on one reply.\n\n';
    return header + adapted;
  }

  return adapted;
}

module.exports = {
  CREW_PIPELINE_ORDER,
  SUPPORTED_ENSEMBLE_HARNESSES,
  detectHarness,
  OFFICIAL_CORE_PRIORITIES,
  OFFICIAL_CORE_IDS,
  CREW_STORE_FILES,
  PERSONA_ID_RE,
  RESERVED_PERSONA_IDS,
  MAX_DESCRIPTOR_BYTES,
  NON_CORE_MIN_PRIORITY,
  getCrewConfigDir,
  getRegistryPersonasDir,
  validatePersonaDescriptor,
  readSafeDescriptorFile,
  loadPersonaRegistry,
  getDynamicSiblingStores,
  detectCrewEnsemble,
  formatEnsembleRules,
};
