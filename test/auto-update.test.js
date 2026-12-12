'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const {
  PERSONA_ID,
  DEFAULT_INTERVAL_HOURS,
  MIN_INTERVAL_HOURS,
  MAX_INTERVAL_HOURS,
  MAX_GITHUB_RESPONSE_BYTES,
  LOCK_STALE_MS,
  MAX_AUTO_UPDATE_CLI_BYTES,
  HARDENED_GIT_FLAGS,
  GITHUB_LATEST_RELEASE_URL,
  normalizeSemver,
  compareSemver,
  parseIntervalHours,
  isEnclaveOrNoNetwork,
  isRunningInCliHarness,
  resolveAutoUpdatePaths,
  checkFlashmobDeferral,
  readAutoUpdateState,
  writeAutoUpdateState,
  updateAutoUpdateConfig,
  isUpdateCheckDue,
  tryAcquireUpdateLock,
  fetchJsonHttps,
  fetchLatestReleaseVersion,
  applyStorytellerUpdate,
  checkAndMaybeAutoUpdate,
  maybeSpawnBackgroundUpdateCheck,
  getAutoUpdateStatusSummary,
  runCli,
} = require('../lib/auto-update');

const REPO_ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix = 'st-auto-upd-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createCleanEnv(cfgDir, extra = {}) {
  const base = { ...process.env };
  for (const key of [
    'CREW_HARNESS',
    'CREW_APP',
    'CREW_ACTIVE_PERSONA',
    'CREW_SOLO_PERSONA',
    'CREW_ENABLED',
    'CREW_EAGER_LOAD',
    'CREW_ENCLAVE',
    'CREW_NO_NETWORK',
    'CREW_OFFLINE',
    'CREW_AUTO_UPDATE',
    'CREW_AUTO_UPDATE_PERSONAS',
    'CREW_AUTO_UPDATE_ALLOW_IN_TEST',
    'STORYTELLER_AUTO_UPDATE',
    'STORYTELLER_LEVEL',
    'CLAUDE_PLUGIN_ROOT',
    'CLAUDECODE',
    'CLAUDE_CODE_ENTRYPOINT',
    'CODEX_THREAD_ID',
    'CODEX_SANDBOX',
    'CODEX_CI',
    'ANTIGRAVITY_CLI',
    'AGY_SESSION_ID',
    'ANTIGRAVITY_SESSION_ID',
    'ANTIGRAVITY_CONVERSATION_ID',
    'ANTIGRAVITY_AGENT',
    'AGY_CONFIG_DIR',
    'GROK_SESSION_ID',
    'GROK_HOOK_EVENT',
    'GROK_WORKSPACE_ROOT',
    'GROK_LEADER_SOCKET',
    'CURSOR_PLUGIN_ROOT',
    'CURSOR_AGENT',
    'CURSOR_TRACE_ID',
    'GEMINI_CLI',
    'GEMINI_EXTENSION_DIR',
    'COPILOT_CLI',
    'GITHUB_COPILOT_CLI',
    'OPENCODE',
    'OPENCODE_SESSION_ID',
    'PI_CODING_AGENT',
    'OMP_SESSION_ID',
  ]) {
    delete base[key];
  }
  return { ...base, CREW_CONFIG_DIR: cfgDir, ...extra };
}

function writeFlashmobPresence(cfgDir, autoUpdateCfg = undefined) {
  const personasDir = path.join(cfgDir, 'registry', 'personas');
  fs.mkdirSync(personasDir, { recursive: true });
  fs.writeFileSync(
    path.join(personasDir, 'flashmob.json'),
    JSON.stringify({ id: 'flashmob', version: '0.8.9' }) + '\n',
    'utf8'
  );
  if (autoUpdateCfg !== undefined) {
    fs.writeFileSync(
      path.join(cfgDir, 'auto-update.json'),
      JSON.stringify(autoUpdateCfg, null, 2) + '\n',
      'utf8'
    );
  }
}

