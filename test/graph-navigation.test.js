'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const installer = require('../scripts/install-all.js');
const tooling = require('../hooks/tooling.js');

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeTempDir(t, prefix) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeExecutableStub(binDir, name) {
  const isWin = process.platform === 'win32';
  const filePath = path.join(binDir, isWin ? `${name}.cmd` : name);
  const content = isWin ? '@echo off\r\nexit /b 0\r\n' : '#!/bin/sh\nexit 0\n';
  fs.writeFileSync(filePath, content, 'utf8');
  if (!isWin) {
    fs.chmodSync(filePath, 0o755);
  }
  return filePath;
}

function collectFiles(relDirs, relFiles = []) {
  const out = [];
  for (const rel of relFiles) {
    const abs = path.join(ROOT, rel);
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      out.push(rel);
    }
  }
  const walk = (relDir) => {
    const absDir = path.join(ROOT, relDir);
    if (!fs.existsSync(absDir) || !fs.statSync(absDir).isDirectory()) return;
    for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
      const nextRel = path.posix.join(relDir, ent.name);
      if (ent.isDirectory()) {
        walk(nextRel);
      } else if (ent.isFile()) {
        out.push(nextRel);
      }
    }
  };
  for (const dir of relDirs) {
    walk(dir);
  }
  return out.sort();
}

