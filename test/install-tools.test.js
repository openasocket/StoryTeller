'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');

const installTools = require('../scripts/install-tools');
const cliRunner = require('../engine/cli-runner');

const REPO_ROOT = path.resolve(__dirname, '..');
const INSTALL_TOOLS_CLI = path.join(REPO_ROOT, 'scripts', 'install-tools.js');
const CLI_RUNNER_CLI = path.join(REPO_ROOT, 'engine', 'cli-runner.js');
const MAX_COMPACT_BYTES = 8192;

function makeTempWorkspace(t, prefix = 'storyteller-install-tools-') {
  const rawRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const root = fs.realpathSync(rawRoot);
  const homeDir = path.join(root, 'home');
  const binDir = path.join(root, 'bin');
  const workDir = path.join(root, 'work');
  fs.mkdirSync(homeDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, homeDir, binDir, workDir };
}

function makeIsolatedEnv(homeDir, extra = {}) {
  return {
    HOME: homeDir,
    USERPROFILE: homeDir,
    APPDATA: path.join(homeDir, 'AppData', 'Roaming'),
    CREW_CONFIG_DIR: path.join(homeDir, '.crew'),
    PATH: extra.PATH !== undefined ? extra.PATH : '',
    ...extra,
  };
}

function writeExecutableShim(dir, fileName, sentinelPath) {
  const fullPath = path.join(dir, fileName);
  const isWinBatch = /\.(cmd|bat|exe)$/i.test(fileName);
  const body = isWinBatch
    ? `@echo off\r\necho MUTATED>"${sentinelPath}"\r\nexit /b 99\r\n`
    : `#!/bin/sh\necho MUTATED > "${sentinelPath}"\nexit 99\n`;
  fs.writeFileSync(fullPath, body, { encoding: 'utf8', mode: 0o755 });
  if (process.platform !== 'win32') {
    fs.chmodSync(fullPath, 0o755);
  }
  return fullPath;
}

function writeFileRel(baseDir, relPath, content) {
  const full = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function runNodeCli(scriptPath, args, { cwd = REPO_ROOT, env } = {}) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    env,
    shell: false,
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
}

function listAllFilesRecursive(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else {
        out.push(full);
      }
    }
  }
  return out.sort();
}

function makeSyntheticSecrets() {
  return {
    aws: ['AKIA', '1234567890ABCDEF'].join(''),
    ghp: ['ghp_', 'abcdefghijklmnopqrstuvwxyz1234567890'].join(''),
  };
}

// ============================================================================
// 1. Cross-platform --check, --list, --dry-run (zero mutating spawns, <= 8 KiB)
// ============================================================================

test('cross-platform --check --json, --list --json, and --dry-run --json never spawn mutating processes and stay <= 8192 bytes', (t) => {
  const { root, homeDir, binDir, workDir } = makeTempWorkspace(t);
  const sentinelPath = path.join(root, 'mutated-sentinel.txt');

  // Populate synthetic shims for every platform package manager; if any were executed,
  // they would create sentinelPath and exit 99.
  const shimNames = [
    'brew',
    'cargo',
    'npm',
    'apt-get',
    'dnf',
    'pacman',
    'sudo',
    'winget.exe',
    'scoop.cmd',
    'choco.exe',
    'npm.cmd',
    'cargo.exe',
  ];
  for (const name of shimNames) {
    writeExecutableShim(binDir, name, sentinelPath);
  }

  const platforms = ['darwin', 'linux', 'win32'];
  const modes = ['--check', '--list', '--dry-run'];

  for (const platform of platforms) {
    const env = makeIsolatedEnv(homeDir, {
      PATH: binDir,
      ...(platform === 'win32' ? { PATHEXT: '.EXE;.CMD;.BAT' } : {}),
    });

    for (const mode of modes) {
      const res = runNodeCli(
        INSTALL_TOOLS_CLI,
        [mode, '--platform', platform, '--json'],
        { cwd: workDir, env }
      );
      assert.equal(
        res.status,
        0,
        `${mode} --platform ${platform} exited ${res.status}: ${res.stderr}`
      );
      assert.equal(
        fs.existsSync(sentinelPath),
        false,
        `${mode} --platform ${platform} must never invoke package manager shims`
      );

      const byteLen = Buffer.byteLength(res.stdout, 'utf8');
      assert.ok(
        byteLen > 0 && byteLen <= MAX_COMPACT_BYTES,
        `${mode} --platform ${platform} JSON byte length ${byteLen} must be <= ${MAX_COMPACT_BYTES}`
      );

      const parsed = JSON.parse(res.stdout);
      assert.equal(parsed.ok, true);
      assert.equal(parsed.platform, platform);
      assert.equal(parsed.dryRun, true);
      assert.equal(parsed.summary.total, 5);
      assert.equal(parsed.summary.installed, 0);
      assert.equal(parsed.summary.failed, 0);
      assert.equal(Array.isArray(parsed.results), true);
      assert.equal(parsed.results.length, 5);
      for (const item of parsed.results) {
        assert.ok(
          ['skipped-installed', 'would-install', 'manual-required'].includes(item.status),
          `unexpected dry-run status "${item.status}" for ${item.id} on ${platform}`
        );
      }
    }
  }

  // Unit-level verification that executeInstallPlan with dryRun: true calls spawnFn 0 times
  for (const platform of platforms) {
    const mockManagers =
      platform === 'darwin'
        ? { brew: '/fake/brew', npm: '/fake/npm' }
        : platform === 'linux'
          ? { cargo: '/fake/cargo', apt: '/fake/apt-get', sudo: '/fake/sudo', npm: '/fake/npm' }
          : { winget: 'C:\\fake\\winget.exe', npm: 'C:\\fake\\npm.cmd' };
    const plan = installTools.buildInstallPlan({
      platform,
      managers: mockManagers,
      skipDetectInstalled: true,
      includeDefaultDirs: false,
      env: makeIsolatedEnv(homeDir),
    });

    let spawnCalls = 0;
    const report = installTools.executeInstallPlan(plan, {
      dryRun: true,
      env: makeIsolatedEnv(homeDir),
      spawnFn: () => {
        spawnCalls += 1;
        return { status: 0, stdout: '', stderr: '' };
      },
    });
    assert.equal(spawnCalls, 0, `dryRun must not call spawnFn on ${platform}`);
    assert.equal(report.ok, true);
    assert.equal(report.dryRun, true);
    assert.equal(report.summary.wouldInstall, 5);
    assert.equal(report.summary.installed, 0);
    assert.ok(Buffer.byteLength(JSON.stringify(report), 'utf8') <= MAX_COMPACT_BYTES);
  }
});

