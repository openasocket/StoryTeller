'use strict';
// Configurable tri-state tooling integration (`auto | enabled | disabled`, default `auto`)
// for SlopTimize (`st`) token savings and RustyGraphify codebase graph navigation.
// Zero external dependencies, zero subprocesses (< 1ms pure-fs/PATH probe), zero host-path leaks.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
  parseJsonPlainObject,
} = require('../lib/fs-safe');

const VALID_TOOLING_MODES = new Set(['auto', 'enabled', 'disabled']);
const SAFE_BINARY_NAME_RE = /^[A-Za-z0-9._-]+$/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);

function homeDir(env = process.env) {
  return (env && (env.HOME || env.USERPROFILE)) || os.homedir();
}

function crewConfigDir(env = process.env) {
  if (env && env.CREW_CONFIG_DIR) return env.CREW_CONFIG_DIR;
  const base = (env && env.XDG_CONFIG_HOME) || path.join(homeDir(env), '.config');
  return path.join(base, 'crew');
}

function personaConfigPath(env = process.env) {
  return path.join(crewConfigDir(env), 'personas', 'storyteller', 'config.json');
}

function crewRegistryPath(env = process.env) {
  return path.join(crewConfigDir(env), 'registry.json');
}

function normalizeToolingMode(raw, flagName = 'tooling mode') {
  if (raw === undefined || raw === null || raw === '') return 'auto';
  const normalized = String(raw).trim().toLowerCase();
  if (normalized === 'true' || normalized === 'on' || normalized === '1' || normalized === 'yes') {
    return 'enabled';
  }
  if (normalized === 'false' || normalized === 'off' || normalized === '0' || normalized === 'no') {
    return 'disabled';
  }
  if (!VALID_TOOLING_MODES.has(normalized)) {
    throw new Error(`Invalid ${flagName}: expected auto, enabled, or disabled`);
  }
  return normalized;
}

function tryNormalizeToolingMode(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  try {
    return normalizeToolingMode(raw);
  } catch {
    return null;
  }
}

function sanitizePromptPath(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 4096 || CONTROL_CHAR_RE.test(trimmed)) return null;
  return trimmed;
}

function isRegularNonSymlinkFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    assertNoAncestorSymlinks(filePath, 'prompt file');
    const st = fs.lstatSync(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

function isExistingRegularFile(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function readJsonObjectSafe(filePath) {
  try {
    const raw = readRegularFileBounded(
      filePath,
      DEFAULT_MAX_CONFIG_BYTES,
      'tooling JSON config'
    );
    return parseJsonPlainObject(raw, 'tooling JSON config');
  } catch {
    return null;
  }
}

function readCrewRegistryTooling(env = process.env) {
  const reg = readJsonObjectSafe(crewRegistryPath(env)) || {};
  const execModel =
    reg.executiveModel && typeof reg.executiveModel === 'object' ? reg.executiveModel : {};
  const integration =
    execModel.toolingIntegration && typeof execModel.toolingIntegration === 'object'
      ? execModel.toolingIntegration
      : {};
  return {
    sloptimize: tryNormalizeToolingMode(integration.sloptimize),
    graphNavigation: tryNormalizeToolingMode(integration.graphNavigation),
    sloptimizePromptPath:
      sanitizePromptPath(execModel.sloptimizePromptPath) ||
      sanitizePromptPath(integration.sloptimizePromptPath),
    graphNavigationPromptPath:
      sanitizePromptPath(execModel.graphNavigationPromptPath) ||
      sanitizePromptPath(integration.graphNavigationPromptPath),
  };
}

function readPersistedToolingConfig(env = process.env) {
  const cfg = readJsonObjectSafe(personaConfigPath(env)) || {};
  const tooling = cfg.tooling && typeof cfg.tooling === 'object' ? cfg.tooling : {};
  return {
    sloptimize: tryNormalizeToolingMode(tooling.sloptimize),
    graphNavigation: tryNormalizeToolingMode(tooling.graphNavigation),
    sloptimizePromptPath: sanitizePromptPath(tooling.sloptimizePromptPath),
    graphNavigationPromptPath: sanitizePromptPath(tooling.graphNavigationPromptPath),
  };
}

/**
 * Resolves installer-time tri-state tooling options with strict precedence:
 *   explicit CLI flag > Crew env var (`CREW_SLOPTIMIZE_MODE` / `CREW_GRAPH_NAVIGATION_MODE`)
 *   > `ST_DISABLED=1` (for SlopTimize) > `$CREW_CONFIG_DIR/registry.json`
 *   > existing `$CREW_CONFIG_DIR/personas/storyteller/config.json` > `'auto'`.
 */
function resolveToolingIntegrationOptions(options = {}) {
  const env = options.env || process.env;
  const crewReg = readCrewRegistryTooling(env);
  const persisted = readPersistedToolingConfig(env);

  let sloptimize;
  if (options.sloptimizeMode !== undefined) {
    sloptimize = normalizeToolingMode(options.sloptimizeMode, '--sloptimize');
  } else if (
    env &&
    env.CREW_SLOPTIMIZE_MODE !== undefined &&
    String(env.CREW_SLOPTIMIZE_MODE).trim() !== ''
  ) {
    sloptimize = normalizeToolingMode(env.CREW_SLOPTIMIZE_MODE, 'CREW_SLOPTIMIZE_MODE');
  } else if (env && String(env.ST_DISABLED || '').trim() === '1') {
    sloptimize = 'disabled';
  } else {
    sloptimize = crewReg.sloptimize || persisted.sloptimize || 'auto';
  }

  let graphNavigation;
  if (options.graphNavigationMode !== undefined) {
    graphNavigation = normalizeToolingMode(options.graphNavigationMode, '--graph-nav');
  } else if (
    env &&
    env.CREW_GRAPH_NAVIGATION_MODE !== undefined &&
    String(env.CREW_GRAPH_NAVIGATION_MODE).trim() !== ''
  ) {
    graphNavigation = normalizeToolingMode(
      env.CREW_GRAPH_NAVIGATION_MODE,
      'CREW_GRAPH_NAVIGATION_MODE'
    );
  } else {
    graphNavigation = crewReg.graphNavigation || persisted.graphNavigation || 'auto';
  }

  const sloptimizePromptPath =
    sanitizePromptPath(options.sloptimizePromptPath) ||
    sanitizePromptPath(env && env.CREW_SLOPTIMIZE_PROMPT) ||
    crewReg.sloptimizePromptPath ||
    persisted.sloptimizePromptPath ||
    null;

  const graphNavigationPromptPath =
    sanitizePromptPath(options.graphNavigationPromptPath) ||
    sanitizePromptPath(env && env.CREW_GRAPH_NAVIGATION_PROMPT) ||
    crewReg.graphNavigationPromptPath ||
    persisted.graphNavigationPromptPath ||
    null;

  return {
    sloptimize,
    graphNavigation,
    sloptimizePromptPath,
    graphNavigationPromptPath,
  };
}

/**
 * Pure-PATH executable check faithful to `command -v <binaryName>` (hermetic: searches ONLY `env.PATH`).
 */
function findExecutableOnPath(binaryName, env = process.env) {
  if (typeof binaryName !== 'string' || !SAFE_BINARY_NAME_RE.test(binaryName)) {
    return null;
  }
  const isWin = process.platform === 'win32';
  const sep = isWin ? ';' : ':';
  const rawPath = env && typeof env.PATH === 'string' ? env.PATH : '';
  if (!rawPath) return null;

  const dirs = rawPath.split(sep).filter(Boolean);
  let exts = [''];
  if (isWin) {
    const rawExts =
      env && typeof env.PATHEXT === 'string' && env.PATHEXT.trim()
        ? env.PATHEXT.split(';').filter(Boolean)
        : ['.exe', '.cmd', '.bat'];
    exts = rawExts.map((e) => e.trim().toLowerCase()).filter((e) => SAFE_WIN_PATHEXT.has(e));
    if (exts.length === 0) exts = ['.exe', '.cmd', '.bat'];
  }

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, isWin ? `${binaryName}${ext}` : binaryName);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (!isWin) {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

/**
 * Pure-filesystem & PATH environment probe (`< 1ms`, zero subprocesses).
 * Mirrors Crew Core's `probe_graph_tooling` semantics.
 */
function probeToolingEnvironment(cwd = process.cwd(), env = process.env) {
  const stBin = findExecutableOnPath('st', env);
  const rustygraphifyBin = findExecutableOnPath('rustygraphify', env);
  const hasSt = Boolean(stBin);
  const hasRustyGraphify = Boolean(rustygraphifyBin);
  const hasWorktreeGraph = Boolean(
    cwd && isExistingRegularFile(path.join(cwd, 'rustygraphify-out', 'graph.json'))
  );
  const hasSloptimizeDir = Boolean(cwd && fs.existsSync(path.join(cwd, '.sloptimize')));
  const hasSlopServerEnv = Boolean(
    env && typeof env.SLOP_SERVER_URL === 'string' && env.SLOP_SERVER_URL.trim().length > 0
  );

  const stGraphReady = hasSt && (hasWorktreeGraph || hasSloptimizeDir || hasSlopServerEnv);
  const rgGraphReady = hasRustyGraphify && hasWorktreeGraph;

  return {
    hasSt,
    hasRustyGraphify,
    hasWorktreeGraph,
    hasSloptimizeDir,
    hasSlopServerEnv,
    isGraphReady: stGraphReady || rgGraphReady,
  };
}

function firstVerifiedPromptPath(candidates) {
  for (const candidate of candidates) {
    const clean = sanitizePromptPath(candidate);
    if (clean && isRegularNonSymlinkFile(clean)) {
      return clean;
    }
  }
  return null;
}

/**
 * Computes effective standalone runtime state for SlopTimize (`st`) and Graph Navigation.
 * Runtime precedence:
 *   `ST_DISABLED=1` (hard off for SlopTimize) > process env (`CREW_SLOPTIMIZE_MODE` / `CREW_GRAPH_NAVIGATION_MODE`)
 *   > persisted standalone config (`$CREW_CONFIG_DIR/personas/storyteller/config.json`)
 *   > Crew registry (`$CREW_CONFIG_DIR/registry.json`) > `'auto'`.
 */
function resolveRuntimeToolingState(cwd = process.cwd(), env = process.env) {
  const safeEnv = env || process.env;
  const stDisabledEnv = String(safeEnv.ST_DISABLED || '').trim() === '1';
  const persisted = readPersistedToolingConfig(safeEnv);
  const crewReg = readCrewRegistryTooling(safeEnv);

  const sloptimizeMode = stDisabledEnv
    ? 'disabled'
    : tryNormalizeToolingMode(safeEnv.CREW_SLOPTIMIZE_MODE) ||
      persisted.sloptimize ||
      crewReg.sloptimize ||
      'auto';

  const graphNavigationMode =
    tryNormalizeToolingMode(safeEnv.CREW_GRAPH_NAVIGATION_MODE) ||
    persisted.graphNavigation ||
    crewReg.graphNavigation ||
    'auto';

  const probe = probeToolingEnvironment(cwd, safeEnv);

  const sloptimizeActive = !stDisabledEnv && sloptimizeMode !== 'disabled' && probe.hasSt;
  const graphNavigationActive =
    graphNavigationMode !== 'disabled' &&
    (graphNavigationMode === 'enabled'
      ? probe.hasSt || probe.hasRustyGraphify
      : probe.isGraphReady);

  const sloptimizePromptPath = sloptimizeActive
    ? firstVerifiedPromptPath([
        safeEnv.CREW_SLOPTIMIZE_PROMPT,
        persisted.sloptimizePromptPath,
        crewReg.sloptimizePromptPath,
      ])
    : null;

  const graphNavigationPromptPath = graphNavigationActive
    ? firstVerifiedPromptPath([
        safeEnv.CREW_GRAPH_NAVIGATION_PROMPT,
        persisted.graphNavigationPromptPath,
        crewReg.graphNavigationPromptPath,
      ])
    : null;

  return {
    sloptimizeMode,
    graphNavigationMode,
    stDisabledEnv,
    probe,
    sloptimizeActive,
    graphNavigationActive,
    sloptimizePromptPath,
    graphNavigationPromptPath,
  };
}

/**
 * Emits a compact, zero-host-path standalone tooling directive for SessionStart / SubagentStart /
 * one-shot prompts. Never embeds raw local filesystem paths (`INV-13`).
 */
function formatStandaloneToolingContext(cwd = process.cwd(), env = process.env) {
  const state = resolveRuntimeToolingState(cwd, env);
  const parts = [];

  if (state.stDisabledEnv || state.sloptimizeMode === 'disabled') {
    const why = state.stDisabledEnv ? 'ST_DISABLED=1' : 'disabled';
    parts.push(`st=off(${why}; ordinary commands, zero st prefix)`);
  } else if (state.sloptimizeActive) {
    const promptRef = state.sloptimizePromptPath ? '$CREW_SLOPTIMIZE_PROMPT' : 'prompts/sloptimize.md';
    parts.push(`st=active(${state.sloptimizeMode}; use st, lazy-load ${promptRef} on demand)`);
  } else {
    parts.push('st=off(st absent; ordinary commands, zero st prefix)');
  }

  if (state.graphNavigationMode === 'disabled') {
    parts.push('graph-nav=off(disabled; ordinary reads)');
  } else if (state.graphNavigationActive) {
    const caps = [];
    if (state.probe.hasSt) caps.push('st');
    if (
      state.probe.hasRustyGraphify &&
      (state.probe.hasWorktreeGraph || state.graphNavigationMode === 'enabled')
    ) {
      caps.push('rustygraphify');
    }
    const promptRef = state.graphNavigationPromptPath
      ? '$CREW_GRAPH_NAVIGATION_PROMPT'
      : 'prompts/graph-navigation.md';
    parts.push(`graph-nav=active(${state.graphNavigationMode},${caps.join('+')}; lazy-load ${promptRef})`);
  } else {
    parts.push('graph-nav=off(unconfigured; ordinary reads)');
  }

  return `TOOLING: ${parts.join(' | ')}.`;
}

module.exports = {
  VALID_TOOLING_MODES,
  normalizeToolingMode,
  tryNormalizeToolingMode,
  sanitizePromptPath,
  readCrewRegistryTooling,
  readPersistedToolingConfig,
  resolveToolingIntegrationOptions,
  findExecutableOnPath,
  probeToolingEnvironment,
  resolveRuntimeToolingState,
  formatStandaloneToolingContext,
};
