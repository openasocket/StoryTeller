'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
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
    'assets/seal-light.svg',
    'assets/seal-dark.svg',
    'assets/seal-nate.svg',
    'assets/seal-nate-light.svg',
    'assets/seal-nate-dark.svg',
    'assets/seal-nora.svg',
    'assets/seal-nora-light.svg',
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
    'assets/seal.png',
    'assets/seal-light.png',
    'assets/seal-dark.png',
    'assets/seal-nate.png',
    'assets/seal-nate-light.png',
    'assets/seal-nate-dark.png',
    'assets/seal-nora.png',
    'assets/seal-nora-light.png',
    'assets/seal-nora-dark.png',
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
  const fmMatch = skillRaw.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n)+/);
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

  // Fleet-wide commit trailer + structured commit body + explicit release notes policy
  for (const rel of ['AGENTS.md', 'agents/storyteller.md', '.github/copilot-instructions.md', 'rules/storyteller.mdc']) {
    const raw = readText(rel);
    assert.ok(
      raw.includes('Crew: StoryTeller') && raw.includes('CREW_GIT_TRAILERS=0'),
      `${rel} must enforce the Crew: git commit trailer and opt-out`
    );
    assert.match(
      raw,
      /bulleted body/i,
      `${rel} must require a bulleted commit body (no bare 1-line commits)`
    );
    assert.ok(
      raw.includes('--notes') && raw.includes('--generate-notes'),
      `${rel} must require explicit Markdown --notes and prohibit bare --generate-notes alone`
    );
  }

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
    '  "@acme/custom_plugin",',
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
    'enabled = ["headhoncho", "rainmaker", "neckbeard", "@acme/custom_plugin", "storyteller"]',
    'must preserve sibling Crew plugins and valid third-party quoted IDs in order, add storyteller, and drop commented/traversal IDs'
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
  assert.deepEqual(manifest.installerTargets, {
    schemaVersion: 1,
    flag: '--harness',
    format: 'csv',
    harnesses: ['claude', 'codex', 'copilot', 'grok', 'antigravity', 'gemini', 'pi', 'opencode', 'cursor'],
  });
  assert.deepEqual(manifest.tooling, {
    engine: 'engine/copy-seo-lint.js',
    engines: [
      'engine/copy-seo-lint.js',
      'engine/claim-parity.js',
      'engine/attribution-lint.js',
    ],
    toolInstaller: 'scripts/install-tools.js',
    connectors: 'connectors/templates.json',
    datasets: [
      'schema-org-vocab',
      'storyteller-anti-slop-banlist',
      'storyteller-positioning-frameworks',
    ],
    foundryBuiltins: ['copy_readability_slop_lint'],
  });
  const realRoot = fs.realpathSync(ROOT);
  const toolingRelPaths = [
    manifest.tooling.engine,
    ...manifest.tooling.engines,
    manifest.tooling.toolInstaller,
    manifest.tooling.connectors,
  ];
  for (const rel of toolingRelPaths) {
    assert.equal(typeof rel, 'string', `tooling path must be a string: ${rel}`);
    assert.equal(rel.startsWith('/'), false, `tooling path must be relative: ${rel}`);
    assert.equal(rel.includes('\\'), false, `tooling path must use POSIX separators: ${rel}`);
    assert.equal(path.isAbsolute(rel), false, `tooling path must not be absolute: ${rel}`);
    assert.equal(
      rel.split('/').some((seg) => !seg || seg === '.' || seg === '..'),
      false,
      `tooling path must not contain empty/./.. segments: ${rel}`
    );
    const abs = path.resolve(ROOT, rel);
    const st = fs.lstatSync(abs);
    assert.equal(st.isSymbolicLink(), false, `tooling path must not be a symlink: ${rel}`);
    assert.equal(st.isFile(), true, `tooling path must resolve to an existing file: ${rel}`);
    const realTarget = fs.realpathSync(abs);
    const relFromRoot = path.relative(realRoot, realTarget);
    assert.ok(
      relFromRoot && !relFromRoot.startsWith('..') && !path.isAbsolute(relFromRoot),
      `tooling path must remain contained inside repo root: ${rel}`
    );
  }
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
  const writtenManifest = JSON.parse(fs.readFileSync(writtenPath, 'utf8'));
  assert.equal(
    Object.prototype.hasOwnProperty.call(writtenManifest, 'installerTargets'),
    false,
    'drop-in registry descriptor must strip installerTargets for Rust #[serde(deny_unknown_fields)]'
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(writtenManifest, 'tooling'),
    false,
    'drop-in registry descriptor must strip tooling for Rust #[serde(deny_unknown_fields)]'
  );
  const expectedDropIn = { ...manifest };
  delete expectedDropIn.installerTargets;
  delete expectedDropIn.tooling;
  assert.deepEqual(writtenManifest, expectedDropIn);
  // Repo crew-persona.json keeps installerTargets and tooling intact
  const repoManifestAfter = JSON.parse(readText('crew-persona.json'));
  assert.ok(repoManifestAfter.installerTargets);
  assert.ok(repoManifestAfter.tooling);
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

  // 3. Invalid crew-persona.json fails closed (including unsafe tooling paths)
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

  for (const badTooling of [
    { ...manifest.tooling, engine: '../escape.js' },
    { ...manifest.tooling, connectors: '/opt/evil.json' },
    { ...manifest.tooling, engines: ['engine/copy-seo-lint.js', 'engine/../../evil.js'] },
    { ...manifest.tooling, datasets: ['../bad'] },
    'not-an-object',
  ]) {
    fs.writeFileSync(
      path.join(badRoot, 'crew-persona.json'),
      JSON.stringify({ ...manifest, tooling: badTooling }),
      'utf8'
    );
    assert.throws(
      () => installer.registerPersonaPresence({ env, dryRun: true, root: badRoot }),
      /Invalid crew-persona\.json/
    );
  }
});

