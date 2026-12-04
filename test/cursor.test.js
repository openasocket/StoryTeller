'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const { runCursorEvent, mapCursorToolName } = require('../hooks/cursor-adapter');
const {
  syncCursorHarness,
  mergeCursorHooksJson,
  findCursorBinary,
  assertSafeHookCommandPath,
} = require('../scripts/cursor-sync');
const {
  migrateCodexConfig,
  migrateWithAppServer,
  resolveCodexBinary,
  scrubChildEnv,
  parseMigrationResult,
} = require('../scripts/codex-config');
const { detectCrewEnsemble } = require('../hooks/ensemble');

function makeTmpDir(prefix = 'cursor-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function cleanEnv(tmpHome, extra = {}) {
  const env = {
    ...process.env,
    HOME: tmpHome,
    USERPROFILE: tmpHome,
    XDG_CONFIG_HOME: path.join(tmpHome, '.config'),
    PATH: '',
    ...extra,
  };
  delete env.CURSOR_CONFIG_DIR;
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CODEX_HOME;
  delete env.CREW_SOLO_PERSONA;
  return env;
}

test('Cursor plugin manifests, .mdc rule, and cursor-hooks.json match package.json and keep hooks/hooks.json absent', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const claudePlugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8'));
  const cursorPlugin = JSON.parse(fs.readFileSync(path.join(ROOT, '.cursor-plugin', 'plugin.json'), 'utf8'));
  const cursorMp = JSON.parse(fs.readFileSync(path.join(ROOT, '.cursor-plugin', 'marketplace.json'), 'utf8'));
  const cursorHooks = JSON.parse(fs.readFileSync(path.join(ROOT, 'hooks', 'cursor-hooks.json'), 'utf8'));
  const mdcRule = fs.readFileSync(path.join(ROOT, 'rules', 'storyteller.mdc'), 'utf8');

  assert.strictEqual(fs.existsSync(path.join(ROOT, 'hooks', 'hooks.json')), false, 'hooks/hooks.json must remain absent');
  assert.strictEqual(cursorPlugin.name, 'storyteller');
  assert.strictEqual(cursorPlugin.version, pkg.version);
  assert.strictEqual(cursorPlugin.description, claudePlugin.description);
  assert.strictEqual(cursorPlugin.hooks, './hooks/cursor-hooks.json');
  assert.strictEqual(cursorPlugin.rules, './rules');
  assert.strictEqual(cursorPlugin.skills, './skills');
  assert.strictEqual(cursorPlugin.agents, './agents');

  assert.strictEqual(cursorMp.name, 'storyteller');
  assert.strictEqual(cursorMp.plugins[0].name, 'storyteller');
  assert.strictEqual(cursorMp.plugins[0].source, './');

  assert.strictEqual(cursorHooks.version, 1);
  for (const ev of ['sessionStart', 'subagentStart', 'beforeSubmitPrompt', 'preToolUse']) {
    assert.ok(Array.isArray(cursorHooks.hooks[ev]) && cursorHooks.hooks[ev].length >= 1, `missing cursor hook ${ev}`);
    assert.ok(cursorHooks.hooks[ev][0].command.includes('cursor-adapter.js'));
  }

  assert.ok(/^---\r?\n/.test(mdcRule), '.mdc rule must have YAML frontmatter');
  assert.ok(mdcRule.includes('alwaysApply: false'), '.mdc rule must default to lazy alwaysApply: false');
});

