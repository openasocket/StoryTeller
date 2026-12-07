// StoryTeller (Narrative Nate; switchable alter-ego: Narrative Nora) native extension for Pi and Oh My Pi (omp).
// Renders live TUI status strip (`● ✦ storyteller(nate): FULL`), registers `/storyteller`, `/nate`,
// `/nora`, `/storyteller-memory` (`inspect|pin|edit|forget|reset`), and all 4 domain sub-skill commands
// (`storyteller-icp`, `storyteller-copy`, `storyteller-seo`, `storyteller-launch`), and injects
// 13-persona Ensemble-adapted rules + compact `.storyteller.json` digest (<= 800 tokens) +
// deviation-driven `$CREW_CONFIG_DIR` 3-Tier Memory slice (<= 1,500-2,500 tokens) on `before_agent_start`.

import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  LEVELS,
  DEFAULT_LEVEL,
  normalizeLevel,
  personaLabel,
  defaultLevel,
  defaultPersona,
  readGuardStats,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
} = require('../hooks/lib.js');
const {
  DIGEST_MAX_CHARS,
  readLedger,
  formatLedgerContext,
} = require('../hooks/ledger.js');
const {
  DEFAULT_MEMORY_CHARS,
  MAX_MEMORY_CHARS,
  selectMemoryForTurn,
} = require('../hooks/memory.js');
const {
  parseCommand,
  handleSubcommand,
} = require('../hooks/prompt.js');

export const DOMAIN_SKILLS = [
  'storyteller-icp',
  'storyteller-copy',
  'storyteller-seo',
  'storyteller-launch',
];

const BASE_COMPLETIONS = [
  ...LEVELS,
  'ultra',
  'off',
  'status',
  'persona nate',
  'persona nathan',
  'persona nora',
  'thesis ',
  'icp ',
  'claim ',
  'campaign ',
  'brief',
  'pushback critical ',
  'pushback strategic ',
  'pushback hard-block ',
  'audit',
  'crew',
  'memory inspect',
  'memory list',
  'memory pin ',
  'memory edit ',
  'memory forget ',
  'memory reset',
  'share on',
  'share off',
];

const MEMORY_COMPLETIONS = [
  'inspect',
  'list',
  'pin ',
  'edit ',
  'forget ',
  'reset',
  'reset preferences',
  'reset insights',
  'reset learned-skills',
  'reset dead-ends',
];

export function parseStorytellerCommand(rawInput, currentLevel = DEFAULT_LEVEL) {
  const trimmed = String(rawInput || '').trim();
  if (!trimmed) {
    return currentLevel && currentLevel !== 'off'
      ? { type: 'status' }
      : { type: 'set-level', level: DEFAULT_LEVEL };
  }
  if (trimmed.toLowerCase() === 'status') {
    return { type: 'status' };
  }
  const parsed = parseCommand(`/storyteller ${trimmed}`);
  if (parsed === 'on') {
    return {
      type: 'set-level',
      level: currentLevel && currentLevel !== 'off' ? currentLevel : DEFAULT_LEVEL,
    };
  }
  if (typeof parsed === 'string') {
    const lvl = normalizeLevel(parsed);
    return lvl ? { type: 'set-level', level: lvl } : { type: 'invalid' };
  }
  if (parsed && typeof parsed === 'object' && parsed.action) {
    return { type: 'subcommand', cmd: parsed };
  }
  return { type: 'invalid' };
}

export function buildPiContextBundle(activeLevel, cwd = process.cwd(), env = process.env, evtPrompt = '') {
  if (!activeLevel || activeLevel === 'off') return '';
  const cfg = readLedger(cwd, env);
  const persona = (cfg && cfg.persona) || defaultPersona(env);
  const enclave = (cfg && cfg.enclave) || 'commercial';
  const teamSlug = (cfg && cfg.teamSlug) || 'default';
  const ensembleInfo = detectCrewEnsemble('storyteller', cwd, env);

  const parts = [formatEnsembleRules(rules(activeLevel, persona), ensembleInfo)];

  try {
    const digest = formatLedgerContext(cwd, env, {
      includeCrewPeers: Boolean(ensembleInfo.isEnsembleLeader),
      maxChars: DIGEST_MAX_CHARS,
    });
    if (digest) parts.push(digest.slice(0, DIGEST_MAX_CHARS));
  } catch {
    // Best-effort compact ledger digest
  }

  try {
    const primaryIcp =
      cfg && Array.isArray(cfg.icpSegments) && cfg.icpSegments[0]
        ? cfg.icpSegments[0].id || cfg.icpSegments[0].segment || ''
        : '';
    const mem = selectMemoryForTurn({
      env,
      enclave,
      teamSlug,
      task: evtPrompt || (cfg && cfg.positioningThesis) || '',
      icp: primaryIcp,
      maxChars: DEFAULT_MEMORY_CHARS,
    });
    if (mem && mem.text) {
      parts.push(mem.text.slice(0, MAX_MEMORY_CHARS));
    }
  } catch {
    // Best-effort deviation-driven top-K memory slice
  }

  return parts.filter(Boolean).join('\n\n');
}

