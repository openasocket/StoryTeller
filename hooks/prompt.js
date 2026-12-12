'use strict';
const _act = require('./activation');
// UserPromptSubmit:
//   - "/storyteller <level>", "/nate <level>", "/nathan <level>", "/nora <level>",
//     "$storyteller <level>", "@storyteller <level>", and "stop storyteller" change session level.
//   - "/storyteller persona [nate|nathan|nora]" (or "/nate", "/nathan", "/nora") switches persona.
//   - "/storyteller thesis [text]" views or saves positioningThesis in .storyteller.json.
//   - "/storyteller icp [text]" views or appends an ICP segment in .storyteller.json.
//   - "/storyteller claim [text]" views or appends a claimsRegistry entry in .storyteller.json.
//   - "/storyteller campaign [text]" views or appends a campaign entry in .storyteller.json.
//   - "/storyteller brief" emits the 4-part launch delta brief (Done · Waiting on You · Failed · Cost/Attribution).
//   - "/storyteller pushback [text]" emits a canonical [CREW-PUSHBACK] executive card.
//   - "/storyteller audit" runs Proof-Backed, Attribution-Wired, INV-DC-10 Copy Lock, and read-only VIBES checks.
//   - "/storyteller crew" displays active 13-persona Crew peers and ensemble leader.
//   - "/storyteller-memory [inspect|list|pin <id>|edit <id> <text>|forget <id>|reset]"
//     (or "/storyteller memory ...") runs the Human Memory Inspector over $CREW_CONFIG_DIR.
//   - "/storyteller share [on|off]" toggles git sharing of .storyteller.json.

const {
  readInput,
  readLevel,
  writeLevel,
  writePersona,
  defaultPersona,
  normalizeLevel,
  normalizePersona,
  personaLabel,
  emitContext,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  stateDir,
  defaultLevel,
  formatStandaloneToolingContext,
} = require('./lib');
const {
  readLedger,
  writeLedger,
  checkProofBackedClaims,
  checkAttributionWired,
  checkRegulatedCopyLock,
  readVibesSummary,
  resolveSparkConfigPath,
  formatCrewContext,
  formatLedgerContext,
  formatPushbackEnvelope,
  formatLaunchDeltaBrief,
} = require('./ledger');
const {
  inspectMemory,
  pinMemoryEntry,
  editMemoryEntry,
  forgetMemoryEntry,
  resetMemoryStore,
  formatMemoryInspector,
} = require('./memory');
const { maybeSpawnBackgroundUpdateCheck } = require('../lib/auto-update');

function parseMemoryArgs(argStr) {
  const trimmed = String(argStr || '').trim();
  if (!trimmed) {
    return { action: 'memory', subaction: 'inspect', id: '', text: '', bucket: 'all', args: '' };
  }

  const m = trimmed.match(/^(\S+)(?:\s+([\s\S]+))?$/);
  const verb = (m ? m[1] : trimmed).toLowerCase();
  const rest = m && m[2] ? m[2].trim() : '';

  if (verb === 'inspect' || verb === 'list') {
    return { action: 'memory', subaction: verb, id: '', text: '', bucket: 'all', args: rest };
  }
  if (verb === 'pin' || verb === 'forget') {
    const id = rest.split(/\s+/)[0] || '';
    return { action: 'memory', subaction: verb, id, text: '', bucket: '', args: rest };
  }
  if (verb === 'edit') {
    const em = rest.match(/^(\S+)(?:\s+([\s\S]+))?$/);
    const id = em ? em[1] : '';
    const text = em && em[2] ? em[2].trim() : '';
    return { action: 'memory', subaction: 'edit', id, text, bucket: '', args: rest };
  }
  if (verb === 'reset') {
    const bucket = rest.split(/\s+/)[0] || 'all';
    return { action: 'memory', subaction: 'reset', id: '', text: '', bucket, args: rest };
  }
  return 'unknown';
}

