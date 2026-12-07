'use strict';
// Shared runtime helpers for every StoryTeller (Narrative Nate; alt: Narrative Nora) hook:
// levels, personas (nate|nora), unified $CREW_CONFIG_DIR resolution, per-session atomic state,
// guard telemetry counters, bounded hook I/O, rules loader, and lazy 13-persona ensemble bridge.
// Zero external dependencies, no network calls, writes only its own state files.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHash } = require('crypto');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
  parseJsonPlainObject,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');
const { detectCrewEnsemble, formatEnsembleRules } = require('./ensemble');
const {
  normalizeToolingMode,
  resolveToolingIntegrationOptions,
  probeToolingEnvironment,
  resolveRuntimeToolingState,
  formatStandaloneToolingContext,
} = require('./tooling');

const LEVELS = ['lite', 'full', 'paranoid'];
const DEFAULT_LEVEL = 'full';
const PERSONAS = ['nate', 'nora'];
const DEFAULT_PERSONA = 'nate';
const MAX_INPUT = 4 * 1024 * 1024;

function normalizeLevel(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'ultra') return 'paranoid';
  return v === 'off' || LEVELS.includes(v) ? v : null;
}

function normalizePersona(value) {
  const v = String(value || '').trim().toLowerCase();
  if (v === 'nate' || v === 'nathan' || v === 'narrative-nate' || v === 'narrative_nate') {
    return 'nate';
  }
  if (v === 'nora' || v === 'narrative-nora' || v === 'narrative_nora') {
    return 'nora';
  }
  return null;
}

function personaLabel(persona) {
  return normalizePersona(persona) === 'nora'
    ? 'Narrative Nora (Nora)'
    : 'Narrative Nate (Nathan)';
}

function homeDir(env = process.env) {
  return env.HOME || env.USERPROFILE || os.homedir();
}

function configBase(env = process.env) {
  return env.XDG_CONFIG_HOME || path.join(homeDir(env), '.config');
}

function crewConfigDir(env = process.env) {
  return env.CREW_CONFIG_DIR || path.join(configBase(env), 'crew');
}

function claudeDir(env = process.env) {
  return env.CLAUDE_CONFIG_DIR || path.join(homeDir(env), '.claude');
}

function telemetryDir(env = process.env) {
  return path.join(crewConfigDir(env), 'telemetry', 'storyteller');
}

function personaConfigPath(env = process.env) {
  return path.join(crewConfigDir(env), 'personas', 'storyteller', 'config.json');
}

function readPersonaConfig(env = process.env) {
  try {
    const raw = readRegularFileBounded(
      personaConfigPath(env),
      DEFAULT_MAX_CONFIG_BYTES,
      'StoryTeller persona config'
    );
    return parseJsonPlainObject(raw, 'StoryTeller persona config');
  } catch {
    return {};
  }
}

function defaultLevel(env = process.env) {
  const fromEnv = normalizeLevel(env.STORYTELLER_LEVEL);
  if (fromEnv) return fromEnv;
  const cfg = readPersonaConfig(env);
  return normalizeLevel(cfg.defaultLevel || cfg.level) || DEFAULT_LEVEL;
}

function defaultPersona(env = process.env) {
  const fromEnv = normalizePersona(env.STORYTELLER_PERSONA);
  if (fromEnv) return fromEnv;
  const cfg = readPersonaConfig(env);
  return normalizePersona(cfg.defaultPersona || cfg.persona) || DEFAULT_PERSONA;
}

function stateDir(env = process.env) {
  const uid = typeof process.getuid === 'function' ? process.getuid() : 'u';
  return env.STORYTELLER_STATE_DIR || path.join(os.tmpdir(), `storyteller-${uid}`);
}

function statePath(sessionId, env = process.env) {
  if (!sessionId) return null;
  const key = createHash('sha256').update(String(sessionId)).digest('hex').slice(0, 32);
  return path.join(stateDir(env), key);
}

