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

  // Installed Antigravity manifests drop "agents" in skills mode while repo manifests remain intact
  const installedRootManifestSkills = JSON.parse(
    fs.readFileSync(path.join(agyPluginDir, 'plugin.json'), 'utf8')
  );
  const installedCursorManifestSkills = JSON.parse(
    fs.readFileSync(path.join(agyPluginDir, '.cursor-plugin', 'plugin.json'), 'utf8')
  );
  assert.equal(Object.prototype.hasOwnProperty.call(installedRootManifestSkills, 'agents'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(installedCursorManifestSkills, 'agents'), false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8')).agents, './agents');
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(ROOT, '.cursor-plugin', 'plugin.json'), 'utf8')).agents,
    './agents'
  );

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
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(agyPluginDir, 'plugin.json'), 'utf8')).agents,
    './agents'
  );
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(agyPluginDir, '.cursor-plugin', 'plugin.json'), 'utf8')).agents,
    './agents'
  );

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

test('antigravity-mode round-trips installed manifest agents field losslessly, idempotently, and handles missing/stale states', (t) => {
  const base = makeTempDir(t, 'st-agy-manifest-');
  const pluginDir = path.join(base, 'storyteller');
  const agentsDir = path.join(pluginDir, 'agents');
  const cursorDir = path.join(pluginDir, '.cursor-plugin');
  fs.mkdirSync(agentsDir, { recursive: true });
  fs.mkdirSync(cursorDir, { recursive: true });
  fs.writeFileSync(path.join(agentsDir, 'storyteller.md'), '# storyteller\n', 'utf8');

  const initialRootManifest = {
    name: 'storyteller',
    version: '0.1.5',
    description: 'Strategic marketing persona',
    skills: './skills',
    agents: './agents',
  };
  const initialCursorManifest = {
    name: 'storyteller',
    displayName: 'StoryTeller',
    version: '0.1.5',
    rules: './rules',
    skills: './skills',
    agents: './agents',
    hooks: './hooks/cursor-hooks.json',
  };

  const rootManifestPath = path.join(pluginDir, 'plugin.json');
  const cursorManifestPath = path.join(cursorDir, 'plugin.json');
  const initialRootText = `${JSON.stringify(initialRootManifest, null, 2)}\n`;
  const initialCursorText = `${JSON.stringify(initialCursorManifest, null, 2)}\n`;
  fs.writeFileSync(rootManifestPath, initialRootText, 'utf8');
  fs.writeFileSync(cursorManifestPath, initialCursorText, 'utf8');

  const repoRootManifestBefore = fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8');
  const repoCursorManifestBefore = fs.readFileSync(
    path.join(ROOT, '.cursor-plugin', 'plugin.json'),
    'utf8'
  );

  // 1. Switch to skills mode: strips "agents" from both installed manifests while preserving all other fields
  const toSkills = agyMode.applyAntigravityPluginMode(pluginDir, 'skills');
  assert.deepEqual(toSkills, { ok: true, mode: 'skills', changed: true, exists: true });

  const rootAfterSkills = JSON.parse(fs.readFileSync(rootManifestPath, 'utf8'));
  const cursorAfterSkills = JSON.parse(fs.readFileSync(cursorManifestPath, 'utf8'));
  assert.equal(Object.prototype.hasOwnProperty.call(rootAfterSkills, 'agents'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(cursorAfterSkills, 'agents'), false);
  assert.deepEqual(rootAfterSkills, {
    name: 'storyteller',
    version: '0.1.5',
    description: 'Strategic marketing persona',
    skills: './skills',
  });
  assert.deepEqual(cursorAfterSkills, {
    name: 'storyteller',
    displayName: 'StoryTeller',
    version: '0.1.5',
    rules: './rules',
    skills: './skills',
    hooks: './hooks/cursor-hooks.json',
  });

  // Repo manifests are completely untouched
  assert.equal(fs.readFileSync(path.join(ROOT, 'plugin.json'), 'utf8'), repoRootManifestBefore);
  assert.equal(
    fs.readFileSync(path.join(ROOT, '.cursor-plugin', 'plugin.json'), 'utf8'),
    repoCursorManifestBefore
  );

  // 2. Repeated skills call is idempotent
  const repeatSkills = agyMode.applyAntigravityPluginMode(pluginDir, 'skills');
  assert.deepEqual(repeatSkills, { ok: true, mode: 'skills', changed: false, exists: true });

  // 3. Switch back to agents mode: restores "agents": "./agents" losslessly (including key order after "skills")
  const toAgents = agyMode.applyAntigravityPluginMode(pluginDir, 'agents');
  assert.deepEqual(toAgents, { ok: true, mode: 'agents', changed: true, exists: true });
  assert.equal(fs.readFileSync(rootManifestPath, 'utf8'), initialRootText);
  assert.equal(fs.readFileSync(cursorManifestPath, 'utf8'), initialCursorText);
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(cursorManifestPath, 'utf8'))), [
    'name',
    'displayName',
    'version',
    'rules',
    'skills',
    'agents',
    'hooks',
  ]);

  // 4. Repeated agents call is idempotent
  const repeatAgents = agyMode.applyAntigravityPluginMode(pluginDir, 'agents');
  assert.deepEqual(repeatAgents, { ok: true, mode: 'agents', changed: false, exists: true });

  // 5. Switch back to skills again (full skills -> agents -> skills cycle)
  const backToSkills = agyMode.applyAntigravityPluginMode(pluginDir, 'skills');
  assert.deepEqual(backToSkills, { ok: true, mode: 'skills', changed: true, exists: true });
  assert.equal(
    Object.prototype.hasOwnProperty.call(JSON.parse(fs.readFileSync(rootManifestPath, 'utf8')), 'agents'),
    false
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(JSON.parse(fs.readFileSync(cursorManifestPath, 'utf8')), 'agents'),
    false
  );

  // 6. Already-disabled agents.disabled/ still cleans up stale "agents" in manifests
  const stalePluginDir = path.join(base, 'stale-plugin');
  fs.mkdirSync(path.join(stalePluginDir, 'agents.disabled'), { recursive: true });
  fs.mkdirSync(path.join(stalePluginDir, '.cursor-plugin'), { recursive: true });
  fs.writeFileSync(
    path.join(stalePluginDir, 'agents.disabled', 'storyteller.md'),
    '# storyteller\n',
    'utf8'
  );
  fs.writeFileSync(path.join(stalePluginDir, 'plugin.json'), initialRootText, 'utf8');
  fs.writeFileSync(
    path.join(stalePluginDir, '.cursor-plugin', 'plugin.json'),
    initialCursorText,
    'utf8'
  );
  const cleanedStale = agyMode.applyAntigravityPluginMode(stalePluginDir, 'skills');
  assert.deepEqual(cleanedStale, { ok: true, mode: 'skills', changed: true, exists: true });
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      JSON.parse(fs.readFileSync(path.join(stalePluginDir, 'plugin.json'), 'utf8')),
      'agents'
    ),
    false
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      JSON.parse(fs.readFileSync(path.join(stalePluginDir, '.cursor-plugin', 'plugin.json'), 'utf8')),
      'agents'
    ),
    false
  );
  const cleanedStaleAgain = agyMode.applyAntigravityPluginMode(stalePluginDir, 'skills');
  assert.deepEqual(cleanedStaleAgain, { ok: true, mode: 'skills', changed: false, exists: true });

  // 7. Missing manifests are skipped cleanly; agents mode without agents/ does not add dangling "agents"
  const noManifestPluginDir = path.join(base, 'no-manifests');
  fs.mkdirSync(path.join(noManifestPluginDir, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(noManifestPluginDir, 'agents', 'a.md'), '# a\n', 'utf8');
  assert.deepEqual(agyMode.applyAntigravityPluginMode(noManifestPluginDir, 'skills'), {
    ok: true,
    mode: 'skills',
    changed: true,
    exists: true,
  });
  assert.deepEqual(agyMode.applyAntigravityPluginMode(noManifestPluginDir, 'agents'), {
    ok: true,
    mode: 'agents',
    changed: true,
    exists: true,
  });

  const noAgentsPluginDir = path.join(base, 'no-agents-dir');
  fs.mkdirSync(noAgentsPluginDir, { recursive: true });
  fs.writeFileSync(
    path.join(noAgentsPluginDir, 'plugin.json'),
    `${JSON.stringify({ name: 'storyteller', skills: './skills' }, null, 2)}\n`,
    'utf8'
  );
  const noAgentsRes = agyMode.applyAntigravityPluginMode(noAgentsPluginDir, 'agents');
  assert.deepEqual(noAgentsRes, { ok: true, mode: 'agents', changed: false, exists: true });
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      JSON.parse(fs.readFileSync(path.join(noAgentsPluginDir, 'plugin.json'), 'utf8')),
      'agents'
    ),
    false
  );
});