function parseCommand(prompt) {
  const raw = String(prompt || '').trim();
  if (!raw) return null;
  const low = raw.toLowerCase();

  if (/^(?:stop storyteller|storyteller off|nate off|nathan off|nora off)\b/.test(low)) {
    return 'off';
  }

  // Dedicated /storyteller-memory slash command (also accepts @/$ and namespaced plugin form)
  const memMatch = raw.match(/^[/@$](?:storyteller(?::storyteller)?)-memory(?:\s+([\s\S]+))?$/i);
  if (memMatch) {
    return parseMemoryArgs(memMatch[1] || '');
  }

  // Bare persona switches: /nate, /nathan, /nora
  if (/^[/@$](?:nate|nathan)(?:\s*)$/i.test(raw)) return { action: 'persona', value: 'nate' };
  if (/^[/@$]nora(?:\s*)$/i.test(raw)) return { action: 'persona', value: 'nora' };

  const m = raw.match(/^[/@$](?:storyteller(?::storyteller)?|nate|nathan|nora)(?:\s+([\s\S]+))?$/i);
  if (!m) return null;
  if (!m[1]) return 'on';

  const rest = m[1].trim();
  const tokens = rest.split(/\s+/);
  const sub = tokens[0].toLowerCase();

  if (tokens.length === 1) {
    if (sub === 'on' || sub === 'enable') return 'on';
    if (sub === 'disable') return 'off';
    if (sub === 'status') return { action: 'status' };
    const lvl = normalizeLevel(sub);
    if (lvl) return lvl;
    const per = normalizePersona(sub);
    if (per) return { action: 'persona', value: per };
    if (sub === 'persona') return { action: 'persona', value: '' };
    if (sub === 'thesis') return { action: 'thesis', value: '' };
    if (sub === 'icp') return { action: 'icp', value: '' };
    if (sub === 'claim') return { action: 'claim', value: '' };
    if (sub === 'campaign') return { action: 'campaign', value: '' };
    if (sub === 'brief' || sub === 'delta' || sub === 'digest') return { action: 'brief', value: '' };
    if (sub === 'pushback') return { action: 'pushback', value: '' };
    if (sub === 'audit') return { action: 'audit' };
    if (sub === 'crew') return { action: 'crew' };
    if (sub === 'memory') return parseMemoryArgs('');
    if (sub === 'share') return { action: 'share', value: '' };
    return 'unknown';
  }

  if (sub === 'persona') {
    const per = normalizePersona(tokens[1]);
    return per ? { action: 'persona', value: per } : 'unknown';
  }
  if (sub === 'thesis') return { action: 'thesis', value: rest.slice(sub.length).trim() };
  if (sub === 'icp') return { action: 'icp', value: rest.slice(sub.length).trim() };
  if (sub === 'claim') return { action: 'claim', value: rest.slice(sub.length).trim() };
  if (sub === 'campaign') return { action: 'campaign', value: rest.slice(sub.length).trim() };
  if (sub === 'brief' || sub === 'delta' || sub === 'digest') return { action: 'brief', value: rest.slice(sub.length).trim() };
  if (sub === 'pushback') return { action: 'pushback', value: rest.slice(sub.length).trim() };
  if (sub === 'audit') return { action: 'audit' };
  if (sub === 'crew') return { action: 'crew' };
  if (sub === 'memory') return parseMemoryArgs(rest.slice(sub.length).trim());
  if (sub === 'share') {
    const mode = tokens[1].toLowerCase();
    return mode === 'on' || mode === 'off' ? { action: 'share', value: mode } : 'unknown';
  }
  const _lvlHead = normalizeLevel(sub);
  if (_lvlHead && _lvlHead !== 'off' && tokens.length >= 2) {
    return { action: 'oneshot', level: _lvlHead, prompt: rest.slice(tokens[0].length).trim() };
  }
  if (tokens.length >= 2) {
    return { action: 'oneshot', prompt: rest };
  }
  return 'unknown';
}

