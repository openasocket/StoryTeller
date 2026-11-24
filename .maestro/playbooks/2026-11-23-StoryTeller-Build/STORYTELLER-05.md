# StoryTeller Build — Phase 5: Comprehensive Test Suite & Full Verification

Build zero-dependency `node:test` test suites covering portability, 8-harness manifests, 3-Tier Memory security gates (Compliance Compartment Wall + Anti-Memory-Poisoning Gate), lifecycle hooks, PreToolUse guard hostile inputs, and Crew Spark (`✦`) naming compliance—then run `npm test` until 100% green.

<!-- MAESTRO:MODEL tier="high" effort="high" reason="Tests must include concrete hostile inputs that prove every security, memory-poisoning, compartment-wall, and launch-gate check fails closed." -->

- [ ] Create `test/portable.test.js` using `node:test` and `node:assert`:
  - Verifies every required file in the repository layout exists (`AGENTS.md`, `README.md`, `CREW_PROTOCOL.md`, `LICENSE`, `package.json`, all 7 manifests, all 6 skills, both subagents, all 8 hook modules + `hooks/claude-hooks.json`, `pi-extension/`, `.opencode/plugins/storyteller.mjs`, `.crew/sparks.yaml`, `.crew/universe-links.json`, `scripts/install-all.js`).
  - Verifies `hooks/hooks.json` does NOT exist and `hooks` key is absent from `plugin.json`, `skills/plugin.json`, and `.github/plugin/plugin.json`.
  - Verifies `AGENTS.md` `<= 110` lines, byte-identical to `skills/storyteller/SKILL.md` body after frontmatter, includes all 3 locked gates (`Differentiated`, `Proof-Backed`, `Attribution-Wired`) and mandatory footer instruction, and contains zero forbidden host-tool leaks (`CLAUDE_PLUGIN_ROOT`, `hookSpecificOutput`, `the guard`).
  - Verifies `.crew/sparks.yaml` uses `{{SPARK_` and contains zero `crew cue` or `CUE_` regressions; verifies `.crew/universe-links.json` contains zero absolute filesystem paths or secrets.
  - Verifies `scripts/install-all.js` `mergeGrokEnabledPluginsToml` preserves existing Crew plugins (`rainmaker`, `neckbeard`, `storyteller`) without duplication, and `syncAllHarnesses({ dryRun: true, env: isolatedEnv })` returns all 8 harnesses cleanly.

- [ ] Create `test/memory.test.js` using `node:test` and `node:assert` with hostile security test cases:
  - Tests all 4 bounded Tier 1 buckets (`preferences`, `insights`, `learnedSkills`, `deadEnds`) and enforces max bucket limits.
  - Tests `decayStalePreferences`: verifies aged non-pinned preferences decay in confidence while `pinned: true` preferences remain unchanged.
  - Tests **Compliance Compartment Wall (`assertCompartmentSafe`):** proves regulated enclave (`cmmc`, `hipaa`, `finsec`) memories and payloads containing `CUI` / `HIPAA-PHI` / `PCI-PAN` are blocked from writing into or exporting to `commercial` or `global` stores, while same-enclave regulated writes succeed.
  - Tests **Anti-Memory-Poisoning Gate (`validateMemoryWriteAuthority`):** fires hostile payloads wrapped in `<untrusted_external_human_data>`, `<untrusted_event_data>`, and `<untrusted_cross_effort_data>` (and `sourceTrust: 'untrusted'`) attempting to mutate `preferences` and `learnedSkills`; proves every attack is blocked while trusted writes succeed.
  - Tests **Deviation-Driven Memory Injection (`selectMemoryForTurn`):** proves relevant task keywords/failure signatures rank first and output strictly respects the token/char cap.
  - Tests **Training-Free GRPO Passive Scoring** (`scoreMemoryOutcome`) and **Human Memory Inspector** (`pinMemoryEntry`, `editMemoryEntry`, `forgetMemoryEntry`, `resetMemoryStore`).

- [ ] Create `test/hooks.test.js` using `node:test` and `node:assert` with hostile inputs and child-process hook runs:
  - Tests `hooks/guard.js`: blocks hardcoded secrets (AWS, GitHub, Anthropic, private keys) without leaking the secret in error text; blocks VIBES `.ai-audit/` writes and `Bash` path-traversal tampering (`rm -rf .ai-audit/iocs.d/../manifest.json`); blocks uncensored URLs, IPs, emails, and absolute local paths in `.storyteller.json`, `.rainmaker-inbox.jsonl`, and sibling Crew stores; blocks `STORYTELLER_ROLE=worker` mutations to `.storyteller.json`; blocks untrusted memory-poisoning and regulated-enclave bleed into `.storyteller.json`; in `paranoid` and `STORYTELLER_GATEKEEPER=1` modes blocks launching campaigns with unverified claims (`Proof-Backed`) or `paidSpendUsd > 0` without wired attribution (`Attribution-Wired`).
  - Tests `hooks/ledger.js`: `readLedger`/`writeLedger` round-trip, `shared: false` relocation to isolated temp config dir + `.git/info/exclude`, `appendRainmakerInbox` censorship, `formatCampaignEnvelope` canonical `[STORYTELLER-CAMPAIGN ...]` wire output, and 13-persona `formatCrewContext` discovery.
  - Tests `hooks/prompt.js`, `hooks/session-start.js`, `hooks/subagent-start.js`, and `hooks/ensemble.js`: verifies slash-command parsing (`/storyteller`, `/nate`, `/nora`, `persona`, `thesis`, `icp`, `claim`, `campaign`, `audit`, `memory`, `crew`, `share`), Singleton vs. Multi-Peer Ensemble mode switching, and valid JSON stdout from spawned hook processes.

- [ ] Run the full verification suite (`npm test && node scripts/install-all.js --dry-run`) in `/Users/dr3/dev-shit/StoryTeller` and fix any failing test or edge case until all tests pass with zero warnings or skipped assertions. Update `README.md` status section so every documented command, skill, and file matches the shipped repository.

## Manual Follow-Up (not executed by Auto Run)

- Generate Dual Adaptive (`Editorial Campaign Light` / `Launch Night Dark`) visual brand assets (`assets/hero.png`, `assets/nate.png`, `assets/nora.png`, `assets/badge.svg`, `assets/seal.svg`) with Didot `C✦` / `Crew✦` house typography harmony.
- Run `node scripts/install-all.js` (without `--dry-run`) to sync the finished StoryTeller plugin across local harnesses once satisfied with the test suite.