function personaStatePath(sessionId, env = process.env) {
  if (!sessionId) return null;
  const key = createHash('sha256').update(`persona:${String(sessionId)}`).digest('hex').slice(0, 32);
  return path.join(stateDir(env), `${key}.persona`);
}

function writeAtomic(filePath, content, mode = 0o600) {
  const resolved = path.resolve(filePath);
  assertNoAncestorSymlinks(resolved, 'file');
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  writeAtomicNoFollow(resolved, content, 'file', mode);
}

function readLevel(sessionId, env = process.env) {
  const file = statePath(sessionId, env);
  if (file) {
    try {
      const value = normalizeLevel(readRegularFileBounded(file, 256, 'session level state'));
      if (value) return value;
    } catch {
      // No session state written yet
    }
  }
  return defaultLevel(env);
}

function writeLevel(sessionId, level, env = process.env) {
  const normalized = normalizeLevel(level);
  if (!normalized) return;
  const file = statePath(sessionId, env);
  if (file) {
    writeAtomic(file, normalized);
  }
  try {
    writeAtomic(path.join(stateDir(env), '.storyteller-active'), normalized);
  } catch {
    // Best-effort marker update
  }
}

function readPersona(sessionId, env = process.env) {
  const file = personaStatePath(sessionId, env);
  if (file) {
    try {
      const value = normalizePersona(readRegularFileBounded(file, 256, 'session persona state'));
      if (value) return value;
    } catch {
      // No session persona written yet
    }
  }
  return defaultPersona(env);
}

function writePersona(sessionId, persona, env = process.env) {
  const normalized = normalizePersona(persona);
  if (!normalized) return;
  const file = personaStatePath(sessionId, env);
  if (file) {
    writeAtomic(file, normalized);
  }
  try {
    writeAtomic(path.join(stateDir(env), '.storyteller-persona'), normalized);
  } catch {
    // Best-effort marker update
  }
}

function guardStatsPath(env = process.env) {
  return path.join(stateDir(env), 'guard-stats.json');
}

function recordGuardBlock(sessionId, kind, cwd = process.cwd(), env = process.env) {
  try {
    const file = guardStatsPath(env);
    let data = { total: 0, sessions: {}, projects: {} };
    try {
      const raw = readRegularFileBounded(file, DEFAULT_MAX_CONFIG_BYTES, 'guard stats');
      data = parseJsonPlainObject(raw, 'guard stats');
    } catch {
      // Fresh guard stats file
    }
    data.total = (Number(data.total) || 0) + 1;
    const sid = String(sessionId || 'default');
    const proj = path.basename(path.resolve(cwd || process.cwd())) || 'default';
    if (!data.sessions || typeof data.sessions !== 'object') data.sessions = {};
    if (!data.projects || typeof data.projects !== 'object') data.projects = {};
    data.sessions[sid] = (Number(data.sessions[sid]) || 0) + 1;
    if (!data.projects[proj] || typeof data.projects[proj] !== 'object') {
      data.projects[proj] = { blocks: 0, byKind: {} };
    }
    if (!data.projects[proj].byKind || typeof data.projects[proj].byKind !== 'object') {
      data.projects[proj].byKind = {};
    }
    data.projects[proj].blocks = (Number(data.projects[proj].blocks) || 0) + 1;
    const blockKind = String(kind || 'unknown');
    data.projects[proj].byKind[blockKind] = (Number(data.projects[proj].byKind[blockKind]) || 0) + 1;
    writeAtomic(file, JSON.stringify(data));
  } catch {
    // Best-effort telemetry recording
  }
}