function extractGraphNavSection(md) {
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => /^##\s+Graph Navigation\b/i.test(l));
  assert.ok(start >= 0, 'Missing "## Graph Navigation" section');
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i += 1) {
    if (/^##\s+/.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).filter((l) => l.trim().length > 0);
}

test('standalone instructions enforce validate-environment-first lazy-load contract for both graph-navigation and sloptimize in <= 4 lines', () => {
  const agentsRaw = readText('AGENTS.md');
  const skillRaw = readText('skills/storyteller/SKILL.md');
  const copySkillRaw = readText('skills/storyteller-copy/SKILL.md');
  const auditorRaw = readText('agents/storyteller-auditor.md');

  // 1. AGENTS.md section compactness (<= 4 non-empty lines) and full contract
  const sectionLines = extractGraphNavSection(agentsRaw);
  assert.ok(
    sectionLines.length <= 4,
    `AGENTS.md Graph Navigation section must be <= 4 non-empty lines, got ${sectionLines.length}`
  );
  const sectionText = sectionLines.join('\n');

  for (const [label, surfaceText] of [
    ['AGENTS.md (Graph Navigation section)', sectionText],
    ['skills/storyteller/SKILL.md', skillRaw],
    ['skills/storyteller-copy/SKILL.md', copySkillRaw],
    ['agents/storyteller-auditor.md', auditorRaw],
  ]) {
    // Graph navigation lazy-load contract (Option A: standalone crew-graph + FlashMob deferral)
    assert.match(
      surfaceText,
      /skip\b.*non-code.*unconfigured/i,
      `${label} must explicitly skip on non-code tasks and unconfigured repos`
    );
    assert.ok(
      surfaceText.includes('command -v st crew-graph'),
      `${label} must validate binaries via "command -v st crew-graph"`
    );
    assert.ok(
      surfaceText.includes('test -f .crew/graph.json'),
      `${label} must validate local graph via "test -f .crew/graph.json"`
    );
    assert.ok(
      surfaceText.includes('crew-flashmob graph refresh'),
      `${label} must document CrewFlashMob ownership deferral via "crew-flashmob graph refresh"`
    );
    assert.ok(
      surfaceText.includes('st graph stats'),
      `${label} must allow verified server check via "st graph stats"`
    );
    assert.ok(
      surfaceText.includes('graph-navigation.md'),
      `${label} must reference on-demand graph-navigation.md`
    );
    assert.ok(
      surfaceText.includes('$CREW_GRAPH_NAVIGATION_PROMPT'),
      `${label} must support $CREW_GRAPH_NAVIGATION_PROMPT`
    );
    assert.ok(
      surfaceText.includes('executiveModel.graphNavigationPromptPath'),
      `${label} must support executiveModel.graphNavigationPromptPath`
    );
    assert.ok(
      surfaceText.includes('$CREW_CONFIG_DIR/registry.json'),
      `${label} must locate prompt paths in $CREW_CONFIG_DIR/registry.json`
    );
    assert.match(
      surfaceText,
      /skip cleanly/i,
      `${label} must instruct agents to skip cleanly when unconfigured or inactive`
    );
    assert.equal(
      /rustygraphify/i.test(surfaceText),
      false,
      `${label} must not reference private rustygraphify`
    );

    // SlopTimize (`st`) tri-state contract
    assert.ok(
      surfaceText.includes('auto|enabled|disabled'),
      `${label} must document tri-state SlopTimize mode (auto|enabled|disabled)`
    );
    assert.ok(
      surfaceText.includes('CREW_SLOPTIMIZE_MODE=disabled'),
      `${label} must honor CREW_SLOPTIMIZE_MODE=disabled`
    );
    assert.ok(
      surfaceText.includes('ST_DISABLED=1'),
      `${label} must honor ST_DISABLED=1 opt-out`
    );
    assert.ok(
      surfaceText.includes('command -v st'),
      `${label} must validate st binary via "command -v st"`
    );
    assert.ok(
      surfaceText.includes('sloptimize.md'),
      `${label} must reference on-demand sloptimize.md`
    );
    assert.ok(
      surfaceText.includes('$CREW_SLOPTIMIZE_PROMPT'),
      `${label} must support $CREW_SLOPTIMIZE_PROMPT`
    );
    assert.ok(
      surfaceText.includes('executiveModel.sloptimizePromptPath'),
      `${label} must support executiveModel.sloptimizePromptPath`
    );
    assert.match(
      surfaceText,
      /ordinary commands.*zero `st` prefixing/i,
      `${label} must instruct agents to run ordinary commands with zero st prefixing when disabled or absent`
    );
  }

  // Validate per-bullet ordering in AGENTS.md: env validation strictly precedes lazy-loading
  const graphLine = sectionLines.find((l) => l.includes('graph-navigation.md')) || '';
  const slopLine = sectionLines.find((l) => l.includes('sloptimize.md')) || '';
  assert.ok(
    graphLine.indexOf('command -v st crew-graph') >= 0 &&
      graphLine.indexOf('lazy-load') > graphLine.indexOf('command -v st crew-graph'),
    'AGENTS.md must require validating binaries BEFORE lazy-loading graph-navigation.md'
  );
  assert.ok(
    slopLine.indexOf('command -v st') >= 0 &&
      slopLine.indexOf('lazy-load') > slopLine.indexOf('command -v st'),
    'AGENTS.md must require validating command -v st BEFORE lazy-loading sloptimize.md'
  );
});

test('committed persona instructions and runtime files contain zero eager full-guide bloat and zero hardcoded local paths', () => {
  const instructionFiles = collectFiles(
    ['skills', 'agents', 'rules'],
    ['AGENTS.md', '.github/copilot-instructions.md']
  );

  // Full-guide runtime commands/headings that must stay in Crew's lazy-loaded prompts, never eagerly inlined
  const legacyTool = ['rusty', 'graphify'].join('');
  const forbiddenEagerGuideTokens = [
    '## 2. Tool Routing',
    '## 3. Scope, Verification & Refresh',
    '## 2. Everyday Usage',
    '## 3. Recovery & Inspection',
    'crew-graph query',
    'crew-graph explain',
    'crew-graph path',
    'crew-graph scan',
    `st ${legacyTool} query`,
    `st ${legacyTool} explain`,
    `st ${legacyTool} path`,
    `st ${legacyTool} stats`,
    `st ${legacyTool} scan`,
    'st search --no-graph',
    'st graph path',
    'st gain --graph-tools',
    'st gain --history',
    'st tee --key',
    'st proxy <cmd>',
    'ST_GRAPH_BENCHMARK_SAMPLE',
  ];

  for (const rel of instructionFiles) {
    const raw = readText(rel);
    for (const token of forbiddenEagerGuideTokens) {
      assert.equal(
        raw.includes(token),
        false,
        `Eager full-guide prompt bloat detected in ${rel}: "${token}"`
      );
    }
    assert.equal(
      /(?:\/Users\/|\/home\/|[A-Za-z]:\\)/.test(raw),
      false,
      `Hardcoded local filesystem path detected in instruction file ${rel}`
    );
  }

  // Zero concrete local machine paths (/Users/<user>/..., /home/<user>/..., C:\Users\...) across all committed runtime/config/doc files
  const committedFiles = collectFiles(
    [
      'skills',
      'agents',
      'rules',
      'hooks',
      'lib',
      'scripts',
      '.crew',
      '.claude-plugin',
      '.codex-plugin',
      '.cursor-plugin',
      '.github',
      '.grok-plugin',
      '.opencode',
      'pi-extension',
    ],
    [
      'AGENTS.md',
      'INSTALL.md',
      'README.md',
      'SPEC.md',
      'CREW_PROTOCOL.md',
      '.storyteller.json',
      'crew-persona.json',
      'package.json',
      'plugin.json',
      'gemini-extension.json',
    ]
  );

  // Matches concrete local paths (e.g. /Users/alice/..., /home/bob/..., C:\Users\...) while allowing abstract doc examples like /Users/...
  const concreteLocalPathRe =
    /(?:\/Users\/[A-Za-z0-9._-]+\/|\/home\/[A-Za-z0-9._-]+\/|[A-Za-z]:\\[A-Za-z0-9._-]+\\)/;
  const privateLegacyUrl = ['openasocket/', 'rusty', 'graphify'].join('');
  for (const rel of committedFiles) {
    const raw = readText(rel);
    assert.equal(
      concreteLocalPathRe.test(raw),
      false,
      `Committed file ${rel} must not contain hardcoded local paths`
    );
    assert.equal(
      raw.toLowerCase().includes(privateLegacyUrl),
      false,
      `Committed file ${rel} must not leak private legacy graph repo URL`
    );
  }

  // Verify AGENTS.md remains compact (zero prompt bloat; 4200 B base + 480 B Micro-Spark hook cap)
  const agentsBytes = Buffer.byteLength(readText('AGENTS.md'), 'utf8');
  assert.ok(
    agentsBytes <= 4680,
    `AGENTS.md grew unexpectedly large (${agentsBytes} bytes > 4680 byte bloat guard)`
  );
});

test('primary persona skill and AGENTS.md include a zero-bloat standalone Micro-Spark hook (<= 480 B) covering gate, when, and how', () => {
  const agentsRaw = readText('AGENTS.md');
  const skillRaw = readText('skills/storyteller/SKILL.md');
  const sectionLines = extractGraphNavSection(agentsRaw);

  assert.ok(
    sectionLines.length <= 4,
    `Graph Navigation section must remain <= 4 non-empty lines with Micro-Spark bullet (got ${sectionLines.length})`
  );

  const microSparkLine = sectionLines.find((line) => /^\-\s+\*\*Micro-Spark:\*\*/.test(line));
  assert.ok(microSparkLine, 'AGENTS.md must include a "- **Micro-Spark:**" bullet beside Graph Nav & SlopTimize');
  assert.ok(
    skillRaw.includes(microSparkLine),
    'skills/storyteller/SKILL.md must include the exact Micro-Spark bullet from AGENTS.md'
  );

  const bulletBytesWithNewline = Buffer.byteLength(`${microSparkLine}\n`, 'utf8');
  assert.ok(
    bulletBytesWithNewline <= 480,
    `Micro-Spark hook must stay <= 480 UTF-8 bytes including newline (got ${bulletBytesWithNewline} bytes)`
  );

  // 1. Gate & zero-bloat skip
  assert.ok(microSparkLine.includes('CREW_MICROSPARK'), 'Micro-Spark hook must reference CREW_MICROSPARK');
  assert.ok(
    microSparkLine.includes('CREW_MICROSPARK_STANDALONE'),
    'Micro-Spark hook must reference CREW_MICROSPARK_STANDALONE'
  );
  assert.ok(
    microSparkLine.includes('$CREW_CONFIG_DIR/microspark.json'),
    'Micro-Spark hook must reference $CREW_CONFIG_DIR/microspark.json'
  );
  assert.ok(
    microSparkLine.includes('personas.storyteller'),
    'Micro-Spark hook must reference personas.storyteller override'
  );
  assert.ok(
    microSparkLine.includes('crew-flashmob microspark persona-contract --persona storyteller --json'),
    'Micro-Spark hook must reference the standalone persona-contract CLI check'
  );
  assert.match(microSparkLine, /0-tok skip/i, 'Micro-Spark hook must declare 0-token skip');
  assert.match(microSparkLine, /trivial/i, 'Micro-Spark hook must skip on trivial edits');
  assert.ok(microSparkLine.includes('toggle'), 'Micro-Spark hook must expose toggle');

  // 2. When to use (StoryTeller standalone triggers & Wave 1/2)
  assert.match(microSparkLine, /W1\/W2/, 'Micro-Spark hook must note Wave 1 & Wave 2 eligibility');
  assert.match(microSparkLine, /positioning/i, 'Micro-Spark hook must cover product positioning');
  assert.ok(
    microSparkLine.includes('docs/API ergonomics'),
    'Micro-Spark hook must cover docs/API ergonomics'
  );
  assert.match(microSparkLine, /launch messaging/i, 'Micro-Spark hook must cover launch messaging');

  // 3. How to use (zero-tool first-principles lens & SPARK_HYPOTHESIS wire format)
  assert.match(microSparkLine, /zero-tool check/i, 'Micro-Spark hook must enforce one zero-tool check');
  assert.match(microSparkLine, /honest peer sentence/i, 'Micro-Spark hook must encode StoryTeller peer-explanation lens');
  assert.ok(
    microSparkLine.includes('SPARK_HYPOTHESIS | id=SPK-## | breaks=A#|none | target= | hypothesis= | check='),
    'Micro-Spark hook must specify the canonical SPARK_HYPOTHESIS wire format'
  );
});

test('.gitignore protects /.crew/graph.json, /.propellerhead-graph/, /rustygraphify-out/, and .sloptimize/', (t) => {
  const gitignoreRaw = readText('.gitignore');
  const entries = gitignoreRaw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));

  assert.ok(
    entries.includes('/.crew/graph.json'),
    '.gitignore must include exact entry "/.crew/graph.json"'
  );
  assert.ok(
    entries.includes('/.propellerhead-graph/'),
    '.gitignore must include exact entry "/.propellerhead-graph/"'
  );
  assert.ok(
    entries.includes('/rustygraphify-out/'),
    '.gitignore must keep legacy "/rustygraphify-out/" protected'
  );
  assert.ok(
    entries.includes('.sloptimize/'),
    '.gitignore must keep ".sloptimize/" protected'
  );

  // Verify via git check-ignore that .crew/graph.json is ignored while tracked .crew/universe-links.json is NOT
  const tmpRepo = makeTempDir(t, 'st-gitignore-');
  const initRes = spawnSync('git', ['init', '-q'], { cwd: tmpRepo, encoding: 'utf8' });
  if (initRes.status === 0) {
    fs.copyFileSync(path.join(ROOT, '.gitignore'), path.join(tmpRepo, '.gitignore'));
    assert.equal(
      spawnSync('git', ['check-ignore', '-q', '.crew/graph.json'], { cwd: tmpRepo }).status,
      0,
      '.crew/graph.json must be gitignored'
    );
    assert.equal(
      spawnSync('git', ['check-ignore', '-q', '.propellerhead-graph/graph.json'], { cwd: tmpRepo }).status,
      0,
      '.propellerhead-graph/graph.json must be gitignored'
    );
    assert.equal(
      spawnSync('git', ['check-ignore', '-q', '.crew/universe-links.json'], { cwd: tmpRepo }).status,
      1,
      '.crew/universe-links.json must remain tracked (not ignored)'
    );
  }
});

