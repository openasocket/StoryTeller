'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const datasets = require('../engine/datasets');
const copySeoLint = require('../engine/copy-seo-lint');
const claimParity = require('../engine/claim-parity');
const { checkCrewStoreJson } = require('../hooks/ledger');
const { MAX_JSONL_BYTES } = require('../hooks/memory');

const REPO_ROOT = path.resolve(__dirname, '..');
const COPY_SEO_CLI = path.join(REPO_ROOT, 'engine', 'copy-seo-lint.js');
const CLAIM_PARITY_CLI = path.join(REPO_ROOT, 'engine', 'claim-parity.js');
const DATASETS_CLI = path.join(REPO_ROOT, 'engine', 'datasets.js');

function makeTempWorkspace(t, prefix = 'storyteller-copy-seo-') {
  const rawRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const root = fs.realpathSync(rawRoot);
  const crewDir = path.join(root, 'crew-config');
  const fixtureDir = path.join(root, 'fixture-repo');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(crewDir, { recursive: true });
  fs.mkdirSync(fixtureDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, crewDir, fixtureDir, binDir };
}

function makeIsolatedEnv(crewDir, extra = {}) {
  const env = {
    CREW_CONFIG_DIR: crewDir,
    HOME: crewDir,
    USERPROFILE: crewDir,
    PATH: extra.PATH !== undefined ? extra.PATH : '',
    ...extra,
  };
  return env;
}

function writeOfflineBundle(crewDir, datasetId, bundleObj, opts = {}) {
  const dsDir = path.join(crewDir, 'datasets', datasetId);
  fs.mkdirSync(dsDir, { recursive: true });
  const bundleFileName = opts.bundleFileName || 'bundle.json';
  const rawBundle = JSON.stringify(bundleObj, null, 2);
  fs.writeFileSync(path.join(dsDir, bundleFileName), rawBundle, 'utf8');
  const sha256 =
    opts.sha256 !== undefined
      ? opts.sha256
      : crypto.createHash('sha256').update(rawBundle, 'utf8').digest('hex');
  const pointer = {
    version: opts.version || bundleObj.version || '1.0.0',
    bundlePath: opts.bundlePath || bundleFileName,
    ...(sha256 !== null ? { sha256 } : {}),
  };
  fs.writeFileSync(path.join(dsDir, 'current.json'), JSON.stringify(pointer, null, 2), 'utf8');
  return { dsDir, sha256 };
}

function writeFileRel(baseDir, relPath, content) {
  const full = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function runNodeCli(scriptPath, args, { cwd, env }) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    env,
    shell: false,
    encoding: 'utf8',
    timeout: 15000,
    windowsHide: true,
  });
}

function makeSyntheticSecrets() {
  return {
    aws: ['AKIA', '1234567890ABCDEF'].join(''),
    ghp: ['ghp_', 'abcdefghijklmnopqrstuvwxyz1234567890'].join(''),
    ant: ['sk-ant-', 'api03-abcdefghijklmnopqrstuvwxyz123456'].join(''),
  };
}

// ============================================================================
// 1. Golden vectors: Readability, passive voice, anti-slop banlist, Clarity/AEO
// ============================================================================

test('golden vector: Flesch-Kincaid grade level, reading ease, and passive-voice ratio', () => {
  const mixedProse = [
    'The cat sat on the mat.',
    'The dog ran fast.',
    'The report was written by the team.',
    'The build was automatically tested today.',
  ].join(' ');

  const metrics = copySeoLint.computeReadability(mixedProse);
  assert.equal(metrics.sentenceCount, 4);
  assert.equal(metrics.wordCount, 23);
  assert.equal(metrics.passiveSentenceCount, 2);
  assert.equal(metrics.passiveVoiceRatio, 0.5);
  assert.equal(metrics.passivePercent, 50);
  assert.ok(metrics.syllableCount >= metrics.wordCount);
  assert.ok(metrics.fleschKincaidGrade >= 0 && metrics.fleschKincaidGrade <= 6);
  assert.ok(metrics.fleschReadingEase >= 60 && metrics.fleschReadingEase <= 100);

  // Simple copy must score easier (lower grade, higher ease) than dense academic prose
  const simple = copySeoLint.computeReadability(
    'Ship fast code. Check every claim. Cut vague fluff. Keep docs short.'
  );
  const dense = copySeoLint.computeReadability(
    'Notwithstanding organizational transformation methodologies, multifaceted architectural consolidation predominantly necessitates extraordinarily comprehensive interdepartmental documentation harmonization.'
  );
  assert.equal(simple.passiveVoiceRatio, 0);
  assert.ok(
    dense.fleschKincaidGrade > simple.fleschKincaidGrade + 8,
    `Expected dense FK grade (${dense.fleschKincaidGrade}) >> simple (${simple.fleschKincaidGrade})`
  );
  assert.ok(
    simple.fleschReadingEase > dense.fleschReadingEase + 40,
    `Expected simple reading ease (${simple.fleschReadingEase}) >> dense (${dense.fleschReadingEase})`
  );

  // Empty prose returns clean zero metrics
  const empty = copySeoLint.computeReadability('   ');
  assert.equal(empty.wordCount, 0);
  assert.equal(empty.sentenceCount, 0);
  assert.equal(empty.fleschKincaidGrade, 0);
  assert.equal(empty.passiveVoiceRatio, 0);
});

test('golden vector: anti-slop banlist hits (fallback core <= 4 KiB and custom offline $CREW_CONFIG_DIR bundle)', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  // Verify built-in fallback core satisfies the <= 4 KiB footprint contract
  const fallbackBytes = Buffer.byteLength(JSON.stringify(datasets.FALLBACK_DATASETS), 'utf8');
  assert.ok(
    fallbackBytes <= datasets.MAX_FALLBACK_CORE_BYTES,
    `Expected fallback core (${fallbackBytes}B) <= ${datasets.MAX_FALLBACK_CORE_BYTES}B`
  );

  const sampleMd = [
    '# StoryTeller Launch Note',
    '',
    'Let us delve into a world-class game-changer that seamlessly ships proof.',
    '',
    '```js',
    '// Code block slop should be masked and ignored:',
    'const ignored = "delve world-class seamlessly paradigm shift";',
    '```',
  ].join('\n');

  // 1. Built-in fallback core when $CREW_CONFIG_DIR/datasets/ is empty
  const fbReport = copySeoLint.auditCopyAndSeo({
    content: sampleMd,
    filePath: 'launch.md',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });

  assert.equal(fbReport.datasets.banlist.source, 'fallback-core');
  assert.equal(fbReport.slop.passed, false);
  const fbPhrases = fbReport.slop.hits.map((h) => h.phrase.toLowerCase());
  assert.deepEqual(fbPhrases, ['delve', 'world-class', 'game-changer', 'seamlessly']);
  // Every hit has exact line/column/span and suggested cut; none from fenced code block (line >= 5)
  for (const hit of fbReport.slop.hits) {
    assert.equal(hit.line, 3);
    assert.ok(hit.column > 0);
    assert.ok(hit.end > hit.start);
    assert.ok(typeof hit.cut === 'string' && hit.cut.length > 0);
  }

  // 2. Custom offline SHA-256-verified dataset under $CREW_CONFIG_DIR/datasets/storyteller-anti-slop-banlist/
  writeOfflineBundle(crewDir, 'storyteller-anti-slop-banlist', {
    version: 'custom-banlist-2026',
    entries: [
      { phrase: 'hyper-scale fabric', category: 'custom-hype', cut: 'name concrete throughput' },
      { phrase: 'frictionless magic', category: 'custom-slop', cut: 'state setup steps' },
    ],
  });

  const customMd = [
    '# Wedge Spec',
    '',
    'Our hyper-scale fabric brings frictionless magic to local pipelines.',
  ].join('\n');

  const customReport = copySeoLint.auditCopyAndSeo({
    content: customMd,
    filePath: 'wedge.md',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });

  assert.equal(customReport.datasets.banlist.source, 'offline-bundle');
  assert.equal(customReport.datasets.banlist.version, 'custom-banlist-2026');
  assert.equal(customReport.slop.hitCount, 2);
  assert.deepEqual(
    customReport.slop.hits.map((h) => ({ phrase: h.phrase, category: h.category, cut: h.cut })),
    [
      { phrase: 'hyper-scale fabric', category: 'custom-hype', cut: 'name concrete throughput' },
      { phrase: 'frictionless magic', category: 'custom-slop', cut: 'state setup steps' },
    ]
  );

  // 3. Tampered SHA-256 checksum fails closed
  writeOfflineBundle(
    crewDir,
    'storyteller-anti-slop-banlist',
    { version: 'tampered', entries: [{ phrase: 'delve', category: 'ai-slop', cut: 'cut' }] },
    { sha256: '0'.repeat(64) }
  );
  assert.throws(
    () => datasets.loadOfflineDataset('storyteller-anti-slop-banlist', { env, useCrewCli: false }),
    /SHA-256 verification failed/
  );
});

