'use strict';
const _act = require('./activation');
// SessionStart: load the StoryTeller (Narrative Nate; alt: Narrative Nora) ruleset for this session's level and persona,
// adapt rules cleanly for Singleton vs. 13-Persona Multi-Peer Ensemble mode, inject the compact
// .storyteller.json digest (<= 800 tokens / <= 3200 chars, zero raw JSON dumps), and attach the
// deviation-driven top-K memory slice from $CREW_CONFIG_DIR (<= 1,500-2,500 tokens).

const {
  readInput,
  readLevel,
  writeLevel,
  defaultPersona,
  emitContext,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
  defaultLevel,
  stateDir,
  formatStandaloneToolingContext,
} = require('./lib');
const { readLedger, formatLedgerContext } = require('./ledger');
const { selectMemoryForTurn } = require('./memory');
const { maybeSpawnBackgroundUpdateCheck } = require('../lib/auto-update');

(async () => {
  const input = await readInput();
  try {
    maybeSpawnBackgroundUpdateCheck({
      env: process.env,
      harness: (input && input.harness) || null,
    });
  } catch { /* best-effort; emit 0 stdout bytes */ }
  const _sid = input.session_id || input.sessionId || '';
  const _cwd0 = input.cwd || process.cwd();
  const _sDir = typeof stateDir === 'function' ? stateDir(process.env) : null;
  const _actRes = _act.resolveActivation('storyteller', _sid, process.env, {
    personaStateDir: _sDir,
    defaultLevelFn: typeof defaultLevel === 'function' ? defaultLevel : null,
  });
  if (!_actRes.active) return;
  const level = _actRes.level;
  try { writeLevel(_sid, level); } catch { /* best-effort */ }
  const _ensCheck = detectCrewEnsemble('storyteller', _cwd0, process.env);
  if (_actRes.mode === 'crew') {
    if (_ensCheck.isEnsembleLeader || (_ensCheck.installedPeers && _ensCheck.installedPeers.length <= 1)) {
      const roster = _act.formatCrewRosterBanner(_ensCheck, level);
      if (roster) emitContext('SessionStart', roster);
    }
    return;
  }
  _act.markHydrated('storyteller', _sid, _sDir);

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

  emitContext('SessionStart', text);
})().finally(() => setTimeout(() => process.exit(0), 0));
