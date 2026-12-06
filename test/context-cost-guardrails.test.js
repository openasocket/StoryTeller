'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const cliRunner = require('../engine/cli-runner');

const MAX_SKILL_DESCRIPTION_BYTES = 140;
const MAX_CONTEXT_SURFACE_BYTES = 24 * 1024; // 24576 bytes (24 KiB)
const MAX_AGENTS_MD_LINES = 110;

const DATASET_EXTENSIONS = new Set(['.json', '.jsonl', '.ndjson', '.csv', '.tsv']);
const DATASET_FENCE_RE = /```(?:json|jsonl|ndjson|csv|tsv)\b[\s\S]*?```/i;
const BASE64_BLOB_RE = /data:[a-z0-9.+-]+\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]{128,}/i;
const INLINE_RAW_JSON_BLOB_RE =
  /(?:^|\n)\s*[\[{](?:\s*"[^"\n]{1,64}"\s*:\s*(?:"[^"\n]*"|\d+|true|false|null|\[|\{)[\s\S]{200,}?)[\]}]\s*(?:\n|$)/;

function walkRegularFiles(dirAbs) {
  const out = [];
  for (const ent of fs.readdirSync(dirAbs, { withFileTypes: true })) {
    const abs = path.join(dirAbs, ent.name);
    if (ent.isDirectory()) {
      out.push(...walkRegularFiles(abs));
    } else {
      out.push(abs);
    }
  }
  out.sort();
  return out;
}

function parseSingleLineFrontmatterDescription(raw, relPath) {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  assert.ok(fmMatch, `${relPath} must start with YAML frontmatter`);
  const fmBody = fmMatch[1];
  const lines = fmBody.split(/\r?\n/);

  let descIndex = -1;
  let descLine = null;
  for (let i = 0; i < lines.length; i += 1) {
    if (/^description\s*:/.test(lines[i])) {
      assert.equal(descIndex, -1, `${relPath} must declare only one description field`);
      descIndex = i;
      descLine = lines[i];
    }
  }
  assert.notEqual(descIndex, -1, `${relPath} frontmatter missing description field`);

  // Reject multi-line YAML continuation lines after description
  if (descIndex + 1 < lines.length) {
    assert.equal(
      /^[ \t]+\S/.test(lines[descIndex + 1]),
      false,
      `${relPath} description must be strictly single-line (found indented continuation line)`
    );
  }

  let value = descLine.replace(/^description\s*:\s*/, '').trim();
  assert.ok(value.length > 0, `${relPath} description must be non-empty`);
  assert.equal(
    /^[|>][-+]?$/.test(value),
    false,
    `${relPath} description must be single-line (YAML block scalar "${value}" forbidden)`
  );

  // Unquote single-line double-quoted or single-quoted YAML scalar
  if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) {
    value = JSON.parse(value);
  } else if (value.startsWith("'") && value.endsWith("'") && value.length >= 2) {
    value = value.slice(1, -1).replace(/''/g, "'");
  }

  assert.equal(
    /[\r\n]/.test(value),
    false,
    `${relPath} description value must not contain embedded newlines`
  );
  return { frontmatter: fmBody, description: value };
}

function hasEmbeddedCsvBlob(text) {
  const lines = text.split(/\r?\n/);
  let consecutiveCsvRows = 0;
  let expectedCommas = 0;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    // Skip markdown tables, headings, list items, and empty lines
    if (!line || line.startsWith('|') || line.startsWith('#') || /^[-*+]\s/.test(line)) {
      consecutiveCsvRows = 0;
      expectedCommas = 0;
      continue;
    }
    const commaCount = (line.match(/,/g) || []).length;
    const looksLikeCsvRow =
      commaCount >= 3 &&
      !/[.!?]\s+[A-Z]/.test(line) &&
      line.split(',').every((cell) => cell.trim().length > 0 && cell.trim().length <= 64);

    if (looksLikeCsvRow && (expectedCommas === 0 || commaCount === expectedCommas)) {
      consecutiveCsvRows += 1;
      expectedCommas = commaCount;
      if (consecutiveCsvRows >= 5) return true;
    } else {
      consecutiveCsvRows = 0;
      expectedCommas = 0;
    }
  }
  return false;
}

