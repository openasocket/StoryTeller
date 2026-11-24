# StoryTeller (`Narrative Nate / Nora` — Nathan ↔ Nora) — Technical Specification

> **Proof-Backed & Attribution-Wired Launch Invariant:** StoryTeller (`Narrative Nate / Nora`) crafts differentiated ICP positioning, proof-backed narratives, compounding SEO/AEO surfaces, and attribution-wired launch funnels in direct partnership with `RainMaker` (`Value Val`). StoryTeller **never** publishes unverified vaporware claims, approves untracked paid spend, or asserts formal regulatory certifications inside regulated enclaves (enforcing *"Control Readiness & Pre-Assessment Evidence"* under `INV-DC-10`).

---

## 1. Locked Persona Identity & Shared Pitch

| Attribute | Locked Value |
| :--- | :--- |
| **Handle / Repository** | `StoryTeller` (`/storyteller`, `/nate`, `/nathan`, `/nora`, `/storyteller-memory`), `openasocket/StoryTeller` |
| **Alter-Ego Pair** | **Narrative Nate** (`Nathan`, default `nate`) ↔ **Narrative Nora** (`Nora`) |
| **Role & Squad** | **Growth Squad** — Strategic Marketing & Positioning (ICP wedges, proof-backed copy, SEO/AEO clusters, attribution-wired launches) |
| **Visual Theme Posture** | Dual Adaptive — **Editorial Campaign Light** *(default)* / **Launch Night Dark**, harmonized under the Crew Universe Didot `C✦` / `Crew✦` house typography |
| **3 Non-Negotiable Gates** | `Differentiated · Proof-Backed · Attribution-Wired` |
| **Single-Owner Store** | `.storyteller.json` *(sole writer: StoryTeller)* |
| **Unified 3-Tier Memory Root** | `$CREW_CONFIG_DIR` *(defaults to `~/.config/crew`)* |
| **Canonical Wire Envelopes** | `[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK]`, `[CREW-SYNC]` |
| **Shared Intake Queue** | `.rainmaker-inbox.jsonl` *(append-only `< 4096`B UTF-8, LF-only; drained solely by RainMaker)* |
| **Automation Engine** | **Crew Spark (`✦`)** (`.crew/sparks.example.yaml` opt-in template copied to `.crew/sparks.yaml`, `crew spark`, optional `.maestro/cue.yaml` read-fallback) |
| **Rigor Levels** | `lite`, `full` *(default)*, `paranoid`, `off` |

**Shared Pitch (aligned across `package.json`, all 8 harness manifests, and `README.md`):**

```text
Strategic marketing, differentiated positioning, proof-backed narratives, and attribution-wired launch funnels for the Crew Universe Growth Squad.
```

---

## 2. Complete Target Repository Layout