test('antigravity-mode rejects nested symlinks inside agents/ and agents.disabled/ and ancestor symlinks fail-closed', (t) => {
  const base = makeTempDir(t, 'st-agy-nested-sym-');
  const decoyDir = path.join(base, 'decoy-dir');
  const decoyFile = path.join(base, 'decoy-file.md');
  fs.mkdirSync(decoyDir, { recursive: true });
  fs.writeFileSync(path.join(decoyDir, 'keep.txt'), 'untouched', 'utf8');
  fs.writeFileSync(decoyFile, 'secret\n', 'utf8');

  // 1. Nested file symlink inside agents/
  const pluginNestedAgents = path.join(base, 'plugin-nested-agents');
  fs.mkdirSync(path.join(pluginNestedAgents, 'agents', 'sub'), { recursive: true });
  fs.symlinkSync(decoyFile, path.join(pluginNestedAgents, 'agents', 'sub', 'evil.md'), 'file');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(pluginNestedAgents, 'skills'),
    /Refusing nested symlink in agents/
  );
  assert.equal(fs.existsSync(path.join(pluginNestedAgents, 'agents.disabled')), false);
  assert.equal(fs.readFileSync(decoyFile, 'utf8'), 'secret\n');

  // 2. Nested directory symlink inside agents.disabled/
  const pluginNestedDisabled = path.join(base, 'plugin-nested-disabled');
  fs.mkdirSync(path.join(pluginNestedDisabled, 'agents.disabled'), { recursive: true });
  fs.symlinkSync(decoyDir, path.join(pluginNestedDisabled, 'agents.disabled', 'sub'), 'dir');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(pluginNestedDisabled, 'agents'),
    /Refusing nested symlink in agents\.disabled/
  );
  assert.equal(fs.existsSync(path.join(pluginNestedDisabled, 'agents')), false);
  assert.equal(fs.readFileSync(path.join(decoyDir, 'keep.txt'), 'utf8'), 'untouched');

  // 3. Ancestor symlink above pluginDir
  const realParent = path.join(base, 'real-parent');
  fs.mkdirSync(path.join(realParent, 'storyteller', 'agents'), { recursive: true });
  const symParent = path.join(base, 'sym-parent');
  fs.symlinkSync(realParent, symParent, 'dir');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(path.join(symParent, 'storyteller'), 'skills'),
    /Refusing symlink at pluginDir/
  );
  assert.equal(fs.existsSync(path.join(realParent, 'storyteller', 'agents')), true);

  // 4. Ancestor symlink above home for syncAntigravityGlobalRule
  const realHome = path.join(base, 'real-home');
  fs.mkdirSync(realHome, { recursive: true });
  const symHome = path.join(base, 'sym-home');
  fs.symlinkSync(realHome, symHome, 'dir');
  assert.throws(
    () => agyMode.syncAntigravityGlobalRule(symHome, 'skills'),
    /Refusing symlink at \.gemini/
  );
  assert.equal(fs.existsSync(path.join(realHome, '.gemini')), false);
});

