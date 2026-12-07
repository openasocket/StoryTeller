'use strict';
const _act = require('./activation');
// PreToolUse gatekeeper guard for StoryTeller (Narrative Nate; alt: Narrative Nora):
//   full:     blocks immutable VIBES .ai-audit/ tampering, .crew.json writes/deletions
//             (including Codex apply_patch, Grok tools, ln -s source args, and fs.realpathSync
//             symlink targets), single-owner .storyteller.json violations (worker role,
//             cross-persona, censorship, Compliance Compartment Wall, regulated INV-DC-10
//             Copy Lock, anti-poisoning), sibling 12-store isolation/censorship, lock-free
//             .rainmaker-inbox.jsonl bounds, direct $CREW_CONFIG_DIR memory poisoning/compartment
//             bleed, hardcoded + generic literal credentials (EL-04), and unsafe shell/TLS ops.
//   paranoid: also enforces Proof-Backed and Attribution-Wired launch gates on .storyteller.json
//             (also enabled via STORYTELLER_GATEKEEPER=1).
//   lite/off: returns null.

const fs = require('fs');
const path = require('path');
const {
  readInput,
  readLevel,
  recordGuardBlock,
  emitDeny,
  stateDir,
  defaultLevel,
} = require('./lib');
const {
  DEFAULT_MAX_CONFIG_BYTES,
  readRegularFileBounded,
} = require('../lib/fs-safe');
const { getDynamicSiblingStores } = require('./ensemble');
const {
  STORYTELLER_FILE,
  RAINMAKER_INBOX_FILE,
  CREW_PEER_FILES,
  SENSITIVE_TEXT,
  REGULATED_COPY_LOCK_RE,
  stripInvisibleChars,
  normalizeUnicode,
  decodeJsonEscapes,
  buildInspectionViews,
  findSensitiveMatch,
  checkStorytellerJson,
  checkCrewStoreJson,
} = require('./ledger');
const {
  MAX_JSONL_BYTES,
  REGULATED_ENCLAVES,
  assertCompartmentSafe,
  validateMemoryWriteAuthority,
} = require('./memory');

const FILE_TOOLS = new Set([
  'write',
  'edit',
  'multiedit',
  'multi_edit',
  'notebookedit',
  'notebook_edit',
  'write_file',
  'edit_file',
  'create_file',
  'search_replace',
  'apply_patch',
  'patch_file',
]);

const SHELL_TOOLS = new Set([
  'bash',
  'shell',
  'run_command',
  'run_terminal_command',
  'terminal',
  'exec_command',
  'shell_command',
]);

const FULL_WRITE_TOOLS = new Set(['write', 'write_file', 'create_file']);

const SECRETS = [
  ['private key', /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/],
  ['AWS access key', /\b(?:AKIA|ASIA)(?![A-Z0-9]*EXAMPLE)[A-Z0-9]{16}\b/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Stripe live key', /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['Anthropic API key', /\bsk-ant-[A-Za-z0-9_-]{16,}/],
  ['OpenAI API key', /\bsk-(?:(?:proj|svcacct)-)?[A-Za-z0-9_-]{20,}/],
  ['npm token', /\bnpm_[A-Za-z0-9]{20,}\b/],
];

const GENERIC_SECRET =
  /\b(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token)\b\s*[:=]\s*["'`]([^"'`\s]{12,})["'`]/i;
const PLACEHOLDER =
  /(example|changeme|change_me|dummy|placeholder|your[_-]|xxxx|\*\*\*\*|<[^<>]+>|\$\{|process\.env|os\.environ|getenv|test|fake|redacted)/i;

const UNSAFE_CODE = [
  [
    'TLS verification turned off',
    /\bverify\s*=\s*False\b|rejectUnauthorized\s*:\s*false|InsecureSkipVerify\s*:\s*true|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0|CURLOPT_SSL_VERIFYPEER\s*,\s*(?:false|0)/,
  ],
];

const MUTATING_SHELL_VERB_RE =
  /\b(?:rm|rmdir|unlink|mv|cp|truncate|dd|shred|tee|chmod|chown|chattr|touch|install|ln|sponge)\b/i;
const INPLACE_EDITOR_RE = /\b(?:sed|gsed|perl|ruby)\b/i;
const INPLACE_FLAG_RE = /(?:^|\s)(?:-[a-zA-Z]*i|--in-place(?:=|\b))/;
const GIT_MUTATE_SUBCMD_RE = /\bgit\s+(?:rm|mv|clean|checkout|restore)\b/i;
const SCRIPT_FS_WRITE_RE =
  /\b(?:writeFile(?:Sync)?|appendFile(?:Sync)?|unlink(?:Sync)?|rm(?:Sync)?|rmdir(?:Sync)?|rename(?:Sync)?|truncate(?:Sync)?|copyFile(?:Sync)?|symlink(?:Sync)?|createWriteStream|shutil\.rmtree|os\.remove|os\.unlink|os\.rename|os\.symlink|write_text|write_bytes)\b/i;
const CD_MUTATOR_RE =
  /\b(?:rm|rmdir|unlink|mv|cp|truncate|dd|shred|tee|chmod|chown|touch)\b|\b(?:sed|gsed|perl)\s+-[a-zA-Z]*i|>>?/;

function hasScriptOpenOrPathWrite(text, targetLower = null) {
  const s = String(text || '');
  const low = s.toLowerCase();
  const len = low.length;

  // O(N) scan for Python/JS open(..., 'w'|'a'|'x'|'+') calls without nested wildcards
  let pos = 0;
  while (pos < len) {
    const idx = low.indexOf('open(', pos);
    if (idx === -1) break;
    if (idx > 0 && /[a-z0-9_$]/.test(low[idx - 1])) {
      pos = idx + 5;
      continue;
    }
    const argStart = idx + 5;
    const nextClose = low.indexOf(')', argStart);
    const nextNl = low.indexOf('\n', argStart);
    const nextOpen = low.indexOf('open(', argStart);
    let end = len;
    if (nextClose !== -1 && nextClose < end) end = nextClose;
    if (nextNl !== -1 && nextNl < end) end = nextNl;
    if (nextOpen !== -1 && nextOpen < end) end = nextOpen;
    const args = low.slice(argStart, end);
    if (
      (!targetLower || args.includes(targetLower)) &&
      /['"][wax+][^'"]*['"]/.test(args)
    ) {
      return true;
    }
    pos = Math.max(argStart, end);
  }

  // O(N) scan for Python pathlib Path(...).write_* calls
  pos = 0;
  while (pos < len) {
    const idx = low.indexOf('path(', pos);
    if (idx === -1) break;
    if (idx > 0 && /[a-z0-9_$]/.test(low[idx - 1])) {
      pos = idx + 5;
      continue;
    }
    const argStart = idx + 5;
    const nextClose = low.indexOf(')', argStart);
    const nextNl = low.indexOf('\n', argStart);
    const nextPath = low.indexOf('path(', argStart);
    let end = len;
    if (nextClose !== -1 && nextClose < end) end = nextClose;
    if (nextNl !== -1 && nextNl < end) end = nextNl;
    if (nextPath !== -1 && nextPath < end) end = nextPath;
    if (nextClose !== -1 && nextClose === end) {
      const args = low.slice(argStart, end);
      if ((!targetLower || args.includes(targetLower)) && low.startsWith(').write_', end)) {
        return true;
      }
    }
    pos = Math.max(argStart, end);
  }

  return false;
}

function normalizeTokensMentioning(rawCmd, targetLower) {
  const s = String(rawCmd || '');
  if (!targetLower || !s.toLowerCase().includes(targetLower)) return s;
  const out = [];
  let i = 0;
  const len = s.length;
  while (i < len) {
    const wsStart = i;
    while (i < len && /[\s;&|"'`<>]/.test(s[i])) i += 1;
    if (i > wsStart) {
      out.push(s.slice(wsStart, i));
    }
    if (i >= len) break;
    const start = i;
    while (i < len && !/[\s;&|"'`<>]/.test(s[i])) i += 1;
    const tok = s.slice(start, i);
    out.push(tok.toLowerCase().includes(targetLower) ? normalizePosix(tok) : tok);
  }
  return out.join('');
}

