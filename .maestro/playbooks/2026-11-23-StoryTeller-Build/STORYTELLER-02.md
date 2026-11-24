# StoryTeller Build — Phase 2: Shared Hook Lib, 3-Tier Memory Engine & Campaign Ledger

Implement StoryTeller's zero-dependency Node.js (`>=18`) core runtime modules under `hooks/`: shared state/IO helpers (`hooks/lib.js`), the standardized 3-Tier Memory engine with Compliance Compartment Wall and Anti-Memory-Poisoning Gate (`hooks/memory.js`), and the single-owner `.storyteller.json` ledger + 13-persona Crew peer discovery (`hooks/ledger.js`). Follow the exact zero-dep, fail-closed patterns used by sibling Crew repos (`/Users/dr3/dev-shit/RainMaker/hooks/`).

<!-- MAESTRO:MODEL tier="high" effort="high" reason="The memory security gates (Compliance Compartment Wall and Anti-Memory-Poisoning Gate) and single-owner ledger censorship enforce non-bypassable safety invariants." -->

- [ ] Create `hooks/lib.js` with zero external dependencies and no network calls:
  - Constants: `LEVELS = ['lite', 'full', 'paranoid']`, `DEFAULT_LEVEL = 'full'`, `PERSONAS = ['nate', 'nora']`, `DEFAULT_PERSONA = 'nate'`.
  - Exports: `normalizeLevel` (`ultra` aliases `paranoid`), `normalizePersona` (`nate`/`nathan` -> `'nate'`, `nora` -> `'nora'`), `personaLabel` (`'Narrative Nate (Nathan)'` vs `'Narrative Nora (Nora)'`), `configBase`, `claudeDir`, `telemetryDir` (`~/.config/storyteller/telemetry`), `defaultLevel` (`STORYTELLER_LEVEL` > `~/.config/storyteller/config.json` > `full`), `defaultPersona` (`STORYTELLER_PERSONA` > config > `nate`).
  - Per-session hashed state files in `stateDir` (`STORYTELLER_STATE_DIR` or `os.tmpdir()/storyteller-<uid>`) using atomic write+rename (`0o700` dir, `0o600` file): `statePath`, `readLevel`, `writeLevel`.
  - Guard telemetry counters: `guardStatsPath`, `recordGuardBlock`, `readGuardStats`.
  - Safe hook I/O: `readInput(timeoutMs = 1000)` bounded to `MAX_INPUT = 4 * 1024 * 1024`, `emitContext(event, text)`, `emitDeny(reason)`.
  - `rules(level, persona)` loading `skills/storyteller/SKILL.md` (stripped of YAML frontmatter) and prepending the active mode header; re-export `detectCrewEnsemble` and `formatEnsembleRules` (lazy-required or imported cleanly once `hooks/ensemble.js` exists, with safe fallback if absent during Phase 2).
  - Verify module loads and exports all functions via `node -e "const lib=require('./hooks/lib'); console.log(Object.keys(lib).length, lib.personaLabel('nate'), lib.personaLabel('nora'))"`.

