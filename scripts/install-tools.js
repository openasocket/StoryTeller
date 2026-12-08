#!/usr/bin/env node
'use strict';
/**
 * StoryTeller Cross-Platform Local CLI Tool Installer (macOS / Linux / Windows).
 *
 * Explicit, opt-in user-invoked installer for StoryTeller's optional local CLI
 * accelerators (`lychee`, `lighthouse`, `jq`, `html-validate`, `crew-graph`). Never invoked
 * automatically from hooks, `engine/cli-runner.js`, or normal agent turns.
 *
 * Security invariants:
 *  - `shell: false` everywhere (strict argv arrays; zero shell interpolation or remote pipe-to-shell installers)
 *  - Scrubbed child environment stripping `SCRUBBED_ENV_KEYS` and any `DYLD_*` key
 *  - Windows `.cmd`/`.bat` -> sibling `.ps1` safe invocation via `resolveWindowsSafeInvocation`
 *  - SHA-256-verified HTTPS release downloads from `openasocket/crew-graph` with strict host allowlist
 *  - Option A CrewFlashMob deferral: yields `crew-graph` management when `$CREW_CONFIG_DIR/graph-owner.json` has `owner: "crew-flashmob"`
 *  - Fail-closed exit code `2` on unknown flags, categories, tool IDs, or platforms
 *  - Compact JSON output strictly capped at `<= 8192` bytes by default
 */

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');
const {
  assertNoAncestorSymlinks,
  assertNotSymlinkIfExists,
  getHomeDir,
  resolveCrewConfigDir,
  writeAtomicNoFollow,
} = require('../lib/fs-safe');
const { findSecret } = require('../hooks/guard');
const {
  CREW_GRAPH_REPO_URL,
  FLASHMOB_OWNER,
  findExecutableOnPath,
  readGraphOwner,
} = require('../hooks/tooling');
const {
  MAX_DATASET_OUTPUT_BYTES,
  truncateUtf8String,
  scrubSecretsInString,
  scrubSecretsInValue,
} = require('../engine/datasets');

const MAX_OUTPUT_BYTES = MAX_DATASET_OUTPUT_BYTES; // 8192
const MAX_INSTALL_BUFFER_BYTES = 10 * 1024 * 1024; // 10 MiB bounded capture
const MAX_STDERR_BYTES = 1024;
const MAX_RELEASE_REDIRECTS = 5;
const MAX_CHECKSUMS_BYTES = 256 * 1024;
const MAX_RELEASE_ARCHIVE_BYTES = 16 * 1024 * 1024;
const MAX_RELEASE_BINARY_BYTES = 8 * 1024 * 1024;
const DEFAULT_HTTPS_TIMEOUT_MS = 30000;
const HEX_SHA256_RE = /^[a-fA-F0-9]{64}$/;
const SAFE_BINARY_NAME_RE = /^[A-Za-z0-9._-]+$/;
const SAFE_WIN_PATHEXT = Object.freeze(new Set(['.exe', '.cmd', '.bat']));
const CONTROL_CHAR_RE = /[\r\n\0]/;

const CREW_GRAPH_RELEASES_BASE = `${CREW_GRAPH_REPO_URL}/releases/latest/download`;
const ALLOWED_RELEASE_HOSTS = Object.freeze(
  new Set([
    'github.com',
    'objects.githubusercontent.com',
    'release-assets.githubusercontent.com',
    'github-releases.githubusercontent.com',
  ])
);

const CREW_GRAPH_RELEASE_TARGETS = Object.freeze({
  'darwin:arm64': Object.freeze({
    target: 'aarch64-apple-darwin',
    assetName: 'crew-graph-aarch64-apple-darwin.tar.gz',
    binaryName: 'crew-graph',
  }),
  'darwin:x64': Object.freeze({
    target: 'x86_64-apple-darwin',
    assetName: 'crew-graph-x86_64-apple-darwin.tar.gz',
    binaryName: 'crew-graph',
  }),
  'linux:x64': Object.freeze({
    target: 'x86_64-unknown-linux-gnu',
    assetName: 'crew-graph-x86_64-unknown-linux-gnu.tar.gz',
    binaryName: 'crew-graph',
  }),
  'linux:arm64': Object.freeze({
    target: 'aarch64-unknown-linux-gnu',
    assetName: 'crew-graph-aarch64-unknown-linux-gnu.tar.gz',
    binaryName: 'crew-graph',
  }),
  'win32:x64': Object.freeze({
    target: 'x86_64-pc-windows-msvc',
    assetName: 'crew-graph-x86_64-pc-windows-msvc.zip',
    binaryName: 'crew-graph.exe',
  }),
});

const VALID_CATEGORIES = Object.freeze(
  new Set(['links', 'seo-perf', 'data', 'markup', 'graph', 'core', 'optional', 'all'])
);

const SCRUBBED_ENV_KEYS = Object.freeze(
  new Set([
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
    'BASH_ENV',
    'ENV',
    'PROMPT_COMMAND',
    'CDPATH',
    'ZDOTDIR',
    'GIT_SSH_COMMAND',
    'GIT_SSH',
    'GIT_EXEC_PATH',
    'GIT_CONFIG_PARAMETERS',
    'GIT_CONFIG_COUNT',
    'GIT_CONFIG_GLOBAL',
    'GIT_ASKPASS',
    'SSH_ASKPASS',
    'SUDO_ASKPASS',
    'NPM_CONFIG_SCRIPT_SHELL',
    'CARGO_BUILD_RUSTC_WRAPPER',
    'RUSTC_WRAPPER',
    'RUSTC',
  ])
);

const ALLOWED_INSTALLER_ENV_KEYS = Object.freeze(
  new Set([
    'PATH',
    'HOME',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'XDG_CONFIG_HOME',
    'XDG_CACHE_HOME',
    'XDG_DATA_HOME',
    'CREW_CONFIG_DIR',
    'TMPDIR',
    'TEMP',
    'TMP',
    'LANG',
    'TERM',
    'NO_COLOR',
    'COLORTERM',
    'TZ',
    'USER',
    'LOGNAME',
    'SHELL',
    'SYSTEMROOT',
    'COMSPEC',
    'PATHEXT',
    'WINDIR',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'COMMONPROGRAMFILES',
    'GIT_CONFIG_NOSYSTEM',
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'ALL_PROXY',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'NPM_CONFIG_PREFIX',
    'NPM_CONFIG_CACHE',
    'NPM_CONFIG_REGISTRY',
    'HOMEBREW_PREFIX',
    'HOMEBREW_CELLAR',
    'HOMEBREW_REPOSITORY',
    'HOMEBREW_NO_AUTO_UPDATE',
    'HOMEBREW_NO_ANALYTICS',
    'SCOOP',
    'SCOOP_GLOBAL',
    'CHOCOLATEYINSTALL',
    'DEBIAN_FRONTEND',
  ])
);

const CANONICAL_UPPER_ENV_KEYS = Object.freeze(
  new Set([
    'PATH',
    'PATHEXT',
    'SYSTEMROOT',
    'APPDATA',
    'LOCALAPPDATA',
    'USERPROFILE',
    'HOME',
    'GIT_CONFIG_NOSYSTEM',
    'NPM_CONFIG_PREFIX',
  ])
);

const TOOL_CATALOG = Object.freeze({
  lychee: Object.freeze({
    id: 'lychee',
    category: 'links',
    core: true,
    binaries: Object.freeze(['lychee']),
    description: 'Fast broken-link checker for Markdown, HTML, and URLs',
    homepage: 'https://lychee.cli.rs/installation/',
  }),
  lighthouse: Object.freeze({
    id: 'lighthouse',
    category: 'seo-perf',
    core: true,
    binaries: Object.freeze(['lighthouse']),
    description: 'SEO, accessibility, and Core Web Vitals auditor',
    homepage: 'https://github.com/GoogleChrome/lighthouse',
  }),
  jq: Object.freeze({
    id: 'jq',
    category: 'data',
    core: true,
    binaries: Object.freeze(['jq']),
    description: 'Deterministic JSON processor for attribution and report payloads',
    homepage: 'https://jqlang.org/download/',
  }),
  'html-validate': Object.freeze({
    id: 'html-validate',
    category: 'markup',
    core: false,
    binaries: Object.freeze(['html-validate']),
    description: 'Optional HTML5 and semantic markup validator',
    homepage: 'https://html-validate.org/usage/cli.html',
  }),
  'crew-graph': Object.freeze({
    id: 'crew-graph',
    category: 'graph',
    core: false,
    binaries: Object.freeze(['crew-graph']),
    description:
      'Standalone pure-Rust 25-language code-graph builder (AGPL-3.0-only) producing .crew/graph.json',
    homepage: CREW_GRAPH_REPO_URL,
  }),
});