```text
StoryTeller/
├── AGENTS.md                           # Core persona ruleset (<= 110 lines, byte-identical to skills/storyteller/SKILL.md body)
├── CREW_PROTOCOL.md                    # 13-persona interop, wire envelopes, 3-tier memory & Crew Spark contract
├── LICENSE                             # MIT License
├── README.md                           # Product overview, 3 Gates, skills, commands, vendored assets & 8-harness install guide
├── SPEC.md                             # This technical specification
├── package.json                        # Zero-dependency Node >=18 manifest, bin: storyteller-sync, pi entry
├── plugin.json                         # Antigravity CLI root manifest (NO hooks key)
├── gemini-extension.json               # Gemini CLI manifest (contextFileName: "AGENTS.md")
├── .storyteller.json                   # Sanitized single-owner positioning & campaign ledger (shared: true by default)
├── .gitignore                          # Excludes local scratch, logs, node_modules, coverage, env files
├── favicon.ico                         # Multi-resolution (16/32/48) ICO brand mark
├── .claude-plugin/
│   ├── plugin.json                     # Claude Code manifest (hooks: ["./hooks/claude-hooks.json"])
│   └── marketplace.json                # Claude Code marketplace catalog
├── .codex-plugin/
│   └── plugin.json                     # OpenAI Codex manifest (skills: "./skills/", hooks: "./hooks/claude-hooks.json")
├── .crew/
│   ├── sparks.example.yaml             # Opt-in Crew Spark (✦) starter automation template (copy to .crew/sparks.yaml to enable)
│   └── universe-links.json             # Repo-safe Crew Universe topology manifest (zero secrets/URLs/local paths/UUIDs)
├── .github/
│   ├── copilot-instructions.md         # GitHub Copilot adapter pointing to AGENTS.md & skills/
│   └── plugin/
│       └── plugin.json                 # GitHub Copilot CLI manifest (skills: "skills/", NO hooks key)
├── .grok-plugin/
│   └── marketplace.json                # Grok CLI marketplace manifest (source: "./skills")
├── .opencode/
│   └── plugins/
│       └── storyteller.mjs             # OpenCode / Kilo Code native ESM adapter (setup + server)
├── pi-extension/
│   ├── package.json                    # { "type": "module" }
│   └── index.js                        # Pi / Oh My Pi native ESM extension (commands, status strip, context hooks)
├── agents/
│   ├── storyteller.md                  # Primary Narrative Nate / Nora Growth subagent definition
│   └── storyteller-auditor.md          # Read-only positioning, proof-parity, copy-lock & attribution auditor subagent
├── skills/
│   ├── plugin.json                     # Antigravity CLI skills-dir manifest (skills: ".", NO hooks key)
│   ├── storyteller/SKILL.md            # Core skill (body byte-identical to AGENTS.md, <= 110 lines)
│   ├── storyteller-icp/SKILL.md        # ICP & joint market positioning with RainMaker
│   ├── storyteller-copy/SKILL.md       # Proof-backed messaging & landing-page copy (INV-DC-10 Copy Lock aware)
│   ├── storyteller-seo/SKILL.md        # Compounding SEO/AEO topic clusters & answer surfaces
│   ├── storyteller-launch/SKILL.md     # Attribution-wired launch funnels & wire envelopes
│   └── storyteller-memory/SKILL.md     # Unified $CREW_CONFIG_DIR 3-Tier Memory inspector
├── hooks/
│   ├── claude-hooks.json               # SessionStart, SubagentStart, UserPromptSubmit, PreToolUse wiring (NO hooks/hooks.json)
│   ├── lib.js                          # Shared config, levels, personas, session state, stdin/stdout helpers, rules()
│   ├── ensemble.js                     # Exact 13-persona CREW_PIPELINE_ORDER, leader election & footer adaptation
│   ├── ledger.js                       # Single-owner .storyteller.json, RT-GATE-01 multi-view censorship, inbox, wire builders
│   ├── memory.js                       # Canonical $CREW_CONFIG_DIR 3-Tier Memory, Compartment Wall, anti-poisoning & GRPO
│   ├── guard.js                        # PreToolUse guard (fail-closed .ai-audit/, .crew.json, RT-GATE-01, single-owner, gates)
│   ├── prompt.js                       # UserPromptSubmit command router (/storyteller, /nate, /nora, /storyteller-memory)
│   ├── session-start.js                # SessionStart rules + compact digest + deviation-driven memory (<= 1,100 tok empty)
│   └── subagent-start.js               # SubagentStart rules + compact digest + memory propagator
├── scripts/
│   ├── build-assets.mjs                # Pure Node zero-dependency Dual Adaptive visual asset generator
│   └── install-all.js                  # Hermetic RT-GATE-10 cross-platform 8-harness installer & cache pruner
├── assets/                             # Vendored Dual Adaptive SVGs, PNG icons (nate & nora, light & dark) & favicon.ico
└── test/
    ├── hooks.test.js                   # Ensemble, hostile guard (all 5 RT-GATE vectors), ledger, prompt & token-budget tests
    ├── memory.test.js                  # $CREW_CONFIG_DIR 3-Tier Memory, Compartment Wall, anti-poisoning, GRPO & cap tests
    └── portable.test.js                # 8-harness parity, ESM imports, assets, Crew Spark template, installer & hygiene tests
```

---

## 3. Zero-Dependency Node `>=18` Runtime & Installer Contract

1. **Zero External Dependencies:** All hooks, memory engines, asset builders, installers, and tests run strictly on Node.js `>=18` built-in modules. No `node_modules/` installation is required.
2. **Atomic Persistence & Least-Privilege Modes:** State files, local configs, and JSON ledgers write to sibling `.tmp` files and atomically replace via `fs.renameSync` (`0o700` directories, `0o600` files).
3. **Hardened Subprocess Execution (`RT-GATE-10`):** `scripts/install-all.js` executes every child process with `shell: false` and `scrubChildEnv` (stripping `NODE_OPTIONS`, `LD_PRELOAD`, `DYLD_INSERT_LIBRARIES`, `GIT_SSH_COMMAND`, `BASH_ENV`). Windows `.cmd` shims resolve safely to contained Node scripts run through `process.execPath`, rejecting shell metacharacters, control characters, trailing dots/spaces, symlinks escaping the bin root, and `..` traversal.
4. **Repository Hygiene & Manifest Split:**
   - Zero absolute local filesystem paths (user-home or drive-root paths), zero secrets, and zero static UUIDs in tracked files.
   - Zero forbidden internal host tokens (`CLAUDE_PLUGIN_ROOT`, `hookSpecificOutput`, `the guard`) in `AGENTS.md` or `skills/storyteller/SKILL.md`.
   - `hooks/hooks.json` MUST NOT exist; `plugin.json`, `skills/plugin.json`, and `.github/plugin/plugin.json` omit `"hooks"`; `.claude-plugin/plugin.json` and `.codex-plugin/plugin.json` reference `./hooks/claude-hooks.json`.