function handleSubcommand(cmd, cwd = process.cwd(), env = process.env) {
  if (!cmd || typeof cmd !== 'object') return '';

  try {
    if (cmd.action === 'persona') {
      const cfg = readLedger(cwd, env);
      if (!cmd.value) {
        const cur = (cfg && cfg.persona) || defaultPersona(env);
        return `STORYTELLER persona is currently ${personaLabel(cur)}. Toggle with /storyteller persona nate|nathan|nora. Confirm in one short line.`;
      }
      const saved = writeLedger(cwd, { persona: cmd.value }, env);
      return `STORYTELLER persona switched to ${personaLabel(saved.persona)} (${saved.shared ? '.storyteller.json, shared' : 'local'}). Confirm in one short line.\n\n${formatLedgerContext(cwd, env)}`;
    }

    if (cmd.action === 'thesis') {
      const cfg = readLedger(cwd, env);
      if (!cmd.value) {
        const cur = (cfg && cfg.positioningThesis) || 'unset';
        return `STORYTELLER positioningThesis: ${cur}. Set with /storyteller thesis <1-sentence wedge>. Confirm in one short line.`;
      }
      const saved = writeLedger(cwd, { positioningThesis: cmd.value }, env);
      return `STORYTELLER positioningThesis saved (${saved.shared ? '.storyteller.json, shared' : 'local'}): "${saved.positioningThesis}". Confirm in one short line.\n\n${formatLedgerContext(cwd, env)}`;
    }

    if (cmd.action === 'icp') {
      const cfg = readLedger(cwd, env);
      if (!cmd.value) {
        const list = cfg && Array.isArray(cfg.icpSegments) && cfg.icpSegments.length
          ? cfg.icpSegments.map((s) => `${s.id} (${s.secondsToClarity}s): ${s.segment}`).join(' | ')
          : 'unset';
        return `STORYTELLER icpSegments: ${list}. Add an ICP with /storyteller icp <segment> [| <acute pain> | <displaced alternative>]. Confirm in one short line.`;
      }
      const existing = (cfg && Array.isArray(cfg.icpSegments)) ? cfg.icpSegments : [];
      const parts = cmd.value.split('|').map((s) => s.trim()).filter(Boolean);
      const nextId = `ICP-${String(existing.length + 1).padStart(2, '0')}`;
      const nextSeg = {
        id: nextId,
        segment: parts[0] || cmd.value,
        acutePain: parts[1] || 'Undefined status-quo pain — validate jointly with RainMaker',
        displacedAlternative: parts[2] || 'Generic feature-soup status quo',
        secondsToClarity: 5,
      };
      const saved = writeLedger(cwd, { icpSegments: [...existing, nextSeg] }, env);
      return `STORYTELLER ICP segment ${nextId} saved (${saved.shared ? '.storyteller.json, shared' : 'local'}): "${nextSeg.segment}". Confirm in one short line.\n\n${formatLedgerContext(cwd, env)}`;
    }

    if (cmd.action === 'claim') {
      const cfg = readLedger(cwd, env);
      if (!cmd.value) {
        const claims = (cfg && Array.isArray(cfg.claimsRegistry)) ? cfg.claimsRegistry : [];
        const verifiedCount = claims.filter((c) => c.verified && c.shippedEvidence).length;
        const list = claims.length
          ? claims.map((c) => `${c.id}[${c.verified ? 'verified' : 'unverified'}]: ${c.claim}`).join(' | ')
          : 'unset';
        return `STORYTELLER claimsRegistry (${verifiedCount}/${claims.length} verified): ${list}. Add a claim with /storyteller claim <claim> [| <shipped evidence>]. Confirm in one short line.`;
      }
      const existing = (cfg && Array.isArray(cfg.claimsRegistry)) ? cfg.claimsRegistry : [];
      const parts = cmd.value.split('|').map((s) => s.trim()).filter(Boolean);
      const nextId = `CLM-${String(existing.length + 1).padStart(2, '0')}`;
      const evidence = parts[1] ? parts[1].replace(/^evidence\s*:\s*/i, '').trim() : '';
      const nextClaim = {
        id: nextId,
        claim: parts[0] || cmd.value,
        shippedEvidence: evidence,
        verified: Boolean(evidence),
        verifiedBy: 'storyteller',
      };
      const saved = writeLedger(cwd, { claimsRegistry: [...existing, nextClaim] }, env);
      return `STORYTELLER claim ${nextId} saved [${nextClaim.verified ? 'verified' : 'unverified'}] (${saved.shared ? '.storyteller.json, shared' : 'local'}): "${nextClaim.claim}". Confirm in one short line.\n\n${formatLedgerContext(cwd, env)}`;
    }

    if (cmd.action === 'campaign') {
      const cfg = readLedger(cwd, env);
      if (!cmd.value) {
        const camps = (cfg && Array.isArray(cfg.campaigns)) ? cfg.campaigns : [];
        const list = camps.length
          ? camps.map((c) => `${c.id}[${c.status} · $${c.paidSpendUsd} · ${c.attribution && c.attribution.wired ? 'wired' : 'unwired'}]: ${c.title}`).join(' | ')
          : 'unset';
        return `STORYTELLER campaigns: ${list}. Add a campaign with /storyteller campaign <title> [| <wedge>]. Confirm in one short line.`;
      }
      const existing = (cfg && Array.isArray(cfg.campaigns)) ? cfg.campaigns : [];
      const parts = cmd.value.split('|').map((s) => s.trim()).filter(Boolean);
      const nextId = `CMP-${String(existing.length + 1).padStart(2, '0')}`;
      const defaultIcpId = cfg && Array.isArray(cfg.icpSegments) && cfg.icpSegments[0] ? cfg.icpSegments[0].id : 'ICP-01';
      const verifiedClaimIds = cfg && Array.isArray(cfg.claimsRegistry)
        ? cfg.claimsRegistry.filter((c) => c.verified && c.shippedEvidence).map((c) => c.id)
        : [];
      const nextCamp = {
        id: nextId,
        title: parts[0] || cmd.value,
        icpId: defaultIcpId,
        wedge: parts[1] || (cfg && cfg.positioningThesis) || 'Proof-backed positioning wedge',
        channels: ['organic-docs', 'seo-aeo'],
        paidSpendUsd: 0,
        attribution: {
          utmCampaign: '',
          primaryEvent: '',
          owner: 'measureup',
          wired: false,
        },
        claimIds: verifiedClaimIds.slice(0, 4),
        status: 'planned',
      };
      const saved = writeLedger(cwd, { campaigns: [...existing, nextCamp] }, env);
      return `STORYTELLER campaign ${nextId} saved (${saved.shared ? '.storyteller.json, shared' : 'local'}): "${nextCamp.title}". Wire utmCampaign + primaryEvent with MeasureUp before launch.\n\n${formatLedgerContext(cwd, env)}`;
    }

    if (cmd.action === 'brief') {
      const cfg = readLedger(cwd, env);
      const vibes = readVibesSummary(cwd);
      const brief = formatLaunchDeltaBrief(
        cmd.value ? { done: cmd.value } : {},
        cfg,
        { vibes }
      );
      return `${brief}\n\n${formatLedgerContext(cwd, env)}`;
    }

    if (cmd.action === 'pushback') {
      const rawText = String(cmd.value || '').trim();
      let severity = 'strategic';
      let askText = rawText;

      const sevMatch = rawText.match(/^(hard-block|critical|strategic)\s+([\s\S]+)$/i);
      if (sevMatch) {
        severity = sevMatch[1].toLowerCase();
        askText = sevMatch[2].trim();
      } else if (/\b(?:untracked|certified|cmmc|hipaa|pci|soc\s*2|unverified|vaporware|fake|fabricat)/i.test(rawText)) {
        severity = 'hard-block';
      } else if (/\b(?:feature[- ]soup|no icp|spend|budget|paid)\b/i.test(rawText)) {
        severity = 'critical';
      }

      const card = formatPushbackEnvelope({
        id: 'PB-ST-01',
        severity,
        askChallenged: askText || 'Launch request lacking verified shipped proof or wired attribution',
        reason:
          severity === 'hard-block'
            ? 'Violates Proof-Backed parity, Attribution-Wired spend caps, or regulated INV-DC-10 Copy Lock.'
            : 'Weakens ICP differentiation or risks launching without verified proof and conversion attribution.',
        recommendedCall:
          'Lock the 5-second ICP wedge, map every headline 1:1 to verified claimsRegistry artifacts, and wire MeasureUp attribution before spending.',
        impactDelta: 'Eliminates unverified claim risk and prevents untracked launch spend.',
      });
      return `${card}\n\n${formatLedgerContext(cwd, env)}`;
    }

    if (cmd.action === 'audit') {
      const cfg = readLedger(cwd, env);
      const vibes = readVibesSummary(cwd);
      const sparkPath = resolveSparkConfigPath(cwd);
      if (!cfg) {
        return `STORYTELLER Audit: no .storyteller.json ledger found in this workspace. Initialize with /storyteller thesis <text>. VIBES present=${vibes.present} (read-only).`;
      }
      const proofErr = checkProofBackedClaims(cfg);
      const attrErr = checkAttributionWired(cfg);
      const copyLockErr = checkRegulatedCopyLock(cfg);
      const verifiedClaims = cfg.claimsRegistry.filter((c) => c.verified && c.shippedEvidence).length;
      const lines = [
        `STORYTELLER Gate & Provenance Audit (enclave=${cfg.enclave} · team=${cfg.teamSlug}):`,
        `- Proof-Backed Gate: ${proofErr ? `FAIL — ${proofErr}` : `PASS (${verifiedClaims}/${cfg.claimsRegistry.length} verified claims)`}`,
        `- Attribution-Wired Gate: ${attrErr ? `FAIL — ${attrErr}` : `PASS (${cfg.campaigns.length} campaign(s) checked)`}`,
        `- Regulated Copy Lock (INV-DC-10): ${copyLockErr ? `FAIL — ${copyLockErr}` : `PASS (enclave=${cfg.enclave})`}`,
        `- VIBES Provenance (read-only): ${vibes.present ? `${vibes.verifiedTurns}/${vibes.totalTurns} verified turns · ${vibes.evidenceCount} evidence artifact(s)` : 'not initialized in repo'}`,
        `- Automation Config: ${sparkPath ? (sparkPath.endsWith('.crew/sparks.yaml') || sparkPath.endsWith('.crew\\sparks.yaml') ? '.crew/sparks.yaml (Crew Spark)' : '.maestro/cue.yaml (read-fallback)') : 'none'}`,
      ];
      return `${lines.join('\n')}\n\n${formatLedgerContext(cwd, env)}`;
    }

    if (cmd.action === 'crew') {
      const ensemble = detectCrewEnsemble('storyteller', cwd, env);
      const crewSummary = formatCrewContext(cwd) || 'No sibling Crew store files initialized in this workspace yet.';
      return (
        `STORYTELLER (Narrative Nate; alt: Nora) 13-Persona Crew Status:\n` +
        `Ensemble: ${ensemble.isEnsemble ? 'ACTIVE' : 'SOLO'} | Leader: ${ensemble.leaderId} | Installed Peers (${ensemble.installedPeers.length}): ${ensemble.installedPeers.join(' -> ')}\n` +
        `${crewSummary}\n\n${formatLedgerContext(cwd, env)}`
      );
    }

    if (cmd.action === 'memory') {
      const cfg = readLedger(cwd, env);
      const enclave = (cfg && cfg.enclave) || 'commercial';
      const teamSlug = (cfg && cfg.teamSlug) || 'default';
      const opts = { env, enclave, teamSlug };
      const sub = cmd.subaction || 'inspect';

      if (sub === 'inspect' || sub === 'list') {
        const snap = inspectMemory(opts);
        return formatMemoryInspector('inspect', snap);
      }
      if (sub === 'pin') {
        if (!cmd.id) return 'Usage: /storyteller-memory pin <id>';
        return formatMemoryInspector('pin', pinMemoryEntry(cmd.id, opts));
      }
      if (sub === 'edit') {
        if (!cmd.id || !cmd.text) return 'Usage: /storyteller-memory edit <id> <new text>';
        return formatMemoryInspector('edit', editMemoryEntry(cmd.id, cmd.text, opts));
      }
      if (sub === 'forget') {
        if (!cmd.id) return 'Usage: /storyteller-memory forget <id>';
        return formatMemoryInspector('forget', forgetMemoryEntry(cmd.id, opts));
      }
      if (sub === 'reset') {
        return formatMemoryInspector('reset', resetMemoryStore(Object.assign({}, opts, { bucket: cmd.bucket || 'all' })));
      }
      return 'STORYTELLER Memory Inspector: unknown verb. Use inspect, list, pin <id>, edit <id> <text>, forget <id>, or reset [bucket].';
    }

    if (cmd.action === 'share') {
      if (!cmd.value) {
        const cfg = readLedger(cwd, env);
        const shared = !cfg || cfg.shared !== false;
        return `STORYTELLER sharing is currently ${shared ? 'ON (stored in .storyteller.json for git commit)' : 'OFF (stored locally in $CREW_CONFIG_DIR/projects/storyteller/ and excluded via .git/info/exclude)'}. Toggle with /storyteller share on|off. Confirm in one short line.`;
      }
      const shared = cmd.value === 'on';
      writeLedger(cwd, { shared }, env);
      return shared
        ? `STORYTELLER sharing enabled: sanitized ledger written to .storyteller.json (ready to commit to git). Confirm in one short line.\n\n${formatLedgerContext(cwd, env)}`
        : 'STORYTELLER sharing disabled: .storyteller.json moved to local storage ($CREW_CONFIG_DIR/projects/storyteller/) and added to .git/info/exclude. Confirm in one short line.';
    }
  } catch (err) {
    return `STORYTELLER command blocked: ${err && err.message ? err.message : String(err)}`;
  }

  return '';
}