// Each recipe strategy has:
//   manager: key in PACKAGE_MANAGER_BINARIES
//   args: strict argv array passed with shell: false
//   needsRoot?: true when Linux system package manager requires root/sudo
//   userPrefixAware?: true when npm supports user-prefix installation on POSIX
//   note?: optional platform guidance
const TOOL_INSTALL_RECIPES = Object.freeze({
  lychee: Object.freeze({
    homepage: TOOL_CATALOG.lychee.homepage,
    darwin: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'lychee']) }),
      Object.freeze({ manager: 'cargo', args: Object.freeze(['install', 'lychee', '--locked']) }),
    ]),
    linux: Object.freeze([
      Object.freeze({ manager: 'cargo', args: Object.freeze(['install', 'lychee', '--locked']) }),
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'lychee']) }),
      Object.freeze({ manager: 'pacman', args: Object.freeze(['-S', '--noconfirm', 'lychee']), needsRoot: true }),
      Object.freeze({ manager: 'apt', args: Object.freeze(['install', '-y', 'lychee']), needsRoot: true }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'winget',
        args: Object.freeze([
          'install',
          '--id',
          'lycheeverse.lychee',
          '-e',
          '--accept-package-agreements',
          '--accept-source-agreements',
        ]),
      }),
      Object.freeze({ manager: 'scoop', args: Object.freeze(['install', 'lychee']) }),
      Object.freeze({ manager: 'cargo', args: Object.freeze(['install', 'lychee', '--locked']) }),
    ]),
  }),
  lighthouse: Object.freeze({
    homepage: TOOL_CATALOG.lighthouse.homepage,
    darwin: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '-g', 'lighthouse']),
        userPrefixAware: true,
      }),
    ]),
    linux: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '-g', 'lighthouse']),
        userPrefixAware: true,
      }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '-g', 'lighthouse']),
      }),
    ]),
  }),
  jq: Object.freeze({
    homepage: TOOL_CATALOG.jq.homepage,
    darwin: Object.freeze([
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'jq']) }),
    ]),
    linux: Object.freeze([
      Object.freeze({ manager: 'apt', args: Object.freeze(['install', '-y', 'jq']), needsRoot: true }),
      Object.freeze({ manager: 'dnf', args: Object.freeze(['install', '-y', 'jq']), needsRoot: true }),
      Object.freeze({ manager: 'pacman', args: Object.freeze(['-S', '--noconfirm', 'jq']), needsRoot: true }),
      Object.freeze({ manager: 'brew', args: Object.freeze(['install', 'jq']) }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'winget',
        args: Object.freeze([
          'install',
          '--id',
          'jqlang.jq',
          '-e',
          '--accept-package-agreements',
          '--accept-source-agreements',
        ]),
      }),
      Object.freeze({ manager: 'scoop', args: Object.freeze(['install', 'jq']) }),
      Object.freeze({ manager: 'choco', args: Object.freeze(['install', 'jq', '-y']) }),
    ]),
  }),
  'html-validate': Object.freeze({
    homepage: TOOL_CATALOG['html-validate'].homepage,
    darwin: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '-g', 'html-validate']),
        userPrefixAware: true,
      }),
    ]),
    linux: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '-g', 'html-validate']),
        userPrefixAware: true,
      }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'npm',
        args: Object.freeze(['install', '-g', 'html-validate']),
      }),
    ]),
  }),
  'crew-graph': Object.freeze({
    homepage: CREW_GRAPH_REPO_URL,
    darwin: Object.freeze([
      Object.freeze({
        manager: 'github-release',
        args: Object.freeze([]),
        note: 'Downloads SHA-256-verified prebuilt crew-graph binary from openasocket/crew-graph releases into ~/.local/bin.',
      }),
      Object.freeze({
        manager: 'cargo',
        args: Object.freeze([
          'install',
          '--git',
          `${CREW_GRAPH_REPO_URL}.git`,
          '--locked',
          'crew-graph',
        ]),
        note: 'Builds crew-graph (25 languages, zero C deps) from source into ~/.cargo/bin.',
      }),
    ]),
    linux: Object.freeze([
      Object.freeze({
        manager: 'github-release',
        args: Object.freeze([]),
        note: 'Downloads SHA-256-verified prebuilt crew-graph binary from openasocket/crew-graph releases into ~/.local/bin.',
      }),
      Object.freeze({
        manager: 'cargo',
        args: Object.freeze([
          'install',
          '--git',
          `${CREW_GRAPH_REPO_URL}.git`,
          '--locked',
          'crew-graph',
        ]),
        note: 'Builds crew-graph (25 languages, zero C deps) from source into ~/.cargo/bin.',
      }),
    ]),
    win32: Object.freeze([
      Object.freeze({
        manager: 'github-release',
        args: Object.freeze([]),
        note: 'Downloads SHA-256-verified prebuilt crew-graph.exe binary from openasocket/crew-graph releases into %USERPROFILE%\\.local\\bin.',
      }),
      Object.freeze({
        manager: 'cargo',
        args: Object.freeze([
          'install',
          '--git',
          `${CREW_GRAPH_REPO_URL}.git`,
          '--locked',
          'crew-graph',
        ]),
        note: 'Builds crew-graph (25 languages, zero C deps) from source into %USERPROFILE%\\.cargo\\bin.',
      }),
    ]),
  }),
});

const PACKAGE_MANAGER_BINARIES = Object.freeze({
  brew: Object.freeze(['brew']),
  cargo: Object.freeze(['cargo']),
  npm: Object.freeze(['npm']),
  apt: Object.freeze(['apt-get']),
  dnf: Object.freeze(['dnf']),
  pacman: Object.freeze(['pacman']),
  winget: Object.freeze(['winget']),
  scoop: Object.freeze(['scoop']),
  choco: Object.freeze(['choco']),
  sudo: Object.freeze(['sudo']),
});

function createCliError(message, exitCode = 2) {
  const err = new Error(message);
  err.exitCode = exitCode;
  return err;
}

function filterWindowsPathext(rawPathext) {
  const parsed =
    typeof rawPathext === 'string' && rawPathext.trim()
      ? rawPathext
          .split(';')
          .map((e) => e.trim().toLowerCase())
          .filter((e) => SAFE_WIN_PATHEXT.has(e))
      : [];
  return parsed.length > 0 ? parsed : ['.exe', '.cmd', '.bat'];
}

function getEnvValue(env, targetKey) {
  if (!env || typeof env !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(env, targetKey) && env[targetKey] !== undefined) {
    return env[targetKey];
  }
  const upper = String(targetKey).toUpperCase();
  for (const [k, v] of Object.entries(env)) {
    if (v !== undefined && k.toUpperCase() === upper) {
      return v;
    }
  }
  return undefined;
}

/**
 * Strip dynamic linker, runtime injection, shell init, package-manager hooks, and
 * ambient secrets before spawning any package manager or child process.
 */
function scrubChildEnv(env = process.env) {
  const source = env && typeof env === 'object' ? env : {};
  const clean = {};
  for (const [key, val] of Object.entries(source)) {
    if (val === undefined || val === null) continue;
    const upper = key.toUpperCase();
    if (SCRUBBED_ENV_KEYS.has(upper) || upper.startsWith('DYLD_') || upper.startsWith('LD_')) {
      continue;
    }
    if (!ALLOWED_INSTALLER_ENV_KEYS.has(upper) && !upper.startsWith('LC_')) {
      continue;
    }
    const strVal = String(val);
    if (findSecret(strVal, 'full')) {
      continue;
    }
    const outKey = CANONICAL_UPPER_ENV_KEYS.has(upper) ? upper : key;
    clean[outKey] = strVal;
  }
  clean.GIT_CONFIG_NOSYSTEM = '1';
  return clean;
}

