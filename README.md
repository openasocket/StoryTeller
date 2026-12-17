<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/logo.svg">
    <img src="assets/logo.svg" width="280" alt="StoryTeller — Narrative Nate Wordmark Logo">
  </picture>
</p>

<h1 align="center">StoryTeller — Narrative Nate</h1>

<p align="center">
  <em>Strategic Marketing &amp; Positioning for the Crew Universe Growth Squad — sharp ICP wedges, proof-backed copy, SEO/AEO, and attribution-wired launches.</em>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/badge-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/badge.svg">
    <img src="assets/badge.svg" width="420" alt="StoryTeller — Differentiated · Proof-Backed · Attribution-Wired">
  </picture>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/version-v0.2.5%20%C2%B7%20AGPL--3.0-111827?style=flat-square&labelColor=1f2937" alt="Version v0.2.5 · AGPL-3.0"></a>
  <a href="INSTALL.md"><img src="https://img.shields.io/badge/harnesses-9%20supported-1d4ed8?style=flat-square&labelColor=111827" alt="9 harnesses supported"></a>
  <a href="#verification-testing--safety-guarantees"><img src="https://img.shields.io/badge/tests-160%20passing-0f766e?style=flat-square&labelColor=111827" alt="160 tests passing"></a>
  <a href="AGENTS.md"><img src="https://img.shields.io/badge/gates-Differentiated%20%C2%B7%20Proof--Backed%20%C2%B7%20Attribution--Wired-b45309?style=flat-square&labelColor=111827" alt="Gates: Differentiated · Proof-Backed · Attribution-Wired"></a>
  <a href="CREW_PROTOCOL.md"><img src="https://img.shields.io/badge/memory-3--Tier%20%C2%B7%20Compartment%20Wall%20%C2%B7%20Anti--Poisoning-4338ca?style=flat-square&labelColor=111827" alt="3-Tier Memory · Compartment Wall · Anti-Poisoning"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/nate-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/nate.png">
    <img src="assets/nate.png" width="360" alt="StoryTeller — Narrative Nate (default persona), Strategic Marketing & Positioning for the Crew Universe Growth Squad">
  </picture>
</p>

<p align="center">
  <strong>StoryTeller</strong> drops <strong>Narrative Nate</strong> (default persona; switchable alter-ego: <strong>Narrative Nora</strong> via <code>/nora</code> or <code>/storyteller persona nora</code>) into all 9 AI coding harnesses as your Growth Squad positioning lead alongside <strong>Value Val (<code>RainMaker</code>)</strong>.<br>
  Zero feature-soup, zero unshipped vaporware claims, zero untracked paid spend — every headline maps 1:1 to shipped code and wires straight to conversion attribution.
</p>

| **Narrative Nate — Verification Seal (Default)** | **Narrative Nora — Verification Seal (Alter-Ego)** |
| :---: | :---: |
| <picture><source media="(prefers-color-scheme: dark)" srcset="assets/seal-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/seal-light.png"><img src="assets/seal.png" width="210" height="210" alt="StoryTeller — Narrative Nate 3-Gate Verification Seal"></picture> | <picture><source media="(prefers-color-scheme: dark)" srcset="assets/seal-nora-dark.png"><source media="(prefers-color-scheme: light)" srcset="assets/seal-nora-light.png"><img src="assets/seal-nora.png" width="210" height="210" alt="StoryTeller — Narrative Nora 3-Gate Verification Seal"></picture> |

---

## How StoryTeller Works

Before writing a headline, README, landing page, or launch brief, **Narrative Nate** (or **Narrative Nora** when toggled via `/nora`) inspects `.storyteller.json`, `.rainmaker.json`, and shipped repository code/docs, then forces **four framing questions**:

1. **Exact ICP & 5-Second Clarity:** Who is the specific buyer, what acute status-quo pain are they leaving, and do they grasp the wedge in `<= 5` seconds?
2. **Differentiated Wedge (Zero Feature-Soup):** What is the single unmistakable before/after contrast against the displaced alternative?
3. **Shipped Proof:** Which shipped file, test, or verified artifact in `claimsRegistry` proves every claim on the page?
4. **Attribution & Kill Criteria:** How are organic SEO/AEO surfaces, UTMs, primary conversion events, and spend caps wired with `MeasureUp`—and what metric kills the campaign?

StoryTeller walks the **5-Rung Narrative Cut Ladder** (defined in [`AGENTS.md`](./AGENTS.md)) and enforces **Three Non-Negotiable Gates**:

| Gate | Requirement | What Gets Blocked |
| :--- | :--- | :--- |
| **Differentiated** | Named ICP, displaced status quo, crisp 5-second category wedge | Feature-soup lists, AI-slop superlatives, build-it-and-they-will-come launches |
| **Proof-Backed** | Every claim maps 1:1 to shipped code/docs in `.storyteller.json` `claimsRegistry`; regulated enclaves enforce **`INV-DC-10` Copy Lock** (*"Control Readiness & Pre-Assessment Evidence"* only) | Unshipped promises, invented benchmarks, fabricated social proof, false formal certification claims (`CMMC`/`HIPAA`/`PCI`/`SOC2` certified) |
| **Attribution-Wired** | `utmCampaign`, `primaryEvent`, spend caps, and kill criteria wired with `MeasureUp` | Untracked paid spend (`paidSpendUsd > 0` unwired), unmeasured launch blasts |

### Core Runtime & Crew Interop Contracts

