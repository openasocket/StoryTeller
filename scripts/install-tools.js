#!/usr/bin/env node
'use strict';
/**
 * StoryTeller Cross-Platform Local CLI Tool Installer (macOS / Linux / Windows).
 *
 * Explicit, opt-in user-invoked installer for StoryTeller's optional local CLI
 * accelerators (`lychee`, `lighthouse`, `jq`, `html-validate`). Never invoked
 * automatically from hooks, `engine/cli-runner.js`, or normal agent turns.
 *
 * Security invariants:
 *  - `shell: false` everywhere (strict argv arrays; zero shell interpolation or remote pipe-to-shell installers)
 *  - Scrubbed child environment stripping `SCRUBBED_ENV_KEYS` and any `DYLD_*` key
 *  - Windows `.cmd`/`.bat` -> sibling `.ps1` safe invocation via `resolveWindowsSafeInvocation`
 *  - Fail-closed exit code `2` on unknown flags, categories, tool IDs, or platforms
 *  - Compact JSON output strictly capped at `<= 8192` bytes by default
 */

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { assertNoAncestorSymlinks, getHomeDir } = require('../lib/fs-safe');
const { findSecret } = require('../hooks/guard');
const { findExecutableOnPath } = require('../hooks/tooling');
const {
  MAX_DATASET_OUTPUT_BYTES,
  truncateUtf8String,
  scrubSecretsInString,
  scrubSecretsInValue,
} = require('../engine/datasets');

const MAX_OUTPUT_BYTES = MAX_DATASET_OUTPUT_BYTES; // 8192
const MAX_INSTALL_BUFFER_BYTES = 10 * 1024 * 1024; // 10 MiB bounded capture
const MAX_STDERR_BYTES = 1024;
const SAFE_BINARY_NAME_RE = /^[A-Za-z0-9._-]+$/;
const SAFE_WIN_PATHEXT = Object.freeze(new Set(['.exe', '.cmd', '.bat']));
const CONTROL_CHAR_RE = /[\r\n\0]/;

const VALID_CATEGORIES = Object.freeze(
  new Set(['links', 'seo-perf', 'data', 'markup', 'core', 'optional', 'all'])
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
      path.join(appData, 'npm'),
    ];
  }
  return [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.posix.join('/', 'home', 'linuxbrew', '.linuxbrew', 'bin'),
    path.join(home, '.local', 'bin'),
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

function selectTargetTools({ tools = [], categories = [] } = {}) {
  const allIds = Object.keys(TOOL_CATALOG);
  for (const cat of categories) {
    if (!VALID_CATEGORIES.has(cat)) {
      throw createCliError(
        `Unknown category "${cat}". Valid categories: links, seo-perf, data, markup, core, optional, all`,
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
    managers = {},
    noSudo = false,
    isRoot = typeof process.getuid === 'function' ? process.getuid() === 0 : false,
    env = process.env,
    npmPrefix = null,
  } = {}
) {
  const plat = normalizePlatform(platform);
  const recipe = TOOL_INSTALL_RECIPES[toolId];
  if (!recipe) return null;
  const strategies = recipe[plat] || [];

  for (const strat of strategies) {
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

  const items = selectedIds.map((id) => {
    const spec = TOOL_CATALOG[id];
    const installedPath = options.skipDetectInstalled
      ? null
      : detectToolBinary(id, env, {
          platform,
          includeDefaultDirs: options.includeDefaultDirs,
        });
    const plan = resolveInstallCommand(id, {
      platform,
      managers,
      noSudo,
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
    managers: Object.keys(managers).sort(),
    totalSelected: items.length,
    alreadyInstalled: items.filter((i) => i.installed).length,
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
  const env = scrubChildEnv(options.env || process.env);
  const spawnFn = options.spawnFn || spawnSync;
  const failFast = Boolean(options.failFast);
  const timeoutMs = Math.max(10000, Math.min(600000, Number(options.timeoutMs) || 300000));
  const onProgress = typeof options.onProgress === 'function' ? options.onProgress : null;

  const results = [];
  for (const item of plan.items) {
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
  return {
    ok: failedCount === 0,
    platform: plan.platform,
    dryRun,
    managers: plan.managers,
    summary: {
      total: plan.totalSelected,
      alreadyInstalled: plan.alreadyInstalled,
      installed: installedCount,
      wouldInstall: results.filter((r) => r.status === 'would-install').length,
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
    '  --category <csv>                Filter by category: links,seo-perf,data,markup,core,optional,all',
    '  --tools <csv>                   Install specific tool IDs only (comma-separated)',
    '  --platform <darwin|linux|win32> Override OS target for --check / --dry-run inspection',
    '  --no-sudo                       Skip Linux root package managers (use user-space managers only)',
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
        if (rec.status === 'skipped-installed') {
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
  scrubChildEnv,
  filterWindowsPathext,
  findExecutable,
  detectPackageManagers,
  detectToolBinary,
  normalizePlatform,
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