test('install-all.js --harness/--harnesses selective targeting validates strictly, isolates mutations, strips drop-in installerTargets, and formats all 9 labels cleanly', (t) => {
  // 1. CLI parser accepts repeatable & CSV --harness / --harnesses forms across full allowlist
  assert.deepEqual(installer.parseCliArgs(['--harness', 'claude']).harnesses, ['claude']);
  assert.deepEqual(installer.parseCliArgs(['--harness=claude,codex']).harnesses, ['claude', 'codex']);
  assert.deepEqual(installer.parseCliArgs(['--harnesses', 'copilot,grok']).harnesses, ['copilot', 'grok']);
  assert.deepEqual(installer.parseCliArgs(['--harnesses=antigravity,gemini']).harnesses, ['antigravity', 'gemini']);
  assert.deepEqual(
    installer.parseCliArgs(['--harness', 'pi,opencode', '--harnesses=opencode,cursor', '--harness=claude']).harnesses,
    ['pi', 'opencode', 'cursor', 'claude']
  );
  assert.equal(installer.parseCliArgs([]).harnesses, undefined);

  // 2. Parser rejects empty, missing, malformed, and unknown harness IDs fail-closed
  const badArgvs = [
    ['--harness'],
    ['--harnesses'],
    ['--harness', '--dry-run'],
    ['--harnesses', '--json'],
    ['--harness='],
    ['--harnesses='],
    ['--harness=   '],
    ['--harness', 'bogus'],
    ['--harness=bogus'],
    ['--harnesses', 'claude,bogus'],
    ['--harness=claude,'],
    ['--harness=,claude'],
    ['--harness=claude,,codex'],
  ];
  for (const argv of badArgvs) {
    assert.throws(
      () => installer.parseCliArgs(argv),
      /Invalid --harness/,
      `Expected fail-closed error for ${JSON.stringify(argv)}`
    );
  }

  // 3. --help documents --harness <id[,id...]>
  const helpHome = makeTempDir('storyteller-help-');
  t.after(() => fs.rmSync(helpHome, { recursive: true, force: true }));
  const helpRes = spawnSync(process.execPath, [path.join(ROOT, 'scripts/install-all.js'), '--help'], {
    cwd: ROOT,
    env: { HOME: helpHome, USERPROFILE: helpHome, PATH: '' },
    encoding: 'utf8',
  });
  assert.equal(helpRes.status, 0);
  assert.ok(helpRes.stdout.includes('--harness <id[,id...]>'), '--help must document --harness <id[,id...]>');

  // 4. Spawned CLI exits 1 on --harness bogus and empty --harness= without touching disk
  const badHome = makeTempDir('storyteller-bad-harness-');
  t.after(() => fs.rmSync(badHome, { recursive: true, force: true }));
  const badCrewDir = path.join(badHome, 'crew-config');
  const badEnv = { HOME: badHome, USERPROFILE: badHome, CREW_CONFIG_DIR: badCrewDir, PATH: '' };
  for (const badArgs of [['--harness', 'bogus', '--no-pull'], ['--harness=', '--no-pull']]) {
    const res = spawnSync(process.execPath, [path.join(ROOT, 'scripts/install-all.js'), ...badArgs], {
      cwd: ROOT,
      env: badEnv,
      encoding: 'utf8',
    });
    assert.equal(res.status, 1, `Expected exit 1 for ${JSON.stringify(badArgs)}`);
    assert.match(res.stderr, /Invalid --harness/);
    assert.equal(fs.existsSync(badCrewDir), false, 'failed CLI must not create CREW_CONFIG_DIR');
  }

  // 5. --harness claude in isolated HOME with ALL 9 harness directories pre-seeded mutates ONLY claude
  const home = makeTempDir('storyteller-select-claude-');
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const crewDir = path.join(home, 'crew-config');
  const xdgDir = path.join(home, '.config');

  // Seed all 9 harness roots + sentinel files & stale caches in unselected harnesses
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });

  const codexRoot = path.join(home, '.codex');
  const codexStaleCache = path.join(codexRoot, 'plugins', 'cache', 'storyteller', 'storyteller', '0.0.1');
  const codexTempSibling = path.join(codexRoot, 'plugins', 'cache', 'storyteller', 'plugin-install-old');
  fs.mkdirSync(codexStaleCache, { recursive: true });
  fs.mkdirSync(codexTempSibling, { recursive: true });
  const codexConfigPath = path.join(codexRoot, 'config.toml');
  const codexConfigOrig = '# sentinel codex config\n';
  fs.writeFileSync(codexConfigPath, codexConfigOrig, 'utf8');

  const grokRoot = path.join(home, '.grok');
  const grokStaleDir = path.join(grokRoot, 'installed-plugins', 'storyteller-stale');
  fs.mkdirSync(grokStaleDir, { recursive: true });
  const grokConfigPath = path.join(grokRoot, 'config.toml');
  const grokConfigOrig = '# sentinel grok config\n';
  fs.writeFileSync(grokConfigPath, grokConfigOrig, 'utf8');

  const agyPluginsRoot = path.join(home, '.gemini', 'config', 'plugins');
  const geminiExtRoot = path.join(home, '.gemini', 'extensions');
  fs.mkdirSync(agyPluginsRoot, { recursive: true });
  fs.mkdirSync(geminiExtRoot, { recursive: true });
  const geminiMdPath = path.join(home, '.gemini', 'GEMINI.md');
  const geminiMdOrig = '# sentinel gemini rules\n';
  fs.writeFileSync(geminiMdPath, geminiMdOrig, 'utf8');

  const copilotPluginsRoot = path.join(home, '.copilot', 'plugins');
  fs.mkdirSync(copilotPluginsRoot, { recursive: true });

  const piExtDir = path.join(home, '.pi', 'agent', 'extensions');
  fs.mkdirSync(piExtDir, { recursive: true });

  const ocRoot = path.join(xdgDir, 'opencode');
  fs.mkdirSync(ocRoot, { recursive: true });

  const cursorRoot = path.join(home, '.cursor');
  fs.mkdirSync(cursorRoot, { recursive: true });
  const cursorHooksPath = path.join(cursorRoot, 'hooks.json');
  const cursorHooksOrig = JSON.stringify({ version: 1, hooks: {} }, null, 2) + '\n';
  fs.writeFileSync(cursorHooksPath, cursorHooksOrig, 'utf8');

  const env = {
    HOME: home,
    USERPROFILE: home,
    PATH: '',
    CREW_CONFIG_DIR: crewDir,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: codexRoot,
    XDG_CONFIG_HOME: xdgDir,
    CURSOR_CONFIG_DIR: cursorRoot,
  };

  const claudeOnlyRun = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/install-all.js'), '--harness', 'claude', '--no-pull'],
    { cwd: ROOT, env, encoding: 'utf8' }
  );
  assert.equal(claudeOnlyRun.status, 0, `stderr: ${claudeOnlyRun.stderr}`);
  assert.equal(claudeOnlyRun.stdout.includes('undefined'), false, 'output must never print "undefined"');
  assert.ok(claudeOnlyRun.stdout.includes('Claude Code'), 'output must show Claude Code label');
  assert.ok(claudeOnlyRun.stdout.includes('Cursor'), 'output must show Cursor label');
  assert.ok(claudeOnlyRun.stdout.includes('skipped (not selected)'), 'unselected harnesses must be marked skipped');

  // Claude Code WAS synced
  const pkg = JSON.parse(readText('package.json'));
  assert.equal(
    fs.existsSync(path.join(home, '.claude', 'plugins', 'cache', 'storyteller', 'storyteller', pkg.version, 'package.json')),
    true,
    'selected claude harness must be synced'
  );
  assert.equal(fs.existsSync(path.join(home, '.claude', 'settings.json')), true);

  // ALL 8 unselected harnesses remain completely untouched (zero writes, zero cache pruning)
  assert.equal(fs.readFileSync(codexConfigPath, 'utf8'), codexConfigOrig);
  assert.equal(fs.existsSync(codexStaleCache), true, 'unselected codex stale cache must NOT be pruned');
  assert.equal(fs.existsSync(codexTempSibling), true, 'unselected codex temp dir must NOT be pruned');
  assert.equal(
    fs.existsSync(path.join(codexRoot, 'plugins', 'cache', 'storyteller', 'storyteller', pkg.version)),
    false,
    'unselected codex must NOT receive new cache'
  );
  assert.equal(fs.readFileSync(grokConfigPath, 'utf8'), grokConfigOrig);
  assert.equal(fs.existsSync(grokStaleDir), true, 'unselected grok dir must NOT be pruned');
  assert.equal(fs.existsSync(path.join(grokRoot, 'installed-plugins', 'storyteller-local')), false);
  assert.equal(fs.existsSync(path.join(agyPluginsRoot, 'storyteller')), false);
  assert.equal(fs.readFileSync(geminiMdPath, 'utf8'), geminiMdOrig);
  assert.equal(fs.existsSync(path.join(geminiExtRoot, 'storyteller')), false);
  assert.equal(fs.existsSync(path.join(copilotPluginsRoot, 'storyteller')), false);
  assert.equal(fs.existsSync(path.join(piExtDir, 'storyteller')), false);
  assert.equal(fs.existsSync(path.join(ocRoot, 'plugins', 'storyteller.mjs')), false);
  assert.equal(fs.existsSync(path.join(cursorRoot, 'plugins', 'storyteller')), false);
  assert.equal(fs.readFileSync(cursorHooksPath, 'utf8'), cursorHooksOrig);

  // Drop-in registry descriptor stripped installerTargets and tooling while repo manifest kept both
  const dropInPath = path.join(crewDir, 'registry', 'personas', 'storyteller.json');
  assert.equal(fs.existsSync(dropInPath), true);
  const dropIn = JSON.parse(fs.readFileSync(dropInPath, 'utf8'));
  assert.equal(Object.prototype.hasOwnProperty.call(dropIn, 'installerTargets'), false);
  assert.equal(Object.prototype.hasOwnProperty.call(dropIn, 'tooling'), false);
  assert.equal(dropIn.id, 'storyteller');

  // 6. Repeatable + CSV --harness / --harnesses with --json targets ONLY pi, opencode, cursor
  const multiRun = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/install-all.js'), '--harness', 'pi', '--harnesses=opencode,cursor', '--no-pull', '--json'],
    { cwd: ROOT, env, encoding: 'utf8' }
  );
  assert.equal(multiRun.status, 0, `stderr: ${multiRun.stderr}`);
  const multiReport = JSON.parse(multiRun.stdout);
  assert.deepEqual(multiReport.selectedHarnesses, ['pi', 'opencode', 'cursor']);
  const detectedIds = multiReport.results.filter((r) => r.detected).map((r) => r.id);
  assert.deepEqual(detectedIds, ['pi', 'opencode', 'cursor']);
  assert.equal(fs.existsSync(path.join(piExtDir, 'storyteller', 'package.json')), true);
  assert.equal(fs.existsSync(path.join(ocRoot, 'plugins', 'storyteller.mjs')), true);
  assert.equal(fs.existsSync(path.join(cursorRoot, 'plugins', 'storyteller', 'package.json')), true);
  // Still untouched: codex, grok, antigravity, gemini, copilot
  assert.equal(fs.readFileSync(codexConfigPath, 'utf8'), codexConfigOrig);
  assert.equal(fs.readFileSync(grokConfigPath, 'utf8'), grokConfigOrig);
  assert.equal(fs.existsSync(path.join(agyPluginsRoot, 'storyteller')), false);
  assert.equal(fs.existsSync(path.join(geminiExtRoot, 'storyteller')), false);
  assert.equal(fs.existsSync(path.join(copilotPluginsRoot, 'storyteller')), false);
});

