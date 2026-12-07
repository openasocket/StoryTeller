#!/usr/bin/env node
'use strict';
/**
 * Read-Only API/MCP Connector CLI Helper for StoryTeller (`connectors/cli.js`).
 *
 * Strictly offline, zero-secret (`INV-16`), bounded (`<= 8192` bytes stdout) CLI for:
 *  - `--list [--json]`: compact summary of the 4 read-only connector templates
 *  - `--status [--enclave[=<id>]] [--json]`: env-var presence booleans ONLY (zero secret values)
 *  - `--validate <id> [--config <json-path>] [--enclave[=<id>]] [--json]`: fail-closed config/descriptor validator
 *  - `--diff-files <old-path> <new-path> [--source <label>] [--json]`: deterministic local competitor
 *    messaging diff via `lib/fs-safe.js` wrapped in `<untrusted_external_human_data>` (`<= 8192` bytes)
 *  - `-h, --help`: usage summary
 *
 * Hard invariants:
 *  - Zero outbound network calls.
 *  - Never prints, logs, or retains environment variable values.
 *  - Reuses `lib/fs-safe.js` (`readRegularFileBounded`, `parseJsonPlainObject`),
 *    `engine/datasets.js` (`scrubSecretsInString`, `truncateUtf8String`), and `connectors/index.js`.
 *  - Fail-closed exit code `2` on unknown flags, missing arguments, invalid/symlinked files,
 *    or enclave-blocked operations; exit code `1` on failed connector validation.
 */

const path = require('path');
const {
  readRegularFileBounded,
  parseJsonPlainObject,
} = require('../lib/fs-safe');
const {
  scrubSecretsInString,
  truncateUtf8String,
  redactPemBlocksLinear,
} = require('../engine/datasets');
const { resolveLocalTarget } = require('../engine/cli-runner');
const {
  DEFAULT_MAX_RESPONSE_BYTES,
  MIN_FENCE_BYTES,
  listConnectorTemplates,
  validateConnectorConfig,
  checkConnectorEnvReadiness,
  diffCompetitorMessaging,
} = require('./index');

const MAX_OUTPUT_BYTES = DEFAULT_MAX_RESPONSE_BYTES; // 8192
const MAX_CONFIG_FILE_BYTES = 256 * 1024; // 256 KiB
const MAX_DIFF_INPUT_BYTES = 2 * 1024 * 1024; // 2 MiB bounded local snapshot read
const MAX_STDERR_BYTES = 1024;
const CONTROL_CHAR_RE = /[\r\n\0]/;

const EXTRA_CLI_SECRET_PATTERNS = Object.freeze([
  /\bya29\.[A-Za-z0-9._-]{16,}\b/g,
  /\bph[xc]_[A-Za-z0-9_-]{20,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]{16,}\b/gi,
  /\bBasic\s+[A-Za-z0-9+/=]{16,}\b/gi,
]);

function createCliError(message, exitCode = 2) {
  const err = new Error(message);
  err.exitCode = exitCode;
  return err;
}

function scrubCliText(raw) {
  let out = redactPemBlocksLinear(String(raw || ''), {
    replacement: '[REDACTED_SECRET]',
    redactUnclosedToEnd: true,
  }).text;
  for (const re of EXTRA_CLI_SECRET_PATTERNS) {
    re.lastIndex = 0;
    out = out.replace(re, '[REDACTED_SECRET]');
  }
  return scrubSecretsInString(out).text;
}

function scrubPayloadFields(payload) {
  if (!payload || typeof payload !== 'object') return payload;
  const copy = JSON.parse(JSON.stringify(payload));
  if (Array.isArray(copy.errors)) {
    copy.errors = copy.errors.map((e) => scrubCliText(e));
  }
  if (Array.isArray(copy.warnings)) {
    copy.warnings = copy.warnings.map((w) => scrubCliText(w));
  }
  for (const field of ['connectorId', 'configFile', 'oldFile', 'newFile', 'source', 'note']) {
    if (typeof copy[field] === 'string') {
      copy[field] = scrubCliText(copy[field]);
    }
  }
  return copy;
}

function byteLengthJson(obj) {
  return Buffer.byteLength(JSON.stringify(obj), 'utf8');
}

function assertCleanPathArg(rawPath, label) {
  if (typeof rawPath !== 'string' || !rawPath.trim() || CONTROL_CHAR_RE.test(rawPath)) {
    throw createCliError(`Invalid ${label}: expected non-empty path without control characters`, 2);
  }
  return rawPath.trim();
}

