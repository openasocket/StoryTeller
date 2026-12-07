'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const BUILD_ASSETS_PATH = path.join(ROOT, 'scripts/build-assets.mjs');
const EXPECTED_SANS_STACK =
  "Inter, 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

let buildAssetsModPromise;
function loadBuildAssets() {
  if (!buildAssetsModPromise) {
    buildAssetsModPromise = import(pathToFileURL(BUILD_ASSETS_PATH).href);
  }
  return buildAssetsModPromise;
}

function collectSvgFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectSvgFiles(full));
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.svg')) {
      results.push(full);
    }
  }
  return results.sort();
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function canCreateSymlinks() {
  const dir = makeTempDir('storyteller-symlink-probe-');
  try {
    fs.symlinkSync(path.join(dir, 'missing-target'), path.join(dir, 'probe-link'));
    return true;
  } catch {
    return false;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('importing scripts/build-assets.mjs exports builders/validators without auto-running main', async () => {
  const logoPath = path.join(ROOT, 'assets/logo.svg');
  const beforeStat = fs.statSync(logoPath);

  const mod = await loadBuildAssets();
  assert.equal(typeof mod.escapeXml, 'function');
  assert.equal(typeof mod.assertValidSvgXml, 'function');
  assert.equal(typeof mod.buildLogoSvg, 'function');
  assert.equal(typeof mod.buildBadgeSvg, 'function');
  assert.equal(typeof mod.buildSealSvg, 'function');
  assert.equal(typeof mod.renderSealPng, 'function');
  assert.equal(typeof mod.decodePng, 'function');
  assert.equal(typeof mod.assertSafeTarget, 'function');
  assert.equal(typeof mod.buildAllAssets, 'function');
  assert.ok(mod.PALETTES && typeof mod.PALETTES === 'object');

  const afterStat = fs.statSync(logoPath);
  assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs, 'Importing build-assets.mjs must not rewrite assets on disk');
});

test('every assets/*.svg on disk is strictly well-formed XML with canonical seal 512x512 parity', async () => {
  const { assertValidSvgXml } = await loadBuildAssets();
  const assetsDir = path.join(ROOT, 'assets');
  const svgFiles = collectSvgFiles(assetsDir);

  assert.ok(svgFiles.length >= 21, `Expected at least 21 SVG assets, found ${svgFiles.length}`);

  for (const absPath of svgFiles) {
    const rel = path.relative(ROOT, absPath);
    const content = fs.readFileSync(absPath, 'utf8');
    assert.ok(content.trimStart().startsWith('<svg'), `${rel} must start directly with <svg`);
    assert.ok(content.trimEnd().endsWith('</svg>'), `${rel} must end with </svg>`);
    assert.doesNotThrow(() => assertValidSvgXml(content, rel), `${rel} failed strict XML well-formedness check`);

    if (path.basename(absPath).startsWith('seal')) {
      assert.ok(
        content.includes('viewBox="0 0 512 512" width="512" height="512"'),
        `${rel} must declare canonical 512x512 viewBox and dimensions`
      );
      const pairedPng = absPath.replace(/\.svg$/i, '.png');
      assert.ok(fs.existsSync(pairedPng), `${rel} must have paired PNG ${path.relative(ROOT, pairedPng)}`);
      const expectedHref = `href="data:image/png;base64,${fs.readFileSync(pairedPng).toString('base64')}"`;
      assert.ok(content.includes(expectedHref), `${rel} must embed exact lossless paired PNG for 1:1 parity`);
    }
  }

  // Optional native xmllint cross-check when available on host/CI
  const xmllintProbe = spawnSync('xmllint', ['--version'], { encoding: 'utf8' });
  if (xmllintProbe.status === 0 || (xmllintProbe.error == null && xmllintProbe.stderr)) {
    const lint = spawnSync('xmllint', ['--noout', ...svgFiles], { encoding: 'utf8' });
    assert.equal(lint.status, 0, `xmllint failed on assets/*.svg: ${lint.stderr}`);
  }
});

test('escapeXml escapes &, <, >, ", and \' cleanly', async () => {
  const { escapeXml } = await loadBuildAssets();

  assert.equal(escapeXml('SEO & <AEO> "Pro" \'Launch\''), 'SEO &amp; &lt;AEO&gt; &quot;Pro&quot; &#39;Launch&#39;');
  assert.equal(escapeXml('&<>"\''), '&amp;&lt;&gt;&quot;&#39;');
  assert.equal(escapeXml(''), '');
  assert.equal(escapeXml(null), '');
  assert.equal(escapeXml(undefined), '');
  assert.equal(escapeXml(42), '42');
  assert.equal(escapeXml('Crew✦ · NATE ↔ NORA'), 'Crew✦ · NATE ↔ NORA');
});

test('assertValidSvgXml accepts valid XML and rejects malformed XML edge cases', async () => {
  const { assertValidSvgXml } = await loadBuildAssets();

  // Valid cases
  assert.equal(
    assertValidSvgXml(
      '<svg xmlns="http://www.w3.org/2000/svg"><!-- safe comment --><text aria-label="A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos; &#39; &#x27;">Hello &amp; &#65;</text><rect x="0" y="0" /></svg>',
      'valid-fixture'
    ),
    true
  );

  // Unescaped ampersand in text & attributes
  assert.throws(
    () => assertValidSvgXml('<svg><text>SEO & AEO</text></svg>', 'bad-amp-text'),
    /unescaped "&"/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg aria-label="SEO & AEO"></svg>', 'bad-amp-attr'),
    /unescaped "&"/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg><text>&bogus;</text></svg>', 'bad-entity'),
    /unescaped "&"/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg><text>&#x;</text></svg>', 'bad-hex-entity'),
    /unescaped "&"/i
  );

  // Double-hyphen inside XML comments & unclosed comments
  assert.throws(
    () => assertValidSvgXml('<svg><!-- bad -- comment --></svg>', 'bad-comment-double-dash'),
    /illegal "--" inside XML comment/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg><!-- trailing dash ---></svg>', 'bad-comment-triple-dash'),
    /illegal "--" inside XML comment/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg><!-- unclosed comment</svg>', 'unclosed-comment'),
    /unclosed XML comment/i
  );

  // Unescaped '<' inside attribute value
  assert.throws(
    () => assertValidSvgXml('<svg aria-label="a < b"></svg>', 'lt-in-attr'),
    /unescaped "<" inside attribute/i
  );

  // Unbalanced, mismatched, or unclosed tags
  assert.throws(
    () => assertValidSvgXml('<svg><g><rect x="0" /></svg>', 'mismatched-tag'),
    /mismatched closing tag/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg><g></g>', 'unclosed-root'),
    /unclosed tag/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg></svg></svg>', 'extra-close'),
    /unexpected closing tag/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg x="1"', 'truncated-open-tag'),
    /unclosed tag/i
  );

  // Duplicate & unquoted attributes, wrong root, multiple roots, control chars
  assert.throws(
    () => assertValidSvgXml('<svg width="10" width="20"></svg>', 'dup-attr'),
    /duplicate attribute/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg width=10></svg>', 'unquoted-attr'),
    /unquoted attribute/i
  );
  assert.throws(
    () => assertValidSvgXml('<div></div>', 'non-svg-root'),
    /root element must be <svg>/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg></svg><svg></svg>', 'multi-root'),
    /multiple root elements/i
  );
  assert.throws(
    () => assertValidSvgXml('<svg>\x00</svg>', 'nul-char'),
    /illegal XML control characters/i
  );
});

test('buildLogoSvg, buildBadgeSvg, and buildSealSvg escape hostile inputs and produce valid XML', async () => {
  const { buildLogoSvg, buildBadgeSvg, buildSealSvg, assertValidSvgXml, PALETTES } =
    await loadBuildAssets();

  const hostileLabel = 'SEO & <AEO> "Pro" \'Launch\'';
  const hostilePalette = {
    ...PALETTES.nateLight,
    id: 'nate&"<evil>',
    theme: 'light & <dark>',
    displayName: 'NATE & <NORA> "Growth"',
  };
  const samplePath = 'M0 0 L10 10 Z';

  const logo = buildLogoSvg(hostilePalette, samplePath, samplePath, samplePath, hostileLabel);
  const badge = buildBadgeSvg(hostilePalette, hostileLabel);
  const seal = buildSealSvg(hostilePalette, Buffer.from('PNG-FIXTURE'), hostileLabel);

  for (const [name, svg] of [
    ['logo', logo],
    ['badge', badge],
    ['seal', seal],
  ]) {
    assert.doesNotThrow(() => assertValidSvgXml(svg, `hostile-${name}`), `${name} must pass XML validation`);
    assert.ok(svg.includes('SEO &amp; &lt;AEO&gt; &quot;Pro&quot; &#39;Launch&#39;'), `${name} must escape hostile text`);
    assert.ok(!svg.includes('<AEO>'), `${name} must not contain raw <AEO> tag`);
  }

  assert.ok(logo.includes(`font-family="${EXPECTED_SANS_STACK}"`), 'buildLogoSvg must use aligned sans-serif stack');
  assert.ok(badge.includes(`font-family="${EXPECTED_SANS_STACK}"`), 'buildBadgeSvg must use aligned sans-serif stack');
  assert.ok(seal.includes('viewBox="0 0 512 512" width="512" height="512"'), 'buildSealSvg must use 512x512 viewBox');
});

test('assertSafeTarget blocks protected paths, dangling symlinks, and symlinked parent directories', async (t) => {
  const { assertSafeTarget, buildAllAssets } = await loadBuildAssets();

  assert.throws(() => assertSafeTarget(path.join(ROOT, '.git', 'logo.svg')), /protected path/i);
  assert.throws(() => assertSafeTarget(path.join(ROOT, '.ai-audit', 'logo.svg')), /protected path/i);
  assert.throws(() => assertSafeTarget(path.join(ROOT, '.crew.json')), /protected path/i);

  if (!canCreateSymlinks()) {
    t.skip('Symlinks are not permitted in this environment');
    return;
  }

  const tmp = makeTempDir('storyteller-assets-symlink-');
  try {
    // 1. Dangling symlink at target SVG file
    const assetsDir = path.join(tmp, 'assets');
    fs.mkdirSync(assetsDir, { recursive: true });
    const danglingSvg = path.join(assetsDir, 'logo.svg');
    fs.symlinkSync(path.join(tmp, 'nonexistent-dir', 'outside.svg'), danglingSvg);
    assert.equal(fs.existsSync(danglingSvg), false, 'Precondition: symlink must be dangling');
    assert.throws(
      () => assertSafeTarget(danglingSvg, tmp),
      /symlinked asset path/i,
      'assertSafeTarget must reject dangling symlinks via lstatSync'
    );
    assert.throws(
      () => assertSafeTarget(danglingSvg),
      /symlinked asset path/i,
      'assertSafeTarget (1-arg) must also reject dangling symlinks'
    );

    // 2. Symlinked assets/icons directory
    const iconsLink = path.join(assetsDir, 'icons');
    fs.symlinkSync(path.join(tmp, 'nonexistent-icons'), iconsLink);
    assert.throws(
      () => assertSafeTarget(path.join(iconsLink, 'icon-512.png'), tmp),
      /symlinked asset path/i,
      'assertSafeTarget must reject symlinked assets/icons parent directory'
    );

    // 3. Symlinked assets/ directory blocks buildAllAssets before mkdirSync/write
    const tmp2 = makeTempDir('storyteller-assets-dirlink-');
    try {
      const outside = path.join(tmp2, 'outside');
      fs.mkdirSync(outside, { recursive: true });
      fs.symlinkSync(outside, path.join(tmp2, 'assets'));
      assert.throws(
        () => buildAllAssets(tmp2, { svgOnly: true }),
        /symlinked asset path/i,
        'buildAllAssets must refuse symlinked assets/ directory'
      );
      assert.deepEqual(fs.readdirSync(outside), [], 'No files may be written through symlinked assets/ dir');
    } finally {
      fs.rmSync(tmp2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('buildAllAssets({ svgOnly: true }) writes 21 strictly valid SVGs in an isolated temp directory', async () => {
  const { buildAllAssets, assertValidSvgXml } = await loadBuildAssets();
  const tmp = makeTempDir('storyteller-svg-build-');
  try {
    const written = buildAllAssets(tmp, { svgOnly: true });
    assert.equal(written.length, 21, 'svgOnly build must generate all 21 SVG assets');
    for (const item of written) {
      assert.ok(item.path.endsWith('.svg'));
      const content = fs.readFileSync(path.join(tmp, item.path), 'utf8');
      assert.doesNotThrow(() => assertValidSvgXml(content, item.path));
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('all 9 verification seal PNGs are 512x512 RGBA with transparent outer canvas and light-identity polarity', async () => {
  const { decodePng } = await loadBuildAssets();
  const sealPngs = [
    'assets/seal.png',
    'assets/seal-light.png',
    'assets/seal-dark.png',
    'assets/seal-nate.png',
    'assets/seal-nate-light.png',
    'assets/seal-nate-dark.png',
    'assets/seal-nora.png',
    'assets/seal-nora-light.png',
    'assets/seal-nora-dark.png',
  ];

  for (const rel of sealPngs) {
    const buf = fs.readFileSync(path.join(ROOT, rel));
    const decoded = decodePng(buf);
    assert.equal(decoded.width, 512, `${rel} must be 512px wide`);
    assert.equal(decoded.height, 512, `${rel} must be 512px tall`);
    // All 4 outer corners must be fully transparent (rgba 0,0,0,0) outside the serrated teeth
    for (const [x, y] of [[0, 0], [511, 0], [0, 511], [511, 511]]) {
      const a = decoded.data[(y * 512 + x) * 4 + 3];
      assert.equal(a, 0, `${rel} corner (${x},${y}) must be transparent`);
    }
    // Center medallion pixel must be opaque
    const centerA = decoded.data[(256 * 512 + 256) * 4 + 3];
    assert.equal(centerA, 255, `${rel} center pixel must be opaque`);
  }

  // Light-identity polarity contract: default = light = nate = nate-light; dark = nate-dark; nora = nora-light
  const readBin = (rel) => fs.readFileSync(path.join(ROOT, rel));
  assert.deepEqual(readBin('assets/seal.png'), readBin('assets/seal-light.png'));
  assert.deepEqual(readBin('assets/seal.png'), readBin('assets/seal-nate.png'));
  assert.deepEqual(readBin('assets/seal.png'), readBin('assets/seal-nate-light.png'));
  assert.deepEqual(readBin('assets/seal-dark.png'), readBin('assets/seal-nate-dark.png'));
  assert.deepEqual(readBin('assets/seal-nora.png'), readBin('assets/seal-nora-light.png'));
  assert.notDeepEqual(readBin('assets/seal-light.png'), readBin('assets/seal-dark.png'));
  assert.notDeepEqual(readBin('assets/seal-nate.png'), readBin('assets/seal-nora.png'));
});

test('default SVG logo, badge, and seal assets default to Narrative Nate while preserving Narrative Nora alter-ego variants', () => {
  const pairedDefaults = [
    ['assets/logo.svg', 'assets/logo-nate.svg', 'NARRATIVE NATE · GROWTH SQUAD'],
    ['assets/logo-dark.svg', 'assets/logo-nate-dark.svg', 'NARRATIVE NATE · LAUNCH NIGHT'],
    ['assets/badge.svg', 'assets/badge-nate.svg', 'STORYTELLER · NATE'],
    ['assets/badge-dark.svg', 'assets/badge-nate-dark.svg', 'STORYTELLER · NATE'],
    ['assets/seal.svg', 'assets/seal-light.svg', 'NARRATIVE NATE'],
    ['assets/seal.svg', 'assets/seal-nate.svg', 'NARRATIVE NATE'],
    ['assets/seal.svg', 'assets/seal-nate-light.svg', 'NARRATIVE NATE'],
    ['assets/seal-dark.svg', 'assets/seal-nate-dark.svg', 'NARRATIVE NATE'],
  ];

  for (const [defaultRel, nateRel, expectedLabel] of pairedDefaults) {
    const defaultSvg = fs.readFileSync(path.join(ROOT, defaultRel), 'utf8');
    const nateSvg = fs.readFileSync(path.join(ROOT, nateRel), 'utf8');
    assert.equal(defaultSvg, nateSvg, `${defaultRel} must match ${nateRel} as the Narrative Nate default`);
    assert.ok(defaultSvg.includes(expectedLabel), `${defaultRel} must render "${expectedLabel}"`);
    assert.equal(defaultSvg.includes('NORA'), false, `${defaultRel} default mark must center Narrative Nate`);
  }

  const noraVariants = [
    ['assets/logo-nora.svg', 'NARRATIVE NORA · GROWTH SQUAD'],
    ['assets/logo-nora-dark.svg', 'NARRATIVE NORA · LAUNCH NIGHT'],
    ['assets/badge-nora.svg', 'STORYTELLER · NORA'],
    ['assets/badge-nora-dark.svg', 'STORYTELLER · NORA'],
    ['assets/seal-nora.svg', 'NARRATIVE NORA'],
    ['assets/seal-nora-light.svg', 'NARRATIVE NORA'],
    ['assets/seal-nora-dark.svg', 'NARRATIVE NORA'],
  ];
  for (const [noraRel, expectedLabel] of noraVariants) {
    const noraSvg = fs.readFileSync(path.join(ROOT, noraRel), 'utf8');
    assert.ok(noraSvg.includes(expectedLabel), `${noraRel} must preserve Narrative Nora alter-ego label`);
  }
  assert.equal(
    fs.readFileSync(path.join(ROOT, 'assets/seal-nora.svg'), 'utf8'),
    fs.readFileSync(path.join(ROOT, 'assets/seal-nora-light.svg'), 'utf8'),
    'assets/seal-nora.svg must match assets/seal-nora-light.svg as light-identity default'
  );
});