function makeIsolatedStandbyEnv(baseDir) {
  return {
    PATH: process.env.PATH || '',
    HOME: baseDir,
    USERPROFILE: baseDir,
    CREW_CONFIG_DIR: path.join(baseDir, '.config', 'crew'),
    CLAUDE_CONFIG_DIR: path.join(baseDir, '.claude'),
    CODEX_HOME: path.join(baseDir, '.codex'),
    XDG_CONFIG_HOME: path.join(baseDir, '.config'),
    STORYTELLER_STATE_DIR: path.join(baseDir, 'state'),
    CREW_SESSION_STATE_DIR: path.join(baseDir, 'crew-sessions'),
  };
}

function runHookRaw(scriptRelPath, payload, env, cwd) {
  return spawnSync(process.execPath, [path.join(ROOT, scriptRelPath)], {
    cwd,
    env,
    input: JSON.stringify(payload),
    encoding: 'utf8',
    timeout: 10000,
    shell: false,
  });
}

// ---------------------------------------------------------------------------
// 1. Skill frontmatter & explicit-invocation guardrails
// ---------------------------------------------------------------------------

test('every skills/*/SKILL.md enforces single-line description <= 140 UTF-8 bytes, disable-model-invocation: true, and openai.yaml allow_implicit_invocation: false', () => {
  const skillsDir = path.join(ROOT, 'skills');
  const skillDirs = fs
    .readdirSync(skillsDir, { withFileTypes: true })
    .filter((ent) => ent.isDirectory())
    .map((ent) => ent.name)
    .sort();

  assert.ok(skillDirs.length >= 6, `Expected at least 6 skills under skills/, found ${skillDirs.length}`);

  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'crew-persona.json'), 'utf8'));
  for (const declaredSkill of manifest.skills) {
    assert.ok(
      skillDirs.includes(declaredSkill),
      `Skill declared in crew-persona.json missing from skills/: ${declaredSkill}`
    );
  }

  for (const dirName of skillDirs) {
    const skillRel = path.posix.join('skills', dirName, 'SKILL.md');
    const skillAbs = path.join(ROOT, skillRel);
    assert.ok(fs.existsSync(skillAbs), `Missing skill entrypoint: ${skillRel}`);
    assert.equal(fs.lstatSync(skillAbs).isFile(), true, `${skillRel} must be a regular file`);

    const raw = fs.readFileSync(skillAbs, 'utf8');
    const { frontmatter, description } = parseSingleLineFrontmatterDescription(raw, skillRel);
    const descBytes = Buffer.byteLength(description, 'utf8');

    assert.ok(
      descBytes > 0 && descBytes <= MAX_SKILL_DESCRIPTION_BYTES,
      `${skillRel} description must be <= ${MAX_SKILL_DESCRIPTION_BYTES} UTF-8 bytes (got ${descBytes} bytes)`
    );
    assert.match(
      frontmatter,
      /^disable-model-invocation:\s*true\s*$/m,
      `${skillRel} must declare disable-model-invocation: true`
    );

    const openaiYamlRel = path.posix.join('skills', dirName, 'agents', 'openai.yaml');
    const openaiYamlAbs = path.join(ROOT, openaiYamlRel);
    assert.ok(fs.existsSync(openaiYamlAbs), `Missing sibling policy file: ${openaiYamlRel}`);
    assert.equal(fs.lstatSync(openaiYamlAbs).isFile(), true, `${openaiYamlRel} must be a regular file`);

    const yamlRaw = fs.readFileSync(openaiYamlAbs, 'utf8');
    assert.match(yamlRaw, /^policy:\s*$/m, `${openaiYamlRel} must declare a policy: block`);
    assert.match(
      yamlRaw,
      /^[ \t]+allow_implicit_invocation:\s*false\s*$/m,
      `${openaiYamlRel} must set policy.allow_implicit_invocation: false`
    );
  }
});

// ---------------------------------------------------------------------------
// 2. Context-surface file size cap (<= 24 KiB) & zero embedded dataset blobs
// ---------------------------------------------------------------------------

