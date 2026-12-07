'use strict';
const _act = require('./activation');
// SubagentStart: session context never reaches spawned child subagents automatically,
// so hand them the active StoryTeller (Narrative Nate; alt: Narrative Nora) ruleset (adapted for Singleton vs.
// 13-Persona Ensemble mode), compact .storyteller.json digest (<= 800 tokens), and bounded
// deviation-driven $CREW_CONFIG_DIR memory slice (<= 1,500-2,500 tokens).
// STORYTELLER_SUBAGENTS=0 disables this hook.

const {
  readInput,
  readLevel,
  defaultPersona,
  emitContext,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  stateDir,
  defaultLevel,
  formatStandaloneToolingContext,
} = require('./lib');
const { readLedger, formatLedgerContext } = require('./ledger');
const { selectMemoryForTurn } = require('./memory');

(async () => {
  if (process.env.STORYTELLER_SUBAGENTS === '0') return;
  const input = await readInput();
  const _sid = input.session_id || input.sessionId || '';
  const _cwd0 = input.cwd || process.cwd();
  const _ens0 = detectCrewEnsemble('storyteller', _cwd0, process.env);
  if (_act.isSubagentUtilityOrSibling('storyteller', input, _ens0)) return;
  const _selfSub = _act.isSubagentTargetingSelf('storyteller', input);
  const _sDir = typeof stateDir === 'function' ? stateDir(process.env) : null;
  const _actRes = _act.resolveActivation('storyteller', _sid, process.env, {
    personaStateDir: _sDir,
    defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
  });
  if (!_selfSub && !_actRes.active) return;
  const level = _actRes.active ? _actRes.level : (typeof defaultLevel === 'function' && defaultLevel(process.env) !== 'off' ? defaultLevel(process.env) : 'full');
  if (!_selfSub && _actRes.mode === 'crew') {
    if (_ens0.isEnsembleLeader || (_ens0.installedPeers && _ens0.installedPeers.length <= 1)) {
      const roster = _act.formatCrewRosterBanner(_ens0, level);
      if (roster) emitContext('SubagentStart', roster);
    }
    return;
  }

  const cwd = input.cwd || process.cwd();
  const cfg = readLedger(cwd, process.env);
  const persona = (cfg && cfg.persona) || defaultPersona(process.env);
  const enclave = (cfg && cfg.enclave) || 'commercial';
  const teamSlug = (cfg && cfg.teamSlug) || 'default';
  const ensembleInfo = detectCrewEnsemble('storyteller', cwd, process.env);

  let text = formatEnsembleRules(rules(level, persona), ensembleInfo);

  try {
    const toolingLine = formatStandaloneToolingContext(cwd, process.env);
    if (toolingLine) text += '\n\n' + toolingLine;
  } catch { /* best-effort */ }

  try {
    const digest = formatLedgerContext(cwd, process.env, {
      includeCrewPeers: ensembleInfo.isEnsembleLeader,
      omitEmpty: true,
    });
    if (digest) text += '\n\n' + digest;
  } catch { /* best-effort */ }

  try {
    const primaryIcp =
      cfg && Array.isArray(cfg.icpSegments) && cfg.icpSegments[0]
        ? cfg.icpSegments[0].id || cfg.icpSegments[0].segment || ''
        : '';
    const mem = selectMemoryForTurn({
      env: process.env,
      enclave,
      teamSlug,
      task: input.prompt || (cfg && cfg.positioningThesis) || '',
      icp: primaryIcp,
    });
    const hasCanon = Boolean(
      mem &&
        mem.canon &&
        (mem.canon.positioningThesis ||
          (Array.isArray(mem.canon.complianceFloor) && mem.canon.complianceFloor.length > 0))
    );
    if (mem && mem.text && ((Array.isArray(mem.selected) && mem.selected.length > 0) || hasCanon)) {
      text += '\n\n' + mem.text;
    }
  } catch { /* best-effort */ }

  emitContext('SubagentStart', text);
})().finally(() => setTimeout(() => process.exit(0), 0));