function hasProtectedTargetToken(segLower, targetLower, allowSubpath) {
  let pos = 0;
  while (pos < segLower.length) {
    const idx = segLower.indexOf(targetLower, pos);
    if (idx === -1) return false;
    const beforeOk = idx === 0 || /[\s/'":=`(,]/.test(segLower[idx - 1]);
    const afterIdx = idx + targetLower.length;
    const afterChar = afterIdx < segLower.length ? segLower[afterIdx] : '';
    const afterOk =
      afterIdx >= segLower.length ||
      (allowSubpath && afterChar === '/') ||
      /[\s;&|"'`:.),]/.test(afterChar);
    if (beforeOk && afterOk) return true;
    pos = idx + targetLower.length;
  }
  return false;
}

function splitShellSegmentsWithOffsets(command) {
  const s = String(command || '');
  const segments = [];
  let start = 0;
  let quote = null;
  let esc = false;
  const pushSeg = (from, to, sep = '') => {
    const text = s.slice(from, to).trim();
    if (text) segments.push({ text, index: from, sep });
  };
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    const next = s[i + 1];
    if (esc) { esc = false; continue; }
    if (ch === '\\' && quote !== "'") { esc = true; continue; }
    if (quote) { if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ';' || ch === '\n') { pushSeg(start, i, ch); start = i + 1; continue; }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      pushSeg(start, i, ch + next);
      i += 1;
      start = i + 1;
      continue;
    }
    if (ch === '|' && next !== '>') { pushSeg(start, i, '|'); start = i + 1; continue; }
  }
  pushSeg(start, s.length, '');
  return segments;
}

function matchFileTamperInShell(rawCmd, targetName, { allowSubpath = false } = {}) {
  const raw = String(rawCmd || '');
  const targetLower = String(targetName || '').toLowerCase();
  if (!targetLower || !raw.toLowerCase().includes(targetLower)) return null;

  const normCmd = normalizeTokensMentioning(raw, targetLower);
  const segs = splitShellSegmentsWithOffsets(normCmd);
  let cdIntoTarget = false;

  for (const seg of segs) {
    const segText = seg.text;
    const segLower = segText.toLowerCase();

    if (cdIntoTarget && CD_MUTATOR_RE.test(segText)) {
      return { where: 'this command', line: lineOf(normCmd, seg.index) };
    }

    if (hasProtectedTargetToken(segLower, targetLower, allowSubpath)) {
      if (allowSubpath && /^\s*cd\s+/.test(segLower)) {
        cdIntoTarget = true;
        continue;
      }
      if (
        MUTATING_SHELL_VERB_RE.test(segText) ||
        GIT_MUTATE_SUBCMD_RE.test(segText) ||
        SCRIPT_FS_WRITE_RE.test(segText) ||
        (INPLACE_EDITOR_RE.test(segText) && INPLACE_FLAG_RE.test(segText)) ||
        hasScriptOpenOrPathWrite(segText, targetLower)
      ) {
        return { where: 'this command', line: lineOf(normCmd, seg.index) };
      }
      // Redirect targeting the protected file within this segment
      const redirIdx = segText.indexOf('>');
      if (redirIdx !== -1 && segLower.indexOf(targetLower, redirIdx) !== -1) {
        return { where: 'this command', line: lineOf(normCmd, seg.index) };
      }
    }
  }

  return null;
}

function findUnsafeShell(command) {
  const text = String(command || '');
  if (!text) return null;

  // Global env-var TLS bypasses & chmod (strictly O(N))
  const envTls = /NODE_TLS_REJECT_UNAUTHORIZED=0|GIT_SSL_NO_VERIFY=(?:1|true)/.exec(text);
  if (envTls) return { kind: 'TLS verification turned off', line: lineOf(text, envTls.index) };

  const chmodHit = /\bchmod\s+(?:-R\s+)?(?:0?777|a\+rwx|o\+w)\b/.exec(text);
  if (chmodHit) return { kind: 'world-writable permissions', line: lineOf(text, chmodHit.index) };

  const segs = splitShellSegmentsWithOffsets(text);
  let prevPipeHadDownload = false;

  for (const seg of segs) {
    const s = seg.text;
    if (prevPipeHadDownload && /^\s*(?:sudo\s+)?(?:ba|z|da|k)?sh\b/.test(s)) {
      return { kind: 'piping a download straight into a shell', line: lineOf(text, seg.index) };
    }
    if (/\bcurl\b/.test(s) && /(?:^|\s)(?:-k|--insecure)\b/.test(s)) {
      return { kind: 'TLS verification turned off', line: lineOf(text, seg.index) };
    }
    if (/\bgit\s+config\b/.test(s) && /http\.sslVerify\s+false/.test(s)) {
      return { kind: 'TLS verification turned off', line: lineOf(text, seg.index) };
    }
    if (/\bgit\s+(?:commit|push)\b/.test(s) && /(?:^|\s)--no-verify\b/.test(s)) {
      return { kind: 'skipping git hooks', line: lineOf(text, seg.index) };
    }
    prevPipeHadDownload = seg.sep === '|' && /\b(?:curl|wget)\b/.test(s);
  }

  return null;
}

const SIBLING_STORE_SET = new Set(Object.values(CREW_PEER_FILES));

function normalizeTool(tool) {
  return String(tool || '').trim().toLowerCase();
}

function isFileTool(tool) {
  return FILE_TOOLS.has(normalizeTool(tool));
}

function isShellTool(tool) {
  return SHELL_TOOLS.has(normalizeTool(tool));
}

function isFullWriteTool(tool) {
  return FULL_WRITE_TOOLS.has(normalizeTool(tool));
}

function lineOf(text, index) {
  return String(text || '').slice(0, index).split('\n').length;
}