test('hooks/cursor-adapter.js translates Cursor lifecycle events and fails closed with exit 2 on secret write', () => {
  assert.strictEqual(mapCursorToolName('Shell'), 'Bash');
  assert.strictEqual(mapCursorToolName('StrReplace'), 'Edit');

  const tmpHome = makeTmpDir('cursor-home-');
  const tmpCwd = makeTmpDir('cursor-cwd-');
  const env = {
    ...process.env,
    HOME: tmpHome,
    USERPROFILE: tmpHome,
    XDG_CONFIG_HOME: path.join(tmpHome, '.config'),
    CREW_SOLO_PERSONA: 'storyteller',
  };
  delete env.CLAUDE_CONFIG_DIR;
  delete env.CODEX_HOME;

  // 1. sessionStart returns additional_context
  const startRes = runCursorEvent('sessionStart', { conversation_id: 'cur-1', workspace_roots: [tmpCwd] }, env);
  assert.strictEqual(startRes.exitCode, 0);
  assert.ok(typeof startRes.output.additional_context === 'string' && startRes.output.additional_context.length > 50);

  // 2. beforeSubmitPrompt returns continue: true
  const promptRes = runCursorEvent('beforeSubmitPrompt', { conversation_id: 'cur-1', workspace_roots: [tmpCwd], prompt: 'hello world' }, env);
  assert.strictEqual(promptRes.exitCode, 0);
  assert.strictEqual(promptRes.output.continue, true);

  // 3. subagentStart returns permission: allow
  const subRes = runCursorEvent('subagentStart', { conversation_id: 'cur-1', workspace_roots: [tmpCwd], subagent_type: 'storyteller' }, env);
  assert.strictEqual(subRes.exitCode, 0);
  assert.strictEqual(subRes.output.permission, 'allow');

  // 4. preToolUse blocks hardcoded AWS secret with exitCode 2 and permission: deny
  const secretPayload = 'AKIA' + '1234567890ABCDEF';
  const denyRes = runCursorEvent(
    'preToolUse',
    {
      conversation_id: 'cur-1',
      workspace_roots: [tmpCwd],
      tool_name: 'Write',
      tool_input: { file_path: 'src/config.js', content: `const key = "${secretPayload}";` },
    },
    env
  );
  assert.strictEqual(denyRes.exitCode, 2);
  assert.strictEqual(denyRes.output.permission, 'deny');
  assert.ok(typeof denyRes.output.agentMessage === 'string' && denyRes.output.agentMessage.length > 0);

  // 5. preToolUse allows clean edits
  const allowRes = runCursorEvent(
    'preToolUse',
    {
      conversation_id: 'cur-1',
      workspace_roots: [tmpCwd],
      tool_name: 'Write',
      tool_input: { file_path: 'src/ok.js', content: 'export const ok = true;\n' },
    },
    env
  );
  assert.strictEqual(allowRes.exitCode, 0);
  assert.strictEqual(allowRes.output.permission, 'allow');

  fs.rmSync(tmpHome, { recursive: true, force: true });
  fs.rmSync(tmpCwd, { recursive: true, force: true });
});