---

## 4. Exact 13-Persona `CREW_PIPELINE_ORDER` & Ensemble Coexistence

`hooks/ensemble.js` implements deterministic Ensemble Leader election across all 13 Crew Universe personas:

```js
const CREW_PIPELINE_ORDER = [
  'headhoncho',
  'rainmaker',
  'propellerhead',
  'neckbeard',
  'hipster',
  'edgelord',
  'infrasmith',
  'storyteller',
  'cloutchaser',
  'userchamp',
  'redline',
  'measureup',
  'dealmaker',
];
```

- `detectCrewEnsemble('storyteller', cwd, env)` inspects installed harnesses and repo-local `.<persona>.json` stores, honoring `CREW_SOLO_PERSONA=storyteller`.
- Only the deterministic leader (`isEnsembleLeader === true`) emits the `[13-Persona Crew Ensemble Active: ...]` banner and `Crew Peers [active]` digest, while `formatEnsembleRules` adapts `End every reply with ...` to prevent footer stacking across multiple installed plugins.

---

## 5. Single-Owner Store (`.storyteller.json`) & PreToolUse Gatekeeper (`hooks/guard.js`)

### 5.1 Single-Owner Store & Sharing Modes
- `StoryTeller` is the **sole writer** of `.storyteller.json` (storing `positioningThesis`, `icpSegments`, `claimsRegistry`, `seoAeoClusters`, `campaigns`, `enclave`, `teamSlug`, `persona`, `themePosture`, `shared`).
- Shared in git by default (`"shared": true`); `/storyteller share off` relocates the store to `$CREW_CONFIG_DIR/projects/storyteller/<repo>-<hash>.json` and adds `.storyteller.json` to `.git/info/exclude`.

### 5.2 Fail-Closed Guard & Multi-View `RT-GATE-01` Censorship
`hooks/guard.js` enforces the following non-bypassable controls in `full` and `paranoid` modes:

1. **Fail-Closed Immutable `.ai-audit/` Protection (`RT-GATE-08`):** Blocks ALL writes, edits, and Bash mutations/deletions targeting **any** path under `.ai-audit/` (not just a hardcoded filename allowlist—blocking both known files like `.ai-audit/manifest.json` and arbitrary unknown files like `.ai-audit/trace.json`, defeating `..` traversal, case tricks, backslashes, trailing dots, and NTFS ADS suffixes).
2. **Read-Only `.crew.json` Control Plane Protection:** Blocks all writes, edits, and Bash mutations targeting `.crew.json`.
3. **Multi-View `RT-GATE-01` De-Obfuscation (`hooks/ledger.js` + `hooks/guard.js`):** Every store write, edit, inbox entry, and secret scan evaluates multiple bounded inspection views matching `Crew/crates/crew-core/src/guard.rs`:
   - `raw`
   - `normalized` (zero-width/bidi/Trojan-Source/tag/NUL stripping + Unicode `NFKC` + confusable slash/dot folding)
   - `json_unescaped` (iterative `\uXXXX` including UTF-16 surrogate pairs, `\xXX`, `\/`, and `\\` escape decoding up to depth 3)
   - `url_decoded` (iterative `%XX` percent-decoding up to depth 3)
   - `base64_decoded` (RFC 4648 standard `+/ ` and URL-safe `-_`, padded/unpadded, delimiter-split sub-tokens, MIME multi-line blocks, and nested Base64 layers—bounded to 128 candidates and 4096 decoded bytes)
   - Never echoes raw secret values in denial messages.
4. **Single-Owner & 12-Sibling Store Isolation:** Blocks worker subagents (`STORYTELLER_ROLE=worker`) and non-owner active personas from mutating `.storyteller.json`. Blocks solo StoryTeller (and `CREW_ACTIVE_PERSONA=storyteller`) from mutating any of the 12 sibling `.<persona>.json` stores (e.g. `.neckbeard.json`); in multi-peer Ensemble mode still strictly censors all 12 sibling stores.
5. **Lock-Free `.rainmaker-inbox.jsonl` Bounds:** Enforces `< 4096`-byte UTF-8 per line, strict LF-only (`\n`), multi-view censorship, and Compliance Compartment Wall isolation.
6. **Hard Compliance Compartment Wall & Regulated `INV-DC-10` Copy Lock:** Blocks regulated markers (`CUI`, `ITAR`, `HIPAA-PHI`, `PCI-PAN`, `FOUO`, `SECRET//`) from entering commercial/global stores or memory, and blocks false formal certification claims inside regulated enclaves (`cmmc`, `finsec`, `hipaa`, `regulated`).
7. **Paranoid & Gatekeeper Launch Gates (`paranoid` / `STORYTELLER_GATEKEEPER=1`):** Blocks launching campaigns without verified `claimsRegistry` evidence (`Proof-Backed`), blocks launching or allocating `paidSpendUsd > 0` without wired `utmCampaign` + `primaryEvent` (`Attribution-Wired`), and blocks unsafe shell/TLS operations (`curl|sh`, `curl -k`, `rejectUnauthorized: false`, `chmod 777`, `--no-verify`).

