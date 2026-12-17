'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');

const MAX_MICROSPARK_BULLET_BYTES = 480;
const MAX_AGENTS_BYTES = 4680; // 4200 B pre-Micro-Spark cap + 480 B Micro-Spark hook cap
const MAX_AGENTS_LINES = 110;
const MAX_PRIMARY_SKILL_BYTES = 5200; // compact SKILL.md cap (well under 24 KiB surface limit)
const MAX_SKILL_DESCRIPTION_BYTES = 140;

function readText(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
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

function extractMicroSparkBullet(md, label) {
  const sectionLines = extractGraphNavSection(md);
  assert.ok(
    sectionLines.length <= 4,
    `${label} Graph Navigation section must stay <= 4 non-empty lines (got ${sectionLines.length})`
  );
  const bullet = sectionLines.find((line) => /^\-\s+\*\*Micro-Spark:\*\*/.test(line));
  assert.ok(bullet, `${label} must include a "- **Micro-Spark:**" bullet beside Graph Nav & SlopTimize`);
  return bullet;
}

function parseFrontmatter(raw, relPath) {
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)+/);
  assert.ok(fmMatch, `${relPath} must start with YAML frontmatter`);
  const frontmatter = fmMatch[1];
  const body = raw.slice(fmMatch[0].length);

  const lines = frontmatter.split(/\r?\n/);
  const descIdx = lines.findIndex((l) => /^description\s*:/.test(l));
  assert.notEqual(descIdx, -1, `${relPath} frontmatter must declare description`);
  if (descIdx + 1 < lines.length) {
    assert.equal(
      /^[ \t]+\S/.test(lines[descIdx + 1]),
      false,
      `${relPath} description must be strictly single-line`
    );
  }
  let desc = lines[descIdx].replace(/^description\s*:\s*/, '').trim();
  assert.equal(/^[|>][-+]?$/.test(desc), false, `${relPath} description must not use YAML block scalar`);
  if (desc.startsWith('"') && desc.endsWith('"') && desc.length >= 2) {
    desc = JSON.parse(desc);
  } else if (desc.startsWith("'") && desc.endsWith("'") && desc.length >= 2) {
    desc = desc.slice(1, -1).replace(/''/g, "'");
  }
  return { frontmatter, description: desc, body };
}

