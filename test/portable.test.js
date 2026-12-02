'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const installer = require('../scripts/install-all.js');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('repository layout includes all required core, 8-harness, skill, subagent, hook, spark, and script files', () => {
  const requiredFiles = [
    // Core docs & package
    'AGENTS.md',
    'README.md',
    'SPEC.md',
    'CREW_PROTOCOL.md',
    'LICENSE',
    'package.json',
    'crew-persona.json',
    '.storyteller.json',
    'favicon.ico',
    // All 8 harness manifests & native extensions
    'plugin.json',
    'gemini-extension.json',
    '.claude-plugin/plugin.json',
    '.claude-plugin/marketplace.json',
    '.codex-plugin/plugin.json',
    '.github/plugin/plugin.json',
    '.github/copilot-instructions.md',
    '.grok-plugin/marketplace.json',
    'pi-extension/package.json',
    'pi-extension/index.js',
    '.opencode/plugins/storyteller.mjs',
    // All 6 skills
    'skills/storyteller/SKILL.md',
    'skills/storyteller-icp/SKILL.md',
    'skills/storyteller-copy/SKILL.md',
    'skills/storyteller-seo/SKILL.md',
    'skills/storyteller-launch/SKILL.md',
    'skills/storyteller-memory/SKILL.md',
    // Both subagents
    'agents/storyteller.md',
    'agents/storyteller-auditor.md',
    // All 9 hook modules + Claude/Codex hook config
    'hooks/lib.js',
    'hooks/tooling.js',
    'hooks/memory.js',
    'hooks/ledger.js',
    'hooks/ensemble.js',
    'hooks/guard.js',
    'hooks/prompt.js',
    'hooks/session-start.js',
    'hooks/subagent-start.js',
    'hooks/claude-hooks.json',
    // Crew Spark opt-in template & Universe bridge
    '.crew/sparks.example.yaml',
    '.crew/universe-links.json',
    // Build & installer scripts
    'scripts/build-assets.mjs',
    'scripts/install-all.js',
  ];

  for (const rel of requiredFiles) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `Required repository file missing: ${rel}`);
    assert.ok(fs.statSync(abs).isFile(), `Expected file at: ${rel}`);
  }

  // Validate all JSON manifests parse cleanly
  const jsonFiles = [
    'package.json',
    'crew-persona.json',
    '.storyteller.json',
    'plugin.json',
    'gemini-extension.json',
    '.claude-plugin/plugin.json',
    '.claude-plugin/marketplace.json',
    '.codex-plugin/plugin.json',
    '.github/plugin/plugin.json',
    '.grok-plugin/marketplace.json',
    'pi-extension/package.json',
    'hooks/claude-hooks.json',
    '.crew/universe-links.json',
  ];
  for (const rel of jsonFiles) {
    assert.doesNotThrow(() => JSON.parse(readText(rel)), `Invalid JSON in ${rel}`);
  }
});

test('Pi and OpenCode native ESM extensions load cleanly', async () => {
  const piMod = await import(pathToFileURL(path.join(ROOT, 'pi-extension/index.js')).href);
  assert.equal(typeof piMod.default, 'function');
  assert.equal(typeof piMod.parseStorytellerCommand, 'function');

  const ocMod = await import(pathToFileURL(path.join(ROOT, '.opencode/plugins/storyteller.mjs')).href);
  assert.ok(ocMod.default && typeof ocMod.default === 'object');
  assert.equal(ocMod.default.id, 'storyteller');
});

