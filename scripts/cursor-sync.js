'use strict';
// Cross-platform Cursor IDE / CLI sync helper (scripts/cursor-sync.js).
// Zero external dependencies, zero shell interpolation, fail-closed symlink checks,
// and idempotent multi-persona merging into ~/.cursor/hooks.json.

const fs = require('fs');
const path = require('path');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  assertNotSymlinkIfExists,
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  parseJsonPlainObject,
  writeAtomicNoFollow,
  getHomeDir,
} = require('../lib/fs-safe');

const CURSOR_EVENTS = [
  { event: 'sessionStart' },
  { event: 'subagentStart' },
  { event: 'beforeSubmitPrompt' },
  { event: 'preToolUse', matcher: 'Write|Edit|MultiEdit|StrReplace|Shell|Bash' },
];

const DEFAULT_CURSOR_SYNC_ITEMS = [
  'AGENTS.md',
  'README.md',
  'package.json',
  'crew-persona.json',
  '.cursor-plugin',
  'lib',
  'rules',
  'skills',
  'agents',
  'hooks',
  'assets',
];

const SAFE_WIN_PATHEXT = new Set(['.exe', '.cmd', '.bat']);
const UNSAFE_HOOK_PATH_RE = /["$`%\r\n\0]/;

function assertSafeHookCommandPath(targetPath, label = 'hook command path') {
  if (typeof targetPath !== 'string' || !targetPath.trim()) {
    throw new Error(`Invalid ${label}: expected non-empty path`);
  }
  if (UNSAFE_HOOK_PATH_RE.test(targetPath)) {
    throw new Error(
      `Refusing unsafe ${label}: path contains forbidden shell metacharacter or control character`
    );
  }
  if (targetPath.endsWith('\\')) {
    throw new Error(`Refusing unsafe ${label}: path must not end with a trailing backslash`);
  }
  if (process.platform !== 'win32' && targetPath.includes('\\')) {
    throw new Error(`Refusing unsafe ${label}: backslash is not allowed in POSIX hook command path`);
  }
  return targetPath;
}

function resolveCursorRoot(home, env = process.env) {
  if (env && env.CURSOR_CONFIG_DIR && String(env.CURSOR_CONFIG_DIR).trim()) {
    return path.resolve(String(env.CURSOR_CONFIG_DIR).trim());
  }
  return path.join(home || getHomeDir(env), '.cursor');
}

function findCursorBinary(env = process.env) {
  const isWin = process.platform === 'win32';
  const home = getHomeDir(env);
  const pathSep = isWin ? ';' : ':';
  const rawDirs = ((env && env.PATH) || '').split(pathSep).filter(Boolean);
  const extraDirs = isWin
    ? [path.join(home, 'AppData', 'Local', 'Programs', 'cursor', 'resources', 'app', 'bin')]
    : ['/usr/local/bin', '/opt/homebrew/bin', path.join(home, '.local', 'bin')];
  const dirs = [...new Set([...rawDirs, ...extraDirs])];

  let names;
  if (isWin) {
    let exts = ['.cmd', '.exe', '.bat'];
    if (env && typeof env.PATHEXT === 'string' && env.PATHEXT.trim()) {
      const filtered = env.PATHEXT
        .split(';')
        .map((e) => e.trim().toLowerCase())
        .filter((e) => SAFE_WIN_PATHEXT.has(e));
      if (filtered.length > 0) exts = [...new Set(filtered)];
    }
    names = [];
    for (const base of ['cursor', 'cursor-agent']) {
      for (const ext of exts) {
        names.push(`${base}${ext}`);
      }
    }
  } else {
    names = ['cursor', 'cursor-agent'];
  }

  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        if (!fs.statSync(candidate).isFile()) continue;
        if (!isWin) {
          fs.accessSync(candidate, fs.constants.X_OK);
        }
        return candidate;
      } catch { /* next */ }
    }
  }
  return null;
}

