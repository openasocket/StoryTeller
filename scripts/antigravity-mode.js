'use strict';

// Reversible Antigravity CLI 1x-skills / 4x-agents mode helper (scripts/antigravity-mode.js).
// Zero external dependencies, fail-closed symlink checks, and atomic GEMINI.md fenced-block updates.
// Keeps repo-root `agents/*.md` untouched and only toggles the Antigravity plugin install copy.

const fs = require('fs');
const path = require('path');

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

/**
 * Toggles `agents/` <-> `agents.disabled/` inside an installed Antigravity plugin directory.
 * Fails closed via `fs.lstatSync` if `pluginDir`, `agents`, or `agents.disabled` is a symlink.
 */
function applyAntigravityPluginMode(pluginDir, mode = 'skills') {
  if (typeof pluginDir !== 'string' || !pluginDir.trim()) {
    throw new Error('Invalid pluginDir: expected non-empty path');
  }

  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const pluginStat = assertRealDirOrMissing(pluginDir, 'pluginDir');

  const agentsDir = path.join(pluginDir, 'agents');
  const disabledDir = path.join(pluginDir, 'agents.disabled');

  const agentsStat = assertRealDirOrMissing(agentsDir, 'agents');
  const disabledStat = assertRealDirOrMissing(disabledDir, 'agents.disabled');

  if (!pluginStat) {
    return { ok: true, mode: normalizedMode, changed: false, exists: false };
  }

  if (normalizedMode === 'skills') {
    if (agentsStat && agentsStat.isDirectory()) {
      fs.cpSync(agentsDir, disabledDir, { recursive: true, force: true, dereference: false });
      fs.rmSync(agentsDir, { recursive: true, force: true });
      return { ok: true, mode: 'skills', changed: true, exists: true };
    }
    return { ok: true, mode: 'skills', changed: false, exists: true };
  }

  if (disabledStat && disabledStat.isDirectory()) {
    fs.cpSync(disabledDir, agentsDir, { recursive: true, force: false, dereference: false });
    fs.rmSync(disabledDir, { recursive: true, force: true });
    return { ok: true, mode: 'agents', changed: true, exists: true };
  }

  return { ok: true, mode: 'agents', changed: false, exists: true };
}

function writeFileAtomicSameDir(targetPath, content) {
  const dir = path.dirname(targetPath);
  const base = path.basename(targetPath);
  const tmpPath = path.join(
    dir,
    `.${base}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}`
  );
  try {
    fs.writeFileSync(tmpPath, content, 'utf8');
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

function removeFencedRuleBlock(content) {
  const startIdx = content.indexOf(RULE_START_MARKER);
  if (startIdx === -1) return content;
  const endIdx = content.indexOf(RULE_END_MARKER, startIdx);
  if (endIdx === -1) return content;

  const before = content.slice(0, startIdx).replace(/\n+$/, '');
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
  return `${content.replace(/\n+$/, '')}\n\n${ANTIGRAVITY_1X_RULE_BLOCK}\n`;
}

/**
 * Atomically manages the fenced Antigravity 1x skills rule block in `~/.gemini/GEMINI.md`.
 * Refuses symlinks on `.gemini` or `GEMINI.md` fail-closed.
 */
function syncAntigravityGlobalRule(home, mode = 'skills') {
  if (typeof home !== 'string' || !home.trim()) {
    throw new Error('Invalid home: expected non-empty path');
  }

  const normalizedMode = normalizeAntigravityMode(mode, 'mode');
  const geminiDir = path.join(home, '.gemini');
  const geminiMdPath = path.join(geminiDir, 'GEMINI.md');

  const dirStat = assertRealDirOrMissing(geminiDir, '.gemini');
  const fileStat = assertRealFileOrMissing(geminiMdPath, 'GEMINI.md');

  if (normalizedMode === 'agents') {
    if (!fileStat) {
      return { ok: true, mode: 'agents', path: geminiMdPath, changed: false };
    }
    const existing = fs.readFileSync(geminiMdPath, 'utf8');
    const updated = removeFencedRuleBlock(existing);
    if (updated === existing) {
      return { ok: true, mode: 'agents', path: geminiMdPath, changed: false };
    }
    writeFileAtomicSameDir(geminiMdPath, updated);
    return { ok: true, mode: 'agents', path: geminiMdPath, changed: true };
  }

  if (!dirStat) {
    fs.mkdirSync(geminiDir, { recursive: true });
  }
  const existing = fileStat ? fs.readFileSync(geminiMdPath, 'utf8') : '';
  const updated = upsertFencedRuleBlock(existing);
  if (updated === existing) {
    return { ok: true, mode: 'skills', path: geminiMdPath, changed: false };
  }
  writeFileAtomicSameDir(geminiMdPath, updated);
  return { ok: true, mode: 'skills', path: geminiMdPath, changed: true };
}

module.exports = {
  RULE_START_MARKER,
  RULE_END_MARKER,
  ANTIGRAVITY_1X_RULE_BLOCK,
  normalizeAntigravityMode,
  resolveAntigravityMode,
  applyAntigravityPluginMode,
  syncAntigravityGlobalRule,
};
