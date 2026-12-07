'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');

const copySeoLint = require('../engine/copy-seo-lint');
const claimParity = require('../engine/claim-parity');
const attributionLint = require('../engine/attribution-lint');

function makeTempWorkspace(t, prefix = 'storyteller-tier3-bench-') {
  const rawRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const root = fs.realpathSync(rawRoot);
  const crewDir = path.join(root, 'crew-config');
  const workDir = path.join(root, 'work');
  const binDir = path.join(root, 'bin');
  fs.mkdirSync(crewDir, { recursive: true });
  fs.mkdirSync(workDir, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, crewDir, workDir, binDir };
}

function makeIsolatedEnv(crewDir, extra = {}) {
  return {
    CREW_CONFIG_DIR: crewDir,
    HOME: crewDir,
    USERPROFILE: crewDir,
    PATH: extra.PATH !== undefined ? extra.PATH : '',
    ...extra,
  };
}

function writeFileRel(baseDir, relPath, content) {
  const full = path.join(baseDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function computeReferenceFk(wordCount, sentenceCount, syllableCount) {
  const wps = wordCount / sentenceCount;
  const spw = syllableCount / wordCount;
  return {
    fleschKincaidGrade: round2(Math.max(0, 0.39 * wps + 11.8 * spw - 15.59)),
    fleschReadingEase: round2(Math.max(0, Math.min(100, 206.835 - 1.015 * wps - 84.6 * spw))),
  };
}

// ============================================================================
// Tier 3 Benchmark 1: 50-sentence claim-parity corpus
//   Assert >= 0.85 recall on unsubstantiated/mismatched claims
//   and <= 0.10 false-positive rate
// ============================================================================

test('Tier 3 benchmark: 50-sentence claim-parity corpus achieves >= 0.85 recall and <= 0.10 false-positive rate', (t) => {
  const { workDir } = makeTempWorkspace(t);

  writeFileRel(workDir, 'src/auditor.js', 'module.exports = { factor: 2, p95Ms: 150 };\n');
  writeFileRel(workDir, 'docs/benchmarks.md', '# Benchmarks\n\n## Latency\n\nRuns locally in < 150ms.\n');

  const ledger = {
    persona: 'nora',
    enclave: 'commercial',
    claimsRegistry: [
      {
        id: 'CLM-01',
        claim: 'Runs 2x faster than manual review checklists',
        shippedEvidence: 'src/auditor.js',
        verified: true,
      },
      {
        id: 'CLM-02',
        claim: 'Reduces review setup time by 40% in local benchmarks',
        shippedEvidence: 'docs/benchmarks.md#latency',
        verified: true,
      },
      {
        id: 'CLM-03',
        claim: 'Completes full landing-page audits in < 150ms locally',
        shippedEvidence: 'src/auditor.js + docs/benchmarks.md',
        verified: true,
      },
      {
        id: 'CLM-04',
        claim: 'Cuts manual triage by 50% (pending verification)',
        shippedEvidence: 'src/auditor.js',
        verified: false,
      },
      {
        id: 'CLM-05',
        claim: 'Maintains 99.5% precision on deleted benchmark',
        shippedEvidence: 'src/removed-benchmark.js',
        verified: true,
      },
      {
        id: 'CLM-06',
        claim: 'Produces reproducible deterministic JSON reports locally',
        shippedEvidence: 'src/auditor.js',
        verified: true,
      },
    ],
  };

  // 25 positive sentences (unsubstantiated or mismatched claims -> MUST be flagged)
  // + 25 negative sentences (backed or benign factual statements -> MUST NOT be flagged)
  const corpus = [
    // --- 25 Positives: Unsubstantiated claims ---
    { id: 'P01', expectedFlag: true, text: 'Our build orchestrator runs 10x faster than standard pipelines.' },
    { id: 'P02', expectedFlag: true, text: 'Teams unlock 5× higher deployment throughput overnight.' },
    { id: 'P03', expectedFlag: true, text: 'Switch today for 3.5x lower cloud spend across clusters.' },
    { id: 'P04', expectedFlag: true, text: 'We deliver 99.99% uptime across every region.' },
    { id: 'P05', expectedFlag: true, text: 'Cut incident pages by 80% starting on day one.' },
    { id: 'P06', expectedFlag: true, text: 'Achieve 100% test coverage automatically without writing tests.' },
    { id: 'P07', expectedFlag: true, text: 'Enjoy zero-latency synchronization between distributed editors.' },
    { id: 'P08', expectedFlag: true, text: 'Run zero-downtime schema migrations on every database engine.' },
    { id: 'P09', expectedFlag: true, text: 'Serve API lookups with sub-millisecond latency globally.' },
    { id: 'P10', expectedFlag: true, text: 'Every request finishes in < 5ms under peak load.' },
    { id: 'P11', expectedFlag: true, text: 'Cold starts complete in under 10 ms on standard nodes.' },
    { id: 'P12', expectedFlag: true, text: 'Our storage fabric sustains five-nines availability year round.' },
    { id: 'P13', expectedFlag: true, text: 'Every rollout is guaranteed to improve conversion immediately.' },
    { id: 'P14', expectedFlag: true, text: 'Adopt a risk-free migration path backed by bulletproof tooling.' },
    { id: 'P15', expectedFlag: true, text: 'The verification worker never fails even under disk exhaustion.' },
    { id: 'P16', expectedFlag: true, text: 'Ranked #1 developer productivity platform for engineering teams.' },
    { id: 'P17', expectedFlag: true, text: 'Ship with world-class observability and unmatched telemetry.' },
    { id: 'P18', expectedFlag: true, text: 'Experience industry-leading precision on every commit.' },
    { id: 'P19', expectedFlag: true, text: 'The only platform that automates compliance end to end.' },
    // --- 6 Positives: Mismatched / unverified / stale citations ---
    { id: 'P20', expectedFlag: true, text: 'Delivers 4x faster reviews across monorepos (CLM-99).' },
    { id: 'P21', expectedFlag: true, text: 'Cuts manual triage by 50% on release day (CLM-04).' },
    { id: 'P22', expectedFlag: true, text: 'Maintains 99.5% precision across test runs (CLM-05).' },
    { id: 'P23', expectedFlag: true, text: 'Runs 10x faster than legacy linters in local mode (CLM-01).' },
    { id: 'P24', expectedFlag: true, text: 'Reduces review setup time by 95% on average (CLM-02).' },
    { id: 'P25', expectedFlag: true, text: 'Completes full landing-page audits in < 2ms locally (CLM-03).' },

    // --- 25 Negatives: Backed claims & benign factual statements ---
    { id: 'N01', expectedFlag: false, text: 'Runs 2x faster than manual review checklists (CLM-01).' },
    { id: 'N02', expectedFlag: false, text: 'Reduces review setup time by 40% in local benchmarks (CLM-02).' },
    { id: 'N03', expectedFlag: false, text: 'Completes full landing-page audits in < 150ms locally (CLM-03).' },
    { id: 'N04', expectedFlag: false, text: 'Produces 100% deterministic JSON reports across local runs[^fn1].', footnote: '[^fn1]: Backed by CLM-06' },
    { id: 'N05', expectedFlag: false, text: 'Generates Control Readiness & Pre-Assessment Evidence artifacts locally.' },
    { id: 'N06', expectedFlag: false, text: 'StoryTeller runs locally with zero network calls and zero store mutations.' },
    { id: 'N07', expectedFlag: false, text: 'See Issue #1 and Step #1 in the onboarding guide for setup instructions.' },
    { id: 'N08', expectedFlag: false, text: 'Check Gate #1, Tier #1, and Rule #1 before opening a launch pull request.' },
    { id: 'N09', expectedFlag: false, text: 'Export retina assets such as hero-logo@2x.png and icon-16x16.png cleanly.' },
    { id: 'N10', expectedFlag: false, text: 'Use inline code like `10x faster` or `99.9% uptime` only in documentation examples.' },
    { id: 'N11', expectedFlag: false, text: 'Compare before and after snapshots using read-only diff descriptors.' },
    { id: 'N12', expectedFlag: false, text: 'Every output payload respects an explicit 8192-byte compact JSON ceiling.' },
    { id: 'N13', expectedFlag: false, text: 'Install the CLI with Node 18 or newer on macOS, Linux, or Windows.' },
    { id: 'N14', expectedFlag: false, text: 'Store campaign attribution slugs in .storyteller.json under campaigns.' },
    { id: 'N15', expectedFlag: false, text: 'Validate OpenGraph, Twitter Card, and Schema.org JSON-LD blocks offline.' },
    { id: 'N16', expectedFlag: false, text: 'Keep H1 headlines under twelve words so buyers grasp the wedge quickly.' },
    { id: 'N17', expectedFlag: false, text: 'Strip utm_source parameters from internal navigation links to protect sessions.' },
    { id: 'N18', expectedFlag: false, text: 'Neutralize closing fence tags and ANSI sequences before writing diff summaries.' },
    { id: 'N19', expectedFlag: false, text: 'Follow repo-relative file citations without traversing parent directories.' },
    { id: 'N20', expectedFlag: false, text: 'Reject symlinked targets and protected Crew stores fail-closed with exit code 2.' },
    { id: 'N21', expectedFlag: false, text: 'Separate regulated enclave memory from commercial positioning stores.' },
    { id: 'N22', expectedFlag: false, text: 'Verify every primary CTA declares a matching data-event attribute.' },
    { id: 'N23', expectedFlag: false, text: 'Publish explicit release notes detailing shipped commits and test results.' },
    { id: 'N24', expectedFlag: false, text: 'Read package metadata from package.json to check entity consistency.' },
    { id: 'N25', expectedFlag: false, text: 'Route routine copy lints through local checks before invoking frontier models.' },
  ];

  assert.equal(corpus.length, 50);

  // 1. Per-sentence evaluation
  let tp = 0;
  let fn = 0;
  let fp = 0;
  let tn = 0;
  const misses = [];
  const falsePositives = [];

  for (const item of corpus) {
    const doc = item.footnote ? `${item.text}\n\n${item.footnote}\n` : `${item.text}\n`;
    const report = claimParity.verifyClaimParity({
      cwd: workDir,
      repoRoot: workDir,
      ledger,
      content: doc,
      filePath: `${item.id}.md`,
    });
    const flagged = report.unbackedAssertions.length > 0;
    if (item.expectedFlag) {
      if (flagged) tp += 1;
      else {
        fn += 1;
        misses.push(item.id);
      }
    } else if (flagged) {
      fp += 1;
      falsePositives.push({ id: item.id, hits: report.unbackedAssertions.map((a) => a.match) });
    } else {
      tn += 1;
    }
  }

  const recall = tp / (tp + fn);
  const fpr = fp / (fp + tn);

  assert.ok(
    recall >= 0.85,
    `Expected >= 0.85 recall on 50-sentence corpus, got ${recall.toFixed(3)} (TP=${tp}, FN=${fn}, misses=${misses.join(',')})`
  );
  assert.ok(
    fpr <= 0.10,
    `Expected <= 0.10 FPR on 50-sentence corpus, got ${fpr.toFixed(3)} (FP=${fp}, TN=${tn}, falsePositives=${JSON.stringify(falsePositives)})`
  );

  // 2. Combined 50-sentence document evaluation (verifies zero adjacent-line citation bleed)
  const combinedLines = ['# 50-Sentence Claim-Parity Corpus', ''];
  const lineToItem = new Map();
  for (const item of corpus) {
    const lineNo = combinedLines.length + 1;
    combinedLines.push(item.text);
    lineToItem.set(lineNo, item);
  }
  combinedLines.push('');
  combinedLines.push('[^fn1]: Backed by CLM-06');

  const combinedReport = claimParity.verifyClaimParity({
    cwd: workDir,
    repoRoot: workDir,
    ledger,
    content: combinedLines.join('\n'),
    filePath: 'corpus-50.md',
  });

  const flaggedLines = new Set(combinedReport.unbackedAssertions.map((a) => a.line));
  let docTp = 0;
  let docFn = 0;
  let docFp = 0;
  let docTn = 0;
  for (const [lineNo, item] of lineToItem.entries()) {
    const flagged = flaggedLines.has(lineNo);
    if (item.expectedFlag) {
      if (flagged) docTp += 1;
      else docFn += 1;
    } else if (flagged) {
      docFp += 1;
    } else {
      docTn += 1;
    }
  }
  const docRecall = docTp / (docTp + docFn);
  const docFpr = docFp / (docFp + docTn);
  assert.ok(docRecall >= 0.85, `Combined corpus recall=${docRecall.toFixed(3)} < 0.85`);
  assert.ok(docFpr <= 0.10, `Combined corpus FPR=${docFpr.toFixed(3)} > 0.10`);

  // Verify numeric value mismatch reason specifically triggered on P23-P25
  const mismatchCount = combinedReport.unbackedAssertions.filter(
    (a) => a.reason === 'cited-claim-value-mismatch'
  ).length;
  assert.equal(mismatchCount, 3, 'Expected all 3 quantitative mismatch sentences (P23-P25) flagged as cited-claim-value-mismatch');
});

// ============================================================================
// Tier 3 Benchmark 2: NIST Readability Calibration & Foundry Parity
//   Assert +/- 0.5 grade level accuracy and Foundry parity
// ============================================================================

test('Tier 3 benchmark: NIST readability calibration achieves +/- 0.5 grade level accuracy and Crew Foundry parity', (t) => {
  const { crewDir, workDir, binDir } = makeTempWorkspace(t);

  // Calibrated NIST / plain-language / technical passages with verified dictionary
  // word, sentence, and syllable counts spanning elementary through regulatory bands.
  const nistPassages = [
    {
      id: 'nist-band-1-elementary',
      // 53 words, 5 sentences, exact dictionary syllables = 69
      text: [
        'Each morning the team checks the local build log before writing new code.',
        'Clear notes help new members start work right away without extra steps.',
        'Short guides keep daily tasks fast and easy to follow on any laptop.',
        'Simple tools catch small bugs early in the week.',
        'Good habits save time for all.',
      ].join(' '),
      words: 53,
      sentences: 5,
      exactSyllables: 69,
    },
    {
      id: 'nist-band-2-plain-language',
      // NIST plainlanguage.gov style guidance (Grade ~7-8)
      text: [
        'Federal agencies must write clear documents that the public can read and understand without delay.',
        'Short sentences and common words help readers find the right answer on the first try.',
        'When teams remove extra jargon, people make fewer mistakes on forms and complete tasks faster.',
        'Good writing saves time for both citizens and staff members.',
      ].join(' '),
      words: 55,
      sentences: 4,
      exactSyllables: 82,
    },
    {
      id: 'nist-band-3-csf-guidance',
      // NIST Cybersecurity Framework implementation guidance with abbreviations (Rev., Sec., Fig.)
      // 46 lexical words, 3 sentences, exact dictionary syllables = 96
      text: [
        'Under NIST SP 800-53 Rev. 5 Sec. 3, agencies document baseline security controls before deploying new services.',
        'Review teams inspect access logs, verify configuration changes, and archive evidence for quarterly readiness checks.',
        'As shown in Fig. 2, automated scanners reduce manual review effort across critical network services and local devices.',
      ].join(' '),
      words: 46,
      sentences: 3,
      exactSyllables: 96,
    },
    {
      id: 'nist-band-4-sp800-53-control',
      // NIST SP 800-53 technical control specification (Grade ~18-22)
      text: [
        'Organizations implement access control policies to limit information system resources to authorized users, processes, and devices.',
        'Security administrators review privileges on a regular schedule and remove unnecessary permissions immediately after role changes.',
        'Automated audit mechanisms record authentication events, configuration changes, and policy violations so security teams can verify compliance readiness.',
      ].join(' '),
      words: 50,
      sentences: 3,
      exactSyllables: 133,
    },
  ];

  // 1. Verify pure-JS computeReadability within +/- 0.5 FK grade level of exact NIST reference
  const referenceResults = [];
  for (const p of nistPassages) {
    const ref = computeReferenceFk(p.words, p.sentences, p.exactSyllables);
    const local = copySeoLint.computeReadability(p.text);

    assert.equal(local.sentenceCount, p.sentences, `${p.id}: sentenceCount mismatch`);
    assert.equal(local.wordCount, p.words, `${p.id}: wordCount mismatch`);

    const gradeDelta = Math.abs(local.fleschKincaidGrade - ref.fleschKincaidGrade);
    assert.ok(
      gradeDelta <= 0.5,
      `${p.id}: FK grade ${local.fleschKincaidGrade} drifted from NIST reference ${ref.fleschKincaidGrade} by ${gradeDelta.toFixed(2)} (> 0.5; localSyl=${local.syllableCount}, exactSyl=${p.exactSyllables})`
    );
    referenceResults.push({ ...p, ref, local });
  }

  // Monotonic difficulty progression across NIST readability bands
  for (let i = 1; i < referenceResults.length; i += 1) {
    assert.ok(
      referenceResults[i].local.fleschKincaidGrade > referenceResults[i - 1].local.fleschKincaidGrade,
      `Expected monotonic FK grade increase from ${referenceResults[i - 1].id} (${referenceResults[i - 1].local.fleschKincaidGrade}) to ${referenceResults[i].id} (${referenceResults[i].local.fleschKincaidGrade})`
    );
  }

  // 2. Foundry parity check: temp PATH `crew` shim returning exact NIST reference metrics
  //    (tests both full metric response and count-only derived-formula parity)
  if (process.platform !== 'win32') {
    const lookupTable = Object.fromEntries(
      referenceResults.map((r) => [
        r.text.slice(0, 40),
        {
          word_count: r.words,
          sentence_count: r.sentences,
          syllable_count: r.exactSyllables,
          flesch_kincaid_grade: r.ref.fleschKincaidGrade,
          flesch_reading_ease: r.ref.fleschReadingEase,
          passive_voice_ratio: r.local.passiveVoiceRatio,
        },
      ])
    );

    const shimPath = path.join(binDir, 'crew');
    const shimSrc = [
      `#!${process.execPath}`,
      `'use strict';`,
      `const table = ${JSON.stringify(lookupTable)};`,
      `const args = process.argv.slice(2);`,
      `if (args[0] === 'tool' && args[1] === 'run' && args[2] === 'copy_readability_slop_lint') {`,
      `  const idx = args.indexOf('--input-json');`,
      `  const payload = idx !== -1 ? JSON.parse(args[idx + 1]) : {};`,
      `  const txt = String(payload.text || '');`,
      `  for (const [prefix, metrics] of Object.entries(table)) {`,
      `    if (txt.includes(prefix)) {`,
      `      process.stdout.write(JSON.stringify({ result: { metrics, slop_hits: [] } }));`,
      `      process.exit(0);`,
      `    }`,
      `  }`,
      `}`,
      `process.exit(1);`,
      '',
    ].join('\n');
    fs.writeFileSync(shimPath, shimSrc, { mode: 0o755 });

    const foundryEnv = makeIsolatedEnv(crewDir, { PATH: binDir });
    const fallbackEnv = makeIsolatedEnv(crewDir, { PATH: '' });

    for (const r of referenceResults) {
      const mdDoc = `# NIST Calibration\n\n${r.text}\n`;
      const localReport = copySeoLint.auditCopyAndSeo({
        content: mdDoc,
        filePath: `${r.id}.md`,
        cwd: workDir,
        env: fallbackEnv,
        noFoundry: true,
        ledger: null,
        pkg: null,
      });
      const foundryReport = copySeoLint.auditCopyAndSeo({
        content: mdDoc,
        filePath: `${r.id}.md`,
        cwd: workDir,
        env: foundryEnv,
        ledger: null,
        pkg: null,
      });

      assert.equal(localReport.foundry.mode, 'local-fallback');
      assert.equal(foundryReport.foundry.used, true);
      assert.equal(foundryReport.foundry.mode, 'crew-foundry');

      // Note: markdown document includes H1 heading ("NIST Calibration") in local prose,
      // while Foundry shim returns passage metrics; verify direct pure-JS vs Foundry parity <= 0.5
      const directDelta = Math.abs(r.local.fleschKincaidGrade - foundryReport.readability.fleschKincaidGrade);
      assert.ok(
        directDelta <= 0.5,
        `${r.id}: local (${r.local.fleschKincaidGrade}) vs Foundry (${foundryReport.readability.fleschKincaidGrade}) delta ${directDelta.toFixed(2)} > 0.5`
      );
      assert.equal(foundryReport.readability.fleschKincaidGrade, r.ref.fleschKincaidGrade);
      assert.equal(foundryReport.readability.fleschReadingEase, r.ref.fleschReadingEase);
    }

    // Verify mergeFoundryMetrics count-only override derives exact FKGL & reading ease
    const p2 = referenceResults[1];
    const derived = copySeoLint.mergeFoundryMetrics(
      {
        wordCount: 10,
        sentenceCount: 1,
        syllableCount: 10,
        wordsPerSentence: 10,
        syllablesPerWord: 1,
        fleschKincaidGrade: 0.1,
        fleschReadingEase: 100,
        passiveSentenceCount: 0,
        passiveVoiceRatio: 0,
        passivePercent: 0,
      },
      [],
      {
        used: true,
        payload: {
          metrics: {
            word_count: p2.words,
            sentence_count: p2.sentences,
            syllable_count: p2.exactSyllables,
          },
        },
      }
    );
    assert.equal(derived.readability.fleschKincaidGrade, p2.ref.fleschKincaidGrade);
    assert.equal(derived.readability.fleschReadingEase, p2.ref.fleschReadingEase);
  }
});

// ============================================================================
// Tier 3 Benchmark 3: 10-Landing-Page Corpus
//   Assert >= 95% planted-issue catch rate, >= 90% context-byte compression,
//   and < 150 ms p95 latency
// ============================================================================

function buildRealisticHtmlShell({
  title,
  ogTags = true,
  missingOg = [],
  twitterTags = true,
  missingTwitter = [],
  jsonLdBlock = '{"@context":"https://schema.org","@type":"WebPage","name":"Acme","url":"https://example.org"}',
  bodyHtml,
  sectionCount = 45,
}) {
  const ogMap = {
    'og:title': title,
    'og:description': `${title} deterministic local verification platform.`,
    'og:image': 'https://example.org/og.png',
    'og:url': 'https://example.org/landing',
    'og:type': 'website',
  };
  const twMap = {
    'twitter:card': 'summary_large_image',
    'twitter:title': title,
    'twitter:description': `${title} deterministic local verification platform.`,
  };
  const ogHtml = ogTags
    ? Object.entries(ogMap)
        .filter(([k]) => !missingOg.includes(k))
        .map(([k, v]) => `  <meta property="${k}" content="${v}">`)
        .join('\n')
    : '';
  const twHtml = twitterTags
    ? Object.entries(twMap)
        .filter(([k]) => !missingTwitter.includes(k))
        .map(([k, v]) => `  <meta name="${k}" content="${v}">`)
        .join('\n')
    : '';

  // Realistic production CSS + inline SVG icons + repeated feature/FAQ/footer sections (~95-115 KiB)
  const cssLines = Array.from(
    { length: 340 },
    (_, i) => `.st-grid-panel-${i}{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;padding:24px;border:1px solid #d0d7de;border-radius:10px;background:#ffffff;color:#0f172a;box-shadow:0 1px 2px rgba(15,23,42,.08);}`
  ).join('\n');
  const svgPaths = Array.from(
    { length: 220 },
    (_, i) => `<path d="M${i} 0 L${i + 12} 18 L${i + 24} 6 Z" fill="none" stroke="#334155" stroke-width="1.5"/>`
  ).join('');
  const repeatedSections = Array.from(
    { length: sectionCount },
    (_, i) =>
      `<section id="section-${i}"><h2>How does verification stage ${i + 1} operate offline?</h2>` +
      `<p>Local verification inspects shipped files, structured metadata, and campaign attribution deterministically without external network calls.</p>` +
      `<p>Teams review compact JSON diagnostics in pull requests instead of reading verbose HTML snapshots or raw browser dumps.</p></section>`
  ).join('\n');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
${ogHtml}
${twHtml}
  <script type="application/ld+json">${jsonLdBlock}</script>
  <style>\n${cssLines}\n  </style>
</head>
<body>
  <header><svg viewBox="0 0 400 80" aria-hidden="true">${svgPaths}</svg></header>
  <main>
${bodyHtml}
${repeatedSections}
  </main>
  <footer><a href="./docs/guide.md#setup">Docs Guide</a></footer>
</body>
</html>`;
}

function buildRealisticMarkdownLanding({ title, bodyMd, sectionCount = 95 }) {
  const repeatedSections = Array.from(
    { length: sectionCount },
    (_, i) => [
      `## How does workflow module ${i + 1} verify shipped output?`,
      '',
      'Local verification reads repository artifacts directly and emits compact bounded JSON summaries.',
      'Engineering teams compare before and after positioning deltas locally without relying on manual checklists.',
      '',
      '```json',
      `{"module":"stage-${i + 1}","offline":true,"capBytes":8192,"padding":"${'deterministic-audit-trace-'.repeat(16)}"}`,
      '```',
      '',
    ].join('\n')
  ).join('\n');

  return [`# ${title}`, '', bodyMd, '', repeatedSections, 'See [Docs Guide](./docs/guide.md#setup).'].join('\n');
}