test('every file under skills/, agents/, rules/, and AGENTS.md is <= 24576 bytes with zero embedded raw JSON/CSV dataset blobs', () => {
  const surfaceFiles = [
    ...walkRegularFiles(path.join(ROOT, 'skills')),
    ...walkRegularFiles(path.join(ROOT, 'agents')),
    ...walkRegularFiles(path.join(ROOT, 'rules')),
    path.join(ROOT, 'AGENTS.md'),
  ];

  assert.ok(surfaceFiles.length >= 10, `Expected >= 10 context-surface files, found ${surfaceFiles.length}`);

  for (const abs of surfaceFiles) {
    const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
    const st = fs.lstatSync(abs);
    assert.equal(st.isFile(), true, `Context-surface entry must be a regular file (no symlinks): ${rel}`);

    const ext = path.extname(rel).toLowerCase();
    assert.equal(
      DATASET_EXTENSIONS.has(ext),
      false,
      `Raw dataset file (${ext}) must not live in always-indexed context surface: ${rel}`
    );

    const buf = fs.readFileSync(abs);
    assert.ok(
      st.size <= MAX_CONTEXT_SURFACE_BYTES && buf.length <= MAX_CONTEXT_SURFACE_BYTES,
      `${rel} exceeds ${MAX_CONTEXT_SURFACE_BYTES} bytes (24 KiB): got ${buf.length} bytes`
    );

    const text = buf.toString('utf8');
    assert.equal(
      DATASET_FENCE_RE.test(text),
      false,
      `${rel} must not embed raw JSON/JSONL/CSV/TSV fenced dataset blobs`
    );
    assert.equal(
      INLINE_RAW_JSON_BLOB_RE.test(text),
      false,
      `${rel} must not embed raw inline JSON dataset blobs`
    );
    assert.equal(
      hasEmbeddedCsvBlob(text),
      false,
      `${rel} must not embed raw multi-row CSV dataset blobs`
    );
    assert.equal(
      BASE64_BLOB_RE.test(text),
      false,
      `${rel} must not embed base64 data-URI blobs`
    );
  }

  // Also reinforce AGENTS.md line cap & byte-identity with skills/storyteller/SKILL.md body
  const agentsRaw = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
  const agentsLineCount = agentsRaw.replace(/\r\n/g, '\n').split('\n').length;
  assert.ok(
    agentsLineCount <= MAX_AGENTS_MD_LINES,
    `AGENTS.md must stay <= ${MAX_AGENTS_MD_LINES} lines (got ${agentsLineCount})`
  );
  const rootSkillRaw = fs.readFileSync(path.join(ROOT, 'skills/storyteller/SKILL.md'), 'utf8');
  const fmMatch = rootSkillRaw.match(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n)+/);
  assert.ok(fmMatch, 'skills/storyteller/SKILL.md must have YAML frontmatter');
  assert.equal(
    agentsRaw,
    rootSkillRaw.slice(fmMatch[0].length),
    'AGENTS.md must remain byte-identical to skills/storyteller/SKILL.md body'
  );
});

// ---------------------------------------------------------------------------
// 3. Standby hooks emit strictly 0 bytes on stdout
// ---------------------------------------------------------------------------

