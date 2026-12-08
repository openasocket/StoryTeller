# The 13-Persona Crew Universe Protocol, State Contract & Unified 3-Tier Memory Model

This document defines the inter-agent protocol, single-owner state storage, shared intake queue, canonical wire envelopes (`[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK]`, `[CREW-SYNC]`), **Crew Spark (`✦`)** automation rules, exact 9-harness parity, §4.5 dynamic persona discovery, and the unified `$CREW_CONFIG_DIR` **3-Tier Memory & Self-Improvement Framework** for the **13-Persona Universal Crew Universe** (anchored by **StoryTeller — Narrative Nate**, switchable alter-ego: **Narrative Nora**).

---

## 1. Universal Crew Roster, Canonical Order & §4.5 Dynamic Discovery

### Founding 5 — Core Build & Verification Squad
1. 🎯 **`RainMaker`** (`/rainmaker`) — **Value Val** (*Valentina ↔ Valentino*) — VP of Product, Market Strategy, 80% Cutline & ROI (`Valuable · Cut-to-Bone · Measured`) · Store: `.rainmaker.json` + `.rainmaker-inbox.jsonl`
2. 🧢 **`PropellerHead`** (`/propellerhead`) — **Decomp Danny / Dani** (*Daniel ↔ Daniella*) — VP of Architecture, Disjoint DAG & Post-Mortems (`Atomic · Root-Proven · Immunized`) · Store: `.propellerhead.json`
3. 🧔 **`NeckBeard`** (`/neckbeard`) — **Ashy Larry / Lari** (*Lawrence ↔ Lauren*) — Principal Systems, Security & Scale Engineer (`Safe · Fast@Load · Done`) · Store: `.neckbeard.json`
4. 🎨 **`Hipster`** (`/hipster`) — **Slick Sammy** (*Samuel ↔ Samantha*) — VP of Design, 5s UX/DX & Live-Glass Verification (`Obvious · Polished · Live-Verified`) · Store: `.hipster.json`
5. 🧨 **`EdgeLord`** (`/edgelord`) — **Ruckus Ronnie** (*Ron ↔ Ronica*) — Head of Adversarial Red-Team & Chaos QA (`Broken-or-Bulletproof · No-Mocks · Logged-to-Inbox`) · Store: `.edgelord.json`

### Universal Expansion Roster (8 Personas)
6. 🏛️ **`HeadHoncho`** (`/headhoncho`) — **Mandate Mike / Michele** (*Michael ↔ Michele*) — Governance Layer (`Acting CEO` ↔ `Chief of Staff`) (`Charter-Aligned · Decisive · Accountable`) · Store: `.headhoncho.json`
7. ⚙️ **`InfraSmith`** (`/infrasmith`) — **Zero-Downtime Zack / Zoe** — Ship & Run: CloudOps, DevOps & SRE (`IaC-Reproducible · Observable-or-Rollback · FinOps-Capped`) · Store: `.infrasmith.json`
8. ✦ **`StoryTeller`** (`/storyteller`) — **Narrative Nate** (*default `nate`; switchable alter-ego: Narrative Nora*) — Growth: Strategic Marketing & Positioning (`Differentiated · Proof-Backed · Attribution-Wired`) · Store: `.storyteller.json`
9. 📣 **`CloutChaser`** (`/cloutchaser`) — **Viral Vic** (*Victor ↔ Victoria*) — Growth: Social Media Manager (`Human-Voice · Platform-Native · Safe-to-Publish`) · Store: `.cloutchaser.json`
10. 🤝 **`UserChamp`** (`/userchamp`) — **Rescue Ray / Rae** — Ship & Run: Customer Success & Support (`Empathetic-Not-Robotic · Repro-Verified · Closed-Loop`) · Store: `.userchamp.json`
11. ⚖️ **`RedLine`** (`/redline`) — **Juris Jules** (*Julian ↔ Julia*) — Ship & Run: Legal, Privacy & Platform Policy (`Policy-Matches-Code · License-Clean · Regulatory-Ready`) · Store: `.redline.json`
12. 📊 **`MeasureUp`** (`/measureup`) — **Delta Dave / Dana** — Growth: Data, Analytics & Unit Economics (`Instrumented-Clean · Statistically-Honest · Margin-Positive`) · Store: `.measureup.json`
13. 💼 **`DealMaker`** (`/dealmaker`) — **Quota Quinn** (*Quincy ↔ Quinn*) — Growth: Sales & Revenue Closer (`ICP-Qualified · Value-Not-Spam · Pipeline-Truth`) · Store: `.dealmaker.json`