// ---------------------------------------------------------------------------
// Systemic Hardening Regression Tests (Bug Classes 1, 2, 4, 5, 6, 7, 8)
// ---------------------------------------------------------------------------

test('Bug Class 1: nested destination symlinks, OpenCode/cache symlinks, and oversized/symlinked configs fail closed', (t) => {
  const base = makeTempDir('storyteller-bc1-');
  const outside = makeTempDir('storyteller-bc1-out-');
  t.after(() => {
    fs.rmSync(base, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  // 1. SYNC_ITEMS includes lib so installed plugin bundles include lib/fs-safe.js
  assert.ok(installer.SYNC_ITEMS.includes('lib'), 'SYNC_ITEMS must include lib');

  // 2. copyTreeFiltered rejects nested symlink inside destination without writing outside
  const destTree = path.join(base, 'plugin-dest');
  fs.mkdirSync(path.join(destTree, 'skills'), { recursive: true });
  const outsideTargetDir = path.join(outside, 'outside-skill-dir');
  fs.mkdirSync(outsideTargetDir, { recursive: true });
  fs.symlinkSync(outsideTargetDir, path.join(destTree, 'skills', 'storyteller'));
  assert.throws(
    () => installer.copyTreeFiltered(ROOT, destTree),
    /symlink/i,
    'copyTreeFiltered must reject nested destination symlinks'
  );
  assert.equal(
    fs.existsSync(path.join(outsideTargetDir, 'SKILL.md')),
    false,
    'must never write through nested destination symlink'
  );

  // 3. syncOpenCode rejects symlinked target file without overwriting outside target
  const ocHome = path.join(base, 'oc-home');
  const ocPluginsDir = path.join(ocHome, '.config', 'opencode', 'plugins');
  fs.mkdirSync(ocPluginsDir, { recursive: true });
  const outsideMjs = path.join(outside, 'outside.mjs');
  fs.writeFileSync(outsideMjs, '// ORIGINAL_OUTSIDE\n', 'utf8');
  fs.symlinkSync(outsideMjs, path.join(ocPluginsDir, 'storyteller.mjs'));
  const ocReport = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    harnesses: ['opencode'],
    bins: {},
    env: {
      HOME: ocHome,
      USERPROFILE: ocHome,
      XDG_CONFIG_HOME: path.join(ocHome, '.config'),
      CREW_CONFIG_DIR: path.join(ocHome, 'crew'),
      PATH: '',
    },
  });
  const ocRes = ocReport.results.find((r) => r.id === 'opencode');
  assert.equal(ocRes.status, 'error');
  assert.match(ocRes.error, /symlink/i);
  assert.equal(fs.readFileSync(outsideMjs, 'utf8'), '// ORIGINAL_OUTSIDE\n');

  // 4. pruneSupersededCaches rejects symlinked cache parent dirs fail-closed
  const pruneHome = path.join(base, 'prune-sym-home');
  const claudeCacheGrandparent = path.join(pruneHome, '.claude', 'plugins', 'cache', 'storyteller');
  fs.mkdirSync(claudeCacheGrandparent, { recursive: true });
  const outsideCache = path.join(outside, 'decoy-cache');
  fs.mkdirSync(path.join(outsideCache, '0.0.1'), { recursive: true });
  fs.mkdirSync(path.join(outsideCache, '0.1.5'), { recursive: true });
  fs.symlinkSync(outsideCache, path.join(claudeCacheGrandparent, 'storyteller'));
  assert.throws(
    () =>
      installer.pruneSupersededCaches({
        home: pruneHome,
        version: '0.1.5',
        harnesses: ['claude'],
        env: { HOME: pruneHome, CLAUDE_CONFIG_DIR: path.join(pruneHome, '.claude') },
      }),
    /symlink/i
  );
  assert.equal(fs.existsSync(path.join(outsideCache, '0.0.1')), true, 'must not delete inside symlinked cache dir');

  // 5. Oversized (> 2 MiB) and symlinked Claude settings.json fail closed without clobbering
  const bigHome = path.join(base, 'big-home');
  const bigClaude = path.join(bigHome, '.claude');
  fs.mkdirSync(bigClaude, { recursive: true });
  const bigSettingsPath = path.join(bigClaude, 'settings.json');
  const bigPayload = `{"pad":"${'a'.repeat(2 * 1024 * 1024 + 64)}"}\n`;
  fs.writeFileSync(bigSettingsPath, bigPayload, 'utf8');
  const bigReport = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    harnesses: ['claude'],
    bins: {},
    env: {
      HOME: bigHome,
      USERPROFILE: bigHome,
      CLAUDE_CONFIG_DIR: bigClaude,
      CREW_CONFIG_DIR: path.join(bigHome, 'crew'),
      PATH: '',
    },
  });
  const bigClaudeRes = bigReport.results.find((r) => r.id === 'claude');
  assert.equal(bigClaudeRes.status, 'error');
  assert.match(bigClaudeRes.error, /exceeds|limit/i);
  assert.equal(fs.statSync(bigSettingsPath).size, Buffer.byteLength(bigPayload, 'utf8'));
});

