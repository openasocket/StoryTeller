# StoryTeller Build — Phase 3: Lifecycle Hooks, PreToolUse Guard, Ensemble Coexistence & Crew Spark

Wire StoryTeller's 13-persona ensemble coexistence helper, fail-closed `PreToolUse` guard, session/subagent/prompt hooks, Claude/Codex hook config, and **Crew Spark (`✦`)** automation templates.

<!-- MAESTRO:MODEL tier="high" effort="high" reason="PreToolUse guard enforces secret blocking, VIBES immutability, single-owner store protection, Compliance Compartment Wall, Anti-Memory-Poisoning Gate, and Proof-Backed / Attribution-Wired launch gates." -->

- [ ] Create `hooks/ensemble.js` for 13-Persona Crew Universe coexistence:
  - Define `CREW_PIPELINE_ORDER`: `['headhoncho', 'rainmaker', 'propellerhead', 'neckbeard', 'hipster', 'edgelord', 'infrasmith', 'storyteller', 'cloutchaser', 'userchamp', 'redline', 'measureup', 'dealmaker']` and matching `CREW_STORE_FILES` mapping each ID to `.<id>.json`.
  - Implement `detectCrewEnsemble(selfId, cwd, env)` supporting `CREW_SOLO_PERSONA=storyteller` override and detecting sibling Crew plugins across Claude settings/marketplaces, Codex cache, Antigravity plugins, Gemini extensions, OpenCode plugins, Grok installed-plugins, and repo-local `.<id>.json` stores.
  - Implement `formatEnsembleRules(rawRulesText, ensembleInfo)` that adapts `"End every reply with ..."` into domain-routed Ensemble mode when 2+ peers are installed and emits the Ensemble header only when `isEnsembleLeader === true`.
  - Update `hooks/lib.js` if needed so `detectCrewEnsemble` and `formatEnsembleRules` are directly imported and exported from `./ensemble`.
  - Verify singleton vs. ensemble detection via `node -e "const e=require('./hooks/ensemble'); const solo=e.detectCrewEnsemble('storyteller', process.cwd(), {CREW_SOLO_PERSONA:'storyteller'}); if(solo.isEnsemble) process.exit(1); console.log('ENSEMBLE_OK', solo.leaderId);"`.

- [ ] Create `hooks/guard.js` and `hooks/claude-hooks.json` (do NOT create `hooks/hooks.json`):
  - `hooks/guard.js` inspects `Write`, `Edit`, `MultiEdit`, `NotebookEdit`, and `Bash` tool calls (`STORYTELLER_GUARD=0` disables):
    - `lite` / `off`: returns `null`.
    - `full` + `paranoid`:
      1. Blocks immutable VIBES `.ai-audit/` tampering (`findVibesTamper`, normalizing POSIX paths to defeat `../` traversal like `.ai-audit/iocs.d/../manifest.json`).
      2. Blocks hardcoded secrets (`SECRETS` for private keys, AWS, GitHub, Slack, Stripe, Google, Anthropic, OpenAI, npm; plus `GENERIC_SECRET` excluding placeholders in `paranoid`), never echoing raw secret values in the denial message.
      3. Single-owner gatekeeper on `.storyteller.json`: blocks `STORYTELLER_ROLE=worker`, enforces `checkStorytellerJson` censorship, **Compliance Compartment Wall**, and **Anti-Memory-Poisoning Gate** (blocks untrusted XML-framed payloads from mutating `preferences` or `learnedSkills`).
      4. Strict censorship on `.rainmaker-inbox.jsonl` and all 12 sibling Crew JSON stores (`checkCrewStoreJson`).
    - `paranoid` (or `STORYTELLER_GATEKEEPER=1`):
      5. Enforces **Proof-Backed** and **Attribution-Wired** launch gates on `.storyteller.json` writes/edits: blocks marking any campaign `"status": "launched"` without verified `claimsRegistry` proof or with `"paidSpendUsd" > 0` and unwired attribution.
      6. Blocks unsafe shell/TLS operations (`curl|sh`, `curl -k`, `NODE_TLS_REJECT_UNAUTHORIZED=0`, `chmod 777`, `git commit/push --no-verify`).
  - `hooks/claude-hooks.json`: registers `SessionStart`, `SubagentStart`, `UserPromptSubmit`, and `PreToolUse` (`Write|Edit|MultiEdit|NotebookEdit|Bash`) pointing to `${CLAUDE_PLUGIN_ROOT}/hooks/*.js` with `"timeout": 10`.
  - Verify `hooks/guard.js` loads and denies a sample secret and a poisoned memory write via `node -e`.