test('golden vector: 5-second clarity and AEO extractability scoring (sharp hero vs bloated feature-soup hero)', () => {
  const ledger = {
    positioningThesis:
      'StoryTeller replaces generic AI copywriting with proof-backed ICP wedges and deterministic audits.',
    icpSegments: [{ id: 'ICP-01', segment: 'Developer tools founders' }],
  };
  const pkg = {
    name: 'storyteller',
    description: 'Deterministic proof-backed marketing audits for developer tools founders.',
  };

  const sharpHeroMd = [
    '# StoryTeller Proof-Backed Marketing Audits',
    '',
    'StoryTeller is a deterministic linter for developer tools founders that replaces generic copywriting with proof-backed ICP wedges.',
    '',
    '## How does StoryTeller verify claims against shipped code?',
    '',
    'It checks every claim file path locally with zero network calls.',
    '',
    '## Why replace feature lists with a single ICP wedge?',
    '',
    'Buyers decide in five seconds whether the contrast fits their workflow.',
  ].join('\n');

  const bloatedHeroMd = [
    '# The Complete Enterprise Multi-Channel Omnichannel Marketing Orchestration Suite For Modern Digital Transformation Teams Everywhere',
    '',
    'Built from the ground up with dozens of configurable modules, dashboards, workflows, widgets, templates, pipelines, connectors, extensions, webhooks, macros, presets, and toggles designed to support every possible department across global organizations of every size and vertical.',
    '',
    '- Real-time dashboard builder',
    '- Drag-and-drop widget studio',
    '- Multi-tenant role hierarchy',
    '- Custom theme token editor',
    '- Automated webhook dispatcher',
    '- Scheduled CSV export engine',
    '',
    '## Platform Capabilities',
    '',
    'Lots of knobs and settings.',
    '',
    '## Architecture Overview',
    '',
    'Modular components.',
  ].join('\n');

  const sharp = copySeoLint.scoreClarityAndAeo(sharpHeroMd, 'markdown', { ledger, pkg });
  const bloated = copySeoLint.scoreClarityAndAeo(bloatedHeroMd, 'markdown', { ledger, pkg });

  // Sharp hero passes 5-second budget, contrast, entity consistency, and AEO extractability
  assert.equal(sharp.withinFiveSecondBudget, true);
  assert.ok(sharp.openingFoldWords <= sharp.budget.maxOpeningFoldWords);
  assert.ok(sharp.readingSeconds <= sharp.budget.maxReadingSeconds);
  assert.equal(sharp.featureSoupDetected, false);
  assert.equal(sharp.bulletsBeforeContrast, 0);
  assert.equal(sharp.hasValueContrast, true);
  assert.equal(sharp.entityConsistency.source, 'ledger+package');
  assert.ok(sharp.entityConsistency.ratio >= 0.25);
  assert.equal(sharp.aeo.hasCanonicalDefinition, true);
  assert.equal(sharp.aeo.buyerQuestionH2Count, 2);
  assert.equal(sharp.aeo.buyerQuestionH2Density, 1);
  assert.equal(sharp.passed, true);
  assert.ok(sharp.clarityScore >= 95, `Expected sharp clarityScore >= 95, got ${sharp.clarityScore}`);
  assert.ok(sharp.aeoScore >= 95, `Expected sharp aeoScore >= 95, got ${sharp.aeoScore}`);

  // Bloated feature-soup hero fails clarity budget and feature-soup detection
  assert.equal(bloated.withinFiveSecondBudget, false);
  assert.ok(bloated.openingFoldWords > bloated.budget.maxOpeningFoldWords);
  assert.equal(bloated.featureSoupDetected, true);
  assert.equal(bloated.bulletsBeforeContrast, 6);
  assert.equal(bloated.hasValueContrast, false);
  assert.equal(bloated.aeo.hasCanonicalDefinition, false);
  assert.equal(bloated.aeo.buyerQuestionH2Count, 0);
  assert.equal(bloated.passed, false);
  assert.ok(bloated.clarityScore < sharp.clarityScore - 40);
  assert.ok(bloated.aeoScore < sharp.aeoScore - 40);
  assert.ok(bloated.overallScore < sharp.overallScore - 40);
  assert.ok(bloated.recommendations.length >= 4);
});

// ============================================================================
// 2. INV-DC-10 regulated enclave check
// ============================================================================

test('INV-DC-10 regulated enclave check flags certification claims and stays quiet on approved phrasing', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  const prohibitedCopy = [
    '# Enclave Readiness Brief',
    '',
    'Our scanner makes your stack CMMC Level 2 certified and HIPAA certified out of the box.',
  ].join('\n');

  const approvedCopy = [
    '# Enclave Readiness Brief',
    '',
    'Our scanner produces Control Readiness & Pre-Assessment Evidence artifacts for local review.',
  ].join('\n');

  // Regulated mode triggered via .storyteller.json enclave (`cmmc`)
  const flaggedFromLedger = copySeoLint.auditCopyAndSeo({
    content: prohibitedCopy,
    filePath: 'brief.md',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: { enclave: 'cmmc' },
    pkg: null,
  });
  assert.equal(flaggedFromLedger.enclave, 'cmmc');
  assert.equal(flaggedFromLedger.regulatedCopyLock.enforced, true);
  assert.equal(flaggedFromLedger.regulatedCopyLock.passed, false);
  assert.equal(flaggedFromLedger.summary.passed, false);
  assert.ok(flaggedFromLedger.regulatedCopyLock.violations.length >= 2);
  for (const v of flaggedFromLedger.regulatedCopyLock.violations) {
    assert.equal(v.rule, 'INV-DC-10');
    assert.equal(v.recommendation, 'Control Readiness & Pre-Assessment Evidence');
  }

  // Approved phrasing in regulated mode stays completely quiet
  const cleanRegulated = copySeoLint.auditCopyAndSeo({
    content: approvedCopy,
    filePath: 'brief.md',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: { enclave: 'hipaa' },
    pkg: null,
  });
  assert.equal(cleanRegulated.regulatedCopyLock.enforced, true);
  assert.equal(cleanRegulated.regulatedCopyLock.passed, true);
  assert.equal(cleanRegulated.regulatedCopyLock.violations.length, 0);

  // Explicit --enclave boolean flag enforces INV-DC-10 even when ledger is commercial
  const flaggedByFlag = copySeoLint.auditCopyAndSeo({
    content: prohibitedCopy,
    filePath: 'brief.md',
    cwd: fixtureDir,
    env,
    enclave: true,
    noFoundry: true,
    ledger: { enclave: 'commercial' },
    pkg: null,
  });
  assert.equal(flaggedByFlag.regulatedCopyLock.enforced, true);
  assert.equal(flaggedByFlag.regulatedCopyLock.passed, false);

  // Defense-in-depth: zero-width / JSON-escape obfuscated certification claim is still caught
  const obfuscated = copySeoLint.checkRegulatedCopyLockContent('C\\u004dMC certified toolchain', {
    enclave: 'cmmc',
  });
  assert.equal(obfuscated.passed, false);
  assert.ok(obfuscated.violations.length >= 1);

  // Commercial mode does not enforce INV-DC-10 lock
  const commercial = copySeoLint.auditCopyAndSeo({
    content: prohibitedCopy,
    filePath: 'brief.md',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: { enclave: 'commercial' },
    pkg: null,
  });
  assert.equal(commercial.regulatedCopyLock.enforced, false);
  assert.equal(commercial.regulatedCopyLock.passed, true);
});

// ============================================================================
// 3. HTML OpenGraph/Twitter, JSON-LD Schema.org, Headings, Relative Broken Links
// ============================================================================

test('HTML OpenGraph + Twitter card pass/fail validation and JSON-LD validation against mock schema-org-vocab bundle', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  // Install a custom offline schema-org-vocab bundle with a custom type
  writeOfflineBundle(crewDir, 'schema-org-vocab', {
    version: 'mock-schema-org-2026',
    validContexts: ['https://schema.org', 'http://schema.org'],
    types: {
      StoryTellerAuditTool: {
        required: ['name', 'auditSpec'],
        recommended: ['url', 'softwareVersion'],
      },
      WebPage: {
        required: ['name', 'url'],
        recommended: ['description'],
      },
    },
  });

  const validHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta property="og:title" content="StoryTeller Audit Engine">
  <meta property="og:description" content="Deterministic local copy and SEO linter.">
  <meta property="og:image" content="https://example.org/og.png">
  <meta property="og:url" content="https://example.org/storyteller">
  <meta property="og:type" content="website">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="StoryTeller Audit Engine">
  <meta name="twitter:description" content="Deterministic local copy and SEO linter.">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "StoryTellerAuditTool",
    "name": "StoryTeller Copy SEO Lint",
    "auditSpec": "INV-DC-10",
    "url": "https://example.org/storyteller",
    "softwareVersion": "0.1.8"
  }
  </script>
</head>
<body>
  <h1>StoryTeller Copy Audit</h1>
  <p>StoryTeller is a local linter that replaces manual SEO checklists with deterministic JSON output.</p>
  <h2>How does offline validation work?</h2>
  <p>It reads SHA-256 verified bundles from CREW_CONFIG_DIR.</p>
</body>
</html>`;

  const passReport = copySeoLint.auditCopyAndSeo({
    content: validHtml,
    filePath: 'landing.html',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });

  assert.equal(passReport.format, 'html');
  assert.equal(passReport.datasets.schemaOrg.source, 'offline-bundle');
  assert.equal(passReport.datasets.schemaOrg.version, 'mock-schema-org-2026');
  assert.equal(passReport.socialMeta.applicable, true);
  assert.equal(passReport.socialMeta.passed, true);
  assert.deepEqual(passReport.socialMeta.openGraph.missing, []);
  assert.deepEqual(passReport.socialMeta.twitterCard.missing, []);
  assert.equal(passReport.jsonLd.blocksFound, 1);
  assert.equal(passReport.jsonLd.validBlocks, 1);
  assert.equal(passReport.jsonLd.passed, true);
  assert.equal(passReport.jsonLd.errors.length, 0);
  assert.equal(passReport.jsonLd.warnings.length, 0);
  assert.equal(passReport.summary.passed, true);

  const failingHtml = `<!doctype html>