function parseCliArgs(argv = []) {
  const opts = {
    action: null,
    connectorId: null,
    configPath: null,
    oldPath: null,
    newPath: null,
    source: null,
    enclave: undefined,
    json: false,
    help: false,
  };

  function setAction(nextAction) {
    if (opts.action && opts.action !== nextAction) {
      throw createCliError(
        `Conflicting actions: cannot combine --${opts.action} with --${nextAction}`,
        2
      );
    }
    opts.action = nextAction;
  }

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '-h' || a === '--help') {
      opts.help = true;
    } else if (a === '--json') {
      opts.json = true;
    } else if (a === '--list') {
      setAction('list');
    } else if (a === '--status') {
      setAction('status');
    } else if (a === '--validate') {
      setAction('validate');
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith('-')) {
        throw createCliError('Flag --validate requires a connector <id>', 2);
      }
      opts.connectorId = argv[++i].trim();
    } else if (a.startsWith('--validate=')) {
      setAction('validate');
      const val = a.slice('--validate='.length).trim();
      if (!val) {
        throw createCliError('Flag --validate requires a connector <id>', 2);
      }
      opts.connectorId = val;
    } else if (a === '--config') {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith('-')) {
        throw createCliError('Flag --config requires a <json-path>', 2);
      }
      opts.configPath = assertCleanPathArg(argv[++i], '--config path');
    } else if (a.startsWith('--config=')) {
      opts.configPath = assertCleanPathArg(a.slice('--config='.length), '--config path');
    } else if (a === '--enclave') {
      opts.enclave = true;
    } else if (a.startsWith('--enclave=')) {
      const val = a.slice('--enclave='.length).trim();
      if (!val || CONTROL_CHAR_RE.test(val)) {
        throw createCliError('Flag --enclave= requires a non-empty enclave identifier', 2);
      }
      opts.enclave = val;
    } else if (a === '--diff-files') {
      setAction('diff-files');
      if (i + 2 >= argv.length) {
        throw createCliError('Flag --diff-files requires <old-path> <new-path>', 2);
      }
      const oldArg = argv[++i];
      const newArg = argv[++i];
      if (!oldArg || oldArg.startsWith('-') || !newArg || newArg.startsWith('-')) {
        throw createCliError('Flag --diff-files requires two file paths: <old-path> <new-path>', 2);
      }
      opts.oldPath = assertCleanPathArg(oldArg, 'old snapshot path');
      opts.newPath = assertCleanPathArg(newArg, 'new snapshot path');
    } else if (a === '--source') {
      if (i + 1 >= argv.length || !argv[i + 1] || argv[i + 1].startsWith('-')) {
        throw createCliError('Flag --source requires a non-empty label', 2);
      }
      opts.source = argv[++i].trim();
    } else if (a.startsWith('--source=')) {
      const val = a.slice('--source='.length).trim();
      if (!val) {
        throw createCliError('Flag --source requires a non-empty label', 2);
      }
      opts.source = val;
    } else {
      throw createCliError(`Unknown option: ${a}`, 2);
    }
  }

  if (!opts.help) {
    if (opts.configPath && opts.action !== 'validate') {
      throw createCliError('Flag --config can only be used with --validate <id>', 2);
    }
    if (opts.source && opts.action !== 'diff-files') {
      throw createCliError('Flag --source can only be used with --diff-files <old-path> <new-path>', 2);
    }
  }

  return opts;
}

function usageText() {
  return [
    'StoryTeller Read-Only Connector CLI (`connectors/cli.js`)',
    '',
    'Usage: node connectors/cli.js <command> [options]',
    '',
    'Commands:',
    '  --list                                    List read-only connector templates (compact summary)',
    '  --status                                  Check env-var presence booleans only (zero secret values)',
    '  --validate <id>                           Validate connector descriptor/config fail-closed',
    '  --diff-files <old-path> <new-path>        Run offline competitor messaging diff on two saved files',
    '',
    'Options:',
    '  --config <json-path>                      Optional JSON config file for --validate (symlinks refused)',
    '  --enclave[=<id>]                          Enforce enclave fail-closed mode',
    '  --source <label>                          Optional fence source label for --diff-files',
    '  --json                                    Emit compact JSON output strictly <= 8192 bytes',
    '  -h, --help                                Show this help text',
    '',
    'Invariants: zero network I/O, INV-16 env-var-name-only status, <= 8 KiB bounded JSON stdout.',
  ].join('\n');
}

