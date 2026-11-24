# StoryTeller Build — Phase 4: 8-Harness Manifests, Native Extensions & Auto-Installer

Wire StoryTeller into all 8 compatible AI coding agent harnesses (`Claude Code`, `OpenAI Codex`, `GitHub Copilot CLI`, `Grok CLI`, `Antigravity CLI`, `Gemini CLI`, `Pi / Oh My Pi`, `OpenCode / Kilo Code`) and ship the cross-platform one-command installer `scripts/install-all.js`. Mirror `/Users/dr3/dev-shit/RainMaker` manifest and installer conventions exactly.

<!-- MAESTRO:MODEL tier="medium" effort="medium" reason="Harness manifests, Pi/OpenCode adapters, and the multi-harness installer follow established deterministic Crew templates." -->

- [ ] Create all 7 plugin & marketplace manifests (strictly keeping `"hooks"` ONLY in `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json`; NEVER putting `"hooks"` in `plugin.json`, `skills/plugin.json`, or `.github/plugin/plugin.json`):
  - `plugin.json`: `{ "name": "storyteller", "description": "...", "skills": "./skills" }`
  - `gemini-extension.json`: `{ "name": "storyteller", "version": "0.1.0", "description": "...", "contextFileName": "AGENTS.md" }`
  - `.claude-plugin/plugin.json`: `name: "storyteller"`, `version: "0.1.0"`, `keywords`, `hooks: ["./hooks/claude-hooks.json"]`
  - `.claude-plugin/marketplace.json`: Anthropic marketplace schema pointing to `source: "./"`, `category: "productivity"`
  - `.codex-plugin/plugin.json`: `skills: "./skills/"`, `hooks: "./hooks/claude-hooks.json"`
  - `.github/plugin/plugin.json`: `skills: "skills/"` + `.github/copilot-instructions.md` pointing to `AGENTS.md` and listing all 6 StoryTeller skills
  - `.grok-plugin/marketplace.json`: `source: "./skills"`, `category: "productivity"`
  - Verify every JSON manifest parses cleanly and satisfies the `hooks`-key split invariant via `node -e`.

- [ ] Create native runtime extensions for `Pi / Oh My Pi` and `OpenCode / Kilo Code`:
  - `pi-extension/package.json` (`{ "name": "storyteller-pi-extension", "version": "0.1.0", "type": "module", "main": "./index.js" }`) and `pi-extension/index.js`:
    - Exports `parseStorytellerCommand` and default `registerStorytellerPi(host)`.
    - Renders live TUI status strip (`● ✦ storyteller(nate): FULL`), registers `/storyteller`, `/nate`, `/nora`, and all 5 sub-skill commands (`storyteller-icp`, `storyteller-copy`, `storyteller-seo`, `storyteller-launch`, `storyteller-memory`), and injects rules + `.storyteller.json` digest + deviation-driven Tier 1 memory on `before_agent_start`.
  - `.opencode/plugins/storyteller.mjs`:
    - Loads all 6 bundled skills from `../../skills`, registers `/storyteller`, and injects Ensemble-adapted rules + `.storyteller.json` digest + deviation-driven Tier 1 memory on `context`, `compaction`, and `experimental.chat.system.transform`.
  - Verify both ESM modules import cleanly in Node 18+ via `node --input-type=module -e "import p from './pi-extension/index.js'; import oc from './.opencode/plugins/storyteller.mjs'; if(typeof p!=='function'||oc.id!=='storyteller') process.exit(1); console.log('EXTENSIONS_OK');"`.

- [ ] Create `scripts/install-all.js` (executable cross-platform Windows/macOS/Linux auto-discovery installer & updater for all 8 harnesses):
  - Targets `REPO_SLUG = 'openasocket/StoryTeller'`, `REPO_URL = 'https://github.com/openasocket/StoryTeller'`, `REPO_GIT_URL = 'https://github.com/openasocket/StoryTeller.git'`.
  - `SYNC_ITEMS` whitelist covering `AGENTS.md`, `README.md`, `CREW_PROTOCOL.md`, `LICENSE`, `package.json`, `plugin.json`, `gemini-extension.json`, `.claude-plugin`, `.codex-plugin`, `.crew`, `.github`, `.grok-plugin`, `.opencode`, `pi-extension`, `agents`, `skills`, `hooks`.
  - Uses `spawnSync` argument arrays (`runCliSafe`, never unsanitized shell interpolation), preserves sibling Crew plugins when merging `~/.grok/config.toml` (`mergeGrokEnabledPluginsToml`), `~/.claude/settings.json`, and `~/.codex/config.toml`.
  - Supports `--dry-run` and `--json`, and exports `{ findBinaryOnPath, mergeGrokEnabledPluginsToml, syncAllHarnesses, formatSyncReport }`.
  - Verify `node scripts/install-all.js --dry-run --json` exits 0 and emits valid JSON reporting all 8 harnesses.