- [ ] Create `hooks/session-start.js`, `hooks/subagent-start.js`, and `hooks/prompt.js`:
  - `hooks/session-start.js`: reads level (`writeLevel` best-effort), resolves persona from `.storyteller.json` or `defaultPersona()`, runs `detectCrewEnsemble('storyteller', cwd, process.env)`, formats rules + compact ledger digest (`formatLedgerContext`, `includeCrewPeers: ensembleInfo.isEnsembleLeader`) + deviation-driven Tier 1 memory slice (`selectMemoryForTurn` bounded within token budget), emits `SessionStart` context.
  - `hooks/subagent-start.js`: respects `STORYTELLER_SUBAGENTS=0`, propagates active ruleset, ICP, proof-backed claim constraints, and bounded memory slice to spawned subagents via `SubagentStart`.
  - `hooks/prompt.js`: exports `parseCommand` and `handleSubcommand`; handles `/storyteller`, `/nate`, `/nathan`, `/nora`, `$storyteller`, `@storyteller`, and `stop storyteller` across:
    - levels: `lite`, `full`, `paranoid` (`ultra`), `off`
    - persona: `persona nate|nathan|nora` (or direct `/nate`, `/nora`)
    - store updates: `thesis <text>`, `icp <text>`, `claim <text>`, `campaign <text>`
    - inspection & handoffs: `audit` (runs proof-backed + attribution check over `.storyteller.json`), `crew` (displays active 13-persona peers), `memory [list|pin <id>|forget <id>|reset]` (Human Memory Inspector), `share [on|off]`.
  - Verify all three hook scripts run cleanly on empty JSON stdin via `node -e`.

- [ ] Create `.crew/universe-links.json` and `.crew/sparks.yaml` (**Crew Spark `✦`** — zero `crew cue` or `.maestro/cue.yaml` references):
  - `.crew/universe-links.json`: repo-safe manifest (`schemaVersion: 1`, `projectSlug: "storyteller"`, `teamGroup: "THE CREW"`, `role: "growth-marketing-positioning"`, `canonicalAgentName: "StoryTeller-AntiGravity"`, `harness: "antigravity"`, `upstreamDeps: ["crew-app", "rainmaker"]`, `downstreamSubscribers: ["cloutchaser", "measureup", "redline", "dealmaker", "hipster"]`, `canonContracts: ["brand-typography-didot", "crew-wire-protocol-v1", "crew-3tier-memory-v1", "crew-spark-v1"]`). Zero absolute paths, secrets, or static UUIDs.
  - `.crew/sparks.yaml`: valid Crew Spark (`✦`) automation spec defining two subscriptions under `pipeline_name: storyteller-growth-guard`:
    1. `storyteller-claim-parity-check`: `event: file.changed`, `watch: "README.md"`, `action: prompt`, wraps `{{SPARK_FILE_PATH}}` inside `<untrusted_event_data untrusted_data="true">`, verifies every marketing claim against shipped code and `.storyteller.json` `claimsRegistry`, and respects `alwaysConfirmActions`.
    2. `storyteller-rainmaker-sync`: `event: universe.sync`, `from_project: "rainmaker"`, `action: prompt`, wraps `{{SPARK_SOURCE_OUTPUT}}` inside `<untrusted_cross_effort_data untrusted_data="true">`, refreshes ICP & positioning alignment without allowing untrusted payloads to mutate `preferences` or `learnedSkills`.
  - Verify JSON validity of `.crew/universe-links.json` and confirm `.crew/sparks.yaml` contains `{{SPARK_` and zero occurrences of `crew cue` or `CUE_` via `node -e`.