test('ordinary standby prompts piped to hooks/prompt.js, hooks/session-start.js, and hooks/subagent-start.js emit strictly 0 bytes on stdout', (t) => {
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'storyteller-zero-byte-'));
  const tmpWork = path.join(tmpBase, 'workspace');
  fs.mkdirSync(tmpWork, { recursive: true });
  t.after(() => fs.rmSync(tmpBase, { recursive: true, force: true }));

  const env = makeIsolatedStandbyEnv(tmpBase);
  const sid = 'guardrail-standby-session';

  const standbyCases = [
    // Isolated empty workspace
    {
      label: 'session-start (empty workspace)',
      script: 'hooks/session-start.js',
      cwd: tmpWork,
      payload: { session_id: sid, cwd: tmpWork, source: 'startup' },
    },
    {
      label: 'prompt neutral coding request (empty workspace)',
      script: 'hooks/prompt.js',
      cwd: tmpWork,
      payload: { session_id: sid, cwd: tmpWork, prompt: 'refactor the pagination helper in src/list.ts' },
    },
    {
      label: 'prompt generic question (empty workspace)',
      script: 'hooks/prompt.js',
      cwd: tmpWork,
      payload: { session_id: sid, cwd: tmpWork, prompt: 'summarize the directory layout of this project' },
    },
    {
      label: 'prompt marketing topic without activation (empty workspace)',
      script: 'hooks/prompt.js',
      cwd: tmpWork,
      payload: { session_id: sid, cwd: tmpWork, prompt: 'draft landing page hero copy and SEO metadata for v2' },
    },
    {
      label: 'subagent-start Explore (empty workspace)',
      script: 'hooks/subagent-start.js',
      cwd: tmpWork,
      payload: { session_id: sid, cwd: tmpWork, agent_type: 'Explore' },
    },
    {
      label: 'subagent-start unnamed (empty workspace)',
      script: 'hooks/subagent-start.js',
      cwd: tmpWork,
      payload: { session_id: sid, cwd: tmpWork },
    },
    // Repo root (contains .storyteller.json) must STILL remain 0-byte standby when session is inactive
    {
      label: 'session-start (repo root with .storyteller.json)',
      script: 'hooks/session-start.js',
      cwd: ROOT,
      payload: { session_id: `${sid}-root`, cwd: ROOT, source: 'startup' },
    },
    {
      label: 'prompt neutral request (repo root with .storyteller.json)',
      script: 'hooks/prompt.js',
      cwd: ROOT,
      payload: { session_id: `${sid}-root`, cwd: ROOT, prompt: 'run unit tests and check lint output' },
    },
    {
      label: 'subagent-start research (repo root with .storyteller.json)',
      script: 'hooks/subagent-start.js',
      cwd: ROOT,
      payload: { session_id: `${sid}-root`, cwd: ROOT, agent_type: 'research' },
    },
  ];

  for (const tc of standbyCases) {
    const res = runHookRaw(tc.script, tc.payload, env, tc.cwd);
    assert.equal(res.status, 0, `${tc.label}: expected exit 0, got ${res.status} (stderr: ${res.stderr})`);
    assert.equal(
      Buffer.byteLength(res.stdout || '', 'utf8'),
      0,
      `${tc.label}: expected strictly 0 bytes on stdout, got ${Buffer.byteLength(res.stdout || '', 'utf8')} bytes (${JSON.stringify(res.stdout)})`
    );
  }
});

// ---------------------------------------------------------------------------
// 4. Static security scan over engine/, connectors/, and scripts/install-tools.js
// ---------------------------------------------------------------------------