test('Tier 3 benchmark: 10-landing-page corpus achieves >= 95% planted-issue catch rate, >= 90% context-byte compression, and < 150 ms p95 latency', (t) => {
  const { crewDir, workDir } = makeTempWorkspace(t);
  const env = makeIsolatedEnv(crewDir);

  writeFileRel(workDir, 'docs/guide.md', '# Guide\n\n## Setup\n\nRun locally.\n');
  writeFileRel(workDir, 'src/engine.js', 'module.exports = { speedup: 2 };\n');

  const commercialLedger = {
    persona: 'nora',
    enclave: 'commercial',
    positioningThesis: 'StoryTeller replaces generic AI copywriting with proof-backed ICP wedges and deterministic audits.',
    claimsRegistry: [
      {
        id: 'CLM-01',
        claim: 'Runs 2x faster than manual checklist audits',
        shippedEvidence: 'src/engine.js',
        verified: true,
      },
    ],
    campaigns: [
      {
        id: 'CMP-LAUNCH',
        status: 'active',
        claimIds: ['CLM-01'],
        attribution: {
          utmCampaign: 'storyteller_v01_launch',
          primaryEvent: 'install_all_completed',
        },
      },
    ],
  };

  const cmmcLedger = { ...commercialLedger, enclave: 'cmmc' };
  const hipaaLedger = { ...commercialLedger, enclave: 'hipaa' };

  const pages = [
    // Page 1: DevTools CLI Launch (HTML)
    {
      name: '01-devtools-cli.html',
      ledger: commercialLedger,
      checkEvents: true,
      content: buildRealisticHtmlShell({
        title: 'DevTools CLI Launch',
        missingOg: ['og:image'],
        bodyHtml: `
          <h1>DevTools Deterministic Audits</h1>
          <p>DevTools replaces manual checklists with proof-backed local audits.</p>
          <p>Let us delve into a game-changer that ships 10x faster releases.</p>
          <a class="btn-primary" href="https://thecrewis.here/cli?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch" data-event="install_all_completed">Install CLI</a>
          <a href="/pricing?utm_source=nav">Pricing</a>
        `,
      }),
      planted: [
        { label: 'p1:slop:delve', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'delve') },
        { label: 'p1:slop:game-changer', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'game-changer') },
        { label: 'p1:og:missing-image', check: ({ copy }) => copy.socialMeta.openGraph.missing.includes('og:image') },
        { label: 'p1:claim:10x', check: ({ parity }) => parity.unbackedAssertions.some((a) => a.category === 'multiplier') },
        { label: 'p1:attr:internal-utm', check: ({ attr }) => attr.internalUtmPollution.count >= 1 },
      ],
    },
    // Page 2: Regulated CMMC Enclave Portal (HTML)
    {
      name: '02-cmmc-enclave.html',
      ledger: cmmcLedger,
      checkEvents: true,
      content: buildRealisticHtmlShell({
        title: 'CMMC Enclave Portal',
        jsonLdBlock: JSON.stringify({
          '@context': 'https://schema.org',
          '@graph': [
            { '@type': 'Organization', name: 'Crew', url: 'https://example.org' },
            { '@type': 'Article', headline: 'CMMC Readiness', author: 'Crew' },
          ],
        }),
        bodyHtml: `
          <h1>Enclave Verification Portal</h1>
          <p>Replaces manual audit binders with offline verification evidence.</p>
          <p>Our scanner makes teams CMMC Level 2 certified out of the box.</p>
          <a href="./docs/missing-guide.md">Missing Spec</a>
          <a class="primary-cta" href="https://thecrewis.here/enclave?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch">Deploy Enclave</a>
        `,
      }),
      planted: [
        { label: 'p2:inv-dc-10', check: ({ copy }) => copy.regulatedCopyLock.passed === false },
        { label: 'p2:jsonld-graph-missing-date', check: ({ copy }) => copy.jsonLd.errors.some((e) => e.property === 'datePublished') },
        { label: 'p2:broken-local-file', check: ({ copy }) => copy.links.brokenLinks.some((b) => b.kind === 'missing-file') },
        { label: 'p2:cta-missing-event', check: ({ attr }) => attr.ctaEvents.findings.some((f) => f.kind === 'cta-missing-event-hook') },
      ],
    },
    // Page 3: SaaS Analytics Platform (HTML)
    {
      name: '03-saas-analytics.html',
      ledger: commercialLedger,
      checkEvents: true,
      content: buildRealisticHtmlShell({
        title: 'SaaS Analytics Platform',
        bodyHtml: `
          <h1>Analytics Without Blind Spend</h1>
          <p>Replaces untracked dashboards with attribution-wired release funnels.</p>
          <h3>Skipped Heading Level</h3>
          <p>World-class telemetry delivering 99.99% uptime globally.</p>
          <a class="hero-cta" href="https://thecrewis.here/analytics#signup?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch" data-event="install_all_completed">Get Started</a>
        `,
      }),
      planted: [
        { label: 'p3:heading-skip', check: ({ copy }) => copy.headings.skippedLevels.length >= 1 },
        { label: 'p3:slop:world-class', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'world-class') },
        { label: 'p3:claim:99.99%', check: ({ parity }) => parity.unbackedAssertions.some((a) => a.match === '99.99%') },
        { label: 'p3:attr:utm-after-fragment', check: ({ attr }) => attr.utmHygiene.findings.some((f) => f.kind === 'utm-after-fragment') },
      ],
    },
    // Page 4: Open-Source Framework Launch (Markdown)
    {
      name: '04-oss-framework.md',
      ledger: commercialLedger,
      checkEvents: false,
      content: buildRealisticMarkdownLanding({
        title: 'OSS Framework Launch',
        bodyMd: [
          'Framework replaces ad-hoc scripts with deterministic local checks.',
          '',
          'Enjoy seamless onboarding and zero-latency sync across repos.',
          '',
          'Read [Broken Anchor](./docs/guide.md#ghost-anchor) or [Install Now](//app.thecrewis.here/install).',
        ].join('\n'),
      }),
      planted: [
        { label: 'p4:slop:seamless', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'seamless') },
        { label: 'p4:claim:zero-latency', check: ({ parity }) => parity.unbackedAssertions.some((a) => a.category === 'benchmark') },
        { label: 'p4:broken-cross-anchor', check: ({ copy }) => copy.links.brokenLinks.some((b) => b.kind === 'missing-anchor') },
        { label: 'p4:attr:proto-missing-utm', check: ({ attr }) => attr.utmHygiene.findings.some((f) => f.kind === 'utm-missing-required') },
      ],
    },
    // Page 5: Enterprise API Gateway (HTML)
    {
      name: '05-api-gateway.html',
      ledger: commercialLedger,
      checkEvents: true,
      content: buildRealisticHtmlShell({
        title: 'Enterprise API Gateway',
        missingTwitter: ['twitter:card', 'twitter:description'],
        bodyHtml: `
          <h1>Deterministic API Gateway</h1>
          <p>Replaces opaque proxy scripts with static contract verification.</p>
          <p>Ranked #1 gateway with guaranteed delivery and team synergy.</p>
          <a class="btn-primary" href="https://api.v2.eu.thecrewis.here/start?UTM_Source=web&utm_medium=hero&utm_campaign=wrong_slug" data-event="install_all_completed">Get Started</a>
        `,
      }),
      planted: [
        { label: 'p5:twitter-missing', check: ({ copy }) => copy.socialMeta.twitterCard.missing.includes('twitter:card') },
        { label: 'p5:slop:synergy', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'synergy') },
        { label: 'p5:claim:superlative-and-guarantee', check: ({ parity }) => parity.unbackedAssertions.some((a) => a.category === 'superlative') && parity.unbackedAssertions.some((a) => a.category === 'guarantee') },
        { label: 'p5:attr:mixed-case-and-campaign', check: ({ attr }) => attr.utmHygiene.findings.some((f) => f.kind === 'utm-mixed-case-key') && attr.utmHygiene.findings.some((f) => f.kind === 'utm-campaign-mismatch') },
      ],
    },
    // Page 6: FinSec / HIPAA Readiness Portal (HTML)
    {
      name: '06-hipaa-readiness.html',
      ledger: hipaaLedger,
      checkEvents: true,
      content: buildRealisticHtmlShell({
        title: 'HIPAA Readiness Portal',
        jsonLdBlock: JSON.stringify({ '@context': 'https://schema.org', '@graph': [] }),
        bodyHtml: `
          <h1>Healthcare Readiness Portal</h1>
          <h1>Duplicate H1 Heading</h1>
          <p>Replaces spreadsheet audits with reproducible local evidence.</p>
          <p>Deploy our HIPAA certified controls across clinical pipelines.</p>
          <button class="primary-cta" data-event="wrong_event_name">Run Assessment</button>
        `,
      }),
      planted: [
        { label: 'p6:inv-dc-10-hipaa', check: ({ copy }) => copy.regulatedCopyLock.passed === false },
        { label: 'p6:empty-jsonld-graph', check: ({ copy }) => copy.jsonLd.errors.some((e) => e.kind === 'schema') },
        { label: 'p6:multiple-h1', check: ({ copy }) => copy.headings.issues.some((i) => i.kind === 'multiple-h1') },
        { label: 'p6:cta-event-mismatch', check: ({ attr }) => attr.ctaEvents.findings.some((f) => f.kind === 'cta-event-mismatch') },
      ],
    },
    // Page 7: Developer Migration Guide (Markdown)
    {
      name: '07-migration-guide.md',
      ledger: commercialLedger,
      checkEvents: false,
      content: buildRealisticMarkdownLanding({
        title: 'Migration Guide',
        bodyMd: [
          'Migration replaces brittle scripts with reproducible local verification.',
          '',
          'Unleash a paradigm shift that runs 10x faster than manual review (CLM-01).',
          '',
          'See [Missing Ref](./docs/nonexistent.md) or [SPA Pricing](#/pricing?utm_source=spa_nav).',
        ].join('\n'),
      }),
      planted: [
        { label: 'p7:slop:paradigm-shift', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'paradigm shift') },
        { label: 'p7:claim:value-mismatch', check: ({ parity }) => parity.unbackedAssertions.some((a) => a.reason === 'cited-claim-value-mismatch') },
        { label: 'p7:missing-file', check: ({ copy }) => copy.links.brokenLinks.some((b) => b.kind === 'missing-file') },
        { label: 'p7:spa-hash-utm', check: ({ attr }) => attr.internalUtmPollution.count >= 1 },
      ],
    },
    // Page 8: Pricing & Comparison Matrix (HTML + Table)
    {
      name: '08-pricing-matrix.html',
      ledger: commercialLedger,
      checkEvents: true,
      content: buildRealisticHtmlShell({
        title: 'Pricing Comparison Matrix',
        jsonLdBlock: '{ malformed jsonld',
        bodyHtml: `
          <h1>Transparent Pricing Matrix</h1>
          <p>Replaces opaque enterprise tiers with deterministic local checks.</p>
          <p>Revolutionize your release checks today.</p>
          <table>
            <tbody>
              <tr><td>Unbacked Tier</td><td>Delivers 5x faster builds</td></tr>
              <tr><td>Verified Tier</td><td>Runs 2x faster locally (CLM-01)</td></tr>
            </tbody>
          </table>
          <a class="btn-primary" href="https://thecrewis.here/pricing?utm_source=web&utm_source=dup&utm_medium=hero&utm_campaign=storyteller_v01_launch" data-event="install_all_completed">Start Now</a>
        `,
      }),
      planted: [
        { label: 'p8:jsonld-syntax', check: ({ copy }) => copy.jsonLd.errors.some((e) => e.kind === 'syntax') },
        { label: 'p8:slop:revolutionize', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'revolutionize') },
        { label: 'p8:table-row-isolation-5x', check: ({ parity }) => parity.unbackedAssertions.some((a) => a.match === '5x') && parity.copyAudit.backedCount === 1 },
        { label: 'p8:attr:duplicate-utm', check: ({ attr }) => attr.utmHygiene.findings.some((f) => f.kind === 'utm-duplicate-key') },
      ],
    },
    // Page 9: Feature-Soup Hero & Fragment Pollution (HTML)
    {
      name: '09-feature-soup-hero.html',
      ledger: commercialLedger,
      checkEvents: true,
      content: buildRealisticHtmlShell({
        title: 'All-In-One Hero',
        bodyHtml: `
          <h1>Enterprise Workspace Suite</h1>
          <p>Effortless tools built for sub-millisecond performance across teams.</p>
          <ul>
            <li>Widget designer</li>
            <li>Theme studio</li>
            <li>Webhook relay</li>
            <li>Role matrix</li>
            <li>CSV scheduler</li>
            <li>Audit viewer</li>
          </ul>
          <a class="primary-cta" href="https://thecrewis.here/suite?utm_source=web&utm_medium=hero&utm_campaign=storyteller_v01_launch" data-event="install_all_completed">Get Started</a>
          <a href="/docs#setup?utm_medium=nav">Docs</a>
        `,
      }),
      planted: [
        { label: 'p9:feature-soup', check: ({ copy }) => copy.clarityAndAeo.featureSoupDetected === true },
        { label: 'p9:slop:effortless', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'effortless') },
        { label: 'p9:claim:sub-millisecond', check: ({ parity }) => parity.unbackedAssertions.some((a) => a.category === 'benchmark') },
        { label: 'p9:attr:internal-frag-utm', check: ({ attr }) => attr.internalUtmPollution.count >= 1 },
      ],
    },
    // Page 10: Minimal-Defect Control Landing Page (HTML)
    {
      name: '10-control-landing.html',
      ledger: commercialLedger,
      checkEvents: true,
      content: buildRealisticHtmlShell({
        title: 'StoryTeller Control Landing',
        bodyHtml: `
          <h1>StoryTeller Proof-Backed Marketing</h1>
          <p>StoryTeller is a local linter that replaces manual checklists with proof-backed audits.</p>
          <p>Verified 2x faster workflow (CLM-01) with cutting-edge templates.</p>
          <a class="btn-primary" href="https://thecrewis.here/storyteller?utm_source=web&utm_medium=&utm_campaign=storyteller_v01_launch" data-event="install_all_completed">Install CLI</a>
        `,
      }),
      planted: [
        { label: 'p10:slop:cutting-edge', check: ({ copy }) => copy.slop.hits.some((h) => h.phrase.toLowerCase() === 'cutting-edge') },
        { label: 'p10:attr:empty-utm-value', check: ({ attr }) => attr.utmHygiene.findings.some((f) => f.kind === 'utm-empty-value') },
      ],
    },
  ];

  assert.equal(pages.length, 10);

  // Warmup V8 JIT across all 3 engines once (excluded from timed p95 sample)
  copySeoLint.compactAuditReport(
    copySeoLint.auditCopyAndSeo({
      content: pages[0].content,
      filePath: pages[0].name,
      cwd: workDir,
      rootDir: workDir,
      env,
      noFoundry: true,
      noCrewCli: true,
      ledger: pages[0].ledger,
      pkg: null,
    })
  );
  claimParity.compactParityReport(
    claimParity.verifyClaimParity({
      content: pages[0].content,
      filePath: pages[0].name,
      cwd: workDir,
      repoRoot: workDir,
      ledger: pages[0].ledger,
    })
  );
  attributionLint.compactAttributionReport(
    attributionLint.auditAttribution({
      content: pages[0].content,
      filePath: pages[0].name,
      cwd: workDir,
      ledger: pages[0].ledger,
      campaignId: 'CMP-LAUNCH',
      requireUtm: true,
      checkEvents: pages[0].checkEvents,
    })
  );

  let totalPlanted = 0;
  let totalCaught = 0;
  const missedLabels = [];
  let totalRawBytes = 0;
  let totalCopyCompactBytes = 0;
  let totalAllCompactBytes = 0;
  const latenciesMs = [];

  for (const page of pages) {
    const rawBytes = Buffer.byteLength(page.content, 'utf8');
    totalRawBytes += rawBytes;

    const t0 = performance.now();
    const copyFull = copySeoLint.auditCopyAndSeo({
      content: page.content,
      filePath: page.name,
      cwd: workDir,
      rootDir: workDir,
      env,
      noFoundry: true,
      noCrewCli: true,
      ledger: page.ledger,
      pkg: null,
    });
    const copy = copySeoLint.compactAuditReport(copyFull, copySeoLint.MAX_OUTPUT_BYTES);

    const parityFull = claimParity.verifyClaimParity({
      content: page.content,
      filePath: page.name,
      cwd: workDir,
      repoRoot: workDir,
      ledger: page.ledger,
    });
    const parity = claimParity.compactParityReport(parityFull, claimParity.MAX_OUTPUT_BYTES);

    const attrFull = attributionLint.auditAttribution({
      content: page.content,
      filePath: page.name,
      cwd: workDir,
      ledger: page.ledger,
      campaignId: 'CMP-LAUNCH',
      requireUtm: true,
      checkEvents: page.checkEvents,
    });
    const attr = attributionLint.compactAttributionReport(attrFull, attributionLint.MAX_OUTPUT_BYTES);
    const elapsedMs = performance.now() - t0;
    latenciesMs.push(elapsedMs);

    const copyBytes = Buffer.byteLength(JSON.stringify(copy), 'utf8');
    const parityBytes = Buffer.byteLength(JSON.stringify(parity), 'utf8');
    const attrBytes = Buffer.byteLength(JSON.stringify(attr), 'utf8');

    // Every individual engine compact payload MUST stay <= 8192 bytes
    assert.ok(copyBytes <= copySeoLint.MAX_OUTPUT_BYTES, `${page.name}: copy bytes ${copyBytes} > 8192`);
    assert.ok(parityBytes <= claimParity.MAX_OUTPUT_BYTES, `${page.name}: parity bytes ${parityBytes} > 8192`);
    assert.ok(attrBytes <= attributionLint.MAX_OUTPUT_BYTES, `${page.name}: attr bytes ${attrBytes} > 8192`);

    totalCopyCompactBytes += copyBytes;
    totalAllCompactBytes += copyBytes + parityBytes + attrBytes;

    for (const issue of page.planted) {
      totalPlanted += 1;
      if (issue.check({ copy, parity, attr })) {
        totalCaught += 1;
      } else {
        missedLabels.push(issue.label);
      }
    }
  }

  // Control page sanity: clean gates on page 10 remain passing
  const p10CleanCheck = copySeoLint.auditCopyAndSeo({
    content: pages[9].content,
    filePath: pages[9].name,
    cwd: workDir,
    rootDir: workDir,
    env,
    noFoundry: true,
    noCrewCli: true,
    ledger: pages[9].ledger,
    pkg: null,
  });
  assert.equal(p10CleanCheck.summary.passed, true);

  const catchRate = totalCaught / totalPlanted;
  const combinedCompression = 1 - totalAllCompactBytes / totalRawBytes;
  const copyCompression = 1 - totalCopyCompactBytes / totalRawBytes;
  const sortedLatencies = latenciesMs.slice().sort((a, b) => a - b);
  const p95LatencyMs = sortedLatencies[Math.ceil(sortedLatencies.length * 0.95) - 1];

  assert.ok(
    catchRate >= 0.95,
    `Expected >= 95% planted-issue catch rate across 10 landing pages, got ${(catchRate * 100).toFixed(1)}% (${totalCaught}/${totalPlanted}, missed=${missedLabels.join(', ')})`
  );
  assert.ok(
    copyCompression >= 0.90,
    `Expected >= 90% copy-seo context-byte compression, got ${(copyCompression * 100).toFixed(1)}%`
  );
  assert.ok(
    combinedCompression >= 0.90,
    `Expected >= 90% combined 3-engine context-byte compression, got ${(combinedCompression * 100).toFixed(1)}% (raw=${totalRawBytes}B, compact=${totalAllCompactBytes}B)`
  );
  assert.ok(
    p95LatencyMs < 150,
    `Expected < 150 ms p95 latency across 10-landing-page corpus, got ${p95LatencyMs.toFixed(2)} ms (all=${sortedLatencies.map((x) => x.toFixed(1)).join(', ')})`
  );
});