- **Grounded Candor (Anti-Sycophancy):** Zero filler validation openers; praise only with shipped evidence; valid gate objections never flip under social pressure without new facts or a logged override.
- **Standalone Silent-Standby Default:** Every skill declares `disable-model-invocation: true`, and lifecycle hooks emit **0 bytes** on `SessionStart`, ordinary prompts, generic subagents, and `PreToolUse` until explicitly invoked via `/storyteller <prompt>`, `/storyteller on`, `/crew on`, or an explicit env opt-in (`STORYTELLER_LEVEL`, `STORYTELLER_AUTO_ACTIVATE=1`, `CREW_ACTIVE_PERSONA=storyteller`, `CREW_ENABLED=1`).
- **Cost-Shaped Tiers & 4-Part Launch Delta Brief:** Routes routine README edits, release notes, changelogs, PR copy, and docs refreshes to fast/low-cost or local **`docsCopy`**, runs `$0` deterministic checks (**`opsChecksAndTriage`**) for claim-parity pre-filters and digests, and reserves frontier reasoning (**`leadSpec`**) for core ICP wedge and brand positioning breakthroughs. Standing digests use the 4-part format `Done · Waiting on You · Failed · Cost/Attribution` (`[STORYTELLER-DELTA-BRIEF]`).
- **Single-Owner `.storyteller.json` & Lock-Free Intake:** Sole writer of `.storyteller.json` (strictly censored against secrets, raw URLs, internal hostnames, IPs, emails, and local paths). Shared in git by default (`"shared": true`); `/storyteller share off` relocates it to `$CREW_CONFIG_DIR/projects/storyteller/` and adds `.storyteller.json` to `.git/info/exclude`. `.crew.json`, `.ai-audit/` VIBES provenance, and all 12 built-in + dynamic sibling Crew stores are strictly write-protected. Product or claim gaps append as censored `< 4096`-byte LF-only JSONL records to `.rainmaker-inbox.jsonl` for `RainMaker`.
- **3 Canonical Wire Envelopes (see [`CREW_PROTOCOL.md`](./CREW_PROTOCOL.md)):**
  - **`[STORYTELLER-CAMPAIGN]`** — Deterministic launch handoff to `CloutChaser`, `MeasureUp`, `RedLine`, and `DealMaker` (and `Hipster` when landing-page UI is touched).
  - **`[CREW-PUSHBACK]`** — Executive escalation card (`critical` | `strategic` | `hard-block`) for `HeadHoncho` / `EscalationFilter` when asks break ICP clarity, Proof-Backed parity, `INV-DC-10` Copy Lock, or Attribution-Wired spend caps.
  - **`[CREW-SYNC]`** — Cross-repo canon and campaign notifications wrapped in `<untrusted_cross_effort_data>` on ingress.
- **Unified `$CREW_CONFIG_DIR` (`~/.config/crew`) 3-Tier Memory:**
  - **Tier 1 (Agent-Local):** Bounded buckets under `$CREW_CONFIG_DIR/memory/agents/storyteller/`: `preferences.jsonl` (max `24`, anti-rut decay), `insights.jsonl` (max `32`), `learned-skills/<slug>.md` (max `20`), and `dead-ends.jsonl` (max `32`).
  - **Tier 2 (Team Truth) & Compliance Compartment Wall:** `memory/teams/<team>/{canon-truth.json,causal-graph.jsonl}` for commercial work; regulated enclaves (`cmmc`, `finsec`, `hipaa`, `regulated`) are hard-isolated under `$CREW_CONFIG_DIR/enclaves/<enclave-id>/...` so regulated markers never bleed into commercial or global pools.
  - **Tier 3 (Injection, GRPO & Anti-Poisoning):** Deviation-driven top-K memory injection (`<= 1,500–2,500` tok / `<= 6,000` chars default, `<= 10,000` hard ceiling; ledger digest `<= 800` tok / `<= 3,200` chars), training-free GRPO passive scoring (`grpo-signals.jsonl`, clamped `[-10, 10]`), and **Memory Write Authority** blocking `<untrusted_external_human_data>`, `<untrusted_event_data>`, and `<untrusted_cross_effort_data>` from mutating `preferences` or `learned-skills`.
- **SlopTimize (`st`) & CrewGraph (`crew-graph`) Lazy-Load:** Tri-state `auto | enabled | disabled` (plus `ST_DISABLED=1` hard opt-out for `st`), validated via `< 1ms` pure-PATH/fs probes (checking `.crew/graph.json` first with read-only legacy fallback and Option A `$CREW_CONFIG_DIR/graph-owner.json` handoff to `crew-flashmob`) before lazy-loading `sloptimize.md` or `graph-navigation.md` (`$CREW_SLOPTIMIZE_PROMPT` / `$CREW_GRAPH_NAVIGATION_PROMPT` or `$CREW_CONFIG_DIR/registry.json`), skipping cleanly on non-code tasks or unconfigured repos with zero raw host paths emitted.
- **Crew Spark (`✦`) Automation:** Copy [`.crew/sparks.example.yaml`](./.crew/sparks.example.yaml) to `.crew/sparks.yaml` for `crew spark` automations (with read-only `.maestro/cue.yaml` fallback) and `alwaysConfirmActions` human approval gates before live publishes or paid spend.
- **Git Commits, `Crew:` Trailer & Explicit Release Notes:** Every commit includes a clear subject line plus a concise bulleted body (what changed + verification) and ends with one single-line `Crew:` trailer (`Crew: StoryTeller (<short-skill>) <https://thecrewis.here/storyteller>`, `Crew: StoryTeller <https://thecrewis.here/storyteller>`, or `plan.gitTrailer` in FlashMob; opt out only via `CREW_GIT_TRAILERS=0` or `"gitTrailers": false` in `.crew.json` / `$CREW_CONFIG_DIR/registry.json`). Every GitHub Release publishes explicit written Markdown `--notes` / `--notes-file` (`## What's Changed`, highlights, commits, verification, `**Full Changelog**` compare link)—never bare `--generate-notes` alone.

---

## Included Skills, Subagents & Slash Commands