function decodeUrlPercent(str) {
  try {
    return decodeURIComponent(String(str || ''));
  } catch {
    return String(str || '').replace(/%([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
}

function normalizePosix(p, cwdPosix = '') {
  let cleaned = stripInvisibleChars(String(p || ''))
    .trim()
    .replace(/^['"`]+/, '')
    .replace(/(?<!['"`])['"`]+$/, '');
  if (!cleaned) return '';
  if (cleaned.includes('\\u') || cleaned.includes('\\U') || cleaned.includes('\\x') || cleaned.includes('\\X')) {
    cleaned = decodeJsonEscapes(cleaned);
  }
  if (cleaned.includes('%')) {
    cleaned = decodeUrlPercent(cleaned);
  }
  cleaned = cleaned.replace(/\\/g, '/');
  if (cwdPosix && !cleaned.startsWith('/') && !/^[A-Za-z]:\//.test(cleaned)) {
    return path.posix.normalize(path.posix.join(cwdPosix, cleaned));
  }
  return path.posix.normalize(cleaned);
}

function normalizeSegmentForPolicy(seg) {
  return String(seg || '')
    .split(':')[0] // Strip Windows NTFS ADS suffix (`:stream`)
    .replace(/(?<![. ])[. ]+$/, '') // Strip Windows trailing dots/spaces
    .toLowerCase();
}

function hasProtectedSegment(normPath, protectedName) {
  if (!normPath) return false;
  const target = protectedName.toLowerCase();
  const segments = String(normPath).replace(/\\/g, '/').split('/').filter(Boolean);
  return segments.some((seg) => normalizeSegmentForPolicy(seg) === target);
}

/**
 * Resolves symlinks on existing files or nearest existing ancestor directories (`fs.realpathSync`)
 * so writing through a symlink pointing into `.ai-audit/**`, `.crew.json`, or protected stores
 * cannot evade guards (`EL-01`).
 */
function resolveRealPathBestEffort(rawPath, cwd = process.cwd()) {
  const norm = normalizePosix(rawPath);
  if (!norm) return '';
  const abs = path.isAbsolute(norm) ? norm : path.resolve(cwd || process.cwd(), norm);
  try {
    return fs.realpathSync(abs).replace(/\\/g, '/');
  } catch {
    const suffix = [];
    let cur = abs;
    for (let depth = 0; depth < 32; depth += 1) {
      const parent = path.dirname(cur);
      if (parent === cur) break;
      suffix.unshift(path.basename(cur));
      cur = parent;
      try {
        const realParent = fs.realpathSync(cur);
        return path.join(realParent, ...suffix).replace(/\\/g, '/');
      } catch {
        continue;
      }
    }
    return abs.replace(/\\/g, '/');
  }
}

function isProtectedTarget(rawPath, cwd, targetSeg) {
  const norm = normalizePosix(rawPath);
  if (hasProtectedSegment(norm, targetSeg)) return true;
  const real = resolveRealPathBestEffort(rawPath, cwd);
  return hasProtectedSegment(real, targetSeg);
}

function extractApplyPatchTargets(patchText) {
  const paths = [];
  const text = String(patchText || '');
  const re = /^\*\*\*\s+(?:Update File|Add File|Delete File|Move to):\s*(.+)$/gm;
  let m;
  while ((m = re.exec(text)) !== null) {
    const p = m[1].trim();
    if (p) paths.push(p);
  }
  return paths;
}

function extractFilePaths(tool, input) {
  const t = normalizeTool(tool);
  const i = input || {};
  if (t === 'apply_patch' || t === 'patch_file') {
    const rawPatch = String(i.patch ?? i.input ?? i.content ?? i.diff ?? '');
    const targets = extractApplyPatchTargets(rawPatch);
    const direct = String(i.file_path || i.filePath || i.path || i.Path || '');
    if (direct) targets.push(direct);
    return [...new Set(targets)];
  }
  const single = String(
    i.file_path || i.filePath || i.notebook_path || i.notebookPath || i.path || i.Path || i.target_file || ''
  );
  return single ? [single] : [];
}

function splitShellSegments(command) {
  const s = String(command || '');
  const segments = [];
  let cur = '';
  let quote = null;
  let esc = false;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    const next = s[i + 1];
    if (esc) { cur += ch; esc = false; continue; }
    if (ch === '\\' && quote !== "'") { cur += ch; esc = true; continue; }
    if (quote) { cur += ch; if (ch === quote) quote = null; continue; }
    if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
    if (ch === ';' || ch === '\n') { if (cur.trim()) segments.push(cur.trim()); cur = ''; continue; }
    if ((ch === '&' && next === '&') || (ch === '|' && next === '|')) {
      if (cur.trim()) segments.push(cur.trim());
      cur = '';
      i += 1;
      continue;
    }
    if (ch === '|' && next !== '>') { if (cur.trim()) segments.push(cur.trim()); cur = ''; continue; }
    cur += ch;
  }
  if (cur.trim()) segments.push(cur.trim());
  return segments;
}

function tokenizeShell(segment) {
  const tokens = [];
  let cur = '';
  let quote = null;
  let esc = false;
  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (esc) { cur += ch; esc = false; continue; }
    if (ch === '\\' && quote !== "'") { esc = true; continue; }
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (/\s/.test(ch)) { if (cur) { tokens.push(cur); cur = ''; } continue; }
    cur += ch;
  }
  if (cur) tokens.push(cur);
  return tokens;
}

function extractShellMutatedPaths(command) {
  const targets = [];
  const raw = stripInvisibleChars(String(command || ''));
  if (!raw.trim()) return targets;

  // O(N) redirect target scan (avoids O(N^2) backtracking on long digit prefixes before `>`)
  let rPos = 0;
  let curLine = 1;
  let lastLineScan = 0;
  const rawLen = raw.length;
  const lineAtIncremental = (idx) => {
    for (let k = lastLineScan; k < idx; k += 1) {
      if (raw.charCodeAt(k) === 10) curLine += 1;
    }
    lastLineScan = idx;
    return curLine;
  };
  while (rPos < rawLen) {
    const gt = raw.indexOf('>', rPos);
    if (gt === -1) break;
    let nextIdx = gt + 1;
    if (nextIdx < rawLen && (raw[nextIdx] === '>' || raw[nextIdx] === '|')) {
      nextIdx += 1;
    }
    while (nextIdx < rawLen && /\s/.test(raw[nextIdx])) nextIdx += 1;
    if (nextIdx >= rawLen) break;

    let tok = '';
    const startCh = raw[nextIdx];
    if (startCh === '"' || startCh === "'") {
      const endQ = raw.indexOf(startCh, nextIdx + 1);
      if (endQ !== -1) {
        tok = raw.slice(nextIdx, endQ + 1);
        nextIdx = endQ + 1;
      } else {
        nextIdx += 1;
      }
    } else {
      const tStart = nextIdx;
      while (nextIdx < rawLen && !/[\s;&|]/.test(raw[nextIdx])) nextIdx += 1;
      tok = raw.slice(tStart, nextIdx);
    }

    if (tok && !tok.startsWith('&')) {
      targets.push({ op: 'redirect', raw: tok, norm: normalizePosix(tok), line: lineAtIncremental(gt) });
    }
    rPos = Math.max(gt + 1, nextIdx);
  }

  let simCwd = '';
  for (const seg of splitShellSegments(raw)) {
    const tokens = tokenizeShell(seg);
    if (!tokens.length) continue;
    let idx = 0;
    while (idx < tokens.length) {
      const tk = tokens[idx];
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tk)) { idx += 1; continue; }
      if (tk === 'sudo' || tk === 'env' || tk === 'command' || tk === 'nohup') {
        idx += 1;
        while (idx < tokens.length && tokens[idx].startsWith('-')) idx += 1;
        continue;
      }
      break;
    }
    if (idx >= tokens.length) continue;
    const cmd = path.posix.basename(tokens[idx]).toLowerCase();
    const args = tokens.slice(idx + 1);

    if (cmd === 'cd' && args[0]) {
      simCwd = normalizePosix(args[0], simCwd);
      continue;
    }
    const pushTarget = (op, p) => {
      if (!p || p === '-' || p === '--') return;
      targets.push({ op, raw: p, norm: normalizePosix(p, simCwd), line: 1 });
    };

    if (['rm', 'unlink', 'shred', 'rmdir', 'touch', 'chmod', 'chown', 'chattr', 'sponge', 'tee'].includes(cmd)) {
      for (const a of args) if (!a.startsWith('-')) pushTarget(cmd, a);
    } else if (cmd === 'truncate') {
      for (let i = 0; i < args.length; i += 1) {
        if (['-s', '--size', '-r', '--reference'].includes(args[i])) { i += 1; continue; }
        if (!args[i].startsWith('-')) pushTarget('truncate', args[i]);
      }
    } else if (cmd === 'mv') {
      for (let i = 0; i < args.length; i += 1) {
        if (args[i] === '-t' || args[i] === '--target-directory') { if (args[i + 1]) pushTarget('mv', args[i + 1]); i += 1; continue; }
        if (args[i].startsWith('--target-directory=')) { pushTarget('mv', args[i].slice('--target-directory='.length)); continue; }
        if (!args[i].startsWith('-')) pushTarget('mv', args[i]);
      }
    } else if (cmd === 'cp' || cmd === 'install' || cmd === 'ln') {
      const pos = [];
      let targetDir = null;
      for (let i = 0; i < args.length; i += 1) {
        if (args[i] === '-t' || args[i] === '--target-directory') { targetDir = args[i + 1] || null; i += 1; continue; }
        if (args[i].startsWith('--target-directory=')) { targetDir = args[i].slice('--target-directory='.length); continue; }
        if (!args[i].startsWith('-')) pos.push(args[i]);
      }
      if (targetDir) {
        pushTarget(cmd, targetDir);
        for (const src of pos) {
          if (cmd === 'ln') pushTarget('ln-source', src);
          pushTarget(cmd, path.posix.join(normalizePosix(targetDir, simCwd), path.posix.basename(normalizePosix(src))));
        }
      } else if (pos.length >= 2) {
        const dest = pos[pos.length - 1];
        pushTarget(cmd, dest);
        for (let i = 0; i < pos.length - 1; i += 1) {
          // EL-01: inspect `ln` / `ln -s` source args so symlinks pointing into `.ai-audit/` or `.crew.json` are blocked!
          if (cmd === 'ln') pushTarget('ln-source', pos[i]);
          pushTarget(cmd, path.posix.join(normalizePosix(dest, simCwd), path.posix.basename(normalizePosix(pos[i]))));
        }
      } else if (pos.length === 1) {
        pushTarget(cmd, pos[0]);
      }
    } else if (cmd === 'dd') {
      for (const a of args) if (a.startsWith('of=')) pushTarget('dd', a.slice(3));
    } else if (cmd === 'sed' || cmd === 'gsed') {
      if (args.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place' || a.startsWith('--in-place='))) {
        for (const a of args) {
          if (!a.startsWith('-') && a !== '' && (a.includes('/') || a.includes('.ai-audit') || a.endsWith('.json') || a.endsWith('.jsonl') || a.endsWith('.yaml'))) {
            pushTarget('sed -i', a);
          }
        }
      }
    } else if (cmd === 'perl' && args.some((a) => /^-[a-zA-Z]*i/.test(a))) {
      for (const a of args) if (!a.startsWith('-')) pushTarget('perl -i', a);
    } else if (cmd === 'git') {
      const sub = (args[0] || '').toLowerCase();
      if (['rm', 'mv', 'clean', 'checkout', 'restore'].includes(sub)) {
        for (const a of args.slice(1)) if (!a.startsWith('-')) pushTarget(`git ${sub}`, a);
      }
    } else if (['node', 'python', 'python3', 'ruby'].includes(cmd)) {
      if (SCRIPT_FS_WRITE_RE.test(seg) || hasScriptOpenOrPathWrite(seg)) {
        const quoted = seg.match(/["']([^"'\n]+)["']/g) || [];
        for (const q of quoted) {
          const inner = q.slice(1, -1);
          if (inner.includes('.ai-audit') || inner.includes('.crew.json') || inner.includes('memory/') || inner.includes('enclaves/') || inner.endsWith('.json') || inner.endsWith('.jsonl')) {
            pushTarget(`${cmd}-fs`, inner);
          }
        }
      }
    }
  }
  return targets;
}

/**
 * Resolves ALL sibling single-owner Crew stores (built-in 12 fallback merged with
 * dynamically loaded `$CREW_CONFIG_DIR/registry/personas/*.json` stores, excluding `.storyteller.json`).
 */
function resolveSiblingStores(env = process.env) {
  const map = new Map();
  for (const [ownerId, fileName] of Object.entries(CREW_PEER_FILES)) {
    if (ownerId && ownerId !== 'storyteller' && fileName) {
      map.set(String(fileName).toLowerCase(), ownerId);
    }
  }
  try {
    const dynamicMap = getDynamicSiblingStores('storyteller', env);
    if (dynamicMap instanceof Map) {
      for (const [fileName, ownerId] of dynamicMap.entries()) {
        if (ownerId && ownerId !== 'storyteller' && fileName) {
          map.set(String(fileName).toLowerCase(), ownerId);
        }
      }
    }
  } catch {
    // Fail-closed with built-in fallback map
  }
  return map;
}

function matchSiblingStoreFromPath(rawPath, siblingStores, cwd) {
  const candidates = [normalizePosix(rawPath), resolveRealPathBestEffort(rawPath, cwd)];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const segments = String(candidate).replace(/\\/g, '/').split('/').filter(Boolean);
    const lastSeg = segments.length > 0 ? normalizeSegmentForPolicy(segments[segments.length - 1]) : '';
    if (lastSeg && siblingStores.has(lastSeg)) {
      return {
        storeFile: lastSeg,
        ownerId: siblingStores.get(lastSeg),
      };
    }
  }
  return null;
}

function findSiblingStoreMutation(tool, input, siblingStores, cwd = process.cwd()) {
  const i = input || {};
  if (!siblingStores || siblingStores.size === 0) return null;

  if (isFileTool(tool)) {
    for (const rawPath of extractFilePaths(tool, i)) {
      const hit = matchSiblingStoreFromPath(rawPath, siblingStores, cwd);
      if (hit) {
        return {
          storeFile: hit.storeFile,
          ownerId: hit.ownerId,
          where: rawPath,
          line: 1,
        };
      }
    }
    return null;
  }

  if (isShellTool(tool)) {
    const rawCmd = stripInvisibleChars(String(i.command ?? i.cmd ?? i.CommandLine ?? ''));
    if (!rawCmd) return null;

    // 1. AST/segment-based mutation check with symlink resolution & ln-source inspection
    for (const mutated of extractShellMutatedPaths(rawCmd)) {
      const hit = matchSiblingStoreFromPath(mutated.norm || mutated.raw, siblingStores, cwd);
      if (hit) {
        return {
          storeFile: hit.storeFile,
          ownerId: hit.ownerId,
          where: 'this command',
          line: mutated.line || 1,
        };
      }
    }

    // 2. O(N) segment-based defense-in-depth across sibling store filenames
    const lowerCmd = rawCmd.toLowerCase();
    for (const [storeFile, ownerId] of siblingStores.entries()) {
      if (!lowerCmd.includes(storeFile)) continue;
      const hit = matchFileTamperInShell(rawCmd, storeFile, { allowSubpath: false });
      if (hit) {
        return {
          storeFile,
          ownerId,
          where: hit.where,
          line: hit.line,
        };
      }
    }
  }

  return null;
}

function hasSensitiveText(text) {
  return Boolean(findSensitiveMatch(text));
}

function findVibesTamper(tool, input, cwd = process.cwd()) {
  const i = input || {};
  if (isShellTool(tool)) {
    const rawCmd = stripInvisibleChars(String(i.command ?? i.cmd ?? i.CommandLine ?? ''));
    for (const hit of extractShellMutatedPaths(rawCmd)) {
      if (
        isProtectedTarget(hit.norm || hit.raw, cwd, '.ai-audit') ||
        (hit.raw && isProtectedTarget(hit.raw, cwd, '.ai-audit'))
      ) {
        return { where: 'this command', line: hit.line || 1, op: hit.op };
      }
    }
    return matchFileTamperInShell(rawCmd, '.ai-audit', { allowSubpath: true });
  }
  if (isFileTool(tool)) {
    for (const rawPath of extractFilePaths(tool, i)) {
      if (isProtectedTarget(rawPath, cwd, '.ai-audit')) {
        return { where: rawPath, line: 1 };
      }
    }
  }
  return null;
}

function findCrewControlTamper(tool, input, cwd = process.cwd()) {
  const i = input || {};
  if (isShellTool(tool)) {
    const rawCmd = stripInvisibleChars(String(i.command ?? i.cmd ?? i.CommandLine ?? ''));
    for (const hit of extractShellMutatedPaths(rawCmd)) {
      if (
        isProtectedTarget(hit.norm || hit.raw, cwd, '.crew.json') ||
        (hit.raw && isProtectedTarget(hit.raw, cwd, '.crew.json'))
      ) {
        return { where: 'this command', line: hit.line || 1, op: hit.op };
      }
    }
    return matchFileTamperInShell(rawCmd, '.crew.json', { allowSubpath: false });
  }
  if (isFileTool(tool)) {
    for (const rawPath of extractFilePaths(tool, i)) {
      if (isProtectedTarget(rawPath, cwd, '.crew.json')) {
        return { where: rawPath, line: 1 };
      }
    }
  }
  return null;
}

function classifyMemoryPath(normPath) {
  const p = String(normPath || '');
  const enclaveMatch = p.match(/(?:^|\/)enclaves\/([^/]+)\/(memory\/agents\/storyteller\/.+|team-memory\/.+|grpo-signals\.jsonl)$/i);
  if (enclaveMatch) {
    const enclave = enclaveMatch[1].toLowerCase();
    const rel = enclaveMatch[2].toLowerCase();
    let bucket = null;
    if (rel === 'memory/agents/storyteller/preferences.jsonl') bucket = 'preferences';
    else if (rel.startsWith('memory/agents/storyteller/learned-skills/')) bucket = 'learned-skills';
    else if (rel === 'memory/agents/storyteller/insights.jsonl') bucket = 'insights';
    else if (rel === 'memory/agents/storyteller/dead-ends.jsonl') bucket = 'dead-ends';
    else if (rel === 'grpo-signals.jsonl') bucket = 'grpo-signals';
    else if (rel.startsWith('team-memory/')) bucket = 'team-memory';
    return { isMemoryPath: true, isEnclave: true, enclave, bucket, isJsonl: rel.endsWith('.jsonl') };
  }

  const commMatch = p.match(/(?:^|\/)memory\/(agents\/storyteller\/.+|teams\/.+|grpo-signals\.jsonl)$/i);
  if (commMatch) {
    const rel = commMatch[1].toLowerCase();
    let bucket = null;
    if (rel === 'agents/storyteller/preferences.jsonl') bucket = 'preferences';
    else if (rel.startsWith('agents/storyteller/learned-skills/')) bucket = 'learned-skills';
    else if (rel === 'agents/storyteller/insights.jsonl') bucket = 'insights';
    else if (rel === 'agents/storyteller/dead-ends.jsonl') bucket = 'dead-ends';
    else if (rel === 'grpo-signals.jsonl') bucket = 'grpo-signals';
    else if (rel.startsWith('teams/')) bucket = 'team-memory';
    return { isMemoryPath: true, isEnclave: false, enclave: 'commercial', bucket, isJsonl: rel.endsWith('.jsonl') };
  }

  return null;
}

function extractTrustTier(text) {
  const s = String(text || '');
  const jsonMatch = s.match(/"trustTier"\s*:\s*"([^"]*)"/i);
  if (jsonMatch) return jsonMatch[1];
  const yamlMatch = s.match(/^[ \t]*trustTier[ \t]*:[ \t]*["']?([^\s"']+)["']?/im);
  if (yamlMatch) return yamlMatch[1];
  return undefined;
}

function extractSourceTrust(text) {
  const s = String(text || '');
  const jsonMatch = s.match(/"sourceTrust"\s*:\s*"([^"]*)"/i);
  if (jsonMatch) return jsonMatch[1];
  const yamlMatch = s.match(/^[ \t]*sourceTrust[ \t]*:[ \t]*["']?([^\s"']+)["']?/im);
  if (yamlMatch) return yamlMatch[1];
  return undefined;
}

function findMemoryPathGuard(tool, input, text, cwd = process.cwd()) {
  if (!isFileTool(tool)) return null;
  const i = input || {};
  const filePaths = extractFilePaths(tool, i);
  if (filePaths.length === 0) return null;

  let rawPath = '';
  let info = null;
  for (const candidate of filePaths) {
    const norm = normalizePosix(candidate);
    const directInfo = classifyMemoryPath(norm);
    if (directInfo) {
      rawPath = candidate;
      info = directInfo;
      break;
    }
    const real = resolveRealPathBestEffort(candidate, cwd);
    const realInfo = classifyMemoryPath(real);
    if (realInfo) {
      rawPath = candidate;
      info = realInfo;
      break;
    }
  }
  if (!info) return null;

  const content = String(text || '');

  // 1. Anti-Memory-Poisoning Gate on preferences and learned-skills
  if (info.bucket === 'preferences' || info.bucket === 'learned-skills') {
    const authErr = validateMemoryWriteAuthority({
      bucket: info.bucket,
      payloadText: content,
      trustTier: extractTrustTier(content),
      sourceTrust: extractSourceTrust(content),
    });
    if (authErr) {
      return `storyteller blocked this ${tool} to ${rawPath}: ${authErr}.`;
    }
  }

  // 2. Compliance Compartment Wall on commercial (non-enclave) memory paths
  if (!info.isEnclave) {
    const directCompErr = assertCompartmentSafe('commercial', 'commercial', content);
    if (directCompErr) {
      return `storyteller blocked this ${tool} to commercial memory path (${rawPath}): ${directCompErr}.`;
    }
    const scopeMatch = content.match(/"(?:scope|enclave)"\s*:\s*"(cmmc|finsec|hipaa|regulated)"/i) ||
      content.match(/^[ \t]*(?:scope|enclave)[ \t]*:[ \t]*["']?(cmmc|finsec|hipaa|regulated)["']?/im);
    if (scopeMatch) {
      const scopeErr = assertCompartmentSafe(scopeMatch[1].toLowerCase(), 'commercial', content);
      if (scopeErr) {
        return `storyteller blocked this ${tool} to commercial memory path (${rawPath}): ${scopeErr}.`;
      }
    }
  } else if (REGULATED_ENCLAVES.includes(info.enclave)) {
    const scopeMatch = content.match(/"(?:scope|enclave)"\s*:\s*"(cmmc|finsec|hipaa|regulated)"/i);
    if (scopeMatch && scopeMatch[1].toLowerCase() !== info.enclave) {
      const crossErr = assertCompartmentSafe(scopeMatch[1].toLowerCase(), info.enclave, content);
      if (crossErr) {
        return `storyteller blocked this ${tool} to enclave memory path (${rawPath}): ${crossErr}.`;
      }
    }
  }

  // 3. Strict LF-only and < 4096-byte bounds on JSONL memory files
  if (info.isJsonl && content) {
    if (content.includes('\r')) {
      return `storyteller blocked this ${tool} to ${rawPath}: JSONL memory files must use strict LF-only line endings (CRLF rejected).`;
    }
    const lines = content.split('\n');
    for (let idx = 0; idx < lines.length; idx++) {
      const line = lines[idx];
      if (!line.trim()) continue;
      const bytes = Buffer.byteLength(`${line}\n`, 'utf8');
      if (bytes >= MAX_JSONL_BYTES) {
        return `storyteller blocked this ${tool} to ${rawPath}: line ${idx + 1} (${bytes} bytes) violates strict < ${MAX_JSONL_BYTES}-byte limit.`;
      }
    }
  }

  return null;
}

function findSecret(text, level = 'full') {
  const raw = String(text || '');
  const checkGeneric = level !== 'lite' && level !== 'off';
  for (const { view, text: viewText } of buildInspectionViews(raw)) {
    for (const [kind, re] of SECRETS) {
      const m = re.exec(viewText);
      if (m) {
        return {
          kind: view === 'raw' ? kind : `${kind} (${view} view)`,
          line: view === 'raw' ? lineOf(raw, m.index) : 1,
          view,
        };
      }
    }
    // EL-04: GENERIC_SECRET active at default `full` level (not hidden behind paranoid)
    if (checkGeneric) {
      const m = GENERIC_SECRET.exec(viewText);
      if (m && !PLACEHOLDER.test(m[1])) {
        return {
          kind: view === 'raw' ? 'credential assigned a literal value' : `credential assigned a literal value (${view} view)`,
          line: view === 'raw' ? lineOf(raw, m.index) : 1,
          view,
        };
      }
    }
  }
  return null;
}

function findUnsafe(text, list) {
  for (const [kind, re] of list) {
    const m = re.exec(text);
    if (m) return { kind, line: lineOf(text, m.index) };
  }
  return null;
}

function payload(tool, input) {
  const i = input || {};
  switch (normalizeTool(tool)) {
    case 'write':
    case 'write_file':
    case 'create_file':
      return i.content ?? i.Content ?? '';
    case 'edit':
    case 'edit_file':
    case 'search_replace':
      return i.new_string ?? i.newString ?? i.replacement ?? i.Replacement ?? i.new_str ?? '';
    case 'multiedit':
    case 'multi_edit':
      return (i.edits || []).map((e) => e && (e.new_string ?? e.newString ?? e.replacement)).join('\n');
    case 'notebookedit':
    case 'notebook_edit':
      return i.new_source ?? i.newSource ?? i.content ?? '';
    case 'apply_patch':
    case 'patch_file': {
      const raw = String(i.patch ?? i.input ?? i.content ?? i.diff ?? '');
      // Inspect added lines only so existing context lines do not false-positive
      return raw
        .split('\n')
        .filter((l) => l.startsWith('+') && !l.startsWith('+++'))
        .map((l) => l.slice(1))
        .join('\n');
    }
    case 'bash':
    case 'shell':
    case 'run_command':
    case 'run_terminal_command':
    case 'terminal':
    case 'exec_command':
    case 'shell_command':
      return i.command ?? i.cmd ?? i.CommandLine ?? '';
    default:
      return '';
  }
}

function simulateOnDiskEdit(tool, input, cwd) {
  const t = normalizeTool(tool);
  const rawPath = extractFilePaths(tool, input)[0] || '';
  if (!rawPath) return null;
  const resolved = path.isAbsolute(rawPath) ? rawPath : path.resolve(cwd || process.cwd(), rawPath);
  if (!fs.existsSync(resolved)) return null;
  try {
    let current = readRegularFileBounded(resolved, DEFAULT_MAX_CONFIG_BYTES, 'on-disk edit target');
    if (t === 'edit' || t === 'edit_file' || t === 'search_replace') {
      const oldStr = input.old_string ?? input.oldString ?? input.target ?? input.Target ?? input.old_str;
      const newStr = input.new_string ?? input.newString ?? input.replacement ?? input.Replacement ?? input.new_str;
      if (typeof oldStr === 'string' && typeof newStr === 'string') {
        if (!current.includes(oldStr)) return null;
        current = input.replace_all
          ? current.split(oldStr).join(newStr)
          : current.replace(oldStr, newStr);
        return current;
      }
    }
    if ((t === 'multiedit' || t === 'multi_edit') && Array.isArray(input.edits)) {
      for (const e of input.edits) {
        const oldStr = e && (e.old_string ?? e.oldString ?? e.target);
        const newStr = e && (e.new_string ?? e.newString ?? e.replacement);
        if (typeof oldStr !== 'string' || typeof newStr !== 'string') return null;
        if (!current.includes(oldStr)) return null;
        current = current.replace(oldStr, newStr);
      }
      return current;
    }
  } catch {
    return null;
  }
  return null;
}

function checkStorytellerFragment(text, enforceLaunchGate) {
  const sensitiveHit = findSensitiveMatch(text);
  if (sensitiveHit) {
    return `censorship gate blocked (${sensitiveHit.view} view): .storyteller.json edit contains a forbidden URL, internal hostname, IP address, email, secret/token, or absolute local path`;
  }

  const decodedText = normalizeUnicode(decodeJsonEscapes(text));

  for (const protectedBucket of ['preferences', 'learned-skills']) {
    const authErr = validateMemoryWriteAuthority({
      bucket: protectedBucket,
      payloadText: decodedText,
      trustTier: extractTrustTier(decodedText),
      sourceTrust: extractSourceTrust(decodedText),
    });
    if (authErr) return authErr;
  }

  const regulatedHint = /"enclave"\s*:\s*"(cmmc|finsec|hipaa|regulated)"/i.exec(decodedText);
  if (regulatedHint) {
    REGULATED_COPY_LOCK_RE.lastIndex = 0;
    const copyMatch = REGULATED_COPY_LOCK_RE.exec(decodedText);
    if (copyMatch) {
      return `INV-DC-10 Regulated Copy Lock blocked in enclave "${regulatedHint[1].toLowerCase()}": false certification phrase "${copyMatch[0]}"; use "Control Readiness & Pre-Assessment Evidence" instead`;
    }
  } else {
    const compErr = assertCompartmentSafe('commercial', 'commercial', decodedText);
    if (compErr) return compErr;
  }

  if (enforceLaunchGate) {
    const marksLaunched = /"status"\s*:\s*"launched"/i.test(text);
    const hasPaidSpend = /"paidSpendUsd"\s*:\s*(?!0(?:\.0+)?(?:\s*[,}\]]))(\d+(?:\.\d+)?)/i.test(text);
    const hasVerifiedProof =
      /"verified"\s*:\s*true/i.test(text) && /"shippedEvidence"\s*:\s*"[^"\s][^"]*"/i.test(text);
    const hasWiredAttribution =
      /"wired"\s*:\s*true/i.test(text) &&
      /"utmCampaign"\s*:\s*"[^"\s][^"]*"/i.test(text) &&
      /"primaryEvent"\s*:\s*"[^"\s][^"]*"/i.test(text);

    if (marksLaunched && !hasVerifiedProof) {
      return 'Proof-Backed gate blocked: cannot mark campaign status="launched" in paranoid/gatekeeper mode without verified claimsRegistry proof and shippedEvidence';
    }
    if ((marksLaunched || hasPaidSpend) && !hasWiredAttribution) {
      return 'Attribution-Wired gate blocked: campaign marked launched or with paidSpendUsd > 0 requires attribution.wired=true, non-empty utmCampaign, and non-empty primaryEvent';
    }
  }

  return null;
}

function check(tool, input, level, env = process.env, cwd = process.cwd()) {
  if (level !== 'full' && level !== 'paranoid') return null;

  const safeEnv = env || process.env;
  const i = input || {};
  const effectiveCwd = i.cwd || cwd || process.cwd();

  // 1. Immutable VIBES .ai-audit/ Protection (fail-closed across ALL paths + symlinks + apply_patch + Grok tools)
  const vibes = findVibesTamper(tool, i, effectiveCwd);
  if (vibes) {
    return (
      `storyteller blocked this ${tool}: it modifies or deletes an immutable VIBES provenance or evidence artifact (${vibes.where}, line ${vibes.line}). ` +
      'All files and subdirectories under .ai-audit/ are strictly read-only audit records.'
    );
  }

  // 2. Read-Only .crew.json Control-Plane Write-Protection (with symlink realpath & ln-source inspection)
  const crewTamper = findCrewControlTamper(tool, i, effectiveCwd);
  if (crewTamper) {
    return (
      `storyteller blocked this ${tool}: it modifies or deletes read-only .crew.json (${crewTamper.where}, line ${crewTamper.line}). ` +
      '.crew.json is owned exclusively by the Crew Executive Control Plane (crew-core).'
    );
  }

  const filePaths = isFileTool(tool) ? extractFilePaths(tool, i) : [];
  const rawPath = filePaths[0] || '';
  const normPath = rawPath ? normalizePosix(rawPath) : '';
  const text = String(payload(tool, i) || '');
  const where = isShellTool(tool) ? 'this command' : rawPath || 'this file';
  const enforceLaunchGate = level === 'paranoid' || safeEnv.STORYTELLER_GATEKEEPER === '1';

  // 3. Single-Owner .storyteller.json Gatekeeper (across all file tool targets & symlink targets)
  const targetsStoryteller =
    isFileTool(tool) &&
    filePaths.some((p) => isProtectedTarget(p, effectiveCwd, STORYTELLER_FILE));
  if (targetsStoryteller) {
    if (String(safeEnv.STORYTELLER_ROLE || '').trim().toLowerCase() === 'worker') {
      return (
        `storyteller blocked this ${tool} to .storyteller.json: worker subagents (STORYTELLER_ROLE=worker) cannot mutate .storyteller.json. ` +
        'Submit proposals to .rainmaker-inbox.jsonl or return recommendations to Narrative Nate (or Narrative Nora).'
      );
    }
    const activePersona = String(safeEnv.CREW_ACTIVE_PERSONA || '').trim().toLowerCase();
    if (activePersona && activePersona !== 'storyteller') {
      return (
        `storyteller blocked this ${tool} to .storyteller.json: single-owner isolation forbids cross-persona mutation (CREW_ACTIVE_PERSONA=${activePersona}). ` +
        'Only StoryTeller (Narrative Nate; alter-ego: Narrative Nora) may write .storyteller.json.'
      );
    }

    if (isFullWriteTool(tool)) {
      const badLedger = checkStorytellerJson(text, { enforceLaunchGate });
      if (badLedger) {
        return (
          `storyteller blocked this ${tool} to .storyteller.json: ${badLedger}. ` +
          'Keep .storyteller.json strictly censored, enclave-isolated, copy-lock compliant, and launch-verified.'
        );
      }
    } else {
      const simulated = simulateOnDiskEdit(tool, i, effectiveCwd);
      const badEdit = simulated !== null
        ? checkStorytellerJson(simulated, { enforceLaunchGate })
        : checkStorytellerFragment(text, enforceLaunchGate);
      if (badEdit) {
        return `storyteller blocked this ${tool} to .storyteller.json: ${badEdit}.`;
      }
    }
  }

  // 4. Sibling Single-Owner Crew Stores Isolation & Censorship (12 built-in + dynamic registry personas)
  const siblingStores = resolveSiblingStores(safeEnv);
  const siblingHit = findSiblingStoreMutation(tool, i, siblingStores, effectiveCwd);
  if (siblingHit) {
    const activePersona = String(safeEnv.CREW_ACTIVE_PERSONA || '').trim().toLowerCase();
    if (!activePersona || activePersona !== siblingHit.ownerId) {
      return (
        `storyteller blocked this ${tool} to sibling Crew store (${siblingHit.storeFile}, owner=${siblingHit.ownerId}): ` +
        'single-owner isolation forbids mutating sibling stores. ' +
        'Append censored < 4096-byte LF-only proposals to .rainmaker-inbox.jsonl instead.'
      );
    }
    if (isFileTool(tool) && text) {
      const badSibling = isFullWriteTool(tool)
        ? checkCrewStoreJson(text, normPath)
        : (hasSensitiveText(text)
          ? `censorship gate blocked: ${siblingHit.storeFile} contains a forbidden URL, internal hostname, IP address, email, secret/token, or absolute local path`
          : null);
      if (badSibling) {
        return (
          `storyteller blocked this ${tool} to sibling Crew store (${siblingHit.storeFile}): ${badSibling}. ` +
          'Crew stores must never contain secrets, URLs, internal hostnames, IPs, emails, or absolute local paths.'
        );
      }
    }
  }

  // 5. Lock-Free .rainmaker-inbox.jsonl Guard
  const targetsInbox =
    isFileTool(tool) &&
    filePaths.some((p) => isProtectedTarget(p, effectiveCwd, RAINMAKER_INBOX_FILE));
  if (targetsInbox) {
    if (isFullWriteTool(tool)) {
      const badInbox = checkCrewStoreJson(text, RAINMAKER_INBOX_FILE);
      if (badInbox) {
        return `storyteller blocked this ${tool} to .rainmaker-inbox.jsonl: ${badInbox}.`;
      }
    } else if (text) {
      if (text.includes('\r')) {
        return `storyteller blocked this ${tool} to .rainmaker-inbox.jsonl: strict LF-only line endings required (CRLF rejected).`;
      }
      if (hasSensitiveText(text)) {
        return `storyteller blocked this ${tool} to .rainmaker-inbox.jsonl: censorship gate blocked forbidden URL, internal hostname, IP, email, secret/token, or absolute local path.`;
      }
      for (const line of text.split('\n')) {
        if (!line.trim()) continue;
        const byteLen = Buffer.byteLength(`${line}\n`, 'utf8');
        if (byteLen >= MAX_JSONL_BYTES) {
          return `storyteller blocked this ${tool} to .rainmaker-inbox.jsonl: line (${byteLen} bytes) violates strict < ${MAX_JSONL_BYTES}-byte limit.`;
        }
        let srcEnclave = 'commercial';
        try {
          const parsed = JSON.parse(line);
          if (parsed && typeof parsed === 'object') {
            srcEnclave = parsed.enclave || parsed.scope || 'commercial';
          }
        } catch {
          // Non-JSON fragment; still check regulated markers below
        }
        const compErr = assertCompartmentSafe(srcEnclave, 'commercial', line);
        if (compErr) {
          return `storyteller blocked this ${tool} to .rainmaker-inbox.jsonl: ${compErr}.`;
        }
      }
    }
  }

  // 6. Direct $CREW_CONFIG_DIR Memory Path Guard
  const memBlock = findMemoryPathGuard(tool, i, text, effectiveCwd);
  if (memBlock) return memBlock;

  if (!text) return null;

  // 7. Hardcoded & Generic Literal Secrets Guard (EL-04 active at default full level; never echoes raw secret)
  const secret = findSecret(text, level);
  if (secret) {
    return (
      `storyteller blocked this ${tool}: it contains a ${secret.kind} (${where}, line ${secret.line}). ` +
      'Secrets never go in code, commands, logs, memory files, or crew ledgers. Read from environment variables or a secret store, or switch to /storyteller lite if intentional.'
    );
  }

  // 8. Unsafe Shell Operations (EL-04 active at default full & paranoid levels)
  if (isShellTool(tool)) {
    const unsafeShell = findUnsafeShell(text);
    if (unsafeShell) {
      const tag = level === 'paranoid' ? ' (paranoid)' : '';
      return `storyteller${tag} blocked this ${tool}: ${unsafeShell.kind} (${where}, line ${unsafeShell.line}).`;
    }
  }

  // 9. Unsafe TLS Code Operations (active at full & paranoid levels)
  if (isFileTool(tool)) {
    const unsafeCode = findUnsafe(text, UNSAFE_CODE);
    if (unsafeCode) {
      const tag = level === 'paranoid' ? ' (paranoid)' : '';
      return `storyteller${tag} blocked this ${tool}: ${unsafeCode.kind} (${where}, line ${unsafeCode.line}).`;
    }
  }

  return null;
}

module.exports = {
  FILE_TOOLS,
  SHELL_TOOLS,
  check,
  findSecret,
  findVibesTamper,
  findCrewControlTamper,
  findMemoryPathGuard,
  resolveSiblingStores,
  findSiblingStoreMutation,
  extractApplyPatchTargets,
  extractFilePaths,
  extractShellMutatedPaths,
  resolveRealPathBestEffort,
  payload,
};

if (require.main === module) {
  (async () => {
    if (process.env.STORYTELLER_GUARD === '0') return;
    const input = await readInput();
    const _sid = input.session_id || input.sessionId || '';
    const _sDir = typeof stateDir === 'function' ? stateDir(process.env) : null;
    const _actRes = _act.resolveActivation('storyteller', _sid, process.env, {
      personaStateDir: _sDir,
      defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
    });
    if (!_actRes.active) return;
    const cwd = input.cwd || process.cwd();
    const toolName = input.tool_name || input.toolName || input.tool || '';
    const toolInput = input.tool_input || input.toolInput || input.input || input.arguments || {};
    const reason = check(toolName, toolInput, _actRes.level, process.env, cwd);
    if (reason) {
      const kind = reason.includes('VIBES')
        ? 'vibes-tamper'
        : reason.includes('.crew.json')
          ? 'crew-control-tamper'
          : reason.includes('Memory Write Authority') || reason.includes('memory path')
            ? 'memory-guard'
            : reason.includes('.storyteller.json') || reason.includes('sibling Crew store') || reason.includes('.rainmaker-inbox.jsonl')
              ? 'ledger-gatekeeper'
              : reason.includes('(paranoid)') ||
                  reason.includes('piping a download') ||
                  reason.includes('TLS verification') ||
                  reason.includes('world-writable') ||
                  reason.includes('skipping git hooks')
                ? 'unsafe-op'
                : 'secret';
      recordGuardBlock(input.session_id, kind, cwd);
      emitDeny(reason);
    }
  })().finally(() => setTimeout(() => process.exit(0), 0));
}