<html lang="en">
<head>
  <meta property="og:title" content="Incomplete Page">
  <meta name="twitter:card" content="unsupported_card_type">
  <meta name="twitter:title" content="Incomplete Page">
  <script type="application/ld+json">{ bad json</script>
  <script type="application/ld+json">
  {
    "@context": "https://invalid-vocab.example",
    "@type": "StoryTellerAuditTool",
    "name": "Missing Audit Spec"
  }
  </script>
</head>
<body>
  <h1>Broken Landing</h1>
  <h3>Skipped H2 Heading</h3>
</body>
</html>`;

  const failReport = copySeoLint.auditCopyAndSeo({
    content: failingHtml,
    filePath: 'broken.html',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });

  assert.equal(failReport.socialMeta.passed, false);
  assert.deepEqual(failReport.socialMeta.openGraph.missing, [
    'og:description',
    'og:image',
    'og:url',
    'og:type',
  ]);
  assert.deepEqual(failReport.socialMeta.twitterCard.missing, ['twitter:description']);
  assert.ok(
    failReport.socialMeta.twitterCard.warnings.some((w) => w.includes('unsupported_card_type'))
  );

  assert.equal(failReport.jsonLd.blocksFound, 2);
  assert.equal(failReport.jsonLd.validBlocks, 0);
  assert.equal(failReport.jsonLd.invalidBlocks, 2);
  assert.equal(failReport.jsonLd.passed, false);
  const errorKinds = new Set(failReport.jsonLd.errors.map((e) => e.kind));
  assert.ok(errorKinds.has('syntax'));
  assert.ok(errorKinds.has('context'));
  assert.ok(errorKinds.has('missing-required'));
  assert.ok(
    failReport.jsonLd.errors.some(
      (e) => e.kind === 'missing-required' && e.type === 'StoryTellerAuditTool' && e.property === 'auditSpec'
    )
  );
  assert.ok(
    failReport.jsonLd.warnings.some(
      (w) => w.kind === 'missing-recommended' && w.property === 'url'
    )
  );

  assert.equal(failReport.headings.passed, false);
  assert.equal(failReport.headings.skippedLevels.length, 1);
  assert.deepEqual(
    { from: failReport.headings.skippedLevels[0].fromLevel, to: failReport.headings.skippedLevels[0].toLevel },
    { from: 1, to: 3 }
  );
  assert.equal(failReport.summary.passed, false);
});

test('heading hierarchy audit and relative file/#anchor broken-link detection (zero network)', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  writeFileRel(
    fixtureDir,
    'docs/guide.md',
    ['# Setup Guide', '', '## Local Verification', '', 'Run tests offline.'].join('\n')
  );

  const goodPath = writeFileRel(
    fixtureDir,
    'docs/good.md',
    [
      '# Good Doc',
      '',
      'See [Setup](./guide.md#local-verification) and [Details](#details) or [External](https://example.invalid/not-fetched).',
      '',
      '## Details',
      '',
      'All relative links resolve cleanly.',
    ].join('\n')
  );

  const goodAudit = copySeoLint.auditFile(goodPath, {
    cwd: fixtureDir,
    rootDir: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });
  assert.equal(goodAudit.full.headings.passed, true);
  assert.equal(goodAudit.full.links.passed, true);
  assert.equal(goodAudit.full.links.checkedCount, 2); // External HTTPS link ignored offline
  assert.equal(goodAudit.full.links.brokenCount, 0);
  assert.equal(goodAudit.full.links.lychee.used, false);

  const badPath = writeFileRel(
    fixtureDir,
    'docs/bad.md',
    [
      '# Primary Title',
      '',
      '### Skipped Level H3',
      '',
      '## ',
      '',
      '# Second H1 Title',
      '',
      '- [Missing file](./does-not-exist.md)',
      '- [Bad remote anchor](./guide.md#ghost-section)',
      '- [Bad local anchor](#nonexistent-anchor)',
      '- [Escaping root](../../outside-secret.md)',
    ].join('\n')
  );

  const badAudit = copySeoLint.auditFile(badPath, {
    cwd: fixtureDir,
    rootDir: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });

  // Heading hierarchy issues: multiple-h1, skipped-level (H1 -> H3), empty-heading
  assert.equal(badAudit.full.headings.passed, false);
  assert.equal(badAudit.full.headings.h1Count, 2);
  const headingKinds = new Set(badAudit.full.headings.issues.map((i) => i.kind));
  assert.ok(headingKinds.has('multiple-h1'));
  assert.ok(headingKinds.has('skipped-level'));
  assert.ok(headingKinds.has('empty-heading'));

  // Broken local links
  assert.equal(badAudit.full.links.passed, false);
  assert.equal(badAudit.full.links.brokenCount, 4);
  const brokenByHref = new Map(badAudit.full.links.brokenLinks.map((b) => [b.href, b.kind]));
  assert.equal(brokenByHref.get('./does-not-exist.md'), 'missing-file');
  assert.equal(brokenByHref.get('./guide.md#ghost-section'), 'missing-anchor');
  assert.equal(brokenByHref.get('#nonexistent-anchor'), 'missing-anchor');
  assert.equal(brokenByHref.get('../../outside-secret.md'), 'path-traversal-rejected');
});

// ============================================================================
// 4. engine/claim-parity.js (Gate 2 Proof-Backed)
// ============================================================================

test('claim-parity verifies live shippedEvidence files pass and detects missing evidence + unverified active-campaign claims', (t) => {
  const { fixtureDir } = makeTempWorkspace(t);

  writeFileRel(fixtureDir, 'src/auditor.js', 'module.exports = { ok: true };\n');
  writeFileRel(fixtureDir, 'docs/benchmark.md', '# Benchmark\nVerified locally.\n');

  // 1. Healthy ledger + backed copy (inline CLM-01 and footnote citation) -> claimParityRatio === 1
  const cleanLedger = {
    persona: 'nora',
    enclave: 'commercial',
    claimsRegistry: [
      {
        id: 'CLM-01',
        claim: 'Audits run locally with reproducible benchmark artifact',
        shippedEvidence: 'src/auditor.js + docs/benchmark.md',
        verified: true,
      },
    ],
    campaigns: [{ id: 'CMP-01', status: 'active', claimIds: ['CLM-01'] }],
  };
  writeFileRel(fixtureDir, '.storyteller.json', JSON.stringify(cleanLedger, null, 2));
  writeFileRel(
    fixtureDir,
    'README.md',
    [
      '# Auditor',
      '',
      'Runs 3x faster than manual review (CLM-01).',
      'Keeps 100% deterministic output across runs[^b1].',
      '',
      '[^b1]: Backed by CLM-01 in .storyteller.json',
    ].join('\n')
  );

  const cleanRes = claimParity.verifyClaimParityFiles({
    cwd: fixtureDir,
    repoRoot: fixtureDir,
    target: 'README.md',
  });
  assert.equal(cleanRes.full.summary.passed, true);
  assert.equal(cleanRes.full.claimParityRatio, 1);
  assert.equal(cleanRes.full.claimsRegistry.liveVerifiedCount, 1);
  assert.equal(cleanRes.full.staleEvidence.length, 0);
  assert.equal(cleanRes.full.campaignGateIssues.length, 0);
  assert.equal(cleanRes.full.unbackedAssertions.length, 0);
  assert.equal(cleanRes.full.copyAudit.backedCount, 2);
  assert.equal(cleanRes.full.rainmakerInboxProposals.length, 0);

  // 2. Broken/missing shippedEvidence + unverified active-campaign claim
  const staleLedger = {
    persona: 'nate',
    enclave: 'commercial',
    claimsRegistry: [
      {
        id: 'CLM-01',
        claim: 'Live shipped proof',
        shippedEvidence: 'src/auditor.js',
        verified: true,
      },
      {
        id: 'CLM-02',
        claim: 'Deleted artifact proof',
        shippedEvidence: 'src/deleted-module.js',
        verified: true,
      },
      {
        id: 'CLM-03',
        claim: 'Unverified claim referenced by live campaign',
        shippedEvidence: 'docs/benchmark.md',
        verified: false,
      },
    ],
    campaigns: [
      { id: 'CMP-LIVE', status: 'launched', claimIds: ['CLM-02', 'CLM-03', 'CLM-99'] },
    ],
  };
  writeFileRel(fixtureDir, '.storyteller.json', JSON.stringify(staleLedger, null, 2));

  const staleRes = claimParity.verifyClaimParityFiles({
    cwd: fixtureDir,
    repoRoot: fixtureDir,
    target: 'README.md',
  });

  assert.equal(staleRes.full.summary.passed, false);
  assert.equal(staleRes.full.claimsRegistry.liveVerifiedCount, 1);
  assert.equal(staleRes.full.staleEvidence.length, 1);
  assert.equal(staleRes.full.staleEvidence[0].claimId, 'CLM-02');
  assert.equal(staleRes.full.staleEvidence[0].reason, 'missing-artifact');
  assert.equal(staleRes.full.staleEvidence[0].referencedByActiveCampaign, true);

  const gateReasons = new Set(staleRes.full.campaignGateIssues.map((i) => i.reason));
  assert.ok(gateReasons.has('stale-evidence-in-active-campaign'));
  assert.ok(gateReasons.has('unverified-claim-in-active-campaign'));
  assert.ok(gateReasons.has('missing-claim-id'));
  assert.ok(staleRes.full.claimParityRatio < 1);
});

test('claim-parity flags vaporware assertions and emits censored < 4096-byte LF-only rainmakerInboxProposals without mutating .rainmaker-inbox.jsonl', (t) => {
  const { fixtureDir } = makeTempWorkspace(t);
  const secrets = makeSyntheticSecrets();

  writeFileRel(fixtureDir, 'src/core.js', 'module.exports = {};\n');
  writeFileRel(
    fixtureDir,
    '.storyteller.json',
    JSON.stringify(
      {
        persona: 'nate',
        enclave: 'commercial',
        claimsRegistry: [
          {
            id: 'CLM-01',
            claim: 'Core module exists',
            shippedEvidence: 'src/core.js',
            verified: true,
          },
        ],
      },
      null,
      2
    )
  );

  // Pre-seed .rainmaker-inbox.jsonl to prove read-only verifier never mutates it
  const inboxPath = path.join(fixtureDir, '.rainmaker-inbox.jsonl');
  const sentinelInbox = '{"id":"existing-01","status":"pending"}\n';
  fs.writeFileSync(inboxPath, sentinelInbox, 'utf8');

  const vaporwareMd = [
    '# Launch Draft',
    '',
    'See Issue #1 for rollout notes.',
    `We are the #1 platform with 10x faster builds, 99.9% uptime, zero-latency sync, and guaranteed wins.`,
    `Internal draft leak https://internal.corp.example/secret email ops@corp.example IP 10.1.2.3 token ${secrets.ghp}.`,
  ].join('\n');
  writeFileRel(fixtureDir, 'LAUNCH.md', vaporwareMd);

  const res = claimParity.verifyClaimParityFiles({
    cwd: fixtureDir,
    repoRoot: fixtureDir,
    target: 'LAUNCH.md',
  });

  assert.equal(res.full.summary.passed, false);
  assert.equal(res.full.readOnly, true);

  const categories = new Set(res.full.unbackedAssertions.map((a) => a.category));
  assert.ok(categories.has('multiplier'), 'Expected 10x multiplier flagged');
  assert.ok(categories.has('percentage'), 'Expected 99.9% percentage flagged');
  assert.ok(categories.has('superlative'), 'Expected #1 superlative flagged');
  assert.ok(categories.has('benchmark'), 'Expected zero-latency benchmark flagged');
  assert.ok(categories.has('guarantee'), 'Expected guaranteed claim flagged');

  // Benign "Issue #1" on line 3 MUST NOT be flagged as a superlative
  assert.equal(
    res.full.unbackedAssertions.some((a) => a.line === 3 && a.match === '#1'),
    false,
    'Benign "Issue #1" should not be flagged as unbacked #1 ranking'
  );

  // Proposals: read-only, censored, strict LF-only, strictly < 4096 bytes per JSONL line
  assert.ok(res.full.rainmakerInboxProposals.length >= 4);
  assert.equal(res.full.rainmakerInboxMeta.readOnly, true);
  assert.equal(res.full.rainmakerInboxMeta.mutated, false);
  assert.equal(res.full.rainmakerInboxMeta.lfOnly, true);
  assert.ok(res.full.rainmakerInboxMeta.maxLineBytes < MAX_JSONL_BYTES);

  const jsonl = claimParity.formatRainmakerInboxJsonl(res.full.rainmakerInboxProposals);
  assert.equal(jsonl.includes('\r'), false, 'JSONL proposals must be strict LF-only');
  for (const line of jsonl.split('\n').filter(Boolean)) {
    const bytes = Buffer.byteLength(`${line}\n`, 'utf8');
    assert.ok(bytes < MAX_JSONL_BYTES, `Expected proposal line (${bytes}B) < ${MAX_JSONL_BYTES}B`);
    assert.equal(checkCrewStoreJson(`${line}\n`, '.rainmaker-inbox.jsonl'), null);
    assert.equal(line.includes(secrets.ghp), false);
    assert.equal(line.includes('internal.corp.example'), false);
    assert.equal(line.includes('ops@corp.example'), false);
    assert.equal(line.includes('10.1.2.3'), false);
  }

  // .rainmaker-inbox.jsonl MUST remain byte-for-byte untouched
  assert.equal(fs.readFileSync(inboxPath, 'utf8'), sentinelInbox);

  // Regulated enclave respects Compliance Compartment Wall (blocks commercial inbox proposals)
  const regRes = claimParity.verifyClaimParityFiles({
    cwd: fixtureDir,
    repoRoot: fixtureDir,
    target: 'LAUNCH.md',
    enclave: 'cmmc',
  });
  assert.equal(regRes.full.rainmakerInboxMeta.compartmentBlocked, true);
  assert.equal(regRes.full.rainmakerInboxProposals.length, 0);
  assert.equal(fs.readFileSync(inboxPath, 'utf8'), sentinelInbox);
});