test('Cursor sync installs plugin (with lib/fs-safe.js), rules, agents, hooks, prunes duplicate standalone skills by default, supports mirrorSkills: true, and detectCrewEnsemble detects Cursor peers', () => {
  const tmpHome = makeTmpDir('cursor-sync-home-');
  const tmpCwd = makeTmpDir('cursor-sync-cwd-');
  const cursorDir = path.join(tmpHome, '.cursor');
  fs.mkdirSync(cursorDir, { recursive: true });
  fs.writeFileSync(
    path.join(cursorDir, 'hooks.json'),
    JSON.stringify({
      version: 1,
      hooks: {
        sessionStart: [{ command: 'node "/other/custom-hook.js"' }],
      },
    })
  );

  // Seed a pre-existing duplicate standalone StoryTeller skill dir + unrelated third-party skill dir
  const dupSkillDir = path.join(cursorDir, 'skills', 'storyteller');
  const otherSkillDir = path.join(cursorDir, 'skills', 'other-vendor-skill');
  fs.mkdirSync(dupSkillDir, { recursive: true });
  fs.writeFileSync(path.join(dupSkillDir, 'SKILL.md'), '# stale duplicate\n');
  fs.mkdirSync(otherSkillDir, { recursive: true });
  fs.writeFileSync(path.join(otherSkillDir, 'SKILL.md'), '# keep unrelated skill\n');

  const env = cleanEnv(tmpHome);

  try {
    // Dry run leaves disk untouched
    const dry = syncCursorHarness({ rootDir: ROOT, pluginId: 'storyteller', version: '0.1.1', env, home: tmpHome, dryRun: true });
    assert.strictEqual(dry.detected, true);
    assert.strictEqual(dry.status, 'would-sync');
    assert.strictEqual(fs.existsSync(path.join(cursorDir, 'plugins', 'storyteller')), false);
    assert.strictEqual(fs.existsSync(dupSkillDir), true);

    // Default live sync (mirrorSkills: false) installs plugin (including lib/fs-safe.js), rule, agents, hooks,
    // does NOT create duplicate ~/.cursor/skills/storyteller, and prunes pre-existing duplicate while preserving unrelated skills
    const live = syncCursorHarness({ rootDir: ROOT, pluginId: 'storyteller', version: '0.1.1', env, home: tmpHome, dryRun: false });
    assert.strictEqual(live.detected, true);
    assert.strictEqual(live.status, 'synced');
    assert.strictEqual(fs.existsSync(path.join(cursorDir, 'plugins', 'storyteller', '.cursor-plugin', 'plugin.json')), true);
    assert.strictEqual(fs.existsSync(path.join(cursorDir, 'plugins', 'storyteller', 'lib', 'fs-safe.js')), true);
    assert.strictEqual(fs.existsSync(path.join(cursorDir, 'rules', 'storyteller.mdc')), true);
    assert.strictEqual(fs.existsSync(path.join(cursorDir, 'agents', 'storyteller.md')), true);
    assert.strictEqual(fs.existsSync(dupSkillDir), false, 'default sync must prune pre-existing duplicate ~/.cursor/skills/storyteller');
    assert.strictEqual(fs.existsSync(path.join(otherSkillDir, 'SKILL.md')), true, 'unrelated skills must remain untouched');
    assert.ok(live.pruned.includes(dupSkillDir), 'pruned list should record removed duplicate skill dir');

    const hooksAfter = JSON.parse(fs.readFileSync(path.join(cursorDir, 'hooks.json'), 'utf8'));
    assert.strictEqual(hooksAfter.hooks.sessionStart.length, 2);
    assert.ok(hooksAfter.hooks.sessionStart.some((h) => h.command.includes('custom-hook.js')));
    assert.ok(hooksAfter.hooks.sessionStart.some((h) => h.command.replace(/\\/g, '/').includes('storyteller/hooks/cursor-adapter.js')));

    // Second merge is idempotent (no duplicate entries)
    const mergedAgain = mergeCursorHooksJson(hooksAfter, 'storyteller', path.join(cursorDir, 'plugins', 'storyteller'));
    assert.strictEqual(mergedAgain.hooks.sessionStart.length, 2);

    // mirrorSkills: true copies ~/.cursor/skills/storyteller/SKILL.md
    const mirrored = syncCursorHarness({
      rootDir: ROOT,
      pluginId: 'storyteller',
      version: '0.1.1',
      env,
      home: tmpHome,
      dryRun: false,
      mirrorSkills: true,
    });
    assert.strictEqual(mirrored.status, 'synced');
    assert.strictEqual(fs.existsSync(path.join(cursorDir, 'skills', 'storyteller', 'SKILL.md')), true);

    // detectCrewEnsemble detects sibling Cursor plugins in ~/.cursor/plugins/<peer>
    const siblingPeer = 'storyteller' === 'neckbeard' ? 'hipster' : 'neckbeard';
    fs.mkdirSync(path.join(cursorDir, 'plugins', siblingPeer), { recursive: true });
    const ens = detectCrewEnsemble('storyteller', tmpCwd, env);
    assert.strictEqual(ens.isEnsemble, true);
    assert.ok(ens.installedPeers.includes(siblingPeer), `expected detectCrewEnsemble to detect Cursor peer ${siblingPeer}`);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(tmpCwd, { recursive: true, force: true });
  }
});