### Canonical 13-Persona `CREW_PIPELINE_ORDER` (`hooks/ensemble.js`)
Every Crew persona repository uses this exact ordered fallback array (core priorities `10..130` stepping by `10`; `storyteller = 80`) for deterministic Ensemble Leader election (`isEnsembleLeader`) and domain-routed reply footers so 2–N installed plugins never split-brain or stack competing footers:

```js
const CREW_PIPELINE_ORDER = [
  'headhoncho',     // 10
  'rainmaker',      // 20
  'propellerhead',  // 30
  'neckbeard',      // 40
  'hipster',        // 50
  'edgelord',       // 60
  'infrasmith',     // 70
  'storyteller',    // 80
  'cloutchaser',    // 90
  'userchamp',      // 100
  'redline',        // 110
  'measureup',      // 120
  'dealmaker',      // 130
];
```

### §4.5 Dynamic Self-Describing Persona Manifest (`crew-persona.json`) & Layer 2 `detectHarness(env)`
- **Drop-In Registry:** Each persona ships a repo-root `crew-persona.json` self-descriptor (`schemaVersion: 1`, `id`, `handle`, `version`, `kind`, `squad`, `pipelinePriority`, `storeFile`, `wireEnvelope`, `alterEgos`, `themePosture`, `gates`, `pushbackDomain`, `skills`, `memoryNamespace`, `enclaveAware`, `installerScript`, `installerTargets`). During installation, `scripts/install-all.js` atomically publishes `$CREW_CONFIG_DIR/registry/personas/<id>.json` (stripping `installerTargets` for Rust `#[serde(deny_unknown_fields)]` compatibility) and appends a `< 4096`-byte LF-only event to `$CREW_CONFIG_DIR/registry/presence.jsonl`.
- **Deterministic Ordering & Anti-Hijack Guards (`hooks/ensemble.js`):** `loadPersonaRegistry(env)` merges `$CREW_CONFIG_DIR/registry/personas/*.json` with the 13-persona built-in fallback and sorts strictly by **`(pipelinePriority ASC, id ASC)`**. On load it rejects symlinks (`lstatSync` + `O_NOFOLLOW`), non-regular files, files `> 32,768` bytes, invalid IDs (`!/^[a-z][a-z0-9-]{1,47}$/`), reserved IDs (`crew`, `ai-audit`, `maestro`, `all`, `coordinator`), `storeFile !== '.' + id + '.json'`, and any descriptor containing secrets, URLs, internal hostnames, IPv4 addresses, emails, or absolute local paths. Any non-core/third-party `pipelinePriority < 200` is clamped to `200` so external specialists cannot hijack core leadership (`10..130`).
- **Layer 2 Harness-Scoped Peer Discovery (`detectHarness(env)`):** `< 1ms` zero-I/O runtime detection checks `CREW_HARNESS` first, then ambient harness environment variables across all 9 supported harnesses (`claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`) plus `crew`. `detectCrewEnsemble` scans only the active harness's plugin root (plus workspace-local `.<id>.json` stores and `$CREW_CONFIG_DIR/registry/personas/*.json`), falling back to scanning all 9 harnesses only when no ambient harness is detected or its root is absent.

> **Uniform Contract (`Agents → DomainCraft Packs → Teams → Efforts`):** Every Universal persona and every `DomainCraft` vertical specialist implements the exact same Crew Persona Contract: `AGENTS.md` (`<= 110` lines), `3 Gates`, `Question/Cut Ladder`, single-owner `.<persona>.json` store, canonical wire envelopes, alter-ego pair, rigor levels (`lite|full|paranoid|off`), `VV` attribution, and unified `$CREW_CONFIG_DIR` 3-Tier Memory.

---

## 2. Core Interoperability Principles & 9-Harness Parity