// ============================================================================
// 5. Crew Foundry mock binary invocation AND pure-JS fallback
// ============================================================================

test('Crew Foundry copy_readability_slop_lint mock binary invocation via temp PATH shim and graceful pure-JS fallback', (t) => {
  const { crewDir, fixtureDir, binDir } = makeTempWorkspace(t);

  const sampleMd = [
    '# Deterministic Copy',
    '',
    'StoryTeller audits docs locally instead of relying on guesswork.',
  ].join('\n');

  // 1. Pure-JS fallback when `crew` is absent from PATH
  const noCrewEnv = makeIsolatedEnv(crewDir, { PATH: '' });
  const fallbackReport = copySeoLint.auditCopyAndSeo({
    content: sampleMd,
    filePath: 'doc.md',
    cwd: fixtureDir,
    env: noCrewEnv,
    ledger: null,
    pkg: null,
  });
  assert.equal(fallbackReport.foundry.used, false);
  assert.equal(fallbackReport.foundry.mode, 'local-fallback');
  assert.equal(fallbackReport.foundry.reason, 'crew-not-on-path');
  assert.ok(fallbackReport.readability.wordCount > 0);

  // 2. Mock `crew` binary shim on temp PATH (POSIX executable Node script)
  if (process.platform === 'win32') {
    return;
  }

  const probePath = path.join(fixtureDir, 'foundry-probe.json');
  const shimPath = path.join(binDir, 'crew');
  const shimSource = [
    `#!${process.execPath}`,
    `'use strict';`,
    `const fs = require('fs');`,
    `const args = process.argv.slice(2);`,
    `if (args[0] === 'tool' && args[1] === 'run' && args[2] === 'copy_readability_slop_lint') {`,
    `  const idx = args.indexOf('--input-json');`,
    `  const parsedIn = idx !== -1 ? JSON.parse(args[idx + 1]) : null;`,
    `  fs.writeFileSync(${JSON.stringify(probePath)}, JSON.stringify({`,
    `    args: args.slice(0, 4),`,
    `    inputFormat: parsedIn && parsedIn.format,`,
    `    inputEnclave: parsedIn && parsedIn.enclave,`,
    `    nodeOptionsPresent: Object.prototype.hasOwnProperty.call(process.env, 'NODE_OPTIONS'),`,
    `    dyldPresent: Object.prototype.hasOwnProperty.call(process.env, 'DYLD_INSERT_LIBRARIES'),`,
    `    anthropicKeyPresent: Object.prototype.hasOwnProperty.call(process.env, 'ANTHROPIC_API_KEY'),`,
    `    githubTokenPresent: Object.prototype.hasOwnProperty.call(process.env, 'GITHUB_TOKEN'),`,
    `    awsSecretPresent: Object.prototype.hasOwnProperty.call(process.env, 'AWS_SECRET_ACCESS_KEY'),`,
    `    httpProxyPresent: Object.prototype.hasOwnProperty.call(process.env, 'HTTP_PROXY'),`,
    `    crewEnclave: process.env.CREW_ENCLAVE || null,`,
    `  }));`,
    `  process.stdout.write(JSON.stringify({`,
    `    result: {`,
    `      metrics: {`,
    `        flesch_kincaid_grade: 6.75,`,
    `        flesch_reading_ease: 71.25,`,
    `        passive_voice_ratio: 0.125,`,
    `        word_count: 80,`,
    `        sentence_count: 8,`,
    `        syllable_count: 120`,
    `      },`,
    `      slop_hits: [`,
    `        { phrase: 'delve', category: 'ai-slop', cut: 'inspect', start: 99, end: 104, line: 2, column: 5 },`,
    `        { phrase: 'foundry-buzzword', category: 'foundry-slop', cut: 'state shipped delta', start: 0, end: 16, line: 1, column: 1 }`,
    `      ]`,
    `    }`,
    `  }));`,
    `  process.exit(0);`,
    `}`,
    `process.exit(1);`,
    '',
  ].join('\n');
  fs.writeFileSync(shimPath, shimSource, { mode: 0o755 });

  const foundryEnv = makeIsolatedEnv(crewDir, {
    PATH: binDir,
    NODE_OPTIONS: '--require /should/be/scrubbed.js',
    DYLD_INSERT_LIBRARIES: '/should/be/scrubbed.dylib',
    ANTHROPIC_API_KEY: 'sk-ant-should-never-leak-to-child-1234567890',
    GITHUB_TOKEN: 'ghp_shouldNeverLeakToChild1234567890abcd',
    AWS_SECRET_ACCESS_KEY: 'super-secret-aws-key-value-should-not-leak',
    HTTP_PROXY: 'http://127.0.0.1:8888',
  });

  const foundryReport = copySeoLint.auditCopyAndSeo({
    content: `${sampleMd}\nWe delve into shipped workflows.\n`,
    filePath: 'doc.md',
    cwd: fixtureDir,
    env: foundryEnv,
    enclave: true,
    ledger: null,
    pkg: null,
  });

  assert.equal(foundryReport.foundry.used, true);
  assert.equal(foundryReport.foundry.mode, 'crew-foundry');
  assert.equal(foundryReport.foundry.reason, 'ok');
  assert.equal(foundryReport.readability.fleschKincaidGrade, 6.75);
  assert.equal(foundryReport.readability.fleschReadingEase, 71.25);
  assert.equal(foundryReport.readability.passiveVoiceRatio, 0.125);
  assert.equal(foundryReport.readability.passivePercent, 12.5);
  // Derived readability fields must stay in sync with Foundry count overrides
  assert.equal(foundryReport.readability.wordCount, 80);
  assert.equal(foundryReport.readability.sentenceCount, 8);
  assert.equal(foundryReport.readability.wordsPerSentence, 10);
  assert.equal(foundryReport.readability.syllablesPerWord, 1.5);
  assert.equal(foundryReport.readability.passiveSentenceCount, 1);
  // Shared phrase ("delve") must NOT be double-counted across masked vs prose offset spaces
  const delveHits = foundryReport.slop.hits.filter((h) => h.phrase.toLowerCase() === 'delve');
  assert.equal(delveHits.length, 1, 'Shared Foundry/local slop hit must not be double-counted');
  assert.notEqual(delveHits[0].source, 'crew-foundry', 'Local banlist hit should be retained without Foundry duplicate');
  assert.ok(
    foundryReport.slop.hits.some(
      (h) => h.phrase === 'foundry-buzzword' && h.source === 'crew-foundry'
    )
  );

  // Verify child process env scrubbing & enclave flags reached the shim
  const probe = JSON.parse(fs.readFileSync(probePath, 'utf8'));
  assert.deepEqual(probe.args, ['tool', 'run', 'copy_readability_slop_lint', '--input-json']);
  assert.equal(probe.inputFormat, 'markdown');
  assert.equal(probe.inputEnclave, true);
  assert.equal(probe.nodeOptionsPresent, false, 'NODE_OPTIONS must be scrubbed from child env');
  assert.equal(probe.dyldPresent, false, 'DYLD_* must be scrubbed from child env');
  assert.equal(probe.anthropicKeyPresent, false, 'ANTHROPIC_API_KEY must be scrubbed from child env');
  assert.equal(probe.githubTokenPresent, false, 'GITHUB_TOKEN must be scrubbed from child env');
  assert.equal(probe.awsSecretPresent, false, 'AWS_SECRET_ACCESS_KEY must be scrubbed from child env');
  assert.equal(probe.httpProxyPresent, false, 'HTTP_PROXY must be scrubbed from child env');
  assert.equal(probe.crewEnclave, '1');

  // 3. Explicit --no-foundry disables Foundry even when `crew` is on PATH
  const disabledReport = copySeoLint.auditCopyAndSeo({
    content: sampleMd,
    filePath: 'doc.md',
    cwd: fixtureDir,
    env: foundryEnv,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });
  assert.equal(disabledReport.foundry.used, false);
  assert.equal(disabledReport.foundry.mode, 'local-fallback');
  assert.equal(disabledReport.foundry.reason, 'disabled-by-flag');
});