function mergeCursorHooksJson(existing, pluginId, pluginDir) {
  let base;
  if (existing === undefined || existing === null) {
    base = {};
  } else if (typeof existing === 'object' && !Array.isArray(existing)) {
    base = { ...existing };
  } else {
    throw new Error('Invalid cursor hooks.json: expected top-level JSON object');
  }

  if (
    base.hooks !== undefined &&
    (!base.hooks || typeof base.hooks !== 'object' || Array.isArray(base.hooks))
  ) {
    throw new Error('Invalid cursor hooks.json: "hooks" field must be a plain JSON object');
  }

  base.version = 1;
  const hooks = base.hooks ? { ...base.hooks } : {};
  const adapterPath = path.join(pluginDir, 'hooks', 'cursor-adapter.js');
  assertSafeHookCommandPath(adapterPath, 'Cursor adapter path');
  const marker = `/${pluginId}/hooks/cursor-adapter.js`;
  const winMarker = `\\${pluginId}\\hooks\\cursor-adapter.js`;

  for (const spec of CURSOR_EVENTS) {
    const prev = Array.isArray(hooks[spec.event]) ? hooks[spec.event] : [];
    const filtered = prev.filter((item) => {
      if (!item || typeof item !== 'object') return true;
      const cmd = String(item.command || '');
      return !cmd.includes(marker) && !cmd.includes(winMarker) && item._crewPersona !== pluginId;
    });
    const entry = {
      command: `node "${adapterPath}" ${spec.event}`,
      timeout: 10,
    };
    if (spec.matcher) entry.matcher = spec.matcher;
    filtered.push(entry);
    hooks[spec.event] = filtered;
  }

  base.hooks = hooks;
  return base;
}

