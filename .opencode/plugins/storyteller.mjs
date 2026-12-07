// StoryTeller (Narrative Nate; switchable alter-ego: Narrative Nora) native plugin for OpenCode & Kilo Code.
// Loads all 6 bundled StoryTeller skills from ../../skills, registers /storyteller and
// /storyteller-memory commands, and injects 13-persona Ensemble-adapted rules + compact
// .storyteller.json digest (<= 800 tokens) + deviation-driven $CREW_CONFIG_DIR 3-Tier Memory
// slice (<= 1,500-2,500 tokens) on context, compaction, and experimental.chat.system.transform.

import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pluginDir = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

const {
  defaultLevel,
  defaultPersona,
  normalizeLevel,
  rules,
  detectCrewEnsemble,
  formatEnsembleRules,
} = require('../../hooks/lib.js');
const {
  parseCommand,
  handleSubcommand,
} = require('../../hooks/prompt.js');
const {
  DIGEST_MAX_CHARS,
  readLedger,
  formatLedgerContext,
} = require('../../hooks/ledger.js');
const {
  DEFAULT_MEMORY_CHARS,
  MAX_MEMORY_CHARS,
  selectMemoryForTurn,
} = require('../../hooks/memory.js');
const {
  readRegularFileBounded,
} = require('../../lib/fs-safe.js');

let sessionLevel = defaultLevel();

export function assembleContextPayload(workspaceRoot = process.cwd(), env = process.env, taskPrompt = '') {
  if (!sessionLevel || sessionLevel === 'off') return '';
  const cfg = readLedger(workspaceRoot, env);
  const persona = (cfg && cfg.persona) || defaultPersona(env);
  const enclave = (cfg && cfg.enclave) || 'commercial';
  const teamSlug = (cfg && cfg.teamSlug) || 'default';
  const ensembleInfo = detectCrewEnsemble('storyteller', workspaceRoot, env);

  const blocks = [formatEnsembleRules(rules(sessionLevel, persona), ensembleInfo)];

  try {
    const digest = formatLedgerContext(workspaceRoot, env, {
      includeCrewPeers: Boolean(ensembleInfo.isEnsembleLeader),
      maxChars: DIGEST_MAX_CHARS,
    });
    if (digest) blocks.push(digest.slice(0, DIGEST_MAX_CHARS));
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
      task: taskPrompt || (cfg && cfg.positioningThesis) || '',
      icp: primaryIcp,
      maxChars: DEFAULT_MEMORY_CHARS,
    });
    if (mem && mem.text) {
      blocks.push(mem.text.slice(0, MAX_MEMORY_CHARS));
    }
  } catch {
    // Best-effort deviation-driven top-K memory slice
  }

  return blocks.filter(Boolean).join('\n\n');
}

function parseFrontmatterDescription(raw, fallback) {
  const fm = raw.match(/^---[ \t]*\r?\n([\s\S]{0,16384}?)\r?\n---/);
  if (!fm) return fallback;
  const desc = fm[1].match(/^description:[ \t]*(.+)$/m);
  if (!desc) return fallback;
  return desc[1].trim().replace(/^["']|["']$/g, '') || fallback;
}

export function loadBundledSkills() {
  const rootSkillsDir = path.resolve(pluginDir, '../../skills');
  try {
    return fs
      .readdirSync(rootSkillsDir, { withFileTypes: true })
      .filter((ent) => ent.isDirectory())
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((ent) => {
        const skillPath = path.join(rootSkillsDir, ent.name, 'SKILL.md');
        if (!fs.existsSync(skillPath)) return null;
        const raw = readRegularFileBounded(skillPath, 256 * 1024, `skill ${ent.name}`);
        return {
          id: ent.name,
          name: ent.name,
          description: parseFrontmatterDescription(raw, `StoryTeller skill (${ent.name})`),
          path: skillPath,
          content: raw.replace(/^---[\s\S]{0,16384}?---[ \t]*\r?\n?/, '').trim(),
        };
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

export default {
  id: 'storyteller',

  async setup(hostCtx) {
    const skills = loadBundledSkills();
    if (hostCtx?.skill?.transform) {
      await hostCtx.skill.transform((registry) => {
        for (const s of skills) registry.add(s);
      });
    }
    if (hostCtx?.command?.transform) {
      await hostCtx.command.transform((registry) => {
        registry.add({
          name: 'storyteller',
          description:
            'Manage StoryTeller (Narrative Nate; alt: Nora) level, persona (nate|nora), thesis, ICP, claims, campaigns, pushback, audit, crew, 3-Tier Memory, and git sharing',
          execute: async ({ prompt }) => {
            const rawText = (prompt && prompt.text) || '';
            const parsed = parseCommand(`/storyteller ${rawText}`.trim());
            if (typeof parsed === 'string' && normalizeLevel(parsed)) {
              sessionLevel = normalizeLevel(parsed);
              return `StoryTeller level is now ${sessionLevel}.`;
            }
            if (parsed === 'on') {
              sessionLevel = sessionLevel === 'off' ? 'full' : sessionLevel;
              return `StoryTeller level is now ${sessionLevel}.`;
            }
            if (parsed && typeof parsed === 'object') {
              return handleSubcommand(parsed, process.cwd(), process.env);
            }
            return '';
          },
        });

        registry.add({
          name: 'storyteller-memory',
          description:
            'Inspect, pin, edit, forget, or reset StoryTeller $CREW_CONFIG_DIR 3-Tier Memory',
          execute: async ({ prompt }) => {
            const rawText = (prompt && prompt.text) || '';
            const parsed = parseCommand(`/storyteller-memory ${rawText}`.trim());
            if (parsed && typeof parsed === 'object') {
              return handleSubcommand(parsed, process.cwd(), process.env);
            }
            return 'Usage: /storyteller-memory [inspect|list|pin <id>|edit <id> <text>|forget <id>|reset [bucket]]';
          },
        });
      });
    }
    const appendSystemContext = (evt) => {
      const payload = assembleContextPayload(process.cwd(), process.env);
      if (payload && Array.isArray(evt?.system)) {
        evt.system.push({ type: 'text', text: payload });
      }
    };
    if (hostCtx?.session?.hook) {
      await hostCtx.session.hook('context', appendSystemContext);
      await hostCtx.session.hook('compaction', appendSystemContext);
    }
  },

  async server() {
    return {
      config: async (cfg) => {
        cfg.skills = cfg.skills || {};
        cfg.skills.paths = cfg.skills.paths || [];
        const rootSkillsDir = path.resolve(pluginDir, '../../skills');
        if (!cfg.skills.paths.includes(rootSkillsDir)) {
          cfg.skills.paths.push(rootSkillsDir);
        }
      },
      'experimental.chat.system.transform': async (_req, res) => {
        const payload = assembleContextPayload(process.cwd(), process.env);
        if (!payload) return;
        if (Array.isArray(res?.system)) {
          if (res.system.length > 0) {
            res.system[res.system.length - 1] += `\n\n${payload}`;
          } else {
            res.system.push(payload);
          }
        }
      },
    };
  },
};