test('antigravity-mode rejects symlinked plugin.json, .cursor-plugin/, and .cursor-plugin/plugin.json fail-closed', (t) => {
  const base = makeTempDir(t, 'st-agy-sym-manifest-');
  const decoyDir = path.join(base, 'decoy-dir');
  const decoyFile = path.join(base, 'decoy-manifest.json');
  fs.mkdirSync(decoyDir, { recursive: true });
  fs.writeFileSync(
    decoyFile,
    `${JSON.stringify({ name: 'decoy', agents: './agents' }, null, 2)}\n`,
    'utf8'
  );

  // 1. Symlinked plugin.json
  const p1 = path.join(base, 'p-sym-root-manifest');
  fs.mkdirSync(path.join(p1, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(p1, 'agents', 'a.md'), '# a\n', 'utf8');
  fs.symlinkSync(decoyFile, path.join(p1, 'plugin.json'), 'file');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(p1, 'skills'),
    /Refused symlink plugin\.json/
  );
  assert.equal(fs.existsSync(path.join(p1, 'agents')), true, 'must fail closed before moving agents/');
  assert.equal(JSON.parse(fs.readFileSync(decoyFile, 'utf8')).agents, './agents');

  // 2. Symlinked .cursor-plugin/
  const p2 = path.join(base, 'p-sym-cursor-dir');
  fs.mkdirSync(path.join(p2, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(p2, 'agents', 'a.md'), '# a\n', 'utf8');
  fs.symlinkSync(decoyDir, path.join(p2, '.cursor-plugin'), 'dir');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(p2, 'skills'),
    /Refused symlink \.cursor-plugin/
  );
  assert.equal(fs.existsSync(path.join(p2, 'agents')), true, 'must fail closed before moving agents/');

  // 3. Symlinked .cursor-plugin/plugin.json
  const p3 = path.join(base, 'p-sym-cursor-manifest');
  fs.mkdirSync(path.join(p3, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(p3, '.cursor-plugin'), { recursive: true });
  fs.writeFileSync(path.join(p3, 'agents', 'a.md'), '# a\n', 'utf8');
  fs.symlinkSync(decoyFile, path.join(p3, '.cursor-plugin', 'plugin.json'), 'file');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(p3, 'skills'),
    /Refused symlink \.cursor-plugin\/plugin\.json/
  );
  assert.equal(fs.existsSync(path.join(p3, 'agents')), true, 'must fail closed before moving agents/');
  assert.equal(JSON.parse(fs.readFileSync(decoyFile, 'utf8')).agents, './agents');
});