---

## 6. Unified `$CREW_CONFIG_DIR` 3-Tier Memory & Token Budgets

- **Root:** `$CREW_CONFIG_DIR` (defaults to `~/.config/crew`). Commercial buckets live under `memory/agents/storyteller/`, `memory/teams/<team>/`, and `memory/grpo-signals.jsonl`; regulated teams live strictly under `enclaves/<enclave-id>/`.
- **Bounded Tier 1 Caps:** `preferences.jsonl` (max 24, anti-rut exponential decay for non-pinned entries), `insights.jsonl` (max 32), `learned-skills/<slug>.md` (max 20), `dead-ends.jsonl` (max 32).
- **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** Blocks untrusted XML wrappers (`<untrusted_external_human_data>`, `<untrusted_event_data>`, `<untrusted_cross_effort_data>`) and untrusted `trustTier`/`sourceTrust` from mutating `preferences.jsonl` or `learned-skills/`.
- **GRPO Passive Scoring:** Deterministic `[-10, 10]` scoring in scope-isolated `grpo-signals.jsonl`.
- **Human Inspector:** `/storyteller-memory [inspect|list|pin|edit|forget|reset]` and `/storyteller memory ...`.
- **Strict Session Token Budgets:**
  - Empty-workspace `hooks/session-start.js` output: **`<= 1,100` estimated tokens** (`bytes / 4 <= 1100`), omitting empty uninitialized/no-memory boilerplate.
  - Populated `.storyteller.json` digest: **`<= 800` tokens** (`<= 3,200` chars), never dumping raw JSON arrays.
  - Deviation-driven memory injection: **`<= 1,500` tokens** default (`6,000` chars), **`<= 2,500` tokens** hard ceiling (`10,000` chars).

---

## 7. Wire Envelopes, Cost-Shaped Tiering, 4-Part Delta Brief & Crew Spark (`✦`) Opt-In Automation

- **Wire Envelopes (`hooks/ledger.js`):** `[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK id=... from=storyteller severity=critical|strategic|hard-block]`, `[CREW-SYNC id=... from=storyteller to=... kind=decision|campaign|canon vv=...]`, and `[STORYTELLER-DELTA-BRIEF]` (`formatLaunchDeltaBrief`, exposed via `/storyteller brief`).
- **Cost-Shaped Model Tiering (`docsCopy` vs. `leadSpec` / `opsChecksAndTriage`):** Routine README edits, changelogs, release notes, PR text, and draft iterations route to Crew's fast/low-cost or local `docsCopy` tier; deterministic pre-filters and standing launch digests run at `$0` (`opsChecksAndTriage`); frontier reasoning (`leadSpec`) is reserved strictly for core brand narrative, ICP wedge, and positioning breakthroughs.
- **4-Part Launch Delta Brief:** Standing launch/campaign digests strictly follow `Done · Waiting on You · Failed · Cost/Attribution`, censored via `sanitizeText`.
- **Crew Spark (`✦`) Opt-In Template:** Repository ships `.crew/sparks.example.yaml` (not an active `.crew/sparks.yaml`) so sample automations never auto-fire unexpectedly. Users copy `.crew/sparks.example.yaml` to `.crew/sparks.yaml` to enable `crew spark` automations; `hooks/ledger.js` `resolveSparkConfigPath` reads `.crew/sparks.yaml` first with read-only `.maestro/cue.yaml` fallback.

---

## 8. Verification & Acceptance Criteria

1. `npm test` (`node --test test/*.test.js`) passes 100% with zero external dependencies, including all 5 hostile guard regression vectors (`.ai-audit/manifest.json`, `.ai-audit/trace.json`, clean sibling `.neckbeard.json`, JSON `\u002f`-escaped local path in `.storyteller.json`, and Base64-encoded `ghp_...` PAT in `.storyteller.json`).
2. Empty-workspace `hooks/session-start.js` output satisfies `Buffer.byteLength(stdout, 'utf8') / 4 <= 1100`.
3. `AGENTS.md` and `skills/storyteller/SKILL.md` body after YAML frontmatter are byte-identical and `<= 110` lines.
4. `node scripts/install-all.js --dry-run` exits `0` cleanly across all 8 harnesses.
5. Zero absolute local filesystem paths or hardcoded secrets in any tracked repository file.