export function formatStatusStripText({
  activeLevel = DEFAULT_LEVEL,
  persona = 'nate',
  verifiedClaims = 0,
  totalClaims = 0,
  guardBlocks = 0,
  agentBusy = true,
  paint = (_tone, text) => text,
} = {}) {
  const dot = agentBusy ? paint('accent', '●') : paint('dim', '○');
  const badge = `${dot} ✦ ${paint('muted', `storyteller(${persona}):`)} ${paint('text', String(activeLevel).toUpperCase())}`;
  const details = [`${verifiedClaims}/${totalClaims} claims`];
  if (guardBlocks > 0) details.push(`🛡️ ${guardBlocks} blocked`);
  return badge + paint('muted', ` · ${details.join(' · ')}`);
}

export default function registerStorytellerPi(host) {
  let activeLevel = defaultLevel();
  let agentBusy = false;

  function renderStatusStrip(ctx) {
    const ui = ctx?.ui;
    if (!ui?.setStatus) return;
    if (activeLevel === 'off') {
      ui.setStatus('storyteller', undefined);
      return;
    }
    let paint = (_tone, text) => text;
    try {
      if (ui.theme && typeof ui.theme.fg === 'function') {
        paint = (tone, str) => ui.theme.fg(tone, str);
      }
    } catch {
      return;
    }
    const cwd = process.cwd();
    const cfg = readLedger(cwd, process.env);
    const persona = (cfg && cfg.persona) || defaultPersona(process.env);
    const claims = Array.isArray(cfg?.claimsRegistry) ? cfg.claimsRegistry : [];
    const verifiedClaims = claims.filter((c) => c && c.verified && c.shippedEvidence).length;
    const guard = readGuardStats(process.env);
    const strip = formatStatusStripText({
      activeLevel,
      persona,
      verifiedClaims,
      totalClaims: claims.length,
      guardBlocks: Number(guard?.total) || 0,
      agentBusy,
      paint,
    });
    ui.setStatus('storyteller', strip);
  }

  const storytellerCommandSpec = {
    description:
      'Configure StoryTeller (Narrative Nate; alt: Nora) level (lite|full|paranoid|off), persona (nate|nora), thesis, ICP, claims, campaigns, pushback, audit, crew, 3-Tier Memory, or git sharing',
    getArgumentCompletions: (prefix) => {
      const p = String(prefix || '').trimStart().toLowerCase();
      return BASE_COMPLETIONS
        .filter((opt) => opt.toLowerCase().startsWith(p))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const cwd = process.cwd();
      const parsed = parseStorytellerCommand(args, activeLevel);

      if (parsed.type === 'status') {
        const cfg = readLedger(cwd, process.env);
        const persona = (cfg && cfg.persona) || defaultPersona(process.env);
        const claims = Array.isArray(cfg?.claimsRegistry) ? cfg.claimsRegistry : [];
        const verifiedClaims = claims.filter((c) => c && c.verified && c.shippedEvidence).length;
        ctx?.ui?.notify?.(
          `StoryTeller [${activeLevel}] • ${personaLabel(persona)} • ${verifiedClaims}/${claims.length} verified claims • enclave=${(cfg && cfg.enclave) || 'commercial'}`,
          'info'
        );
        return;
      }

      if (parsed.type === 'set-level') {
        activeLevel = parsed.level;
        host.appendEntry?.('storyteller-level', { level: activeLevel });
        renderStatusStrip(ctx);
        ctx?.ui?.notify?.(`StoryTeller level switched to ${activeLevel}.`, 'info');
        return;
      }

      if (parsed.type === 'subcommand') {
        const out = handleSubcommand(parsed.cmd, cwd, process.env);
        renderStatusStrip(ctx);
        ctx?.ui?.notify?.(out || 'StoryTeller command completed.', 'info');
        return;
      }

      ctx?.ui?.notify?.(
        'Usage: /storyteller [lite|full|paranoid|off|status|persona nate|nora|thesis|icp|claim|campaign|brief|pushback|audit|crew|memory inspect|pin|edit|forget|reset|share on|off]',
        'warning'
      );
    },
  };

  function makePersonaCommandSpec(targetPersona) {
    return {
      description: `Switch StoryTeller to ${personaLabel(targetPersona)} or run a StoryTeller level/subcommand`,
      getArgumentCompletions: storytellerCommandSpec.getArgumentCompletions,
      handler: async (args, ctx) => {
        const trimmed = String(args || '').trim();
        if (!trimmed) {
          const out = handleSubcommand({ action: 'persona', value: targetPersona }, process.cwd(), process.env);
          renderStatusStrip(ctx);
          ctx?.ui?.notify?.(out || `Switched to ${personaLabel(targetPersona)}.`, 'info');
          return;
        }
        return storytellerCommandSpec.handler(trimmed, ctx);
      },
    };
  }

  host.registerCommand('storyteller', storytellerCommandSpec);
  host.registerCommand('nate', makePersonaCommandSpec('nate'));
  host.registerCommand('nora', makePersonaCommandSpec('nora'));

  host.registerCommand('storyteller-memory', {
    description: 'Inspect, pin, edit, forget, or reset StoryTeller $CREW_CONFIG_DIR 3-Tier Memory',
    getArgumentCompletions: (prefix) => {
      const p = String(prefix || '').trimStart().toLowerCase();
      return MEMORY_COMPLETIONS
        .filter((opt) => opt.toLowerCase().startsWith(p))
        .map((value) => ({ value, label: value }));
    },
    handler: async (args, ctx) => {
      const trimmed = String(args || '').trim();
      const parsed = parseCommand(`/storyteller-memory ${trimmed}`.trim());
      if (parsed && typeof parsed === 'object') {
        const out = handleSubcommand(parsed, process.cwd(), process.env);
        ctx?.ui?.notify?.(out || 'StoryTeller memory command completed.', 'info');
        return;
      }
      ctx?.ui?.notify?.('Usage: /storyteller-memory [inspect|list|pin <id>|edit <id> <text>|forget <id>|reset [bucket]]', 'warning');
    },
  });

  for (const skillCmd of DOMAIN_SKILLS) {
    host.registerCommand(skillCmd, {
      description: `Run /skill:${skillCmd}`,
      handler: (args, ctx) => {
        const trimmed = String(args || '').trim();
        const prompt = trimmed ? `/skill:${skillCmd} ${trimmed}` : `/skill:${skillCmd}`;
        if (ctx?.isIdle?.() === false) {
          host.sendUserMessage(prompt, { expandPromptTemplates: true, deliverAs: 'followUp' });
        } else {
          host.sendUserMessage(prompt, { expandPromptTemplates: true });
        }
      },
    });
  }

  host.on('session_start', async (_evt, ctx) => {
    activeLevel = defaultLevel();
    renderStatusStrip(ctx);
  });

  host.on('agent_start', async (_evt, ctx) => {
    agentBusy = true;
    renderStatusStrip(ctx);
  });

  host.on('agent_end', async (_evt, ctx) => {
    agentBusy = false;
    renderStatusStrip(ctx);
  });

  host.on('before_agent_start', async (evt) => {
    if (!activeLevel || activeLevel === 'off') {
      if (evt?.systemPromptOptions?.sections) {
        delete evt.systemPromptOptions.sections.storyteller;
      }
      return;
    }
    const evtPrompt = typeof evt?.prompt === 'string' ? evt.prompt : '';
    const bundle = buildPiContextBundle(activeLevel, process.cwd(), process.env, evtPrompt);
    if (!bundle) return;
    if (evt?.systemPromptOptions?.sections && typeof evt.systemPromptOptions.sections === 'object') {
      evt.systemPromptOptions.sections.storyteller = bundle;
      return;
    }
    if (Array.isArray(evt?.systemPrompt)) {
      return { systemPrompt: [...evt.systemPrompt, bundle] };
    }
    const prefix = evt?.systemPrompt ? `${evt.systemPrompt}\n\n` : '';
    return { systemPrompt: `${prefix}${bundle}` };
  });
}