test('antigravity-mode rejects oversized GEMINI.md and oversized, malformed, or non-object plugin.json fail-closed', (t) => {
  const base = makeTempDir(t, 'st-agy-bounds-');

  // 1. Oversized GEMINI.md (> MAX_GEMINI_MD_BYTES)
  const home = path.join(base, 'home-big-gemini');
  const geminiDir = path.join(home, '.gemini');
  const geminiMd = path.join(geminiDir, 'GEMINI.md');
  fs.mkdirSync(geminiDir, { recursive: true });
  const oversizedGemini = 'a'.repeat(agyMode.MAX_GEMINI_MD_BYTES + 1);
  fs.writeFileSync(geminiMd, oversizedGemini, 'utf8');

  assert.throws(
    () => agyMode.syncAntigravityGlobalRule(home, 'skills'),
    /Invalid GEMINI\.md: size .* exceeds/
  );
  assert.throws(
    () => agyMode.syncAntigravityGlobalRule(home, 'agents'),
    /Invalid GEMINI\.md: size .* exceeds/
  );
  assert.equal(fs.statSync(geminiMd).size, agyMode.MAX_GEMINI_MD_BYTES + 1);

  // 2. Oversized plugin.json (> MAX_MANIFEST_BYTES)
  const pOversized = path.join(base, 'p-oversized-manifest');
  fs.mkdirSync(path.join(pOversized, 'agents'), { recursive: true });
  fs.writeFileSync(
    path.join(pOversized, 'plugin.json'),
    `{"pad":"${'x'.repeat(agyMode.MAX_MANIFEST_BYTES + 16)}"}\n`,
    'utf8'
  );
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(pOversized, 'skills'),
    /Invalid plugin\.json: size .* exceeds/
  );
  assert.equal(fs.existsSync(path.join(pOversized, 'agents')), true);

  // 3. Non-object JSON array in plugin.json
  const pArray = path.join(base, 'p-array-manifest');
  fs.mkdirSync(path.join(pArray, 'agents'), { recursive: true });
  fs.writeFileSync(path.join(pArray, 'plugin.json'), '["not", "an", "object"]\n', 'utf8');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(pArray, 'skills'),
    /Invalid plugin\.json: expected top-level JSON object/
  );
  assert.equal(fs.existsSync(path.join(pArray, 'agents')), true);

  // 4. Malformed JSON in .cursor-plugin/plugin.json
  const pMalformed = path.join(base, 'p-malformed-cursor-manifest');
  fs.mkdirSync(path.join(pMalformed, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(pMalformed, '.cursor-plugin'), { recursive: true });
  fs.writeFileSync(path.join(pMalformed, '.cursor-plugin', 'plugin.json'), '{broken json', 'utf8');
  assert.throws(
    () => agyMode.applyAntigravityPluginMode(pMalformed, 'skills'),
    /Invalid \.cursor-plugin\/plugin\.json: malformed JSON/
  );
  assert.equal(fs.existsSync(path.join(pMalformed, 'agents')), true);
});