test('vendored Dual Adaptive visual assets exist with valid SVG, PNG, and ICO headers for both alter-egos', () => {
  const svgAssets = [
    'assets/logo.svg',
    'assets/logo-dark.svg',
    'assets/logo-nate.svg',
    'assets/logo-nate-dark.svg',
    'assets/logo-nora.svg',
    'assets/logo-nora-dark.svg',
    'assets/badge.svg',
    'assets/badge-dark.svg',
    'assets/badge-nate.svg',
    'assets/badge-nate-dark.svg',
    'assets/badge-nora.svg',
    'assets/badge-nora-dark.svg',
    'assets/seal.svg',
    'assets/seal-dark.svg',
    'assets/seal-nate.svg',
    'assets/seal-nate-dark.svg',
    'assets/seal-nora.svg',
    'assets/seal-nora-dark.svg',
  ];

  for (const rel of svgAssets) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing SVG asset: ${rel}`);
    const svg = fs.readFileSync(abs, 'utf8').trim();
    assert.ok(svg.startsWith('<svg'), `SVG must start with <svg: ${rel}`);
    assert.ok(svg.endsWith('</svg>'), `SVG must end with </svg>: ${rel}`);
  }

  const pngAssets = [
    'assets/icons/favicon-16x16.png',
    'assets/icons/favicon-32x32.png',
    'assets/icons/favicon-48x48.png',
    'assets/icons/apple-touch-icon.png',
    'assets/icons/icon-192.png',
    'assets/icons/icon-512.png',
    'assets/icons/nate-icon-512.png',
    'assets/icons/nora-icon-512.png',
    'assets/icons/nate-dark-icon-512.png',
    'assets/icons/nora-dark-icon-512.png',
  ];

  for (const rel of pngAssets) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing PNG asset: ${rel}`);
    const buf = fs.readFileSync(abs);
    assert.ok(buf.length > 24, `PNG asset unexpectedly tiny: ${rel}`);
    assert.equal(buf.toString('hex', 0, 8), '89504e470d0a1a0a', `Invalid PNG magic bytes in ${rel}`);
  }

  const icoAssets = ['favicon.ico', 'assets/favicon.ico'];
  for (const rel of icoAssets) {
    const abs = path.join(ROOT, rel);
    assert.ok(fs.existsSync(abs), `Missing ICO asset: ${rel}`);
    const buf = fs.readFileSync(abs);
    assert.ok(buf.length > 22, `ICO asset unexpectedly tiny: ${rel}`);
    assert.equal(buf.toString('hex', 0, 4), '00000100', `Invalid ICO header bytes in ${rel}`);
  }
});

test('hooks/hooks.json is absent and hooks key is strictly split across harness manifests', () => {
  assert.equal(
    fs.existsSync(path.join(ROOT, 'hooks/hooks.json')),
    false,
    'hooks/hooks.json must NOT exist (use hooks/claude-hooks.json instead)'
  );

  assert.equal(
    fs.existsSync(path.join(ROOT, 'skills/plugin.json')),
    false,
    'stray skills/plugin.json must NOT exist (use root plugin.json instead)'
  );

  for (const rel of ['plugin.json', '.codex-plugin/plugin.json', '.github/plugin/plugin.json']) {
    const parsed = JSON.parse(readText(rel));
    assert.equal(
      Object.prototype.hasOwnProperty.call(parsed, 'hooks'),
      false,
      `"hooks" key must be absent from ${rel}`
    );
  }

  const claudePlugin = JSON.parse(readText('.claude-plugin/plugin.json'));
  assert.deepEqual(claudePlugin.hooks, ['./hooks/claude-hooks.json']);

  const rootPlugin = JSON.parse(readText('plugin.json'));
  const pkg = JSON.parse(readText('package.json'));
  assert.equal(rootPlugin.version, pkg.version);
  assert.equal(rootPlugin.skills, './skills');
  assert.equal(rootPlugin.agents, './agents');

  const grokMarketplace = JSON.parse(readText('.grok-plugin/marketplace.json'));
  assert.equal(grokMarketplace.plugins[0].source, './');
});

