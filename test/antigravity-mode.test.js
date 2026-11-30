'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const installer = require('../scripts/install-all.js');
const agyMode = require('../scripts/antigravity-mode.js');

function makeTempDir(t, prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeIsolatedEnv(home) {
  return {
    HOME: home,
    USERPROFILE: home,
    PATH: '',
    CREW_CONFIG_DIR: path.join(home, 'crew-config'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    CURSOR_CONFIG_DIR: path.join(home, '.cursor'),
  };
}

test('antigravity-mode CLI parsing and normalizeAntigravityMode accept valid aliases and reject invalid values fail-closed', (t) => {
  assert.equal(typeof installer.normalizeAntigravityMode, 'function');
  assert.equal(typeof installer.resolveAntigravityMode, 'function');
  assert.equal(typeof installer.applyAntigravityPluginMode, 'function');
  assert.equal(typeof installer.syncAntigravityGlobalRule, 'function');

  assert.equal(agyMode.normalizeAntigravityMode(undefined), 'skills');
  assert.equal(agyMode.normalizeAntigravityMode(''), 'skills');
  for (const alias of ['skills', 'skill', '1x', 'off', 'disabled', 'false', '0', 'SKILLS']) {
    assert.equal(agyMode.normalizeAntigravityMode(alias), 'skills', `expected skills for ${alias}`);
  }
  for (const alias of ['agents', 'agent', 'custom', '4x', 'on', 'enabled', 'true', '1', 'AGENTS']) {
    assert.equal(agyMode.normalizeAntigravityMode(alias), 'agents', `expected agents for ${alias}`);
  }

  assert.throws(
    () => agyMode.normalizeAntigravityMode('', '--antigravity-mode', { requireValue: true }),
    /Invalid --antigravity-mode: expected skills or agents/
  );
  assert.throws(
    () => agyMode.normalizeAntigravityMode('bogus', '--antigravity-mode'),
    /Invalid --antigravity-mode: expected skills or agents/
  );

  const defaults = installer.parseCliArgs([]);
  assert.equal(defaults.antigravityMode, undefined);

  assert.equal(installer.parseCliArgs(['--antigravity-skills']).antigravityMode, 'skills');
  assert.equal(installer.parseCliArgs(['--antigravity-agents']).antigravityMode, 'agents');
  assert.equal(installer.parseCliArgs(['--antigravity-mode=agents']).antigravityMode, 'agents');
  assert.equal(installer.parseCliArgs(['--antigravity-mode=1x']).antigravityMode, 'skills');
  assert.equal(installer.parseCliArgs(['--antigravity-mode', '4x']).antigravityMode, 'agents');

  for (const badArgv of [
    ['--antigravity-mode='],
    ['--antigravity-mode=bogus'],
    ['--antigravity-mode'],
    ['--antigravity-mode', '--dry-run'],
  ]) {
    assert.throws(
      () => installer.parseCliArgs(badArgv),
      /Invalid --antigravity-mode: expected skills or agents/,
      `expected failure for ${JSON.stringify(badArgv)}`
    );
  }

  const helpRun = spawnSync(process.execPath, [path.join(ROOT, 'scripts/install-all.js'), '--help'], {
    cwd: ROOT,
    env: makeIsolatedEnv(makeTempDir(t, 'st-agy-help-')),
    encoding: 'utf8',
  });
  assert.equal(helpRun.status, 0);
  assert.match(helpRun.stdout, /--antigravity-mode/);
  assert.match(helpRun.stdout, /--antigravity-skills/);
  assert.match(helpRun.stdout, /--antigravity-agents/);

  const badCliHome = makeTempDir(t, 'st-agy-badcli-');
  const badCliRun = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/install-all.js'), '--dry-run', '--antigravity-mode=invalid'],
    { cwd: ROOT, env: makeIsolatedEnv(badCliHome), encoding: 'utf8' }
  );
  assert.equal(badCliRun.status, 1);
  assert.match(badCliRun.stderr, /Invalid --antigravity-mode/);
});

test('resolveAntigravityMode defaults to skills and honors CLI > CREW_ANTIGRAVITY_MODE > skills precedence', () => {
  assert.equal(agyMode.resolveAntigravityMode({}, {}), 'skills');
  assert.equal(agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: '' }), 'skills');
  assert.equal(agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: 'agents' }), 'agents');
  assert.equal(agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: '4x' }), 'agents');
  assert.equal(
    agyMode.resolveAntigravityMode({ antigravityMode: 'skills' }, { CREW_ANTIGRAVITY_MODE: 'agents' }),
    'skills'
  );
  assert.equal(
    agyMode.resolveAntigravityMode({ antigravityMode: 'custom' }, { CREW_ANTIGRAVITY_MODE: 'skills' }),
    'agents'
  );
  assert.throws(
    () => agyMode.resolveAntigravityMode({}, { CREW_ANTIGRAVITY_MODE: 'nope' }),
    /Invalid CREW_ANTIGRAVITY_MODE: expected skills or agents/
  );
});