test('1. semver comparison, 24-hour default interval validation, and daily due-time math', () => {
  assert.equal(PERSONA_ID, 'storyteller');
  assert.equal(DEFAULT_INTERVAL_HOURS, 24);
  assert.equal(MIN_INTERVAL_HOURS, 1);
  assert.equal(MAX_INTERVAL_HOURS, 168);
  assert.equal(GITHUB_LATEST_RELEASE_URL, 'https://api.github.com/repos/openasocket/StoryTeller/releases/latest');

  assert.equal(normalizeSemver('v0.2.4'), '0.2.4');
  assert.equal(normalizeSemver('0.2.3'), '0.2.3');
  assert.equal(normalizeSemver('not-a-version'), null);
  assert.equal(normalizeSemver('0.2.4; rm -rf /'), null);

  assert.equal(compareSemver('0.2.4', '0.2.3'), 1);
  assert.equal(compareSemver('0.2.3', '0.2.3'), 0);
  assert.equal(compareSemver('0.2.2', '0.2.3'), -1);
  assert.equal(compareSemver('1.0.0', '0.99.99'), 1);
  assert.equal(compareSemver('0.2.4', '0.2.4-rc.1'), 1);

  assert.equal(parseIntervalHours(undefined), 24);
  assert.equal(parseIntervalHours(1), 1);
  assert.equal(parseIntervalHours(24), 24);
  assert.equal(parseIntervalHours(168), 168);
  assert.throws(() => parseIntervalHours(0), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours(169), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours(12.5), /Invalid auto-update interval/i);
  assert.throws(() => parseIntervalHours('abc'), /Invalid auto-update interval/i);

  const baseMs = Date.parse('2026-12-12T00:00:00.000Z');
  const dayMs = 24 * 60 * 60 * 1000;

  assert.equal(isUpdateCheckDue({ enabled: true, intervalHours: 24, lastCheckedAt: null }, baseMs).due, true);
  assert.equal(
    isUpdateCheckDue(
      { enabled: true, intervalHours: 24, lastCheckedAt: new Date(baseMs).toISOString() },
      baseMs + dayMs - 60_000
    ).due,
    false
  );
  assert.equal(
    isUpdateCheckDue(
      { enabled: true, intervalHours: 24, lastCheckedAt: new Date(baseMs).toISOString() },
      baseMs + dayMs
    ).due,
    true
  );
  assert.equal(
    isUpdateCheckDue({ enabled: false, intervalHours: 24, lastCheckedAt: null }, baseMs).due,
    false
  );
});

test('2. atomic state persistence (0o600), symlink fail-closed guards, and exclusive wx lockfile with 5m stale guard', (t) => {
  const tmp = makeTempDir('st-auto-upd-state-');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const cfgDir = path.join(tmp, 'crew-cfg');
  const env = createCleanEnv(cfgDir, { CLAUDECODE: '1' });
  const paths = resolveAutoUpdatePaths(env);

  assert.equal(paths.statePath, path.join(cfgDir, 'auto-update', 'storyteller.json'));
  assert.equal(paths.lockPath, path.join(cfgDir, 'auto-update', 'storyteller.lock'));

  const saved = writeAutoUpdateState(
    { enabled: true, intervalHours: 24, lastCheckStatus: 'up_to_date', latestVersion: '0.2.4' },
    { env }
  );
  assert.equal(saved.intervalHours, 24);
  assert.equal(saved.personaId, 'storyteller');
  assert.equal(fs.existsSync(paths.statePath), true);
  if (process.platform !== 'win32') {
    const mode = fs.lstatSync(paths.statePath).mode & 0o777;
    assert.equal(mode, 0o600, 'state file must be written with mode 0o600');
  }

  // Symlink at statePath fails closed on write and is never followed on read
  const decoyTarget = path.join(tmp, 'decoy.json');
  fs.writeFileSync(decoyTarget, JSON.stringify({ enabled: false, intervalHours: 1 }), 'utf8');
  fs.unlinkSync(paths.statePath);
  fs.symlinkSync(decoyTarget, paths.statePath);

  assert.throws(
    () => writeAutoUpdateState({ enabled: true, intervalHours: 24 }, { env }),
    /Refusing symlink/i
  );
  const readThroughSymlink = readAutoUpdateState({ env });
  assert.equal(readThroughSymlink.enabled, true, 'readAutoUpdateState must not read through symlink target');
  assert.equal(readThroughSymlink.intervalHours, 24);
  fs.unlinkSync(paths.statePath);

  // Exclusive wx lockfile blocks concurrent callers while fresh (< 5m) and recovers when stale (>= 5m)
  const now = Date.now();
  const release1 = tryAcquireUpdateLock(paths.lockPath, paths.autoUpdateDir, paths.cfgDir, now);
  assert.equal(typeof release1, 'function');
  const blocked = tryAcquireUpdateLock(paths.lockPath, paths.autoUpdateDir, paths.cfgDir, now + 60_000);
  assert.equal(blocked, null, 'fresh lock must block concurrent acquirer');

  // Simulate stale lock (> 5 minutes old)
  const staleRelease = tryAcquireUpdateLock(
    paths.lockPath,
    paths.autoUpdateDir,
    paths.cfgDir,
    now + LOCK_STALE_MS + 1000
  );
  assert.equal(typeof staleRelease, 'function', 'stale lock (>= 5m) must be safely recovered');
  staleRelease();
  assert.equal(fs.existsSync(paths.lockPath), false);

  // Symlink at lockPath fails closed
  fs.symlinkSync(decoyTarget, paths.lockPath);
  const symLock = tryAcquireUpdateLock(paths.lockPath, paths.autoUpdateDir, paths.cfgDir, now);
  assert.equal(symLock, null, 'symlinked lockfile must fail closed');
  fs.unlinkSync(paths.lockPath);
});