test('install-all.js parses --sloptimize and --graph-nav CLI flags and rejects invalid values fail-closed', (t) => {
  // 1. Default omitted flags -> undefined (so env/config/auto fallback applies); autoPull & mirrorSkills default off
  const defaults = installer.parseCliArgs([]);
  assert.equal(defaults.sloptimizeMode, undefined);
  assert.equal(defaults.graphNavigationMode, undefined);
  assert.equal(defaults.dryRun, false);
  assert.equal(defaults.autoPull, false);
  assert.equal(defaults.mirrorSkills, false);

  // 1b. Explicit --pull / --no-pull / --mirror-skills opt-in & compat flags
  assert.equal(installer.parseCliArgs(['--pull']).autoPull, true);
  assert.equal(installer.parseCliArgs(['--no-pull']).autoPull, false);
  assert.equal(installer.parseCliArgs(['--pull', '--no-pull']).autoPull, false);
  assert.equal(installer.parseCliArgs(['--no-pull', '--pull']).autoPull, true);
  assert.equal(installer.parseCliArgs(['--mirror-skills']).mirrorSkills, true);

  // 2. Bare flags -> enabled
  const bare = installer.parseCliArgs(['--sloptimize', '--graph-nav', '--dry-run', '--no-pull']);
  assert.equal(bare.sloptimizeMode, 'enabled');
  assert.equal(bare.graphNavigationMode, 'enabled');
  assert.equal(bare.dryRun, true);
  assert.equal(bare.autoPull, false);

  // 3. Negated flags -> disabled
  const negated = installer.parseCliArgs(['--no-sloptimize', '--no-graph-nav']);
  assert.equal(negated.sloptimizeMode, 'disabled');
  assert.equal(negated.graphNavigationMode, 'disabled');

  // 4. Key=value & space-separated tri-state modes
  for (const mode of ['auto', 'enabled', 'disabled']) {
    const kv = installer.parseCliArgs([`--sloptimize=${mode}`, `--graph-nav=${mode}`]);
    assert.equal(kv.sloptimizeMode, mode);
    assert.equal(kv.graphNavigationMode, mode);

    const spaced = installer.parseCliArgs(['--sloptimize', mode, '--graph-nav', mode]);
    assert.equal(spaced.sloptimizeMode, mode);
    assert.equal(spaced.graphNavigationMode, mode);
  }

  // 5. Forward-compatibility with extra Crew orchestrator flags
  const withExtra = installer.parseCliArgs(['--harness', 'claude', '--no-sloptimize', '--json']);
  assert.equal(withExtra.sloptimizeMode, 'disabled');
  assert.equal(withExtra.json, true);

  // 6. Invalid values rejected loudly in parser
  for (const badArgv of [
    ['--sloptimize=invalid'],
    ['--sloptimize='],
    ['--sloptimize', 'bogus'],
  ]) {
    assert.throws(
      () => installer.parseCliArgs(badArgv),
      /Invalid --sloptimize/,
      `Expected Invalid --sloptimize error for ${JSON.stringify(badArgv)}`
    );
  }
  for (const badArgv of [
    ['--graph-nav=bogus'],
    ['--graph-nav='],
    ['--graph-nav', 'nope'],
  ]) {
    assert.throws(
      () => installer.parseCliArgs(badArgv),
      /Invalid --graph-nav/,
      `Expected Invalid --graph-nav error for ${JSON.stringify(badArgv)}`
    );
  }

  // 7. Spawned CLI exits non-zero on invalid flag without touching filesystem
  const home = makeTempDir(t, 'st-cli-bad-');
  const env = {
    HOME: home,
    USERPROFILE: home,
    CREW_CONFIG_DIR: path.join(home, 'crew-config'),
    PATH: '',
  };
  const badSlop = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/install-all.js'), '--dry-run', '--sloptimize=bogus'],
    { cwd: ROOT, env, encoding: 'utf8' }
  );
  assert.equal(badSlop.status, 1);
  assert.match(badSlop.stderr, /Invalid --sloptimize/);
  assert.equal(fs.existsSync(env.CREW_CONFIG_DIR), false);

  const badGraph = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/install-all.js'), '--dry-run', '--graph-nav=bogus'],
    { cwd: ROOT, env, encoding: 'utf8' }
  );
  assert.equal(badGraph.status, 1);
  assert.match(badGraph.stderr, /Invalid --graph-nav/);
});