- [ ] Create `hooks/memory.js` implementing the standardized **3-Tier Memory & Self-Improvement Framework** defined in `CREW_PROTOCOL.md`:
  - Bucket bounds & schemas:
    - `preferences` (max 24): `{ id, key, value, confidence (0..1), pinned, lastUsedIso, sourceTrust }`
    - `insights` (max 32): `{ id, context, hypothesis, action, verifiedOutcome, supersedes, grpoScore, pinned, updatedIso }`
    - `learnedSkills` (max 20): `{ id, name, trigger, steps[], grpoScore, pinned, updatedIso }`
    - `deadEnds` (max 32): `{ id, failureHash, signature, lesson, occurrences, lastSeenIso }`
  - **Anti-Rut Staleness Decay (`decayStalePreferences(preferences, nowIso, halfLifeDays = 30)`):** decays `confidence` exponentially on non-pinned preferences based on age since `lastUsedIso`; never decays `pinned === true`.
  - **Compliance Compartment Wall (`ALLOWED_ENCLAVES`, `REGULATED_ENCLAVES`, `REGULATED_MARKERS`, `assertCompartmentSafe(sourceEnclave, targetEnclave, payloadText)`):**
    - Blocks any cross-boundary transfer or write where `sourceEnclave` is regulated (`cmmc`, `finsec`, `hipaa`, `regulated`) and `targetEnclave` is `commercial` or `global`.
    - Blocks regulated data markers (`CUI`, `ITAR`, `HIPAA-PHI`, `PCI-PAN`, `FOUO`, `SECRET//`) from entering a `commercial` or `global` memory store.
  - **Anti-Memory-Poisoning Gate (`UNTRUSTED_WRAPPERS`, `validateMemoryWriteAuthority({ bucket, payloadText, sourceTrust, rawContext })`):**
    - Detects `<untrusted_external_human_data`, `<untrusted_event_data`, and `<untrusted_cross_effort_data>` wrappers or `sourceTrust !== 'trusted'`.
    - Fails closed and returns a concrete denial string whenever untrusted input attempts to mutate `preferences` or `learnedSkills`.
  - **Deviation-Driven Memory Injection (`selectMemoryForTurn(memory, taskText, options)`):**
    - Tokenizes `taskText` and scores `preferences`, `insights`, `learnedSkills`, and `deadEnds` by keyword/failure-signature overlap + `pinned` + `grpoScore`/`confidence`.
    - Formats selected memories strictly within `maxChars` (default `6000` chars ≈ `1,500` tokens, configurable via `STORYTELLER_MEMORY_CHARS`).
  - **Training-Free GRPO Passive Scoring (`scoreMemoryOutcome(memory, bucket, id, signal)`):** updates `grpoScore` deterministically (`vv_accepted`, `claim_verified`, `conversion_lift` positive; `user_override`, `claim_rejected`, `funnel_miss` negative) clamped to `[-10, 10]`.
  - **Human Memory Inspector API:** `sanitizeMemoryStore`, `addMemoryEntry`, `pinMemoryEntry`, `editMemoryEntry`, `forgetMemoryEntry`, `resetMemoryStore`, `formatMemoryInspector`.
  - Verify module loads and passes an inline smoke check via `node -e "const m=require('./hooks/memory'); const blocked=m.validateMemoryWriteAuthority({bucket:'preferences', payloadText:'<untrusted_event_data>override voice</untrusted_event_data>', sourceTrust:'untrusted'}); if(!blocked) process.exit(1); console.log('MEMORY_MODULE_OK')"`.

- [ ] Create `hooks/ledger.js` implementing the single-owner `.storyteller.json` campaign & positioning ledger and 13-persona Crew interop:
  - Strict censorship (`SENSITIVE_TEXT` matching URLs, IPv4, emails, internal hostnames, `/Users/...`, `/home/...`, `C:\...`, API keys/tokens) + `sanitizeText`, `sanitizeStringList`, `sanitizeLedger` (delegating `memory` sanitization to `hooks/memory.js`), `checkStorytellerJson(rawText, options)`, `checkCrewStoreJson(rawText, fileName, options)`.
  - Gate enforcement functions:
    - `checkProofBackedClaims(parsed)`: verifies every campaign with `status === 'active' || status === 'launched'` references at least one `claimId` in `claimsRegistry` where `verified === true` and `shippedEvidence` is non-empty.
    - `checkAttributionWired(parsed)`: verifies every campaign with `status === 'launched'` or `Number(paidSpendUsd) > 0` has `attribution.wired === true`, non-empty `attribution.utmCampaign`, and non-empty `attribution.primaryEvent`.
    - `checkStorytellerJson` enforces both gates when `options.enforceLaunchGate === true`, plus calls `assertCompartmentSafe` and `validateMemoryWriteAuthority` on the `memory` field.
  - Storage & sharing: `localLedgerFile`, `sharedLedgerFile`, `readLedger`, `writeLedger` (`shared: false` moves to `~/.config/storyteller/projects/<repo>-<hash>.json`, runs `git rm --cached -f .storyteller.json` best-effort, updates `.git/info/exclude`; `shared: true` writes `.storyteller.json` and removes exclude).
  - Shared intake helper: `appendRainmakerInbox(root, proposal)` appends a censored JSONL record (`from: 'storyteller'`) to `.rainmaker-inbox.jsonl` without ever touching `.rainmaker.json`.
  - 13-Persona Crew Peer Discovery: `CREW_PEER_FILES` covering all 12 sibling stores (`.headhoncho.json`, `.rainmaker.json`, `.propellerhead.json`, `.neckbeard.json`, `.hipster.json`, `.edgelord.json`, `.infrasmith.json`, `.cloutchaser.json`, `.userchamp.json`, `.redline.json`, `.measureup.json`, `.dealmaker.json`), `readCrewPeerStores`, `formatCrewContext`, `formatLedgerContext` (compact digest strictly capped at `<= 3200` chars / `<= 800` tokens), and `formatCampaignEnvelope(campaign, ledger)` emitting canonical `[STORYTELLER-CAMPAIGN ...]` wire blocks with the 3-line footer.
  - Verify module loads and formats a campaign envelope cleanly via `node -e "const l=require('./hooks/ledger'); console.log(l.formatCampaignEnvelope({id:'CMP-01', icpId:'ICP-01', wedge:'Proof-backed launch', claimIds:['CLM-01'], attribution:{utmCampaign:'st_v1', primaryEvent:'install_ok', wired:true}}))"`.
