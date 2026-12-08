'use strict';
// Configurable tri-state tooling integration (`auto | enabled | disabled`, default `auto`)
// for SlopTimize (`st`) token savings and standalone CrewGraph (`crew-graph`) codebase graph
// navigation with Option A CrewFlashMob ownership handoff and read-only legacy fallback.
// Zero external dependencies, zero subprocesses (< 1ms pure-fs/PATH probe), zero host-path leaks.

const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  readRegularFileBounded,
  parseJsonPlainObject,
} = require('../lib/fs-safe');

const VALID_TOOLING_MODES = new Set(['auto', 'enabled', 'disabled']);
const SAFE_BINARY_NAME_RE = /^[A-Za-z0-9._-]+$/;
const OWNER_ID_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const WORKTREE_OWNER_PREFIX_RE = /"owner"\s*:\s*"([a-z0-9][a-z0-9._-]{0,63})"/;
const CONTROL_CHAR_RE = /[\r\n\0]/;
const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);
const CREW_GRAPH_BINARY = 'crew-graph';
const CREW_GRAPH_REPO_URL = 'https://github.com/openasocket/crew-graph';
const FLASHMOB_OWNER = 'crew-flashmob';
const STORYTELLER_OWNER = 'storyteller';
const MAX_OWNER_FILE_BYTES = 16 * 1024;
const MAX_SMALL_GRAPH_PARSE_BYTES = 256 * 1024;
const GRAPH_OWNER_PREFIX_BYTES = 4096;
const WORKTREE_GRAPH_CANDIDATES = Object.freeze([
  Object.freeze({
    relDir: '.crew',
    relPath: '.crew/graph.json',
    builder: 'crew-graph',
    legacy: false,
  }),
  Object.freeze({
    relDir: '.propellerhead-graph',
    relPath: '.propellerhead-graph/graph.json',
    builder: 'propeller-graph',
    legacy: true,
  }),
  Object.freeze({
    relDir: 'rustygraphify-out',
    relPath: 'rustygraphify-out/graph.json',
    builder: 'rustygraphify',
    legacy: true,
  }),
]);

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

function graphOwnerPath(env = process.env) {
  return path.join(crewConfigDir(env), 'graph-owner.json');
}

function isValidOwnerId(raw) {
  return typeof raw === 'string' && OWNER_ID_RE.test(raw.trim());
}

function resolveStopDirForConfig(configDir, env = process.env) {
  const home = homeDir(env);
  if (!home) return path.dirname(configDir);
  const resolvedHome = path.resolve(home);
  const resolvedCfg = path.resolve(configDir);
  if (resolvedCfg === resolvedHome || resolvedCfg.startsWith(`${resolvedHome}${path.sep}`)) {
    return resolvedHome;
  }
  return path.dirname(resolvedCfg);
}

/**
 * Read `$CREW_CONFIG_DIR/graph-owner.json` fail-closed on symlinks (`lstatSync`).
 * When `options.strict === true`, rethrows symlink tampering errors; otherwise returns
 * `{ exists: false, owner: null, ownedByFlashmob: false, symlinkRejected: true }`.
 */
function readGraphOwner(env = process.env, options = {}) {
  const safeEnv = env || process.env;
  const strict = Boolean(options && options.strict);
  const cfgDir = path.resolve(crewConfigDir(safeEnv));
  const ownerFile = graphOwnerPath(safeEnv);
  const stopDir = resolveStopDirForConfig(cfgDir, safeEnv);

  const empty = {
    exists: false,
    owner: null,
    ownedByFlashmob: false,
    version: null,
    binary: CREW_GRAPH_BINARY,
    storePath: '.crew/graph.json',
    repoUrl: CREW_GRAPH_REPO_URL,
    ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
    symlinkRejected: false,
  };

  try {
    assertNoAncestorSymlinks(ownerFile, 'graph-owner.json', stopDir);
    const st = assertNotSymlinkIfExists(ownerFile, 'graph-owner.json');
    if (!st || !st.isFile()) {
      return empty;
    }
    const raw = readRegularFileBounded(ownerFile, MAX_OWNER_FILE_BYTES, 'graph-owner.json', stopDir);
    const parsed = parseJsonPlainObject(raw, 'graph-owner.json');
    const owner = isValidOwnerId(parsed.owner) ? parsed.owner.trim() : null;
    return {
      exists: true,
      owner,
      ownedByFlashmob: owner === FLASHMOB_OWNER,
      version: typeof parsed.version === 'string' ? parsed.version : null,
      binary: typeof parsed.binary === 'string' ? parsed.binary : CREW_GRAPH_BINARY,
      storePath: typeof parsed.storePath === 'string' ? parsed.storePath : '.crew/graph.json',
      repoUrl: typeof parsed.repoUrl === 'string' ? parsed.repoUrl : CREW_GRAPH_REPO_URL,
      ownerFile: '$CREW_CONFIG_DIR/graph-owner.json',
      symlinkRejected: false,
    };
  } catch (err) {
    const isSymlinkErr = Boolean(err && /symlink/i.test(String(err.message || '')));
    if (strict && isSymlinkErr) {
      throw err;
    }
    return { ...empty, symlinkRejected: isSymlinkErr };
  }
}