// ============================================================================
// 6. Security & budget invariants (symlinks, traversal, 8 KiB cap, --out, secrets)
// ============================================================================

test('security: symlinks and ".." path traversal are rejected fail-closed across datasets, copy-seo-lint, and claim-parity', (t) => {
  const { root, crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  const outsideFile = path.join(root, 'outside.md');
  fs.writeFileSync(outsideFile, '# Outside Secret\n', 'utf8');
  const realTarget = writeFileRel(fixtureDir, 'real.md', '# Real Doc\n\nClean copy.\n');

  // 1. Symlinked audit target rejected fail-closed
  const symTarget = path.join(fixtureDir, 'symlink-target.md');
  fs.symlinkSync(realTarget, symTarget);

  assert.throws(
    () => copySeoLint.auditFile('symlink-target.md', { cwd: fixtureDir, env, noFoundry: true }),
    /Refusing symlink/i
  );
  assert.throws(
    () => claimParity.verifyClaimParityFiles({ cwd: fixtureDir, target: 'symlink-target.md' }),
    /Refusing symlink/i
  );

  // 2. Symlinked offline dataset file rejected fail-closed
  const dsDir = path.join(crewDir, 'datasets', 'storyteller-anti-slop-banlist');
  fs.mkdirSync(dsDir, { recursive: true });
  const externalJson = path.join(root, 'ext-banlist.json');
  fs.writeFileSync(externalJson, JSON.stringify({ entries: [] }), 'utf8');
  fs.symlinkSync(externalJson, path.join(dsDir, 'current.json'));

  assert.throws(
    () => datasets.loadOfflineDataset('storyteller-anti-slop-banlist', { env, useCrewCli: false }),
    /Refusing symlink/i
  );
  fs.unlinkSync(path.join(dsDir, 'current.json'));

  // 3. Path traversal ("..") blocked in dataset ID, dataset current.json bundlePath, and CLI targets/ledgers
  assert.throws(
    () => datasets.validateDatasetId('../escape'),
    /path traversal|Invalid dataset id/i
  );
  fs.writeFileSync(
    path.join(dsDir, 'current.json'),
    JSON.stringify({ bundlePath: '../../outside.md' }),
    'utf8'
  );
  assert.throws(
    () => datasets.loadOfflineDataset('storyteller-anti-slop-banlist', { env, useCrewCli: false }),
    /path traversal|escapes dataset root/i
  );
  fs.rmSync(dsDir, { recursive: true, force: true });

  assert.throws(
    () => copySeoLint.auditFile('../outside.md', { cwd: fixtureDir, env, noFoundry: true }),
    /path traversal/i
  );
  assert.throws(
    () => claimParity.verifyClaimParityFiles({ cwd: fixtureDir, target: '../outside.md' }),
    /path traversal/i
  );
  assert.throws(
    () => claimParity.verifyClaimParityFiles({ cwd: fixtureDir, ledger: '../outside.md' }),
    /path traversal/i
  );

  // 4. Symlinked & traversal shippedEvidence in .storyteller.json flagged cleanly (never followed)
  const symEvidence = path.join(fixtureDir, 'src', 'linked-proof.js');
  fs.mkdirSync(path.dirname(symEvidence), { recursive: true });
  fs.symlinkSync(outsideFile, symEvidence);

  const advLedger = {
    enclave: 'commercial',
    claimsRegistry: [
      { id: 'CLM-SYM', claim: 'Symlink proof', shippedEvidence: 'src/linked-proof.js', verified: true },
      { id: 'CLM-TRAV', claim: 'Traversal proof', shippedEvidence: '../../outside.md', verified: true },
      { id: 'CLM-ABS', claim: 'Absolute proof', shippedEvidence: '/etc/passwd', verified: true },
    ],
  };
  writeFileRel(fixtureDir, '.storyteller.json', JSON.stringify(advLedger, null, 2));

  const advRes = claimParity.verifyClaimParityFiles({
    cwd: fixtureDir,
    repoRoot: fixtureDir,
    target: 'real.md',
  });
  const reasonByClaim = new Map(advRes.full.staleEvidence.map((s) => [s.claimId, s.reason]));
  assert.equal(reasonByClaim.get('CLM-SYM'), 'symlink-rejected');
  assert.equal(reasonByClaim.get('CLM-TRAV'), 'path-traversal-rejected');
  assert.equal(reasonByClaim.get('CLM-ABS'), 'absolute-path-rejected');

  // 5. Protected Crew stores and symlinked --out paths are refused for --out writes
  const symOut = path.join(fixtureDir, 'out-link.json');
  fs.symlinkSync(outsideFile, symOut);
  assert.throws(
    () =>
      copySeoLint.auditFile('real.md', {
        cwd: fixtureDir,
        env,
        noFoundry: true,
        out: 'out-link.json',
      }),
    /Refusing symlink/i
  );
  for (const protectedPath of ['.storyteller.json', '.rainmaker-inbox.jsonl', '.rainmaker.json']) {
    assert.throws(
      () =>
        copySeoLint.auditFile('real.md', {
          cwd: fixtureDir,
          env,
          noFoundry: true,
          out: protectedPath,
        }),
      /protected Crew store/i
    );
  }
  assert.throws(
    () =>
      copySeoLint.auditFile('real.md', {
        cwd: fixtureDir,
        env,
        noFoundry: true,
        out: '.ai-audit/report.json',
      }),
    /immutable \.ai-audit/i
  );
  assert.throws(
    () =>
      claimParity.verifyClaimParityFiles({
        cwd: fixtureDir,
        target: 'real.md',
        out: '.storyteller.json',
      }),
    /protected Crew store/i
  );
  assert.throws(
    () =>
      claimParity.verifyClaimParityFiles({
        cwd: fixtureDir,
        target: 'real.md',
        out: '.rainmaker-inbox.jsonl',
      }),
    /protected Crew store/i
  );
  assert.throws(
    () =>
      claimParity.verifyClaimParityFiles({
        cwd: fixtureDir,
        target: 'real.md',
        out: '.ai-audit/report.json',
      }),
    /immutable \.ai-audit/i
  );
});

test('budget & secret scrubbing: stdout strictly <= 8192 bytes on bloated inputs, --out writes full JSON atomically, and secrets are redacted', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);
  const secrets = makeSyntheticSecrets();

  // Synthetic bloated offline banlist (> 16 KiB) with an embedded secret to verify queryOfflineDataset cap + scrub
  const bloatedEntries = Array.from({ length: 240 }, (_, i) => ({
    phrase: `synthetic-cliche-phrase-${String(i).padStart(3, '0')}`,
    category: 'ai-slop',
    cut:
      i === 0
        ? `cut secret ${secrets.aws} and cite shipped file`
        : `replace cliché #${i} with concrete shipped evidence and benchmark delta`,
  }));
  writeOfflineBundle(crewDir, 'storyteller-anti-slop-banlist', {
    version: 'bloated-test-1',
    entries: bloatedEntries,
  });

  const dsCli = runNodeCli(
    DATASETS_CLI,
    ['--dataset', 'storyteller-anti-slop-banlist', '--no-crew-cli', '--json'],
    { cwd: fixtureDir, env }
  );
  assert.equal(dsCli.status, 0, dsCli.stderr);
  assert.ok(
    Buffer.byteLength(dsCli.stdout, 'utf8') <= datasets.MAX_DATASET_OUTPUT_BYTES,
    `Expected datasets CLI stdout <= ${datasets.MAX_DATASET_OUTPUT_BYTES}B`
  );
  const dsOut = JSON.parse(dsCli.stdout);
  assert.equal(dsOut.truncated, true);
  assert.ok(dsOut.redactedSecrets >= 1);
  assert.equal(dsCli.stdout.includes(secrets.aws), false);
  assert.ok(dsCli.stdout.includes('[REDACTED_SECRET]'));

  // Remove synthetic banlist so copy-seo-lint uses fallback core for the bloated doc test
  fs.rmSync(path.join(crewDir, 'datasets'), { recursive: true, force: true });

  // Synthesize bloated Markdown target with > 120 slop hits, > 80 broken links, > 60 headings,
  // > 100 unbacked assertions, and embedded synthetic secrets in headings & body
  const lines = [
    `# Bloated Audit Surface ${secrets.aws}`,
    '',
    `Hero copy with secret ${secrets.ghp} and ${secrets.ant}.`,
  ];
  for (let i = 0; i < 65; i += 1) {
    lines.push(`### Skipped Section ${i} (${secrets.aws})`);
    lines.push(
      `Let us delve into a world-class game-changer that seamlessly delivers 10x speed, 99.9% uptime, zero-latency sync, #1 ranking, and guaranteed results.`
    );
    lines.push(`Broken ref: [missing-${i}](./missing-target-${i}.md#ghost-${i})`);
  }
  writeFileRel(fixtureDir, 'bloated.md', lines.join('\n'));
  writeFileRel(
    fixtureDir,
    '.storyteller.json',
    JSON.stringify({ persona: 'nora', enclave: 'commercial', claimsRegistry: [] }, null, 2)
  );

  // 1. copy-seo-lint CLI: compact stdout <= 8192 bytes, full JSON written atomically to --out, zero secrets
  const copyOutRel = 'reports/full-copy-audit.json';
  const copyCli = runNodeCli(
    COPY_SEO_CLI,
    ['--target', 'bloated.md', '--out', copyOutRel, '--no-foundry', '--json'],
    { cwd: fixtureDir, env }
  );
  assert.equal(copyCli.status, 0, copyCli.stderr);
  const copyStdoutBytes = Buffer.byteLength(copyCli.stdout, 'utf8');
  assert.ok(
    copyStdoutBytes <= copySeoLint.MAX_OUTPUT_BYTES,
    `Expected copy-seo-lint stdout (${copyStdoutBytes}B) <= ${copySeoLint.MAX_OUTPUT_BYTES}B`
  );
  const copyCompact = JSON.parse(copyCli.stdout);
  assert.equal(copyCompact.truncated, true);
  assert.equal(copyCompact.fullReportPath, copyOutRel);
  assert.equal(copyCompact.security.secretDetectedInInput, true);
  assert.ok(copyCompact.security.redactedSecrets >= 1);
  for (const tok of Object.values(secrets)) {
    assert.equal(copyCli.stdout.includes(tok), false, 'Raw secret must never appear in stdout');
  }

  const copyFullPath = path.join(fixtureDir, copyOutRel);
  assert.equal(fs.lstatSync(copyFullPath).isFile(), true);
  const copyFullRaw = fs.readFileSync(copyFullPath, 'utf8');
  assert.ok(
    Buffer.byteLength(copyFullRaw, 'utf8') > copySeoLint.MAX_OUTPUT_BYTES,
    'Full --out copy report should retain full findings beyond the 8 KiB compact stdout cap'
  );
  const copyFull = JSON.parse(copyFullRaw);
  assert.ok(copyFull.slop.hits.length >= 100);
  assert.ok(copyFull.links.brokenLinks.length >= 65);
  for (const tok of Object.values(secrets)) {
    assert.equal(copyFullRaw.includes(tok), false, 'Raw secret must never appear in --out report');
  }

  // 2. claim-parity CLI: compact stdout <= 8192 bytes, full JSON written atomically to --out, zero secrets
  const parityOutRel = 'reports/full-claim-parity.json';
  const parityCli = runNodeCli(
    CLAIM_PARITY_CLI,
    ['--target', 'bloated.md', '--out', parityOutRel, '--json'],
    { cwd: fixtureDir, env }
  );
  assert.equal(parityCli.status, 0, parityCli.stderr);
  const parityStdoutBytes = Buffer.byteLength(parityCli.stdout, 'utf8');
  assert.ok(
    parityStdoutBytes <= claimParity.MAX_OUTPUT_BYTES,
    `Expected claim-parity stdout (${parityStdoutBytes}B) <= ${claimParity.MAX_OUTPUT_BYTES}B`
  );
  const parityCompact = JSON.parse(parityCli.stdout);
  assert.equal(parityCompact.truncated, true);
  assert.equal(parityCompact.fullReportPath, parityOutRel);
  assert.equal(parityCompact.security.secretDetectedInInput, true);
  for (const tok of Object.values(secrets)) {
    assert.equal(parityCli.stdout.includes(tok), false, 'Raw secret must never appear in stdout');
  }

  const parityFullPath = path.join(fixtureDir, parityOutRel);
  assert.equal(fs.lstatSync(parityFullPath).isFile(), true);
  const parityFullRaw = fs.readFileSync(parityFullPath, 'utf8');
  assert.ok(
    Buffer.byteLength(parityFullRaw, 'utf8') > claimParity.MAX_OUTPUT_BYTES,
    'Full --out parity report should retain full unbackedAssertions beyond the 8 KiB compact cap'
  );
  const parityFull = JSON.parse(parityFullRaw);
  assert.ok(parityFull.unbackedAssertions.length >= 200);
  for (const tok of Object.values(secrets)) {
    assert.equal(parityFullRaw.includes(tok), false, 'Raw secret must never appear in --out report');
  }

  // Verify atomic writes left zero sibling `.tmp` artifacts behind
  const reportDirEntries = fs.readdirSync(path.join(fixtureDir, 'reports'));
  assert.equal(
    reportDirEntries.some((name) => name.endsWith('.tmp')),
    false,
    `Unexpected leftover .tmp files: ${reportDirEntries.join(', ')}`
  );
});