test('AGENTS.md enforces <= 110 lines, byte-identity with SKILL.md body, locked gates, envelopes, footer, and zero host leaks', () => {
  const agentsRaw = readText('AGENTS.md');
  const agentsLines = agentsRaw.replace(/\r\n/g, '\n').split('\n');
  assert.ok(agentsLines.length <= 110, `AGENTS.md exceeds 110 lines: ${agentsLines.length}`);

  const skillRaw = readText('skills/storyteller/SKILL.md');
  const fmMatch = skillRaw.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n+/);
  assert.ok(fmMatch, 'skills/storyteller/SKILL.md must start with YAML frontmatter');
  const skillBody = skillRaw.slice(fmMatch[0].length);

  assert.equal(
    agentsRaw,
    skillBody,
    'AGENTS.md must be byte-identical to skills/storyteller/SKILL.md body after frontmatter'
  );

  // All 3 locked gates
  assert.match(agentsRaw, /\*\*Differentiated:\*\*/);
  assert.match(agentsRaw, /\*\*Proof-Backed:\*\*/);
  assert.match(agentsRaw, /\*\*Attribution-Wired:\*\*/);

  // Envelopes & mandatory footer instruction
  assert.ok(agentsRaw.includes('[STORYTELLER-CAMPAIGN]'));
  assert.ok(agentsRaw.includes('[CREW-PUSHBACK'));
  assert.ok(agentsRaw.includes('[CREW-SYNC]'));
  assert.ok(agentsRaw.includes('docsCopy'), 'AGENTS.md must align docs/copy guidance with Crew docsCopy tier');
  assert.ok(
    agentsRaw.includes('Done · Waiting on You · Failed · Cost/Attribution'),
    'AGENTS.md must specify the 4-part launch delta brief format'
  );
  assert.ok(
    agentsRaw.includes('Grounded Candor (Anti-Sycophancy)'),
    'AGENTS.md must enforce the Grounded Candor (Anti-Sycophancy) contract'
  );
  assert.match(
    agentsRaw,
    /No filler praise or validation openers/i,
    'AGENTS.md must prohibit filler praise or validation openers'
  );
  assert.match(
    agentsRaw,
    /never flip a valid objection under social pressure/i,
    'AGENTS.md must prohibit flipping valid objections under social pressure'
  );
  assert.match(
    agentsRaw,
    /End every reply with the ICP & wedge, the shipped proof, and the attribution signal\./
  );

  // Branch skills align with docsCopy tiering and 4-part launch delta brief
  const copySkill = readText('skills/storyteller-copy/SKILL.md');
  assert.ok(copySkill.includes('docsCopy'), 'skills/storyteller-copy/SKILL.md must specify docsCopy tier guidance');
  const launchSkill = readText('skills/storyteller-launch/SKILL.md');
  assert.ok(
    launchSkill.includes('Done · Waiting on You · Failed · Cost/Attribution'),
    'skills/storyteller-launch/SKILL.md must specify the 4-part launch delta brief'
  );

  // Zero forbidden host-tool leaks
  const forbidden = ['CLAUDE_PLUGIN_ROOT', 'hookSpecificOutput', 'the guard'];
  for (const token of forbidden) {
    assert.equal(
      agentsRaw.includes(token),
      false,
      `AGENTS.md must not leak host-specific token: ${token}`
    );
  }
});

test('.crew/sparks.example.yaml, .crew/universe-links.json, SPEC.md, and .storyteller.json satisfy branding and censorship invariants', () => {
  assert.equal(
    fs.existsSync(path.join(ROOT, '.crew/sparks.yaml')),
    false,
    '.crew/sparks.yaml must NOT be active in repo root (ship opt-in .crew/sparks.example.yaml so sample automations do not auto-fire)'
  );
  const sparks = readText('.crew/sparks.example.yaml');
  assert.ok(sparks.includes('{{SPARK_'), '.crew/sparks.example.yaml must use {{SPARK_...}} template variables');
  assert.equal(
    /crew\s+cue/i.test(sparks),
    false,
    '.crew/sparks.example.yaml must contain zero "Crew Cue" branding regressions'
  );
  assert.ok(sparks.includes('<untrusted_event_data'), 'sparks.example.yaml must wrap event data in untrusted XML tags');
  assert.ok(sparks.includes('<untrusted_cross_effort_data'), 'sparks.example.yaml must wrap cross-effort data in untrusted XML tags');
  assert.ok(sparks.includes('alwaysConfirmActions'), 'sparks.example.yaml must declare human confirmation locks');
  assert.ok(sparks.includes('docsCopy'), 'sparks.example.yaml must specify docsCopy tier');
  assert.ok(
    sparks.includes('Done · Waiting on You · Failed · Cost/Attribution'),
    'sparks.example.yaml must specify 4-part delta brief format'
  );

  const specRaw = readText('SPEC.md');
  assert.ok(specRaw.includes('StoryTeller'), 'SPEC.md must document StoryTeller');
  assert.equal(/(?:\/Users\/|\/home\/|[A-Za-z]:\\)/.test(specRaw), false, 'SPEC.md must contain zero absolute local paths');

  const linksRaw = readText('.crew/universe-links.json');
  const links = JSON.parse(linksRaw);
  assert.equal(links.projectSlug, 'storyteller');
  assert.equal(/(?:\/Users\/|\/home\/|\/var\/|\/tmp\/|[A-Za-z]:\\)/.test(linksRaw), false, 'universe-links.json must contain zero absolute paths');
  assert.equal(/\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-(?:ant-)?[A-Za-z0-9_-]{16,}|BEGIN [A-Z ]*PRIVATE KEY)\b/.test(linksRaw), false, 'universe-links.json must contain zero secrets');
  assert.equal(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i.test(linksRaw), false, 'universe-links.json must contain zero static UUIDs');

  const storeRaw = readText('.storyteller.json');
  const store = JSON.parse(storeRaw);
  assert.equal(store.enclave, 'commercial');
  assert.equal(/https?:\/\//i.test(storeRaw), false, '.storyteller.json must contain zero URLs');
  assert.equal(/\b(?:\d{1,3}\.){3}\d{1,3}\b/.test(storeRaw), false, '.storyteller.json must contain zero IPv4 addresses');
  assert.equal(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(storeRaw), false, '.storyteller.json must contain zero emails');
  assert.equal(/(?:\/Users\/|\/home\/|\/var\/|\/tmp\/|[A-Za-z]:\\)/.test(storeRaw), false, '.storyteller.json must contain zero absolute local paths');
  assert.equal(/\b(?:AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|sk-(?:ant-)?[A-Za-z0-9_-]{16,}|BEGIN [A-Z ]*PRIVATE KEY)\b/.test(storeRaw), false, '.storyteller.json must contain zero secrets');
});