function getDefaultExtraDirs(platform, env = process.env) {
  const home = getHomeDir(env);
  const crewBinDir = path.join(resolveCrewConfigDir(env), 'bin');
  if (platform === 'win32') {
    const rawAppData = getEnvValue(env, 'APPDATA');
    const appData =
      typeof rawAppData === 'string' && rawAppData.trim()
        ? rawAppData.trim()
        : path.join(home, 'AppData', 'Roaming');
    return [
      path.join(home, 'scoop', 'shims'),
      path.join(home, '.cargo', 'bin'),
      path.join(home, '.local', 'bin'),
      crewBinDir,
      path.join(appData, 'npm'),
    ];
  }
  return [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.posix.join('/', 'home', 'linuxbrew', '.linuxbrew', 'bin'),
    path.join(home, '.local', 'bin'),
    crewBinDir,
    path.join(home, '.cargo', 'bin'),
    path.join(home, '.npm-global', 'bin'),
  ];
}

/**
 * Locate an executable on PATH (and optional standard user-space directories).
 * Reuses `hooks/tooling.js:findExecutableOnPath` for native-platform lookups.
 */
function findExecutable(binName, env = process.env, options = {}) {
  if (typeof binName !== 'string' || !SAFE_BINARY_NAME_RE.test(binName)) {
    return null;
  }
  const safeEnv = env || process.env;
  const platform = options.platform || process.platform;
  const isWin = platform === 'win32';
  const sep = isWin ? ';' : ':';
  const includeDefaultDirs = options.includeDefaultDirs !== false;
  const customExts = Array.isArray(options.exts) && options.exts.length > 0 ? options.exts : null;
  const rawPath = String(getEnvValue(safeEnv, 'PATH') || '');

  if (platform === process.platform && !customExts) {
    const normalizedEnv = { ...safeEnv, PATH: rawPath };
    const onPath = findExecutableOnPath(binName, normalizedEnv);
    if (onPath) return onPath;
    if (!includeDefaultDirs) return null;
    const extraDirs = getDefaultExtraDirs(platform, safeEnv);
    return findExecutableOnPath(binName, {
      ...normalizedEnv,
      PATH: extraDirs.join(sep),
    });
  }

  const rawDirs = rawPath.split(sep).filter(Boolean);
  const extraDirs = includeDefaultDirs ? getDefaultExtraDirs(platform, safeEnv) : [];
  const dirs = [...new Set([...rawDirs, ...extraDirs])];
  const exts = customExts
    ? customExts
    : isWin
      ? filterWindowsPathext(getEnvValue(safeEnv, 'PATHEXT'))
      : [''];

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = path.join(dir, isWin ? `${binName}${ext}` : binName);
      try {
        const st = fs.statSync(candidate);
        if (!st.isFile()) continue;
        if (!isWin) fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {
        continue;
      }
    }
  }
  return null;
}

function detectPackageManagers(env = process.env, options = {}) {
  const platform = options.platform || process.platform;
  const detected = {};
  for (const [mgr, bins] of Object.entries(PACKAGE_MANAGER_BINARIES)) {
    for (const bin of bins) {
      const found = findExecutable(bin, env, {
        platform,
        includeDefaultDirs: options.includeDefaultDirs,
      });
      if (found) {
        detected[mgr] = found;
        break;
      }
    }
  }
  return detected;
}

function detectToolBinary(toolId, env = process.env, options = {}) {
  const spec = TOOL_CATALOG[toolId];
  if (!spec) return null;
  for (const bin of spec.binaries) {
    const found = findExecutable(bin, env, options);
    if (found) return found;
  }
  return null;
}

function normalizePlatform(rawPlatform) {
  const p = String(rawPlatform || process.platform).trim().toLowerCase();
  if (p === 'macos' || p === 'mac' || p === 'osx' || p === 'darwin') return 'darwin';
  if (p === 'linux') return 'linux';
  if (p === 'windows' || p === 'win' || p === 'win32') return 'win32';
  throw createCliError(
    `Unsupported platform "${rawPlatform}". Expected darwin, linux, or win32.`,
    2
  );
}

function normalizeArch(rawArch) {
  const a = String(rawArch || process.arch).trim().toLowerCase();
  if (a === 'aarch64' || a === 'arm64') return 'arm64';
  if (a === 'x86_64' || a === 'amd64' || a === 'x64') return 'x64';
  return a;
}

function isEnclaveOrOfflineEnv(env = process.env) {
  const safeEnv = env || process.env;
  const enc = String(getEnvValue(safeEnv, 'CREW_ENCLAVE') || '').trim().toLowerCase();
  const off = String(getEnvValue(safeEnv, 'CREW_OFFLINE') || '').trim().toLowerCase();
  return (
    (enc !== '' && enc !== '0' && enc !== 'false' && enc !== 'off') ||
    (off !== '' && off !== '0' && off !== 'false' && off !== 'off')
  );
}

function getCrewGraphReleaseAsset(platform, arch) {
  const plat = normalizePlatform(platform);
  const resolvedArch = normalizeArch(arch);
  const spec = CREW_GRAPH_RELEASE_TARGETS[`${plat}:${resolvedArch}`];
  if (!spec) return null;
  return {
    platform: plat,
    arch: resolvedArch,
    target: spec.target,
    assetName: spec.assetName,
    binaryName: spec.binaryName,
    downloadUrl: `${CREW_GRAPH_RELEASES_BASE}/${spec.assetName}`,
    checksumsUrl: `${CREW_GRAPH_RELEASES_BASE}/SHA256SUMS.txt`,
  };
}