/**
 * Read the `"owner"` field from a regular, non-symlink `.crew/graph.json` without
 * loading multi-megabyte graph files during hook startup (`< 1ms`).
 */
function readWorktreeGraphOwner(cwd = process.cwd()) {
  if (!cwd || typeof cwd !== 'string') return null;
  const dirPath = path.join(cwd, '.crew');
  const filePath = path.join(dirPath, 'graph.json');
  if (!isRegularNonSymlinkDir(dirPath, cwd) || !isRegularNonSymlinkFile(filePath, cwd)) {
    return null;
  }
  try {
    const st = fs.lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile() || st.size === 0) return null;
    if (st.size <= MAX_SMALL_GRAPH_PARSE_BYTES) {
      const raw = readRegularFileBounded(filePath, MAX_SMALL_GRAPH_PARSE_BYTES, '.crew/graph.json', cwd);
      const parsed = parseJsonPlainObject(raw, '.crew/graph.json');
      return isValidOwnerId(parsed.owner) ? parsed.owner.trim() : null;
    }
    const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
    const fd = fs.openSync(filePath, openFlags);
    try {
      const buf = Buffer.allocUnsafe(GRAPH_OWNER_PREFIX_BYTES);
      const n = fs.readSync(fd, buf, 0, GRAPH_OWNER_PREFIX_BYTES, 0);
      const head = buf.subarray(0, n).toString('utf8');
      const m = WORKTREE_OWNER_PREFIX_RE.exec(head);
      return m && isValidOwnerId(m[1]) ? m[1].trim() : null;
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

/**
 * Resolve Option A graph ownership across `$CREW_CONFIG_DIR/graph-owner.json`
 * and worktree `.crew/graph.json`. When `owner === "crew-flashmob"`, StoryTeller
 * defers all graph writes/rebuilds to `crew-flashmob graph refresh` and reads read-only.
 */
function resolveGraphOwnership(cwd = process.cwd(), env = process.env, options = {}) {
  const globalOwner = readGraphOwner(env, options);
  const worktreeOwner = readWorktreeGraphOwner(cwd);
  const ownedByFlashmob = Boolean(
    globalOwner.ownedByFlashmob || worktreeOwner === FLASHMOB_OWNER
  );
  const effectiveOwner = ownedByFlashmob
    ? FLASHMOB_OWNER
    : globalOwner.owner || worktreeOwner || STORYTELLER_OWNER;
  return {
    ownedByFlashmob,
    effectiveOwner,
    globalOwner,
    worktreeOwner,
    readOnlyForStoryteller: ownedByFlashmob,
    recommendedBuildCommand: ownedByFlashmob
      ? 'crew-flashmob graph refresh'
      : 'crew-graph build --json --owner storyteller --respect-owner',
  };
}

/**
 * Build canonical `crew-graph` argv for solo StoryTeller invocations, always passing
 * `--owner storyteller --respect-owner` on write subcommands so CrewFlashMob ownership
 * is respected natively.
 */
function buildCrewGraphArgs(subcommand = 'build', extraArgs = []) {
  const cmd = String(subcommand || 'build').trim().toLowerCase();
  const base = [cmd];
  if (cmd === 'build' || cmd === 'refresh') {
    base.push('--json', '--owner', STORYTELLER_OWNER, '--respect-owner');
  }
  if (Array.isArray(extraArgs)) {
    for (const a of extraArgs) {
      if (typeof a === 'string' && a.length > 0 && !CONTROL_CHAR_RE.test(a)) {
        base.push(a);
      }
    }
  }
  return base;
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

function isRegularNonSymlinkFile(filePath, stopDir = null) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    assertNoAncestorSymlinks(filePath, 'regular file', stopDir);
    const st = fs.lstatSync(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

function isRegularNonSymlinkDir(dirPath, stopDir = null) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  try {
    assertNoAncestorSymlinks(dirPath, 'directory', stopDir);
    const st = fs.lstatSync(dirPath);
    return !st.isSymbolicLink() && st.isDirectory();
  } catch {
    return false;
  }
}

function isRegularExecutableNoSymlink(candidatePath) {
  if (typeof candidatePath !== 'string' || !candidatePath.trim() || CONTROL_CHAR_RE.test(candidatePath)) {
    return false;
  }
  try {
    const resolved = path.resolve(candidatePath);
    assertNoAncestorSymlinks(resolved, 'executable binary');
    const st = fs.lstatSync(resolved);
    if (st.isSymbolicLink() || !st.isFile()) return false;
    if (process.platform !== 'win32') {
      fs.accessSync(resolved, fs.constants.X_OK);
    }
    return true;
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
 * Locate the standalone pure-Rust `crew-graph` binary on PATH or standard user-space
 * install locations (`$CREW_CONFIG_DIR/bin`, `~/.local/bin`, `$CARGO_HOME/bin` / `~/.cargo/bin`),
 * rejecting symlinks fail-closed on fallback locations.
 */
function findCrewGraphExecutable(env = process.env) {
  const safeEnv = env || process.env;
  const fromPath = findExecutableOnPath(CREW_GRAPH_BINARY, safeEnv);
  if (fromPath) return fromPath;

  const home = homeDir(safeEnv);
  const cfgDir = crewConfigDir(safeEnv);
  const rawCargoHome = typeof safeEnv.CARGO_HOME === 'string' ? safeEnv.CARGO_HOME.trim() : '';
  const cargoBase = rawCargoHome || (home ? path.join(home, '.cargo') : '');

  const candidateDirs = [];
  if (cfgDir && !CONTROL_CHAR_RE.test(cfgDir)) {
    candidateDirs.push(path.join(cfgDir, 'bin'));
  }
  if (home && !CONTROL_CHAR_RE.test(home)) {
    candidateDirs.push(path.join(home, '.local', 'bin'));
  }
  if (cargoBase && !CONTROL_CHAR_RE.test(cargoBase)) {
    candidateDirs.push(path.join(cargoBase, 'bin'));
  }

  const binNames =
    process.platform === 'win32'
      ? ['crew-graph.exe', 'crew-graph']
      : ['crew-graph'];

  for (const dir of candidateDirs) {
    for (const binName of binNames) {
      const candidate = path.join(dir, binName);
      if (isRegularExecutableNoSymlink(candidate)) {
        return path.resolve(candidate);
      }
    }
  }
  return null;
}

/**
 * Discover a regular, non-symlink worktree code graph in canonical Option A precedence order:
 *   1. `.crew/graph.json` (canonical `crew.code-graph.v1`)
 *   2. `.propellerhead-graph/graph.json` (read-only legacy fallback)
 *   3. `rustygraphify-out/graph.json` (read-only legacy fallback)
 */
function detectWorktreeGraph(cwd = process.cwd()) {
  if (!cwd || typeof cwd !== 'string') return null;
  for (const cand of WORKTREE_GRAPH_CANDIDATES) {
    const dirPath = path.join(cwd, cand.relDir);
    const filePath = path.join(dirPath, 'graph.json');
    if (isRegularNonSymlinkDir(dirPath, cwd) && isRegularNonSymlinkFile(filePath, cwd)) {
      return {
        path: cand.relPath,
        fullPath: filePath,
        builder: cand.builder,
        legacy: cand.legacy,
      };
    }
  }
  return null;
}

/**
 * Pure-filesystem & PATH environment probe (`< 1ms`, zero subprocesses).
 * Mirrors Crew Core's `probe_graph_tooling` semantics with standalone `crew-graph` primary,
 * Option A CrewFlashMob ownership deferral, and read-only legacy fallback.
 */
function probeToolingEnvironment(cwd = process.cwd(), env = process.env) {
  const stBin = findExecutableOnPath('st', env);
  const crewGraphBin = findCrewGraphExecutable(env);
  const legacyPropellerBin = findExecutableOnPath('propeller-graph', env);
  const legacyRustyBin = findExecutableOnPath('rustygraphify', env);
  const hasSt = Boolean(stBin);
  const hasCrewGraph = Boolean(crewGraphBin);
  const hasLegacyPropellerGraph = Boolean(legacyPropellerBin);
  const hasLegacyRustyGraphify = Boolean(legacyRustyBin);
  const worktreeGraph = detectWorktreeGraph(cwd);
  const hasWorktreeGraph = Boolean(worktreeGraph);
  const ownership = resolveGraphOwnership(cwd, env);
  const hasSloptimizeDir = Boolean(cwd && isRegularNonSymlinkDir(path.join(cwd, '.sloptimize'), cwd));
  const hasSlopServerEnv = Boolean(
    env && typeof env.SLOP_SERVER_URL === 'string' && env.SLOP_SERVER_URL.trim().length > 0
  );

  const stGraphReady = hasSt && (hasWorktreeGraph || hasSloptimizeDir || hasSlopServerEnv);
  const crewGraphReady = hasCrewGraph && hasWorktreeGraph;
  const legacyGraphReady =
    (hasLegacyPropellerGraph &&
      Boolean(worktreeGraph && worktreeGraph.path === '.propellerhead-graph/graph.json')) ||
    (hasLegacyRustyGraphify &&
      Boolean(worktreeGraph && worktreeGraph.path === 'rustygraphify-out/graph.json'));

  return {
    hasSt,
    hasCrewGraph,
    hasLegacyPropellerGraph,
    hasLegacyRustyGraphify,
    hasWorktreeGraph,
    worktreeGraphPath: worktreeGraph ? worktreeGraph.path : null,
    worktreeGraphBuilder: worktreeGraph ? worktreeGraph.builder : null,
    ownedByFlashmob: ownership.ownedByFlashmob,
    graphOwner: ownership.effectiveOwner,
    hasSloptimizeDir,
    hasSlopServerEnv,
    isGraphReady: stGraphReady || crewGraphReady || legacyGraphReady,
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
      ? probe.hasSt ||
        probe.hasCrewGraph ||
        probe.hasLegacyPropellerGraph ||
        probe.hasLegacyRustyGraphify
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
      state.probe.hasCrewGraph &&
      (state.probe.hasWorktreeGraph || state.graphNavigationMode === 'enabled')
    ) {
      caps.push('crew-graph');
    } else if (
      state.probe.hasLegacyPropellerGraph &&
      (state.probe.worktreeGraphPath === '.propellerhead-graph/graph.json' ||
        state.graphNavigationMode === 'enabled')
    ) {
      caps.push('propeller-graph');
    } else if (
      state.probe.hasLegacyRustyGraphify &&
      (state.probe.worktreeGraphPath === 'rustygraphify-out/graph.json' ||
        state.graphNavigationMode === 'enabled')
    ) {
      caps.push('rustygraphify');
    }
    const promptRef = state.graphNavigationPromptPath
      ? '$CREW_GRAPH_NAVIGATION_PROMPT'
      : 'prompts/graph-navigation.md';
    const ownerSuffix = state.probe.ownedByFlashmob
      ? ',owner=crew-flashmob read-only'
      : '';
    parts.push(
      `graph-nav=active(${state.graphNavigationMode},${caps.join('+')}${ownerSuffix}; lazy-load ${promptRef})`
    );
  } else {
    parts.push('graph-nav=off(unconfigured; ordinary reads)');
  }

  return `TOOLING: ${parts.join(' | ')}.`;
}

module.exports = {
  VALID_TOOLING_MODES,
  CREW_GRAPH_BINARY,
  CREW_GRAPH_REPO_URL,
  FLASHMOB_OWNER,
  STORYTELLER_OWNER,
  WORKTREE_GRAPH_CANDIDATES,
  normalizeToolingMode,
  tryNormalizeToolingMode,
  sanitizePromptPath,
  readCrewRegistryTooling,
  readPersistedToolingConfig,
  readGraphOwner,
  readWorktreeGraphOwner,
  resolveGraphOwnership,
  buildCrewGraphArgs,
  resolveToolingIntegrationOptions,
  findExecutableOnPath,
  findCrewGraphExecutable,
  detectWorktreeGraph,
  probeToolingEnvironment,
  resolveRuntimeToolingState,
  formatStandaloneToolingContext,
};