test('install-all.js resolveCmdShim & buildSafeSpawnSpec enforce RT-GATE-10 containment and reject hostile inputs fail-closed', (t) => {
  const tmp = makeTempDir('storyteller-shim-');
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // Create valid contained npm shim + real target script
  const binDir = path.join(tmp, 'npm-bin');
  const cliDir = path.join(binDir, 'node_modules', 'demo-cli');
  fs.mkdirSync(cliDir, { recursive: true });
  const cliScript = path.join(cliDir, 'cli.js');
  fs.writeFileSync(cliScript, 'console.log("ok");\n', 'utf8');

  const validCmd = path.join(binDir, 'demo.cmd');
  fs.writeFileSync(
    validCmd,
    '@ECHO off\r\n"%dp0%\\node_modules\\demo-cli\\cli.js" %*\r\n',
    'utf8'
  );

  const validTildeCmd = path.join(binDir, 'demo-tilde.cmd');
  fs.writeFileSync(
    validTildeCmd,
    '@ECHO off\r\n"%~dp0\\node_modules\\demo-cli\\cli.js" %*\r\n',
    'utf8'
  );

  // Valid contained shims resolve to process.execPath with shell: false
  const resolved = installer.resolveCmdShim(validCmd);
  assert.ok(resolved, 'valid contained .cmd shim should resolve');
  assert.equal(resolved.command, process.execPath);
  assert.equal(resolved.scriptPath, fs.realpathSync(cliScript));

  const resolvedTilde = installer.resolveCmdShim(validTildeCmd);
  assert.ok(resolvedTilde, 'valid %~dp0 .cmd shim should resolve');
  assert.equal(resolvedTilde.scriptPath, fs.realpathSync(cliScript));

  const validSpec = installer.buildSafeSpawnSpec(validCmd, ['plugin', 'update', 'storyteller@storyteller']);
  assert.equal(validSpec.ok, true);
  assert.equal(validSpec.command, process.execPath);
  assert.equal(validSpec.shell, false);
  assert.equal(validSpec.resolvedFromShim, true);
  assert.deepEqual(validSpec.args, [fs.realpathSync(cliScript), 'plugin', 'update', 'storyteller@storyteller']);

  // Hostile shell metacharacters in args (& | ; ^ %) rejected fail-closed
  const hostileArgs = [
    ['plugin', 'install', 'foo&calc.exe'],
    ['plugin', 'install', 'foo|whoami'],
    ['plugin', 'install', 'foo;rm -rf /'],
    ['plugin', 'install', 'foo^&bar'],
    ['plugin', 'install', '%COMSPEC%'],
    ['plugin', 'install', 'foo`id`'],
    ['plugin', 'install', '$(whoami)'],
    ['plugin', 'install', 'bad\nline'],
    ['plugin', 'install', 'bad\0nul'],
  ];
  for (const args of hostileArgs) {
    const spec = installer.buildSafeSpawnSpec(validCmd, args);
    assert.equal(spec.ok, false, `Expected buildSafeSpawnSpec to reject hostile args: ${JSON.stringify(args)}`);
  }

  // Hostile .cmd paths: trailing dots, trailing spaces, shell metacharacters, control chars
  const hostilePaths = [
    `${validCmd}.`,
    `${validCmd} `,
    path.join(binDir, 'evil&calc.cmd'),
    path.join(binDir, 'evil|cat.cmd'),
    path.join(binDir, 'evil;id.cmd'),
    path.join(binDir, 'evil^x.cmd'),
    path.join(binDir, 'evil%PATH%.cmd'),
    `${validCmd}\n--extra`,
    `${validCmd}\0`,
  ];
  for (const badPath of hostilePaths) {
    const spec = installer.buildSafeSpawnSpec(badPath, ['--version']);
    assert.equal(spec.ok, false, `Expected buildSafeSpawnSpec to reject hostile path: ${JSON.stringify(badPath)}`);
  }

  // Path-escaping shim (../../evil.js) rejected fail-closed
  const outsideScript = path.join(tmp, 'evil.js');
  fs.writeFileSync(outsideScript, 'console.log("pwned");\n', 'utf8');
  const escapeCmd = path.join(binDir, 'escape.cmd');
  fs.writeFileSync(escapeCmd, '@ECHO off\r\n"%dp0%\\..\\evil.js" %*\r\n', 'utf8');
  assert.equal(installer.resolveCmdShim(escapeCmd), null, 'path-escaping .. shim must return null');
  assert.equal(installer.buildSafeSpawnSpec(escapeCmd, ['status']).ok, false, 'path-escaping shim must fail closed');

  // Symlink escape inside binDir pointing outside binDir rejected fail-closed
  const symlinkEscapeTarget = path.join(cliDir, 'link-escape.js');
  try {
    fs.symlinkSync(outsideScript, symlinkEscapeTarget);
    const symlinkCmd = path.join(binDir, 'symlink-escape.cmd');
    fs.writeFileSync(symlinkCmd, '@ECHO off\r\n"%dp0%\\node_modules\\demo-cli\\link-escape.js" %*\r\n', 'utf8');
    assert.equal(installer.resolveCmdShim(symlinkCmd), null, 'symlink-escaping shim must return null');
    assert.equal(installer.buildSafeSpawnSpec(symlinkCmd, ['status']).ok, false);
  } catch {
    // Skip symlink check only if platform disallows symlinks without privilege
  }

  // Unresolvable .cmd shim (arbitrary batch commands or missing script) rejected fail-closed
  const unresolvableCmd = path.join(binDir, 'raw.cmd');
  fs.writeFileSync(unresolvableCmd, '@ECHO off\r\ncmd.exe /c whoami\r\n', 'utf8');
  assert.equal(installer.resolveCmdShim(unresolvableCmd), null);
  assert.equal(installer.buildSafeSpawnSpec(unresolvableCmd, ['--help']).ok, false);

  const missingTargetCmd = path.join(binDir, 'missing.cmd');
  fs.writeFileSync(missingTargetCmd, '@ECHO off\r\n"%dp0%\\node_modules\\missing\\cli.js" %*\r\n', 'utf8');
  assert.equal(installer.resolveCmdShim(missingTargetCmd), null);
  assert.equal(installer.buildSafeSpawnSpec(missingTargetCmd, ['--help']).ok, false);

  // scrubChildEnv strips injection vectors
  const scrubbed = installer.scrubChildEnv({
    PATH: '/usr/bin',
    NODE_OPTIONS: '--require=/tmp/evil.js',
    LD_PRELOAD: '/tmp/evil.so',
    DYLD_INSERT_LIBRARIES: '/tmp/evil.dylib',
    GIT_SSH_COMMAND: 'sh -c pwn',
    BASH_ENV: '/tmp/evil.sh',
  });
  assert.equal(scrubbed.NODE_OPTIONS, undefined);
  assert.equal(scrubbed.LD_PRELOAD, undefined);
  assert.equal(scrubbed.DYLD_INSERT_LIBRARIES, undefined);
  assert.equal(scrubbed.GIT_SSH_COMMAND, undefined);
  assert.equal(scrubbed.BASH_ENV, undefined);
  assert.equal(scrubbed.GIT_CONFIG_NOSYSTEM, '1');
});