function syncCursorHarness({
  rootDir,
  pluginId,
  version,
  env = process.env,
  home,
  dryRun = false,
  syncItems = [],
  mirrorSkills = false,
}) {
  const resolvedHome = home || getHomeDir(env);
  const cursorRoot = resolveCursorRoot(resolvedHome, env);
  const binPath = findCursorBinary(env);
  const hasDir = fs.existsSync(cursorRoot);

  if (!binPath && !hasDir) {
    return {
      harness: 'Cursor',
      id: 'cursor',
      detected: false,
      status: 'skipped',
      pruned: [],
      targets: [],
      copiedCount: 0,
      action: 'skipped (not installed)',
    };
  }

  if (dryRun) {
    return {
      harness: 'Cursor',
      id: 'cursor',
      detected: true,
      binary: binPath || cursorRoot,
      status: 'would-sync',
      pruned: [],
      targets: [cursorRoot],
      copiedCount: 0,
      action: `would sync plugin, rules, ${mirrorSkills ? 'skills, ' : ''}agents & hooks -> v${version}`,
    };
  }

  assertNoAncestorSymlinks(cursorRoot, 'cursor root');
  fs.mkdirSync(cursorRoot, { recursive: true });

  const pluginsDir = path.join(cursorRoot, 'plugins');
  const pluginDest = path.join(pluginsDir, pluginId);
  assertNoAncestorSymlinks(pluginsDir, 'cursor plugins dir', cursorRoot);
  assertNoAncestorSymlinks(pluginDest, 'cursor plugin dir', cursorRoot);
  assertNoSymlinksInTree(pluginDest, 'cursor plugin dir');
  fs.mkdirSync(pluginDest, { recursive: true });

  const baseItems = syncItems.length > 0 ? syncItems : DEFAULT_CURSOR_SYNC_ITEMS;
  const items = baseItems.includes('lib') ? baseItems : [...baseItems, 'lib'];
  let copiedCount = 0;
  for (const item of items) {
    const src = path.join(rootDir, item);
    if (!fs.existsSync(src)) continue;
    const dest = path.join(pluginDest, item);
    assertNoSymlinksInTree(dest, `cursor plugin item (${item})`);
    fs.cpSync(src, dest, { recursive: true, force: true, dereference: false });
    copiedCount += 1;
  }

  // Standalone skills in ~/.cursor/skills/<skill-name>:
  // Only mirror when mirrorSkills === true; otherwise prune duplicate StoryTeller skill dirs.
  const pruned = [];
  const srcSkills = path.join(rootDir, 'skills');
  if (fs.existsSync(srcSkills)) {
    const destSkills = path.join(cursorRoot, 'skills');
    assertNoAncestorSymlinks(destSkills, 'cursor skills dir', cursorRoot);
    if (mirrorSkills) {
      fs.mkdirSync(destSkills, { recursive: true });
      for (const ent of fs.readdirSync(srcSkills, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        if (!fs.existsSync(path.join(srcSkills, ent.name, 'SKILL.md'))) continue;
        const target = path.join(destSkills, ent.name);
        assertNoAncestorSymlinks(target, 'cursor skill dir', cursorRoot);
        assertNoSymlinksInTree(target, 'cursor skill dir');
        fs.cpSync(path.join(srcSkills, ent.name), target, {
          recursive: true,
          force: true,
          dereference: false,
        });
      }
    } else {
      const destSkillsStat = assertNotSymlinkIfExists(destSkills, 'cursor skills dir');
      if (destSkillsStat && destSkillsStat.isDirectory()) {
        for (const ent of fs.readdirSync(srcSkills, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          if (!fs.existsSync(path.join(srcSkills, ent.name, 'SKILL.md'))) continue;
          const target = path.join(destSkills, ent.name);
          assertNoAncestorSymlinks(target, 'cursor skill dir', cursorRoot);
          const existing = assertNotSymlinkIfExists(target, 'cursor skill dir');
          if (existing) {
            fs.rmSync(target, { recursive: true, force: true });
            pruned.push(target);
          }
        }
      }
    }
  }

  // Sync agents into ~/.cursor/agents/
  const srcAgents = path.join(rootDir, 'agents');
  if (fs.existsSync(srcAgents)) {
    const destAgents = path.join(cursorRoot, 'agents');
    assertNoAncestorSymlinks(destAgents, 'cursor agents dir', cursorRoot);
    assertNoSymlinksInTree(destAgents, 'cursor agents dir');
    fs.mkdirSync(destAgents, { recursive: true });
    for (const ent of fs.readdirSync(srcAgents, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.md')) continue;
      const srcFile = path.join(srcAgents, ent.name);
      const target = path.join(destAgents, ent.name);
      assertNotSymlinkIfExists(target, 'cursor agent file');
      const content = readRegularFileBounded(
        srcFile,
        DEFAULT_MAX_CONFIG_BYTES,
        `cursor agent source (${ent.name})`,
        rootDir
      );
      writeAtomicNoFollow(target, content, 'cursor agent file', 0o644, cursorRoot);
    }
  }

  // Sync Cursor MDC rule into ~/.cursor/rules/<pluginId>.mdc
  const srcRules = path.join(rootDir, 'rules');
  if (fs.existsSync(srcRules)) {
    const destRules = path.join(cursorRoot, 'rules');
    assertNoAncestorSymlinks(destRules, 'cursor rules dir', cursorRoot);
    assertNoSymlinksInTree(destRules, 'cursor rules dir');
    fs.mkdirSync(destRules, { recursive: true });
    for (const ent of fs.readdirSync(srcRules, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith('.mdc')) continue;
      const srcFile = path.join(srcRules, ent.name);
      const target = path.join(destRules, ent.name);
      assertNotSymlinkIfExists(target, 'cursor rule file');
      const content = readRegularFileBounded(
        srcFile,
        DEFAULT_MAX_CONFIG_BYTES,
        `cursor rule source (${ent.name})`,
        rootDir
      );
      writeAtomicNoFollow(target, content, 'cursor rule file', 0o644, cursorRoot);
    }
  }

  // Idempotently merge Cursor hooks into ~/.cursor/hooks.json (preserving sibling personas & user hooks).
  // Fail closed on symlinked, oversized, malformed JSON, or non-object hooks.json — never clobber.
  const hooksFile = path.join(cursorRoot, 'hooks.json');
  assertNoAncestorSymlinks(hooksFile, 'cursor hooks.json', cursorRoot);
  const existingHooksStat = assertNotSymlinkIfExists(hooksFile, 'cursor hooks.json');
  let existingHooks = {};
  if (existingHooksStat) {
    const rawHooks = readRegularFileBounded(
      hooksFile,
      DEFAULT_MAX_CONFIG_BYTES,
      'cursor hooks.json',
      cursorRoot
    );
    existingHooks = parseJsonPlainObject(rawHooks, 'cursor hooks.json');
    if (
      existingHooks.hooks !== undefined &&
      (!existingHooks.hooks || typeof existingHooks.hooks !== 'object' || Array.isArray(existingHooks.hooks))
    ) {
      throw new Error('Invalid cursor hooks.json: "hooks" field must be a plain JSON object');
    }
  }
  const mergedHooks = mergeCursorHooksJson(existingHooks, pluginId, pluginDest);
  writeAtomicNoFollow(
    hooksFile,
    JSON.stringify(mergedHooks, null, 2) + '\n',
    'cursor hooks.json',
    0o600,
    cursorRoot
  );

  return {
    harness: 'Cursor',
    id: 'cursor',
    detected: true,
    binary: binPath || cursorRoot,
    status: 'synced',
    pruned,
    targets: [pluginDest],
    copiedCount,
    action: `synced plugin, rules, ${mirrorSkills ? 'skills, ' : ''}agents & hooks -> v${version}`,
  };
}

module.exports = {
  CURSOR_EVENTS,
  assertSafeHookCommandPath,
  resolveCursorRoot,
  findCursorBinary,
  mergeCursorHooksJson,
  syncCursorHarness,
};