function _buildActivationFullContext(input, env, ensembleInfo, level) {
  try {
    const ss = require('./session-start');
    if (typeof ss.buildFullContext === 'function') {
      const out = ss.buildFullContext(input, env, ensembleInfo, level);
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
    if (typeof ss.buildSessionStartContext === 'function') {
      const out = ss.buildSessionStartContext(input, { ...(env || process.env), STORYTELLER_LEVEL: level });
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
    if (typeof ss.buildSessionContext === 'function') {
      const out = ss.buildSessionContext(input, { ...(env || process.env), STORYTELLER_LEVEL: level });
      if (out) return typeof out === 'string' ? out : (typeof out.text === 'string' ? out.text : '');
    }
  } catch { /* fallback to rules */ }
  try {
    const base = typeof formatEnsembleRules === 'function'
      ? formatEnsembleRules(rules(level), ensembleInfo)
      : rules(level);
    const cwd = (input && input.cwd) || process.cwd();
    const toolingLine = typeof formatStandaloneToolingContext === 'function'
      ? formatStandaloneToolingContext(cwd, env || process.env)
      : '';
    return toolingLine ? `${base}\n\n${toolingLine}` : base;
  } catch {
    return '';
  }
}

function _handleActivatedPrompt(input, env = process.env) {
  const safeInput = input && typeof input === 'object' ? input : {};
  const safeEnv = env || process.env;
  const promptText = String(safeInput.prompt || '');
  const sessionId = safeInput.session_id || safeInput.sessionId || '';
  const cwd = safeInput.cwd || process.cwd();
  const sDir = typeof stateDir === 'function' ? stateDir(safeEnv) : null;
  const ensembleInfo = detectCrewEnsemble('storyteller', cwd, safeEnv);
  const isLeader = Boolean(ensembleInfo.isEnsembleLeader || !ensembleInfo.installedPeers || ensembleInfo.installedPeers.length <= 1);
  const defLvl = (typeof defaultLevel === 'function' && defaultLevel(safeEnv) !== 'off') ? defaultLevel(safeEnv) : 'full';

  // 1. Global /crew on | /crew off | /crew status toggle
  const crewCmd = _act.parseCrewCommand(promptText);
  if (crewCmd) {
    if (crewCmd.crewAction === 'on') {
      _act.writeCrewSessionState(sessionId, { enabled: true, level: crewCmd.level || defLvl }, safeEnv);
      _act.writePersonaSessionState('storyteller', sessionId, { enabled: null, oneShot: false, oneShotLevel: null }, safeEnv, sDir);
      _act.clearHydrated('storyteller', sessionId, sDir);
      return isLeader ? _act.formatCrewRosterBanner(ensembleInfo, crewCmd.level || defLvl) : '';
    }
    if (crewCmd.crewAction === 'off') {
      _act.writeCrewSessionState(sessionId, { enabled: false }, safeEnv);
      _act.writePersonaSessionState('storyteller', sessionId, { enabled: false, level: 'off', oneShot: false }, safeEnv, sDir);
      _act.clearHydrated('storyteller', sessionId, sDir);
      return isLeader
        ? 'CREW MODE OFF for this session. All personas returned to standby (use /<persona> <prompt> for one-shot tasks, /<persona> on to enable one persona, or /crew on to re-enable Crew). Confirm in one short line.'
        : '';
    }
    if (crewCmd.crewAction === 'status') {
      return isLeader ? _act.formatCrewStatusBanner(ensembleInfo, sessionId, safeEnv) : '';
    }
  }

  const cmd = parseCommand(promptText);
  const actBefore = _act.resolveActivation('storyteller', sessionId, safeEnv, {
    personaStateDir: sDir,
    defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
  });

  // 2. Ordinary prompt (no /<persona> command)
  if (!cmd) {
    if (_act.isPersonaBranchSlash('storyteller', ["nate","nora","narrative"], promptText)) {
      _act.writePersonaSessionState('storyteller', sessionId, { oneShot: true, oneShotLevel: actBefore.active ? actBefore.level : defLvl }, safeEnv, sDir);
      return '';
    }
    _act.clearPersonaOneShot('storyteller', sessionId, safeEnv, sDir);
    const act = _act.resolveActivation('storyteller', sessionId, safeEnv, {
      personaStateDir: sDir,
      defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
    });
    if (!act.active) return '';
    if ((act.mode === 'crew' || act.mode === 'persona') && !_act.isHydrated('storyteller', sessionId, sDir) && _act.matchesPersonaRelevance('storyteller', promptText)) {
      _act.markHydrated('storyteller', sessionId, sDir);
      return _buildActivationFullContext(safeInput, safeEnv, ensembleInfo, act.level);
    }
    return '';
  }

  // 3. One-shot ("onesie-twosie") task invocation: /<id> <prompt>
  if (typeof cmd === 'object' && cmd.action === 'oneshot') {
    try {
      maybeSpawnBackgroundUpdateCheck({ env: safeEnv, harness: safeInput.harness || null });
    } catch { /* best-effort; emit 0 stdout bytes */ }
    const oneLevel = cmd.level || (actBefore.active ? actBefore.level : defLvl);
    _act.writePersonaSessionState('storyteller', sessionId, { oneShot: true, oneShotLevel: oneLevel }, safeEnv, sDir);
    const fullCtx = _buildActivationFullContext(safeInput, safeEnv, ensembleInfo, oneLevel);
    return _act.formatOneShotHeader('StoryTeller', 'storyteller', oneLevel) + (fullCtx ? '\n\n' + fullCtx : '');
  }

  // 4. Status query: /<id> status
  if (typeof cmd === 'object' && cmd.action === 'status') {
    return _act.formatPersonaStatusLine('StoryTeller', 'storyteller', actBefore);
  }

  // 5. Known subcommands (map, load, memory, triage, verify, persona, share, etc.)
  if (typeof cmd === 'object' && cmd.action) {
    return null; // delegate to native main() subcommand handler
  }

  // 6. Explicit enable / disable / level switch
  if (cmd === 'off') {
    _act.writePersonaSessionState('storyteller', sessionId, { enabled: false, level: 'off', oneShot: false }, safeEnv, sDir);
    _act.clearHydrated('storyteller', sessionId, sDir);
    try { writeLevel(sessionId, 'off', safeEnv); } catch { /* best-effort */ }
    return 'STORYTELLER MODE OFF for this session (returned to standby). Confirm in one short line.';
  }
  if (cmd === 'on' || cmd === 'lite' || cmd === 'full' || cmd === 'paranoid') {
    try {
      maybeSpawnBackgroundUpdateCheck({ env: safeEnv, harness: safeInput.harness || null });
    } catch { /* best-effort; emit 0 stdout bytes */ }
    const curLvl = actBefore.active ? actBefore.level : defLvl;
    const next = cmd === 'on' ? curLvl : cmd;
    _act.writePersonaSessionState('storyteller', sessionId, { enabled: true, level: next, oneShot: false }, safeEnv, sDir);
    _act.markHydrated('storyteller', sessionId, sDir);
    try { writeLevel(sessionId, next, safeEnv); } catch { /* best-effort */ }
    return null; // delegate to native main() to emit persona-flavored level confirmation + rules
  }

  return null;
}

async function main() {
  const input = await readInput();
  const _activatedOut = _handleActivatedPrompt(input, process.env);
  if (_activatedOut !== null) {
    if (_activatedOut) emitContext('UserPromptSubmit', _activatedOut);
    return;
  }
  const cmd = parseCommand(input.prompt);
  if (!cmd) return;

  const id = input.session_id;
  const cwd = input.cwd || process.cwd();
  const current = readLevel(id);
  const cfg = readLedger(cwd, process.env);
  const persona = (cfg && cfg.persona) || defaultPersona(process.env);

  if (typeof cmd === 'object' && cmd.action) {
    if (cmd.action === 'persona' && cmd.value) {
      try { writePersona(id, cmd.value); } catch { /* best-effort */ }
    }
    emitContext('UserPromptSubmit', handleSubcommand(cmd, cwd, process.env));
    return;
  }

  if (cmd === 'unknown') {
    emitContext(
      'UserPromptSubmit',
      `STORYTELLER: unknown command or level. Use lite, full, paranoid, off, persona nate|nora, thesis <text>, icp <text>, claim <text>, campaign <text>, brief, pushback <text>, audit, crew, memory [inspect|pin|edit|forget|reset], or share on|off. Level stays ${current}.`
    );
    return;
  }

  const next = cmd === 'on' ? (current === 'off' ? 'full' : current) : cmd;
  writeLevel(id, next);
  const ensembleInfo = detectCrewEnsemble('storyteller', cwd, process.env);
  const toolingLine = formatStandaloneToolingContext(cwd, process.env);
  const activeRules = formatEnsembleRules(rules(next, persona), ensembleInfo) + (toolingLine ? `\n\n${toolingLine}` : '');
  emitContext(
    'UserPromptSubmit',
    next === 'off'
      ? 'STORYTELLER MODE OFF for this session. Confirm in one short line.'
      : `STORYTELLER level is now ${next}. Confirm in one short line.\n\n${activeRules}`
  );
}

module.exports = { parseCommand, handleSubcommand };

if (require.main === module) main().finally(() => setTimeout(() => process.exit(0), 0));