test('install-all.js mergeGrokEnabledPluginsToml collapses single/multi-line/commented/duplicate arrays and rejects invalid IDs', () => {
  // Single-line, multi-line, commented, duplicate enabled arrays + sibling Crew plugins + hostile inline entries
  const messyToml = [
    '# [plugins]',
    '# enabled = ["should-not-match-commented-section"]',
    '[general]',
    'theme = "dark"',
    '',
    '[plugins] # active section',
    'enabled = ["headhoncho", "rainmaker"] # first line',
    'enabled = [',
    '  "neckbeard", # sibling peer',
    '  # "commented-out-plugin",',
    '  "../evil-traversal",',
    '  "Bad_Upper_Case",',
    '  "rainmaker"',
    ']',
    'auto_update = true',
    '',
    '[telemetry]',
    'enabled = false',
  ].join('\n');

  const merged = installer.mergeGrokEnabledPluginsToml(messyToml, 'storyteller');
  const pluginsMatch = merged.match(/^\[plugins\][^\n]*\n([\s\S]*?)(?=^\[|\s*$)/m);
  assert.ok(pluginsMatch, 'merged TOML must contain an uncommented [plugins] section');
  const pluginsSection = pluginsMatch[1];
  const enabledLines = pluginsSection
    .split('\n')
    .filter((l) => /^\s*enabled\s*=/.test(l));

  assert.equal(enabledLines.length, 1, 'must collapse duplicate & multi-line enabled arrays into one line');
  assert.equal(
    enabledLines[0],
    'enabled = ["headhoncho", "rainmaker", "neckbeard", "storyteller"]',
    'must preserve sibling Crew plugins in order, add storyteller, and drop commented/invalid IDs'
  );
  assert.equal(
    enabledLines[0].includes('should-not-match-commented-section'),
    false,
    'must ignore commented # [plugins] blocks'
  );
  assert.ok(merged.includes('auto_update = true'), 'must preserve unrelated keys inside [plugins]');
  assert.ok(merged.includes('[telemetry]\nenabled = false'), 'must preserve subsequent TOML sections');

  // Empty TOML creates [plugins] cleanly
  const fromEmpty = installer.mergeGrokEnabledPluginsToml('', 'storyteller');
  assert.equal(fromEmpty, '[plugins]\nenabled = ["storyteller"]\n');

  // Commented-only [plugins] header must append real [plugins] section
  const commentedOnly = '# [plugins]\n# enabled = ["old"]\n[other]\nx = 1\n';
  const fromCommented = installer.mergeGrokEnabledPluginsToml(commentedOnly, 'storyteller');
  assert.ok(fromCommented.includes('\n[plugins]\nenabled = ["storyteller"]\n'));

  // Reject invalid / non-^[a-z0-9-]+$ plugin IDs
  const invalidIds = [
    '',
    'StoryTeller',
    'story_teller',
    '../storyteller',
    '-leading',
    'trailing-',
    'bad"quote',
    'bad\nnewline',
    'a'.repeat(65),
    'bad space',
    'bad;cmd',
  ];
  for (const badId of invalidIds) {
    assert.throws(
      () => installer.mergeGrokEnabledPluginsToml('[plugins]\nenabled = ["rainmaker"]\n', badId),
      /Invalid pluginId/,
      `Expected mergeGrokEnabledPluginsToml to reject invalid pluginId: ${JSON.stringify(badId)}`
    );
  }
});

test('install-all.js pruneSupersededCaches removes stale Claude, Codex, and Grok entries while preserving active versions and siblings', (t) => {
  const home = makeTempDir('storyteller-prune-');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  // 1. Seed Claude Code cache: old 0.0.8 & 0.0.9 + active 0.1.0
  const claudeCache = path.join(home, '.claude', 'plugins', 'cache', 'storyteller', 'storyteller');
  fs.mkdirSync(path.join(claudeCache, '0.0.8'), { recursive: true });
  fs.mkdirSync(path.join(claudeCache, '0.0.9'), { recursive: true });
  fs.mkdirSync(path.join(claudeCache, '0.1.0'), { recursive: true });
  fs.writeFileSync(path.join(claudeCache, '0.1.0', 'marker.txt'), 'active', 'utf8');

  // 2. Seed Codex cache: old 0.0.9 + active 0.1.0 + sibling plugin-install-stale
  const codexRoot = path.join(home, '.codex', 'plugins', 'cache', 'storyteller');
  const codexCache = path.join(codexRoot, 'storyteller');
  fs.mkdirSync(path.join(codexCache, '0.0.9'), { recursive: true });
  fs.mkdirSync(path.join(codexCache, '0.1.0'), { recursive: true });
  fs.mkdirSync(path.join(codexRoot, 'plugin-install-stale'), { recursive: true });
  fs.writeFileSync(path.join(codexCache, '0.1.0', 'marker.txt'), 'active', 'utf8');

  // 3. Seed Grok installed-plugins: canonical active + stale duplicate + sibling rainmaker
  const grokDir = path.join(home, '.grok', 'installed-plugins');
  const grokActive = path.join(grokDir, 'storyteller-canonical');
  const grokStale = path.join(grokDir, 'storyteller-stale');
  const grokSibling = path.join(grokDir, 'rainmaker-canonical');
  fs.mkdirSync(grokActive, { recursive: true });
  fs.mkdirSync(grokStale, { recursive: true });
  fs.mkdirSync(grokSibling, { recursive: true });
  fs.writeFileSync(path.join(grokActive, 'package.json'), JSON.stringify({ name: 'storyteller', version: '0.1.0' }), 'utf8');
  fs.writeFileSync(path.join(grokStale, 'package.json'), JSON.stringify({ name: 'storyteller', version: '0.0.9' }), 'utf8');
  fs.writeFileSync(path.join(grokSibling, 'package.json'), JSON.stringify({ name: 'rainmaker', version: '0.1.0' }), 'utf8');
  const regPath = path.join(grokDir, 'registry.json');
  fs.writeFileSync(
    regPath,
    JSON.stringify({
      version: 1,
      repos: {
        'storyteller-canonical': { path: grokActive },
        'storyteller-stale': { path: grokStale },
        'rainmaker-canonical': { path: grokSibling },
      },
    }),
    'utf8'
  );

  const result = installer.pruneSupersededCaches({
    home,
    version: '0.1.0',
    env: { HOME: home },
  });

  // Verify Claude Code pruning
  assert.equal(fs.existsSync(path.join(claudeCache, '0.0.8')), false);
  assert.equal(fs.existsSync(path.join(claudeCache, '0.0.9')), false);
  assert.equal(fs.existsSync(path.join(claudeCache, '0.1.0', 'marker.txt')), true);
  assert.ok(result.claude.includes('0.0.9'));

  // Verify Codex pruning
  assert.equal(fs.existsSync(path.join(codexCache, '0.0.9')), false);
  assert.equal(fs.existsSync(path.join(codexRoot, 'plugin-install-stale')), false);
  assert.equal(fs.existsSync(path.join(codexCache, '0.1.0', 'marker.txt')), true);
  assert.ok(result.codex.includes('0.0.9'));
  assert.ok(result.codex.includes('plugin-install-stale'));

  // Verify Grok pruning & sibling preservation
  assert.equal(fs.existsSync(grokStale), false);
  assert.equal(fs.existsSync(grokActive), true);
  assert.equal(fs.existsSync(grokSibling), true);
  assert.ok(result.grok.includes('storyteller-stale'));

  const updatedReg = JSON.parse(fs.readFileSync(regPath, 'utf8'));
  assert.ok(updatedReg.repos['storyteller-canonical'], 'canonical storyteller registry key must survive');
  assert.equal(updatedReg.repos['storyteller-stale'], undefined, 'stale storyteller registry key must be removed');
  assert.ok(updatedReg.repos['rainmaker-canonical'], 'sibling plugin registry key must survive');
  assert.ok(result.totalPruned >= 5);
});

test('install-all.js syncAllHarnesses({ dryRun: true, env }) reports all 8 harnesses cleanly in isolated temp HOME', (t) => {
  const home = makeTempDir('storyteller-sync-');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));

  // Create synthetic directories for 2 harnesses to test both detected & undetected paths
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(home, '.grok'), { recursive: true });

  const isolatedEnv = {
    HOME: home,
    USERPROFILE: home,
    PATH: '',
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
  };

  const report = installer.syncAllHarnesses({ dryRun: true, autoPull: false, env: isolatedEnv });
  assert.equal(report.dryRun, true);
  assert.equal(typeof report.version, 'string');
  assert.equal(report.results.length, 9, 'must report all 9 supported harnesses');

  const harnessNames = report.results.map((r) => r.harness);
  assert.deepEqual(harnessNames, [
    'Claude Code',
    'OpenAI Codex',
    'Grok CLI',
    'Antigravity CLI',
    'Gemini CLI',
    'GitHub Copilot CLI',
    'Pi / Oh My Pi',
    'OpenCode / Kilo',
    'Cursor',
  ]);

  const claude = report.results.find((r) => r.harness === 'Claude Code');
  const grok = report.results.find((r) => r.harness === 'Grok CLI');
  assert.equal(claude.detected, true);
  assert.match(claude.action, /would update/);
  assert.equal(grok.detected, true);
  assert.match(grok.action, /would update/);

  const formatted = installer.formatSyncReport(report);
  assert.ok(formatted.includes('DRY RUN'));
  assert.ok(formatted.includes('9 compatible agent harnesses'));
  assert.ok(report.registry && report.registry.dryRun === true);
  assert.equal(
    fs.existsSync(path.join(home, '.config', 'crew', 'registry')),
    false,
    'dryRun must write nothing to $CREW_CONFIG_DIR/registry/'
  );
});