### Shipped Skills (6)

All 6 skills set `disable-model-invocation: true` so standalone hosts never inject StoryTeller uninvited.

| Skill | File | Invocation Mode | Scope |
| :--- | :--- | :--- | :--- |
| `/storyteller` | [`skills/storyteller/SKILL.md`](./skills/storyteller/SKILL.md) | Explicit / one-shot (`disable-model-invocation: true`) | Core persona contract (byte-identical body to [`AGENTS.md`](./AGENTS.md)); owns `.storyteller.json` |
| `/storyteller-icp` | [`skills/storyteller-icp/SKILL.md`](./skills/storyteller-icp/SKILL.md) | Explicit / one-shot (`disable-model-invocation: true`) | ICP & 5-second positioning wedge with `RainMaker`; writes `positioningThesis` & `icpSegments` in `.storyteller.json`, appends gaps to `.rainmaker-inbox.jsonl` |
| `/storyteller-copy` | [`skills/storyteller-copy/SKILL.md`](./skills/storyteller-copy/SKILL.md) | Explicit / one-shot (`disable-model-invocation: true`) | Proof-backed README, landing-page, deck & release copy; 1:1 `claimsRegistry` parity + `INV-DC-10` Copy Lock |
| `/storyteller-seo` | [`skills/storyteller-seo/SKILL.md`](./skills/storyteller-seo/SKILL.md) | Explicit / one-shot (`disable-model-invocation: true`) | Intent-clustered SEO/AEO topic maps (`seoAeoClusters`) & answer-engine surfaces; organic before paid |
| `/storyteller-launch` | [`skills/storyteller-launch/SKILL.md`](./skills/storyteller-launch/SKILL.md) | Explicit / one-shot (`disable-model-invocation: true`) | Attribution-wired launch funnels, `[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK]`, `[CREW-SYNC]`, and 4-part delta briefs |
| `/storyteller-memory` | [`skills/storyteller-memory/SKILL.md`](./skills/storyteller-memory/SKILL.md) | Explicit / one-shot (`disable-model-invocation: true`) | Unified `$CREW_CONFIG_DIR` 3-Tier Memory Inspector (`inspect`, `pin`, `edit`, `forget`, `reset`) |

### Shipped Subagents (2)

| Subagent | File | Mode & Guardrails | Role |
| :--- | :--- | :--- | :--- |
| `storyteller` | [`agents/storyteller.md`](./agents/storyteller.md) | Writer (`maxTurns: 500`, `disallowedTools: Agent, Task, TeamCreate`) | Primary Narrative Nate (switchable alter-ego: Narrative Nora) Growth specialist for positioning, copy, SEO/AEO, and launch handoffs |
| `storyteller-auditor` | [`agents/storyteller-auditor.md`](./agents/storyteller-auditor.md) | Read-only (`permissionMode: plan`, `maxTurns: 500`, `Write`/`Edit`/`MultiEdit`/`NotebookEdit` disallowed) | Audits copy & launch briefs against shipped code, `claimsRegistry`, `INV-DC-10`, and `MeasureUp` attribution without modifying source files |

### Slash Commands & Activation Modes

All slash triggers accept `/`, `@`, or `$` prefixes (and namespaced `/storyteller:storyteller`), plus alter-ego aliases `/nate`, `/nathan`, and `/nora`.

| Category | Command / Trigger | Behavior |
| :--- | :--- | :--- |
| **Default Standby** | *(no command)* | Silent standby (`0` bytes on `SessionStart`, ordinary prompts, generic subagents, and `PreToolUse`). |
| **One-Shot Task** | `/storyteller <prompt>` · `/storyteller <level> <prompt>` | Activates StoryTeller + guard for **that single turn only** (`lite`, `full`, `paranoid`, or `ultra` -> `paranoid`); next ordinary prompt returns to standby. |
| **Session Toggles** | `/storyteller [on\|enable\|lite\|full\|paranoid\|ultra\|off\|disable\|status]` | Enables StoryTeller for the session (default active level `full`), switches enforcement level, inspects status, or returns to standby (`off`/`disable`). |
| **Natural-Language Off** | `stop storyteller` · `storyteller off` · `nate off` · `nathan off` · `nora off` | Disables StoryTeller for the current session and clears hydration. |
| **Whole-Crew Lazy Mode** | `/crew [on\|enable\|start\|off\|disable\|stop\|status\|lite\|full\|paranoid\|ultra]` | Enables lazy relevance-gated Crew Universe mode (`crew on`/`stop crew` also supported): each installed persona hydrates once only when a prompt matches its domain. |
| **Alter-Ego Switch** | `/nate` · `/nathan` · `/nora` · `/storyteller persona [nate\|nathan\|nora]` | Displays or persists active persona (default: `Narrative Nate (Nathan)`; switchable alter-ego: `Narrative Nora (Nora)`) in `.storyteller.json` and session state. |
| **Ledger & Gatekeeper** | `/storyteller thesis [text]` · `icp [text]` · `claim [text]` · `campaign [text]` · `brief\|delta\|digest [done-note]` · `pushback [critical\|strategic\|hard-block] <text>` · `audit` · `crew` · `share [on\|off]` | Reads or updates `.storyteller.json`, emits deterministic 4-part delta briefs or `[CREW-PUSHBACK]` cards, runs Proof-Backed / Attribution-Wired / `INV-DC-10` / VIBES audits, lists 13-persona peers, or toggles git-shared vs. local ledger storage. |
| **3-Tier Memory Inspector** | `/storyteller-memory [inspect\|list\|pin <id>\|edit <id> <text>\|forget <id>\|reset [bucket]]` *(or `/storyteller memory ...`)* | Inspects, pins, edits, forgets, or resets StoryTeller memory buckets in `$CREW_CONFIG_DIR` respecting active `enclave` and `teamSlug`. |