test('3. CrewFlashMob deferral skips solo update when FlashMob owns persona updates and runs solo when FlashMob is absent or disabled', async (t) => {
  const tmp = makeTempDir('st-auto-upd-defer-');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const fakeRoot = path.join(tmp, 'fake-pkg');
  fs.mkdirSync(fakeRoot, { recursive: true });
  fs.writeFileSync(path.join(fakeRoot, 'package.json'), JSON.stringify({ name: 'storyteller', version: '0.2.3' }), 'utf8');

  const t0 = Date.parse('2026-12-12T10:00:00.000Z');

  // (a) FlashMob absent -> NOT deferred
  const cfgSolo = path.join(tmp, 'cfg-solo');
  const soloEnv = createCleanEnv(cfgSolo, { CLAUDECODE: '1' });
  assert.equal(checkFlashmobDeferral(soloEnv).deferred, false);

  // (b) FlashMob present with no auto-update.json (defaults: enabled=true, updatePersonas=true) -> DEFERRED
  const cfgDefaultFm = path.join(tmp, 'cfg-fm-default');
  writeFlashmobPresence(cfgDefaultFm);
  const fmDefaultEnv = createCleanEnv(cfgDefaultFm, { CLAUDECODE: '1' });
  assert.equal(checkFlashmobDeferral(fmDefaultEnv).deferred, true);

  let networkCalls = 0;
  const deferRes = await checkAndMaybeAutoUpdate({
    env: fmDefaultEnv,
    rootDir: fakeRoot,
    nowMs: t0,
    fetchLatest: async () => {
      networkCalls += 1;
      return { ok: true, version: '0.2.4', source: 'mock' };
    },
  });
  assert.equal(deferRes.ok, true);
  assert.equal(deferRes.checked, false);
  assert.equal(deferRes.updated, false);
  assert.equal(deferRes.deferred, true);
  assert.equal(deferRes.status, 'deferred_to_flashmob');
  assert.equal(networkCalls, 0, 'deferred check must never call network');

  const spawnDeferred = maybeSpawnBackgroundUpdateCheck({
    env: fmDefaultEnv,
    rootDir: fakeRoot,
    nowMs: t0,
    allowInTest: true,
    spawn: () => {
      throw new Error('spawn MUST NOT run when deferred to CrewFlashMob');
    },
  });
  assert.equal(spawnDeferred.spawned, false);
  assert.equal(spawnDeferred.reason, 'deferred_to_flashmob');

  // (c) FlashMob present with enabled: false -> NOT deferred -> solo runs!
  const cfgFmOff = path.join(tmp, 'cfg-fm-off');
  writeFlashmobPresence(cfgFmOff, { enabled: false, updatePersonas: true });
  const fmOffEnv = createCleanEnv(cfgFmOff, { CLAUDECODE: '1' });
  assert.equal(checkFlashmobDeferral(fmOffEnv).deferred, false);
  assert.equal(checkFlashmobDeferral(fmOffEnv).reason, 'flashmob_disabled');

  const soloWhenFmOff = await checkAndMaybeAutoUpdate({
    env: fmOffEnv,
    rootDir: fakeRoot,
    nowMs: t0,
    fetchLatest: async () => ({ ok: true, version: '0.2.4', source: 'mock' }),
    applyUpdate: async () => ({ ok: true, method: 'mock-install', installedVersion: '0.2.4' }),
  });
  assert.equal(soloWhenFmOff.updated, true);
  assert.equal(soloWhenFmOff.status, 'updated');

  // (d) FlashMob present with updatePersonas: false -> NOT deferred -> solo runs!
  const cfgFmNoPersonas = path.join(tmp, 'cfg-fm-no-personas');
  writeFlashmobPresence(cfgFmNoPersonas, { enabled: true, updatePersonas: false });
  const fmNoPersonasEnv = createCleanEnv(cfgFmNoPersonas, { CLAUDECODE: '1' });
  assert.equal(checkFlashmobDeferral(fmNoPersonasEnv).deferred, false);
  assert.equal(checkFlashmobDeferral(fmNoPersonasEnv).reason, 'flashmob_personas_disabled');

  const soloWhenPersonasOff = await checkAndMaybeAutoUpdate({
    env: fmNoPersonasEnv,
    rootDir: fakeRoot,
    nowMs: t0,
    fetchLatest: async () => ({ ok: true, version: '0.2.4', source: 'mock' }),
    applyUpdate: async () => ({ ok: true, method: 'mock-install', installedVersion: '0.2.4' }),
  });
  assert.equal(soloWhenPersonasOff.updated, true);
  assert.equal(soloWhenPersonasOff.status, 'updated');

  // (e) FlashMob present with CREW_AUTO_UPDATE_PERSONAS=0 env override -> NOT deferred
  const fmEnvPersonasOff = createCleanEnv(cfgDefaultFm, { CLAUDECODE: '1', CREW_AUTO_UPDATE_PERSONAS: '0' });
  assert.equal(checkFlashmobDeferral(fmEnvPersonasOff).deferred, false);

  // (f) Symlinked flashmob.json is NOT trusted (fail-closed)
  const cfgSymFm = path.join(tmp, 'cfg-sym-fm');
  const symPersonasDir = path.join(cfgSymFm, 'registry', 'personas');
  fs.mkdirSync(symPersonasDir, { recursive: true });
  const realFm = path.join(tmp, 'real-fm.json');
  fs.writeFileSync(realFm, '{"id":"flashmob"}\n', 'utf8');
  fs.symlinkSync(realFm, path.join(symPersonasDir, 'flashmob.json'));
  assert.equal(checkFlashmobDeferral(createCleanEnv(cfgSymFm)).deferred, false);
});