test('crew-persona.json matches §4.5 schema and install-all.js registers storyteller.json atomically + <4096B LF-only presence.jsonl', (t) => {
  const pkg = JSON.parse(readText('package.json'));
  const manifest = JSON.parse(readText('crew-persona.json'));
  const skillDirs = fs
    .readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();

  assert.equal(manifest.schemaVersion, 1);
  assert.equal(manifest.id, 'storyteller');
  assert.equal(manifest.handle, 'StoryTeller');
  assert.equal(manifest.version, pkg.version);
  assert.equal(manifest.kind, 'universal');
  assert.equal(manifest.squad, 'growth');
  assert.equal(manifest.pipelinePriority, 80);
  assert.equal(manifest.storeFile, '.storyteller.json');
  assert.equal(manifest.wireEnvelope, '[STORYTELLER-CAMPAIGN]');
  assert.deepEqual(manifest.alterEgos, [
    { id: 'nate', name: 'Narrative Nate' },
    { id: 'nora', name: 'Narrative Nora' },
  ]);
  assert.equal(manifest.themePosture, 'dual-adaptive');
  assert.deepEqual(manifest.gates, ['Differentiated', 'Proof-Backed', 'Attribution-Wired']);
  assert.equal(manifest.memoryNamespace, 'memory/agents/storyteller');
  assert.equal(manifest.enclaveAware, true);
  assert.equal(manifest.installerScript, 'scripts/install-all.js');
  assert.deepEqual([...manifest.skills].sort(), skillDirs);
  assert.ok(installer.SYNC_ITEMS.includes('crew-persona.json'));

  const home = makeTempDir('storyteller-registry-');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const crewDir = path.join(home, 'crew-config');
  const env = { HOME: home, USERPROFILE: home, CREW_CONFIG_DIR: crewDir, PATH: '' };

  // Pre-seed a sibling persona descriptor to verify StoryTeller only writes its own file
  const personasDir = path.join(crewDir, 'registry', 'personas');
  fs.mkdirSync(personasDir, { recursive: true });
  const siblingPath = path.join(personasDir, 'rainmaker.json');
  const siblingContent = JSON.stringify({ schemaVersion: 1, id: 'rainmaker', storeFile: '.rainmaker.json' }) + '\n';
  fs.writeFileSync(siblingPath, siblingContent, 'utf8');

  // 1. Dry-run writes NOTHING
  const dryRes = installer.registerPersonaPresence({ env, dryRun: true });
  assert.equal(dryRes.ok, true);
  assert.equal(dryRes.dryRun, true);
  assert.equal(fs.existsSync(path.join(personasDir, 'storyteller.json')), false);
  assert.equal(fs.existsSync(path.join(crewDir, 'registry', 'presence.jsonl')), false);

  // 2. Live registration writes ONLY storyteller.json atomically + appends <4096B LF-only presence.jsonl
  const liveRes = installer.registerPersonaPresence({ env, dryRun: false, harnessesDetected: 2 });
  assert.equal(liveRes.ok, true);
  assert.equal(liveRes.dryRun, false);
  const writtenPath = path.join(personasDir, 'storyteller.json');
  assert.equal(fs.existsSync(writtenPath), true);
  assert.equal(fs.lstatSync(writtenPath).isSymbolicLink(), false);
  assert.deepEqual(JSON.parse(fs.readFileSync(writtenPath, 'utf8')), manifest);
  // Sibling descriptor left completely untouched
  assert.equal(fs.readFileSync(siblingPath, 'utf8'), siblingContent);

  const presencePath = path.join(crewDir, 'registry', 'presence.jsonl');
  const presenceRaw = fs.readFileSync(presencePath, 'utf8');
  assert.equal(presenceRaw.includes('\r'), false, 'presence.jsonl must be LF-only');
  const lines = presenceRaw.split('\n').filter(Boolean);
  assert.equal(lines.length, 1);
  assert.ok(Buffer.byteLength(`${lines[0]}\n`, 'utf8') < 4096, 'presence.jsonl line must be strictly < 4096 bytes');
  const parsedLine = JSON.parse(lines[0]);
  assert.equal(parsedLine.id, 'storyteller');
  assert.equal(parsedLine.storeFile, '.storyteller.json');
  assert.equal(parsedLine.pipelinePriority, 80);

  // 3. Invalid crew-persona.json fails closed
  const badRoot = makeTempDir('storyteller-bad-manifest-');
  t.after(() => fs.rmSync(badRoot, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(badRoot, 'crew-persona.json'),
    JSON.stringify({ schemaVersion: 1, id: 'crew', storeFile: '.crew.json' }),
    'utf8'
  );
  assert.throws(
    () => installer.registerPersonaPresence({ env, dryRun: true, root: badRoot }),
    /Invalid crew-persona\.json/
  );
});