test('Bug Class 2: multiline/comment/whitespace TOML mergers for Grok & Codex fail closed without writing', (t) => {
  const base = makeTempDir('storyteller-bc2-');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  // 1. Grok: triple-quoted multiline strings containing fake [plugins] header + [ plugins ] whitespace
  const grokTripleQuote = [
    '[notes]',
    'banner = """',
    '[plugins]',
    'enabled = ["fake-in-triple-double"]',
    '"""',
    "literal = '''",
    '[plugins]',
    'enabled = ["fake-in-triple-single"]',
    "'''",
    '',
    '[  plugins  ]',
    'enabled = [',
    '  "vendor:tool", # keep third-party ID',
    '  "Acme_Plugin",',
    '  "foo@bar",',
    ']',
  ].join('\n');
  const grokMerged = installer.mergeGrokEnabledPluginsToml(grokTripleQuote, 'storyteller');
  assert.ok(grokMerged.includes('fake-in-triple-double'), 'must preserve triple-double string content untouched');
  assert.ok(grokMerged.includes('fake-in-triple-single'), 'must preserve triple-single string content untouched');
  assert.ok(
    grokMerged.includes('enabled = ["vendor:tool", "Acme_Plugin", "foo@bar", "storyteller"]'),
    `expected third-party IDs preserved + storyteller added, got:\n${grokMerged}`
  );

  // 2. Grok: fail closed on unclosed [, unclosed quote, non-array enabled, invalid tokens, unclosed triple-quote
  const badGrokTomls = [
    '[plugins]\nenabled = ["a", "b"\n',
    '[plugins]\nenabled = ["unclosed\n',
    '[plugins]\nenabled = true\n',
    '[plugins]\nenabled = "storyteller"\n',
    '[plugins]\nenabled = [123]\n',
    '[plugins]\nenabled = ["a" "b"]\n',
    '[notes]\nx = """\nunclosed multiline\n',
  ];
  for (const bad of badGrokTomls) {
    assert.throws(
      () => installer.mergeGrokEnabledPluginsToml(bad, 'storyteller'),
      /Invalid Grok config\.toml/,
      `expected mergeGrokEnabledPluginsToml to fail closed on: ${JSON.stringify(bad)}`
    );
  }

  // 3. Codex: ignores comments & triple-quoted strings, flips enabled = false past comments/other keys, inserts enabled = true if missing
  const codexComplex = [
    '# [plugins."storyteller@storyteller"]',
    '# enabled = true',
    'help = """',
    '[marketplaces.storyteller]',
    '[plugins."storyteller@storyteller"]',
    'enabled = false',
    '"""',
    '',
    '[plugins."storyteller@storyteller"]',
    '# user disabled temporarily',
    'channel = "stable"',
    'enabled = false # keep inline comment',
    '',
    '[other]',
    'flag = true',
  ].join('\n');
  const codexMerged = installer.mergeCodexConfigToml(codexComplex, installer.REPO_GIT_URL, 'storyteller');
  assert.ok(codexMerged.includes('enabled = true # keep inline comment'));
  assert.ok(codexMerged.includes('channel = "stable"'));
  assert.ok(codexMerged.includes('[marketplaces.storyteller]\nsource_type = "git"'));
  // Triple-quoted string interior remained untouched
  assert.ok(codexMerged.includes('help = """\n[marketplaces.storyteller]\n[plugins."storyteller@storyteller"]\nenabled = false\n"""'));

  // Missing enabled key inside existing plugin table inserts enabled = true
  const codexMissingEnabled = '[plugins."storyteller@storyteller"]\nchannel = "beta"\n\n[other]\nx = 1\n';
  const codexInserted = installer.mergeCodexConfigToml(codexMissingEnabled, installer.REPO_GIT_URL, 'storyteller');
  assert.match(codexInserted, /\[plugins\."storyteller@storyteller"\]\nchannel = "beta"\nenabled = true\n\n\[other\]/);

  // Malformed Codex TOML throws fail-closed
  for (const bad of [
    '[plugins."storyteller@storyteller"\nenabled = true\n',
    '[plugins."storyteller@storyteller"]\nenabled = "yes"\n',
    'broken_quote = "unterminated\n',
    'unclosed_arr = [1, 2\n',
    'not valid toml without equals\n',
  ]) {
    assert.throws(
      () => installer.mergeCodexConfigToml(bad, installer.REPO_GIT_URL, 'storyteller'),
      /Invalid Codex config\.toml/,
      `expected mergeCodexConfigToml to fail closed on: ${JSON.stringify(bad)}`
    );
  }

  // 4. syncGrok and syncCodex do NOT swallow TOML parse errors or clobber files on disk
  const home = path.join(base, 'toml-err-home');
  const grokCfg = path.join(home, '.grok', 'config.toml');
  const codexCfg = path.join(home, '.codex', 'config.toml');
  fs.mkdirSync(path.dirname(grokCfg), { recursive: true });
  fs.mkdirSync(path.dirname(codexCfg), { recursive: true });
  const badGrokRaw = '[plugins]\nenabled = ["unclosed\n';
  const badCodexRaw = '[plugins."storyteller@storyteller"]\nenabled = "not-bool"\n';
  fs.writeFileSync(grokCfg, badGrokRaw, 'utf8');
  fs.writeFileSync(codexCfg, badCodexRaw, 'utf8');

  const rep = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    harnesses: ['grok', 'codex'],
    bins: {},
    env: {
      HOME: home,
      USERPROFILE: home,
      CODEX_HOME: path.join(home, '.codex'),
      CREW_CONFIG_DIR: path.join(home, 'crew'),
      PATH: '',
    },
  });
  const grokR = rep.results.find((r) => r.id === 'grok');
  const codexR = rep.results.find((r) => r.id === 'codex');
  assert.equal(grokR.status, 'error');
  assert.match(grokR.error, /Invalid Grok config\.toml/);
  assert.equal(fs.readFileSync(grokCfg, 'utf8'), badGrokRaw, 'malformed Grok config.toml must not be overwritten');
  assert.equal(codexR.status, 'error');
  assert.match(codexR.error, /Invalid Codex config\.toml/);
  assert.equal(fs.readFileSync(codexCfg, 'utf8'), badCodexRaw, 'malformed Codex config.toml must not be overwritten');
});