test('Micro-Spark (a): gate & zero-bloat skip conditions (CREW_MICROSPARK, CREW_MICROSPARK_STANDALONE, microspark.json) and 0-byte standby hooks', (t) => {
  const agentsRaw = readText('AGENTS.md');
  const skillRaw = readText('skills/storyteller/SKILL.md');

  const agentsBullet = extractMicroSparkBullet(agentsRaw, 'AGENTS.md');
  const skillBullet = extractMicroSparkBullet(skillRaw, 'skills/storyteller/SKILL.md');
  assert.equal(
    skillBullet,
    agentsBullet,
    'skills/storyteller/SKILL.md and AGENTS.md must carry the exact same Micro-Spark bullet'
  );

  // Zero-bloat bullet budget (<= 480 UTF-8 bytes including newline)
  const bulletBytesWithNewline = Buffer.byteLength(`${agentsBullet}\n`, 'utf8');
  assert.ok(
    bulletBytesWithNewline <= MAX_MICROSPARK_BULLET_BYTES,
    `Micro-Spark hook must stay <= ${MAX_MICROSPARK_BULLET_BYTES} UTF-8 bytes including newline (got ${bulletBytesWithNewline} bytes)`
  );

  // Gate & zero-token skip conditions
  assert.match(agentsBullet, /0-tok skip/i, 'Micro-Spark hook must explicitly declare 0-token skip');
  assert.ok(agentsBullet.includes('CREW_MICROSPARK'), 'Micro-Spark hook must honor CREW_MICROSPARK env gate');
  assert.ok(
    agentsBullet.includes('CREW_MICROSPARK_STANDALONE'),
    'Micro-Spark hook must honor CREW_MICROSPARK_STANDALONE env gate'
  );
  assert.match(agentsBullet, /off\/0\/false/i, 'Micro-Spark hook must specify off/0/false disable values');
  assert.ok(
    agentsBullet.includes('$CREW_CONFIG_DIR/microspark.json'),
    'Micro-Spark hook must check $CREW_CONFIG_DIR/microspark.json'
  );
  assert.ok(
    agentsBullet.includes('personas.storyteller'),
    'Micro-Spark hook must check personas.storyteller override in microspark.json'
  );
  assert.match(agentsBullet, /trivial/i, 'Micro-Spark hook must skip on trivial edits');
  assert.equal(
    /(?:\/Users\/|\/home\/|[A-Za-z]:\\)/.test(agentsBullet),
    false,
    'Micro-Spark hook must contain zero hardcoded local paths'
  );

  // Standby runtime hooks remain strictly 0 bytes on stdout regardless of Micro-Spark env vars
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'storyteller-microspark-standby-'));
  const tmpWork = path.join(tmpBase, 'workspace');
  fs.mkdirSync(tmpWork, { recursive: true });
  t.after(() => fs.rmSync(tmpBase, { recursive: true, force: true }));

  const env = {
    PATH: process.env.PATH || '',
    HOME: tmpBase,
    USERPROFILE: tmpBase,
    CREW_CONFIG_DIR: path.join(tmpBase, '.config', 'crew'),
    CLAUDE_CONFIG_DIR: path.join(tmpBase, '.claude'),
    CODEX_HOME: path.join(tmpBase, '.codex'),
    XDG_CONFIG_HOME: path.join(tmpBase, '.config'),
    STORYTELLER_STATE_DIR: path.join(tmpBase, 'state'),
    CREW_SESSION_STATE_DIR: path.join(tmpBase, 'crew-sessions'),
    CREW_MICROSPARK: '0',
    CREW_MICROSPARK_STANDALONE: '0',
  };

  for (const [script, payload] of [
    ['hooks/session-start.js', { session_id: 'ms-standby', cwd: tmpWork, source: 'startup' }],
    ['hooks/prompt.js', { session_id: 'ms-standby', cwd: tmpWork, prompt: 'rename a helper variable' }],
    ['hooks/subagent-start.js', { session_id: 'ms-standby', cwd: tmpWork, agent_type: 'Explore' }],
  ]) {
    const res = spawnSync(process.execPath, [path.join(ROOT, script)], {
      cwd: tmpWork,
      env,
      input: JSON.stringify(payload),
      encoding: 'utf8',
      timeout: 10000,
      shell: false,
    });
    assert.equal(res.status, 0, `${script} failed in standby: ${res.stderr}`);
    assert.equal(
      Buffer.byteLength(res.stdout || '', 'utf8'),
      0,
      `${script} must emit strictly 0 bytes on stdout in standby with Micro-Spark disabled`
    );
  }
});

test('Micro-Spark (b): StoryTeller standalone triggers (WHEN to use)', () => {
  const bullet = extractMicroSparkBullet(readText('skills/storyteller/SKILL.md'), 'skills/storyteller/SKILL.md');

  assert.match(bullet, /\bWhen\(W1\/W2\):/, 'Micro-Spark hook must declare an explicit When(W1/W2): trigger clause');
  assert.match(bullet, /\bpositioning\b/i, 'Micro-Spark hook must trigger on positioning work');
  assert.ok(
    bullet.includes('docs/API ergonomics'),
    'Micro-Spark hook must trigger on docs/API ergonomics work'
  );
  assert.match(bullet, /\blaunch messaging\b/i, 'Micro-Spark hook must trigger on launch messaging work');
});