test('4. 24-hour throttle, CLI-only apply, Crew Desktop (CREW_APP=1), enclave, and kill-switch guards', async (t) => {
  const tmp = makeTempDir('st-auto-upd-guards-');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const cfgDir = path.join(tmp, 'crew-cfg');
  const fakeRoot = path.join(tmp, 'fake-pkg');
  fs.mkdirSync(fakeRoot, { recursive: true });
  fs.writeFileSync(path.join(fakeRoot, 'package.json'), JSON.stringify({ name: 'storyteller', version: '0.2.3' }), 'utf8');

  const t0 = Date.parse('2026-12-12T10:00:00.000Z');

  // (a) Crew Desktop (`CREW_APP=1`, even if CLAUDECODE=1 is also in env!) -> never applies as CLI harness
  let applyCalls = 0;
  const desktopEnv = createCleanEnv(cfgDir, { CREW_APP: '1', CLAUDECODE: '1' });
  assert.equal(isRunningInCliHarness(desktopEnv, 'claude').isCliHarness, false);
  const desktopRes = await checkAndMaybeAutoUpdate({
    env: desktopEnv,
    rootDir: fakeRoot,
    nowMs: t0,
    fetchLatest: async () => ({ ok: true, version: '0.2.4', source: 'mock' }),
    applyUpdate: async () => {
      applyCalls += 1;
      return { ok: true, installedVersion: '0.2.4' };
    },
  });
  assert.equal(desktopRes.ok, true);
  assert.equal(desktopRes.updated, false);
  assert.equal(desktopRes.updateAvailable, true);
  assert.equal(desktopRes.status, 'skipped_non_cli');
  assert.equal(applyCalls, 0);

  // (b) 12 hours later in Claude CLI -> throttled (< 24h)
  let fetchCalls = 0;
  const claudeEnv = createCleanEnv(cfgDir, { CLAUDECODE: '1' });
  assert.equal(isRunningInCliHarness(claudeEnv).isCliHarness, true);
  const tooSoon = await checkAndMaybeAutoUpdate({
    env: claudeEnv,
    rootDir: fakeRoot,
    nowMs: t0 + 12 * 60 * 60 * 1000,
    fetchLatest: async () => {
      fetchCalls += 1;
      return { ok: true, version: '0.2.4', source: 'mock' };
    },
  });
  assert.equal(tooSoon.checked, false);
  assert.equal(tooSoon.reason, 'not_due');
  assert.equal(fetchCalls, 0);

  // (c) 24 hours later in Claude CLI -> due -> applies update automatically
  const updated = await checkAndMaybeAutoUpdate({
    env: claudeEnv,
    rootDir: fakeRoot,
    nowMs: t0 + 24 * 60 * 60 * 1000,
    fetchLatest: async () => {
      fetchCalls += 1;
      return { ok: true, version: '0.2.4', source: 'mock' };
    },
    applyUpdate: async ({ latestVersion, harness }) => {
      applyCalls += 1;
      assert.equal(latestVersion, '0.2.4');
      assert.equal(harness, 'claude');
      return { ok: true, method: 'mock-install', installedVersion: '0.2.4' };
    },
  });
  assert.equal(updated.ok, true);
  assert.equal(updated.updated, true);
  assert.equal(updated.status, 'updated');
  assert.equal(updated.previousVersion, '0.2.3');
  assert.equal(updated.installedVersion, '0.2.4');
  assert.equal(fetchCalls, 1);
  assert.equal(applyCalls, 1);

  // (d) Enclave / No-network hard-blocks even with force: true
  for (const flag of [{ CREW_ENCLAVE: '1' }, { CREW_NO_NETWORK: '1' }, { CREW_OFFLINE: '1' }]) {
    const blockedEnv = createCleanEnv(cfgDir, { CLAUDECODE: '1', ...flag });
    assert.equal(isEnclaveOrNoNetwork(blockedEnv), true);
    const res = await checkAndMaybeAutoUpdate({
      env: blockedEnv,
      rootDir: fakeRoot,
      nowMs: t0 + 72 * 60 * 60 * 1000,
      force: true,
      fetchLatest: async () => {
        throw new Error('fetchLatest MUST NOT be called in enclave/no-network mode');
      },
    });
    assert.equal(res.checked, false);
    assert.equal(res.status, 'skipped_enclave');
  }

  // (e) Env kill-switches (`CREW_AUTO_UPDATE=0`, `STORYTELLER_AUTO_UPDATE=0`) and config `enabled: false`
  for (const killFlag of [{ CREW_AUTO_UPDATE: '0' }, { STORYTELLER_AUTO_UPDATE: '0' }]) {
    const killEnv = createCleanEnv(cfgDir, { CLAUDECODE: '1', ...killFlag });
    const res = await checkAndMaybeAutoUpdate({
      env: killEnv,
      rootDir: fakeRoot,
      nowMs: t0 + 72 * 60 * 60 * 1000,
      fetchLatest: async () => {
        throw new Error('fetchLatest MUST NOT be called when disabled by env');
      },
    });
    assert.equal(res.checked, false);
    assert.equal(res.status, 'skipped_disabled');
  }

  updateAutoUpdateConfig({ enabled: false }, { env: claudeEnv, rootDir: fakeRoot });
  const disabledRes = await checkAndMaybeAutoUpdate({
    env: claudeEnv,
    rootDir: fakeRoot,
    nowMs: t0 + 72 * 60 * 60 * 1000,
    fetchLatest: async () => {
      throw new Error('fetchLatest MUST NOT be called when disabled by config');
    },
  });
  assert.equal(disabledRes.checked, false);
  assert.equal(disabledRes.status, 'skipped_disabled');
});