test('Bug Class 4: buildSafeSpawnSpec rejects .ps1/.vbs/.js/.jse/.wsf/.wsh/.hta, allows Program Files (x86), and resolveCmdShim rejects unsafe paths/symlinks', (t) => {
  const base = makeTempDir('storyteller-bc4-');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  // 1. Unsafe Windows script extensions explicitly rejected fail-closed
  for (const ext of ['.ps1', '.vbs', '.js', '.jse', '.wsf', '.wsh', '.hta', '.PS1', '.ps1 ']) {
    const spec = installer.buildSafeSpawnSpec(`/usr/local/bin/tool${ext}`, ['--version']);
    assert.equal(spec.ok, false, `must reject unsafe Windows script extension ${ext}`);
    assert.match(spec.error, /unsafe Windows script extension/i);
  }

  // 2. Parentheses allowed in executable paths like C:\Program Files (x86)\...
  const winExe = 'C:\\Program Files (x86)\\Claude\\claude.exe';
  const okSpec = installer.buildSafeSpawnSpec(winExe, ['--version']);
  assert.equal(okSpec.ok, true);
  assert.equal(okSpec.command, winExe);
  assert.equal(okSpec.shell, false);

  // .cmd shim inside a (x86) directory resolves cleanly
  const x86Dir = path.join(base, 'Program Files (x86)', 'npm');
  const pkgDir = path.join(x86Dir, 'node_modules', 'demo');
  fs.mkdirSync(pkgDir, { recursive: true });
  const script = path.join(pkgDir, 'cli.js');
  fs.writeFileSync(script, 'process.exit(0);\n', 'utf8');
  const x86Cmd = path.join(x86Dir, 'demo.cmd');
  fs.writeFileSync(x86Cmd, '@ECHO off\r\n"%dp0%\\node_modules\\demo\\cli.js" %*\r\n', 'utf8');
  const x86Spec = installer.buildSafeSpawnSpec(x86Cmd, ['--help']);
  assert.equal(x86Spec.ok, true);
  assert.equal(x86Spec.command, process.execPath);
  assert.equal(x86Spec.resolvedFromShim, true);

  // 3. resolveCmdShim rejects \r, \n, \0, ", % and symlinked .cmd shims
  for (const bad of [`${x86Cmd}\r`, `${x86Cmd}\n`, `${x86Cmd}\0`, `"${x86Cmd}"`, `${x86Dir}/%TEMP%.cmd`]) {
    assert.equal(installer.resolveCmdShim(bad), null, `resolveCmdShim must reject ${JSON.stringify(bad)}`);
  }
  const symCmd = path.join(x86Dir, 'sym.cmd');
  fs.symlinkSync(x86Cmd, symCmd);
  assert.equal(installer.resolveCmdShim(symCmd), null, 'resolveCmdShim must reject symlinked .cmd shim');
});