function trimArrayFieldToFit(copy, field, truncatedField, totalField, maxBytes) {
  if (!Array.isArray(copy[field]) || copy[field].length === 0 || byteLengthJson(copy) <= maxBytes) {
    return;
  }
  const items = copy[field];
  const total = items.length;
  copy[truncatedField] = true;
  copy[totalField] = total;

  // Check if even 0 items exceeds maxBytes
  copy[field] = [];
  if (byteLengthJson(copy) > maxBytes) {
    return;
  }

  // O(log N) binary search for maximum prefix of items that fits within maxBytes
  let lo = 0;
  let hi = items.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    copy[field] = items.slice(0, mid);
    if (byteLengthJson(copy) <= maxBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  copy[field] = items.slice(0, lo);
}

function compactGenericPayload(payload, maxBytes = MAX_OUTPUT_BYTES - 1) {
  const copy = scrubPayloadFields(payload);
  if (byteLengthJson(copy) <= maxBytes) {
    return copy;
  }

  if (Array.isArray(copy.errors)) {
    copy.errors = copy.errors.map((e) => truncateUtf8String(scrubCliText(e), 200));
    trimArrayFieldToFit(copy, 'errors', 'errorsTruncated', 'totalErrors', maxBytes);
  }
  if (Array.isArray(copy.warnings)) {
    copy.warnings = copy.warnings.map((w) => truncateUtf8String(scrubCliText(w), 160));
    trimArrayFieldToFit(copy, 'warnings', 'warningsTruncated', 'totalWarnings', maxBytes);
  }
  if (Array.isArray(copy.connectors)) {
    for (const c of copy.connectors) {
      if (c && typeof c === 'object') {
        delete c.description;
        delete c.readOnlyEndpoints;
        delete c.mcpServerTemplate;
      }
    }
  }
  if (byteLengthJson(copy) <= maxBytes) {
    return copy;
  }

  return {
    ok: Boolean(copy.ok),
    truncated: true,
    note: 'Output truncated to enforce <= 8192 byte response cap',
  };
}

function buildListPayload(options = {}) {
  const templates = listConnectorTemplates(options);
  const payload = {
    ok: true,
    count: templates.length,
    defaultMaxResponseBytes: DEFAULT_MAX_RESPONSE_BYTES,
    connectors: templates.map((t) => ({
      id: t.id,
      name: t.name,
      owningPersonas: t.owningPersonas,
      accessMode: t.accessMode,
      authMode: t.authMode,
      requiredEnvVars: t.requiredEnvVars,
      authEnvVarOneOf: t.authEnvVarOneOf,
      optionalEnvVars: t.optionalEnvVars,
      readOnlyToolsAllowlist: t.readOnlyToolsAllowlist,
      enclaveAllowed: t.enclaveAllowed,
      maxResponseBytes: t.maxResponseBytes,
    })),
  };
  return compactGenericPayload(payload, MAX_OUTPUT_BYTES - 1);
}

function buildStatusPayload(options = {}) {
  const report = checkConnectorEnvReadiness(options.env || process.env, {
    cwd: options.cwd || process.cwd(),
    enclave: options.enclave,
    templatesPath: options.templatesPath,
  });
  return compactGenericPayload(report, MAX_OUTPUT_BYTES - 1);
}

function buildValidatePayload(connectorId, options = {}) {
  const cwd = options.cwd || process.cwd();
  const env = options.env || process.env;
  let configObj = {};
  let configFile = null;

  if (options.configPath) {
    const resolvedConfig = resolveLocalTarget(options.configPath, cwd, { allowDir: false, env });
    const raw = readRegularFileBounded(resolvedConfig, MAX_CONFIG_FILE_BYTES, 'connector config');
    configObj = parseJsonPlainObject(raw, 'connector config');
    configFile = scrubCliText(path.basename(resolvedConfig));
  }

  const result = validateConnectorConfig(connectorId, configObj, {
    cwd,
    env,
    enclave: options.enclave,
    templatesPath: options.templatesPath,
  });

  if (configFile) {
    result.configFile = configFile;
  }
  return compactGenericPayload(result, MAX_OUTPUT_BYTES - 1);
}

function buildDiffFilesPayload(oldPath, newPath, options = {}) {
  const cwd = options.cwd || process.cwd();
  const env = options.env || process.env;
  const resolvedOld = resolveLocalTarget(oldPath, cwd, { allowDir: false, env });
  const resolvedNew = resolveLocalTarget(newPath, cwd, { allowDir: false, env });

  const oldContent = readRegularFileBounded(resolvedOld, MAX_DIFF_INPUT_BYTES, 'old snapshot file');
  const newContent = readRegularFileBounded(resolvedNew, MAX_DIFF_INPUT_BYTES, 'new snapshot file');

  const source = options.source || 'local-files:messaging-diff';
  const oldLabel = scrubCliText(path.basename(resolvedOld));
  const newLabel = scrubCliText(path.basename(resolvedNew));
  const maxJsonBytes = MAX_OUTPUT_BYTES - 1;
  const minFence = Math.max(256, Number(MIN_FENCE_BYTES) || 256);

  // Iteratively size the fenced payload so the full JSON envelope + trailing newline
  // stays strictly <= 8192 bytes while preserving intact <untrusted_external_human_data> tags.
  let fenceBudget = Math.min(DEFAULT_MAX_RESPONSE_BYTES, maxJsonBytes - 256);
  let payload = null;

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const diff = diffCompetitorMessaging(oldContent, newContent, {
      source,
      maxBytes: Math.max(minFence, fenceBudget),
    });
    payload = {
      ok: true,
      mode: 'local-diff-files',
      networkIO: false,
      oldFile: oldLabel,
      newFile: newLabel,
      source: diff.source,
      hasChanges: diff.hasChanges,
      counts: diff.counts,
      bytes: diff.bytes,
      truncated: diff.truncated,
      redactedSecrets: diff.redactedSecrets,
      fenced: diff.fenced,
    };

    const currentBytes = byteLengthJson(payload);
    if (currentBytes <= maxJsonBytes) {
      return payload;
    }

    const overflow = currentBytes - maxJsonBytes;
    const nextBudget = Math.max(minFence, fenceBudget - Math.max(overflow, 256));
    if (nextBudget === fenceBudget) {
      break;
    }
    fenceBudget = nextBudget;
  }

  return compactGenericPayload(payload, maxJsonBytes);
}