---

## Quick Install & Multi-Harness Setup

One hermetic, zero-dependency Node.js `>= 18` installer (`scripts/install-all.js`, `shell: false` unconditionally) discovers and syncs all detected local harnesses. See [`INSTALL.md`](./INSTALL.md) for full install paths, CLI flags, and environment variables.

```bash
# Preview detected harnesses, Crew registry validation, and tooling policy (writes nothing)
node scripts/install-all.js --dry-run
node scripts/install-all.js --dry-run --json

# Install / update StoryTeller across all detected local harnesses
npm run sync              # aliases: npm run install:all · node scripts/install-all.js

# Target specific harness(es) only (CSV or repeatable; alias: --harnesses)
node scripts/install-all.js --harness claude,cursor

# Antigravity 1x skills-only default vs. reversible 4x custom subagents mode
node scripts/install-all.js --antigravity-mode=skills   # default (1x quota; shorthand: --antigravity-skills)
node scripts/install-all.js --antigravity-mode=agents   # reversible 4x mode (shorthand: --antigravity-agents)

# Opt-in git pull (off by default; guarded main/origin/clean) & standalone skill mirroring
node scripts/install-all.js --pull --mirror-skills

# Persist SlopTimize (st) & CrewGraph (crew-graph) graph-nav policy (auto | enabled | disabled)
node scripts/install-all.js --sloptimize=auto --graph-nav=auto
```

### 9-Harness Compatibility

