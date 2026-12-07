'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const attributionLint = require('../engine/attribution-lint');

const REPO_ROOT = path.resolve(__dirname, '..');
const ATTRIBUTION_CLI_PATH = path.join(REPO_ROOT, 'engine', 'attribution-lint.js');
const MAX_COMPACT_BYTES = 8192;

function makeTempWorkspace(t, prefix = 'storyteller-attribution-lint-') {
  const rawRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const root = fs.realpathSync(rawRoot);
  const workDir = path.join(root, 'work');
  const outsideDir = path.join(root, 'outside');
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, workDir, outsideDir };
}

function makeIsolatedEnv(extra = {}) {
  return {
    PATH: process.env.PATH || '',
    HOME: os.tmpdir(),
    ...extra,
  };
}

function writeFileRel(baseDir, relPath, content) {
  const full = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function runAttributionCli(args, { cwd = REPO_ROOT, env = makeIsolatedEnv() } = {}) {
  return spawnSync(process.execPath, [ATTRIBUTION_CLI_PATH, ...args], {
    cwd,
    env,
    shell: false,
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
}

function makeSampleLedger(overrides = {}) {
  return {
    enclave: 'commercial',
    campaigns: [
      {
        id: 'CMP-01',
        title: 'StoryTeller Launch Campaign',
        attribution: {
          utmCampaign: 'storyteller_v01_launch',
          primaryEvent: 'install_all_completed',
          owner: 'measureup',
          wired: true,
        },
      },
    ],
    ...overrides,
  };
}

function makeSyntheticSecrets() {
  return {
    ghp: ['ghp_', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'].join(''),
    aws: ['AKIA', '9876543210ZYXWVU'].join(''),
    posthog: ['phx_', 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'].join(''),
  };
}

function createSymlinkOrSkip(t, target, linkPath) {
  try {
    fs.symlinkSync(target, linkPath);
    return true;
  } catch (err) {
    if (err && (err.code === 'EPERM' || err.code === 'EACCES')) {
      t.skip(`symlinks unavailable on this platform: ${err.code}`);
      return false;
    }
    throw err;
  }
}

// ============================================================================
// 1. Detection of internal relative links polluted with utm_* parameters
// ============================================================================

test('detects internal relative links polluted with utm_* parameters in Markdown and HTML while ignoring clean links and code blocks', () => {
  const md = [
    '# Launch Page',
    '',
    'Clean internal links: [Docs](/docs/install), [Readme](./README.md), [Anchor](#pricing), [Search](/search?q=storyteller).',
    'Polluted root-relative: [Pricing](/pricing?utm_source=blog&utm_medium=banner)',
    'Polluted dot-relative: [Guide](./docs/start.md?utm_campaign=launch)',
    'Polluted parent-relative: [Features](../features?UTM_SOURCE=nav)',
    'Polluted reference link: [See Ref][ref-nav]',
    '',
    'Inline code example must be ignored: `[Example](/pricing?utm_source=code_example)`',
    '',
    '```markdown',
    '[Fenced Example](/docs?utm_source=fenced_code)',
    '```',
    '',
    '[ref-nav]: /compare?utm_medium=footer',
  ].join('\n');

  const mdReport = attributionLint.auditAttribution({
    content: md,
    filePath: 'launch.md',
    ledger: makeSampleLedger(),
  });

  assert.equal(mdReport.internalUtmPollution.passed, false);
  assert.equal(mdReport.internalUtmPollution.count, 4);
  assert.equal(mdReport.summary.passed, false);
  assert.equal(mdReport.summary.internalUtmPollutionCount, 4);
  for (const finding of mdReport.internalUtmPollution.findings) {
    assert.equal(finding.kind, 'internal-link-utm-pollution');
    assert.equal(finding.severity, 'error');
    assert.ok(finding.utmKeys.length > 0);
  }
  const pollutedHrefs = mdReport.internalUtmPollution.findings.map((f) => f.href);
  assert.ok(pollutedHrefs.some((h) => h.startsWith('/pricing?')));
  assert.ok(pollutedHrefs.some((h) => h.startsWith('./docs/start.md?')));
  assert.ok(pollutedHrefs.some((h) => h.startsWith('../features?')));
  assert.ok(pollutedHrefs.some((h) => h.startsWith('/compare?')));
  assert.ok(!pollutedHrefs.some((h) => h.includes('code_example') || h.includes('fenced_code')));

  // HTML internal link & form action UTM pollution
  const html = `<!doctype html>
<html><body>
  <nav>
    <a href="/docs">Clean Docs</a>
    <a href="/signup?utm_source=header&utm_medium=nav">Polluted Header CTA</a>
  </nav>
  <form action="/checkout?utm_campaign=promo"><button type="submit">Pay</button></form>
</body></html>`;

  const htmlReport = attributionLint.auditAttribution({
    content: html,
    filePath: 'landing.html',
    ledger: makeSampleLedger(),
  });
  assert.equal(htmlReport.internalUtmPollution.passed, false);
  assert.equal(htmlReport.internalUtmPollution.count, 2);
});

// ============================================================================
// 2. Mixed-case / whitespace / duplicate UTM drift & .storyteller.json utmCampaign parity
// ============================================================================

test('detects mixed-case, whitespace, duplicate, empty, and missing UTM parameters plus .storyteller.json utmCampaign parity', (t) => {
  const { workDir } = makeTempWorkspace(t);
  writeFileRel(workDir, '.storyteller.json', JSON.stringify(makeSampleLedger(), null, 2));

  // 2a. Clean campaign CTA matching .storyteller.json passes cleanly
  const cleanMd = [
    '# StoryTeller Launch',
    '',
    '[Get Started](https://thecrewis.here/storyteller?utm_source=github&utm_medium=readme&utm_campaign=storyteller_v01_launch)',
    '[![Build](https://img.shields.io/badge/build-passing-green)](https://img.shields.io/badge/build-passing-green)',
  ].join('\n');

  const cleanReport = attributionLint.auditAttribution({
    content: cleanMd,
    filePath: 'README.md',
    cwd: workDir,
    campaignId: 'CMP-01',
    requireUtm: true,
  });
  assert.equal(cleanReport.summary.passed, true);
  assert.equal(cleanReport.utmHygiene.passed, true);
  assert.equal(cleanReport.utmHygiene.errorCount, 0);
  assert.equal(cleanReport.utmHygiene.warningCount, 0);
  assert.equal(cleanReport.campaign.expectedUtmCampaign, 'storyteller_v01_launch');

  // 2b. Hostile UTM drift & campaign parity mismatch
  const driftedMd = [
    '# Broken Campaign Links',
    '',
    // Mixed-case keys + duplicate key + whitespace value + wrong utm_campaign
    '[Install Now](https://thecrewis.here/storyteller?UTM_Source=GitHub&utm_source=twitter&utm_medium=docs%20nav&utm_campaign=wrong_launch_slug)',
    // Empty utm_medium + missing utm_campaign
    '[Try Free](https://thecrewis.here/storyteller?utm_source=hn&utm_medium=)',
    // Missing all UTMs on CTA when --campaign / --require-utm active
    '[Book a Demo](https://thecrewis.here/demo)',
  ].join('\n');

  const driftedReport = attributionLint.auditAttribution({
    content: driftedMd,
    filePath: 'launch.md',
    cwd: workDir,
    campaignId: 'CMP-01',
    requireUtm: true,
  });

  assert.equal(driftedReport.summary.passed, false);
  assert.equal(driftedReport.utmHygiene.passed, false);

  const kinds = new Set(driftedReport.utmHygiene.findings.map((f) => f.kind));
  assert.ok(kinds.has('utm-mixed-case-key'), `expected utm-mixed-case-key in ${[...kinds]}`);
  assert.ok(kinds.has('utm-duplicate-key'), `expected utm-duplicate-key in ${[...kinds]}`);
  assert.ok(kinds.has('utm-whitespace-value'), `expected utm-whitespace-value in ${[...kinds]}`);
  assert.ok(kinds.has('utm-campaign-mismatch'), `expected utm-campaign-mismatch in ${[...kinds]}`);
  assert.ok(kinds.has('utm-empty-value'), `expected utm-empty-value in ${[...kinds]}`);
  assert.ok(kinds.has('utm-missing-required'), `expected utm-missing-required in ${[...kinds]}`);
  assert.ok(kinds.has('utm-mixed-case-value'), `expected utm-mixed-case-value warning in ${[...kinds]}`);

  const mismatch = driftedReport.utmHygiene.findings.find((f) => f.kind === 'utm-campaign-mismatch');
  assert.equal(mismatch.actual, 'wrong_launch_slug');
  assert.equal(mismatch.expected, 'storyteller_v01_launch');

  // 2c. Unknown --campaign fails closed with exit 2
  const mdFile = writeFileRel(workDir, 'clean.md', cleanMd);
  const badCampaignRes = runAttributionCli(
    ['--target', mdFile, '--campaign', 'CMP-DOES-NOT-EXIST', '--json'],
    { cwd: workDir }
  );
  assert.equal(badCampaignRes.status, 2);
  assert.match(badCampaignRes.stderr, /not found/i);
});

// ============================================================================
// 3. HTML CTA data-event & data-ph-capture-attribute matching against primaryEvent
// ============================================================================

test('HTML CTA --check-events verifies data-event and data-ph-capture-attribute against .storyteller.json primaryEvent', (t) => {
  const { workDir } = makeTempWorkspace(t);
  writeFileRel(workDir, '.storyteller.json', JSON.stringify(makeSampleLedger(), null, 2));

  // 3a. Valid data-event and data-ph-capture-attribute on primary CTAs pass
  const validHtml = `<!doctype html>
<html><body>
  <a class="btn-primary"
     href="https://thecrewis.here/storyteller?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch"
     data-event="install_all_completed">Install CLI</a>
  <button class="primary-cta" data-ph-capture-attribute="install_all_completed">Run Setup</button>
  <a data-cta="secondary" data-no-utm href="https://thecrewis.here/docs">Read Docs</a>
</body></html>`;

  const passReport = attributionLint.auditAttribution({
    content: validHtml,
    filePath: 'landing.html',
    cwd: workDir,
    campaignId: 'CMP-01',
    checkEvents: true,
  });
  assert.equal(passReport.summary.passed, true);
  assert.equal(passReport.ctaEvents.passed, true);
  assert.equal(passReport.ctaEvents.primaryCtaCount, 2);
  assert.equal(passReport.ctaEvents.instrumentedCount, 2);
  assert.equal(passReport.ctaEvents.matchedCount, 2);
  assert.equal(passReport.ctaEvents.errorCount, 0);

  // 3b. Missing hook & mismatched primaryEvent both fail Gate 3
  const badEventsHtml = `<!doctype html>
<html><body>
  <a class="hero-cta"
     href="https://thecrewis.here/storyteller?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch">
     Install Without Event Hook
  </a>
  <button class="primary-cta" data-event="wrong_event_name">Wrong Event</button>
  <button class="btn-primary" data-ph-capture-attribute="another_wrong_event">Wrong PostHog Event</button>
</body></html>`;

  const failReport = attributionLint.auditAttribution({
    content: badEventsHtml,
    filePath: 'bad-landing.html',
    cwd: workDir,
    campaignId: 'CMP-01',
    checkEvents: true,
  });
  assert.equal(failReport.summary.passed, false);
  assert.equal(failReport.ctaEvents.passed, false);
  assert.equal(failReport.ctaEvents.errorCount, 3);
  const missingHook = failReport.ctaEvents.findings.find((f) => f.kind === 'cta-missing-event-hook');
  assert.ok(missingHook, 'expected cta-missing-event-hook finding');
  const mismatches = failReport.ctaEvents.findings.filter((f) => f.kind === 'cta-event-mismatch');
  assert.equal(mismatches.length, 2);
  assert.deepEqual(mismatches[0].expected, ['install_all_completed']);
  assert.deepEqual(mismatches[1].expected, ['install_all_completed']);

  // 3c. HTML surface with zero primary CTA elements fails when primaryEvent is expected
  const emptyCtaHtml = '<!doctype html><html><body><p>Just prose without any CTA.</p></body></html>';
  const emptyCtaReport = attributionLint.auditAttribution({
    content: emptyCtaHtml,
    filePath: 'empty.html',
    cwd: workDir,
    campaignId: 'CMP-01',
    checkEvents: true,
  });
  assert.equal(emptyCtaReport.ctaEvents.passed, false);
  assert.ok(emptyCtaReport.ctaEvents.findings.some((f) => f.kind === 'cta-no-primary-cta'));
});

// ============================================================================
// 4. Symlink rejection, path containment, protected outputs, secret scrubbing,
//    and strict <= 8192-byte JSON stdout cap
// ============================================================================

test('rejects symlinks (target, ancestor dir, ledger), path traversal, and protected --out paths fail-closed (exit 2)', (t) => {
  const { workDir, outsideDir } = makeTempWorkspace(t);
  writeFileRel(workDir, '.storyteller.json', JSON.stringify(makeSampleLedger(), null, 2));
  const validTarget = writeFileRel(workDir, 'launch.md', '# Launch\n[Docs](/docs)\n');
  const outsideFile = writeFileRel(outsideDir, 'secret.md', '# Outside\n');
  const outsideLedger = writeFileRel(outsideDir, 'ledger.json', JSON.stringify(makeSampleLedger()));

  // 4a. Symlinked target file rejected
  const symTarget = path.join(workDir, 'sym-launch.md');
  if (createSymlinkOrSkip(t, outsideFile, symTarget)) {
    const res = runAttributionCli(['--target', 'sym-launch.md', '--json'], { cwd: workDir });
    assert.equal(res.status, 2, `symlinked target must exit 2, got ${res.status} stderr=${res.stderr}`);
  }

  // 4b. Target inside symlinked ancestor directory rejected
  const symDir = path.join(workDir, 'sym-dir');
  if (createSymlinkOrSkip(t, outsideDir, symDir)) {
    const res = runAttributionCli(['--target', path.join('sym-dir', 'secret.md'), '--json'], { cwd: workDir });
    assert.equal(res.status, 2, `symlinked ancestor dir must exit 2, got ${res.status}`);
  }

  // 4c. Symlinked --ledger rejected
  const symLedger = path.join(workDir, 'sym-ledger.json');
  if (createSymlinkOrSkip(t, outsideLedger, symLedger)) {
    const res = runAttributionCli(['--target', 'launch.md', '--ledger', 'sym-ledger.json', '--json'], {
      cwd: workDir,
    });
    assert.equal(res.status, 2, `symlinked ledger must exit 2, got ${res.status}`);
    assert.match(res.stderr, /symlink/i);
  }

  // 4d. Path traversal rejected
  const travRes = runAttributionCli(['--target', '../outside/secret.md', '--json'], { cwd: workDir });
  assert.equal(travRes.status, 2);

  // 4e. Protected --out targets (.storyteller.json, .crew.json, .ai-audit/*) rejected
  for (const protectedOut of ['.storyteller.json', '.crew.json', '.ai-audit/out.json']) {
    const res = runAttributionCli(['--target', validTarget, '--out', protectedOut, '--json'], {
      cwd: workDir,
    });
    assert.equal(res.status, 2, `protected --out ${protectedOut} must exit 2`);
  }

  // 4f. Unknown CLI flag & missing --target fail closed with exit 2; --help exits 0
  assert.equal(runAttributionCli(['--unknown-flag'], { cwd: workDir }).status, 2);
  assert.equal(runAttributionCli(['--json'], { cwd: workDir }).status, 2);
  assert.equal(runAttributionCli(['--help'], { cwd: workDir }).status, 0);
});

test('enforces strict <= 8192-byte JSON stdout cap, scrubs secrets, and writes full link inventory only to --out / .local/', (t) => {
  const { workDir } = makeTempWorkspace(t);
  writeFileRel(workDir, '.storyteller.json', JSON.stringify(makeSampleLedger(), null, 2));
  const secrets = makeSyntheticSecrets();

  // Generate an oversized surface with 160 polluted & drifted links plus synthetic secrets
  const lines = ['# Massive Launch Stress Test', ''];
  for (let i = 0; i < 80; i += 1) {
    lines.push(
      `[Internal Polluted Link ${i}](/internal/page-${i}/${'segment-'.repeat(6)}?utm_source=nav_${i}&utm_medium=header&api_key=${secrets.ghp})`
    );
    lines.push(
      `[Get Started ${i}](https://example.com/campaign/${i}/${'longpath-'.repeat(6)}?UTM_Source=Partner_${i}&utm_source=dup_${i}&utm_medium=social%20post&utm_campaign=wrong_slug_${i}&token=${secrets.posthog}&ref=${secrets.aws})`
    );
  }
  const bigFile = writeFileRel(workDir, 'massive.md', lines.join('\n'));

  // 1. Default compact --json stdout MUST be strictly <= 8192 bytes and omit full inventory.links
  const compactRes = runAttributionCli(
    ['--target', 'massive.md', '--campaign', 'CMP-01', '--require-utm', '--json'],
    { cwd: workDir }
  );
  assert.equal(compactRes.status, 0, `stderr=${compactRes.stderr}`);
  const stdoutBytes = Buffer.byteLength(compactRes.stdout, 'utf8');
  assert.ok(
    stdoutBytes <= MAX_COMPACT_BYTES,
    `JSON stdout must be <= ${MAX_COMPACT_BYTES} bytes, got ${stdoutBytes}`
  );

  const compactReport = JSON.parse(compactRes.stdout);
  assert.equal(compactReport.ok, true);
  assert.equal(compactReport.truncated, true);
  assert.equal(compactReport.summary.passed, false);
  assert.equal(compactReport.summary.totalLinks, 160);
  assert.equal(compactReport.summary.internalUtmPollutionCount, 80);
  assert.equal(compactReport.inventory && compactReport.inventory.links, undefined);
  assert.equal(compactReport.security.secretDetectedInInput, true);

  // Zero raw secrets in stdout or stderr
  const combinedOut = `${compactRes.stdout}\n${compactRes.stderr}`;
  for (const secretVal of Object.values(secrets)) {
    assert.equal(combinedOut.includes(secretVal), false, `secret leaked in CLI output: ${secretVal}`);
  }

  // 2. --out .local/full-inventory.json writes full scrubbed inventory to disk while keeping stdout <= 8192 bytes
  const outRes = runAttributionCli(
    ['--target', bigFile, '--campaign', 'CMP-01', '--out', '.local/full-inventory.json', '--json'],
    { cwd: workDir }
  );
  assert.equal(outRes.status, 0, `stderr=${outRes.stderr}`);
  assert.ok(Buffer.byteLength(outRes.stdout, 'utf8') <= MAX_COMPACT_BYTES);
  const outCompact = JSON.parse(outRes.stdout);
  assert.equal(outCompact.fullReportPath, '.local/full-inventory.json');
  assert.equal(outCompact.inventory && outCompact.inventory.links, undefined);

  const fullPath = path.join(workDir, '.local', 'full-inventory.json');
  assert.ok(fs.existsSync(fullPath), 'full inventory JSON must be written to --out path');
  const fullRaw = fs.readFileSync(fullPath, 'utf8');
  for (const secretVal of Object.values(secrets)) {
    assert.equal(fullRaw.includes(secretVal), false, 'full report file must scrub raw secrets');
  }
  const fullJson = JSON.parse(fullRaw);
  assert.equal(fullJson.inventory.writtenToFullReport, true);
  assert.equal(fullJson.inventory.links.length, 160);
});

test('Phase 3.5 red-team regressions: ya29./multi-line PEM scrubbing, --out cwd containment, --ledger protected-store refusal, bounded human summary, and fail-closed exit 2', (t) => {
  const { workDir, outsideDir } = makeTempWorkspace(t);
  writeFileRel(workDir, '.storyteller.json', JSON.stringify(makeSampleLedger(), null, 2));
  writeFileRel(workDir, '.crew.json', '{}');
  writeFileRel(workDir, '.ai-audit/entry.json', '{}');

  const syntheticYa29 = ['ya29.', 'a0AfH6SMBxSYNTHETIC_OAUTH_TOKEN_9876543210'].join('');
  const multiLinePem = [
    ['-----BEGIN ', 'RSA PRIVATE KEY-----'].join(''),
    'MIIE_SYNTHETIC_ATTR_KEY_BODY_LINE_12345',
    ['-----END ', 'RSA PRIVATE KEY-----'].join(''),
  ].join('\n');

  const target = writeFileRel(
    workDir,
    'secrets-surface.md',
    `# Launch\n[Bad](/docs?utm_source=${syntheticYa29})\n\n${multiLinePem}\n`
  );

  // M2: ya29. and multi-line PEM scrubbed from compact JSON and --out full report
  const outRes = runAttributionCli(['--target', target, '--out', '.local/scrubbed.json', '--json'], {
    cwd: workDir,
  });
  assert.equal(outRes.status, 0, `stderr=${outRes.stderr}`);
  assert.equal(outRes.stdout.includes(syntheticYa29), false);
  assert.equal(outRes.stdout.includes('MIIE_SYNTHETIC_ATTR_KEY_BODY_LINE_12345'), false);
  const fullRaw = fs.readFileSync(path.join(workDir, '.local', 'scrubbed.json'), 'utf8');
  assert.equal(fullRaw.includes(syntheticYa29), false);
  assert.equal(fullRaw.includes('MIIE_SYNTHETIC_ATTR_KEY_BODY_LINE_12345'), false);

  // L2: --out outside cwd fails closed with exit 2
  const outsideOut = path.join(outsideDir, 'escape.json');
  const outEscape = runAttributionCli(['--target', target, '--out', outsideOut, '--json'], {
    cwd: workDir,
  });
  assert.equal(outEscape.status, 2, `outside --out must exit 2, got ${outEscape.status}`);
  assert.equal(fs.existsSync(outsideOut), false);

  // L2: protected non-ledger stores & $CREW_CONFIG_DIR refused for --ledger with exit 2
  for (const badLedger of ['.crew.json', '.ai-audit/entry.json']) {
    const res = runAttributionCli(['--target', target, '--ledger', badLedger, '--json'], {
      cwd: workDir,
    });
    assert.equal(res.status, 2, `protected --ledger ${badLedger} must exit 2, got ${res.status}`);
  }
  const crewDirInsideWork = path.join(workDir, 'custom-crew-dir');
  writeFileRel(workDir, 'custom-crew-dir/ledger.json', JSON.stringify(makeSampleLedger()));
  const crewDirRes = runAttributionCli(
    ['--target', target, '--ledger', 'custom-crew-dir/ledger.json', '--json'],
    { cwd: workDir, env: { ...process.env, CREW_CONFIG_DIR: crewDirInsideWork } }
  );
  assert.equal(crewDirRes.status, 2, `$CREW_CONFIG_DIR --ledger must exit 2, got ${crewDirRes.status}`);
  assert.match(crewDirRes.stderr, /CREW_CONFIG_DIR/i);

  // L2: oversized file (> MAX_TARGET_BYTES) fails closed with exit 2 (not 1)
  const oversized = writeFileRel(workDir, 'huge.md', 'a'.repeat(attributionLint.MAX_TARGET_BYTES + 64));
  const oversizedRes = runAttributionCli(['--target', oversized, '--json'], { cwd: workDir });
  assert.equal(oversizedRes.status, 2, `oversized target must exit 2, got ${oversizedRes.status}`);

  // L3: formatHumanSummary enforces <= 8191 bytes
  const bigSummary = attributionLint.formatHumanSummary({
    target: 'x'.repeat(12000),
    format: 'markdown',
    summary: {
      totalLinks: 1,
      internalLinks: 1,
      externalLinks: 0,
      passed: true,
      internalUtmPollutionCount: 0,
      utmErrorCount: 0,
      utmWarningCount: 0,
      ctaEventErrorCount: 0,
    },
    campaign: { id: 'CMP-01', expectedUtmCampaign: 'c', expectedPrimaryEvent: 'e' },
    fullReportPath: null,
  });
  assert.ok(Buffer.byteLength(bigSummary, 'utf8') < MAX_COMPACT_BYTES);
});

test('Tier 1 edge cases: JSX/SPA link formats, query strings after URL fragments, protocol-relative URLs, and multi-level subdomains', (t) => {
  const { workDir } = makeTempWorkspace(t);
  writeFileRel(workDir, '.storyteller.json', JSON.stringify(makeSampleLedger(), null, 2));

  // 1. JSX / SPA link formats (.tsx): React Router <Link>/<NavLink>, Next.js <Link href={...}>,
  //    template literal hrefs, router object literals, Vue <router-link>/<NuxtLink>, className,
  //    arrow-function onClick props, JSX comments, and dynamic non-literal variables
  const jsxSurface = `
import React from 'react';
export function Hero() {
  const dynamicTarget = '/dynamic';
  return (
    <section>
      {/* <Link to="/commented?utm_source=ignored">Commented Out</Link> */}
      <Link to="/docs">Clean Docs</Link>
      <Link to={dynamicTarget}>Dynamic Route</Link>
      <Link to="/pricing?utm_source=nav&utm_medium=header">Polluted React Router Link</Link>
      <NavLink to={'/features?utm_campaign=sidebar'}>Polluted NavLink</NavLink>
      <Link to={{ pathname: '/billing', search: '?utm_source=card' }}>Polluted Router Object</Link>
      <Link to={{ pathname: '/plans', query: { utm_medium: 'menu' } }}>Polluted Query Object</Link>
      <router-link to="/vue-pricing?utm_source=vue_nav">Polluted Vue Link</router-link>
      <NuxtLink to="/nuxt-docs">Clean Nuxt Link</NuxtLink>
      <Link
        href={"https://thecrewis.here/storyteller?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch"}
        className="btn-primary"
        onClick={() => window.track('hero')}
        data-event="install_all_completed"
      >
        Get Started
      </Link>
      <a
        href={\`https://thecrewis.here/install?utm_source=web&utm_medium=cta&utm_campaign=storyteller_v01_launch\`}
        className="primary-cta"
        data-ph-capture-attribute="install_all_completed"
      >
        Install Now
      </a>
      <Button className="hero-cta" onClick={() => track()}>Missing Event CTA</Button>
    </section>
  );
}
`;

  const jsxReport = attributionLint.auditAttribution({
    content: jsxSurface,
    filePath: 'src/Hero.tsx',
    cwd: workDir,
    campaignId: 'CMP-01',
    requireUtm: true,
    checkEvents: true,
  });

  assert.equal(jsxReport.format, 'jsx');
  assert.equal(jsxReport.internalUtmPollution.count, 5, JSON.stringify(jsxReport.internalUtmPollution.findings));
  const jsxInternalHrefs = jsxReport.internalUtmPollution.findings.map((f) => f.href);
  assert.ok(jsxInternalHrefs.includes('/pricing?utm_source=nav&utm_medium=header'));
  assert.ok(jsxInternalHrefs.includes('/features?utm_campaign=sidebar'));
  assert.ok(jsxInternalHrefs.includes('/billing?utm_source=card'));
  assert.ok(jsxInternalHrefs.includes('/plans?utm_medium=menu'));
  assert.ok(jsxInternalHrefs.includes('/vue-pricing?utm_source=vue_nav'));
  assert.equal(jsxInternalHrefs.some((h) => h.includes('commented')), false);
  // Both external JSX CTAs (expression string + template literal) have clean UTMs and matching events
  assert.equal(jsxReport.utmHygiene.passed, true, JSON.stringify(jsxReport.utmHygiene.findings));
  assert.equal(jsxReport.ctaEvents.primaryCtaCount, 3);
  assert.equal(jsxReport.ctaEvents.matchedCount, 2);
  assert.equal(jsxReport.ctaEvents.errorCount, 1);
  assert.equal(jsxReport.ctaEvents.findings[0].kind, 'cta-missing-event-hook');
  assert.equal(jsxReport.ctaEvents.findings[0].tag, 'button');

  // Verify HTML <link rel="stylesheet"> and <link rel="canonical"> in <head> are NOT treated as CTAs
  const htmlWithHeadLink = `<!doctype html>
<html><head>
  <link rel="stylesheet" href="/app.css">
  <link rel="canonical" href="https://thecrewis.here/storyteller">
</head><body>
  <a class="btn-primary" href="https://thecrewis.here/storyteller?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch" data-event="install_all_completed">Get Started</a>
</body></html>`;
  const headLinkReport = attributionLint.auditAttribution({
    content: htmlWithHeadLink,
    filePath: 'index.html',
    cwd: workDir,
    campaignId: 'CMP-01',
    requireUtm: true,
    checkEvents: true,
  });
  assert.equal(headLinkReport.summary.passed, true, JSON.stringify(headLinkReport.utmHygiene.findings));
  assert.equal(headLinkReport.summary.totalLinks, 1);

  // 2. Query strings after URL fragments (`#...`)
  const fragSecrets = makeSyntheticSecrets();
  const fragMd = [
    '# Fragment Query Cases',
    '',
    // Clean external CTA with UTMs BEFORE fragment
    '[Clean Hero](https://thecrewis.here/storyteller?utm_source=github&utm_medium=readme&utm_campaign=storyteller_v01_launch#pricing)',
    // Clean SPA hash route and anchor (no UTMs)
    '[SPA Route](#/pricing)',
    '[Clean Anchor](#overview)',
    // External CTA with UTMs AFTER fragment (must flag utm-after-fragment)
    '[Broken Fragment CTA](https://thecrewis.here/storyteller#pricing?utm_source=github&utm_medium=readme&utm_campaign=storyteller_v01_launch)',
    // External CTA with drifted UTMs + secret AFTER fragment
    `[Drifted Fragment CTA](https://thecrewis.here/go#hero?UTM_Source=GitHub&utm_campaign=wrong_slug&access_token=${fragSecrets.ghp})`,
    // Internal paths & SPA hash routes & anchor polluted AFTER fragment
    '[Internal Frag](/docs#install?utm_source=nav)',
    '[Hash Route Polluted](#/pricing?utm_source=spa_nav)',
    '[Hashbang Polluted](#!/docs?utm_medium=sidebar)',
    '[Anchor Polluted](#pricing?utm_campaign=inline)',
  ].join('\n');

  const fragReport = attributionLint.auditAttribution({
    content: fragMd,
    filePath: 'fragments.md',
    cwd: workDir,
    campaignId: 'CMP-01',
    requireUtm: true,
  });

  assert.equal(fragReport.internalUtmPollution.count, 4, JSON.stringify(fragReport.internalUtmPollution.findings));
  const fragUtmKinds = fragReport.utmHygiene.findings.map((f) => f.kind);
  assert.equal(fragUtmKinds.filter((k) => k === 'utm-after-fragment').length, 2);
  assert.ok(fragUtmKinds.includes('utm-mixed-case-key'));
  assert.ok(fragUtmKinds.includes('utm-missing-required'));
  assert.ok(fragUtmKinds.includes('utm-campaign-mismatch'));
  // Clean hero CTA (line 3) must NOT produce any error
  assert.equal(fragReport.utmHygiene.findings.some((f) => f.line === 3), false);
  // Secret after fragment must be scrubbed
  assert.equal(JSON.stringify(fragReport).includes(fragSecrets.ghp), false);

  // 3. Protocol-relative URLs (`//host/...`)
  assert.equal(attributionLint.classifyHref('//app.thecrewis.here/start'), 'external');
  assert.equal(attributionLint.classifyHref('///local/path'), 'internal');
  assert.equal(attributionLint.classifyHref('//'), 'internal');

  const protoRelMd = [
    '# Protocol-Relative Links',
    '',
    '[Install CLI](//app.thecrewis.here/storyteller?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch)',
    '[![Badge](//img.shields.io/badge/tests-passing-green)](//img.shields.io/badge/tests-passing-green)',
    '[Missing UTM CTA](//app.thecrewis.here/signup)',
    '[Drifted Proto CTA](//app.thecrewis.here/try?UTM_Source=Web&utm_medium=&utm_campaign=wrong)',
  ].join('\n');

  const protoReport = attributionLint.auditAttribution({
    content: protoRelMd,
    filePath: 'proto.md',
    cwd: workDir,
    campaignId: 'CMP-01',
    requireUtm: true,
  });

  assert.equal(protoReport.internalUtmPollution.count, 0);
  assert.equal(protoReport.summary.externalLinks, 4);
  // Line 3 (valid protocol-relative CTA) and line 4 (badge host) must produce zero findings
  assert.equal(protoReport.utmHygiene.findings.some((f) => f.line === 3 || f.line === 4), false);
  // Line 5 (missing UTMs) and line 6 (drifted UTMs) must be flagged
  assert.ok(protoReport.utmHygiene.findings.some((f) => f.line === 5 && f.kind === 'utm-missing-required'));
  assert.ok(protoReport.utmHygiene.findings.some((f) => f.line === 6 && f.kind === 'utm-mixed-case-key'));
  assert.ok(protoReport.utmHygiene.findings.some((f) => f.line === 6 && f.kind === 'utm-empty-value'));
  assert.ok(protoReport.utmHygiene.findings.some((f) => f.line === 6 && f.kind === 'utm-campaign-mismatch'));

  // 4. Multi-level subdomains (valid, port/no-slash query, uppercase host, protocol-relative, utm_ in host/path)
  const subdomainMd = [
    '# Multi-Level Subdomain Links',
    '',
    '[EU Staging](https://docs.v2.eu-west-1.app.thecrewis.here/install?utm_source=docs&utm_medium=nav&utm_campaign=storyteller_v01_launch)',
    '[UK Port Root](https://a.b.c.example.co.uk:8443?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch)',
    '[Upper Host](https://App.US-East.Staging.Example.Co.UK/start?utm_source=web&utm_medium=cta&utm_campaign=storyteller_v01_launch)',
    '[Proto Sub](//cdn.assets.us-west-2.example.co.uk/launch?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch)',
    // Benign non-CTA link whose subdomain/path contains "utm_" must NOT false-positive
    '[Docs Reference](https://utm_tracker.eu.staging.example.com/utm_guide)',
  ].join('\n');

  const subdomainClean = attributionLint.auditAttribution({
    content: subdomainMd,
    filePath: 'subdomains.md',
    cwd: workDir,
    campaignId: 'CMP-01',
  });
  assert.equal(subdomainClean.summary.passed, true, JSON.stringify(subdomainClean.utmHygiene.findings));
  assert.equal(subdomainClean.summary.externalLinks, 5);
  assert.equal(subdomainClean.utmHygiene.linksWithUtm, 4);
  assert.equal(subdomainClean.utmHygiene.warningCount, 0);

  // Multi-level subdomain with drifted UTM & fragment query fails cleanly
  const subdomainBad = attributionLint.auditAttribution({
    content: '[Get Started](https://a.b.c.d.example.co.uk/app#cta?utm_source=web&utm_medium=hero&utm_campaign=wrong)',
    filePath: 'sub-bad.md',
    cwd: workDir,
    campaignId: 'CMP-01',
  });
  assert.equal(subdomainBad.summary.passed, false);
  const subBadKinds = new Set(subdomainBad.utmHygiene.findings.map((f) => f.kind));
  assert.ok(subBadKinds.has('utm-after-fragment'));
  assert.ok(subBadKinds.has('utm-campaign-mismatch'));
});

test('static invariant: engine/attribution-lint.js performs zero network calls and zero child_process spawns', () => {
  const src = fs.readFileSync(ATTRIBUTION_CLI_PATH, 'utf8');
  assert.doesNotMatch(src, /\brequire\(\s*['"](?:node:)?(?:http|https|http2|dgram|tls|child_process)['"]\s*\)/);
  assert.doesNotMatch(src, /\bfetch\s*\(/);
});