test('syncAllHarnesses round-trips Antigravity skills -> agents in isolated HOME without altering other harnesses or repo agents/', (t) => {
  const home = makeTempDir(t, 'st-agy-roundtrip-');
  const env = makeIsolatedEnv(home);

  // Seed Antigravity plugins dir, pre-existing GEMINI.md user rules, and Claude Code dir
  const agyPluginsRoot = path.join(home, '.gemini', 'config', 'plugins');
  const claudeDir = path.join(home, '.claude');
  fs.mkdirSync(agyPluginsRoot, { recursive: true });
  fs.mkdirSync(claudeDir, { recursive: true });

  const geminiMdPath = path.join(home, '.gemini', 'GEMINI.md');
  const preExistingRules = '# Custom User Rules\nDo not delete these lines.\n';
  fs.writeFileSync(geminiMdPath, preExistingRules, 'utf8');

  // 1. Dry-run must have zero side effects and report mode=skills
  const dryReport = installer.syncAllHarnesses({ dryRun: true, autoPull: false, bins: {}, env });
  assert.equal(dryReport.antigravityMode, 'skills');
  const dryAgy = dryReport.results.find((r) => r.harness === 'Antigravity CLI');
  assert.equal(dryAgy.detected, true);
  assert.match(dryAgy.action, /mode=skills/);
  assert.equal(fs.readFileSync(geminiMdPath, 'utf8'), preExistingRules);
  assert.equal(fs.existsSync(path.join(agyPluginsRoot, 'storyteller')), false);
  assert.ok(installer.formatSyncReport(dryReport).includes('Antigravity Mode'));

  // 2. Real sync in default 'skills' mode
  const skillsReport = installer.syncAllHarnesses({ dryRun: false, autoPull: false, bins: {}, env });
  assert.equal(skillsReport.antigravityMode, 'skills');
  const agyResultSkills = skillsReport.results.find((r) => r.harness === 'Antigravity CLI');
  assert.equal(agyResultSkills.detected, true);
  assert.match(agyResultSkills.action, /mode=skills/);

  const agyPluginDir = path.join(agyPluginsRoot, 'storyteller');
  const agyAgentsDir = path.join(agyPluginDir, 'agents');
  const agyDisabledDir = path.join(agyPluginDir, 'agents.disabled');
  assert.equal(fs.existsSync(agyAgentsDir), false, 'skills mode must remove installed Antigravity agents/');
  assert.equal(fs.existsSync(agyDisabledDir), true, 'skills mode must create agents.disabled/');
  assert.equal(fs.existsSync(path.join(agyDisabledDir, 'storyteller.md')), true);
  assert.equal(fs.existsSync(path.join(agyDisabledDir, 'storyteller-auditor.md')), true);

  // GEMINI.md has fenced 1x rule block AND preserves existing content
  const geminiAfterSkills = fs.readFileSync(geminiMdPath, 'utf8');
  assert.ok(geminiAfterSkills.includes(agyMode.RULE_START_MARKER));
  assert.ok(geminiAfterSkills.includes(agyMode.RULE_END_MARKER));
  assert.ok(geminiAfterSkills.includes('Do not delete these lines.'));

  // Repo agents/*.md and Claude Code plugin agents/ remain completely intact
  assert.equal(fs.existsSync(path.join(ROOT, 'agents', 'storyteller.md')), true);
  assert.equal(fs.existsSync(path.join(ROOT, 'agents', 'storyteller-auditor.md')), true);
  const claudeCacheAgents = path.join(
    claudeDir,
    'plugins',
    'cache',
    'storyteller',
    'storyteller',
    skillsReport.version,
    'agents'
  );
  assert.equal(fs.existsSync(path.join(claudeCacheAgents, 'storyteller.md')), true);

  // 3. Round-trip back to 'agents' mode
  const agentsReport = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    bins: {},
    antigravityMode: 'agents',
    env,
  });
  assert.equal(agentsReport.antigravityMode, 'agents');
  const agyResultAgents = agentsReport.results.find((r) => r.harness === 'Antigravity CLI');
  assert.match(agyResultAgents.action, /mode=agents/);

  assert.equal(fs.existsSync(agyAgentsDir), true, 'agents mode must restore agents/');
  assert.equal(fs.existsSync(agyDisabledDir), false, 'agents mode must remove agents.disabled/');
  assert.equal(fs.existsSync(path.join(agyAgentsDir, 'storyteller.md')), true);
  assert.equal(fs.existsSync(path.join(agyAgentsDir, 'storyteller-auditor.md')), true);

  const geminiAfterAgents = fs.readFileSync(geminiMdPath, 'utf8');
  assert.equal(geminiAfterAgents.includes(agyMode.RULE_START_MARKER), false);
  assert.equal(geminiAfterAgents.includes(agyMode.RULE_END_MARKER), false);
  assert.equal(geminiAfterAgents, preExistingRules);

  // 4. When Antigravity is NOT installed (or plugin dir wasn't created), syncAntigravityGlobalRule must NOT touch GEMINI.md
  const noAgyHome = makeTempDir(t, 'st-no-agy-');
  const noAgyEnv = makeIsolatedEnv(noAgyHome);
  const noAgyReport = installer.syncAllHarnesses({ dryRun: false, autoPull: false, bins: {}, env: noAgyEnv });
  const noAgyResult = noAgyReport.results.find((r) => r.harness === 'Antigravity CLI');
  assert.equal(noAgyResult.detected, false);
  assert.equal(fs.existsSync(path.join(noAgyHome, '.gemini', 'GEMINI.md')), false);

  // Even when agy binary is present on PATH, if plugin dir does not exist after install, GEMINI.md is not touched
  const stubDir = makeTempDir(t, 'st-agy-stub-');
  const isWin = process.platform === 'win32';
  const stubAgy = path.join(stubDir, isWin ? 'agy.cmd' : 'agy');
  fs.writeFileSync(stubAgy, isWin ? '@echo off\r\nexit /b 1\r\n' : '#!/bin/sh\nexit 1\n', 'utf8');
  if (!isWin) fs.chmodSync(stubAgy, 0o755);
  const failedAgyReport = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    bins: { agy: stubAgy },
    env: noAgyEnv,
  });
  assert.equal(failedAgyReport.results.find((r) => r.harness === 'Antigravity CLI').detected, true);
  assert.equal(fs.existsSync(path.join(noAgyHome, '.gemini', 'GEMINI.md')), false);
});

