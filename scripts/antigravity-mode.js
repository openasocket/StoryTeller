'use strict';

// Reversible Antigravity CLI 1x-skills / 4x-agents mode helper (scripts/antigravity-mode.js).
// Zero external dependencies, fail-closed symlink checks, bounded regular-file reads,
// manifest `"agents"` field synchronization, and atomic O_EXCL|O_NOFOLLOW writes.
// Keeps repo-root `agents/*.md` and repo manifests untouched; only toggles the Antigravity install copy.

const fs = require('fs');
const path = require('path');
const {
  assertNoAncestorSymlinks,
  assertNoSymlinksInTree,
  readRegularFileBounded,
  parseJsonPlainObject,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');

const MAX_GEMINI_MD_BYTES = 1024 * 1024;
const MAX_MANIFEST_BYTES = 256 * 1024;

const SKILLS_ALIASES = new Set(['skills', 'skill', '1x', 'off', 'disabled', 'false', '0']);
const AGENTS_ALIASES = new Set(['agents', 'agent', 'custom', '4x', 'on', 'enabled', 'true', '1']);

const RULE_START_MARKER = '<!-- crew-antigravity-1x:start -->';
const RULE_END_MARKER = '<!-- crew-antigravity-1x:end -->';

const ANTIGRAVITY_1X_RULE_BLOCK = [
  RULE_START_MARKER,
  '## Crew / Antigravity 1x Skills Mode',
  '- Never call `define_subagent` or custom plugin subagents on Antigravity (avoids the 4x custom-agent quota multiplier).',
  '- Execute persona workflows inline via skills or built-in `research`/`self`, reading `~/.gemini/config/plugins/<persona>/agents.disabled/<role>.md` or `~/.gemini/config/plugins/<persona>/skills/<skill>/SKILL.md` on demand.',
  '- Revert anytime with `--antigravity-mode=agents` (or `CREW_ANTIGRAVITY_MODE=agents`).',
  RULE_END_MARKER,
].join('\n');

function lstatOrNull(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

function assertRealDirOrMissing(dirPath, label) {
  const st = lstatOrNull(dirPath);
  if (!st) return null;
  if (st.isSymbolicLink()) {
    throw new Error(`Refused symlink ${label}: ${dirPath}`);
  }
  if (!st.isDirectory()) {
    throw new Error(`Expected directory for ${label}: ${dirPath}`);
  }
  return st;
}

function assertRealFileOrMissing(filePath, label) {
  const st = lstatOrNull(filePath);
  if (!st) return null;
  if (st.isSymbolicLink()) {
    throw new Error(`Refused symlink ${label}: ${filePath}`);
  }
  if (!st.isFile()) {
    throw new Error(`Expected regular file for ${label}: ${filePath}`);
  }
  return st;
}

function withAgentsField(manifest, agentsValue) {
  const next = {};
  const hasOwnAgents = Object.prototype.hasOwnProperty.call(manifest, 'agents');
  const hasOwnSkills = Object.prototype.hasOwnProperty.call(manifest, 'skills');
  let inserted = false;

  for (const [key, val] of Object.entries(manifest)) {
    if (key === 'agents') {
      Object.defineProperty(next, 'agents', {
        value: agentsValue,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      inserted = true;
      continue;
    }
    Object.defineProperty(next, key, {
      value: val,
      enumerable: true,
      writable: true,
      configurable: true,
    });
    if (!hasOwnAgents && hasOwnSkills && key === 'skills') {
      Object.defineProperty(next, 'agents', {
        value: agentsValue,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      inserted = true;
    }
  }

  if (!inserted) {
    Object.defineProperty(next, 'agents', {
      value: agentsValue,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return next;
}

function withoutAgentsField(manifest) {
  const next = {};
  for (const [key, val] of Object.entries(manifest)) {
    if (key === 'agents') continue;
    Object.defineProperty(next, key, {
      value: val,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return next;
}

function readInstalledManifests(pluginDir) {
  const manifests = [];

  const rootManifestPath = path.join(pluginDir, 'plugin.json');
  const rootManifestStat = assertRealFileOrMissing(rootManifestPath, 'plugin.json');
  assertNoAncestorSymlinks(rootManifestPath, 'plugin.json');
  if (rootManifestStat) {
    const raw = readRegularFileBounded(rootManifestPath, MAX_MANIFEST_BYTES, 'plugin.json');
    const manifest = parseJsonPlainObject(raw, 'plugin.json');
    manifests.push({ path: rootManifestPath, label: 'plugin.json', manifest });
  }

  const cursorPluginDir = path.join(pluginDir, '.cursor-plugin');
  const cursorDirStat = assertRealDirOrMissing(cursorPluginDir, '.cursor-plugin');
  assertNoAncestorSymlinks(cursorPluginDir, '.cursor-plugin');
  if (cursorDirStat) {
    const cursorManifestPath = path.join(cursorPluginDir, 'plugin.json');
    const cursorManifestStat = assertRealFileOrMissing(
      cursorManifestPath,
      '.cursor-plugin/plugin.json'
    );
    assertNoAncestorSymlinks(cursorManifestPath, '.cursor-plugin/plugin.json');
    if (cursorManifestStat) {
      const raw = readRegularFileBounded(
        cursorManifestPath,
        MAX_MANIFEST_BYTES,
        '.cursor-plugin/plugin.json'
      );
      const manifest = parseJsonPlainObject(raw, '.cursor-plugin/plugin.json');
      manifests.push({
        path: cursorManifestPath,
        label: '.cursor-plugin/plugin.json',
        manifest,
      });
    }
  }

  return manifests;
}

/**
 * Normalizes an Antigravity mode value to `'skills'` (1x) or `'agents'` (4x).
 */
function normalizeAntigravityMode(raw, flagName = '--antigravity-mode', opts = {}) {
  const requireValue = Boolean(opts && opts.requireValue);
  if (raw === undefined || raw === null) {
    if (requireValue) {
      throw new Error(`Invalid ${flagName}: expected skills or agents`);
    }
    return 'skills';
  }

  const normalized = String(raw).trim().toLowerCase();
  if (!normalized) {
    if (requireValue) {
      throw new Error(`Invalid ${flagName}: expected skills or agents`);
    }
    return 'skills';
  }

  if (SKILLS_ALIASES.has(normalized)) return 'skills';
  if (AGENTS_ALIASES.has(normalized)) return 'agents';
  throw new Error(`Invalid ${flagName}: expected skills or agents`);
}

/**
 * Resolves the active Antigravity mode with strict precedence:
 *   CLI `options.antigravityMode` > `env.CREW_ANTIGRAVITY_MODE` > `'skills'`.
 */
function resolveAntigravityMode(options = {}, env = process.env) {
  const opts = options && typeof options === 'object' ? options : {};
  const sourceEnv = env && typeof env === 'object' ? env : {};

  if (
    opts.antigravityMode !== undefined &&
    opts.antigravityMode !== null &&
    String(opts.antigravityMode).trim() !== ''
  ) {
    return normalizeAntigravityMode(opts.antigravityMode, '--antigravity-mode', {
      requireValue: true,
    });
  }

  if (
    sourceEnv.CREW_ANTIGRAVITY_MODE !== undefined &&
    sourceEnv.CREW_ANTIGRAVITY_MODE !== null &&
    String(sourceEnv.CREW_ANTIGRAVITY_MODE).trim() !== ''
  ) {
    return normalizeAntigravityMode(sourceEnv.CREW_ANTIGRAVITY_MODE, 'CREW_ANTIGRAVITY_MODE', {
      requireValue: true,
    });
  }

  return 'skills';
}

function writeFileAtomicSameDir(targetPath, content, label = 'file') {
  writeAtomicNoFollow(targetPath, content, label, 0o600);
}

/**
 * Synchronizes the `"agents"` field in installed `plugin.json` and `.cursor-plugin/plugin.json`
 * so `'skills'` mode never leaves a dangling `"agents": "./agents"` reference and `'agents'` mode
 * losslessly restores it when `agents/` is present on disk.
 */
function syncManifestAgentsField(pluginDir, mode = 'skills') {
  if (typeof pluginDir !== 'string' || !pluginDir.trim() || pluginDir.includes('\0')) {
    throw new Error('Invalid pluginDir: expected non-empty path');
  }

  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const pluginStat = assertRealDirOrMissing(pluginDir, 'pluginDir');
  assertNoAncestorSymlinks(pluginDir, 'pluginDir');
  if (!pluginStat) {
    return { ok: true, mode: normalizedMode, changed: false, updated: [] };
  }

  const manifests = readInstalledManifests(pluginDir);
  const agentsDir = path.join(pluginDir, 'agents');
  const agentsStat = assertRealDirOrMissing(agentsDir, 'agents');
  assertNoAncestorSymlinks(agentsDir, 'agents');
  const hasRealAgentsDir = Boolean(agentsStat && agentsStat.isDirectory());

  let changed = false;
  const updated = [];

  for (const entry of manifests) {
    if (normalizedMode === 'skills') {
      if (Object.prototype.hasOwnProperty.call(entry.manifest, 'agents')) {
        const nextManifest = withoutAgentsField(entry.manifest);
        writeFileAtomicSameDir(
          entry.path,
          `${JSON.stringify(nextManifest, null, 2)}\n`,
          entry.label
        );
        changed = true;
        updated.push(entry.label);
      }
      continue;
    }

    const hasExactAgents =
      Object.prototype.hasOwnProperty.call(entry.manifest, 'agents') &&
      entry.manifest.agents === './agents';
    if (hasRealAgentsDir && !hasExactAgents) {
      const nextManifest = withAgentsField(entry.manifest, './agents');
      writeFileAtomicSameDir(
        entry.path,
        `${JSON.stringify(nextManifest, null, 2)}\n`,
        entry.label
      );
      changed = true;
      updated.push(entry.label);
    }
  }

  return { ok: true, mode: normalizedMode, changed, updated };
}

/**
 * Toggles `agents/` <-> `agents.disabled/` inside an installed Antigravity plugin directory
 * and keeps installed plugin manifests in sync.
 * Fails closed via `fs.lstatSync`, ancestor checks, and recursive tree checks before any mutation.
 */
function applyAntigravityPluginMode(pluginDir, mode = 'skills') {
  if (typeof pluginDir !== 'string' || !pluginDir.trim() || pluginDir.includes('\0')) {
    throw new Error('Invalid pluginDir: expected non-empty path');
  }

  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const pluginStat = assertRealDirOrMissing(pluginDir, 'pluginDir');
  assertNoAncestorSymlinks(pluginDir, 'pluginDir');

  const agentsDir = path.join(pluginDir, 'agents');
  const disabledDir = path.join(pluginDir, 'agents.disabled');

  const agentsStat = assertRealDirOrMissing(agentsDir, 'agents');
  assertNoAncestorSymlinks(agentsDir, 'agents');
  const disabledStat = assertRealDirOrMissing(disabledDir, 'agents.disabled');
  assertNoAncestorSymlinks(disabledDir, 'agents.disabled');

  if (!pluginStat) {
    return { ok: true, mode: normalizedMode, changed: false, exists: false };
  }

  if (agentsStat) {
    assertNoSymlinksInTree(agentsDir, 'agents');
  }
  if (disabledStat) {
    assertNoSymlinksInTree(disabledDir, 'agents.disabled');
  }

  // Validate installed manifests fail-closed before mutating agents/ or agents.disabled/.
  readInstalledManifests(pluginDir);

  let changed = false;

  if (normalizedMode === 'skills') {
    if (agentsStat && agentsStat.isDirectory()) {
      fs.cpSync(agentsDir, disabledDir, { recursive: true, force: true, dereference: false });
      fs.rmSync(agentsDir, { recursive: true, force: true });
      changed = true;
    }
  } else if (disabledStat && disabledStat.isDirectory()) {
    fs.cpSync(disabledDir, agentsDir, { recursive: true, force: false, dereference: false });
    fs.rmSync(disabledDir, { recursive: true, force: true });
    changed = true;
  }

  const manifestSync = syncManifestAgentsField(pluginDir, normalizedMode);
  if (manifestSync.changed) {
    changed = true;
  }

  return { ok: true, mode: normalizedMode, changed, exists: true };
}

function removeFencedRuleBlock(content) {
  const startIdx = content.indexOf(RULE_START_MARKER);
  if (startIdx === -1) return content;
  const endIdx = content.indexOf(RULE_END_MARKER, startIdx);
  if (endIdx === -1) return content;

  const before = content.slice(0, startIdx).replace(/(?<!\n)\n+$/, '');
  const after = content.slice(endIdx + RULE_END_MARKER.length).replace(/^\n+/, '');

  if (!before && !after) return '';
  if (!before) return after;
  if (!after) return `${before}\n`;
  return `${before}\n\n${after}`;
}

function upsertFencedRuleBlock(content) {
  const startIdx = content.indexOf(RULE_START_MARKER);
  if (startIdx !== -1) {
    const endIdx = content.indexOf(RULE_END_MARKER, startIdx);
    if (endIdx !== -1) {
      const before = content.slice(0, startIdx);
      const after = content.slice(endIdx + RULE_END_MARKER.length);
      return `${before}${ANTIGRAVITY_1X_RULE_BLOCK}${after}`;
    }
  }

  if (!content.trim()) {
    return `${ANTIGRAVITY_1X_RULE_BLOCK}\n`;
  }
  return `${content.replace(/(?<!\n)\n+$/, '')}\n\n${ANTIGRAVITY_1X_RULE_BLOCK}\n`;
}

/**
 * Atomically manages the fenced Antigravity 1x skills rule block in `~/.gemini/GEMINI.md`.
 * Refuses ancestor/leaf symlinks on `.gemini` or `GEMINI.md` and enforces bounded reads fail-closed.
 */
function syncAntigravityGlobalRule(home, mode = 'skills') {
  if (typeof home !== 'string' || !home.trim() || home.includes('\0')) {
    throw new Error('Invalid home: expected non-empty path');
  }

  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const geminiDir = path.join(home, '.gemini');
  const geminiMdPath = path.join(geminiDir, 'GEMINI.md');

  const dirStat = assertRealDirOrMissing(geminiDir, '.gemini');
  assertNoAncestorSymlinks(geminiDir, '.gemini');
  const fileStat = assertRealFileOrMissing(geminiMdPath, 'GEMINI.md');
  assertNoAncestorSymlinks(geminiMdPath, 'GEMINI.md');

  if (normalizedMode === 'agents') {
    if (!fileStat) {
      return { ok: true, mode: 'agents', path: geminiMdPath, changed: false };
    }
    const existing = readRegularFileBounded(geminiMdPath, MAX_GEMINI_MD_BYTES, 'GEMINI.md');
    const updated = removeFencedRuleBlock(existing);
    if (updated === existing) {
      return { ok: true, mode: 'agents', path: geminiMdPath, changed: false };
    }
    writeFileAtomicSameDir(geminiMdPath, updated, 'GEMINI.md');
    return { ok: true, mode: 'agents', path: geminiMdPath, changed: true };
  }

  if (!dirStat) {
    fs.mkdirSync(geminiDir, { recursive: true });
  }
  const existing = fileStat
    ? readRegularFileBounded(geminiMdPath, MAX_GEMINI_MD_BYTES, 'GEMINI.md')
    : '';
  const updated = upsertFencedRuleBlock(existing);
  if (updated === existing) {
    return { ok: true, mode: 'skills', path: geminiMdPath, changed: false };
  }
  writeFileAtomicSameDir(geminiMdPath, updated, 'GEMINI.md');
  return { ok: true, mode: 'skills', path: geminiMdPath, changed: true };
}

module.exports = {
  MAX_GEMINI_MD_BYTES,
  MAX_MANIFEST_BYTES,
  RULE_START_MARKER,
  RULE_END_MARKER,
  ANTIGRAVITY_1X_RULE_BLOCK,
  normalizeAntigravityMode,
  resolveAntigravityMode,
  writeFileAtomicSameDir,
  syncManifestAgentsField,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
};