test('5. dirty local git checkout is never overwritten (reports update_available) and standalone clone verifies tag version with hardened flags', async (t) => {
  const tmp = makeTempDir('st-auto-upd-git-');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const cfgDir = path.join(tmp, 'crew-cfg');
  const repo = path.join(tmp, 'repo');
  const env = createCleanEnv(cfgDir, { CODEX_THREAD_ID: 'thr-1' });

  fs.mkdirSync(repo, { recursive: true });
  execFileSync('git', ['init', '-b', 'main'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['remote', 'add', 'origin', 'https://github.com/openasocket/StoryTeller.git'], { cwd: repo, stdio: 'ignore' });
  fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'storyteller', version: '0.2.3' }), 'utf8');
  execFileSync('git', ['add', 'package.json'], { cwd: repo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repo, stdio: 'ignore' });

  // Dirty local worktree -> applyStorytellerUpdate refuses overwrite -> checkAndMaybeAutoUpdate reports `update_available`
  fs.writeFileSync(path.join(repo, 'dirty.txt'), 'uncommitted work\n', 'utf8');
  const dirtyApply = applyStorytellerUpdate({ latestVersion: '0.2.4', rootDir: repo, env });
  assert.equal(dirtyApply.ok, false);
  assert.equal(dirtyApply.skippedDirtyWorktree, true);
  assert.match(dirtyApply.error, /uncommitted changes/i);

  const dirtyCheck = await checkAndMaybeAutoUpdate({
    env,
    rootDir: repo,
    force: true,
    fetchLatest: async () => ({ ok: true, version: '0.2.4', source: 'mock' }),
  });
  assert.equal(dirtyCheck.ok, true);
  assert.equal(dirtyCheck.updated, false);
  assert.equal(dirtyCheck.updateAvailable, true);
  assert.equal(dirtyCheck.status, 'update_available');

  // Verify hardened git flags constant
  assert.ok(HARDENED_GIT_FLAGS.includes('core.hooksPath=/dev/null'));
  assert.ok(HARDENED_GIT_FLAGS.includes('core.symlinks=false'));
  assert.ok(HARDENED_GIT_FLAGS.includes('protocol.file.allow=never'));

  // Standalone clone path: verify manifest version mismatch is rejected fail-closed and exact match runs install-all
  const standaloneDir = path.join(tmp, 'standalone');
  fs.mkdirSync(standaloneDir, { recursive: true });
  fs.writeFileSync(path.join(standaloneDir, 'package.json'), JSON.stringify({ name: 'storyteller', version: '0.2.3' }), 'utf8');

  // (a) Version mismatch in cloned package.json -> rejected
  const mismatch = applyStorytellerUpdate({
    latestVersion: '0.2.4',
    rootDir: standaloneDir,
    env,
    runGit: (args) => {
      assert.equal(args[0], 'clone');
      assert.equal(args[4], 'v0.2.4');
      const cloneDir = args[6];
      fs.mkdirSync(path.join(cloneDir, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(cloneDir, 'package.json'), JSON.stringify({ name: 'storyteller', version: '0.2.9' }), 'utf8');
      return { ok: true, status: 0, stdout: '', stderr: '' };
    },
    runInstall: () => {
      throw new Error('runInstall MUST NOT run on version mismatch');
    },
  });
  assert.equal(mismatch.ok, false);
  assert.match(mismatch.error, /version mismatch/i);

  // (b) Exact manifest match -> invokes install-all and succeeds
  let installInvoked = false;
  const matched = applyStorytellerUpdate({
    latestVersion: '0.2.4',
    rootDir: standaloneDir,
    env,
    runGit: (args) => {
      const cloneDir = args[6];
      fs.mkdirSync(path.join(cloneDir, 'scripts'), { recursive: true });
      fs.writeFileSync(path.join(cloneDir, 'package.json'), JSON.stringify({ name: 'storyteller', version: '0.2.4' }), 'utf8');
      fs.writeFileSync(path.join(cloneDir, 'crew-persona.json'), JSON.stringify({ id: 'storyteller', version: '0.2.4' }), 'utf8');
      fs.writeFileSync(path.join(cloneDir, 'scripts', 'install-all.js'), '// stub\n', 'utf8');
      return { ok: true, status: 0, stdout: '', stderr: '' };
    },
    runInstall: (scriptPath) => {
      installInvoked = true;
      assert.ok(scriptPath.endsWith(path.join('scripts', 'install-all.js')));
      return { ok: true, status: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(matched.ok, true);
  assert.equal(matched.method, 'release-clone-install');
  assert.equal(matched.installedVersion, '0.2.4');
  assert.equal(installInvoked, true);

  // (c) Non-HTTPS repo URL is rejected fail-closed
  const badProto = applyStorytellerUpdate({
    latestVersion: '0.2.4',
    rootDir: standaloneDir,
    env,
    repoGitUrl: 'http://example.com/StoryTeller.git',
  });
  assert.equal(badProto.ok, false);
  assert.match(badProto.error, /non-HTTPS/i);
});

test('6. fetchJsonHttps enforces HTTPS-only, 256 KiB cap, 5s timeout, and strict semver release validation (hermetic)', async () => {
  await assert.rejects(
    () => fetchJsonHttps('http://api.github.com/repos/openasocket/StoryTeller/releases/latest'),
    /Refusing non-HTTPS/i
  );
  await assert.rejects(
    () => fetchJsonHttps('file:///etc/passwd'),
    /Refusing non-HTTPS/i
  );

  // Mock oversize > 256 KiB response
  const oversizeGet = (_url, _opts, cb) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    const res = new EventEmitter();
    res.statusCode = 200;
    res.headers = {};
    res.resume = () => {};
    process.nextTick(() => {
      cb(res);
      res.emit('data', Buffer.alloc(MAX_GITHUB_RESPONSE_BYTES + 16, 'a'));
    });
    return req;
  };
  await assert.rejects(
    () => fetchJsonHttps(GITHUB_LATEST_RELEASE_URL, { httpsGet: oversizeGet }),
    /exceeded 256 KiB cap/i
  );

  // Mock timeout
  const timeoutGet = (_url, _opts, _cb) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    process.nextTick(() => req.emit('timeout'));
    return req;
  };
  await assert.rejects(
    () => fetchJsonHttps(GITHUB_LATEST_RELEASE_URL, { timeoutMs: 25, httpsGet: timeoutGet }),
    /timed out/i
  );

  // Mock non-HTTPS redirect rejected fail-closed
  const badRedirectGet = (_url, _opts, cb) => {
    const req = new EventEmitter();
    req.destroy = () => {};
    const res = new EventEmitter();
    res.statusCode = 302;
    res.headers = { location: 'http://evil.example/release.json' };
    res.resume = () => {};
    process.nextTick(() => cb(res));
    return req;
  };
  await assert.rejects(
    () => fetchJsonHttps(GITHUB_LATEST_RELEASE_URL, { httpsGet: badRedirectGet }),
    /Refusing non-HTTPS/i
  );

  // Strict semver release parsing
  const valid = await fetchLatestReleaseVersion({
    noGitFallback: true,
    fetchJson: async () => ({ tag_name: 'v0.2.4' }),
  });
  assert.equal(valid.ok, true);
  assert.equal(valid.version, '0.2.4');

  const invalidTag = await fetchLatestReleaseVersion({
    noGitFallback: true,
    fetchJson: async () => ({ tag_name: 'latest-nightly' }),
  });
  assert.equal(invalidTag.ok, false);
});

test('7. maybeSpawnBackgroundUpdateCheck enforces test-context, CLI-harness, Crew Desktop, enclave, 24h cadence, and lock guards', (t) => {
  const tmp = makeTempDir('st-auto-upd-spawn-');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const cfgDir = path.join(tmp, 'crew-cfg');
  const t0 = Date.parse('2026-12-12T00:00:00.000Z');
  const agyEnv = createCleanEnv(cfgDir, { ANTIGRAVITY_CLI: '1', NODE_TEST_CONTEXT: 'child-v8' });

  // Blocked in test context unless allowInTest is passed
  const inTest = maybeSpawnBackgroundUpdateCheck({
    env: agyEnv,
    nowMs: t0,
    spawn: () => {
      throw new Error('spawn MUST NOT run inside NODE_TEST_CONTEXT');
    },
  });
  assert.equal(inTest.spawned, false);
  assert.equal(inTest.reason, 'test_context');

  const spawnedCalls = [];
  let unrefCalled = false;
  const mockSpawn = (cmd, args, opts) => {
    spawnedCalls.push({ cmd, args, opts });
    return {
      unref() {
        unrefCalled = true;
      },
    };
  };

  // Never checked + CLI harness + enabled + solo -> spawns detached unref'd background check
  const first = maybeSpawnBackgroundUpdateCheck({
    env: agyEnv,
    nowMs: t0,
    allowInTest: true,
    spawn: mockSpawn,
  });
  assert.equal(first.spawned, true);
  assert.equal(first.harness, 'antigravity');
  assert.equal(unrefCalled, true);
  assert.equal(spawnedCalls.length, 1);
  assert.deepEqual(spawnedCalls[0].args.slice(-4), ['check', '--background', '--harness', 'antigravity']);
  assert.equal(spawnedCalls[0].opts.detached, true);
  assert.equal(spawnedCalls[0].opts.stdio, 'ignore');
  assert.equal(spawnedCalls[0].opts.shell, false);

  // Checked 12h ago -> NOT due (< 24h)
  writeAutoUpdateState(
    { enabled: true, intervalHours: 24, lastCheckedAt: new Date(t0).toISOString(), lastCheckStatus: 'up_to_date' },
    { env: agyEnv }
  );
  const tooSoon = maybeSpawnBackgroundUpdateCheck({
    env: agyEnv,
    nowMs: t0 + 12 * 60 * 60 * 1000,
    allowInTest: true,
    spawn: mockSpawn,
  });
  assert.equal(tooSoon.spawned, false);
  assert.equal(tooSoon.reason, 'not_due');
  assert.equal(spawnedCalls.length, 1);

  // Crew Desktop (`CREW_APP=1`) -> never spawns even after 48h
  const desktop = maybeSpawnBackgroundUpdateCheck({
    env: createCleanEnv(cfgDir, { CREW_APP: '1', CLAUDECODE: '1' }),
    nowMs: t0 + 48 * 60 * 60 * 1000,
    allowInTest: true,
    spawn: mockSpawn,
  });
  assert.equal(desktop.spawned, false);
  assert.equal(desktop.reason, 'non_cli_harness');

  // Enclave -> never spawns
  const enclave = maybeSpawnBackgroundUpdateCheck({
    env: createCleanEnv(cfgDir, { ANTIGRAVITY_CLI: '1', CREW_ENCLAVE: '1' }),
    nowMs: t0 + 48 * 60 * 60 * 1000,
    allowInTest: true,
    spawn: mockSpawn,
  });
  assert.equal(enclave.spawned, false);
  assert.equal(enclave.reason, 'enclave');

  // Active lockfile when due -> never spawns
  const nowDue = Date.now();
  writeAutoUpdateState(
    {
      enabled: true,
      intervalHours: 24,
      lastCheckedAt: new Date(nowDue - 25 * 60 * 60 * 1000).toISOString(),
      lastCheckStatus: 'up_to_date',
    },
    { env: agyEnv }
  );
  const { autoUpdateDir, lockPath } = resolveAutoUpdatePaths(agyEnv);
  fs.mkdirSync(autoUpdateDir, { recursive: true });
  fs.writeFileSync(lockPath, JSON.stringify({ pid: 999999 }) + '\n', 'utf8');
  const locked = maybeSpawnBackgroundUpdateCheck({
    env: agyEnv,
    nowMs: nowDue,
    allowInTest: true,
    spawn: mockSpawn,
  });
  assert.equal(locked.spawned, false);
  assert.equal(locked.reason, 'locked');
});

test('8. CLI status/config/check and SessionStart/prompt hook wiring emit zero extra stdout bytes', async (t) => {
  const tmp = makeTempDir('st-auto-upd-cli-');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const cfgDir = path.join(tmp, 'crew-cfg');
  const stateDir = path.join(tmp, 'state');
  const env = createCleanEnv(cfgDir, { HOME: tmp, USERPROFILE: tmp, CLAUDECODE: '1', STORYTELLER_STATE_DIR: stateDir });

  // CLI status JSON <= 8 KiB, default 24h
  const st0 = await runCli(['status', '--json'], { env, rootDir: REPO_ROOT });
  assert.equal(st0.ok, true);
  assert.ok(Buffer.byteLength(st0.stdout, 'utf8') <= MAX_AUTO_UPDATE_CLI_BYTES);
  const st0Data = JSON.parse(st0.stdout);
  assert.equal(st0Data.enabled, true);
  assert.equal(st0Data.intervalHours, 24);
  assert.equal(st0Data.deferredToFlashmob, false);
  assert.equal(st0Data.isCliHarness, true);

  // CLI config disable + re-enable with custom interval (48h)
  const cfgOff = await runCli(['config', '--disable', '--json'], { env, rootDir: REPO_ROOT });
  assert.equal(cfgOff.ok, true);
  assert.equal(JSON.parse(cfgOff.stdout).enabled, false);

  const cfg48 = await runCli(['config', '--enable', '--interval-hours', '48', '--json'], { env, rootDir: REPO_ROOT });
  assert.equal(cfg48.ok, true);
  assert.equal(JSON.parse(cfg48.stdout).intervalHours, 48);

  // Conflicting config flags rejected
  await assert.rejects(
    () => runCli(['config', '--enable', '--disable'], { env, rootDir: REPO_ROOT }),
    /at most one/i
  );

  // Background check emits 0 stdout bytes
  const bgCheck = await runCli(['check', '--background', '--check-only'], {
    env,
    rootDir: REPO_ROOT,
    fetchLatest: async () => ({ ok: true, version: '0.2.3', source: 'mock' }),
  });
  assert.equal(bgCheck.ok, true);
  assert.equal(bgCheck.stdout, '');

  // Status summary reflects CrewFlashMob deferral when flashmob.json is present
  writeFlashmobPresence(cfgDir);
  const summaryDeferred = getAutoUpdateStatusSummary({ env, rootDir: REPO_ROOT });
  assert.equal(summaryDeferred.deferredToFlashmob, true);
  assert.equal(summaryDeferred.status, 'deferred_to_flashmob');
  assert.equal(summaryDeferred.checkDue, false);

  // hooks/session-start.js standby turn emits strictly 0 stdout bytes even with CLAUDECODE=1
  const hookRes = spawnSync(
    process.execPath,
    [path.join(REPO_ROOT, 'hooks', 'session-start.js')],
    {
      input: JSON.stringify({ session_id: 'auto-upd-hook-sess', cwd: tmp, source: 'startup' }),
      encoding: 'utf8',
      env,
      timeout: 8000,
      shell: false,
    }
  );
  assert.equal(hookRes.status, 0, `session-start hook failed: ${hookRes.stderr}`);
  assert.equal(hookRes.stdout, '', 'standby SessionStart hook must emit exact 0 stdout bytes');

  // Verify hook source wires maybeSpawnBackgroundUpdateCheck
  const sessionStartSrc = fs.readFileSync(path.join(REPO_ROOT, 'hooks', 'session-start.js'), 'utf8');
  assert.ok(sessionStartSrc.includes("require('../lib/auto-update')"));
  assert.ok(sessionStartSrc.includes('maybeSpawnBackgroundUpdateCheck'));
});