test('adversarial hardening: out-of-range HTML entities, multi-byte 8 KiB cap enforcement, %00 hrefs, and surrogate-safe inbox slicing', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  // 1. Out-of-range numeric HTML entities must not throw RangeError
  assert.equal(copySeoLint.decodeHtmlEntities('A &#99999999; &#xFFFFFF; &amp; B'), 'A &#99999999; &#xFFFFFF; & B');

  // 2. Adversarial multi-byte twitter:card meta value stays strictly <= 8192 bytes in compact report & CLI
  const hugeEmojiHtml = [
    '<!doctype html><html><head>',
    `<meta name="twitter:card" content="${'🚀'.repeat(3000)}">`,
    '<meta name="twitter:title" content="Test &#99999999;">',
    '<meta name="twitter:description" content="Desc">',
    '</head><body><h1>Title</h1><p>Body copy with <a href="foo%00bar.md">bad</a>.</p></body></html>',
  ].join('\n');
  writeFileRel(fixtureDir, 'adversarial.html', hugeEmojiHtml);

  const advCopyCli = runNodeCli(
    COPY_SEO_CLI,
    ['--target', 'adversarial.html', '--no-foundry', '--json'],
    { cwd: fixtureDir, env }
  );
  assert.equal(advCopyCli.status, 0, advCopyCli.stderr);
  assert.ok(
    Buffer.byteLength(advCopyCli.stdout, 'utf8') <= copySeoLint.MAX_OUTPUT_BYTES,
    `Expected adversarial copy-seo-lint stdout <= ${copySeoLint.MAX_OUTPUT_BYTES}B`
  );
  const advCopyParsed = JSON.parse(advCopyCli.stdout);
  assert.ok(
    advCopyParsed.links.brokenLinks.some((b) => b.kind === 'invalid-href' && b.href === 'foo%00bar.md'),
    'Percent-encoded null byte href must classify as invalid-href'
  );

  // 3. Adversarial giant scalar fields cannot bypass 8192-byte cap in datasets, copy-seo-lint, or claim-parity
  const giantDs = datasets.enforceJsonByteCap(
    { ok: true, dataset: 'schema-org-vocab', source: 'offline-bundle', version: 'v'.repeat(9000), enclave: false, data: {} },
    datasets.MAX_DATASET_OUTPUT_BYTES
  );
  assert.ok(Buffer.byteLength(JSON.stringify(giantDs), 'utf8') <= datasets.MAX_DATASET_OUTPUT_BYTES);
  assert.equal(giantDs.truncated, true);

  const giantListDs = datasets.enforceJsonByteCap(
    { ok: true, enclave: false, datasets: [{ id: 'schema-org-vocab', version: 'v'.repeat(9000) }] },
    datasets.MAX_DATASET_OUTPUT_BYTES
  );
  assert.ok(Buffer.byteLength(JSON.stringify(giantListDs), 'utf8') <= datasets.MAX_DATASET_OUTPUT_BYTES);
  assert.equal(giantListDs.truncated, true);

  const giantCopy = copySeoLint.compactAuditReport(
    {
      ok: true,
      engine: 'storyteller-copy-seo-lint',
      target: 'doc.md',
      format: 'markdown',
      enclave: 'e'.repeat(9000),
      summary: { passed: true },
      security: { secretDetectedInInput: false, secretKind: null, redactedSecrets: 0 },
    },
    copySeoLint.MAX_OUTPUT_BYTES
  );
  assert.ok(Buffer.byteLength(JSON.stringify(giantCopy), 'utf8') <= copySeoLint.MAX_OUTPUT_BYTES);
  assert.equal(giantCopy.truncated, true);

  const giantParity = claimParity.compactParityReport(
    {
      ok: true,
      engine: 'storyteller-claim-parity',
      enclave: 'e'.repeat(9000),
      claimParityRatio: 1,
      staleEvidence: [],
      unbackedAssertions: [],
      rainmakerInboxProposals: [],
      summary: { passed: true },
      security: { secretDetectedInInput: false, secretKind: null, redactedSecrets: 0 },
    },
    claimParity.MAX_OUTPUT_BYTES
  );
  assert.ok(Buffer.byteLength(JSON.stringify(giantParity), 'utf8') <= claimParity.MAX_OUTPUT_BYTES);
  assert.equal(giantParity.truncated, true);

  // 4. Surrogate-pair-safe emoji truncation in buildCensoredInboxProposal (< 4096 bytes LF-only, no lone surrogates)
  const emojiProposal = claimParity.buildCensoredInboxProposal({
    summary: `Unbacked emoji claim ${'🚀'.repeat(2000)}`,
  });
  assert.ok(emojiProposal);
  const emojiLine = `${JSON.stringify(emojiProposal)}\n`;
  assert.ok(Buffer.byteLength(emojiLine, 'utf8') < 4096);
  assert.equal(emojiLine.includes('\r'), false);
  // Ensure no lone high surrogate in trimmed summary
  for (let i = 0; i < emojiProposal.summary.length; i += 1) {
    const code = emojiProposal.summary.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = emojiProposal.summary.charCodeAt(i + 1);
      assert.ok(next >= 0xdc00 && next <= 0xdfff, 'Trimmed summary must not contain lone high surrogates');
    }
  }
});