function formatHumanOutput(action, payload) {
  if (action === 'list') {
    const lines = [
      `StoryTeller Read-Only Connectors (${payload.count}, default cap ${payload.defaultMaxResponseBytes} bytes):`,
    ];
    for (const c of payload.connectors || []) {
      const req = (c.requiredEnvVars || []).join(', ') || 'none';
      const oneOf = (c.authEnvVarOneOf || []).length
        ? ` | authOneOf: ${c.authEnvVarOneOf.join(' | ')}`
        : '';
      lines.push(
        `  - ${c.id} [${c.accessMode}, ${c.authMode}, enclaveAllowed=${c.enclaveAllowed}]` +
          ` personas=${(c.owningPersonas || []).join(',')} requiredEnv=${req}${oneOf}`
      );
    }
    return truncateUtf8String(lines.join('\n'), MAX_OUTPUT_BYTES - 1);
  }

  if (action === 'status') {
    const lines = [
      `StoryTeller Connector Readiness — enclave=${payload.enclave.id} (active=${payload.enclave.active})` +
        ` | ready=${payload.summary.ready}/${payload.summary.total}`,
    ];
    for (const c of payload.connectors || []) {
      const tag = c.enclaveBlocked ? '[enclave-blocked]' : c.ready ? '[ready]' : '[not-ready]';
      const envEntries = [
        ...Object.entries(c.requiredEnvVars || {}),
        ...Object.entries(c.authEnvVarOneOf || {}),
        ...Object.entries(c.optionalEnvVars || {}),
      ]
        .map(([k, v]) => `${k}=${v ? 'present' : 'missing'}`)
        .join(', ');
      lines.push(`  ${tag.padEnd(17)} ${c.id.padEnd(22)} ${envEntries || 'no-env-required'}`);
    }
    return truncateUtf8String(lines.join('\n'), MAX_OUTPUT_BYTES - 1);
  }

  if (action === 'validate') {
    const status = payload.valid ? 'VALID' : payload.enclaveBlocked ? 'ENCLAVE-BLOCKED' : 'INVALID';
    const lines = [
      `Connector Validation [${status}]: ${payload.connectorId} (enclave=${payload.enclave})`,
    ];
    for (const err of payload.errors || []) {
      lines.push(`  [error] ${err}`);
    }
    for (const warn of payload.warnings || []) {
      lines.push(`  [warn]  ${warn}`);
    }
    return truncateUtf8String(lines.join('\n'), MAX_OUTPUT_BYTES - 1);
  }

  if (action === 'diff-files') {
    const c = payload.counts || {};
    const header = [
      `Competitor Messaging Diff (${payload.oldFile} -> ${payload.newFile}, hasChanges=${payload.hasChanges})`,
      `Counts: metaChanged=${c.metaChanged || 0} h1=+${c.h1Added || 0}/-${c.h1Removed || 0}` +
        ` h2=+${c.h2Added || 0}/-${c.h2Removed || 0} ctas=+${c.ctaAdded || 0}/-${c.ctaRemoved || 0}`,
      '',
    ].join('\n');
    const combined = `${header}${payload.fenced || ''}`;
    if (Buffer.byteLength(combined, 'utf8') <= MAX_OUTPUT_BYTES - 1) {
      return combined;
    }
    return payload.fenced || truncateUtf8String(header, MAX_OUTPUT_BYTES - 1);
  }

  return truncateUtf8String(JSON.stringify(payload), MAX_OUTPUT_BYTES - 1);
}