test('install-all.js inherits CREW_SLOPTIMIZE_MODE / CREW_GRAPH_NAVIGATION_MODE from Crew and persists standalone config cleanly', (t) => {
  const home = makeTempDir(t, 'st-inherit-home-');
  const crewDir = path.join(home, 'crew-config');
  const promptDir = makeTempDir(t, 'st-prompts-');
  const sloptimizePrompt = path.join(promptDir, 'sloptimize.md');
  const graphPrompt = path.join(promptDir, 'graph-navigation.md');
  fs.writeFileSync(sloptimizePrompt, '# SlopTimize stub\n', 'utf8');
  fs.writeFileSync(graphPrompt, '# Graph Nav stub\n', 'utf8');

  // 1. Dry-run inherits Crew env vars without writing to disk
  const dryEnv = {
    HOME: home,
    USERPROFILE: home,
    CREW_CONFIG_DIR: crewDir,
    PATH: '',
    CREW_SLOPTIMIZE_MODE: 'disabled',
    CREW_GRAPH_NAVIGATION_MODE: 'enabled',
    CREW_SLOPTIMIZE_PROMPT: sloptimizePrompt,
    CREW_GRAPH_NAVIGATION_PROMPT: graphPrompt,
    ST_DISABLED: '1',
  };
  const dryReport = installer.syncAllHarnesses({ dryRun: true, autoPull: false, env: dryEnv });
  assert.equal(dryReport.tooling.sloptimize, 'disabled');
  assert.equal(dryReport.tooling.graphNavigation, 'enabled');
  assert.equal(dryReport.tooling.sloptimizePromptPath, sloptimizePrompt);
  assert.equal(dryReport.tooling.graphNavigationPromptPath, graphPrompt);
  assert.equal(dryReport.tooling.persisted, false);
  assert.equal(fs.existsSync(crewDir), false, 'dry-run must write nothing under CREW_CONFIG_DIR');

  // 2. Pre-seed existing StoryTeller persona config to verify non-destructive merge
  const cfgPath = path.join(crewDir, 'personas', 'storyteller', 'config.json');
  fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify({ defaultLevel: 'paranoid', defaultPersona: 'nora' }, null, 2), 'utf8');

  // 3. Spawned CLI inherits Crew env vars cleanly (dry-run exercises full CLI->syncAllHarnesses pipeline hermetically)
  const liveEnv = {
    HOME: home,
    USERPROFILE: home,
    CREW_CONFIG_DIR: crewDir,
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'),
    CODEX_HOME: path.join(home, '.codex'),
    XDG_CONFIG_HOME: path.join(home, '.config'),
    PATH: '',
    CREW_SLOPTIMIZE_MODE: 'enabled',
    CREW_GRAPH_NAVIGATION_MODE: 'disabled',
    CREW_SLOPTIMIZE_PROMPT: sloptimizePrompt,
    CREW_GRAPH_NAVIGATION_PROMPT: graphPrompt,
  };
  const cliInheritRun = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/install-all.js'), '--dry-run', '--no-pull', '--json'],
    { cwd: ROOT, env: liveEnv, encoding: 'utf8' }
  );
  assert.equal(cliInheritRun.status, 0, `install-all.js failed: ${cliInheritRun.stderr}`);
  const parsedOut = JSON.parse(cliInheritRun.stdout);
  assert.equal(parsedOut.tooling.sloptimize, 'enabled');
  assert.equal(parsedOut.tooling.graphNavigation, 'disabled');
  assert.equal(parsedOut.tooling.sloptimizePromptPath, sloptimizePrompt);
  assert.equal(parsedOut.tooling.graphNavigationPromptPath, graphPrompt);

  // Live persistence atomically writes StoryTeller's own config.json and preserves existing keys
  const persistedRes = installer.persistToolingConfig({ env: liveEnv, dryRun: false });
  assert.equal(persistedRes.persisted, true);
  assert.equal(persistedRes.sloptimize, 'enabled');
  assert.equal(persistedRes.graphNavigation, 'disabled');

  const savedCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.equal(savedCfg.defaultLevel, 'paranoid', 'must preserve existing persona config keys');
  assert.equal(savedCfg.defaultPersona, 'nora', 'must preserve existing persona config keys');
  assert.equal(savedCfg.tooling.sloptimize, 'enabled');
  assert.equal(savedCfg.tooling.graphNavigation, 'disabled');
  assert.equal(savedCfg.tooling.sloptimizePromptPath, sloptimizePrompt);
  assert.equal(savedCfg.tooling.graphNavigationPromptPath, graphPrompt);
  assert.equal(
    fs.existsSync(path.join(crewDir, 'registry.json')),
    false,
    'StoryTeller installer must never create or mutate Crew registry.json'
  );

  // 4. Explicit CLI flags override inherited Crew env vars
  const overrideRun = spawnSync(
    process.execPath,
    [
      path.join(ROOT, 'scripts/install-all.js'),
      '--dry-run',
      '--no-pull',
      '--json',
      '--no-sloptimize',
      '--graph-nav=enabled',
    ],
    { cwd: ROOT, env: liveEnv, encoding: 'utf8' }
  );
  assert.equal(overrideRun.status, 0, `install-all.js override failed: ${overrideRun.stderr}`);
  const overrideOut = JSON.parse(overrideRun.stdout);
  assert.equal(overrideOut.tooling.sloptimize, 'disabled');
  assert.equal(overrideOut.tooling.graphNavigation, 'enabled');

  const overridePersisted = installer.persistToolingConfig({
    env: liveEnv,
    dryRun: false,
    sloptimizeMode: 'disabled',
    graphNavigationMode: 'enabled',
  });
  assert.equal(overridePersisted.persisted, true);
  const overriddenCfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  assert.equal(overriddenCfg.tooling.sloptimize, 'disabled');
  assert.equal(overriddenCfg.tooling.graphNavigation, 'enabled');

  // 5. Fallback inheritance from Crew $CREW_CONFIG_DIR/registry.json when env vars are omitted
  const regHome = makeTempDir(t, 'st-reg-inherit-');
  const regCrewDir = path.join(regHome, 'crew-config');
  fs.mkdirSync(regCrewDir, { recursive: true });
  fs.writeFileSync(
    path.join(regCrewDir, 'registry.json'),
    JSON.stringify({
      executiveModel: {
        sloptimizePromptPath: sloptimizePrompt,
        graphNavigationPromptPath: graphPrompt,
        toolingIntegration: { sloptimize: 'disabled', graphNavigation: 'enabled' },
      },
    }),
    'utf8'
  );
  const regResolved = installer.resolveToolingIntegrationOptions({
    env: { HOME: regHome, USERPROFILE: regHome, CREW_CONFIG_DIR: regCrewDir, PATH: '' },
  });
  assert.equal(regResolved.sloptimize, 'disabled');
  assert.equal(regResolved.graphNavigation, 'enabled');
  assert.equal(regResolved.sloptimizePromptPath, sloptimizePrompt);
  assert.equal(regResolved.graphNavigationPromptPath, graphPrompt);
});