test('Micro-Spark (c): SPARK_HYPOTHESIS | wire format, zero-tool peer lens, & toggle command (HOW to use)', () => {
  const bullet = extractMicroSparkBullet(readText('skills/storyteller/SKILL.md'), 'skills/storyteller/SKILL.md');

  // Toggle / persona-contract CLI check
  assert.ok(
    bullet.includes('crew-flashmob microspark persona-contract --persona storyteller --json'),
    'Micro-Spark hook must reference the standalone persona-contract CLI check for storyteller'
  );
  assert.ok(
    bullet.includes('(`toggle`)') || /\btoggle\b/.test(bullet),
    'Micro-Spark hook must expose the microspark toggle command'
  );

  // Zero-tool first-principles peer check & bounded SPARK_HYPOTHESIS wire format
  assert.match(bullet, /\bHow:\s*1 zero-tool check\b/i, 'Micro-Spark hook must enforce 1 zero-tool check');
  assert.match(
    bullet,
    /1 honest peer sentence,\s*no jargon\?/i,
    'Micro-Spark hook must encode StoryTeller first-principles peer explanation check'
  );
  assert.match(bullet, /1-3\s+`SPARK_HYPOTHESIS \|/, 'Micro-Spark hook must bound output to 1-3 SPARK_HYPOTHESIS lines');
  assert.ok(
    bullet.includes('SPARK_HYPOTHESIS | id=SPK-## | breaks=A#|none | target= | hypothesis= | check='),
    'Micro-Spark hook must specify the exact canonical SPARK_HYPOTHESIS | wire format'
  );
  assert.match(bullet, /\bgap\/test\/cut\b/i, 'Micro-Spark hook must emit hypotheses only on gap/test/cut findings');
});

test('Micro-Spark (d): Wave 1 & 2 eligibility', () => {
  const agentsBullet = extractMicroSparkBullet(readText('AGENTS.md'), 'AGENTS.md');
  const skillBullet = extractMicroSparkBullet(readText('skills/storyteller/SKILL.md'), 'skills/storyteller/SKILL.md');

  for (const [label, bullet] of [
    ['AGENTS.md', agentsBullet],
    ['skills/storyteller/SKILL.md', skillBullet],
  ]) {
    assert.match(
      bullet,
      /\bW1\/W2\b/,
      `${label} Micro-Spark hook must declare Wave 1 & Wave 2 (W1/W2) eligibility`
    );
    assert.equal(
      /\bW3\b/i.test(bullet),
      false,
      `${label} Micro-Spark hook must not claim Wave 3 eligibility`
    );
  }
});

test('Micro-Spark (e): SKILL.md byte budget, AGENTS.md parity, disable-model-invocation: true, description <= 140 B, and openai.yaml implicit opt-out', () => {
  const skillRel = 'skills/storyteller/SKILL.md';
  const skillRaw = readText(skillRel);
  const agentsRaw = readText('AGENTS.md');

  const skillBytes = Buffer.byteLength(skillRaw, 'utf8');
  assert.ok(
    skillBytes <= MAX_PRIMARY_SKILL_BYTES,
    `${skillRel} must stay within compact byte budget <= ${MAX_PRIMARY_SKILL_BYTES} bytes (got ${skillBytes} bytes)`
  );

  const agentsBytes = Buffer.byteLength(agentsRaw, 'utf8');
  assert.ok(
    agentsBytes <= MAX_AGENTS_BYTES,
    `AGENTS.md must stay <= ${MAX_AGENTS_BYTES} bytes (got ${agentsBytes} bytes)`
  );
  const agentsLines = agentsRaw.replace(/\r\n/g, '\n').split('\n').length;
  assert.ok(
    agentsLines <= MAX_AGENTS_LINES,
    `AGENTS.md must stay <= ${MAX_AGENTS_LINES} lines (got ${agentsLines})`
  );

  const { frontmatter, description, body } = parseFrontmatter(skillRaw, skillRel);
  assert.equal(
    agentsRaw,
    body,
    'AGENTS.md must remain byte-identical to skills/storyteller/SKILL.md body after frontmatter'
  );

  assert.match(
    frontmatter,
    /^disable-model-invocation:\s*true\s*$/m,
    `${skillRel} must declare disable-model-invocation: true`
  );

  const descBytes = Buffer.byteLength(description, 'utf8');
  assert.ok(
    descBytes > 0 && descBytes <= MAX_SKILL_DESCRIPTION_BYTES,
    `${skillRel} frontmatter description must be 1..${MAX_SKILL_DESCRIPTION_BYTES} UTF-8 bytes (got ${descBytes} bytes)`
  );

  const openaiYamlRel = 'skills/storyteller/agents/openai.yaml';
  const openaiYaml = readText(openaiYamlRel);
  assert.match(openaiYaml, /^policy:\s*$/m, `${openaiYamlRel} must declare policy:`);
  assert.match(
    openaiYaml,
    /^[ \t]+allow_implicit_invocation:\s*false\s*$/m,
    `${openaiYamlRel} must enforce allow_implicit_invocation: false`
  );
});