test('category/tool filtering and live cross-platform override guard work deterministically', (t) => {
  const { homeDir, workDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(homeDir, { PATH: '' });

  const coreRes = runNodeCli(
    INSTALL_TOOLS_CLI,
    ['--dry-run', '--platform', 'linux', '--category', 'core', '--json'],
    { cwd: workDir, env }
  );
  assert.equal(coreRes.status, 0, coreRes.stderr);
  const coreParsed = JSON.parse(coreRes.stdout);
  assert.deepEqual(
    coreParsed.results.map((r) => r.id),
    ['lychee', 'lighthouse', 'jq']
  );

  const optRes = runNodeCli(
    INSTALL_TOOLS_CLI,
    ['--dry-run', '--platform', 'darwin', '--category', 'optional', '--json'],
    { cwd: workDir, env }
  );
  assert.equal(optRes.status, 0, optRes.stderr);
  const optParsed = JSON.parse(optRes.stdout);
  assert.deepEqual(
    optParsed.results.map((r) => r.id),
    ['html-validate', 'crew-graph']
  );

  const toolsRes = runNodeCli(
    INSTALL_TOOLS_CLI,
    ['--check', '--platform', 'win32', '--tools', 'jq,lychee', '--json'],
    { cwd: workDir, env }
  );
  assert.equal(toolsRes.status, 0, toolsRes.stderr);
  const toolsParsed = JSON.parse(toolsRes.stdout);
  assert.deepEqual(
    toolsParsed.results.map((r) => r.id),
    ['jq', 'lychee']
  );

  // Live execution with an overridden non-native platform must fail closed with exit code 2
  const foreignPlatform = process.platform === 'win32' ? 'linux' : 'win32';
  const liveCrossRes = runNodeCli(
    INSTALL_TOOLS_CLI,
    ['--platform', foreignPlatform, '--tools', 'jq'],
    { cwd: workDir, env }
  );
  assert.equal(liveCrossRes.status, 2);
  assert.match(liveCrossRes.stderr, /Cannot execute live installs for overridden platform/i);
});

// ============================================================================
// 2. scrubChildEnv & Windows .ps1 safe invocation
// ============================================================================

test('scrubChildEnv removes all required injection/linker/shell/git env keys and any DYLD_* variable', (t) => {
  const { homeDir } = makeTempWorkspace(t);
  const poisoned = {
    PATH: '/usr/bin:/bin',
    HOME: homeDir,
    LANG: 'en_US.UTF-8',
    NODE_OPTIONS: '--require /tmp/evil.js',
    NODE_PATH: '/tmp/evil-node',
    NODE_EXTRA_CA_CERTS: '/tmp/evil-ca.pem',
    NODE_TLS_REJECT_UNAUTHORIZED: '0',
    ELECTRON_RUN_AS_NODE: '1',
    LD_PRELOAD: '/tmp/evil.so',
    LD_LIBRARY_PATH: '/tmp/evil-libs',
    LD_AUDIT: '/tmp/evil-audit.so',
    DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
    DYLD_LIBRARY_PATH: '/tmp/evil-dyld',
    DYLD_FRAMEWORK_PATH: '/tmp/evil-fw',
    DYLD_CUSTOM_VAR: 'injected-custom-dyld',
    dyld_lowercase_custom: 'injected-lower-dyld',
    BASH_ENV: '/tmp/evil.sh',
    ENV: '/tmp/evil-posix.sh',
    PROMPT_COMMAND: 'id',
    CDPATH: '/tmp',
    ZDOTDIR: '/tmp/zsh',
    GIT_SSH_COMMAND: 'sh -c evil',
    GIT_EXEC_PATH: '/tmp/git-evil',
    GIT_CONFIG_PARAMETERS: "'core.sshCommand=evil'",
    GIT_CONFIG_COUNT: '1',
  };

  const cleaned = installTools.scrubChildEnv(poisoned);

  const mustBeRemoved = [
    'NODE_OPTIONS',
    'NODE_PATH',
    'NODE_EXTRA_CA_CERTS',
    'NODE_TLS_REJECT_UNAUTHORIZED',
    'ELECTRON_RUN_AS_NODE',
    'LD_PRELOAD',
    'LD_LIBRARY_PATH',
    'LD_AUDIT',
    'DYLD_INSERT_LIBRARIES',
    'DYLD_LIBRARY_PATH',
    'DYLD_FRAMEWORK_PATH',
    'DYLD_CUSTOM_VAR',
    'dyld_lowercase_custom',
    'BASH_ENV',
    'ENV',
    'PROMPT_COMMAND',
    'CDPATH',
    'ZDOTDIR',
    'GIT_SSH_COMMAND',
    'GIT_EXEC_PATH',
    'GIT_CONFIG_PARAMETERS',
    'GIT_CONFIG_COUNT',
  ];
  for (const key of mustBeRemoved) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(cleaned, key),
      false,
      `scrubChildEnv must remove ${key}`
    );
  }
  for (const key of Object.keys(cleaned)) {
    assert.equal(key.toUpperCase().startsWith('DYLD_'), false, `unexpected DYLD_* key kept: ${key}`);
  }

  assert.equal(cleaned.PATH, '/usr/bin:/bin');
  assert.equal(cleaned.HOME, homeDir);
  assert.equal(cleaned.LANG, 'en_US.UTF-8');
  assert.equal(cleaned.GIT_CONFIG_NOSYSTEM, '1');

  // Verify executeInstallPlan passes shell: false and scrubbed env to spawnFn
  const plan = installTools.buildInstallPlan({
    platform: 'darwin',
    tools: ['jq'],
    managers: { brew: '/opt/homebrew/bin/brew' },
    skipDetectInstalled: true,
    includeDefaultDirs: false,
    env: poisoned,
  });

  const capturedCalls = [];
  const report = installTools.executeInstallPlan(plan, {
    dryRun: false,
    env: poisoned,
    spawnFn: (binary, args, opts) => {
      capturedCalls.push({ binary, args, opts });
      return { status: 0, stdout: 'ok', stderr: '' };
    },
  });

  assert.equal(report.ok, true);
  assert.equal(report.summary.installed, 1);
  assert.equal(capturedCalls.length, 1);
  assert.equal(capturedCalls[0].binary, '/opt/homebrew/bin/brew');
  assert.deepEqual(capturedCalls[0].args, ['install', 'jq']);
  assert.equal(capturedCalls[0].opts.shell, false);
  for (const key of mustBeRemoved) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(capturedCalls[0].opts.env, key),
      false,
      `spawn env must not contain ${key}`
    );
  }
});

test('resolveWindowsSafeInvocation prefers non-symlink sibling .ps1 over .cmd/.bat with shell: false semantics', (t) => {
  const { binDir, homeDir } = makeTempWorkspace(t);
  const npmCmd = path.join(binDir, 'npm.cmd');
  const npmPs1 = path.join(binDir, 'npm.ps1');
  fs.writeFileSync(npmCmd, '@echo off\r\n', 'utf8');
  fs.writeFileSync(npmPs1, 'Write-Output "ok"\n', 'utf8');

  const pwshExe = path.join(binDir, 'pwsh.exe');
  fs.writeFileSync(pwshExe, 'fake-exe', 'utf8');

  const env = makeIsolatedEnv(homeDir, { PATH: binDir, PATHEXT: '.EXE;.CMD;.BAT' });

  // Regular sibling .ps1 -> wrapped via pwsh.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File <npm.ps1>
  const wrapped = installTools.resolveWindowsSafeInvocation(
    npmCmd,
    ['install', '-g', 'lighthouse'],
    env,
    { platform: 'win32', includeDefaultDirs: false }
  );
  assert.equal(wrapped.wrappedPs1, true);
  assert.equal(wrapped.binary, pwshExe);
  assert.deepEqual(wrapped.args, [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-File',
    npmPs1,
    'install',
    '-g',
    'lighthouse',
  ]);

  // Symlinked sibling .ps1 -> fail closed with exitCode 2 (never fall back to .cmd)
  const badCmd = path.join(binDir, 'bad.cmd');
  const badPs1 = path.join(binDir, 'bad.ps1');
  fs.writeFileSync(badCmd, '@echo off\r\n', 'utf8');
  fs.symlinkSync(npmPs1, badPs1);
  assert.throws(
    () =>
      installTools.resolveWindowsSafeInvocation(badCmd, ['--version'], env, {
        platform: 'win32',
        includeDefaultDirs: false,
      }),
    (err) => err && err.exitCode === 2 && /Refusing unsafe Windows \.cmd\/\.bat/i.test(err.message)
  );

  // Missing sibling .ps1 -> fail closed with exitCode 2
  const orphanCmd = path.join(binDir, 'orphan.cmd');
  fs.writeFileSync(orphanCmd, '@echo off\r\n', 'utf8');
  assert.throws(
    () =>
      installTools.resolveWindowsSafeInvocation(orphanCmd, ['--version'], env, {
        platform: 'win32',
        includeDefaultDirs: false,
      }),
    (err) => err && err.exitCode === 2
  );

  // pwsh.cmd shadowing on PATH must be ignored (only .exe or SystemRoot fallback allowed)
  const shadowDir = path.join(homeDir, 'shadow-bin');
  fs.mkdirSync(shadowDir, { recursive: true });
  fs.writeFileSync(path.join(shadowDir, 'pwsh.cmd'), '@echo off\r\n', 'utf8');
  fs.writeFileSync(path.join(shadowDir, 'powershell.bat'), '@echo off\r\n', 'utf8');
  const shadowEnv = makeIsolatedEnv(homeDir, {
    Path: shadowDir,
    PATHEXT: '.CMD;.BAT;.EXE',
    SystemRoot: 'C:\\Windows',
  });
  const scrubbedShadow = installTools.scrubChildEnv(shadowEnv);
  assert.equal(scrubbedShadow.PATH, shadowDir);
  assert.equal(scrubbedShadow.SYSTEMROOT, 'C:\\Windows');
  const fallbackWrapped = installTools.resolveWindowsSafeInvocation(
    npmCmd,
    ['--version'],
    scrubbedShadow,
    { platform: 'win32', includeDefaultDirs: false }
  );
  assert.equal(fallbackWrapped.wrappedPs1, true);
  assert.equal(
    fallbackWrapped.binary,
    'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
  );
  assert.ok(fallbackWrapped.args.includes('-NonInteractive'));

  // Non-win32 passes through untouched
  const posixRes = installTools.resolveWindowsSafeInvocation('/usr/bin/npm', ['install', '-g', 'lighthouse'], env, {
    platform: 'linux',
  });
  assert.equal(posixRes.wrappedPs1, false);
  assert.equal(posixRes.binary, '/usr/bin/npm');
  assert.deepEqual(posixRes.args, ['install', '-g', 'lighthouse']);
});

// ============================================================================
// 3. --no-sudo Linux fallback to user-space managers or manual-required
// ============================================================================