test('standalone runtime enforces environment-validated lazy-load for sloptimize & graph-navigation and clean opt-out (disabled / ST_DISABLED=1 / st absent) with zero host-path leaks', (t) => {
  const home = makeTempDir(t, 'st-runtime-home-');
  const crewDir = path.join(home, 'crew-config');
  const repo = makeTempDir(t, 'st-runtime-repo-');
  const emptyBin = makeTempDir(t, 'st-empty-bin-');
  const fullBin = makeTempDir(t, 'st-full-bin-');
  const promptDir = makeTempDir(t, 'st-runtime-prompts-');

  writeExecutableStub(fullBin, 'st');
  writeExecutableStub(fullBin, 'crew-graph');
  const sloptimizePrompt = path.join(promptDir, 'sloptimize.md');
  const graphPrompt = path.join(promptDir, 'graph-navigation.md');
  fs.writeFileSync(sloptimizePrompt, '# SlopTimize guide\n', 'utf8');
  fs.writeFileSync(graphPrompt, '# Graph navigation guide\n', 'utf8');

  const baseEnv = {
    HOME: home,
    USERPROFILE: home,
    CREW_CONFIG_DIR: crewDir,
    STORYTELLER_STATE_DIR: path.join(home, 'state'),
    CREW_ACTIVE_PERSONA: 'storyteller',
    CREW_SLOPTIMIZE_PROMPT: sloptimizePrompt,
    CREW_GRAPH_NAVIGATION_PROMPT: graphPrompt,
  };

  // Case A: auto + st absent + no repo graph -> both inactive, zero st prefixing, no prompt paths exposed
  const absentState = tooling.resolveRuntimeToolingState(repo, { ...baseEnv, PATH: emptyBin });
  assert.equal(absentState.sloptimizeMode, 'auto');
  assert.equal(absentState.graphNavigationMode, 'auto');
  assert.equal(absentState.sloptimizeActive, false);
  assert.equal(absentState.graphNavigationActive, false);
  assert.equal(absentState.sloptimizePromptPath, null);
  assert.equal(absentState.graphNavigationPromptPath, null);
  const absentLine = tooling.formatStandaloneToolingContext(repo, { ...baseEnv, PATH: emptyBin });
  assert.match(absentLine, /st=off\(st absent; ordinary commands, zero st prefix\)/);
  assert.match(absentLine, /graph-nav=off\(unconfigured; ordinary reads\)/);

  // Case B: enabled + st absent -> still inactive (never prefixes missing st binary)
  const enabledAbsent = tooling.resolveRuntimeToolingState(repo, {
    ...baseEnv,
    PATH: emptyBin,
    CREW_SLOPTIMIZE_MODE: 'enabled',
    CREW_GRAPH_NAVIGATION_MODE: 'enabled',
  });
  assert.equal(enabledAbsent.sloptimizeActive, false);
  assert.equal(enabledAbsent.graphNavigationActive, false);

  // Case C: auto + st & crew-graph on PATH, plain repo without graph -> st active, graph-nav inactive
  const stOnlyState = tooling.resolveRuntimeToolingState(repo, { ...baseEnv, PATH: fullBin });
  assert.equal(stOnlyState.sloptimizeActive, true);
  assert.equal(stOnlyState.sloptimizePromptPath, sloptimizePrompt);
  assert.equal(stOnlyState.graphNavigationActive, false);
  assert.equal(stOnlyState.graphNavigationPromptPath, null);
  const stOnlyLine = tooling.formatStandaloneToolingContext(repo, { ...baseEnv, PATH: fullBin });
  assert.match(stOnlyLine, /st=active\(auto; use st, lazy-load \$CREW_SLOPTIMIZE_PROMPT on demand\)/);
  assert.match(stOnlyLine, /graph-nav=off\(unconfigured; ordinary reads\)/);

  // Case D: auto + st & crew-graph on PATH + .crew/graph.json -> BOTH active, ZERO raw host paths in rendered context
  fs.mkdirSync(path.join(repo, '.crew'), { recursive: true });
  fs.writeFileSync(
    path.join(repo, '.crew', 'graph.json'),
    JSON.stringify({ schema: 'crew.code-graph.v1', owner: 'storyteller', nodes: [], edges: [] }),
    'utf8'
  );
  const bothActive = tooling.resolveRuntimeToolingState(repo, { ...baseEnv, PATH: fullBin });
  assert.equal(bothActive.sloptimizeActive, true);
  assert.equal(bothActive.graphNavigationActive, true);
  assert.equal(bothActive.probe.hasCrewGraph, true);
  assert.equal(bothActive.probe.worktreeGraphPath, '.crew/graph.json');
  assert.equal(bothActive.probe.ownedByFlashmob, false);
  assert.equal(bothActive.sloptimizePromptPath, sloptimizePrompt);
  assert.equal(bothActive.graphNavigationPromptPath, graphPrompt);
  const bothLine = tooling.formatStandaloneToolingContext(repo, { ...baseEnv, PATH: fullBin });
  assert.match(bothLine, /st=active\(auto; use st, lazy-load \$CREW_SLOPTIMIZE_PROMPT on demand\)/);
  assert.match(bothLine, /graph-nav=active\(auto,st\+crew-graph; lazy-load \$CREW_GRAPH_NAVIGATION_PROMPT\)/);
  assert.equal(bothLine.includes(promptDir), false, 'rendered context must never leak raw host prompt path');
  assert.equal(/(?:\/Users\/|\/home\/|[A-Za-z]:\\)/.test(bothLine), false, 'rendered context must have zero local paths');

  // Case E: clean opt-out via persisted `--no-sloptimize` & `--no-graph-nav` (even when binaries + graph exist)
  installer.persistToolingConfig({
    env: { ...baseEnv, PATH: fullBin },
    dryRun: false,
    sloptimizeMode: 'disabled',
    graphNavigationMode: 'disabled',
  });
  const persistedDisabled = tooling.resolveRuntimeToolingState(repo, { ...baseEnv, PATH: fullBin });
  assert.equal(persistedDisabled.sloptimizeMode, 'disabled');
  assert.equal(persistedDisabled.graphNavigationMode, 'disabled');
  assert.equal(persistedDisabled.sloptimizeActive, false);
  assert.equal(persistedDisabled.graphNavigationActive, false);
  assert.equal(persistedDisabled.sloptimizePromptPath, null);
  assert.equal(persistedDisabled.graphNavigationPromptPath, null);

  // Verify live spawned SessionStart hook reflects persisted disabled policy
  const disabledSession = spawnSync(
    process.execPath,
    [path.join(ROOT, 'hooks/session-start.js')],
    {
      cwd: repo,
      env: { ...baseEnv, PATH: fullBin },
      input: JSON.stringify({ session_id: 'tooling-disabled-1', cwd: repo }),
      encoding: 'utf8',
    }
  );
  assert.equal(disabledSession.status, 0, `session-start.js failed: ${disabledSession.stderr}`);
  const disabledCtx = JSON.parse(disabledSession.stdout).hookSpecificOutput.additionalContext;
  assert.match(disabledCtx, /st=off\(disabled; ordinary commands, zero st prefix\)/);
  assert.match(disabledCtx, /graph-nav=off\(disabled; ordinary reads\)/);
  assert.equal(disabledCtx.includes(promptDir), false);

  // Case F: ST_DISABLED=1 hard opt-out overrides persisted AND CREW_SLOPTIMIZE_MODE=enabled in SessionStart & SubagentStart
  installer.persistToolingConfig({
    env: { ...baseEnv, PATH: fullBin },
    dryRun: false,
    sloptimizeMode: 'enabled',
    graphNavigationMode: 'auto',
  });
  const stDisabledEnv = {
    ...baseEnv,
    PATH: fullBin,
    CREW_SLOPTIMIZE_MODE: 'enabled',
    ST_DISABLED: '1',
  };
  const hardOffState = tooling.resolveRuntimeToolingState(repo, stDisabledEnv);
  assert.equal(hardOffState.stDisabledEnv, true);
  assert.equal(hardOffState.sloptimizeMode, 'disabled');
  assert.equal(hardOffState.sloptimizeActive, false);
  assert.equal(hardOffState.sloptimizePromptPath, null);
  assert.equal(hardOffState.graphNavigationActive, true);

  for (const hookScript of ['hooks/session-start.js', 'hooks/subagent-start.js']) {
    const res = spawnSync(process.execPath, [path.join(ROOT, hookScript)], {
      cwd: repo,
      env: stDisabledEnv,
      input: JSON.stringify({ session_id: `st-disabled-${hookScript}`, cwd: repo }),
      encoding: 'utf8',
    });
    assert.equal(res.status, 0, `${hookScript} failed: ${res.stderr}`);
    const ctx = JSON.parse(res.stdout).hookSpecificOutput.additionalContext;
    assert.match(ctx, /st=off\(ST_DISABLED=1; ordinary commands, zero st prefix\)/);
    assert.match(ctx, /graph-nav=active\(auto,st\+crew-graph; lazy-load \$CREW_GRAPH_NAVIGATION_PROMPT\)/);
    assert.equal(/(?:\/Users\/|\/home\/|[A-Za-z]:\\)/.test(ctx), false, `${hookScript} must never emit local paths`);
  }
});