function main(argv = process.argv.slice(2), options = {}) {
  const stdout = options.stdout || process.stdout;
  const stderr = options.stderr || process.stderr;
  const cwd = options.cwd || process.cwd();
  const env = options.env || process.env;

  let opts;
  try {
    opts = parseCliArgs(argv);
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 2;
    const safeMsg = truncateUtf8String(
      scrubCliText(err && err.message ? err.message : String(err)),
      MAX_STDERR_BYTES
    );
    stderr.write(`[storyteller-connectors] ${safeMsg}\n`);
    return code;
  }

  if (opts.help) {
    stdout.write(`${usageText()}\n`);
    return 0;
  }

  if (!opts.action) {
    stderr.write(`[storyteller-connectors] Missing command. Pass --list, --status, --validate <id>, or --diff-files <old> <new>. Use --help for usage.\n`);
    return 2;
  }

  try {
    let payload;
    if (opts.action === 'list') {
      payload = buildListPayload({ templatesPath: options.templatesPath });
    } else if (opts.action === 'status') {
      payload = buildStatusPayload({
        cwd,
        env,
        enclave: opts.enclave,
        templatesPath: options.templatesPath,
      });
    } else if (opts.action === 'validate') {
      payload = buildValidatePayload(opts.connectorId, {
        cwd,
        env,
        configPath: opts.configPath,
        enclave: opts.enclave,
        templatesPath: options.templatesPath,
      });
    } else if (opts.action === 'diff-files') {
      payload = buildDiffFilesPayload(opts.oldPath, opts.newPath, {
        cwd,
        env,
        source: opts.source,
      });
    } else {
      throw createCliError(`Unsupported action: ${opts.action}`, 2);
    }

    if (opts.json) {
      const serialized = `${JSON.stringify(payload)}\n`;
      if (Buffer.byteLength(serialized, 'utf8') > MAX_OUTPUT_BYTES) {
        const fallback = compactGenericPayload(payload, MAX_OUTPUT_BYTES - 1);
        stdout.write(`${JSON.stringify(fallback)}\n`);
      } else {
        stdout.write(serialized);
      }
    } else {
      stdout.write(`${formatHumanOutput(opts.action, payload)}\n`);
    }

    if (opts.action === 'validate') {
      if (payload.enclaveBlocked) return 2;
      return payload.valid ? 0 : 1;
    }
    return 0;
  } catch (err) {
    const code = err && Number.isInteger(err.exitCode) ? err.exitCode : 2;
    const safeMsg = truncateUtf8String(
      scrubCliText(err && err.message ? err.message : String(err)),
      MAX_STDERR_BYTES
    );
    stderr.write(`[storyteller-connectors] ${safeMsg}\n`);
    return code;
  }
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  MAX_OUTPUT_BYTES,
  MAX_CONFIG_FILE_BYTES,
  MAX_DIFF_INPUT_BYTES,
  parseCliArgs,
  usageText,
  compactGenericPayload,
  buildListPayload,
  buildStatusPayload,
  buildValidatePayload,
  buildDiffFilesPayload,
  formatHumanOutput,
  main,
};