test('all new code under engine/, connectors/, and scripts/install-tools.js has zero shell: true, zero curl|sh / wget|sh, zero home-dir paths, and zero secret literals', () => {
  const scannedFiles = [
    ...walkRegularFiles(path.join(ROOT, 'engine')),
    ...walkRegularFiles(path.join(ROOT, 'connectors')),
    path.join(ROOT, 'scripts', 'install-tools.js'),
  ];

  const scannedRelSet = new Set(scannedFiles.map((abs) => path.relative(ROOT, abs).replace(/\\/g, '/')));
  const expectedFiles = [
    'engine/copy-seo-lint.js',
    'engine/claim-parity.js',
    'engine/attribution-lint.js',
    'engine/datasets.js',
    'engine/cli-runner.js',
    'connectors/index.js',
    'connectors/cli.js',
    'connectors/templates.json',
    'scripts/install-tools.js',
  ];
  for (const rel of expectedFiles) {
    assert.ok(scannedRelSet.has(rel), `Expected tooling file missing from security scan: ${rel}`);
  }

  const forbiddenPatterns = [
    { label: 'shell: true option', re: /\bshell\s*:\s*true\b/ },
    { label: 'child_process execSync', re: /\bexecSync\s*\(/ },
    {
      label: 'curl piped to shell',
      re: /\bcurl\b[^\n]*\|\s*(?:sudo\s+|env\s+)?(?:\/(?:usr\/)?bin\/)?(?:ba|z|da|a|k)?sh\b/i,
    },
    {
      label: 'wget piped to shell',
      re: /\bwget\b[^\n]*\|\s*(?:sudo\s+|env\s+)?(?:\/(?:usr\/)?bin\/)?(?:ba|z|da|a|k)?sh\b/i,
    },
    { label: 'hardcoded macOS home path', re: /\/Users\/[A-Za-z0-9._-]/ },
    { label: 'hardcoded Linux home path', re: /\/home\/[A-Za-z0-9._-]/ },
    { label: 'hardcoded Windows home path', re: /[A-Za-z]:\\Users\\[A-Za-z0-9._-]/i },
    { label: 'AWS access key literal', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
    { label: 'GitHub token literal', re: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/ },
    { label: 'GitHub fine-grained PAT literal', re: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/ },
    { label: 'Anthropic API key literal', re: /\bsk-ant-[A-Za-z0-9_-]{16,}\b/ },
    { label: 'OpenAI project API key literal', re: /\bsk-proj-[A-Za-z0-9_-]{16,}\b/ },
    { label: 'PostHog personal API key literal', re: /\bphx_[A-Za-z0-9]{20,}\b/ },
    { label: 'Google API key literal', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
    { label: 'Slack token literal', re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
    {
      label: 'PEM private key header',
      re: new RegExp('-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----'),
    },
  ];

  for (const abs of scannedFiles) {
    const rel = path.relative(ROOT, abs).replace(/\\/g, '/');
    assert.equal(fs.lstatSync(abs).isFile(), true, `Tooling file must be a regular file: ${rel}`);
    const content = fs.readFileSync(abs, 'utf8');

    for (const rule of forbiddenPatterns) {
      const match = content.match(rule.re);
      assert.equal(
        match,
        null,
        `Security regression in ${rel}: matched forbidden pattern "${rule.label}"`
      );
    }
  }
});

// ---------------------------------------------------------------------------
// 5. engine/cli-runner.js enforces Chrome keychain & password-store safety flags
// ---------------------------------------------------------------------------

test('engine/cli-runner.js enforces --use-mock-keychain and --password-store=basic on every Chrome/Lighthouse invocation', (t) => {
  // 5a. Immutable default CHROME_SAFE_FLAGS constant
  assert.equal(Object.isFrozen(cliRunner.CHROME_SAFE_FLAGS), true, 'CHROME_SAFE_FLAGS must be frozen');
  assert.ok(
    cliRunner.CHROME_SAFE_FLAGS.includes('--use-mock-keychain'),
    'CHROME_SAFE_FLAGS must include --use-mock-keychain'
  );
  assert.ok(
    cliRunner.CHROME_SAFE_FLAGS.includes('--password-store=basic'),
    'CHROME_SAFE_FLAGS must include --password-store=basic'
  );
  assert.ok(
    cliRunner.CHROME_SAFE_FLAGS.includes('--headless=new'),
    'CHROME_SAFE_FLAGS must include --headless=new'
  );

  // 5b. buildLighthouseArgs default and with extra flags keeps mandatory flags LAST
  const defaultArgs = cliRunner.buildLighthouseArgs('https://example.com', 'report.json');
  const defaultChromeArg = defaultArgs.find((a) => a.startsWith('--chrome-flags='));
  assert.ok(defaultChromeArg, 'buildLighthouseArgs must emit --chrome-flags=...');
  const defaultTokens = defaultChromeArg.slice('--chrome-flags='.length).split(' ').filter(Boolean);
  assert.ok(defaultTokens.includes('--use-mock-keychain'));
  assert.ok(defaultTokens.includes('--password-store=basic'));

  const extraArgs = cliRunner.buildLighthouseArgs('https://example.com', 'report.json', {
    chromeFlags: ['--disable-gpu', '--window-size=1280,720'],
  });
  const extraChromeArg = extraArgs.find((a) => a.startsWith('--chrome-flags='));
  assert.ok(extraChromeArg);
  const extraTokens = extraChromeArg.slice('--chrome-flags='.length).split(' ').filter(Boolean);
  assert.ok(extraTokens.includes('--disable-gpu'));
  assert.ok(extraTokens.includes('--window-size=1280,720'));
  assert.ok(
    extraTokens.indexOf('--use-mock-keychain') > extraTokens.indexOf('--window-size=1280,720'),
    '--use-mock-keychain must appear after caller chromeFlags'
  );
  assert.ok(
    extraTokens.indexOf('--password-store=basic') > extraTokens.indexOf('--window-size=1280,720'),
    '--password-store=basic must appear after caller chromeFlags'
  );

  // 5c. Hostile attempts to override password-store or headless fail closed
  for (const hostileFlag of [
    '--password-store=gnome',
    '--password-store=kwallet',
    '--password-store=keychain',
    '--headless=false',
    '--user-data-dir=/tmp/steal',
  ]) {
    assert.throws(
      () =>
        cliRunner.buildLighthouseArgs('https://example.com', 'report.json', {
          chromeFlags: [hostileFlag],
        }),
      (err) => err && err.code === 'UNSAFE_FLAG',
      `buildLighthouseArgs must reject unsafe Chrome flag: ${hostileFlag}`
    );
  }

  // 5d. End-to-end runLighthouse passes both flags and shell: false to spawnFn
  const tmpWork = fs.mkdtempSync(path.join(os.tmpdir(), 'storyteller-lh-guard-'));
  t.after(() => fs.rmSync(tmpWork, { recursive: true, force: true }));

  let captured = null;
  const fakeReport = {
    requestedUrl: 'https://example.com/',
    finalDisplayedUrl: 'https://example.com/',
    categories: {
      performance: { score: 0.96 },
      accessibility: { score: 0.98 },
      'best-practices': { score: 1.0 },
      seo: { score: 0.95 },
    },
    audits: {},
  };

  const summary = cliRunner.runLighthouse({
    cwd: tmpWork,
    env: makeIsolatedStandbyEnv(tmpWork),
    url: 'https://example.com',
    binary: '/usr/local/bin/lighthouse',
    chromeFlags: ['--disable-gpu'],
    spawnFn: (bin, args, opts) => {
      captured = { bin, args, opts };
      const outFlag = args.find((a) => a.startsWith('--output-path='));
      assert.ok(outFlag, 'runLighthouse must pass --output-path=<stagingFile>');
      fs.writeFileSync(outFlag.slice('--output-path='.length), JSON.stringify(fakeReport), 'utf8');
      return { status: 0, stdout: '', stderr: '' };
    },
  });

  assert.equal(summary.ok, true);
  assert.ok(captured, 'mocked spawnFn must be invoked');
  assert.equal(captured.opts.shell, false, 'Lighthouse spawn must enforce shell: false');
  const spawnedChromeArg = captured.args.find((a) => a.startsWith('--chrome-flags='));
  assert.ok(spawnedChromeArg, 'Lighthouse argv must include --chrome-flags=');
  const spawnedTokens = spawnedChromeArg.slice('--chrome-flags='.length).split(' ').filter(Boolean);
  assert.ok(spawnedTokens.includes('--use-mock-keychain'));
  assert.ok(spawnedTokens.includes('--password-store=basic'));
  assert.ok(
    Buffer.byteLength(JSON.stringify(summary), 'utf8') <= cliRunner.MAX_OUTPUT_BYTES,
    'runLighthouse compact summary must stay <= 8192 bytes'
  );

  // 5e. Static source verification: cli-runner.js routes Lighthouse through buildLighthouseArgs
  const runnerSrc = fs.readFileSync(path.join(ROOT, 'engine/cli-runner.js'), 'utf8');
  assert.ok(runnerSrc.includes("'--use-mock-keychain'"));
  assert.ok(runnerSrc.includes("'--password-store=basic'"));
  assert.match(runnerSrc, /function runLighthouse[\s\S]*?buildLighthouseArgs\(/);
});

// ---------------------------------------------------------------------------
// 6. crew-persona.json "tooling" repo-relative path integrity
// ---------------------------------------------------------------------------

test('crew-persona.json "tooling" paths are strictly repo-relative and resolve to existing regular files inside the repository', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'crew-persona.json'), 'utf8'));
  assert.ok(
    manifest.tooling && typeof manifest.tooling === 'object' && !Array.isArray(manifest.tooling),
    'crew-persona.json must define a "tooling" object'
  );

  const { tooling } = manifest;
  assert.equal(typeof tooling.engine, 'string', 'tooling.engine must be a string');
  assert.ok(Array.isArray(tooling.engines) && tooling.engines.length > 0, 'tooling.engines must be a non-empty array');
  assert.ok(
    tooling.engines.includes(tooling.engine),
    'tooling.engine must be listed in tooling.engines'
  );
  assert.equal(typeof tooling.toolInstaller, 'string', 'tooling.toolInstaller must be a string');
  assert.equal(typeof tooling.connectors, 'string', 'tooling.connectors must be a string');

  const pathEntries = [
    ['tooling.engine', tooling.engine],
    ...tooling.engines.map((p, idx) => [`tooling.engines[${idx}]`, p]),
    ['tooling.toolInstaller', tooling.toolInstaller],
    ['tooling.connectors', tooling.connectors],
  ];

  const realRoot = fs.realpathSync(ROOT);
  const safeSlugRe = /^[a-z0-9][a-z0-9_-]*$/;

  for (const [label, relPath] of pathEntries) {
    assert.equal(typeof relPath, 'string', `${label} must be a string`);
    assert.ok(relPath.length > 0 && relPath.trim() === relPath, `${label} must be non-empty without outer whitespace`);
    assert.equal(/[\r\n\0]/.test(relPath), false, `${label} must not contain control characters`);
    assert.equal(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(relPath), false, `${label} must not be a URL`);
    assert.equal(path.isAbsolute(relPath), false, `${label} must be repo-relative (POSIX): ${relPath}`);
    assert.equal(path.win32.isAbsolute(relPath), false, `${label} must be repo-relative (Win32): ${relPath}`);
    assert.equal(relPath.includes('\\'), false, `${label} must use POSIX forward slashes: ${relPath}`);
    assert.equal(relPath.startsWith('/'), false, `${label} must not start with "/": ${relPath}`);

    const segments = relPath.split('/');
    for (const seg of segments) {
      assert.ok(
        seg.length > 0 && seg !== '.' && seg !== '..',
        `${label} contains disallowed path segment "${seg}": ${relPath}`
      );
    }

    const resolved = path.resolve(ROOT, relPath);
    const relFromRoot = path.relative(ROOT, resolved);
    assert.ok(
      relFromRoot && !relFromRoot.startsWith('..') && !path.isAbsolute(relFromRoot),
      `${label} escapes repository root: ${relPath}`
    );
    assert.ok(fs.existsSync(resolved), `${label} target does not exist on disk: ${relPath}`);

    const lstat = fs.lstatSync(resolved);
    assert.equal(lstat.isSymbolicLink(), false, `${label} target must not be a symlink: ${relPath}`);
    assert.equal(lstat.isFile(), true, `${label} target must be a regular file: ${relPath}`);

    const realTarget = fs.realpathSync(resolved);
    const realRel = path.relative(realRoot, realTarget);
    assert.ok(
      realRel && !realRel.startsWith('..') && !path.isAbsolute(realRel),
      `${label} realpath escapes repository root: ${relPath}`
    );
  }

  // Validate non-path slug arrays (datasets & foundryBuiltins) contain safe identifiers only
  assert.ok(Array.isArray(tooling.datasets) && tooling.datasets.length > 0, 'tooling.datasets must be non-empty');
  for (const ds of tooling.datasets) {
    assert.equal(typeof ds, 'string');
    assert.match(ds, safeSlugRe, `tooling.datasets entry must be a safe slug: ${ds}`);
  }
  assert.ok(
    Array.isArray(tooling.foundryBuiltins) && tooling.foundryBuiltins.length > 0,
    'tooling.foundryBuiltins must be non-empty'
  );
  for (const builtin of tooling.foundryBuiltins) {
    assert.equal(typeof builtin, 'string');
    assert.match(builtin, safeSlugRe, `tooling.foundryBuiltins entry must be a safe slug: ${builtin}`);
  }
});