test('antigravity-mode atomic writes leave zero .tmp files on success and on error', (t) => {
  const base = makeTempDir(t, 'st-agy-atomic-');
  const home = path.join(base, 'home');
  const pluginDir = path.join(base, 'plugin');
  fs.mkdirSync(path.join(pluginDir, 'agents'), { recursive: true });
  fs.mkdirSync(path.join(pluginDir, '.cursor-plugin'), { recursive: true });
  fs.writeFileSync(path.join(pluginDir, 'agents', 'a.md'), '# a\n', 'utf8');
  fs.writeFileSync(
    path.join(pluginDir, 'plugin.json'),
    `${JSON.stringify({ name: 'storyteller', skills: './skills', agents: './agents' }, null, 2)}\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(pluginDir, '.cursor-plugin', 'plugin.json'),
    `${JSON.stringify({ name: 'storyteller', skills: './skills', agents: './agents' }, null, 2)}\n`,
    'utf8'
  );

  // Success path: both global rule and plugin manifests
  agyMode.syncAntigravityGlobalRule(home, 'skills');
  agyMode.syncAntigravityGlobalRule(home, 'agents');
  agyMode.applyAntigravityPluginMode(pluginDir, 'skills');
  agyMode.applyAntigravityPluginMode(pluginDir, 'agents');

  for (const dir of [path.join(home, '.gemini'), pluginDir, path.join(pluginDir, '.cursor-plugin')]) {
    const tmpEntries = fs.readdirSync(dir).filter((name) => name.includes('.tmp'));
    assert.deepEqual(tmpEntries, [], `unexpected .tmp files left in ${dir}: ${tmpEntries.join(', ')}`);
  }

  // Error path: renaming a temp file over an existing directory fails deterministically
  // and must clean up the created .tmp file in the catch block
  const errParent = path.join(base, 'atomic-err-parent');
  const targetIsDir = path.join(errParent, 'target-dir');
  fs.mkdirSync(targetIsDir, { recursive: true });

  assert.throws(() => agyMode.writeFileAtomicSameDir(targetIsDir, 'payload\n', 'target-dir'));
  const leftoverTmp = fs.readdirSync(errParent).filter((name) => name.includes('.tmp'));
  assert.deepEqual(leftoverTmp, [], `leftover .tmp files after error: ${leftoverTmp.join(', ')}`);
});