test('Bug Class 5 & 6: fresh-install activation via binPath, CLI-failed reporting, corrupt JSON fail-closed + per-harness error isolation, and atomic writes / appendFileNoFollow', (t) => {
  const base = makeTempDir('storyteller-bc56-');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const isWin = process.platform === 'win32';
  const stubDir = path.join(base, 'stubs');
  fs.mkdirSync(stubDir, { recursive: true });
  const makeStub = (name, exitCode) => {
    if (isWin) {
      const jsFile = path.join(stubDir, `${name}.js`);
      fs.writeFileSync(jsFile, `process.exit(${exitCode});\n`, 'utf8');
      const cmdFile = path.join(stubDir, `${name}.cmd`);
      fs.writeFileSync(cmdFile, `@ECHO off\r\n"%dp0%\\${name}.js" %*\r\n`, 'utf8');
      return cmdFile;
    }
    const shFile = path.join(stubDir, name);
    fs.writeFileSync(shFile, `#!/bin/sh\nexit ${exitCode}\n`, 'utf8');
    fs.chmodSync(shFile, 0o755);
    return shFile;
  };

  // 1. Fresh-install activation from empty HOME using ONLY binPaths (no pre-existing ~/.claude, ~/.codex, ~/.grok, etc.)
  const freshHome = path.join(base, 'fresh-home');
  fs.mkdirSync(freshHome, { recursive: true });
  const failStub = makeStub('fail-cli', 1);
  const okStub = makeStub('ok-cli', 0);

  const freshEnv = {
    HOME: freshHome,
    USERPROFILE: freshHome,
    CLAUDE_CONFIG_DIR: path.join(freshHome, '.claude'),
    CODEX_HOME: path.join(freshHome, '.codex'),
    XDG_CONFIG_HOME: path.join(freshHome, '.config'),
    CURSOR_CONFIG_DIR: path.join(freshHome, '.cursor'),
    CREW_CONFIG_DIR: path.join(freshHome, 'crew'),
    PATH: '',
  };

  const freshReport = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    env: freshEnv,
    bins: {
      claude: failStub, // fails CLI, must still create config files & NOT claim "CLI updated"
      codex: okStub,
      grok: okStub,
      agy: okStub,
      gemini: okStub,
      copilot: failStub,
      pi: okStub,
      opencode: okStub,
    },
  });

  // Claude created missing root dir & JSON configs, and did NOT falsely report "CLI updated"
  const claudeR = freshReport.results.find((r) => r.id === 'claude');
  assert.equal(claudeR.detected, true);
  assert.equal(claudeR.status, undefined);
  assert.equal(claudeR.action.includes('CLI updated'), false, 'failed CLI must not report CLI updated');
  assert.equal(fs.existsSync(path.join(freshHome, '.claude', 'settings.json')), true);
  assert.equal(fs.existsSync(path.join(freshHome, '.claude', 'plugins', 'known_marketplaces.json')), true);
  assert.equal(fs.existsSync(path.join(freshHome, '.claude', 'plugins', 'installed_plugins.json')), true);
  assert.equal(
    fs.existsSync(path.join(freshHome, '.claude', 'plugins', 'cache', 'storyteller', 'storyteller', freshReport.version, 'lib', 'fs-safe.js')),
    true,
    'installed bundle must include lib/fs-safe.js'
  );

  // Codex created config.toml & reported CLI updated
  const codexR = freshReport.results.find((r) => r.id === 'codex');
  assert.equal(codexR.detected, true);
  assert.ok(codexR.action.includes('CLI updated'));
  const codexToml = fs.readFileSync(path.join(freshHome, '.codex', 'config.toml'), 'utf8');
  assert.ok(codexToml.includes('[plugins."storyteller@storyteller"]'));
  assert.ok(codexToml.includes('enabled = true'));

  // Grok created registry.json & config.toml
  assert.equal(fs.existsSync(path.join(freshHome, '.grok', 'installed-plugins', 'registry.json')), true);
  assert.ok(fs.readFileSync(path.join(freshHome, '.grok', 'config.toml'), 'utf8').includes('enabled = ["storyteller"]'));

  // Antigravity, Gemini, Copilot, Pi, OpenCode all created fresh installs
  assert.equal(fs.existsSync(path.join(freshHome, '.gemini', 'config', 'plugins', 'storyteller', 'package.json')), true);
  assert.equal(fs.existsSync(path.join(freshHome, '.gemini', 'extensions', 'storyteller', 'package.json')), true);
  assert.equal(fs.existsSync(path.join(freshHome, '.copilot', 'plugins', 'storyteller', 'package.json')), true);
  assert.equal(fs.existsSync(path.join(freshHome, '.pi', 'agent', 'extensions', 'storyteller', 'package.json')), true);
  assert.equal(fs.existsSync(path.join(freshHome, '.config', 'opencode', 'plugins', 'storyteller.mjs')), true);
  const copilotR = freshReport.results.find((r) => r.id === 'copilot');
  assert.equal(copilotR.action.includes('CLI updated'), false, 'failed Copilot CLI must not report CLI updated');

  // Zero leftover .tmp files across config directories
  for (const dir of [
    path.join(freshHome, '.claude'),
    path.join(freshHome, '.claude', 'plugins'),
    path.join(freshHome, '.codex'),
    path.join(freshHome, '.grok'),
    path.join(freshHome, '.grok', 'installed-plugins'),
    path.join(freshHome, '.config', 'opencode', 'plugins'),
    path.join(freshHome, 'crew', 'registry', 'personas'),
  ]) {
    const tmps = fs.readdirSync(dir).filter((f) => f.endsWith('.tmp'));
    assert.deepEqual(tmps, [], `unexpected leftover .tmp files in ${dir}`);
  }

  // 2. Corrupt/non-object JSON fails closed AND isolates error so sibling harnesses + tooling + registry STILL succeed
  const isoHome = path.join(base, 'iso-home');
  fs.mkdirSync(path.join(isoHome, '.claude'), { recursive: true });
  fs.mkdirSync(path.join(isoHome, '.codex'), { recursive: true });
  fs.mkdirSync(path.join(isoHome, '.grok', 'installed-plugins'), { recursive: true });
  const badSettingsRaw = '["not-an-object"]\n';
  const badGrokRegRaw = '{"version":1,"repos":[]}\n';
  fs.writeFileSync(path.join(isoHome, '.claude', 'settings.json'), badSettingsRaw, 'utf8');
  fs.writeFileSync(path.join(isoHome, '.grok', 'installed-plugins', 'registry.json'), badGrokRegRaw, 'utf8');

  const isoCrew = path.join(isoHome, 'crew');
  const isoReport = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    harnesses: ['claude', 'codex', 'grok'],
    bins: {},
    env: {
      HOME: isoHome,
      USERPROFILE: isoHome,
      CLAUDE_CONFIG_DIR: path.join(isoHome, '.claude'),
      CODEX_HOME: path.join(isoHome, '.codex'),
      CREW_CONFIG_DIR: isoCrew,
      PATH: '',
    },
  });

  const isoClaude = isoReport.results.find((r) => r.id === 'claude');
  const isoCodex = isoReport.results.find((r) => r.id === 'codex');
  const isoGrok = isoReport.results.find((r) => r.id === 'grok');
  assert.equal(isoClaude.status, 'error');
  assert.match(isoClaude.error, /expected top-level JSON object/);
  assert.equal(fs.readFileSync(path.join(isoHome, '.claude', 'settings.json'), 'utf8'), badSettingsRaw);
  assert.equal(isoGrok.status, 'error');
  assert.match(isoGrok.error, /"repos" must be a JSON object/);
  assert.equal(fs.readFileSync(path.join(isoHome, '.grok', 'installed-plugins', 'registry.json'), 'utf8'), badGrokRegRaw);
  // Codex, tooling config, and Crew registry STILL succeeded!
  assert.equal(isoCodex.detected, true);
  assert.equal(isoCodex.status, undefined);
  assert.equal(fs.existsSync(path.join(isoHome, '.codex', 'config.toml')), true);
  assert.equal(isoReport.tooling.persisted, true);
  assert.equal(isoReport.registry.ok, true);
  assert.equal(fs.existsSync(path.join(isoCrew, 'registry', 'personas', 'storyteller.json')), true);

  // 3. presence.jsonl refuses symlink via appendFileNoFollow
  const symCrew = path.join(base, 'sym-crew');
  fs.mkdirSync(path.join(symCrew, 'registry'), { recursive: true });
  const decoyPresence = path.join(base, 'decoy-presence.jsonl');
  fs.writeFileSync(decoyPresence, 'DO_NOT_TOUCH\n', 'utf8');
  fs.symlinkSync(decoyPresence, path.join(symCrew, 'registry', 'presence.jsonl'));
  assert.throws(
    () =>
      installer.registerPersonaPresence({
        dryRun: false,
        env: { HOME: base, USERPROFILE: base, CREW_CONFIG_DIR: symCrew, PATH: '' },
      }),
    /symlink/i
  );
  assert.equal(fs.readFileSync(decoyPresence, 'utf8'), 'DO_NOT_TOUCH\n');
});