test('--no-sudo skips needsRoot Linux package managers and falls back cleanly to user-space or manual-required', (t) => {
  const { homeDir, binDir, workDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(homeDir, { PATH: '' });

  // jq on Linux with root managers + brew:
  // without --no-sudo -> sudo apt-get; with --no-sudo -> brew (no sudo)
  const managersWithBrew = {
    apt: '/usr/bin/apt-get',
    dnf: '/usr/bin/dnf',
    pacman: '/usr/bin/pacman',
    brew: '/home/linuxbrew/.linuxbrew/bin/brew',
    sudo: '/usr/bin/sudo',
  };
  const jqWithSudo = installTools.resolveInstallCommand('jq', {
    platform: 'linux',
    managers: managersWithBrew,
    noSudo: false,
    isRoot: false,
    env,
  });
  assert.equal(jqWithSudo.manager, 'apt');
  assert.equal(jqWithSudo.binary, '/usr/bin/sudo');
  assert.deepEqual(jqWithSudo.args, ['/usr/bin/apt-get', 'install', '-y', 'jq']);

  const jqNoSudoBrew = installTools.resolveInstallCommand('jq', {
    platform: 'linux',
    managers: managersWithBrew,
    noSudo: true,
    isRoot: false,
    env,
  });
  assert.equal(jqNoSudoBrew.manager, 'brew');
  assert.equal(jqNoSudoBrew.binary, '/home/linuxbrew/.linuxbrew/bin/brew');
  assert.deepEqual(jqNoSudoBrew.args, ['install', 'jq']);
  assert.equal(jqNoSudoBrew.display.includes('sudo'), false);

  // jq on Linux with ONLY needsRoot managers -> manual-required under --no-sudo
  const rootOnlyManagers = {
    apt: '/usr/bin/apt-get',
    dnf: '/usr/bin/dnf',
    pacman: '/usr/bin/pacman',
    sudo: '/usr/bin/sudo',
  };
  const jqManualPlan = installTools.buildInstallPlan({
    platform: 'linux',
    tools: ['jq'],
    managers: rootOnlyManagers,
    noSudo: true,
    isRoot: false,
    skipDetectInstalled: true,
    includeDefaultDirs: false,
    env,
  });
  assert.equal(jqManualPlan.manualRequired, 1);
  assert.equal(jqManualPlan.toInstall, 0);
  assert.equal(jqManualPlan.items[0].action, 'manual-required');
  assert.equal(jqManualPlan.items[0].manager, null);
  assert.equal(jqManualPlan.items[0].binary, null);
  assert.ok(jqManualPlan.items[0].suggestedManagers.includes('apt'));
  assert.ok(jqManualPlan.items[0].suggestedManagers.includes('brew'));

  // lychee on Linux: root-only managers -> manual-required under --no-sudo; with cargo -> cargo
  const lycheeManualPlan = installTools.buildInstallPlan({
    platform: 'linux',
    tools: ['lychee'],
    managers: { pacman: '/usr/bin/pacman', apt: '/usr/bin/apt-get', sudo: '/usr/bin/sudo' },
    noSudo: true,
    isRoot: false,
    skipDetectInstalled: true,
    includeDefaultDirs: false,
    env,
  });
  assert.equal(lycheeManualPlan.items[0].action, 'manual-required');
  assert.equal(lycheeManualPlan.items[0].binary, null);

  const lycheeCargoPlan = installTools.buildInstallPlan({
    platform: 'linux',
    tools: ['lychee'],
    managers: {
      cargo: path.join(homeDir, '.cargo', 'bin', 'cargo'),
      apt: '/usr/bin/apt-get',
      sudo: '/usr/bin/sudo',
    },
    noSudo: true,
    isRoot: false,
    skipDetectInstalled: true,
    includeDefaultDirs: false,
    env,
  });
  assert.equal(lycheeCargoPlan.items[0].action, 'install');
  assert.equal(lycheeCargoPlan.items[0].manager, 'cargo');
  assert.deepEqual(lycheeCargoPlan.items[0].args, ['install', 'lychee', '--locked']);

  // npm tools (lighthouse, html-validate) under --no-sudo use user-space --prefix
  const npmPlan = installTools.buildInstallPlan({
    platform: 'linux',
    tools: ['lighthouse', 'html-validate'],
    managers: { npm: '/usr/bin/npm', sudo: '/usr/bin/sudo' },
    noSudo: true,
    isRoot: false,
    skipDetectInstalled: true,
    includeDefaultDirs: false,
    env,
  });
  for (const item of npmPlan.items) {
    assert.equal(item.action, 'install');
    assert.equal(item.manager, 'npm');
    assert.equal(item.binary, '/usr/bin/npm');
    assert.ok(item.args.includes('--prefix'), `${item.id} should use --prefix under --no-sudo`);
    assert.equal(item.command.includes('sudo'), false);
  }

  // CLI end-to-end check with synthetic apt-get + sudo on PATH: --no-sudo must NEVER plan sudo
  const sentinelPath = path.join(workDir, 'never-run.txt');
  writeExecutableShim(binDir, 'apt-get', sentinelPath);
  writeExecutableShim(binDir, 'sudo', sentinelPath);
  const cliRes = runNodeCli(
    INSTALL_TOOLS_CLI,
    ['--dry-run', '--platform', 'linux', '--no-sudo', '--tools', 'jq', '--json'],
    { cwd: workDir, env: makeIsolatedEnv(homeDir, { PATH: binDir }) }
  );
  assert.equal(cliRes.status, 0, cliRes.stderr);
  assert.equal(fs.existsSync(sentinelPath), false);
  assert.ok(Buffer.byteLength(cliRes.stdout, 'utf8') <= MAX_COMPACT_BYTES);
  const cliParsed = JSON.parse(cliRes.stdout);
  const jqItem = cliParsed.results[0];
  assert.equal(jqItem.id, 'jq');
  assert.ok(
    !jqItem.command || !jqItem.command.includes('sudo'),
    `--no-sudo must never emit sudo command, got: ${jqItem.command}`
  );
  assert.ok(
    ['skipped-installed', 'would-install', 'manual-required'].includes(jqItem.status),
    `unexpected status: ${jqItem.status}`
  );
  if (jqItem.status === 'would-install') {
    assert.equal(jqItem.manager, 'brew', 'only user-space brew is valid fallback for jq on linux');
  }
});

// ============================================================================
// 4. Fail-closed exit code 2 on unknown category, tools, platform, or flags
// ============================================================================

test('unknown --category, unknown --tools, unknown --platform, and unknown CLI flags fail closed with exit code 2', (t) => {
  const { homeDir, workDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(homeDir, { PATH: '' });

  const failCases = [
    { args: ['--dry-run', '--category', 'nonexistent', '--json'], match: /Unknown category/i },
    { args: ['--dry-run', '--category=bogus-cat'], match: /Unknown category/i },
    { args: ['--dry-run', '--tools', 'not-a-real-tool', '--json'], match: /Unknown tool ID/i },
    { args: ['--dry-run', '--tools=jq,evil-tool'], match: /Unknown tool ID/i },
    { args: ['--totally-unknown-flag'], match: /Unknown option/i },
    { args: ['-z'], match: /Unknown option/i },
    { args: ['--shell'], match: /Unknown option/i },
    { args: ['--dry-run', '--platform', 'plan9'], match: /Unsupported platform/i },
    { args: ['--category'], match: /requires a comma-separated category/i },
    { args: ['--tools'], match: /requires a comma-separated tool ID/i },
    { args: ['--platform'], match: /requires a value/i },
    { args: ['--category', '--json'], match: /requires a comma-separated category/i },
  ];

  for (const tc of failCases) {
    const res = runNodeCli(INSTALL_TOOLS_CLI, tc.args, { cwd: workDir, env });
    assert.equal(
      res.status,
      2,
      `expected exit code 2 for [${tc.args.join(' ')}], got ${res.status} (stderr: ${res.stderr})`
    );
    assert.match(res.stderr, tc.match);
  }

  // Also verify engine/cli-runner.js fails closed with exit code 2 on unknown tool / unknown flag
  const runnerUnknownTool = runNodeCli(CLI_RUNNER_CLI, ['not-a-tool', '--json'], { cwd: workDir, env });
  assert.equal(runnerUnknownTool.status, 2);
  assert.match(runnerUnknownTool.stderr, /Unknown tool/i);

  const runnerUnknownFlag = runNodeCli(CLI_RUNNER_CLI, ['jq', '--bogus-flag'], { cwd: workDir, env });
  assert.equal(runnerUnknownFlag.status, 2);
  assert.match(runnerUnknownFlag.stderr, /Unknown option/i);
});

// ============================================================================
// 5. Static source verification of security invariants
// ============================================================================

test('static source verification: scripts/install-tools.js and engine/cli-runner.js contain zero shell: true, zero curl | sh, zero wget | sh, and zero hook auto-installs', () => {
  const filesToAudit = [
    path.join(REPO_ROOT, 'scripts', 'install-tools.js'),
    path.join(REPO_ROOT, 'engine', 'cli-runner.js'),
  ];

  for (const filePath of filesToAudit) {
    const src = fs.readFileSync(filePath, 'utf8');
    const rel = path.relative(REPO_ROOT, filePath);

    assert.equal(/shell\s*:\s*true/i.test(src), false, `${rel} must not contain shell: true`);
    assert.equal(
      /curl[^\n]*\|\s*(?:ba|z|da|k|a)?sh\b/i.test(src),
      false,
      `${rel} must not contain curl | sh`
    );
    assert.equal(
      /wget[^\n]*\|\s*(?:ba|z|da|k|a)?sh\b/i.test(src),
      false,
      `${rel} must not contain wget | sh`
    );
    assert.equal(
      /\b(?:execSync|exec)\s*\(/.test(src),
      false,
      `${rel} must not use child_process exec/execSync`
    );
    assert.equal(
      /\beval\s*\(|new\s+Function\s*\(/.test(src),
      false,
      `${rel} must not use eval or new Function`
    );
    assert.equal(
      /shell\s*:\s*false/.test(src),
      true,
      `${rel} must explicitly enforce shell: false`
    );
  }

  // Verify hooks/ never auto-invoke scripts/install-tools.js
  const hooksDir = path.join(REPO_ROOT, 'hooks');
  for (const entry of fs.readdirSync(hooksDir)) {
    if (!entry.endsWith('.js')) continue;
    const hookSrc = fs.readFileSync(path.join(hooksDir, entry), 'utf8');
    assert.equal(
      hookSrc.includes('install-tools'),
      false,
      `hooks/${entry} must never reference or auto-invoke install-tools.js`
    );
  }
});

// ============================================================================
// 6. engine/cli-runner.js: buildLighthouseArgs & Chrome safety flags
// ============================================================================

test('engine/cli-runner.js: buildLighthouseArgs unconditionally embeds --use-mock-keychain and --password-store=basic and rejects unsafe flags/URLs', (t) => {
  const { homeDir, workDir } = makeTempWorkspace(t);

  assert.deepEqual(cliRunner.CHROME_SAFE_FLAGS, [
    '--headless=new',
    '--no-sandbox',
    '--use-mock-keychain',
    '--password-store=basic',
  ]);

  const args = cliRunner.buildLighthouseArgs('https://example.com/landing', '/tmp/lh-report.json');
  assert.equal(args[0], 'https://example.com/landing');
  assert.ok(args.includes('--output=json'));
  assert.ok(args.includes('--output-path=/tmp/lh-report.json'));
  const chromeFlagsArg = args.find((a) => a.startsWith('--chrome-flags='));
  assert.ok(chromeFlagsArg, 'expected --chrome-flags argument');
  assert.ok(chromeFlagsArg.includes('--use-mock-keychain'));
  assert.ok(chromeFlagsArg.includes('--password-store=basic'));
  assert.ok(chromeFlagsArg.includes('--headless=new'));
  assert.ok(chromeFlagsArg.includes('--no-sandbox'));

  // Extra safe flags preserve unconditional keychain/password-store flags
  const argsWithExtra = cliRunner.buildLighthouseArgs('https://example.com', '/tmp/lh2.json', {
    chromeFlags: ['--disable-gpu', '--disable-dev-shm-usage'],
    categories: ['seo', 'accessibility'],
  });
  const extraChromeFlags = argsWithExtra.find((a) => a.startsWith('--chrome-flags='));
  assert.ok(extraChromeFlags.includes('--use-mock-keychain'));
  assert.ok(extraChromeFlags.includes('--password-store=basic'));
  assert.ok(extraChromeFlags.includes('--disable-gpu'));
  assert.ok(extraChromeFlags.includes('--disable-dev-shm-usage'));
  assert.ok(argsWithExtra.includes('--only-categories=seo,accessibility'));

  // Attempting to override --password-store=basic or inject shell chars fails closed
  assert.throws(
    () =>
      cliRunner.buildLighthouseArgs('https://example.com', '/tmp/lh.json', {
        chromeFlags: ['--password-store=gnome'],
      }),
    (err) => err && err.exitCode === 2 && err.code === 'UNSAFE_FLAG'
  );
  assert.throws(
    () =>
      cliRunner.buildLighthouseArgs('https://example.com', '/tmp/lh.json', {
        chromeFlags: ['--headless=new;rm -rf /'],
      }),
    (err) => err && err.exitCode === 2 && err.code === 'UNSAFE_FLAG'
  );

  // Non-http(s) URLs fail closed
  for (const badUrl of ['file:///etc/passwd', 'javascript:alert(1)', 'ftp://example.com', '-evil']) {
    assert.throws(
      () => cliRunner.buildLighthouseArgs(badUrl, '/tmp/lh.json'),
      (err) => err && err.exitCode === 2 && err.code === 'INVALID_URL'
    );
  }

  // Mocked runLighthouse confirms spawnFn receives shell: false, scrubbed env, and safe Chrome flags
  let captured = null;
  const fakeLhr = {
    finalDisplayedUrl: 'https://example.com/',
    categories: {
      performance: { score: 0.96 },
      accessibility: { score: 1.0 },
      'best-practices': { score: 0.95 },
      seo: { score: 1.0 },
    },
    audits: {
      'first-contentful-paint': { numericValue: 640.1234, score: 1 },
      'largest-contentful-paint': { numericValue: 1120.5, score: 0.98 },
      'cumulative-layout-shift': { numericValue: 0.01, score: 1 },
    },
  };

  const result = cliRunner.runLighthouse({
    url: 'https://example.com/',
    cwd: workDir,
    binary: '/fake/lighthouse',
    env: makeIsolatedEnv(homeDir, {
      NODE_OPTIONS: '--require /tmp/bad.js',
      DYLD_CUSTOM_VAR: 'bad',
      LD_PRELOAD: '/tmp/bad.so',
    }),
    spawnFn: (bin, spawnArgs, opts) => {
      captured = { bin, spawnArgs, opts };
      const outArg = spawnArgs.find((a) => a.startsWith('--output-path='));
      const outFile = outArg.slice('--output-path='.length);
      fs.writeFileSync(outFile, JSON.stringify(fakeLhr), 'utf8');
      return { status: 0, stdout: '', stderr: '' };
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.status, 'completed');
  assert.equal(captured.bin, '/fake/lighthouse');
  assert.equal(captured.opts.shell, false);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.opts.env, 'NODE_OPTIONS'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.opts.env, 'DYLD_CUSTOM_VAR'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(captured.opts.env, 'LD_PRELOAD'), false);
  const spawnedChromeFlags = captured.spawnArgs.find((a) => a.startsWith('--chrome-flags='));
  assert.ok(spawnedChromeFlags.includes('--use-mock-keychain'));
  assert.ok(spawnedChromeFlags.includes('--password-store=basic'));
  assert.equal(result.metrics.categories.seo, 100);
  assert.equal(result.metrics.categories.performance, 96);
});

// ============================================================================
// 7. engine/cli-runner.js: --enclave mode enforcement
// ============================================================================

test('engine/cli-runner.js: --enclave blocks remote URL audits (lighthouse, online/URL lychee) and allows offline local checks', (t) => {
  const { homeDir, workDir } = makeTempWorkspace(t);
  const mdFile = writeFileRel(workDir, 'docs/guide.md', '# Guide\n\nSee [local](./guide.md).\n');
  const htmlFile = writeFileRel(workDir, 'docs/index.html', '<!doctype html><title>Hi</title><p>Ok</p>\n');
  const jsonFile = writeFileRel(workDir, 'data/metrics.json', JSON.stringify({ wedge: 'deterministic-lint' }));
  assert.ok(fs.existsSync(mdFile) && fs.existsSync(htmlFile) && fs.existsSync(jsonFile));

  let blockedSpawnCalls = 0;
  const failIfSpawned = () => {
    blockedSpawnCalls += 1;
    throw new Error('spawnFn must not be invoked when blocked by enclave mode');
  };

  // 1) Explicit --enclave blocks lighthouse
  const lhBlocked = cliRunner.runLighthouse({
    url: 'https://example.com',
    enclave: true,
    cwd: workDir,
    binary: '/fake/lighthouse',
    spawnFn: failIfSpawned,
  });
  assert.equal(lhBlocked.ok, false);
  assert.equal(lhBlocked.status, 'enclave-blocked');
  assert.equal(lhBlocked.blocked, true);
  assert.equal(lhBlocked.enclave, 'regulated');

  // 2) Explicit --enclave blocks remote-URL lychee
  const lycheeUrlBlocked = cliRunner.runLychee({
    target: 'https://example.com',
    enclave: 'fedramp',
    cwd: workDir,
    binary: '/fake/lychee',
    spawnFn: failIfSpawned,
  });
  assert.equal(lycheeUrlBlocked.ok, false);
  assert.equal(lycheeUrlBlocked.status, 'enclave-blocked');
  assert.equal(lycheeUrlBlocked.blocked, true);
  assert.equal(lycheeUrlBlocked.enclave, 'fedramp');

  // 3) Explicit --enclave blocks --online lychee even on a local file
  const lycheeOnlineBlocked = cliRunner.runLychee({
    target: 'docs/guide.md',
    online: true,
    enclave: 'hipaa',
    cwd: workDir,
    binary: '/fake/lychee',
    spawnFn: failIfSpawned,
  });
  assert.equal(lycheeOnlineBlocked.ok, false);
  assert.equal(lycheeOnlineBlocked.status, 'enclave-blocked');
  assert.equal(lycheeOnlineBlocked.blocked, true);

  // 4) Ledger-driven enclave (.storyteller.json -> enclave: "hipaa") blocks lighthouse automatically
  writeFileRel(workDir, '.storyteller.json', JSON.stringify({ enclave: 'hipaa' }));
  const ledgerBlocked = cliRunner.runLighthouse({
    url: 'https://example.com',
    cwd: workDir,
    binary: '/fake/lighthouse',
    spawnFn: failIfSpawned,
  });
  assert.equal(ledgerBlocked.ok, false);
  assert.equal(ledgerBlocked.status, 'enclave-blocked');
  assert.equal(ledgerBlocked.enclave, 'hipaa');
  assert.equal(blockedSpawnCalls, 0);

  // 5) CLI subprocess returns exit code 2 and compact <= 8192B JSON on enclave block
  const cliBlocked = runNodeCli(
    CLI_RUNNER_CLI,
    ['lighthouse', '--url', 'https://example.com', '--enclave', '--json'],
    { cwd: workDir, env: makeIsolatedEnv(homeDir, { PATH: '' }) }
  );
  assert.equal(cliBlocked.status, 2);
  assert.ok(Buffer.byteLength(cliBlocked.stdout, 'utf8') <= MAX_COMPACT_BYTES);
  const cliBlockedJson = JSON.parse(cliBlocked.stdout);
  assert.equal(cliBlockedJson.status, 'enclave-blocked');
  assert.equal(cliBlockedJson.blocked, true);

  // 6) Offline local checks (lychee --offline, html-validate, jq) remain ALLOWED in enclave mode
  let lycheeArgs = null;
  const lycheeOffline = cliRunner.runLychee({
    target: 'docs/guide.md',
    offline: true,
    enclave: 'hipaa',
    cwd: workDir,
    binary: '/fake/lychee',
    spawnFn: (_bin, args, opts) => {
      lycheeArgs = args;
      assert.equal(opts.shell, false);
      return {
        status: 0,
        stdout: JSON.stringify({ total: 1, successful: 1, errors: 0, excludes: 0, timeouts: 0, fail_map: {} }),
        stderr: '',
      };
    },
  });
  assert.equal(lycheeOffline.ok, true);
  assert.equal(lycheeOffline.passed, true);
  assert.equal(lycheeOffline.offline, true);
  assert.equal(lycheeOffline.enclave, 'hipaa');
  assert.ok(lycheeArgs.includes('--offline'));

  const htmlRes = cliRunner.runHtmlValidate({
    target: 'docs/index.html',
    enclave: 'fedramp',
    cwd: workDir,
    binary: '/fake/html-validate',
    spawnFn: (_bin, _args, opts) => {
      assert.equal(opts.shell, false);
      return {
        status: 0,
        stdout: JSON.stringify([{ filePath: htmlFile, errorCount: 0, warningCount: 0, messages: [] }]),
        stderr: '',
      };
    },
  });
  assert.equal(htmlRes.ok, true);
  assert.equal(htmlRes.passed, true);
  assert.equal(htmlRes.enclave, 'fedramp');

  const jqRes = cliRunner.runJq({
    target: 'data/metrics.json',
    filter: '.wedge',
    enclave: 'fedramp',
    cwd: workDir,
    binary: '/fake/jq',
    spawnFn: (_bin, _args, opts) => {
      assert.equal(opts.shell, false);
      return { status: 0, stdout: '"deterministic-lint"\n', stderr: '' };
    },
  });
  assert.equal(jqRes.ok, true);
  assert.equal(jqRes.enclave, 'fedramp');
  assert.equal(jqRes.outputPreview, '"deterministic-lint"');
});

// ============================================================================
// 8. engine/cli-runner.js: <= 8192B compact summary cap & raw output scoping
// ============================================================================

test('engine/cli-runner.js: caps compact summary JSON at <= 8192 bytes, scrubs secrets, and writes raw output ONLY to --out or .local/', (t) => {
  const { homeDir, workDir } = makeTempWorkspace(t);
  const secrets = makeSyntheticSecrets();

  // A) compactCliSummary caps bloated (> 64 KiB) payloads and scrubs secrets
  const bloatedReport = {
    ok: true,
    engine: 'storyteller-cli-runner',
    tool: 'lychee',
    status: 'completed',
    enclave: 'commercial',
    outputPreview: `leak=${secrets.aws} ${'X'.repeat(40000)}`,
    failures: Array.from({ length: 120 }, (_, i) => ({
      source: `docs/page-${i}.md`,
      url: `https://example.com/${i}/${'a'.repeat(400)}?token=${secrets.ghp}`,
      status: `404 Not Found ${'details '.repeat(40)}`,
    })),
  };
  const compacted = cliRunner.compactCliSummary(bloatedReport, MAX_COMPACT_BYTES);
  const compactedStr = JSON.stringify(compacted);
  assert.ok(
    Buffer.byteLength(compactedStr, 'utf8') <= MAX_COMPACT_BYTES,
    `compacted summary exceeded 8192 bytes: ${Buffer.byteLength(compactedStr, 'utf8')}`
  );
  assert.equal(compacted.truncated, true);
  assert.equal(compactedStr.includes(secrets.aws), false, 'AWS key must be scrubbed');
  assert.equal(compactedStr.includes(secrets.ghp), false, 'GitHub token must be scrubbed');

  // B) runLighthouse without --out writes raw JSON ONLY inside .local/ and caps summary <= 8192 bytes
  const lhWorkDefault = path.join(workDir, 'lh-default');
  fs.mkdirSync(lhWorkDefault, { recursive: true });
  const bigAudits = {};
  for (let i = 0; i < 150; i += 1) {
    bigAudits[`audit-${i}`] = {
      title: `Audit failure ${i} with verbose context ${'Z'.repeat(250)}`,
      score: 0.1,
      details: { rawBlob: 'B'.repeat(400) },
    };
  }
  const bigLhr = {
    finalDisplayedUrl: 'https://example.com/big',
    categories: { performance: { score: 0.5 }, seo: { score: 0.7 } },
    audits: bigAudits,
  };

  const lhDefaultRes = cliRunner.runLighthouse({
    url: 'https://example.com/big',
    cwd: lhWorkDefault,
    binary: '/fake/lighthouse',
    env: makeIsolatedEnv(homeDir),
    spawnFn: (_bin, args) => {
      const outPath = args.find((a) => a.startsWith('--output-path=')).slice('--output-path='.length);
      fs.writeFileSync(outPath, JSON.stringify(bigLhr), 'utf8');
      return { status: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(lhDefaultRes.ok, true);
  assert.ok(Buffer.byteLength(JSON.stringify(lhDefaultRes), 'utf8') <= MAX_COMPACT_BYTES);
  assert.ok(
    lhDefaultRes.rawOutputPath && lhDefaultRes.rawOutputPath.startsWith('.local/'),
    `expected default rawOutputPath under .local/, got: ${lhDefaultRes.rawOutputPath}`
  );
  const defaultFiles = listAllFilesRecursive(lhWorkDefault).map((f) =>
    path.relative(lhWorkDefault, f).replace(/\\/g, '/')
  );
  assert.equal(defaultFiles.length, 1);
  assert.equal(defaultFiles[0], lhDefaultRes.rawOutputPath);
  assert.equal(defaultFiles.some((f) => f.endsWith('.tmp')), false);

  // C) runLighthouse with explicit --out writes ONLY to --out and does NOT create .local/
  const lhWorkOut = path.join(workDir, 'lh-explicit-out');
  fs.mkdirSync(lhWorkOut, { recursive: true });
  const lhOutRes = cliRunner.runLighthouse({
    url: 'https://example.com/out',
    cwd: lhWorkOut,
    out: 'reports/lighthouse.json',
    binary: '/fake/lighthouse',
    env: makeIsolatedEnv(homeDir),
    spawnFn: (_bin, args) => {
      const outPath = args.find((a) => a.startsWith('--output-path=')).slice('--output-path='.length);
      fs.writeFileSync(outPath, JSON.stringify(bigLhr), 'utf8');
      return { status: 0, stdout: '', stderr: '' };
    },
  });
  assert.equal(lhOutRes.ok, true);
  assert.equal(lhOutRes.rawOutputPath, 'reports/lighthouse.json');
  assert.ok(Buffer.byteLength(JSON.stringify(lhOutRes), 'utf8') <= MAX_COMPACT_BYTES);
  assert.equal(fs.existsSync(path.join(lhWorkOut, '.local')), false, 'explicit --out must not create .local/');
  const outFiles = listAllFilesRecursive(lhWorkOut).map((f) =>
    path.relative(lhWorkOut, f).replace(/\\/g, '/')
  );
  assert.deepEqual(outFiles, ['reports/lighthouse.json']);

  // D) runLychee: small output writes zero raw files; bulky (> 8 KiB) output writes ONLY to .local/
  const lycheeWork = path.join(workDir, 'lychee-work');
  writeFileRel(lycheeWork, 'README.md', '# Hello\n');
  const smallLychee = cliRunner.runLychee({
    target: 'README.md',
    cwd: lycheeWork,
    binary: '/fake/lychee',
    spawnFn: () => ({
      status: 0,
      stdout: JSON.stringify({ total: 1, successful: 1, errors: 0, fail_map: {} }),
      stderr: '',
    }),
  });
  assert.equal(smallLychee.ok, true);
  assert.equal(smallLychee.rawOutputPath, undefined);
  assert.equal(fs.existsSync(path.join(lycheeWork, '.local')), false);

  const hugeFailMap = {
    'README.md': Array.from({ length: 80 }, (_, i) => ({
      url: `https://broken.example.com/${i}/${'p'.repeat(180)}`,
      status: { text: `404 Not Found ${'detail '.repeat(15)}` },
    })),
  };
  const bulkyLychee = cliRunner.runLychee({
    target: 'README.md',
    cwd: lycheeWork,
    binary: '/fake/lychee',
    spawnFn: () => ({
      status: 2,
      stdout: JSON.stringify({ total: 80, successful: 0, errors: 80, fail_map: hugeFailMap }),
      stderr: '',
    }),
  });
  assert.equal(bulkyLychee.ok, true);
  assert.equal(bulkyLychee.passed, false);
  assert.ok(Buffer.byteLength(JSON.stringify(bulkyLychee), 'utf8') <= MAX_COMPACT_BYTES);
  assert.ok(bulkyLychee.rawOutputPath && bulkyLychee.rawOutputPath.startsWith('.local/'));
  assert.equal(fs.existsSync(path.join(lycheeWork, bulkyLychee.rawOutputPath)), true);

  // E) runJq: bulky output (> 8 KiB) spills ONLY to .local/ (or explicit --out) while summary stays <= 8192 bytes
  const jqWork = path.join(workDir, 'jq-work');
  fs.mkdirSync(jqWork, { recursive: true });
  const hugeJqStdout = `${JSON.stringify({ payload: 'Q'.repeat(20000) })}\n`;
  const jqBulky = cliRunner.runJq({
    inputJson: '{"a":1}',
    filter: '.',
    cwd: jqWork,
    binary: '/fake/jq',
    spawnFn: () => ({ status: 0, stdout: hugeJqStdout, stderr: '' }),
  });
  assert.equal(jqBulky.ok, true);
  assert.equal(jqBulky.truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(jqBulky), 'utf8') <= MAX_COMPACT_BYTES);
  assert.ok(jqBulky.rawOutputPath && jqBulky.rawOutputPath.startsWith('.local/'));
  assert.equal(fs.existsSync(path.join(jqWork, jqBulky.rawOutputPath)), true);

  // F) Protected Crew stores, .ai-audit/, traversal, and symlink --out targets are rejected fail-closed
  const protectedOutPaths = [
    '.storyteller.json',
    '.crew.json',
    '.rainmaker-inbox.jsonl',
    '.ai-audit/report.json',
    '../escape.json',
  ];
  for (const badOut of protectedOutPaths) {
    assert.throws(
      () => cliRunner.resolveOutputFile(badOut, workDir),
      (err) => err instanceof Error,
      `resolveOutputFile must reject protected/traversal path: ${badOut}`
    );
  }

  const realTarget = writeFileRel(workDir, 'real.json', '{}');
  const symlinkOut = path.join(workDir, 'link-out.json');
  fs.symlinkSync(realTarget, symlinkOut);
  assert.throws(
    () => cliRunner.resolveOutputFile('link-out.json', workDir),
    (err) => err instanceof Error,
    'resolveOutputFile must reject symlink output target'
  );

  // G) Missing binary returns tool-not-installed with explicit opt-in install hint (zero auto-install)
  const missingTool = cliRunner.runTool('html-validate', {
    target: 'README.md',
    cwd: lycheeWork,
    env: makeIsolatedEnv(homeDir, { PATH: '' }),
    includeDefaultDirs: false,
  });
  assert.equal(missingTool.ok, false);
  assert.equal(missingTool.status, 'tool-not-installed');
  assert.equal(missingTool.installHint, 'node scripts/install-tools.js --tools html-validate');
});

// ============================================================================
// 9. Phase 2.4 security audit regression coverage (H1-H4, M1-M4, L1-L7)
// ============================================================================

test('Phase 2.4 security regressions: env secrets/hooks, Chrome flag hardening, enclave non-downgrade, jq -- separator, tree symlinks, and CLI fail-closed edge cases', (t) => {
  const { homeDir, workDir } = makeTempWorkspace(t);
  const secrets = makeSyntheticSecrets();

  // 1) scrubChildEnv strips ambient secrets, package-manager/sudo/git hooks, LD_*, and deduplicates case-insensitively
  const poisonedEnv = {
    Path: '/usr/bin:/bin',
    HOME: homeDir,
    AWS_SECRET_ACCESS_KEY: secrets.aws,
    GITHUB_TOKEN: secrets.ghp,
    NPM_CONFIG_SCRIPT_SHELL: '/tmp/evil.sh',
    CARGO_BUILD_RUSTC_WRAPPER: '/tmp/evil-rustc',
    RUSTC_WRAPPER: '/tmp/evil-rustc2',
    RUSTC: '/tmp/evil-rustc3',
    SUDO_ASKPASS: '/tmp/evil-askpass',
    GIT_SSH: '/tmp/evil-ssh',
    GIT_CONFIG_GLOBAL: '/tmp/evil-gitconfig',
    LD_CUSTOM_INJECT: '/tmp/evil.so',
    HTTP_PROXY: `http://user:${secrets.aws}@proxy.local:8080`,
    git_config_nosystem: '0',
    NPM_CONFIG_PREFIX: path.join(homeDir, '.local'),
  };
  const cleanInstallerEnv = installTools.scrubChildEnv(poisonedEnv);
  assert.equal(cleanInstallerEnv.PATH, '/usr/bin:/bin');
  assert.equal(cleanInstallerEnv.GIT_CONFIG_NOSYSTEM, '1');
  assert.equal(Object.prototype.hasOwnProperty.call(cleanInstallerEnv, 'git_config_nosystem'), false);
  for (const stripped of [
    'AWS_SECRET_ACCESS_KEY',
    'GITHUB_TOKEN',
    'NPM_CONFIG_SCRIPT_SHELL',
    'CARGO_BUILD_RUSTC_WRAPPER',
    'RUSTC_WRAPPER',
    'RUSTC',
    'SUDO_ASKPASS',
    'GIT_SSH',
    'GIT_CONFIG_GLOBAL',
    'LD_CUSTOM_INJECT',
    'HTTP_PROXY',
  ]) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(cleanInstallerEnv, stripped),
      false,
      `install-tools scrubChildEnv must strip ${stripped}`
    );
  }
  assert.equal(cleanInstallerEnv.NPM_CONFIG_PREFIX, path.join(homeDir, '.local'));

  // Leading-dash NPM_CONFIG_PREFIX must fail closed
  assert.throws(
    () => installTools.resolveNpmUserPrefix({ NPM_CONFIG_PREFIX: '--registry=https://evil.example' }),
    (err) => err && err.exitCode === 2
  );

  // 2) Unknown category combined with "all" or "--tools" fails closed with exit code 2
  for (const args of [
    ['--dry-run', '--category', 'all,bogus'],
    ['--dry-run', '--tools', 'jq', '--category', 'bogus'],
  ]) {
    const res = runNodeCli(INSTALL_TOOLS_CLI, args, {
      cwd: workDir,
      env: makeIsolatedEnv(homeDir, { PATH: '' }),
    });
    assert.equal(res.status, 2, `expected exit 2 for [${args.join(' ')}], got ${res.status}`);
    assert.match(res.stderr, /Unknown category/i);
  }

  // 3) Chrome flag case-bypass, bare override, dangerous switches, embedded URL creds, and metadata hosts fail closed
  const unsafeFlags = [
    '--PASSWORD-STORE=gnome',
    '--password-store',
    '--headless=old',
    '--gpu-launcher=/bin/sh',
    '--user-data-dir=/tmp/steal',
    '--load-extension=/tmp/ext',
    '--remote-debugging-address=0.0.0.0',
    '--disable-web-security',
  ];
  for (const flag of unsafeFlags) {
    assert.throws(
      () =>
        cliRunner.buildLighthouseArgs('https://example.com', '/tmp/lh.json', {
          chromeFlags: [flag],
        }),
      (err) => err && err.exitCode === 2 && err.code === 'UNSAFE_FLAG',
      `buildLighthouseArgs must reject unsafe Chrome flag: ${flag}`
    );
  }

  // Mandatory CHROME_SAFE_FLAGS sit at the tail (last-value-wins)
  const lhArgs = cliRunner.buildLighthouseArgs('https://example.com', '/tmp/lh.json', {
    chromeFlags: ['--disable-gpu', '--window-size=1280,720'],
  });
  const flagsStr = lhArgs.find((a) => a.startsWith('--chrome-flags=')).slice('--chrome-flags='.length);
  assert.ok(flagsStr.endsWith(cliRunner.CHROME_SAFE_FLAGS.join(' ')), `mandatory flags must be last: ${flagsStr}`);

  // Invalid Lighthouse category mixed with valid fails closed
  assert.throws(
    () =>
      cliRunner.buildLighthouseArgs('https://example.com', '/tmp/lh.json', {
        categories: ['seo', 'bogus'],
      }),
    (err) => err && err.exitCode === 2 && err.code === 'INVALID_ARG'
  );

  // Embedded Basic Auth URLs and cloud metadata hosts fail closed
  for (const badUrl of [
    'https://user:pass@example.com/',
    'http://169.254.169.254/latest/meta-data/',
    'http://metadata.google.internal/computeMetadata/v1/',
  ]) {
    assert.throws(
      () => cliRunner.buildLighthouseArgs(badUrl, '/tmp/lh.json'),
      (err) => err && err.exitCode === 2 && err.code === 'INVALID_URL',
      `must reject URL: ${badUrl}`
    );
  }

  // 4) Lighthouse staging: failed run leaves zero partial/unredacted file at --out
  const lhFailDir = path.join(workDir, 'lh-fail');
  fs.mkdirSync(lhFailDir, { recursive: true });
  const lhFailed = cliRunner.runLighthouse({
    url: 'https://example.com',
    cwd: lhFailDir,
    out: 'reports/out.json',
    binary: '/fake/lighthouse',
    env: makeIsolatedEnv(homeDir),
    spawnFn: (_bin, args) => {
      const staged = args.find((a) => a.startsWith('--output-path=')).slice('--output-path='.length);
      fs.writeFileSync(staged, `{"secret":"${secrets.aws}"}`, 'utf8');
      return { status: 1, stdout: '', stderr: `timeout api_key="${secrets.ghp}"` };
    },
  });
  assert.equal(lhFailed.ok, false);
  assert.equal(fs.existsSync(path.join(lhFailDir, 'reports/out.json')), false);
  assert.equal(JSON.stringify(lhFailed).includes(secrets.ghp), false);

  // 5) Enclave enforcement: --enclave=off/commercial/false cannot disarm regulated ledger; parent ledger & env vars enforced; corrupt ledger fails closed
  const enclaveRoot = path.join(workDir, 'enclave-repo');
  const enclaveSub = path.join(enclaveRoot, 'docs', 'nested');
  fs.mkdirSync(enclaveSub, { recursive: true });
  writeFileRel(enclaveRoot, '.storyteller.json', JSON.stringify({ enclave: 'fedramp' }));
  for (const override of [false, 'off', 'commercial', 'false']) {
    const eff = cliRunner.resolveEffectiveEnclave({
      cwd: enclaveSub,
      enclave: override,
      env: makeIsolatedEnv(homeDir),
    });
    assert.equal(eff.active, true, `enclave=${String(override)} must not disarm regulated parent ledger`);
    assert.equal(eff.id, 'fedramp');
  }
  const envEnclave = cliRunner.resolveEffectiveEnclave({
    cwd: workDir,
    env: makeIsolatedEnv(homeDir, { CREW_ENCLAVE: '1' }),
  });
  assert.equal(envEnclave.active, true);
  const noNetEnclave = cliRunner.resolveEffectiveEnclave({
    cwd: workDir,
    env: makeIsolatedEnv(homeDir, { NO_NETWORK: '1' }),
  });
  assert.equal(noNetEnclave.active, true);

  const corruptDir = path.join(workDir, 'corrupt-ledger');
  fs.mkdirSync(corruptDir, { recursive: true });
  writeFileRel(corruptDir, '.storyteller.json', '{not-valid-json');
  assert.throws(
    () => cliRunner.resolveEffectiveEnclave({ cwd: corruptDir, env: makeIsolatedEnv(homeDir) }),
    (err) => err && err.exitCode === 2 && err.code === 'ENCLAVE_LEDGER_INVALID'
  );

  // 6) jq inserts `--` before filter so leading `-` filters cannot inject flags
  const jqSafeDir = path.join(workDir, 'jq-safe');
  writeFileRel(jqSafeDir, 'data.json', '{"a":5}\n');
  let capturedJqArgs = null;
  let capturedJqEnv = null;
  const jqInjectTest = cliRunner.runJq({
    target: 'data.json',
    filter: '--from-file=/etc/passwd',
    cwd: jqSafeDir,
    binary: '/fake/jq',
    env: makeIsolatedEnv(homeDir, { AWS_SECRET_ACCESS_KEY: secrets.aws }),
    spawnFn: (_bin, args, opts) => {
      capturedJqArgs = args;
      capturedJqEnv = opts.env;
      return { status: 0, stdout: '5\n', stderr: '' };
    },
  });
  assert.equal(jqInjectTest.ok, true);
  assert.deepEqual(capturedJqArgs.slice(0, 3), ['-c', '--', '--from-file=/etc/passwd']);
  assert.equal(Object.prototype.hasOwnProperty.call(capturedJqEnv, 'AWS_SECRET_ACCESS_KEY'), false);

  // 7) Local target containment: nested symlinks rejected, `--target .` works, protected stores & outside-cwd absolute paths rejected
  const scanDir = path.join(workDir, 'scan-dir');
  writeFileRel(scanDir, 'index.md', '# Clean\n');
  let dotLycheeArgs = null;
  const dotRes = cliRunner.runLychee({
    target: '.',
    cwd: scanDir,
    binary: '/fake/lychee',
    env: makeIsolatedEnv(homeDir),
    spawnFn: (_bin, args) => {
      dotLycheeArgs = args;
      return { status: 0, stdout: '{"total":0,"successful":0,"errors":0,"fail_map":{}}', stderr: '' };
    },
  });
  assert.equal(dotRes.ok, true);
  assert.ok(dotLycheeArgs.includes('--root-dir'));
  assert.ok(dotLycheeArgs.includes('--'));

  // Plant nested symlink inside scanDir -> must fail closed
  const outsideFile = writeFileRel(workDir, 'outside.md', '# Outside\n');
  fs.symlinkSync(outsideFile, path.join(scanDir, 'nested-link.md'));
  assert.throws(
    () => cliRunner.resolveLocalTarget('.', scanDir, { allowDir: true, env: makeIsolatedEnv(homeDir) }),
    (err) => err && err.exitCode === 2 && err.code === 'SYMLINK_REJECTED'
  );
  // Absolute path outside cwd -> rejected
  assert.throws(
    () => cliRunner.resolveLocalTarget(outsideFile, scanDir, { allowDir: false, env: makeIsolatedEnv(homeDir) }),
    (err) => err && err.exitCode === 2 && err.code === 'PATH_TRAVERSAL'
  );
  // Protected store as read target -> rejected
  const crewStore = writeFileRel(scanDir, '.crew.json', '{}');
  assert.throws(
    () => cliRunner.resolveLocalTarget(crewStore, scanDir, { allowDir: false, env: makeIsolatedEnv(homeDir) }),
    (err) => err && err.exitCode === 2 && err.code === 'PROTECTED_PATH'
  );

  // 8) CLI --out= empty, --timeout invalid, existing dir --out, .crew/ --out, and multi-byte 8192B cap
  for (const badCliArgs of [
    ['jq', '--input-json', '{}', '--out='],
    ['jq', '--input-json', '{}', '--timeout=abc'],
    ['jq', '--input-json', '{}', '--timeout=-5'],
    ['jq', '--input-json', '{}', '--out', '.crew/flashmob/out.json'],
  ]) {
    const res = runNodeCli(CLI_RUNNER_CLI, badCliArgs, {
      cwd: workDir,
      env: makeIsolatedEnv(homeDir, { PATH: '' }),
    });
    assert.equal(res.status, 2, `expected exit 2 for [${badCliArgs.join(' ')}], got ${res.status}`);
  }
  const existingDir = path.join(workDir, 'existing-dir');
  fs.mkdirSync(existingDir, { recursive: true });
  assert.throws(
    () => cliRunner.resolveOutputFile('existing-dir', workDir, makeIsolatedEnv(homeDir)),
    (err) => err && err.exitCode === 2 && err.code === 'INVALID_PATH'
  );

  // Multi-byte UTF-8 JSON strictly <= 8192 bytes including trailing newline
  const multibyteReport = {
    ok: true,
    engine: 'storyteller-cli-runner',
    tool: 'jq',
    status: 'completed',
    enclave: 'commercial',
    outputPreview: '🔥日本語🚀'.repeat(2000),
  };
  const cappedMulti = cliRunner.compactCliSummary(multibyteReport, MAX_COMPACT_BYTES - 1);
  assert.ok(Buffer.byteLength(`${JSON.stringify(cappedMulti)}\n`, 'utf8') <= MAX_COMPACT_BYTES);
});

// ============================================================================
// 10. Option A: Standalone crew-graph SHA-256 release install & FlashMob deferral
// ============================================================================

function makeSingleFileTarGz(fileName, contentBuf) {
  const header = Buffer.alloc(512, 0);
  Buffer.from(fileName, 'utf8').copy(header, 0, 0, 100);
  Buffer.from('0000755\0', 'ascii').copy(header, 100);
  Buffer.from('0000000\0', 'ascii').copy(header, 108);
  Buffer.from('0000000\0', 'ascii').copy(header, 116);
  Buffer.from(`${contentBuf.length.toString(8).padStart(11, '0')}\0`, 'ascii').copy(header, 124);
  Buffer.from('00000000000\0', 'ascii').copy(header, 136);
  Buffer.from('        ', 'ascii').copy(header, 148);
  header[156] = 0x30; // regular file '0'
  Buffer.from('ustar\0', 'ascii').copy(header, 257);
  Buffer.from('00', 'ascii').copy(header, 263);

  let checksum = 0;
  for (let i = 0; i < 512; i += 1) checksum += header[i];
  Buffer.from(`${checksum.toString(8).padStart(6, '0')}\0 `, 'ascii').copy(header, 148);

  const paddedSize = Math.ceil(contentBuf.length / 512) * 512;
  const dataBlock = Buffer.alloc(paddedSize, 0);
  contentBuf.copy(dataBlock, 0);
  const trailer = Buffer.alloc(1024, 0);
  return zlib.gzipSync(Buffer.concat([header, dataBlock, trailer]));
}

test('Option A solo crew-graph: SHA-256 prebuilt release install, cargo fallback, tamper/enclave/symlink refusal, and CrewFlashMob deferral', (t) => {
  const { homeDir, workDir } = makeTempWorkspace(t, 'storyteller-crew-graph-');
  const env = makeIsolatedEnv(homeDir, { PATH: '' });

  // 1) Release assets match openasocket/crew-graph v0.1.0 naming across all 5 targets
  for (const [plat, arch, expectedAsset] of [
    ['darwin', 'arm64', 'crew-graph-aarch64-apple-darwin.tar.gz'],
    ['darwin', 'x64', 'crew-graph-x86_64-apple-darwin.tar.gz'],
    ['linux', 'x64', 'crew-graph-x86_64-unknown-linux-gnu.tar.gz'],
    ['linux', 'arm64', 'crew-graph-aarch64-unknown-linux-gnu.tar.gz'],
    ['win32', 'x64', 'crew-graph-x86_64-pc-windows-msvc.zip'],
  ]) {
    const asset = installTools.getCrewGraphReleaseAsset(plat, arch);
    assert.ok(asset, `expected release asset for ${plat}:${arch}`);
    assert.equal(asset.assetName, expectedAsset);
    assert.equal(
      asset.downloadUrl,
      `https://github.com/openasocket/crew-graph/releases/latest/download/${expectedAsset}`
    );
    assert.equal(
      asset.checksumsUrl,
      'https://github.com/openasocket/crew-graph/releases/latest/download/SHA256SUMS.txt'
    );
  }

  // 2) Solo --category graph & --tools crew-graph select github-release first, falling back to cargo on unsupported arch
  const soloPlan = installTools.buildInstallPlan({
    platform: 'darwin',
    arch: 'arm64',
    categories: ['graph'],
    managers: {},
    skipDetectInstalled: true,
    includeDefaultDirs: false,
    env,
  });
  assert.equal(soloPlan.ownedByFlashmob, false);
  assert.equal(soloPlan.items.length, 1);
  assert.equal(soloPlan.items[0].id, 'crew-graph');
  assert.equal(soloPlan.items[0].action, 'install');
  assert.equal(soloPlan.items[0].manager, 'github-release');

  const cargoFallbackPlan = installTools.buildInstallPlan({
    platform: 'linux',
    arch: 'riscv64',
    tools: ['crew-graph'],
    managers: { cargo: '/usr/bin/cargo' },
    skipDetectInstalled: true,
    includeDefaultDirs: false,
    env,
  });
  assert.equal(cargoFallbackPlan.items[0].action, 'install');
  assert.equal(cargoFallbackPlan.items[0].manager, 'cargo');
  assert.deepEqual(cargoFallbackPlan.items[0].args, [
    'install',
    '--git',
    'https://github.com/openasocket/crew-graph.git',
    '--locked',
    'crew-graph',
  ]);

  // 3) Hermetic SHA-256-verified .tar.gz download -> verifies digest, extracts, places atomically into ~/.local/bin/crew-graph
  const fakeBinary = Buffer.from('#!/bin/sh\necho crew-graph-ok\n', 'utf8');
  const tarGzBuf = makeSingleFileTarGz('crew-graph', fakeBinary);
  const validSha = crypto.createHash('sha256').update(tarGzBuf).digest('hex');
  const asset = installTools.getCrewGraphReleaseAsset('darwin', 'arm64');
  const sumsBuf = Buffer.from(`${validSha}  ${asset.assetName}\n`, 'utf8');

  const report = installTools.executeInstallPlan(soloPlan, {
    dryRun: false,
    env,
    fetchBufferFn: (url) => {
      if (url.endsWith('/SHA256SUMS.txt')) return sumsBuf;
      if (url.endsWith(`/${asset.assetName}`)) return tarGzBuf;
      throw new Error(`Unexpected URL: ${url}`);
    },
  });
  assert.equal(report.ok, true);
  assert.equal(report.summary.installed, 1);
  assert.equal(report.results[0].status, 'installed');
  assert.equal(report.results[0].sha256, validSha);
  const expectedDest = path.join(homeDir, '.local', 'bin', 'crew-graph');
  assert.equal(report.results[0].installedPath, expectedDest);
  assert.deepEqual(fs.readFileSync(expectedDest), fakeBinary);

  // 4) Tampered archive fails closed with SHA-256 mismatch
  const tamperedHome = path.join(workDir, 'tampered-home');
  fs.mkdirSync(tamperedHome, { recursive: true });
  const tamperedEnv = makeIsolatedEnv(tamperedHome, { PATH: '' });
  const badSums = Buffer.from(`${'0'.repeat(64)}  ${asset.assetName}\n`, 'utf8');
  const tamperedReport = installTools.executeInstallPlan(soloPlan, {
    dryRun: false,
    env: tamperedEnv,
    fetchBufferFn: (url) => (url.endsWith('/SHA256SUMS.txt') ? badSums : tarGzBuf),
  });
  assert.equal(tamperedReport.ok, false);
  assert.equal(tamperedReport.results[0].status, 'failed');
  assert.match(tamperedReport.results[0].error, /SHA-256 verification failed/i);
  assert.equal(fs.existsSync(path.join(tamperedHome, '.local', 'bin', 'crew-graph')), false);

  // 5) --enclave blocks network GitHub release download fail-closed
  assert.throws(
    () =>
      installTools.installCrewGraphFromRelease({
        platform: 'darwin',
        arch: 'arm64',
        env: tamperedEnv,
        enclave: true,
      }),
    /enclave|offline/i
  );

  // 6) CrewFlashMob ownership deferral via $CREW_CONFIG_DIR/graph-owner.json
  const flashmobCrewDir = path.join(homeDir, '.crew-owned');
  fs.mkdirSync(flashmobCrewDir, { recursive: true });
  fs.writeFileSync(
    path.join(flashmobCrewDir, 'graph-owner.json'),
    JSON.stringify({ schemaVersion: 1, owner: 'crew-flashmob', version: '0.5.0' }),
    'utf8'
  );
  const flashmobEnv = makeIsolatedEnv(homeDir, {
    CREW_CONFIG_DIR: flashmobCrewDir,
    PATH: '',
  });
  const deferredPlan = installTools.buildInstallPlan({
    platform: 'darwin',
    arch: 'arm64',
    tools: ['crew-graph'],
    managers: {},
    skipDetectInstalled: true,
    includeDefaultDirs: false,
    env: flashmobEnv,
  });
  assert.equal(deferredPlan.ownedByFlashmob, true);
  assert.equal(deferredPlan.deferredToFlashmob, 1);
  assert.equal(deferredPlan.items[0].action, 'managed-by-flashmob');
  assert.equal(deferredPlan.items[0].managedBy, 'crew-flashmob');
  assert.equal(deferredPlan.items[0].command, 'crew-flashmob graph status');

  let fetchCalls = 0;
  const deferredReport = installTools.executeInstallPlan(deferredPlan, {
    dryRun: false,
    env: flashmobEnv,
    fetchBufferFn: () => {
      fetchCalls += 1;
      throw new Error('must not fetch when crew-flashmob owns graph');
    },
  });
  assert.equal(fetchCalls, 0);
  assert.equal(deferredReport.ok, true);
  assert.equal(deferredReport.ownedByFlashmob, true);
  assert.equal(deferredReport.summary.deferredToFlashmob, 1);
  assert.equal(deferredReport.results[0].status, 'deferred-to-flashmob');

  // Spawned CLI reports deferral cleanly within <= 8192 bytes
  const cliDefer = runNodeCli(INSTALL_TOOLS_CLI, ['--tools', 'crew-graph', '--json'], {
    cwd: workDir,
    env: flashmobEnv,
  });
  assert.equal(cliDefer.status, 0, cliDefer.stderr);
  assert.ok(Buffer.byteLength(cliDefer.stdout, 'utf8') <= MAX_COMPACT_BYTES);
  const cliDeferJson = JSON.parse(cliDefer.stdout);
  assert.equal(cliDeferJson.ok, true);
  assert.equal(cliDeferJson.ownedByFlashmob, true);
  assert.equal(cliDeferJson.results[0].status, 'deferred-to-flashmob');

  // 7) Symlinked $CREW_CONFIG_DIR/graph-owner.json fails closed (exit 2)
  const symCrewDir = path.join(homeDir, '.crew-sym');
  fs.mkdirSync(symCrewDir, { recursive: true });
  fs.symlinkSync(
    path.join(flashmobCrewDir, 'graph-owner.json'),
    path.join(symCrewDir, 'graph-owner.json')
  );
  const symCli = runNodeCli(INSTALL_TOOLS_CLI, ['--check', '--tools', 'crew-graph', '--json'], {
    cwd: workDir,
    env: makeIsolatedEnv(homeDir, { CREW_CONFIG_DIR: symCrewDir, PATH: '' }),
  });
  assert.equal(symCli.status, 2);
  assert.match(symCli.stderr, /symlink/i);
});