function readGuardStats(env = process.env) {
  try {
    const raw = readRegularFileBounded(guardStatsPath(env), DEFAULT_MAX_CONFIG_BYTES, 'guard stats');
    const parsed = parseJsonPlainObject(raw, 'guard stats');
    return {
      total: Number(parsed.total) || 0,
      sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
      projects: parsed.projects && typeof parsed.projects === 'object' ? parsed.projects : {},
    };
  } catch {
    // Missing or unreadable stats file
  }
  return { total: 0, sessions: {}, projects: {} };
}

function readInput(timeoutMs = 1000) {
  return new Promise((resolve) => {
    const chunks = [];
    let totalBytes = 0;
    let done = false;
    let timer = null;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      process.stdin.removeListener('data', onData);
      process.stdin.removeListener('end', finish);
      process.stdin.removeListener('error', finish);
    };

    const finish = () => {
      if (done) return;
      done = true;
      cleanup();
      const raw = Buffer.concat(chunks, totalBytes).toString('utf8').replace(/^\uFEFF/, '');
      try {
        const parsed = JSON.parse(raw || '{}');
        resolve(parsed && typeof parsed === 'object' ? parsed : {});
      } catch {
        resolve({});
      }
    };

    const onData = (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
      const remaining = MAX_INPUT - totalBytes;
      if (remaining > 0) {
        const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
        chunks.push(slice);
        totalBytes += slice.length;
      }
      if (totalBytes >= MAX_INPUT) finish();
    };

    process.stdin.on('data', onData);
    process.stdin.on('end', finish);
    process.stdin.on('error', finish);
    timer = setTimeout(finish, timeoutMs);
    timer.unref();
  });
}

function emitContext(event, text) {
  if (!text) return;
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: event,
        additionalContext: text,
      },
    })
  );
}

function emitDeny(reason) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason,
      },
    })
  );
}

const SKILL_PATH = path.join(__dirname, '..', 'skills', 'storyteller', 'SKILL.md');
const AGENTS_PATH = path.join(__dirname, '..', 'AGENTS.md');
const FALLBACK_PITCH =
  'Strategic marketing, differentiated ICP positioning, proof-backed narratives, compounding SEO/AEO surfaces, and attribution-wired launch funnels — grounded in shipped reality and verified outcomes.';

function rules(level = DEFAULT_LEVEL, persona = DEFAULT_PERSONA) {
  const normalizedLevel = normalizeLevel(level) || DEFAULT_LEVEL;
  let body = '';
  try {
    body = readRegularFileBounded(SKILL_PATH, DEFAULT_MAX_CONFIG_BYTES, 'StoryTeller skill').replace(
      /^---[\s\S]{0,16384}?---\s*/,
      ''
    );
  } catch {
    try {
      body = readRegularFileBounded(AGENTS_PATH, DEFAULT_MAX_CONFIG_BYTES, 'StoryTeller AGENTS');
    } catch {
      body = FALLBACK_PITCH;
    }
  }
  const label = personaLabel(persona);
  return (
    `STORYTELLER MODE ACTIVE (${label}), level: ${normalizedLevel}. ` +
    'Switch: /storyteller|/nate|/nora [lite|full|paranoid|off].\n\n' +
    body.replace(/\r\n/g, '\n').trim()
  );
}

module.exports = {
  LEVELS,
  DEFAULT_LEVEL,
  PERSONAS,
  DEFAULT_PERSONA,
  MAX_INPUT,
  normalizeLevel,
  normalizePersona,
  personaLabel,
  homeDir,
  configBase,
  crewConfigDir,
  claudeDir,
  telemetryDir,
  personaConfigPath,
  defaultLevel,
  defaultPersona,
  stateDir,
  statePath,
  personaStatePath,
  writeAtomic,
  readLevel,
  writeLevel,
  readPersona,
  writePersona,
  guardStatsPath,
  recordGuardBlock,
  readGuardStats,
  readInput,
  emitContext,
  emitDeny,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  normalizeToolingMode,
  resolveToolingIntegrationOptions,
  probeToolingEnvironment,
  resolveRuntimeToolingState,
  formatStandaloneToolingContext,
};