test('antigravity-mode rejects symlinks on pluginDir, agents, agents.disabled, .gemini, and GEMINI.md fail-closed', (t) => {
  const base = makeTempDir(t, 'st-agy-symlink-');
  const decoyDir = path.join(base, 'decoy-dir');
  const decoyFile = path.join(base, 'decoy-file.md');
  fs.mkdirSync(decoyDir, { recursive: true });
  fs.writeFileSync(path.join(decoyDir, 'keep.txt'), 'untouched', 'utf8');
  fs.writeFileSync(decoyFile, 'decoy-content\n', 'utf8');

  // 1. Symlinked agents directory
  const pluginWithSymAgents = path.join(base, 'plugin-sym-agents');
  fs.mkdirSync(pluginWithSymAgents, { recursive: true });
  fs.symlinkSync(decoyDir, path.join(pluginWithSymAgents, 'agents'), 'dir');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(pluginWithSymAgents, 'skills'),
    /Refused symlink agents/
  );
  assert.equal(fs.readFileSync(path.join(decoyDir, 'keep.txt'), 'utf8'), 'untouched');

  // 2. Symlinked agents.disabled directory
  const pluginWithSymDisabled = path.join(base, 'plugin-sym-disabled');
  fs.mkdirSync(pluginWithSymDisabled, { recursive: true });
  fs.symlinkSync(decoyDir, path.join(pluginWithSymDisabled, 'agents.disabled'), 'dir');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(pluginWithSymDisabled, 'agents'),
    /Refused symlink agents\.disabled/
  );

  // 3. Symlinked pluginDir
  const symPluginDir = path.join(base, 'plugin-sym-root');
  fs.symlinkSync(decoyDir, symPluginDir, 'dir');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(symPluginDir, 'skills'),
    /Refused symlink pluginDir/
  );

  // 4. Symlinked GEMINI.md
  const homeSymGeminiMd = path.join(base, 'home-sym-md');
  fs.mkdirSync(path.join(homeSymGeminiMd, '.gemini'), { recursive: true });
  fs.symlinkSync(decoyFile, path.join(homeSymGeminiMd, '.gemini', 'GEMINI.md'), 'file');
  assert.throws(
    () => agyMode.syncAntigravityGlobalRule(homeSymGeminiMd, 'skills'),
    /Refused symlink GEMINI\.md/
  );
  assert.equal(fs.readFileSync(decoyFile, 'utf8'), 'decoy-content\n');

  // 5. Symlinked .gemini directory
  const homeSymGeminiDir = path.join(base, 'home-sym-dir');
  fs.mkdirSync(homeSymGeminiDir, { recursive: true });
  fs.symlinkSync(decoyDir, path.join(homeSymGeminiDir, '.gemini'), 'dir');
  assert.throws(
    () => agyMode.syncAntigravityGlobalRule(homeSymGeminiDir, 'skills'),
    /Refused symlink \.gemini/
  );
});