function validateReleaseHttpsUrl(rawUrl, allowedHosts = ALLOWED_RELEASE_HOSTS) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    throw new Error(`Invalid release download URL: ${String(rawUrl)}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`Refusing non-HTTPS release URL: ${parsed.protocol}`);
  }
  if (parsed.username || parsed.password) {
    throw new Error('Refusing release URL containing embedded credentials');
  }
  const host = parsed.hostname.toLowerCase();
  if (!allowedHosts.has(host)) {
    throw new Error(`Refusing untrusted release host "${host}"`);
  }
  return parsed;
}

function parseSha256Sums(checksumsText, targetAsset) {
  if (typeof checksumsText !== 'string' || !checksumsText.trim()) {
    throw new Error('Empty or invalid SHA256SUMS.txt content');
  }
  if (Buffer.byteLength(checksumsText, 'utf8') > MAX_CHECKSUMS_BYTES) {
    throw new Error(`Oversized SHA256SUMS.txt content (> ${MAX_CHECKSUMS_BYTES} bytes)`);
  }
  let matchedHex = null;
  for (const rawLine of checksumsText.replace(/\r\n/g, '\n').split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const sepIdx = line.search(/[ \t]/);
    if (sepIdx <= 0) continue;
    const digest = line.slice(0, sepIdx).trim().toLowerCase();
    let name = line.slice(sepIdx).trim();
    if (name.startsWith('*')) name = name.slice(1);
    if (name.startsWith('./')) name = name.slice(2);
    if (!HEX_SHA256_RE.test(digest)) continue;
    if (name === targetAsset || path.posix.basename(name) === targetAsset) {
      if (matchedHex && matchedHex !== digest) {
        throw new Error(`Conflicting SHA-256 entries in SHA256SUMS.txt for ${targetAsset}`);
      }
      matchedHex = digest;
    }
  }
  if (!matchedHex) {
    throw new Error(`Missing SHA-256 entry in SHA256SUMS.txt for ${targetAsset}`);
  }
  return matchedHex;
}

function verifyAssetSha256(buf, checksumsText, targetAsset) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    throw new Error('Cannot verify SHA-256 of empty release buffer');
  }
  const expectedHex = parseSha256Sums(checksumsText, targetAsset);
  const actualHex = crypto.createHash('sha256').update(buf).digest('hex').toLowerCase();
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    throw new Error(`SHA-256 verification failed for ${targetAsset}: expected ${expectedHex}, got ${actualHex}`);
  }
  return { ok: true, sha256: actualHex, bytes: buf.length, assetName: targetAsset };
}

function readTarString(block, start, length) {
  const slice = block.subarray(start, start + length);
  const nulIdx = slice.indexOf(0);
  return (nulIdx === -1 ? slice : slice.subarray(0, nulIdx)).toString('utf8').trim();
}

function extractBinaryFromTarGz(archiveBuf, binaryName, maxBinaryBytes = MAX_RELEASE_BINARY_BYTES) {
  const maxTarBytes = Math.max(maxBinaryBytes + 1024 * 1024, 4 * 1024 * 1024);
  const tarBuf = zlib.gunzipSync(archiveBuf, { maxOutputLength: maxTarBytes });
  let offset = 0;

  while (offset + 512 <= tarBuf.length) {
    const header = tarBuf.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i += 1) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const name = readTarString(header, 0, 100);
    const prefix = readTarString(header, 345, 155);
    const fullName = (prefix ? `${prefix}/${name}` : name).replace(/\\/g, '/');
    const sizeRaw = readTarString(header, 124, 12);
    const size = sizeRaw ? parseInt(sizeRaw, 8) : 0;
    if (!Number.isFinite(size) || size < 0 || offset + 512 + size > tarBuf.length) {
      throw new Error('Malformed tar archive header in crew-graph release asset');
    }

    const typeByte = header[156];
    const isRegular = typeByte === 0 || typeByte === 0x30;
    const isSymlink = typeByte === 0x32 || typeByte === 0x31;
    const segments = fullName.split('/').filter(Boolean);
    if (segments.includes('..')) {
      throw new Error(`Refusing path-traversal tar entry: ${fullName}`);
    }
    const base = segments.length > 0 ? segments[segments.length - 1] : '';
    if (base === binaryName) {
      if (isSymlink || !isRegular) {
        throw new Error(`Refusing non-regular tar entry for ${binaryName}`);
      }
      if (size === 0 || size > maxBinaryBytes) {
        throw new Error(`Refusing invalid ${binaryName} binary size (${size} bytes)`);
      }
      return Buffer.from(tarBuf.subarray(offset + 512, offset + 512 + size));
    }

    const padded = Math.ceil(size / 512) * 512;
    offset += 512 + padded;
  }

  throw new Error(`Binary "${binaryName}" not found inside .tar.gz release archive`);
}

function extractBinaryFromZip(archiveBuf, binaryName, maxBinaryBytes = MAX_RELEASE_BINARY_BYTES) {
  if (archiveBuf.length < 22) {
    throw new Error('Malformed zip archive: too small');
  }
  const minEocdOffset = Math.max(0, archiveBuf.length - 65557);
  let eocdOffset = -1;
  for (let pos = archiveBuf.length - 22; pos >= minEocdOffset; pos -= 1) {
    if (archiveBuf.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Malformed zip archive: End of Central Directory not found');
  }

  const totalEntries = archiveBuf.readUInt16LE(eocdOffset + 10);
  const cdSize = archiveBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = archiveBuf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > archiveBuf.length) {
    throw new Error('Malformed zip archive: Central Directory out of bounds');
  }

  let ptr = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    if (ptr + 46 > archiveBuf.length || archiveBuf.readUInt32LE(ptr) !== 0x02014b4d) {
      throw new Error('Malformed zip archive: invalid Central Directory entry');
    }
    const method = archiveBuf.readUInt16LE(ptr + 10);
    const compSize = archiveBuf.readUInt32LE(ptr + 20);
    const uncompSize = archiveBuf.readUInt32LE(ptr + 24);
    const nameLen = archiveBuf.readUInt16LE(ptr + 28);
    const extraLen = archiveBuf.readUInt16LE(ptr + 30);
    const commentLen = archiveBuf.readUInt16LE(ptr + 32);
    const externalAttrs = archiveBuf.readUInt32LE(ptr + 38);
    const localHeaderOffset = archiveBuf.readUInt32LE(ptr + 42);

    if (ptr + 46 + nameLen + extraLen + commentLen > archiveBuf.length) {
      throw new Error('Malformed zip archive: truncated entry metadata');
    }
    const entryName = archiveBuf
      .subarray(ptr + 46, ptr + 46 + nameLen)
      .toString('utf8')
      .replace(/\\/g, '/');
    ptr += 46 + nameLen + extraLen + commentLen;

    const segments = entryName.split('/').filter(Boolean);
    if (segments.includes('..')) {
      throw new Error(`Refusing path-traversal zip entry: ${entryName}`);
    }
    const base = segments.length > 0 ? segments[segments.length - 1] : '';
    if (base !== binaryName || entryName.endsWith('/')) continue;

    const unixFileType = (externalAttrs >>> 16) & 0o170000;
    if (unixFileType === 0o120000) {
      throw new Error(`Refusing symlink zip entry for ${binaryName}`);
    }
    if (uncompSize === 0 || uncompSize > maxBinaryBytes) {
      throw new Error(`Refusing invalid ${binaryName} binary size (${uncompSize} bytes)`);
    }
    if (
      localHeaderOffset + 30 > archiveBuf.length ||
      archiveBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new Error('Malformed zip archive: invalid Local File Header');
    }
    const localNameLen = archiveBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = archiveBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > archiveBuf.length) {
      throw new Error('Malformed zip archive: compressed data out of bounds');
    }
    const rawData = archiveBuf.subarray(dataStart, dataEnd);
    let extracted;
    if (method === 0) {
      extracted = Buffer.from(rawData);
    } else if (method === 8) {
      extracted = zlib.inflateRawSync(rawData, { maxOutputLength: maxBinaryBytes });
    } else {
      throw new Error(`Unsupported zip compression method ${method} for ${binaryName}`);
    }
    if (extracted.length !== uncompSize) {
      throw new Error(`Zip size mismatch for ${binaryName}: expected ${uncompSize}, got ${extracted.length}`);
    }
    return extracted;
  }

  throw new Error(`Binary "${binaryName}" not found inside .zip release archive`);
}

function extractReleaseBinary(assetBuffer, releaseAsset, maxBinaryBytes = MAX_RELEASE_BINARY_BYTES) {
  if (!Buffer.isBuffer(assetBuffer) || assetBuffer.length === 0) {
    throw new Error('Invalid or empty release asset buffer');
  }
  const assetName = String((releaseAsset && releaseAsset.assetName) || '');
  const binaryName = String((releaseAsset && releaseAsset.binaryName) || 'crew-graph');
  if (assetName.endsWith('.tar.gz') || assetName.endsWith('.tgz')) {
    return extractBinaryFromTarGz(assetBuffer, binaryName, maxBinaryBytes);
  }
  if (assetName.endsWith('.zip')) {
    return extractBinaryFromZip(assetBuffer, binaryName, maxBinaryBytes);
  }
  if (assetBuffer.length > maxBinaryBytes) {
    throw new Error(`Refusing oversized release binary (${assetBuffer.length} > ${maxBinaryBytes} bytes)`);
  }
  return Buffer.from(assetBuffer);
}

function fetchHttpsBufferAsync(rawUrl, options = {}) {
  if (options.enclave === true) {
    return Promise.reject(new Error('Refusing network release download in --enclave offline mode'));
  }
  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_RELEASE_ARCHIVE_BYTES;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_HTTPS_TIMEOUT_MS;
  const maxRedirects = Number.isInteger(options.maxRedirects) ? options.maxRedirects : MAX_RELEASE_REDIRECTS;
  const allowedHosts = options.allowedHosts instanceof Set ? options.allowedHosts : ALLOWED_RELEASE_HOSTS;
  const httpsGet = options.httpsGetFn || https.get;

  return new Promise((resolve, reject) => {
    const step = (targetUrl, redirectsRemaining) => {
      let parsedUrl;
      try {
        parsedUrl = validateReleaseHttpsUrl(targetUrl, allowedHosts);
      } catch (err) {
        reject(err);
        return;
      }

      let settled = false;
      const finishErr = (err) => {
        if (settled) return;
        settled = true;
        reject(err);
      };
      const finishOk = (buf) => {
        if (settled) return;
        settled = true;
        resolve(buf);
      };

      const req = httpsGet(
        parsedUrl,
        {
          headers: {
            'User-Agent': 'storyteller-install-tools',
            Accept: 'application/octet-stream, text/plain, */*',
          },
          rejectUnauthorized: true,
          timeout: timeoutMs,
        },
        (res) => {
          const status = Number(res.statusCode || 0);
          if (status >= 300 && status < 400) {
            res.resume();
            if (redirectsRemaining <= 0) {
              finishErr(new Error(`Redirect error: exceeded maximum ${maxRedirects} redirects`));
              return;
            }
            const location = res.headers && res.headers.location;
            if (typeof location !== 'string' || !location.trim()) {
              finishErr(new Error(`Redirect error: HTTP ${status} missing Location header`));
              return;
            }
            let nextUrl;
            try {
              nextUrl = new URL(location, parsedUrl).toString();
              validateReleaseHttpsUrl(nextUrl, allowedHosts);
            } catch (redirectErr) {
              finishErr(new Error(`Redirect error: ${redirectErr.message}`));
              return;
            }
            step(nextUrl, redirectsRemaining - 1);
            return;
          }

          if (status !== 200) {
            res.resume();
            finishErr(new Error(`HTTPS release download failed with HTTP ${status} for ${parsedUrl.pathname}`));
            return;
          }

          const chunks = [];
          let total = 0;
          res.on('data', (chunk) => {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
            total += buf.length;
            if (total > maxBytes) {
              req.destroy();
              finishErr(new Error(`Release download exceeded ${maxBytes} bytes limit`));
              return;
            }
            chunks.push(buf);
          });
          res.on('error', (err) => finishErr(new Error(`TLS/HTTPS stream error: ${err.message}`)));
          res.on('end', () => finishOk(Buffer.concat(chunks, total)));
        }
      );

      req.on('timeout', () => req.destroy(new Error(`HTTPS download timed out after ${timeoutMs}ms`)));
      req.on('error', (err) => finishErr(new Error(`TLS/HTTPS request error: ${err.message}`)));
    };

    step(rawUrl, maxRedirects);
  });
}

function fetchHttpsBufferSync(rawUrl, options = {}) {
  if (options.enclave === true) {
    throw new Error('Refusing network release download in --enclave offline mode');
  }
  validateReleaseHttpsUrl(rawUrl);
  if (typeof options.fetchBufferFn === 'function') {
    const out = options.fetchBufferFn(rawUrl, options);
    if (!Buffer.isBuffer(out)) {
      throw new Error('Custom fetchBufferFn must return a Buffer');
    }
    return out;
  }

  const maxBytes = Number(options.maxBytes) > 0 ? Number(options.maxBytes) : MAX_RELEASE_ARCHIVE_BYTES;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : DEFAULT_HTTPS_TIMEOUT_MS;
  const scrubbed = scrubChildEnv(options.env || process.env);
  const workerCode = [
    'const mod = require(process.argv[1]);',
    'mod.fetchHttpsBufferAsync(process.argv[2], {',
    '  maxBytes: Number(process.argv[3]),',
    '  timeoutMs: Number(process.argv[4]),',
    '}).then((buf) => {',
    '  process.stdout.write(buf);',
    '}).catch((err) => {',
    '  process.stderr.write(String((err && err.message) || err));',
    '  process.exit(1);',
    '});',
  ].join(' ');

  const res = spawnSync(
    process.execPath,
    ['-e', workerCode, __filename, String(rawUrl), String(maxBytes), String(timeoutMs)],
    {
      env: scrubbed,
      timeout: timeoutMs + 3000,
      maxBuffer: maxBytes + 65536,
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  if (!res || res.error || res.status !== 0) {
    const detail = res && res.error
      ? res.error.message
      : String((res && res.stderr ? res.stderr.toString('utf8') : '') || '').trim();
    throw new Error(detail || 'HTTPS release download failed');
  }
  return Buffer.isBuffer(res.stdout) ? res.stdout : Buffer.from(res.stdout || '');
}

function resolveCrewGraphInstallDir(env = process.env) {
  return path.join(getHomeDir(env), '.local', 'bin');
}

function placeCrewGraphBinary(binaryBuf, env = process.env, options = {}) {
  const platform = normalizePlatform(options.platform || process.platform);
  const installDir = resolveCrewGraphInstallDir(env);
  const binName = platform === 'win32' ? 'crew-graph.exe' : 'crew-graph';
  const destPath = path.join(installDir, binName);
  const home = getHomeDir(env);

  assertNoAncestorSymlinks(destPath, 'crew-graph destination', home);
  assertNotSymlinkIfExists(installDir, 'crew-graph install dir');
  assertNotSymlinkIfExists(destPath, 'crew-graph binary');
  fs.mkdirSync(installDir, { recursive: true, mode: 0o700 });
  assertNoAncestorSymlinks(destPath, 'crew-graph destination', home);

  writeAtomicNoFollow(destPath, binaryBuf, 'crew-graph binary', platform === 'win32' ? 0o600 : 0o755, home);
  if (platform !== 'win32') {
    fs.chmodSync(destPath, 0o755);
  }
  return destPath;
}

function installCrewGraphFromRelease(options = {}) {
  if (options.enclave === true || isEnclaveOrOfflineEnv(options.env)) {
    throw new Error('Refusing network release download in --enclave / offline mode');
  }
  const platform = normalizePlatform(options.platform || process.platform);
  const arch = normalizeArch(options.arch || process.arch);
  const env = scrubChildEnv(options.env || process.env);
  const timeoutMs = Math.max(5000, Number(options.timeoutMs) || DEFAULT_HTTPS_TIMEOUT_MS);
  const releaseAsset = getCrewGraphReleaseAsset(platform, arch);
  if (!releaseAsset) {
    throw new Error(`No prebuilt crew-graph release asset for ${platform}:${arch}`);
  }

  const installDir = resolveCrewGraphInstallDir(env);
  const destCandidate = path.join(installDir, releaseAsset.binaryName);
  const home = getHomeDir(env);
  assertNoAncestorSymlinks(destCandidate, 'crew-graph destination', home);
  assertNotSymlinkIfExists(destCandidate, 'crew-graph binary');

  const checksumsBuf = fetchHttpsBufferSync(releaseAsset.checksumsUrl, {
    env,
    enclave: false,
    maxBytes: MAX_CHECKSUMS_BYTES,
    timeoutMs,
    fetchBufferFn: options.fetchBufferFn,
  });
  const archiveBuf = fetchHttpsBufferSync(releaseAsset.downloadUrl, {
    env,
    enclave: false,
    maxBytes: MAX_RELEASE_ARCHIVE_BYTES,
    timeoutMs,
    fetchBufferFn: options.fetchBufferFn,
  });

  const verification = verifyAssetSha256(archiveBuf, checksumsBuf.toString('utf8'), releaseAsset.assetName);
  const binaryBuf = extractReleaseBinary(archiveBuf, releaseAsset);
  const destPath = placeCrewGraphBinary(binaryBuf, env, { platform });

  return {
    ok: true,
    method: 'github-release',
    installedPath: destPath,
    sha256: verification.sha256,
    assetName: releaseAsset.assetName,
  };
}

function selectTargetTools({ tools = [], categories = [] } = {}) {
  const allIds = Object.keys(TOOL_CATALOG);
  for (const cat of categories) {
    if (!VALID_CATEGORIES.has(cat)) {
      throw createCliError(
        `Unknown category "${cat}". Valid categories: links, seo-perf, data, markup, graph, core, optional, all`,
        2
      );
    }
  }
  if (tools.length > 0) {
    const unknown = tools.filter((id) => !Object.prototype.hasOwnProperty.call(TOOL_CATALOG, id));
    if (unknown.length > 0) {
      throw createCliError(
        `Unknown tool ID(s): ${unknown.join(', ')}. Valid IDs: ${allIds.join(', ')}`,
        2
      );
    }
    return [...new Set(tools)];
  }
  if (categories.length === 0 || categories.includes('all')) {
    return allIds;
  }

  const wanted = new Set(categories);
  return allIds.filter((id) => {
    const spec = TOOL_CATALOG[id];
    if (wanted.has(spec.category)) return true;
    if (wanted.has('core') && spec.core) return true;
    if (wanted.has('optional') && !spec.core) return true;
    return false;
  });
}

function resolveNpmUserPrefix(env = process.env, explicitPrefix = null) {
  const envPrefix = getEnvValue(env, 'NPM_CONFIG_PREFIX');
  const candidate =
    typeof explicitPrefix === 'string' && explicitPrefix.trim()
      ? explicitPrefix.trim()
      : typeof envPrefix === 'string' && envPrefix.trim()
        ? envPrefix.trim()
        : path.join(getHomeDir(env), '.local');
  if (!candidate || CONTROL_CHAR_RE.test(candidate) || candidate.startsWith('-')) {
    throw createCliError(
      'Invalid npm prefix path: control characters or leading dash rejected',
      2
    );
  }
  return candidate;
}

function resolveInstallCommand(
  toolId,
  {
    platform = process.platform,
    arch = null,
    managers = {},
    noSudo = false,
    enclave = false,
    isRoot = typeof process.getuid === 'function' ? process.getuid() === 0 : false,
    env = process.env,
    npmPrefix = null,
  } = {}
) {
  const plat = normalizePlatform(platform);
  const effectiveArch = arch
    ? normalizeArch(arch)
    : plat !== process.platform && plat === 'win32'
      ? 'x64'
      : normalizeArch(process.arch);
  const recipe = TOOL_INSTALL_RECIPES[toolId];
  if (!recipe) return null;
  const strategies = recipe[plat] || [];
  const offlineEnclave = Boolean(enclave || isEnclaveOrOfflineEnv(env));

  for (const strat of strategies) {
    if (strat.manager === 'github-release' && toolId === 'crew-graph') {
      const asset = getCrewGraphReleaseAsset(plat, effectiveArch);
      if (!asset) continue;
      if (offlineEnclave) continue;
      return {
        manager: 'github-release',
        binary: 'github-release',
        args: [asset.assetName],
        display: `github-release ${asset.assetName} (SHA-256 verified)`,
        note: strat.note || null,
        homepage: recipe.homepage,
      };
    }

    const mgrBin = managers[strat.manager];
    if (!mgrBin) continue;

    if (strat.needsRoot && plat === 'linux' && !isRoot) {
      if (noSudo || !managers.sudo) continue;
      return {
        manager: strat.manager,
        binary: managers.sudo,
        args: [mgrBin, ...strat.args],
        display: `sudo ${path.basename(mgrBin)} ${strat.args.join(' ')}`,
        note: strat.note || null,
        homepage: recipe.homepage,
      };
    }

    let finalArgs = [...strat.args];
    let note = strat.note || null;
    const rawNpmPrefix = getEnvValue(env, 'NPM_CONFIG_PREFIX');
    if (
      strat.manager === 'npm' &&
      strat.userPrefixAware &&
      plat !== 'win32' &&
      (noSudo || npmPrefix || (typeof rawNpmPrefix === 'string' && rawNpmPrefix.trim()))
    ) {
      const prefix = resolveNpmUserPrefix(env, npmPrefix);
      const pkgName = finalArgs[finalArgs.length - 1];
      finalArgs = ['install', '-g', '--prefix', prefix, pkgName];
      note = note || `Installs into user prefix (${prefix}/bin); ensure it is on PATH.`;
    }

    return {
      manager: strat.manager,
      binary: mgrBin,
      args: finalArgs,
      display: `${path.basename(mgrBin)} ${finalArgs.join(' ')}`,
      note,
      homepage: recipe.homepage,
    };
  }

  return {
    manager: null,
    binary: null,
    args: [],
    display: null,
    note: `No supported package manager found on PATH for ${toolId} on ${plat}. Install manually: ${recipe.homepage}`,
    homepage: recipe.homepage,
    suggestedManagers: [...new Set(strategies.map((s) => s.manager))],
  };
}

function buildInstallPlan(options = {}) {
  const env = options.env || process.env;
  const platform = normalizePlatform(options.platform || process.platform);
  const arch = options.arch
    ? normalizeArch(options.arch)
    : platform !== process.platform && platform === 'win32'
      ? 'x64'
      : normalizeArch(process.arch);
  const enclave = Boolean(options.enclave || isEnclaveOrOfflineEnv(env));
  const managers =
    options.managers ||
    detectPackageManagers(env, {
      platform,
      includeDefaultDirs: options.includeDefaultDirs,
    });
  const selectedIds = selectTargetTools({
    tools: options.tools || [],
    categories: options.categories || [],
  });
  const noSudo = Boolean(options.noSudo);
  const isRoot =
    typeof options.isRoot === 'boolean'
      ? options.isRoot
      : typeof process.getuid === 'function'
        ? process.getuid() === 0
        : false;
  const graphOwner = readGraphOwner(env, { strict: false });
  if (graphOwner.symlinkRejected) {
    throw createCliError('Refusing symlinked $CREW_CONFIG_DIR/graph-owner.json', 2);
  }

  const items = selectedIds.map((id) => {
    const spec = TOOL_CATALOG[id];
    const installedPath = options.skipDetectInstalled
      ? null
      : detectToolBinary(id, env, {
          platform,
          includeDefaultDirs: options.includeDefaultDirs,
        });

    if (id === 'crew-graph' && graphOwner.ownedByFlashmob) {
      return {
        id,
        category: spec.category,
        core: spec.core,
        binaries: [...spec.binaries],
        installed: Boolean(installedPath),
        installedPath: installedPath || null,
        action: 'managed-by-flashmob',
        managedBy: FLASHMOB_OWNER,
        manager: FLASHMOB_OWNER,
        binary: null,
        args: [],
        command: 'crew-flashmob graph status',
        note: 'Graph tooling is owned by crew-flashmob ($CREW_CONFIG_DIR/graph-owner.json); manage via crew-flashmob graph status|build|refresh.',
        homepage: spec.homepage,
        suggestedManagers: [],
      };
    }

    const plan = resolveInstallCommand(id, {
      platform,
      arch,
      managers,
      noSudo,
      enclave,
      isRoot,
      env,
      npmPrefix: options.npmPrefix || null,
    });
    return {
      id,
      category: spec.category,
      core: spec.core,
      binaries: [...spec.binaries],
      installed: Boolean(installedPath),
      installedPath: installedPath || null,
      action: installedPath
        ? 'already-installed'
        : plan && plan.binary
          ? 'install'
          : 'manual-required',
      manager: plan ? plan.manager : null,
      binary: plan ? plan.binary : null,
      args: plan ? plan.args : [],
      command: plan ? plan.display : null,
      note: plan ? plan.note : null,
      homepage: plan ? plan.homepage : null,
      suggestedManagers: (plan && plan.suggestedManagers) || [],
    };
  });

  return {
    platform,
    arch,
    enclave,
    graphOwner: graphOwner.owner || null,
    ownedByFlashmob: graphOwner.ownedByFlashmob,
    managers: Object.keys(managers).sort(),
    totalSelected: items.length,
    alreadyInstalled: items.filter((i) => i.installed).length,
    deferredToFlashmob: items.filter((i) => i.action === 'managed-by-flashmob').length,
    toInstall: items.filter((i) => i.action === 'install').length,
    manualRequired: items.filter((i) => i.action === 'manual-required').length,
    items,
  };
}

function isSafeNonSymlinkRegularFile(filePath) {
  try {
    assertNoAncestorSymlinks(filePath, 'Windows sibling .ps1');
    const st = fs.lstatSync(filePath);
    return !st.isSymbolicLink() && st.isFile();
  } catch {
    return false;
  }
}

/**
 * On Windows, prefer executing a verified non-symlink sibling `.ps1` script directly via
 * `pwsh.exe`/`powershell.exe` with `shell: false`, and fail closed if no safe sibling `.ps1`
 * exists (avoids `cmd.exe /c` injection and Node CVE-2024-27980 BatBadBut).
 */
function resolveWindowsSafeInvocation(binary, args = [], env = process.env, options = {}) {
  const platform = options.platform || process.platform;
  const safeArgs = Array.isArray(args) ? [...args] : [];
  if (platform !== 'win32' || typeof binary !== 'string') {
    return { binary, args: safeArgs, wrappedPs1: false };
  }
  const lower = binary.toLowerCase();
  if (!lower.endsWith('.cmd') && !lower.endsWith('.bat')) {
    return { binary, args: safeArgs, wrappedPs1: false };
  }
  const siblingPs1 = `${binary.slice(0, -4)}.ps1`;
  const hasSiblingPs1 =
    typeof options.existsSync === 'function'
      ? Boolean(options.existsSync(siblingPs1))
      : isSafeNonSymlinkRegularFile(siblingPs1);
  if (!hasSiblingPs1) {
    throw createCliError(
      `Refusing unsafe Windows .cmd/.bat shim without verified non-symlink sibling .ps1: ${binary}`,
      2
    );
  }
  const rawSystemRoot = getEnvValue(env, 'SYSTEMROOT');
  const systemRoot =
    typeof rawSystemRoot === 'string' && rawSystemRoot.trim() && !CONTROL_CHAR_RE.test(rawSystemRoot)
      ? rawSystemRoot.trim()
      : 'C:\\Windows';
  const pwsh =
    findExecutable('pwsh', env, {
      platform,
      exts: ['.exe'],
      includeDefaultDirs: options.includeDefaultDirs,
    }) ||
    findExecutable('powershell', env, {
      platform,
      exts: ['.exe'],
      includeDefaultDirs: options.includeDefaultDirs,
    }) ||
    path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return {
    binary: pwsh,
    args: [
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      siblingPs1,
      ...safeArgs,
    ],
    wrappedPs1: true,
  };
}

function byteLengthJson(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

function compactInstallReport(report, maxBytes = MAX_OUTPUT_BYTES) {
  const cap = Math.min(MAX_OUTPUT_BYTES, Math.max(512, Number(maxBytes) || MAX_OUTPUT_BYTES));
  const scrubbed = scrubSecretsInValue(report).value;
  if (byteLengthJson(scrubbed) <= cap) {
    return scrubbed;
  }

  const trimmed = {
    ...scrubbed,
    truncated: true,
    results: Array.isArray(scrubbed.results)
      ? scrubbed.results.map((r) => ({
          id: r.id,
          category: r.category,
          core: Boolean(r.core),
          installed: Boolean(r.installed),
          action: r.action,
          status: r.status,
          ok: Boolean(r.ok),
          manager: r.manager || null,
          command: r.command ? truncateUtf8String(r.command, 120) : null,
          note: r.note ? truncateUtf8String(r.note, 140) : null,
          error: r.error ? truncateUtf8String(r.error, 140) : null,
        }))
      : [],
  };
  if (byteLengthJson(trimmed) <= cap) {
    return trimmed;
  }

  return {
    ok: Boolean(scrubbed.summary && scrubbed.summary.failed === 0),
    platform: scrubbed.platform,
    dryRun: Boolean(scrubbed.dryRun),
    truncated: true,
    summary: scrubbed.summary,
  };
}

function executeInstallPlan(plan, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const enclave = options.enclave !== undefined ? Boolean(options.enclave) : Boolean(plan && plan.enclave);
  const env = scrubChildEnv(options.env || process.env);
  const spawnFn = options.spawnFn || spawnSync;
  const failFast = Boolean(options.failFast);
  const timeoutMs = Math.max(10000, Math.min(600000, Number(options.timeoutMs) || 300000));
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  const results = [];
  for (const item of plan.items) {
    if (item.action === 'managed-by-flashmob') {
      const rec = { ...item, status: 'deferred-to-flashmob', ok: true };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }
    if (item.action === 'already-installed') {
      const rec = { ...item, status: 'skipped-installed', ok: true };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }
    if (item.action === 'manual-required' || !item.binary) {
      const rec = { ...item, status: 'manual-required', ok: false };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }
    if (dryRun) {
      const rec = { ...item, status: 'would-install', ok: true };
      results.push(rec);
      if (onProgress) onProgress(rec);
      continue;
    }

    if (item.id === 'crew-graph' && item.manager === 'github-release') {
      try {
        const installed = installCrewGraphFromRelease({
          platform: plan.platform,
          arch: options.arch || plan.arch || process.arch,
          env: options.env || process.env,
          enclave,
          timeoutMs,
          fetchBufferFn: options.fetchBufferFn,
        });
        const rec = {
          ...item,
          installed: true,
          installedPath: installed.installedPath,
          sha256: installed.sha256,
          status: 'installed',
          ok: true,
          exitCode: 0,
          error: null,
        };
        results.push(rec);
        if (onProgress) onProgress(rec);
      } catch (err) {
        const rawErr = err && err.message ? err.message : String(err);
        const rec = {
          ...item,
          status: 'failed',
          ok: false,
          exitCode: 1,
          error: truncateUtf8String(scrubSecretsInString(rawErr).text, 400),
        };
        results.push(rec);
        if (onProgress) onProgress(rec);
        if (failFast) break;
      }
      continue;
    }

    const inv = resolveWindowsSafeInvocation(item.binary, item.args, env, {
      platform: plan.platform,
      includeDefaultDirs: options.includeDefaultDirs,
    });
    const res = spawnFn(inv.binary, inv.args, {
      env,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: MAX_INSTALL_BUFFER_BYTES,
      shell: false,
      windowsHide: true,
      stdio: options.inheritStdio ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    });
    const ok = !res.error && res.status === 0;
    const rawErr = res.error
      ? res.error.message
      : !ok
        ? String(res.stderr || res.stdout || '').trim()
        : null;
    const rec = {
      ...item,
      status: ok ? 'installed' : 'failed',
      ok,
      exitCode: typeof res.status === 'number' ? res.status : -1,
      error: rawErr ? truncateUtf8String(scrubSecretsInString(rawErr).text, 400) : null,
    };
    results.push(rec);
    if (onProgress) onProgress(rec);
    if (!ok && failFast) break;
  }

  const installedCount = results.filter((r) => r.status === 'installed').length;
  const failedCount = results.filter((r) => r.status === 'failed').length;
  const manualCount = results.filter((r) => r.status === 'manual-required').length;
  const deferredCount = results.filter((r) => r.status === 'deferred-to-flashmob').length;
  return {
    ok: failedCount === 0,
    platform: plan.platform,
    dryRun,
    ownedByFlashmob: Boolean(plan.ownedByFlashmob),
    managers: plan.managers,
    summary: {
      total: plan.totalSelected,
      alreadyInstalled: plan.alreadyInstalled,
      installed: installedCount,
      wouldInstall: results.filter((r) => r.status === 'would-install').length,
      deferredToFlashmob: deferredCount,
      failed: failedCount,
      manualRequired: manualCount,
    },
    results,
  };
}

function parseCsvValues(raw, flagName) {
  const parts = String(raw || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (parts.length === 0) {
    throw createCliError(`Flag ${flagName} requires a non-empty comma-separated value`, 2);
  }
  return parts;
}

function parseCliArgs(argv = []) {
  const opts = {
    dryRun: false,
    checkOnly: false,
    json: false,
    noSudo: false,
    enclave: false,
    failFast: false,
    help: false,
    platform: null,
    categories: [],
    tools: [],
  };

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--dry-run') {
      opts.dryRun = true;
    } else if (a === '--check' || a === '--list') {
      opts.checkOnly = true;
      opts.dryRun = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--no-sudo') {
      opts.noSudo = true;
    } else if (a === '--enclave') {
      opts.enclave = true;
    } else if (a === '--fail-fast') {
      opts.failFast = true;
    } else if (a === '-h' || a === '--help') {
      opts.help = true;
    } else if (a === '--platform') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        throw createCliError('Flag --platform requires a value (darwin|linux|win32)', 2);
      }
      opts.platform = argv[++i];
    } else if (a.startsWith('--platform=')) {
      const val = a.slice('--platform='.length).trim();
      if (!val) throw createCliError('Flag --platform requires a value (darwin|linux|win32)', 2);
      opts.platform = val;
    } else if (a === '--category' || a === '--categories') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        throw createCliError(`Flag ${a} requires a comma-separated category value`, 2);
      }
      opts.categories.push(...parseCsvValues(argv[++i], a));
    } else if (a.startsWith('--category=') || a.startsWith('--categories=')) {
      const val = a.slice(a.indexOf('=') + 1);
      opts.categories.push(...parseCsvValues(val, '--category'));
    } else if (a === '--tool' || a === '--tools') {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('-')) {
        throw createCliError(`Flag ${a} requires a comma-separated tool ID value`, 2);
      }
      opts.tools.push(...parseCsvValues(argv[++i], a));
    } else if (a.startsWith('--tool=') || a.startsWith('--tools=')) {
      const val = a.slice(a.indexOf('=') + 1);
      opts.tools.push(...parseCsvValues(val, '--tools'));
    } else {
      throw createCliError(`Unknown option: ${a}`, 2);
    }
  }
  return opts;
}

function usageText() {
  return [
    'StoryTeller Cross-Platform Local CLI Installer (macOS / Linux / Windows)',
    '',
    'Usage: node scripts/install-tools.js [options]  (or: npm run install:tools -- [options])',
    '',
    'Options:',
    '  --check, --list                 Show installed vs. missing status without installing anything',
    '  --dry-run                       Preview exact install plan without installing anything',
    '  --category <csv>                Filter by category: links,seo-perf,data,markup,graph,core,optional,all',
    '  --tools <csv>                   Install specific tool IDs only (comma-separated)',
    '  --platform <darwin|linux|win32> Override OS target for --check / --dry-run inspection',
    '  --no-sudo                       Skip Linux root package managers (use user-space managers only)',
    '  --enclave                       Offline/regulated mode (blocks network GitHub release downloads)',
    '  --fail-fast                     Stop on first install failure (default: continue remaining tools)',
    '  --json                          Output compact machine-readable JSON summary (<= 8192 bytes)',
    '  -h, --help                      Show this help text',
    '',
    'Supported tools:',
    `  ${Object.keys(TOOL_CATALOG).join(', ')}`,
    '',
    'Note: StoryTeller NEVER auto-installs tools during hooks or agent turns; this installer is strictly opt-in.',
  ].join('\n');
}

function main(argv = process.argv.slice(2), options = {}) {
  const env = options.env || process.env;
  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 2;
    const safeErr = truncateUtf8String(scrubSecretsInString(err.message).text, MAX_STDERR_BYTES);
    process.stderr.write(`[storyteller-install-tools] ${safeErr}\n`);
    return code;
  }

  if (opts.help) {
    process.stdout.write(`${usageText()}\n`);
    return 0;
  }

  let plan;
  try {
    const targetPlatform = normalizePlatform(opts.platform || process.platform);
    const nativePlatform = normalizePlatform(process.platform);
    if (!opts.dryRun && opts.platform && targetPlatform !== nativePlatform) {
      throw createCliError(
        `Cannot execute live installs for overridden platform "${targetPlatform}" on "${nativePlatform}"; pass --dry-run or --check.`,
        2
      );
    }
    plan = buildInstallPlan({
      env,
      platform: targetPlatform,
      categories: opts.categories,
      tools: opts.tools,
      noSudo: opts.noSudo,
      enclave: opts.enclave,
    });
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 2;
    const safeErr = truncateUtf8String(scrubSecretsInString(err.message).text, MAX_STDERR_BYTES);
    process.stderr.write(`[storyteller-install-tools] ${safeErr}\n`);
    return code;
  }

  if (!opts.json) {
    process.stdout.write(
      `StoryTeller CLI Tool Installer (${plan.platform}) — detected package managers: ${plan.managers.join(', ') || 'none'}\n`
    );
  }

  let report;
  try {
    report = executeInstallPlan(plan, {
      env,
      dryRun: opts.dryRun,
      failFast: opts.failFast,
      inheritStdio: !opts.json && !opts.dryRun,
      onProgress: (rec) => {
        if (opts.json) return;
        const tier = rec.core ? 'core' : 'optional';
        if (rec.status === 'deferred-to-flashmob') {
          process.stdout.write(
            `  [owner]   ${rec.id.padEnd(14)} (${rec.category.padEnd(8)} / ${tier.padEnd(8)}) managed by crew-flashmob -> ${rec.command}\n`
          );
        } else if (rec.status === 'skipped-installed') {
          process.stdout.write(
            `  [ok]      ${rec.id.padEnd(14)} (${rec.category.padEnd(8)} / ${tier.padEnd(8)}) already installed at ${rec.installedPath}\n`
          );
        } else if (rec.status === 'would-install') {
          process.stdout.write(
            `  [plan]    ${rec.id.padEnd(14)} (${rec.category.padEnd(8)} / ${tier.padEnd(8)}) -> ${rec.command}\n`
          );
        } else if (rec.status === 'installed') {
          process.stdout.write(
            `  [added]   ${rec.id.padEnd(14)} (${rec.category.padEnd(8)} / ${tier.padEnd(8)}) installed via ${rec.manager}\n`
          );
        } else if (rec.status === 'manual-required') {
          process.stdout.write(
            `  [manual]  ${rec.id.padEnd(14)} (${rec.category.padEnd(8)} / ${tier.padEnd(8)}) ${rec.note}\n`
          );
        } else {
          process.stdout.write(
            `  [failed]  ${rec.id.padEnd(14)} (${rec.category.padEnd(8)} / ${tier.padEnd(8)}) ${rec.command} -> ${rec.error || `exit ${rec.exitCode}`}\n`
          );
        }
      },
    });
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 1;
    const safeErr = truncateUtf8String(
      scrubSecretsInString(err && err.message ? err.message : String(err)).text,
      MAX_STDERR_BYTES
    );
    process.stderr.write(`[storyteller-install-tools] ${safeErr}\n`);
    return code;
  }

  if (opts.json) {
    const compact = compactInstallReport(report, MAX_OUTPUT_BYTES - 1);
    process.stdout.write(`${JSON.stringify(compact)}\n`);
  } else {
    const s = report.summary;
    process.stdout.write('\n');
    process.stdout.write(
      `Summary: total=${s.total} installed=${s.alreadyInstalled + s.installed} ` +
        (opts.dryRun
          ? `wouldInstall=${s.wouldInstall} `
          : `newlyInstalled=${s.installed} failed=${s.failed} `) +
        `manualRequired=${s.manualRequired}\n`
    );
    if (!opts.dryRun && s.installed > 0) {
      const hint =
        plan.platform === 'win32'
          ? 'Ensure %USERPROFILE%\\.cargo\\bin, %USERPROFILE%\\.local\\bin, %USERPROFILE%\\scoop\\shims, and %APPDATA%\\npm are on PATH.'
          : 'Ensure ~/.local/bin and ~/.cargo/bin are on PATH, then run `node scripts/install-tools.js --check` to verify.';
      process.stdout.write(`Tip: ${hint}\n`);
    }
  }

  if (!opts.dryRun && report.summary.failed > 0) {
    return 1;
  }
  return 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  MAX_OUTPUT_BYTES,
  VALID_CATEGORIES,
  SCRUBBED_ENV_KEYS,
  TOOL_CATALOG,
  TOOL_INSTALL_RECIPES,
  PACKAGE_MANAGER_BINARIES,
  CREW_GRAPH_RELEASES_BASE,
  CREW_GRAPH_RELEASE_TARGETS,
  ALLOWED_RELEASE_HOSTS,
  scrubChildEnv,
  filterWindowsPathext,
  findExecutable,
  detectPackageManagers,
  detectToolBinary,
  normalizePlatform,
  normalizeArch,
  getCrewGraphReleaseAsset,
  validateReleaseHttpsUrl,
  parseSha256Sums,
  verifyAssetSha256,
  extractBinaryFromTarGz,
  extractBinaryFromZip,
  extractReleaseBinary,
  fetchHttpsBufferAsync,
  fetchHttpsBufferSync,
  resolveCrewGraphInstallDir,
  placeCrewGraphBinary,
  installCrewGraphFromRelease,
  selectTargetTools,
  resolveNpmUserPrefix,
  resolveInstallCommand,
  resolveWindowsSafeInvocation,
  buildInstallPlan,
  compactInstallReport,
  executeInstallPlan,
  parseCliArgs,
  usageText,
  main,
};