test('Cursor sync rejects nested destination symlinks inside plugin and skill dirs without writing outside destination', () => {
  const tmpHome = makeTmpDir('cursor-symlink-home-');
  const outsideDir = makeTmpDir('cursor-symlink-outside-');
  const cursorDir = path.join(tmpHome, '.cursor');
  const env = cleanEnv(tmpHome);

  try {
    // 1. Nested symlink inside ~/.cursor/plugins/storyteller/skills
    const pluginSkillsDir = path.join(cursorDir, 'plugins', 'storyteller', 'skills');
    fs.mkdirSync(pluginSkillsDir, { recursive: true });
    const outsideSentinel = path.join(outsideDir, 'sentinel-plugin');
    fs.mkdirSync(outsideSentinel, { recursive: true });
    fs.symlinkSync(outsideSentinel, path.join(pluginSkillsDir, 'storyteller'));

    assert.throws(
      () => syncCursorHarness({ rootDir: ROOT, pluginId: 'storyteller', version: '0.1.1', env, home: tmpHome }),
      /symlink/i
    );
    assert.strictEqual(fs.existsSync(path.join(outsideSentinel, 'SKILL.md')), false, 'must never write through nested plugin symlink');

    // Clean plugin dir so we can test nested symlink inside ~/.cursor/skills/storyteller when mirrorSkills: true
    fs.rmSync(path.join(cursorDir, 'plugins'), { recursive: true, force: true });

    // 2. Nested symlink inside ~/.cursor/skills/storyteller
    const skillDestDir = path.join(cursorDir, 'skills', 'storyteller');
    fs.mkdirSync(skillDestDir, { recursive: true });
    const outsideFile = path.join(outsideDir, 'outside-skill.md');
    fs.writeFileSync(outsideFile, 'ORIGINAL_OUTSIDE_CONTENT\n');
    fs.symlinkSync(outsideFile, path.join(skillDestDir, 'SKILL.md'));

    assert.throws(
      () =>
        syncCursorHarness({
          rootDir: ROOT,
          pluginId: 'storyteller',
          version: '0.1.1',
          env,
          home: tmpHome,
          mirrorSkills: true,
        }),
      /symlink/i
    );
    assert.strictEqual(
      fs.readFileSync(outsideFile, 'utf8'),
      'ORIGINAL_OUTSIDE_CONTENT\n',
      'must never overwrite target outside destination via nested skill symlink'
    );
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('mergeCursorHooksJson and assertSafeHookCommandPath reject hostile shell/control characters in adapterPath', () => {
  const hostileDirs = [
    '/tmp/evil"quote/plugin',
    '/tmp/evil$HOME/plugin',
    '/tmp/evil`id`/plugin',
    '/tmp/evil%COMSPEC%/plugin',
    '/tmp/evil\r/plugin',
    '/tmp/evil\n/plugin',
    '/tmp/evil\0/plugin',
  ];

  for (const badDir of hostileDirs) {
    assert.throws(
      () => mergeCursorHooksJson({}, 'storyteller', badDir),
      /unsafe|forbidden|invalid/i,
      `expected mergeCursorHooksJson to reject ${JSON.stringify(badDir)}`
    );
  }

  // Trailing backslash and POSIX backslash
  assert.throws(
    () => assertSafeHookCommandPath('/tmp/plugin/cursor-adapter.js\\', 'Cursor adapter path'),
    /trailing backslash|backslash/i
  );
  if (process.platform !== 'win32') {
    assert.throws(
      () => mergeCursorHooksJson({}, 'storyteller', '/tmp/evil\\slash/plugin'),
      /backslash/i
    );
  }
});

test('Cursor sync fails closed on malformed JSON or non-object hooks.json without clobbering or leaving .tmp files', () => {
  const cases = [
    { name: 'malformed JSON', raw: '{ "version": 1, "hooks": ' },
    { name: 'top-level JSON array', raw: '[]\n' },
    { name: 'non-object hooks property', raw: '{"version":1,"hooks":[]}\n' },
  ];

  for (const tc of cases) {
    const tmpHome = makeTmpDir('cursor-hooks-bad-');
    const cursorDir = path.join(tmpHome, '.cursor');
    fs.mkdirSync(cursorDir, { recursive: true });
    const hooksFile = path.join(cursorDir, 'hooks.json');
    fs.writeFileSync(hooksFile, tc.raw, 'utf8');
    const env = cleanEnv(tmpHome);

    try {
      assert.throws(
        () => syncCursorHarness({ rootDir: ROOT, pluginId: 'storyteller', version: '0.1.1', env, home: tmpHome }),
        /Invalid cursor hooks\.json/i,
        `expected fail-closed error for ${tc.name}`
      );
      assert.strictEqual(
        fs.readFileSync(hooksFile, 'utf8'),
        tc.raw,
        `original hooks.json must be preserved byte-for-byte on ${tc.name}`
      );
      const leftoverTmp = fs.readdirSync(cursorDir).filter((f) => f.endsWith('.tmp'));
      assert.deepStrictEqual(leftoverTmp, [], `no leftover .tmp files allowed on ${tc.name}`);
    } finally {
      fs.rmSync(tmpHome, { recursive: true, force: true });
    }
  }
});

test('findCursorBinary skips non-executable 0o644 file on POSIX and finds 0o755 executable later in PATH', (t) => {
  if (process.platform === 'win32') {
    t.skip('POSIX X_OK check applies to non-Windows platforms');
    return;
  }

  const tmpDir = makeTmpDir('cursor-bin-path-');
  const dir1 = path.join(tmpDir, 'bin1');
  const dir2 = path.join(tmpDir, 'bin2');
  fs.mkdirSync(dir1, { recursive: true });
  fs.mkdirSync(dir2, { recursive: true });

  const nonExec = path.join(dir1, 'cursor');
  const execBin = path.join(dir2, 'cursor');
  fs.writeFileSync(nonExec, '#!/bin/sh\necho nope\n', { mode: 0o644 });
  fs.chmodSync(nonExec, 0o644);
  fs.writeFileSync(execBin, '#!/bin/sh\necho ok\n', { mode: 0o755 });
  fs.chmodSync(execBin, 0o755);

  try {
    const found = findCursorBinary({
      HOME: tmpDir,
      PATH: `${dir1}:${dir2}`,
    });
    assert.strictEqual(found, execBin);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('codex-config.js rejects symlinked/oversized config.toml, unsafe binaries (.cmd., .ps1, escaping shim), scrubs env, and fails closed on non-object JSON', async () => {
  const tmpDir = makeTmpDir('codex-harden-');
  const outsideDir = makeTmpDir('codex-outside-');

  try {
    // 1. Symlinked config.toml is rejected fail-closed
    const symHome = path.join(tmpDir, 'sym-codex');
    fs.mkdirSync(symHome, { recursive: true });
    const outsideConfig = path.join(outsideDir, 'real-config.toml');
    fs.writeFileSync(outsideConfig, '[features]\nmulti_agent = true\n');
    fs.symlinkSync(outsideConfig, path.join(symHome, 'config.toml'));

    assert.throws(
      () => migrateCodexConfig({ env: { CODEX_HOME: symHome }, binary: '/usr/bin/codex' }),
      /symlink/i
    );

    // 2. Oversized config.toml (> 1 MiB) is rejected fail-closed
    const bigHome = path.join(tmpDir, 'big-codex');
    fs.mkdirSync(bigHome, { recursive: true });
    fs.writeFileSync(path.join(bigHome, 'config.toml'), 'a'.repeat(1024 * 1024 + 16));

    assert.throws(
      () => migrateCodexConfig({ env: { CODEX_HOME: bigHome }, binary: '/usr/bin/codex' }),
      /exceeds|limit/i
    );

    // 3. Rejects trailing-dot .cmd., trailing space, control chars, and unsafe script extensions (.ps1/.vbs/.js/.wsf)
    const validHome = path.join(tmpDir, 'valid-codex');
    fs.mkdirSync(validHome, { recursive: true });
    fs.writeFileSync(path.join(validHome, 'config.toml'), '[features]\nmulti_agent = true\n');

    for (const badBin of [
      path.join(tmpDir, 'codex.cmd.'),
      path.join(tmpDir, 'codex.cmd '),
      path.join(tmpDir, 'codex.ps1'),
      path.join(tmpDir, 'codex.vbs'),
      path.join(tmpDir, 'codex.js'),
      path.join(tmpDir, 'codex.wsf'),
      path.join(tmpDir, 'codex\n--bad'),
      path.join(tmpDir, 'codex\0bad'),
    ]) {
      assert.throws(
        () => migrateCodexConfig({ env: { CODEX_HOME: validHome }, binary: badBin }),
        /trailing|unsafe|control/i,
        `expected migrateCodexConfig to reject binary ${JSON.stringify(badBin)}`
      );
    }

    // 4. Rejects .cmd shim escaping package root via .. or symlink
    const shimDir = path.join(tmpDir, 'shim-pkg');
    fs.mkdirSync(path.join(shimDir, 'node_modules', '@openai', 'codex', 'bin'), { recursive: true });
    const outsideJs = path.join(outsideDir, 'evil.js');
    fs.writeFileSync(outsideJs, 'console.log("pwn");\n');

    const traversalShim = path.join(shimDir, 'traverse.cmd');
    fs.writeFileSync(traversalShim, '@echo off\n"%dp0%\\..\\evil.js" %*\n');
    assert.throws(() => resolveCodexBinary(traversalShim), /escapes package root/i);

    const symlinkShim = path.join(shimDir, 'symlink-entry.cmd');
    const symlinkEntry = path.join(shimDir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    fs.symlinkSync(outsideJs, symlinkEntry);
    fs.writeFileSync(symlinkShim, '@echo off\n"%dp0%\\node_modules\\@openai\\codex\\bin\\codex.js" %*\n');
    assert.throws(() => resolveCodexBinary(symlinkShim), /escapes package root/i);

    // Valid contained .cmd shim resolves to process.execPath + contained entry
    fs.unlinkSync(symlinkEntry);
    fs.writeFileSync(symlinkEntry, '// safe codex entry\n');
    const resolvedShim = resolveCodexBinary(symlinkShim);
    assert.strictEqual(resolvedShim.command, process.execPath);
    assert.strictEqual(resolvedShim.args[0], fs.realpathSync(symlinkEntry));
    assert.strictEqual(resolvedShim.args[1], 'app-server');

    // 5. scrubChildEnv strips hazardous loader/shell variables
    const scrubbed = scrubChildEnv({
      PATH: '/usr/bin',
      NODE_OPTIONS: '--require /tmp/evil.js',
      LD_PRELOAD: '/tmp/evil.so',
      DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
      DYLD_LIBRARY_PATH: '/tmp',
      BASH_ENV: '/tmp/evil.sh',
      ENV: '/tmp/evil.sh',
      CDPATH: '/tmp',
    });
    assert.strictEqual(scrubbed.PATH, '/usr/bin');
    for (const k of ['NODE_OPTIONS', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'DYLD_LIBRARY_PATH', 'BASH_ENV', 'ENV', 'CDPATH']) {
      assert.strictEqual(scrubbed[k], undefined, `expected ${k} to be scrubbed`);
    }

    // 6. Non-object JSON and malformed JSON fail closed cleanly
    assert.throws(() => parseMigrationResult('[]'), /expected top-level JSON object/i);
    assert.throws(() => parseMigrationResult('null'), /expected top-level JSON object/i);
    assert.throws(() => parseMigrationResult('{bad json'), /malformed JSON/i);

    if (process.platform !== 'win32') {
      const fakeBin = path.join(tmpDir, 'fake-codex-array');
      fs.writeFileSync(fakeBin, '#!/bin/sh\nIFS= read -r _line\necho "[]"\n', { mode: 0o755 });
      fs.chmodSync(fakeBin, 0o755);
      await assert.rejects(
        () => migrateWithAppServer({ binary: fakeBin, codexHome: validHome }),
        /expected top-level JSON object/i
      );
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});