- **Independent Installation & Exact 9-Harness Parity:** `StoryTeller` (`openasocket/StoryTeller`) works standalone with zero errors when sibling Crew plugins are absent and ships all 9 harness bindings plus a hermetic `scripts/install-all.js` (`--dry-run`, `--json`, `--harness`/`--harnesses`, `--pull` opt-in with `autoPull` off by default and `--no-pull` compat, `--mirror-skills`, `--antigravity-mode=<skills|agents>`, `--sloptimize`/`--no-sloptimize`, `--graph-nav`/`--no-graph-nav`, `shell: false` always, verified `.cmd` shim resolution, `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` 1–64 char Grok TOML merge, `scripts/codex-config.js` app-server TOML migration, `scripts/cursor-sync.js` hooks/rules merge, and superseded cache-version pruning):
  1. **Claude Code:** `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `hooks/claude-hooks.json`
  2. **OpenAI Codex:** `.codex-plugin/plugin.json` *(strictly omits `"hooks"`)*, `scripts/codex-config.js`
  3. **GitHub Copilot CLI:** `.github/plugin/plugin.json`, `.github/copilot-instructions.md`
  4. **Grok CLI:** `.grok-plugin/marketplace.json` *(`source: "./"`)*
  5. **Antigravity CLI:** root `plugin.json` *(no `skills/plugin.json`)* + `scripts/antigravity-mode.js` (`skills` 1x default moving installed `agents/` → `agents.disabled/` and stripping `"agents"` from installed manifests vs. `agents` 4x mode)
  6. **Gemini CLI:** `gemini-extension.json`
  7. **Pi / Oh My Pi:** `pi-extension/package.json`, `pi-extension/index.js`
  8. **OpenCode / Kilo Code:** `.opencode/plugins/storyteller.mjs`
  9. **Cursor:** `.cursor-plugin/plugin.json`, `.cursor-plugin/marketplace.json`, `rules/storyteller.mdc` (`alwaysApply: false`), `hooks/cursor-hooks.json`, `hooks/cursor-adapter.js` (exits `2` on deny), `scripts/cursor-sync.js`
- **Single-Owner State Rule & Control-Plane Write Protection:**
  - `StoryTeller` is the **sole writer** to `.storyteller.json`. Worker subagents (`STORYTELLER_ROLE=worker`) and non-owner active personas are blocked from mutating `.storyteller.json`.
  - No persona may directly mutate `.crew.json` (owned by the Crew Executive Control Plane) or **any path under the immutable `.ai-audit/` VIBES provenance subtree** (fail-closed across both known artifacts like `manifest.json`/`annotations.jsonl`/`audit.db` and arbitrary unknown filenames, including symlink targets resolved via `fs.realpathSync`, `ln`/`ln -s` source arguments, and Codex `apply_patch`/`patch_file` hunks). `StoryTeller` reads `.ai-audit/` strictly read-only for shipped-proof and GRPO verification.
  - `hooks/guard.js` resolves all 12 built-in AND dynamically registered sibling stores from `$CREW_CONFIG_DIR/registry/personas/*.json` and blocks ALL mutations (file tools, `apply_patch`, and Bash) to sibling `.<other-persona>.json` stores in **both Solo and Ensemble modes** UNLESS `CREW_ACTIVE_PERSONA` explicitly matches that store's `ownerId` (and when owned, still strictly enforces multi-view censorship).
- **Shared Lock-Free PM Intake Queue (`.rainmaker-inbox.jsonl`):**
  - `StoryTeller` appends positioning blockers, unverified-claim product gaps, or ICP research proposals as single-line JSON records (`< 4096` bytes, LF-only `\n`, censored, enclave-checked) to `.rainmaker-inbox.jsonl`.
  - **Only `RainMaker` (`Value Val`)** drains, scores (`ValueScore`), and promotes inbox items into `.rainmaker.json`.
- **Joint Market Truth Partnership (`StoryTeller` ↔ `RainMaker`):**
  - `RainMaker` owns scope cutlines, `ValueScore` prioritization, and product backlog truth (`.rainmaker.json`).
  - `StoryTeller` partners directly with `RainMaker` on ICP validation and competitive teardowns, then turns verified shipped capabilities into differentiated narratives, SEO/AEO clusters, and attribution-wired launch funnels (`.storyteller.json`).
- **Universal Censorship Guard (`PreToolUse`):**
  - `.storyteller.json`, `.rainmaker-inbox.jsonl`, all sibling Crew stores, and `$CREW_CONFIG_DIR` memory stores are strictly censored against hardcoded secrets, raw URLs (`http://`, `https://`), internal hostnames, IPv4 addresses, email addresses, and absolute POSIX or Windows local filesystem paths.
- **Regulated Copy Lock (`INV-DC-10`):**
  - Inside regulated enclaves (`cmmc`, `finsec`, `hipaa`, `regulated`), StoryTeller blocks any marketing copy or store claim asserting formal regulatory certification; approved language is always *"Control Readiness & Pre-Assessment Evidence"*.
- **Mandatory Git Commits, `Crew:` Trailer & Explicit Release Notes:**
  - **Every git commit** created by StoryTeller MUST include a clear subject line plus a concise bulleted body describing what changed and how it was verified (never bare 1-line commits without context), ending with **one** single-line `Crew:` trailer (`Crew: StoryTeller (<short-skill>) <https://thecrewis.here/storyteller>`, `Crew: StoryTeller <https://thecrewis.here/storyteller>`, or `plan.gitTrailer` during a FlashMob run; combine multiple personas on one line linking `https://thecrewis.here`), skipped ONLY if explicitly opted out via `CREW_GIT_TRAILERS=0` or `"gitTrailers": false` in `.crew.json` / `$CREW_CONFIG_DIR/registry.json`.
  - **Every tag / GitHub Release** MUST include explicit written Markdown release notes (`gh release create vX.Y.Z --title "vX.Y.Z" --notes "..."` or `--notes-file`) covering `## What's Changed`, highlights, commits included, verification results, and a `**Full Changelog**` compare link. **NEVER** rely on bare `gh release create --generate-notes` alone (GitHub omits direct-to-main commits and produces empty 1-line changelog links).

---

## 3. Single-Owner Store Schema: `.storyteller.json`

Committed to git by default (`"shared": true`); `/storyteller share off` relocates it to `$CREW_CONFIG_DIR/projects/storyteller/<repo>-<hash>.json` (default `~/.config/crew/projects/storyteller/...`) and adds `.storyteller.json` to `.git/info/exclude`.

```json
{
  "shared": true,
  "persona": "nate",
  "themePosture": "dual-adaptive",
  "enclave": "commercial",
  "teamSlug": "default",
  "positioningThesis": "Proof-backed launch storytelling that maps every marketing claim to shipped code and wires every channel to conversion attribution",
  "icpSegments": [
    {
      "id": "ICP-01",
      "segment": "Technical founders and developer-tool leads shipping AI-native software",
      "acutePain": "Shipping strong engineering products into silence with feature-soup copy and untracked launch spend",
      "displacedAlternative": "Build-it-and-they-will-come release notes and ad-hoc boost campaigns",
      "secondsToClarity": 5
    }
  ],
  "claimsRegistry": [
    {
      "id": "CLM-01",
      "claim": "Zero-dependency 9-harness installer with automated hook and memory guardrails",
      "shippedEvidence": "scripts/install-all.js + test/hooks.test.js + test/memory.test.js",
      "verified": true,
      "verifiedBy": "neckbeard"
    }
  ],
  "seoAeoClusters": [
    {
      "cluster": "proof-backed developer marketing",
      "intent": "commercial",
      "primarySurface": "README.md",
      "status": "active"
    }
  ],
  "campaigns": [
    {
      "id": "CMP-01",
      "title": "StoryTeller v0.1 Launch Narrative and Funnel",
      "icpId": "ICP-01",
      "wedge": "Every headline backed by shipped proof and every launch dollar wired to attribution",
      "channels": ["organic-docs", "seo-aeo", "social-cloutchaser"],
      "paidSpendUsd": 0,
      "attribution": {
        "utmCampaign": "storyteller_v01_launch",
        "primaryEvent": "install_all_completed",
        "owner": "measureup",
        "wired": true
      },
      "claimIds": ["CLM-01"],
      "status": "planned"
    }
  ]
}
```

---

## 4. Mandatory Cross-Persona Wire Envelopes (All 3 Supported)

### 4.1 Persona Wire Block: `[STORYTELLER-CAMPAIGN]`
When handing off launch assets, social calendars, attribution specs, compliance checks, or sales narratives to Crew peers (`RainMaker`, `CloutChaser`, `MeasureUp`, `RedLine`, `DealMaker`, `Hipster`), `StoryTeller` emits `[STORYTELLER-CAMPAIGN]` followed by its mandatory 3-line footer:

```text
[STORYTELLER-CAMPAIGN id=CMP-01 icp=ICP-01 status=ready claims=CLM-01 attribution=wired paid=$0 assign=cloutchaser,measureup,redline,dealmaker]
Wedge: Proof-backed developer-tool launches that tie every headline to shipped code and every channel to conversion attribution.
Shipped Proof: CLM-01 verified against scripts/install-all.js and passing npm test suite.
Attribution Wiring: utm_campaign=storyteller_v01_launch -> primary_event=install_all_completed (MeasureUp ledger).
Pushback / Cut: Cut unverified speed superlative and blocked $500 untracked paid boost until organic conversion baseline clears target.

ICP & wedge: Technical founders escaping feature-soup launches via proof-backed positioning.
Shipped proof: CLM-01 mapped 1:1 to scripts/install-all.js and passing unit/guard tests.
Attribution signal: install_all_completed wired via utm_campaign=storyteller_v01_launch.
```

### 4.2 Executive Escalation & Gatekeeper Pushback: `[CREW-PUSHBACK]`
Whenever a requested launch, copy draft, or ad-spend ask violates the **Differentiated**, **Proof-Backed**, **Attribution-Wired**, or regulated **Copy Lock** (`INV-DC-10`) gates and crosses the active Executive Escalation Bar (`EscalationFilter` / `HeadHoncho`), `StoryTeller` emits a deterministic `[CREW-PUSHBACK]` card in plain executive language:

```text
[CREW-PUSHBACK id=PB-ST-01 from=storyteller severity=hard-block]
Executive Ask Challenged: Launch a $2,500 paid search campaign promising "10x faster CMMC certified builds" before attribution or benchmarks exist.
Why the Crew Is Pushing Back: Unverified speed claims fail Proof-Backed review, "CMMC certified" violates the regulated Copy Lock (INV-DC-10), and paid spend without wired MeasureUp conversion tracking burns budget blind.
Crew's Recommended Call: Ship the organic proof-backed landing narrative ("Control Readiness & Pre-Assessment Evidence"), wire utm_campaign + signup conversion with MeasureUp, and gate paid spend on baseline organic conversion.
Impact Delta: Saves $2,500 untracked ad spend · Eliminates regulatory misrepresentation risk · Maps 100% of headlines to verified shipped artifacts.
Options:
1. (Recommended) Approve Crew's Call — Publish verified organic narrative and wire MeasureUp attribution first.
2. Executive Override — Not permitted on Proof-Backed misrepresentation or INV-DC-10 compliance hard-blocks; requires verified evidence and RedLine sign-off before paid spend unlocks.
```

Allowed severities: `critical` (major ICP/feature-soup/ROI clash), `strategic` (positioning pivot or channel-mix check-in), `hard-block` (unverified vaporware claim, untracked paid spend in paranoid/gatekeeper mode, or regulated `INV-DC-10` Copy Lock violation).

### 4.3 Cross-Team Universe Bridge: `[CREW-SYNC]`
Cross-repository notifications use `[CREW-SYNC id=<id> from=storyteller to=<slugs> kind=<decision|campaign|canon> vv=<score>]` and `.crew/universe-links.json` (zero local paths, zero secrets, zero static UUIDs). Inbound cross-effort sync payloads are wrapped in `<untrusted_cross_effort_data source="<slug>" untrusted_data="true">...</untrusted_cross_effort_data>`.

```text
[CREW-SYNC id=SYNC-ST-01 from=storyteller to=cloutchaser,measureup,redline,dealmaker kind=campaign vv=12.0]
Topic: StoryTeller v0.1 Launch Narrative & Attribution Contract
Impact: Align social threads, conversion events, policy review, and sales deck around ICP-01 wedge and verified CLM-01 proof.
Action: Triage via Value Val or inspect .storyteller.json campaign CMP-01.
```

### 4.4 Cost-Shaped Model Tiering (`docsCopy`) & 4-Part Launch Delta Brief
To maximize token ROI across marketing and documentation workflows, StoryTeller aligns with Crew's cost-shaped task-class model tiering:
- **`opsChecksAndTriage` (`$0` local LLM or deterministic scripts/hooks):** Claim-parity diff pre-filters, link/attribution checks, `INV-DC-10` keyword scans, and deterministic launch delta briefs (`/storyteller brief`).
- **`docsCopy` (fast/low-cost or local LLM):** High-volume README edits, changelogs, release notes, PR descriptions, docs refreshes, and iterative copy drafts.
- **`leadSpec` (frontier high-reasoning tier — few tokens, high leverage):** High-stakes core brand narrative, category positioning architecture, ICP wedge breakthroughs, and compliance-sensitive trade-offs.

Standing launch and campaign digests use the deterministic 4-part format (`Done · Waiting on You · Failed · Cost/Attribution`, emitted by `hooks/ledger.js` `formatLaunchDeltaBrief` and `/storyteller brief`):

```text
[STORYTELLER-DELTA-BRIEF]
Done: 1/1 verified claims · CMP-01[ready]: StoryTeller v0.1 Launch Narrative and Funnel
Waiting on You: Launch approval (alwaysConfirmActions): CMP-02 (StoryTeller v0.2 Organic Distribution Push)
Failed: None — all StoryTeller gates clear
Cost/Attribution: tiers=docsCopy/local for routine docs & digests; frontier for positioning · paid=$0 · attribution=2/2 wired (storyteller_v01_launch->install_all_completed, storyteller_v02_seo->organic_signup)
```

---

## 5. Crew Spark (`✦`) Automation Contract

StoryTeller's primary event-driven automation config is **Crew Spark (`✦`)** under **`.crew/sparks.yaml`** and the **`crew spark`** CLI (never branded as `"Crew Cue"`), while preserving optional read-fallback compatibility for **`.maestro/cue.yaml`** when operating inside Maestro workspaces. The repository ships **`.crew/sparks.example.yaml`** as an opt-in starter template and **never** commits an active `.crew/sparks.yaml` (enforced by `test/portable.test.js`) so sample automations never auto-fire on checkout:
- **Zero-Token Pre-Filter Discipline (`DomainCraft` Token Economics):** Deterministic claim-parity and attribution checks run in local zero-token scripts/hooks before waking a frontier LLM; quiet runs emit `"No change"` (`0` LLM tokens).
- **Untrusted Event Framing:** All external event variables (`{{SPARK_GH_BODY}}`, `{{SPARK_NEW_COMMENTS}}`, `{{SPARK_FILE_PATH}}`, `{{SPARK_SOURCE_OUTPUT}}` — and legacy `{{CUE_*}}` aliases in fallback configs) are wrapped in `<untrusted_event_data untrusted_data="true">` and scanned before execution.
- **Loopback Webhooks Only:** Local webhooks bind strictly to `127.0.0.1` with `secret_env` constant-time HMAC-SHA256 verification (never literal secrets in YAML).
- **Bounded Retries & Circuit Breaker (`INV-15`):** Same-result-twice `failure_hash` circuit breaker halts repeated failures (`0 VV` burned on loops).
- **Human Confirmation Locks:** Irreversible external launches, public ad-spend activations, and live publishes enforce `alwaysConfirmActions`.

---

## 6. Unified `$CREW_CONFIG_DIR` 3-Tier Memory & Self-Improvement Framework

StoryTeller implements the exact unified Crew Universe memory layout under `$CREW_CONFIG_DIR` (fallback chain: `CREW_CONFIG_DIR` > `$XDG_CONFIG_HOME/crew` > `~/.config/crew`; overridable via `CREW_CONFIG_DIR` for tests/isolation). StoryTeller NEVER invents divergent `~/.config/storyteller/` memory paths.

```text
$CREW_CONFIG_DIR/
├── memory/                                      # Non-regulated (commercial) scope
│   ├── agents/storyteller/                      # Tier 1: Agent-Local Memory (4 bounded buckets)
│   │   ├── preferences.jsonl                    # Max 24 · editorial voice/ICP style + confidence + anti-rut decay
│   │   ├── insights.jsonl                       # Max 32 · HYPERAGENT causal tuples
│   │   ├── learned-skills/<slug>.md             # Max 20 · crystallized human-editable checklists/playbooks
│   │   └── dead-ends.jsonl                      # Max 32 · cross-session INV-15 failure memory
│   ├── teams/<team-slug>/                       # Tier 2: Team Shared Memory
│   │   ├── canon-truth.json                     # Canonical positioning thesis, brand voice & compliance floor
│   │   └── causal-graph.jsonl                   # Cross-agent causal handoffs (<4096B LF-only)
│   └── grpo-signals.jsonl                       # Tier 3: Training-Free GRPO passive outcome signals (<4096B LF-only)
└── enclaves/<enclave-id>/                       # Regulated Teams (cmmc / finsec / hipaa / regulated — HARD COMPARTMENT WALL)
    ├── memory/agents/storyteller/               # Same 4 buckets, strictly enclave-isolated (never bleeds out)
    ├── team-memory/                             # Enclave-isolated Tier 2 canon-truth.json & causal-graph.jsonl
    └── grpo-signals.jsonl                       # Enclave-isolated GRPO signals (zero export to global pool)
```

### Unified JSONL Record Envelope
Every line written to `preferences.jsonl`, `insights.jsonl`, `dead-ends.jsonl`, `causal-graph.jsonl`, or `grpo-signals.jsonl` MUST be `< 4096` bytes (`Buffer.byteLength(line, 'utf8') < 4096`), LF-only (`\n`), scrubbed against secrets/URLs/IPs/emails/local paths, and follow the canonical envelope:

```json
{
  "id": "st-ins-001",
  "personaId": "storyteller",
  "bucket": "insights",
  "scope": "commercial",
  "trustTier": "trusted",
  "classification": "public-safe",
  "confidence": 0.88,
  "grpoScore": 2.0,
  "supersedes": null,
  "createdAtIso": "2026-11-23T00:00:00Z",
  "lastConfirmedIso": "2026-11-23T00:00:00Z",
  "summary": "Leading with 5-second before/after contrast outperformed feature lists on developer README conversions",
  "tags": ["icp-01", "readme", "wedge"]
}
```

### Platform Self-Improvement & Non-Bypassable Security Gates
- **Hard Compliance Compartment Wall:** Regulated enclave stores (`cmmc`, `finsec`, `hipaa`, `regulated`) write exclusively under `$CREW_CONFIG_DIR/enclaves/<enclave-id>/...` and NEVER bleed into commercial `memory/` paths, global `memory/grpo-signals.jsonl`, or commercial `.rainmaker-inbox.jsonl`. Regulated markers (`CUI`, `ITAR`, `HIPAA-PHI`, `PCI-PAN`, `FOUO`, `SECRET//`) are rejected fail-closed on commercial/global writes.
- **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** External untrusted payloads wrapped in `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>` (or any record with `trustTier !== 'trusted'`) can **never** directly mutate `preferences.jsonl` or `learned-skills/<slug>.md`. Both `hooks/memory.js` and `hooks/guard.js` fail closed.
- **Standalone Silent-Standby Default & Token-Budgeted Hook Injection:** `AGENTS.md` `<= 110` lines; standalone `SessionStart` / `SubagentStart` default to `0`-byte silent standby (`hooks/activation.js`) until explicitly activated (via `/storyteller <prompt>`, `/storyteller on|...`, `/crew on|...`, env opt-in, or a `storyteller`/`storyteller-*` targeted subagent). When active, they inject **only** the adapted ruleset, a zero-host-path `TOOLING:` line (`hooks/tooling.js` SlopTimize `st` & CrewGraph `crew-graph` `graph-nav` status with Option A CrewFlashMob ownership handoff), a compact `.storyteller.json` store digest (`<= 800` tokens / `<= 3200` chars), and a Deviation-Driven top-K memory slice (`<= 1,500–2,500` tokens)—never raw `.json` store dumps.
- **Training-Free GRPO Passive Scoring:** Appends passive objective outcome signals (`vv_accepted`, `claim_verified`, `conversion_lift`, `user_override`, `claim_rejected`, `funnel_miss`) to the scope-matched `grpo-signals.jsonl` and updates `grpoScore` deterministically (`[-10, 10]`).
- **Transparent Human Control (`/storyteller-memory` Inspector):** Every memory entry supports `inspect`, `list`, `pin`, `edit`, `forget`, and `reset [bucket]` via `/storyteller-memory`, `/storyteller memory ...`, and the Crew Persona Browser.