test('Bug Class 7: trySafeAutoPull enforces main/origin/clean guards, autoPull defaults off, and findBinaryOnPath enforces POSIX X_OK', (t) => {
  const base = makeTempDir('storyteller-bc7-');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  // 1. autoPull defaults off in syncAllHarnesses and surfaces autoPullResult
  const home = path.join(base, 'home');
  fs.mkdirSync(home, { recursive: true });
  const rep = installer.syncAllHarnesses({
    dryRun: true,
    bins: {},
    env: { HOME: home, USERPROFILE: home, CREW_CONFIG_DIR: path.join(home, 'crew'), PATH: '' },
  });
  assert.ok(rep.autoPullResult);
  assert.equal(rep.autoPullResult.attempted, false);
  assert.equal(rep.autoPullResult.ok, false);

  // 2. trySafeAutoPull guards: missing gitBin & non-git dir
  assert.equal(installer.trySafeAutoPull(null, process.env, base).skippedReason, 'git binary not found');
  const gitBin = installer.findBinaryOnPath('git', process.env);
  if (gitBin) {
    assert.equal(installer.trySafeAutoPull(gitBin, process.env, base).skippedReason, 'not a git repository');

    // Create real temp git repo to test non-main, detached HEAD, no origin, and dirty tree guards
    const repo = path.join(base, 'git-repo');
    fs.mkdirSync(repo, { recursive: true });
    const git = (args) => {
      const res = spawnSync(
        gitBin,
        ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args],
        {
          cwd: repo,
          env: {
            ...process.env,
            GIT_CONFIG_NOSYSTEM: '1',
            GIT_AUTHOR_NAME: 'Test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'Test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
          },
          encoding: 'utf8',
        }
      );
      assert.equal(
        res.status,
        0,
        `ephemeral test git ${args.join(' ')} failed (status=${res.status}): ${res.stderr || ''}`
      );
      return res;
    };
    git(['init', '-b', 'feature-x']);
    fs.writeFileSync(path.join(repo, 'a.txt'), 'v1\n', 'utf8');
    git(['add', 'a.txt']);
    git(['commit', '-m', 'init']);

    // Non-main branch skipped
    const nonMain = installer.trySafeAutoPull(gitBin, process.env, repo);
    assert.equal(nonMain.attempted, false);
    assert.match(nonMain.skippedReason, /non-main branch/);

    // Detached HEAD skipped
    const headSha = git(['rev-parse', 'HEAD']).stdout.trim();
    git(['checkout', '--detach', headSha]);
    const detached = installer.trySafeAutoPull(gitBin, process.env, repo);
    assert.equal(detached.attempted, false);
    assert.equal(detached.skippedReason, 'detached HEAD');

    // On main with no origin remote -> skipped
    git(['checkout', '-b', 'main']);
    const noOrigin = installer.trySafeAutoPull(gitBin, process.env, repo);
    assert.equal(noOrigin.attempted, false);
    assert.equal(noOrigin.skippedReason, 'no origin remote configured');

    // With origin remote but dirty working tree -> skipped
    git(['remote', 'add', 'origin', 'https://example.invalid/repo.git']);
    fs.writeFileSync(path.join(repo, 'dirty.txt'), 'dirty\n', 'utf8');
    const dirty = installer.trySafeAutoPull(gitBin, process.env, repo);
    assert.equal(dirty.attempted, false);
    assert.equal(dirty.skippedReason, 'dirty working tree');
  }

  // 3. findBinaryOnPath skips non-executable 0o644 file on POSIX and finds 0o755 executable later in PATH
  if (process.platform !== 'win32') {
    const dir1 = path.join(base, 'bin1');
    const dir2 = path.join(base, 'bin2');
    fs.mkdirSync(dir1, { recursive: true });
    fs.mkdirSync(dir2, { recursive: true });
    const nonExec = path.join(dir1, 'fakeharness');
    const execBin = path.join(dir2, 'fakeharness');
    fs.writeFileSync(nonExec, '#!/bin/sh\necho nope\n', 'utf8');
    fs.chmodSync(nonExec, 0o644);
    fs.writeFileSync(execBin, '#!/bin/sh\necho ok\n', 'utf8');
    fs.chmodSync(execBin, 0o755);

    const found = installer.findBinaryOnPath('fakeharness', {
      HOME: base,
      PATH: `${dir1}:${dir2}`,
    });
    assert.equal(found, execBin, 'findBinaryOnPath must enforce POSIX X_OK');
  }
});

test('Bug Class 8: --mirror-skills prunes duplicate standalone skills by default and mirrors when opted in', (t) => {
  const base = makeTempDir('storyteller-bc8-');
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));

  const env = {
    HOME: base,
    USERPROFILE: base,
    CLAUDE_CONFIG_DIR: path.join(base, '.claude'),
    CODEX_HOME: path.join(base, '.codex'),
    CURSOR_CONFIG_DIR: path.join(base, '.cursor'),
    CREW_CONFIG_DIR: path.join(base, 'crew'),
    PATH: '',
  };

  // Seed duplicate StoryTeller standalone skills AND unrelated third-party skills across Claude, Codex, Grok, Cursor
  const roots = [
    path.join(base, '.claude'),
    path.join(base, '.codex'),
    path.join(base, '.grok'),
    path.join(base, '.cursor'),
  ];
  for (const r of roots) {
    fs.mkdirSync(path.join(r, 'skills', 'storyteller'), { recursive: true });
    fs.writeFileSync(path.join(r, 'skills', 'storyteller', 'SKILL.md'), '# stale dup\n', 'utf8');
    fs.mkdirSync(path.join(r, 'skills', 'storyteller-copy'), { recursive: true });
    fs.writeFileSync(path.join(r, 'skills', 'storyteller-copy', 'SKILL.md'), '# stale dup\n', 'utf8');
    fs.mkdirSync(path.join(r, 'skills', 'unrelated-vendor'), { recursive: true });
    fs.writeFileSync(path.join(r, 'skills', 'unrelated-vendor', 'SKILL.md'), '# keep me\n', 'utf8');
  }

  // 1. Default (mirrorSkills: false) prunes duplicate StoryTeller skills while preserving unrelated third-party skills
  const prunedReport = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    harnesses: ['claude', 'codex', 'grok', 'cursor'],
    bins: {},
    env,
  });
  assert.equal(prunedReport.mirrorSkills, false);
  for (const r of roots) {
    assert.equal(fs.existsSync(path.join(r, 'skills', 'storyteller')), false, `must prune duplicate in ${r}`);
    assert.equal(fs.existsSync(path.join(r, 'skills', 'storyteller-copy')), false, `must prune duplicate in ${r}`);
    assert.equal(
      fs.existsSync(path.join(r, 'skills', 'unrelated-vendor', 'SKILL.md')),
      true,
      `must preserve unrelated skill in ${r}`
    );
  }

  // 2. --mirror-skills (mirrorSkills: true) mirrors all owned StoryTeller skills into standalone skills dirs
  const mirroredReport = installer.syncAllHarnesses({
    dryRun: false,
    autoPull: false,
    mirrorSkills: true,
    harnesses: ['claude', 'codex', 'grok', 'cursor'],
    bins: {},
    env,
  });
  assert.equal(mirroredReport.mirrorSkills, true);
  for (const r of roots) {
    assert.equal(fs.existsSync(path.join(r, 'skills', 'storyteller', 'SKILL.md')), true, `must mirror skill in ${r}`);
    assert.equal(fs.existsSync(path.join(r, 'skills', 'storyteller-copy', 'SKILL.md')), true, `must mirror skill in ${r}`);
    assert.equal(fs.existsSync(path.join(r, 'skills', 'unrelated-vendor', 'SKILL.md')), true);
  }

  // 3. formatUsage documents --pull and --mirror-skills
  const usage = installer.formatUsage();
  assert.ok(usage.includes('--pull'));
  assert.ok(usage.includes('--mirror-skills'));
});

test('all versioned manifests, installer fallbacks, README badge, and SPEC.md stay in lockstep with package.json', () => {
  const pkgVersion = JSON.parse(readText('package.json')).version;
  assert.match(pkgVersion, /^\d+\.\d+\.\d+$/);

  const directVersionManifests = [
    'plugin.json',
    'crew-persona.json',
    'gemini-extension.json',
    '.claude-plugin/plugin.json',
    '.codex-plugin/plugin.json',
    '.cursor-plugin/plugin.json',
    '.github/plugin/plugin.json',
    'pi-extension/package.json',
  ];
  for (const rel of directVersionManifests) {
    const parsed = JSON.parse(readText(rel));
    assert.equal(parsed.version, pkgVersion, `${rel} version must match package.json (${pkgVersion})`);
  }

  const cursorMarketplace = JSON.parse(readText('.cursor-plugin/marketplace.json'));
  assert.equal(
    cursorMarketplace.metadata && cursorMarketplace.metadata.version,
    pkgVersion,
    `.cursor-plugin/marketplace.json metadata.version must match package.json (${pkgVersion})`
  );

  const installerSrc = readText('scripts/install-all.js');
  assert.ok(
    installerSrc.includes(`fallback = '${pkgVersion}'`),
    `scripts/install-all.js assertSafeVersion default fallback must match package.json (${pkgVersion})`
  );

  const readme = readText('README.md');
  assert.ok(
    readme.includes(`version-v${pkgVersion}`),
    `README.md version badge must reference v${pkgVersion}`
  );

  const spec = readText('SPEC.md');
  assert.ok(
    spec.includes(`\`v${pkgVersion}\``),
    `SPEC.md must reference v${pkgVersion}`
  );
});