// ============================================================================
// 7. Tier 1 Edge-Case Integration: Cross-file anchors, JSON-LD @graph, mixed tables
// ============================================================================

test('Tier 1 edge cases: cross-file anchor references in copy-seo-lint.js and claim-parity.js', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  writeFileRel(
    fixtureDir,
    'docs/guide.md',
    [
      '# Verification Guide',
      '',
      '## Local Verification',
      '',
      'Run deterministic checks offline.',
      '',
      '## Overview',
      '',
      'First overview section.',
      '',
      '## Overview',
      '',
      'Second duplicate overview section.',
      '',
      '## Custom Anchor Heading {#custom-setup}',
      '',
      'Uses an explicit Markdown heading ID.',
    ].join('\n')
  );

  writeFileRel(
    fixtureDir,
    'docs/spec.html',
    `<!doctype html>
<html><body>
  <h1>Architecture Spec</h1>
  <section id="arch-overview"><h2>Architecture Overview</h2><p>Local-only pipeline.</p></section>
  <div id=fast-path><p>Fast path details.</p></div>
</body></html>`
  );

  writeFileRel(fixtureDir, 'src/auditor.js', 'line1\nline2\nline3\nline4\n');

  // 1. copy-seo-lint: cross-file MD -> MD (standard, duplicate, custom {#id}, query+anchor),
  //    MD -> HTML (quoted & unquoted id), inline code ignored, plus missing cross-file anchors
  const crossRefMd = writeFileRel(
    fixtureDir,
    'docs/index.md',
    [
      '# Docs Index',
      '',
      '- [Local](./guide.md#local-verification)',
      '- [Dup Heading](./guide.md#overview-1)',
      '- [Custom ID](./guide.md#custom-setup)',
      '- [Query + Anchor](./guide.md?tab=cli#local-verification)',
      '- [HTML Quoted ID](./spec.html#arch-overview)',
      '- [HTML Unquoted ID](./spec.html#fast-path)',
      '- Inline code must be ignored: `[Ghost](./guide.md#not-real)`',
      '- [Missing MD Anchor](./guide.md#ghost-heading)',
      '- [Missing HTML Anchor](./spec.html#missing-id)',
    ].join('\n')
  );

  const mdAudit = copySeoLint.auditFile(crossRefMd, {
    cwd: fixtureDir,
    rootDir: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });

  assert.equal(mdAudit.full.links.checkedCount, 8);
  assert.equal(mdAudit.full.links.brokenCount, 2, JSON.stringify(mdAudit.full.links.brokenLinks));
  const brokenAnchors = mdAudit.full.links.brokenLinks.map((b) => `${b.href}:${b.kind}`);
  assert.deepEqual(brokenAnchors, [
    './guide.md#ghost-heading:missing-anchor',
    './spec.html#missing-id:missing-anchor',
  ]);

  // HTML -> Markdown & HTML -> HTML cross-file anchor references
  const crossRefHtml = writeFileRel(
    fixtureDir,
    'docs/portal.html',
    `<!doctype html>
<html><body>
  <h1>Docs Portal</h1>
  <a href="./guide.md#custom-setup">Setup</a>
  <a href="./spec.html#arch-overview">Spec</a>
  <a href="./guide.md#missing-from-html">Broken</a>
</body></html>`
  );
  const htmlAudit = copySeoLint.auditFile(crossRefHtml, {
    cwd: fixtureDir,
    rootDir: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });
  assert.equal(htmlAudit.full.links.checkedCount, 3);
  assert.equal(htmlAudit.full.links.brokenCount, 1);
  assert.equal(htmlAudit.full.links.brokenLinks[0].kind, 'missing-anchor');
  assert.equal(htmlAudit.full.links.brokenLinks[0].anchor, 'missing-from-html');

  // 2. claim-parity: shippedEvidence cross-file #anchor and #L1-L4 verification
  const ledger = {
    enclave: 'commercial',
    claimsRegistry: [
      {
        id: 'CLM-01',
        claim: 'Verified local workflow and architecture',
        shippedEvidence: 'docs/guide.md#local-verification + docs/spec.html#arch-overview + src/auditor.js#L1-L4',
        verified: true,
      },
      {
        id: 'CLM-02',
        claim: 'Stale heading anchor reference',
        shippedEvidence: 'docs/guide.md#nonexistent-heading',
        verified: true,
      },
      {
        id: 'CLM-03',
        claim: 'Out-of-bounds line range anchor',
        shippedEvidence: 'src/auditor.js#L1-L999',
        verified: true,
      },
    ],
  };

  const parity = claimParity.verifyClaimParity({
    cwd: fixtureDir,
    repoRoot: fixtureDir,
    ledger,
    content: '# Notes\nRuns 2x faster (CLM-01).\n',
    filePath: 'README.md',
  });

  assert.equal(parity.claimsRegistry.liveVerifiedCount, 1);
  assert.equal(parity.staleEvidence.length, 2, JSON.stringify(parity.staleEvidence));
  const staleById = new Map(parity.staleEvidence.map((s) => [s.claimId, s.reason]));
  assert.equal(staleById.get('CLM-02'), 'missing-anchor');
  assert.equal(staleById.get('CLM-03'), 'invalid-line-anchor');
  assert.equal(parity.copyAudit.backedCount, 1);
});