| Harness (`--harness` ID) | Shipped Manifest / Extension Files |
| :--- | :--- |
| **Claude Code** (`claude`) | `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `hooks/claude-hooks.json` |
| **OpenAI Codex** (`codex`) | `.codex-plugin/plugin.json`, `skills/*/agents/openai.yaml` |
| **GitHub Copilot CLI** (`copilot`) | `.github/plugin/plugin.json`, `.github/copilot-instructions.md` |
| **Grok CLI** (`grok`) | `.grok-plugin/marketplace.json`, `plugin.json` |
| **Antigravity CLI** (`antigravity`) | `plugin.json` *(defaults to `1x` skills mode via `CREW_ANTIGRAVITY_MODE` / `--antigravity-mode`)* |
| **Gemini CLI** (`gemini`) | `gemini-extension.json` |
| **Pi / Oh My Pi** (`pi`) | `pi-extension/package.json`, `pi-extension/index.js` |
| **OpenCode / Kilo Code** (`opencode`) | `.opencode/plugins/storyteller.mjs` |
| **Cursor** (`cursor`) | `.cursor-plugin/plugin.json`, `.cursor-plugin/marketplace.json`, `rules/storyteller.mdc`, `hooks/cursor-hooks.json` |

Full destinations, pruning rules, and env overrides live in [`INSTALL.md`](./INSTALL.md).

---

## Local Audit Engines, Offline Datasets & Read-Only Connectors

All engines, offline dataset loaders, tool installers, and connector helpers load strictly **on demand**—ordinary standby prompts emit `0` bytes from hooks, and every CLI emits compact JSON capped at `<= 8 KiB` (`8192` bytes) on stdout while isolating bulky raw artifacts to `.local/` or an explicit `--out <path>`.

### Deterministic Local Audit Engines (`$0`)

| Engine (`package.json` Script) | File | What It Verifies |
| :--- | :--- | :--- |
| **Copy, SEO, JSON-LD & 5-Second Clarity/AEO** (`npm run lint:copy`) | [`engine/copy-seo-lint.js`](./engine/copy-seo-lint.js) | Readability (Flesch-Kincaid grade, Flesch reading ease, passive-voice ratio), anti-slop banlist hits, `INV-DC-10` regulated copy lock, HTML OpenGraph/Twitter tags, JSON-LD `schema-org-vocab` compliance, heading hierarchy, local relative file & `#anchor` broken links (zero network by default; optional `--use-lychee` runs `lychee --offline --format json`), and the 5-second clarity / AEO extractability scorer (`scoreClarityAndAeo`). Integrates Crew Foundry's `copy_readability_slop_lint` WASM evaluator when `crew` is on `PATH` (unless `--no-foundry` is passed) with deterministic pure-JS fallback. |
| **Claim Parity & Vaporware Verifier** (`npm run lint:claims`) | [`engine/claim-parity.js`](./engine/claim-parity.js) | Resolves `.storyteller.json` `claimsRegistry[].shippedEvidence` repo-relative citations against files on disk, flags unverified or stale claims in active/launched campaigns, scans copy for unbacked quantitative, benchmark, superlative, or regulated-certification assertions missing verified `CLM-XX` citations, and emits read-only censored `< 4096`-byte LF-only `rainmakerInboxProposals` without mutating any Crew store. |
| **Attribution & UTM Link Hygiene** (`npm run lint:attribution`) | [`engine/attribution-lint.js`](./engine/attribution-lint.js) | Flags internal relative links polluted with `utm_*` query params, validates `utm_source` / `utm_medium` / `utm_campaign` formatting (mixed-case, whitespace, empty, duplicate keys) and `.storyteller.json` `campaigns[].attribution.utmCampaign` parity (`--campaign <id>`, `--require-utm`), and checks HTML primary CTA `data-event` / `data-ph-capture-attribute` hooks against `primaryEvent` (`--check-events`). |

```bash
# Compact <= 8 KiB JSON summaries on stdout (full reports write only via --write-full to .local/ or --out <path>)
npm run lint:copy -- --target README.md --json
npm run lint:claims -- --target README.md --json
npm run lint:attribution -- --target README.md --json
```

### Offline Datasets (`$CREW_CONFIG_DIR/datasets/`) & `--enclave` Posture

[`engine/datasets.js`](./engine/datasets.js) loads SHA-256 verified offline datasets from `$CREW_CONFIG_DIR/datasets/<id>/` (via `current.json` pointer) or delegates on demand to `crew datasets query --dataset <id> --json` (`shell: false`, scrubbed child env), falling back to a compact built-in core (`<= 4 KiB`) before datasets are synced:

- **`schema-org-vocab`** — Valid Schema.org `@context` values plus required and recommended JSON-LD properties (`SoftwareApplication`, `WebSite`, `WebPage`, `Organization`, `Article`, `TechArticle`, `BlogPosting`, `Product`, `FAQPage`, `HowTo`, `BreadcrumbList`).
- **`storyteller-anti-slop-banlist`** — Curated AI-slop, hype, and filler cliché patterns with concrete replacement prompts.
- **`storyteller-positioning-frameworks`** — Curated positioning and category-wedge frameworks for offline ICP and copy reviews.
- **`--enclave[=<id>]` offline posture:** Strictly zero outbound network calls; enforces `INV-DC-10` Copy Lock (*"Control Readiness & Pre-Assessment Evidence"* only) on regulated enclaves, blocks live remote audits (`lighthouse`, online `lychee`) in [`engine/cli-runner.js`](./engine/cli-runner.js), and fails closed on every external connector template.

### Opt-In Local CLI Accelerators

[`scripts/install-tools.js`](./scripts/install-tools.js) provides an explicit, user-invoked cross-platform installer (`shell: false`, scrubbed child env, zero `curl | sh` or `wget | sh`) for optional local CLI accelerators wrapped by [`engine/cli-runner.js`](./engine/cli-runner.js). StoryTeller never auto-installs binaries during hooks or agent turns.

- **Core tools:** `lychee` (broken links), `lighthouse` (SEO/accessibility/Core Web Vitals), `jq` (JSON filtering)
- **Optional tools:** `html-validate` (HTML5 semantic markup validation), `crew-graph` (standalone pure-Rust 25-language code-graph builder from `https://github.com/openasocket/crew-graph`, SHA-256-verified prebuilt release or `cargo` fallback, automatically yielding to `crew-flashmob` when `$CREW_CONFIG_DIR/graph-owner.json` declares `"owner": "crew-flashmob"`)
- **Safe bounded execution ([`engine/cli-runner.js`](./engine/cli-runner.js)):** Unconditionally passes `--headless=new`, `--no-sandbox`, `--use-mock-keychain`, and `--password-store=basic` to Chrome/Lighthouse, blocks cloud metadata endpoints and remote URLs under `--enclave`, caps stdout JSON at `<= 8 KiB`, and writes raw tool output only to `.local/` (`--write-raw`) or `--out <path>`.

```bash
npm run check:tools                                  # read-only installed vs. missing status
npm run install:tools -- --dry-run                   # preview exact package-manager plan
node scripts/install-tools.js --dry-run --category all --json
```

### Read-Only API/MCP Connectors & Auto-Discovery

[`connectors/templates.json`](./connectors/templates.json), [`connectors/index.js`](./connectors/index.js), and [`connectors/cli.js`](./connectors/cli.js) ship 4 strictly read-only connector templates (`google-search-console`, `posthog`, `plausible`, `wayback-cdx`) enforcing:

- **`INV-16` env-var-only auth:** `--status` reports env-var presence booleans only (never secret values); inline credential literals and mutating HTTP/SQL/tool overrides are rejected fail-closed.
- **`<untrusted_external_human_data>` response fencing:** External payloads and offline competitor messaging diffs (`--diff-files`) are scrubbed, sanitized against closing-tag breakouts, ANSI/control escapes, and Crew wire-tag smuggling, and capped at `<= 8 KiB` default (`<= 16 KiB` hard ceiling).
- **SSRF & enclave protection:** `wayback-cdx` blocks non-HTTP schemes, embedded URL credentials, loopback/RFC1918/link-local/metadata IPv4 and IPv6 ranges, and internal/single-label hostnames; all 4 templates set `enclaveAllowed: false`.

```bash
node connectors/cli.js --list --json
npm run check:connectors                             # alias: node connectors/cli.js --status --json
node connectors/cli.js --validate posthog --json
```

**`crew-persona.json` `"tooling"` Auto-Discovery:** Repo-root [`crew-persona.json`](./crew-persona.json) declares an optional `"tooling"` block (`engine`, `engines`, `toolInstaller`, `connectors`, `datasets`, `foundryBuiltins`) using strictly repo-relative POSIX paths (zero traversal, zero symlinks). During sync, [`scripts/install-all.js`](./scripts/install-all.js) validates every path fail-closed and strips repo-local `tooling` alongside `installerTargets` before writing `$CREW_CONFIG_DIR/registry/personas/storyteller.json` for Rust `#[serde(deny_unknown_fields)]` compatibility.

---

## Real Usage Examples & Outputs

### 1. One-Shot & Session Workflows

```text
/storyteller Draft a 5-second positioning wedge and README hero for our CLI release
/storyteller paranoid
/storyteller audit
/storyteller brief
/storyteller-memory inspect
```

### 2. Deterministic 4-Part Launch Delta Brief (`/storyteller brief`)

Generated at `$0` LLM cost by `hooks/ledger.js` (`formatLaunchDeltaBrief`) from `.storyteller.json` (and read-only `.ai-audit/` VIBES metrics when present):

```text
[STORYTELLER-DELTA-BRIEF]
Done: 1/1 verified claims
Waiting on You: Launch approval (alwaysConfirmActions): CMP-01 (StoryTeller v0.1 Launch Narrative and Funnel)
Failed: None — all StoryTeller gates clear
Cost/Attribution: tiers=docsCopy/local for routine docs & digests; frontier for positioning · paid=$0 · attribution=1/1 wired (storyteller_v01_launch->install_all_completed)
```

### 3. Canonical `[STORYTELLER-CAMPAIGN]` Handoff & Mandatory 3-Line Footer

Generated by `hooks/ledger.js` (`formatCampaignEnvelope`) using the default 4 downstream peers (`cloutchaser,measureup,redline,dealmaker`):

```text
[STORYTELLER-CAMPAIGN id=CMP-01 icp=ICP-01 status=planned claims=CLM-01 attribution=wired paid=$0 assign=cloutchaser,measureup,redline,dealmaker]
Wedge: Every headline backed by shipped proof and every launch dollar wired to attribution
Shipped Proof: CLM-01 verified against AGENTS.md + CREW_PROTOCOL.md
Attribution Wiring: utm_campaign=storyteller_v01_launch -> primary_event=install_all_completed (measureup ledger)
Pushback / Cut: Cut unverified superlatives and gated paid spend behind wired attribution

ICP & wedge: Technical founders and developer-tool leads shipping AI-native software — Every headline backed by shipped proof and every launch dollar wired to attribution
Shipped proof: CLM-01 verified against AGENTS.md + CREW_PROTOCOL.md
Attribution signal: install_all_completed wired via utm_campaign=storyteller_v01_launch (wired).
```

### 4. Machine-Readable Multi-Harness Dry-Run

```bash
node scripts/install-all.js --dry-run --json
```

Emits a structured JSON sync report without writing to disk—containing `version` (`"0.2.5"`), `platform`, `dryRun: true`, `mirrorSkills`, `autoPullResult`, `selectedHarnesses`, `antigravityMode` (`"skills"` by default), per-harness `results` across all 9 harnesses, `registry` (`crew-persona.json` §4.5 validation), and resolved `tooling` policy (`sloptimize` and `graphNavigation`).

---

## Verification, Testing & Safety Guarantees

```bash
npm test   # runs: node --test test/*.test.js
```

**160 tests passing across 17 zero-dependency `node:test` suites:**
- [`test/activation.test.js`](./test/activation.test.js) — Silent standby default, one-shot `/storyteller <prompt>`, session toggles, `/crew` lazy relevance-gated activation, `disable-model-invocation: true`
- [`test/antigravity-mode.test.js`](./test/antigravity-mode.test.js) — Reversible `1x` skills ↔ `4x` agents round-trip, manifest `"agents"` stripping/restoration, symlink & oversized-file fail-closed guards
- [`test/assets-xml.test.js`](./test/assets-xml.test.js) — Strict XML validation of all 21 `assets/*.svg` files, 512×512 serrated tax-stamp seal PNG/SVG parity & transparency checks, XML escaping, safe target symlink guards
- [`test/attribution-lint.test.js`](./test/attribution-lint.test.js) — Internal `utm_*` pollution, UTM key/value hygiene & `.storyteller.json` `utmCampaign` parity, HTML CTA `data-event` / `data-ph-capture-attribute` matching, symlink/protected-output fail-closed guards, `<= 8 KiB` JSON stdout cap
- [`test/auto-update.test.js`](./test/auto-update.test.js) — Solo-mode daily (24h) auto-update: CrewFlashMob deferral (`deferred_to_flashmob`), atomic `0o600` state & `wx` 5m stale lockfile, Crew Desktop / enclave / dirty-worktree guards, HTTPS & hardened-git clone verification, and 0-byte hook wiring
- [`test/connectors.test.js`](./test/connectors.test.js) — All 4 read-only connector templates, `INV-16` embedded-secret & mutating-action rejections, enclave fail-closed blocks, `<untrusted_external_human_data>` breakout/smuggling/ANSI/secret defenses, Wayback CDX SSRF defenses, offline `--diff-files`
- [`test/context-cost-guardrails.test.js`](./test/context-cost-guardrails.test.js) — Standby context-cost & security regressions: skill `description <= 140` UTF-8 bytes & `allow_implicit_invocation: false`, `<= 24 KiB` file cap with zero inline dataset blobs, `0`-byte standby stdout across hooks, static `shell: false` / zero-leak checks, Chrome keychain flags, repo-relative `crew-persona.json` `"tooling"` paths
- [`test/copy-seo-lint.test.js`](./test/copy-seo-lint.test.js) — Offline datasets loader & SHA-256 verification, readability/anti-slop/Foundry fallback, `INV-DC-10` regulated copy lock, OG/Twitter/JSON-LD `schema-org-vocab`, heading & local link checks, 5-second clarity/AEO scorer, and `claim-parity.js` vaporware & `rainmakerInboxProposals` verification
- [`test/cursor.test.js`](./test/cursor.test.js) — Cursor manifests, `.mdc` rule, `hooks/cursor-adapter.js` translation & fail-closed exit `2`, idempotent `hooks.json` merging
- [`test/graph-navigation.test.js`](./test/graph-navigation.test.js) — Validate-first lazy-load contract for `st` & `graph-nav`, CLI/env/registry precedence, zero eager guide bloat, zero hardcoded local paths
- [`test/hooks.test.js`](./test/hooks.test.js) — Ledger censorship, all 3 wire envelopes, slash commands, RT-GATE-01 multi-view de-obfuscation, `EL-01` symlink & `ln`-source closure, `EL-04` full-level generic secret & unsafe-shell blocks, dynamic §4.5 sibling stores, Codex `apply_patch` & Grok tools
- [`test/install-tools.test.js`](./test/install-tools.test.js) — Cross-platform `scripts/install-tools.js` (`darwin`/`linux`/`win32`, `--check`, `--dry-run`, `--no-sudo`, Windows `.cmd` safe shims) and `engine/cli-runner.js` bounded execution, `--enclave` remote blocks, and Chrome safety flags
- [`test/memory.test.js`](./test/memory.test.js) — `$CREW_CONFIG_DIR` commercial & regulated enclave layouts, `< 4096`-byte LF-only JSONL caps, Compliance Compartment Wall, Anti-Memory-Poisoning Gate, anti-rut decay, GRPO `[-10, 10]`, Memory Inspector verbs
- [`test/microspark.test.js`](./test/microspark.test.js) — Standalone zero-bloat Micro-Spark regression checks: env/config skip gates (`CREW_MICROSPARK`, `CREW_MICROSPARK_STANDALONE`, `microspark.json`) & 0-byte standby hooks, StoryTeller W1/W2 triggers, `SPARK_HYPOTHESIS |` wire format & toggle command, `SKILL.md` byte budget, `disable-model-invocation: true`, and `description <= 140` B
- [`test/portable.test.js`](./test/portable.test.js) — 9-harness layout, ESM Pi/OpenCode extensions, asset headers, `AGENTS.md`/`SKILL.md` byte-identity, `crew-persona.json` `"tooling"` validation & drop-in stripping, RT-GATE-10 Windows `.cmd` shim containment, hardened TOML mergers, cache & standalone skill pruning
- [`test/redos-runaway.test.js`](./test/redos-runaway.test.js) — Adversarial ReDoS, runaway & recursion regressions across hooks, engines, connectors, `lib/fs-safe.js`, and installer scripts (bounded linear scanners, circular/depth/node caps, binary-search JSON truncation, `(dev, ino)` cycle & depth/entry guardrails)
- [`test/value-validation.test.js`](./test/value-validation.test.js) — Tier 3 value benchmarks: 50-sentence claim-parity recall/FPR, NIST readability calibration, and 10-landing-page corpus catch rate, compression, and p95 latency

### Shipped Runtime & Filesystem Safety Invariants

- **Atomic Symlink-Safe I/O ([`lib/fs-safe.js`](./lib/fs-safe.js)):** `O_CREAT|O_EXCL|O_NOFOLLOW` sibling-temp atomic writes with automatic `.tmp` cleanup, `O_NOFOLLOW` appends, ancestor & recursive symlink-tree rejection (`lstatSync`), and bounded regular-file reads.
- **Standby Context-Cost & Zero-Byte Hook Guardrails ([`test/context-cost-guardrails.test.js`](./test/context-cost-guardrails.test.js)):** Enforces single-line skill `description <= 140` UTF-8 bytes, `disable-model-invocation: true`, `allow_implicit_invocation: false`, `<= 24 KiB` file caps across `skills/`, `agents/`, `rules/`, and `AGENTS.md` with zero inline dataset blobs, `0`-byte standby stdout from hooks, Chrome `--use-mock-keychain` + `--password-store=basic`, and `shell: false` / zero-leak checks across `engine/`, `connectors/`, and `scripts/install-tools.js`.
- **Fail-Closed `PreToolUse` Gatekeeper ([`hooks/guard.js`](./hooks/guard.js), [`hooks/ledger.js`](./hooks/ledger.js)):** Multi-view RT-GATE-01 censorship (raw, NFKC normalized, JSON-unescaped, URL-decoded, Base64-decoded), immutable `.ai-audit/` VIBES and `.crew.json` write-protection, isolation of all 12 built-in + dynamic `$CREW_CONFIG_DIR/registry/personas/*.json` sibling stores, `EL-01` symlink `realpathSync` & `ln`-source checks, and `EL-04` `full`+`paranoid` unsafe-shell/TLS and generic literal credential blocking (covering Claude, Cursor, Codex `apply_patch`, and Grok tools).
- **Enclave & Anti-Poisoning Isolation ([`hooks/memory.js`](./hooks/memory.js)):** Compliance Compartment Wall isolates regulated enclaves (`cmmc`, `finsec`, `hipaa`, `regulated`) from commercial/global stores; Memory Write Authority blocks untrusted payloads (`<untrusted_*_data>`) from mutating `preferences` or `learned-skills`.
- **Solo-Mode Daily Auto-Update ([`lib/auto-update.js`](./lib/auto-update.js)):** Zero-token 24-hour solo updater (`$CREW_CONFIG_DIR/auto-update/storyteller.json`, `0o600`, exclusive `wx` lockfile with 5m stale guard) that defers cleanly to CrewFlashMob's 8h updater (`deferred_to_flashmob`) when installed, hard-blocks under `CREW_APP=1` / `CREW_ENCLAVE=1` / `CREW_NO_NETWORK=1`, preserves dirty local git worktrees, and emits `0` extra stdout bytes from hooks.
- **Shell-Free Hardened Installer ([`scripts/install-all.js`](./scripts/install-all.js)):** `shell: false` unconditionally, RT-GATE-10 Windows `.cmd`/`.bat` shim resolution to verified directory-contained Node entrypoints via `process.execPath` (rejecting `.ps1`/`.vbs`/`.js`/`.jse`/`.wsf`/`.wsh`/`.hta`), comment/multiline-safe TOML mergers, and per-harness error isolation.

*Archive note: [`.maestro/playbooks/2026-11-23-StoryTeller-Build/`](./.maestro/playbooks/2026-11-23-StoryTeller-Build/) preserves the completed v0.1.0 bootstrap build playbooks archive; [`SPEC.md`](./SPEC.md) and [`CREW_PROTOCOL.md`](./CREW_PROTOCOL.md) document the current v0.2.5 architecture.*

---

## Crew Interface & Brand Assets

StoryTeller ships Dual Adaptive (**Editorial Campaign Light** default / **Launch Night Dark**) vector marks and vendored comic-ink character portraits defaulting to **Narrative Nate** (`nate`), with full switchable alter-ego variants for **Narrative Nora** (`nora`):

| Asset Class | Editorial Campaign Light | Launch Night Dark | Format & Measured Dimensions |
| :--- | :--- | :--- | :--- |
| **Default Hero Portrait (Nate)** | [`assets/nate.png`](./assets/nate.png) · [`assets/nate-sticker.png`](./assets/nate-sticker.png) | [`assets/nate-dark.png`](./assets/nate-dark.png) | `1024×1024` PNG (default hero) |
| **Alter-Ego Portraits (Nora)** | [`assets/nora.png`](./assets/nora.png) · [`assets/nora-sticker.png`](./assets/nora-sticker.png) | [`assets/nora-dark.png`](./assets/nora-dark.png) | `1024×1024` PNG (switchable alter-ego) |
| **Dual Hero Banner** | [`assets/hero-dual.png`](./assets/hero-dual.png) | [`assets/hero-dual-dark.png`](./assets/hero-dual-dark.png) | `1600×760` PNG (HiDPI companion banner) |
| **Wordmark Logo** | [`assets/logo.svg`](./assets/logo.svg) *(Nate default)* · [`logo-nate.svg`](./assets/logo-nate.svg) · [`logo-nora.svg`](./assets/logo-nora.svg) | [`assets/logo-dark.svg`](./assets/logo-dark.svg) *(Nate default)* · [`logo-nate-dark.svg`](./assets/logo-nate-dark.svg) · [`logo-nora-dark.svg`](./assets/logo-nora-dark.svg) | `520×132` SVG (6 files) |
| **Compact Gates Badge** | [`assets/badge.svg`](./assets/badge.svg) *(Nate default)* · [`badge-nate.svg`](./assets/badge-nate.svg) · [`badge-nora.svg`](./assets/badge-nora.svg) | [`assets/badge-dark.svg`](./assets/badge-dark.svg) *(Nate default)* · [`badge-nate-dark.svg`](./assets/badge-nate-dark.svg) · [`badge-nora-dark.svg`](./assets/badge-nora-dark.svg) | `600×44` SVG (6 files) |
| **Verification Seal** | [`assets/seal.png`](./assets/seal.png) · [`seal-light.png`](./assets/seal-light.png) · [`seal-nate.png`](./assets/seal-nate.png) · [`seal-nate-light.png`](./assets/seal-nate-light.png) · [`seal-nora.png`](./assets/seal-nora.png) · [`seal-nora-light.png`](./assets/seal-nora-light.png) *(paired `.svg`)* | [`assets/seal-dark.png`](./assets/seal-dark.png) · [`seal-nate-dark.png`](./assets/seal-nate-dark.png) · [`seal-nora-dark.png`](./assets/seal-nora-dark.png) *(paired `.svg`)* | `512×512` serrated tax-stamp medallion PNG & exact-parity `512×512` SVG (18 files) |
| **Raster Icons (`assets/icons/`)** | [`icon-1024.png`](./assets/icons/icon-1024.png) (`1024×1024`), [`icon-512.png`](./assets/icons/icon-512.png) / [`icon-nate-512.png`](./assets/icons/icon-nate-512.png) / [`icon-nora-512.png`](./assets/icons/icon-nora-512.png) (`512×512`), [`icon-192.png`](./assets/icons/icon-192.png) (`192×192`), [`apple-touch-icon.png`](./assets/icons/apple-touch-icon.png) (`180×180`), [`favicon-48x48.png`](./assets/icons/favicon-48x48.png), [`favicon-32x32.png`](./assets/icons/favicon-32x32.png), [`favicon-16x16.png`](./assets/icons/favicon-16x16.png) | Legacy `512×512` compatibility copies: [`nate-icon-512.png`](./assets/icons/nate-icon-512.png), [`nate-dark-icon-512.png`](./assets/icons/nate-dark-icon-512.png), [`nora-icon-512.png`](./assets/icons/nora-icon-512.png), [`nora-dark-icon-512.png`](./assets/icons/nora-dark-icon-512.png) | RGBA PNG (`16×16` to `1024×1024`) |
| **Multi-Size Favicon** | [`favicon.ico`](./favicon.ico) · [`assets/favicon.ico`](./assets/favicon.ico) | Shared multi-resolution icon | 6-frame ICO (`16, 32, 48, 64, 128, 256`) |

**Asset Rebuild Scope ([`scripts/build-assets.mjs`](./scripts/build-assets.mjs)):**
- `node scripts/build-assets.mjs --seals-only` regenerates all 18 canonical `512×512` serrated tax-stamp verification seal files (`assets/seal*.{png,svg}`, 2× supersampled `1024×1024` → Lanczos-3 `512×512`, transparent outer canvas, exact PNG/SVG parity).
- `node scripts/build-assets.mjs --svg-only` regenerates all 21 SVGs (`logo*.svg`, `badge*.svg`, `seal*.svg`) without touching vendored rasters.
- `npm run build:assets` (`node scripts/build-assets.mjs`) regenerates all 21 SVGs and all 9 `seal*.png` medallions while preserving existing vendored comic-ink portraits, `assets/icons/*.png`, and `.ico` files (pass `--force-icons` to rebuild monogram icons/favicons).

---

## License & Crew Universe

- **License:** AGPL-3.0-only — see [LICENSE](./LICENSE). Commercial dual-licensing for proprietary or closed-source use is available via [thecrewis.here](https://thecrewis.here).
- **Crew Universe:** [thecrewis.here](https://thecrewis.here) · [thecrewis.here/storyteller](https://thecrewis.here/storyteller)
- **Core Docs:** [`AGENTS.md`](./AGENTS.md) · [`INSTALL.md`](./INSTALL.md) · [`SPEC.md`](./SPEC.md) · [`CREW_PROTOCOL.md`](./CREW_PROTOCOL.md)