test('Narrative Nate (nate) is the primary name, default persona, and default hero/logo while Narrative Nora (nora) stays switchable', () => {
  const readme = readText('README.md');
  assert.ok(readme.includes('<h1 align="center">StoryTeller — Narrative Nate</h1>'), 'README.md H1 must feature Narrative Nate as primary name');
  assert.ok(readme.includes('srcset="assets/nate-dark.png"'), 'README.md default dark hero must use assets/nate-dark.png');
  assert.ok(readme.includes('srcset="assets/nate.png"'), 'README.md default light hero must use assets/nate.png');
  assert.ok(readme.includes('src="assets/nate.png"'), 'README.md default hero fallback img must use assets/nate.png');
  assert.ok(readme.includes('Narrative Nora') && readme.includes('/nora'), 'README.md must preserve Narrative Nora switchable alter-ego docs');

  const agents = readText('AGENTS.md');
  assert.ok(agents.startsWith('# StoryTeller (`Narrative Nate`)'), 'AGENTS.md heading must lead with Narrative Nate');
  assert.ok(agents.includes('Narrative Nora') && agents.includes('/nora'), 'AGENTS.md must retain Narrative Nora as switchable alter-ego');

  const store = JSON.parse(readText('.storyteller.json'));
  assert.equal(store.persona, 'nate', '.storyteller.json default persona must be nate');

  const manifest = JSON.parse(readText('crew-persona.json'));
  assert.deepEqual(manifest.alterEgos[0], { id: 'nate', name: 'Narrative Nate' }, 'crew-persona.json primary alter-ego must be Narrative Nate');
  assert.deepEqual(manifest.alterEgos[1], { id: 'nora', name: 'Narrative Nora' }, 'crew-persona.json switchable alter-ego must preserve Narrative Nora');

  for (const rel of ['assets/nate.png', 'assets/nate-dark.png', 'assets/nora.png', 'assets/nora-dark.png']) {
    assert.ok(fs.existsSync(path.join(ROOT, rel)), `Expected portrait asset to exist: ${rel}`);
  }
});

test('all agents/*.md turn caps align with CrewFlashMob v0.8.8 floors (hardMax=500) and docs/skills contain zero soft tool-call caps', () => {
  const CREW_FLASHMOB_HARD_MAX = 500;
  const READ_ONLY_VERIFIER_FLOOR = 350;

  const agentsDir = path.join(ROOT, 'agents');
  const agentFiles = fs
    .readdirSync(agentsDir, { withFileTypes: true })
    .filter((ent) => ent.isFile() && ent.name.endsWith('.md'))
    .map((ent) => ent.name)
    .sort();

  assert.ok(agentFiles.length >= 2, `Expected at least 2 agent definitions in agents/, found ${agentFiles.length}`);

  const discoveredCaps = new Map();

  for (const fileName of agentFiles) {
    const rel = `agents/${fileName}`;
    const raw = readText(rel);
    const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    assert.ok(fmMatch, `${rel} must start with YAML frontmatter`);
    const fm = fmMatch[1];

    const capMatches = [...fm.matchAll(/^(?:maxTurns|max_turns)\s*:\s*(\d+)\s*$/gm)];
    assert.equal(
      capMatches.length,
      1,
      `${rel} must declare exactly one numeric maxTurns/max_turns frontmatter field (found ${capMatches.length})`
    );
    const cap = Number(capMatches[0][1]);
    assert.ok(Number.isInteger(cap), `${rel} turn cap must be an integer`);

    const isReadOnlyVerifier =
      /^permissionMode\s*:\s*plan\s*$/m.test(fm) && !/auditor/i.test(fileName);
    const requiredFloor = isReadOnlyVerifier ? READ_ONLY_VERIFIER_FLOOR : CREW_FLASHMOB_HARD_MAX;

    assert.ok(
      cap >= requiredFloor,
      `${rel} turn cap (${cap}) must be >= CrewFlashMob v0.8.8 floor (${requiredFloor})`
    );
    discoveredCaps.set(fileName, cap);
  }

  assert.ok(
    discoveredCaps.get('storyteller.md') >= CREW_FLASHMOB_HARD_MAX,
    'agents/storyteller.md must have maxTurns >= 500'
  );
  assert.ok(
    discoveredCaps.get('storyteller-auditor.md') >= CREW_FLASHMOB_HARD_MAX,
    'agents/storyteller-auditor.md must have maxTurns >= 500'
  );

  // README.md and SPEC.md must stay in lockstep with agent frontmatter and never cite stale low turn caps
  const docTurnCapRe = /\b(?:maxTurns|max_turns)\s*:\s*(\d+)\b/g;
  for (const docRel of ['README.md', 'SPEC.md']) {
    const docRaw = readText(docRel);
    const matches = [...docRaw.matchAll(docTurnCapRe)];
    assert.ok(matches.length >= 2, `${docRel} must document agent maxTurns values`);
    for (const m of matches) {
      const value = Number(m[1]);
      assert.ok(
        value >= READ_ONLY_VERIFIER_FLOOR,
        `${docRel} references stale low turn cap "${m[0]}" (must be >= ${READ_ONLY_VERIFIER_FLOOR})`
      );
    }
    assert.ok(
      docRaw.includes(`maxTurns: ${discoveredCaps.get('storyteller.md')}`),
      `${docRel} must reflect storyteller.md maxTurns (${discoveredCaps.get('storyteller.md')})`
    );
    assert.ok(
      docRaw.includes(`maxTurns: ${discoveredCaps.get('storyteller-auditor.md')}`),
      `${docRel} must reflect storyteller-auditor.md maxTurns (${discoveredCaps.get('storyteller-auditor.md')})`
    );
  }

  // Zero soft tool-call caps in agent briefs, skills, rules, or core instructions
  const softToolCapRe =
    /\b(?:at most|no more than|maximum(?: of)?|max(?:imum)?|<=|up to|limit(?:ed)? to)\s+\d+\s+(?:tool\s+calls?|turns?)\b/i;

  const skillDirs = fs
    .readdirSync(path.join(ROOT, 'skills'), { withFileTypes: true })
    .filter((ent) => ent.isDirectory())
    .map((ent) => `skills/${ent.name}/SKILL.md`)
    .sort();

  const briefFiles = [
    ...agentFiles.map((f) => `agents/${f}`),
    ...skillDirs,
    'AGENTS.md',
    'rules/storyteller.mdc',
    '.github/copilot-instructions.md',
  ];

  for (const rel of briefFiles) {
    const raw = readText(rel);
    const hit = raw.match(softToolCapRe);
    assert.equal(
      hit,
      null,
      `${rel} must not contain soft tool-call or turn caps (found "${hit && hit[0]}")`
    );
  }
});