test('Tier 1 edge cases: JSON-LD @graph blocks in copy-seo-lint.js and claim-parity.js', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  // 1. Valid multi-entity @graph with @id cross-references and multi-@type node
  const validGraphHtml = `<!doctype html>
<html lang="en">
<head>
  <meta property="og:title" content="StoryTeller">
  <meta property="og:description" content="Proof-backed marketing linter.">
  <meta property="og:image" content="https://example.org/og.png">
  <meta property="og:url" content="https://example.org/storyteller">
  <meta property="og:type" content="website">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="StoryTeller">
  <meta name="twitter:description" content="Proof-backed marketing linter.">
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "Organization", "@id": "https://example.org/#org", "name": "Crew", "url": "https://example.org" },
      { "@type": "WebSite", "@id": "https://example.org/#site", "name": "StoryTeller", "url": "https://example.org/storyteller" },
      { "@type": "WebPage", "@id": "https://example.org/#page", "name": "Home", "url": "https://example.org/storyteller", "isPartOf": { "@id": "https://example.org/#site" } },
      { "@type": ["Article", "TechArticle"], "headline": "Deterministic Audits", "author": { "@id": "https://example.org/#org" }, "datePublished": "2026-01-15" }
    ]
  }
  </script>
</head>
<body>
  <h1>StoryTeller Audits</h1>
  <p>StoryTeller replaces manual SEO checklists with local JSON audits.</p>
</body>
</html>`;

  const validGraphAudit = copySeoLint.auditCopyAndSeo({
    content: validGraphHtml,
    filePath: 'graph-valid.html',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });
  assert.equal(validGraphAudit.jsonLd.blocksFound, 1);
  assert.equal(validGraphAudit.jsonLd.validBlocks, 1);
  assert.equal(validGraphAudit.jsonLd.passed, true, JSON.stringify(validGraphAudit.jsonLd.errors));
  assert.deepEqual(validGraphAudit.jsonLd.blocks[0].types, [
    'Organization',
    'WebSite',
    'WebPage',
    'Article',
    'TechArticle',
  ]);

  // 2. Hostile @graph edge cases: empty @graph, non-object entry, missing @type, missing required prop, bad node @context
  const invalidGraphHtml = `<!doctype html>
<html><head>
  <script type="application/ld+json">{ "@context": "https://schema.org", "@graph": [] }</script>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      null,
      { "@id": "https://example.org/#untyped" },
      { "@type": "Article", "headline": "Missing Author and Date" },
      { "@context": "https://bogus.invalid", "@type": "WebSite", "name": "Site", "url": "https://example.org" }
    ]
  }
  </script>
</head><body><h1>Broken Graph</h1></body></html>`;

  const invalidGraphAudit = copySeoLint.auditCopyAndSeo({
    content: invalidGraphHtml,
    filePath: 'graph-invalid.html',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });
  assert.equal(invalidGraphAudit.jsonLd.blocksFound, 2);
  assert.equal(invalidGraphAudit.jsonLd.validBlocks, 0);
  assert.equal(invalidGraphAudit.jsonLd.passed, false);
  const errKinds = new Set(invalidGraphAudit.jsonLd.errors.map((e) => e.kind));
  assert.ok(errKinds.has('schema'), 'expected empty/non-object @graph schema errors');
  assert.ok(errKinds.has('type'), 'expected missing @type error in @graph');
  assert.ok(errKinds.has('missing-required'), 'expected missing required property error in @graph');
  assert.ok(errKinds.has('context'), 'expected invalid per-node @context error in @graph');

  // 3. Markdown fenced JSON-LD example is ignored while claim-parity ignores script JSON-LD metadata
  const fencedMd = [
    '# Schema Example',
    '',
    '```html',
    '<script type="application/ld+json">{ invalid json in code fence }</script>',
    '```',
  ].join('\n');
  const fencedAudit = copySeoLint.auditCopyAndSeo({
    content: fencedMd,
    filePath: 'example.md',
    cwd: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });
  assert.equal(fencedAudit.jsonLd.blocksFound, 0);
  assert.equal(fencedAudit.jsonLd.passed, true);

  // claim-parity masks <script type="application/ld+json"> @graph blocks so metadata numbers do not false-positive
  const graphWithClaimHtml = `<!doctype html>
<html><head>
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "SoftwareApplication", "name": "StoryTeller", "description": "10x metadata ignored inside script tag" }
    ]
  }
  </script>
</head><body>
  <h1>StoryTeller</h1>
  <p>Clean prose with zero unbacked claims.</p>
  <p>Visible unbacked 99.9% uptime claim in body.</p>
</body></html>`;
  const parityRes = claimParity.verifyClaimParity({
    cwd: fixtureDir,
    repoRoot: fixtureDir,
    ledger: { enclave: 'commercial', claimsRegistry: [] },
    content: graphWithClaimHtml,
    filePath: 'graph-parity.html',
  });
  assert.equal(parityRes.copyAudit.totalAssertions, 1);
  assert.equal(parityRes.unbackedAssertions[0].match, '99.9%');
});

test('Tier 1 edge cases: mixed Markdown/HTML table rows in copy-seo-lint.js and claim-parity.js', (t) => {
  const { crewDir, fixtureDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  writeFileRel(fixtureDir, 'docs/guide.md', '# Guide\n\n## Setup\n\nRun locally.\n');
  writeFileRel(fixtureDir, 'src/bench.js', 'module.exports = { factor: 2 };\n');

  const mixedTablesMd = [
    '# Comparison Matrix',
    '',
    '| Metric | Legacy Tool | StoryTeller | Evidence |',
    '| - | - | - | - |',
    '| Latency | Manual | <b>10x faster</b> | Pending |',
    '| Throughput | Manual | <span>2x faster</span> | CLM-01 |',
    '| Guide | Email | <a href="./docs/guide.md#setup">Setup</a> and [Bad](./docs/guide.md#missing-anchor) | Docs |',
    '',
    '<table>',
    '  <thead><tr><th>Dimension</th><th>Assertion</th><th>Proof</th></tr></thead>',
    '  <tbody>',
    '    <tr><td width="100%">Uptime</td><td>99.9% guaranteed uptime</td><td>None</td></tr>',
    '    <tr><td>Determinism</td><td>100% deterministic output</td><td>CLM-01</td></tr>',
    '    <tr>',
    '      <td>Multi-line Row</td>',
    '      <td>Runs 2x faster locally</td>',
    '      <td>Verified locally</td>',
    '      <td>CLM-01</td>',
    '    </tr>',
    '    <tr><td>Slop Cell</td><td>Provides seamless synergy</td><td>N/A</td></tr>',
    '  </tbody>',
    '</table>',
  ].join('\n');

  // 1. copy-seo-lint handles mixed Markdown + HTML tables cleanly
  const copyReport = copySeoLint.auditCopyAndSeo({
    content: mixedTablesMd,
    filePath: 'matrix.md',
    cwd: fixtureDir,
    rootDir: fixtureDir,
    env,
    noFoundry: true,
    ledger: null,
    pkg: null,
  });
  assert.equal(copyReport.links.checkedCount, 2);
  assert.equal(copyReport.links.brokenCount, 1);
  assert.equal(copyReport.links.brokenLinks[0].href, './docs/guide.md#missing-anchor');
  assert.equal(copyReport.links.brokenLinks[0].kind, 'missing-anchor');
  const slopPhrases = new Set(copyReport.slop.hits.map((h) => h.phrase.toLowerCase()));
  assert.ok(slopPhrases.has('seamless'));
  assert.ok(slopPhrases.has('synergy'));
  assert.ok(copyReport.readability.wordCount > 20);

  // 2. claim-parity isolates Markdown table rows & HTML <tr> rows without cross-row citation bleed,
  //    supports multi-line <tr> cell citations, and ignores HTML width="100%" attribute
  const ledger = {
    enclave: 'commercial',
    claimsRegistry: [
      {
        id: 'CLM-01',
        claim: 'Runs 2x faster with 100% deterministic local output',
        shippedEvidence: 'src/bench.js',
        verified: true,
      },
    ],
  };

  const parityReport = claimParity.verifyClaimParity({
    cwd: fixtureDir,
    repoRoot: fixtureDir,
    ledger,
    content: mixedTablesMd,
    filePath: 'matrix.md',
  });

  // Backed: MD row "2x" (CLM-01), HTML single-line "100%" (CLM-01), HTML multi-line <tr> "2x" (CLM-01)
  assert.equal(parityReport.copyAudit.backedCount, 3, JSON.stringify(parityReport.copyAudit));
  // Unbacked: MD row "10x" (MUST NOT borrow CLM-01 from next row!), HTML row "99.9%" & "guaranteed" (MUST NOT borrow CLM-01 from next <tr>!)
  // Also width="100%" attribute MUST NOT be flagged
  const unbackedMatches = parityReport.unbackedAssertions.map((a) => a.match.toLowerCase());
  assert.ok(unbackedMatches.includes('10x'), `Expected unbacked 10x in ${JSON.stringify(unbackedMatches)}`);
  assert.ok(unbackedMatches.includes('99.9%'), `Expected unbacked 99.9% in ${JSON.stringify(unbackedMatches)}`);
  assert.ok(unbackedMatches.includes('guaranteed'), `Expected unbacked guaranteed in ${JSON.stringify(unbackedMatches)}`);
  assert.equal(parityReport.unbackedAssertions.length, 3, JSON.stringify(parityReport.unbackedAssertions));
});