test('Option A graph discovery precedence, solo crew-graph args, FlashMob ownership handoff, and symlink rejection', (t) => {
  const home = makeTempDir(t, 'st-optA-home-');
  const crewDir = path.join(home, 'crew-config');
  const repo = makeTempDir(t, 'st-optA-repo-');
  const binDir = makeTempDir(t, 'st-optA-bin-');

  // 1. Solo crew-graph build argv always enforces --owner storyteller --respect-owner
  assert.deepEqual(tooling.buildCrewGraphArgs('build'), [
    'build',
    '--json',
    '--owner',
    'storyteller',
    '--respect-owner',
  ]);
  assert.deepEqual(tooling.buildCrewGraphArgs('stats', ['--json']), ['stats', '--json']);

  // 2. Fallback user-space detection in ~/.local/bin/crew-graph and $CREW_CONFIG_DIR/bin/crew-graph
  const localBinDir = path.join(home, '.local', 'bin');
  fs.mkdirSync(localBinDir, { recursive: true });
  const localCrewGraph = path.join(
    localBinDir,
    process.platform === 'win32' ? 'crew-graph.exe' : 'crew-graph'
  );
  fs.writeFileSync(localCrewGraph, process.platform === 'win32' ? 'MZ' : '#!/bin/sh\nexit 0\n', {
    mode: 0o755,
  });
  if (process.platform !== 'win32') fs.chmodSync(localCrewGraph, 0o755);

  const isolatedEnv = { HOME: home, USERPROFILE: home, CREW_CONFIG_DIR: crewDir, PATH: '' };
  assert.equal(tooling.findCrewGraphExecutable(isolatedEnv), path.resolve(localCrewGraph));

  // 3. Symlinked fallback binary is rejected fail-closed
  const symHome = makeTempDir(t, 'st-optA-symhome-');
  const symLocalBin = path.join(symHome, '.local', 'bin');
  fs.mkdirSync(symLocalBin, { recursive: true });
  fs.symlinkSync(
    localCrewGraph,
    path.join(symLocalBin, process.platform === 'win32' ? 'crew-graph.exe' : 'crew-graph')
  );
  assert.equal(
    tooling.findCrewGraphExecutable({
      HOME: symHome,
      USERPROFILE: symHome,
      CREW_CONFIG_DIR: path.join(symHome, 'crew'),
      PATH: '',
    }),
    null
  );

  // 4. Read-only legacy fallback order: rustygraphify-out -> .propellerhead-graph -> .crew/graph.json
  const legacyDir = path.join(repo, 'rustygraphify-out');
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, 'graph.json'), '{"nodes":[],"links":[]}', 'utf8');
  assert.equal(tooling.detectWorktreeGraph(repo).path, 'rustygraphify-out/graph.json');
  assert.equal(tooling.detectWorktreeGraph(repo).legacy, true);

  const propDir = path.join(repo, '.propellerhead-graph');
  fs.mkdirSync(propDir, { recursive: true });
  fs.writeFileSync(
    path.join(propDir, 'graph.json'),
    '{"schema":"propellerhead.code-graph.v1","nodes":[],"edges":[]}',
    'utf8'
  );
  assert.equal(tooling.detectWorktreeGraph(repo).path, '.propellerhead-graph/graph.json');

  const crewGraphDir = path.join(repo, '.crew');
  fs.mkdirSync(crewGraphDir, { recursive: true });
  fs.writeFileSync(
    path.join(crewGraphDir, 'graph.json'),
    '{"schema":"crew.code-graph.v1","owner":"storyteller","nodes":[],"edges":[]}',
    'utf8'
  );
  assert.equal(tooling.detectWorktreeGraph(repo).path, '.crew/graph.json');
  assert.equal(tooling.detectWorktreeGraph(repo).legacy, false);

  // 5. Symlinked .crew/graph.json is rejected fail-closed (never trusted)
  const symRepo = makeTempDir(t, 'st-optA-symrepo-');
  fs.mkdirSync(path.join(symRepo, '.crew'), { recursive: true });
  fs.symlinkSync(path.join(crewGraphDir, 'graph.json'), path.join(symRepo, '.crew', 'graph.json'));
  assert.equal(tooling.detectWorktreeGraph(symRepo), null);

  // 6. CrewFlashMob ownership handoff via $CREW_CONFIG_DIR/graph-owner.json
  fs.mkdirSync(crewDir, { recursive: true });
  fs.writeFileSync(
    path.join(crewDir, 'graph-owner.json'),
    JSON.stringify({ schemaVersion: 1, owner: 'crew-flashmob', version: '0.5.0' }),
    'utf8'
  );
  const ownership = tooling.resolveGraphOwnership(repo, isolatedEnv);
  assert.equal(ownership.ownedByFlashmob, true);
  assert.equal(ownership.effectiveOwner, 'crew-flashmob');
  assert.equal(ownership.readOnlyForStoryteller, true);
  assert.equal(ownership.recommendedBuildCommand, 'crew-flashmob graph refresh');

  const flashmobLine = tooling.formatStandaloneToolingContext(repo, isolatedEnv);
  assert.match(flashmobLine, /graph-nav=active\(auto,crew-graph,owner=crew-flashmob read-only; lazy-load/);
  assert.equal(/(?:\/Users\/|\/home\/|[A-Za-z]:\\)/.test(flashmobLine), false);

  // 7. Symlinked $CREW_CONFIG_DIR/graph-owner.json fails closed
  const symCrewDir = makeTempDir(t, 'st-optA-symcrew-');
  fs.symlinkSync(path.join(crewDir, 'graph-owner.json'), path.join(symCrewDir, 'graph-owner.json'));
  const symOwner = tooling.readGraphOwner(
    { HOME: home, USERPROFILE: home, CREW_CONFIG_DIR: symCrewDir },
    { strict: false }
  );
  assert.equal(symOwner.symlinkRejected, true);
  assert.equal(symOwner.ownedByFlashmob, false);
  assert.throws(
    () =>
      tooling.readGraphOwner(
        { HOME: home, USERPROFILE: home, CREW_CONFIG_DIR: symCrewDir },
        { strict: true }
      ),
    /symlink/i
  );

  // 8. Worktree .crew/graph.json with owner: "crew-flashmob" also enforces read-only deferral
  const repoOnlyOwner = makeTempDir(t, 'st-optA-repoowner-');
  fs.mkdirSync(path.join(repoOnlyOwner, '.crew'), { recursive: true });
  fs.writeFileSync(
    path.join(repoOnlyOwner, '.crew', 'graph.json'),
    JSON.stringify({ schema: 'crew.code-graph.v1', owner: 'crew-flashmob', nodes: [], edges: [] }),
    'utf8'
  );
  const repoOwnership = tooling.resolveGraphOwnership(repoOnlyOwner, {
    HOME: home,
    USERPROFILE: home,
    CREW_CONFIG_DIR: path.join(home, 'empty-crew-cfg'),
  });
  assert.equal(repoOwnership.ownedByFlashmob, true);
  assert.equal(repoOwnership.recommendedBuildCommand, 'crew-flashmob graph refresh');

  // 9. Read-only legacy fallback activates when ONLY legacy rustygraphify + rustygraphify-out/graph.json exist
  writeExecutableStub(binDir, 'rustygraphify');
  const legacyOnlyRepo = makeTempDir(t, 'st-optA-legacyrepo-');
  fs.mkdirSync(path.join(legacyOnlyRepo, 'rustygraphify-out'), { recursive: true });
  fs.writeFileSync(path.join(legacyOnlyRepo, 'rustygraphify-out', 'graph.json'), '{}', 'utf8');
  const legacyEnv = {
    HOME: makeTempDir(t, 'st-optA-nohome-'),
    CREW_CONFIG_DIR: path.join(home, 'empty-crew-cfg'),
    PATH: binDir,
  };
  const legacyProbe = tooling.probeToolingEnvironment(legacyOnlyRepo, legacyEnv);
  assert.equal(legacyProbe.hasCrewGraph, false);
  assert.equal(legacyProbe.hasLegacyRustyGraphify, true);
  assert.equal(legacyProbe.worktreeGraphPath, 'rustygraphify-out/graph.json');
  assert.equal(legacyProbe.isGraphReady, true);
});
