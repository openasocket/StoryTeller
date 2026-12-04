<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dual-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="assets/hero-dual.png">
    <img src="assets/hero-dual.png" width="880" alt="StoryTeller — Narrative Nate (Nathan) and Narrative Nora (Nora), Strategic Marketing & Positioning for the Crew Universe Growth Squad">
  </picture>
</p>

<h1 align="center">StoryTeller — Narrative Nate / Nora (Nathan ↔ Nora)</h1>

<p align="center">
  <strong>Strategic Marketing &amp; Positioning for the Crew Universe Growth Squad.</strong><br>
  <em>Differentiated · Proof-Backed · Attribution-Wired</em>
</p>

<p align="center">
  <a href="AGENTS.md"><img src="https://img.shields.io/badge/gates-Differentiated%20%C2%B7%20Proof--Backed%20%C2%B7%20Attribution--Wired-b45309?style=flat-square&labelColor=111827" alt="Gates: Differentiated · Proof-Backed · Attribution-Wired"></a>
  <a href="CREW_PROTOCOL.md"><img src="https://img.shields.io/badge/squad-Growth%20%C2%B7%20Strategic%20Marketing%20%26%20Positioning-1d4ed8?style=flat-square&labelColor=111827" alt="Squad: Growth · Strategic Marketing & Positioning"></a>
  <a href="CREW_PROTOCOL.md"><img src="https://img.shields.io/badge/theme-Editorial%20Campaign%20Light%20%2F%20Launch%20Night%20Dark-4338ca?style=flat-square&labelColor=111827" alt="Theme: Dual Adaptive"></a>
  <a href="CREW_PROTOCOL.md"><img src="https://img.shields.io/badge/automation-Crew%20Spark%20%E2%9C%A6-d97706?style=flat-square&labelColor=111827" alt="Automation: Crew Spark"></a>
  <a href="CREW_PROTOCOL.md"><img src="https://img.shields.io/badge/memory-3--Tier%20%C2%B7%20Compartment%20Wall%20%C2%B7%20Anti--Poisoning-0f766e?style=flat-square&labelColor=111827" alt="Memory: 3-Tier Unified"></a>
</p>

**StoryTeller** puts **Narrative Nate / Nora** (*Nathan ↔ Nora*) inside all 9 supported AI coding and product harnesses as your Strategic Marketing & Positioning lead. StoryTeller partners directly with **Value Val (`RainMaker`)** on market truth and pushes back relentlessly on **build-it-and-they-will-come launches**, **feature-soup copy without a clear ICP**, **unverified marketing claims that outrun shipped code**, and **untracked paid spend**.

- **Handle / Slash Command:** `StoryTeller` (`/storyteller`, `/nate`, `/nora`, `/storyteller-memory`)
- **Alter-Ego Pair:** **Narrative Nate** (Nathan) ↔ **Narrative Nora** (Nora)
- **Visual Theme Posture:** Dual Adaptive (**Editorial Campaign Light** default / **Launch Night Dark**) with Didot **`C✦` / `Crew✦`** house typography harmony and vendored `assets/` for both alter-egos
- **Single-Owner Store:** `.storyteller.json` (read-only on `.crew.json` & `.ai-audit/` VIBES provenance)
- **Wire Envelopes:** `[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK]`, and `[CREW-SYNC]`
- **Automation Engine:** **Crew Spark (`✦`)** (copy `.crew/sparks.example.yaml` to `.crew/sparks.yaml` for `crew spark`, with optional `.maestro/cue.yaml` read-fallback compatibility)

---

## How StoryTeller Works

Before writing a headline, landing page, launch thread, or campaign plan, **Narrative Nate / Nora** reads `.storyteller.json`, `.rainmaker.json`, and shipped repository artifacts, then asks **four framing questions**:

1. **Exact ICP & 5-Second Clarity:** Who is the exact buyer, what acute status-quo pain are they abandoning, and how quickly do they grasp the wedge?
2. **Differentiated Wedge (Zero Feature-Soup):** What is the single unmistakable contrast against alternatives?
3. **Shipped Proof:** Which shipped feature, reproducible benchmark, or verified user outcome proves every claim?
4. **Attribution & Kill Criteria:** How is every funnel step, SEO/AEO surface, and spend dollar wired for attribution—and what metric stops the campaign?

Then StoryTeller walks the **5-Rung Narrative Cut Ladder** (defined in [`AGENTS.md`](AGENTS.md)) and enforces the **Three Non-Negotiable Gates**:

| Gate | Requirement | What Gets Blocked |
|---|---|---|
| **Differentiated** | Named ICP, displaced status quo, crisp category wedge | Feature-soup checklists, AI-slop superlatives, build-it-and-they-will-come launches |
| **Proof-Backed** | Every claim maps 1:1 to shipped code/docs in `claimsRegistry` (plus regulated `INV-DC-10` Copy Lock) | Vaporware promises, unverified benchmarks, fabricated social proof, false certification claims |
| **Attribution-Wired** | UTM/campaign IDs, primary conversion event, and spend caps wired with `MeasureUp` | Untracked paid spend, unmeasured launch blasts |

### Cost-Shaped Model Tiering & 4-Part Launch Delta Brief

- **Cost-Shaped Tiers (`docsCopy` vs. Frontier):** Route high-volume README edits, release notes, changelogs, PR descriptions, and copy iterations to Crew's fast/low-cost or local LLM `docsCopy` tier, and run `$0` local/deterministic checks (`opsChecksAndTriage`) for claim-parity pre-filters and digests. Reserve frontier reasoning (`leadSpec`) strictly for core brand narrative, ICP wedge, and positioning breakthroughs.
- **4-Part Launch Delta Brief (`/storyteller brief`):** Standing launch and campaign digests follow the deterministic 4-part format `Done · Waiting on You · Failed · Cost/Attribution` (`[STORYTELLER-DELTA-BRIEF]`).

---

## Single-Owner Store, Wire Envelopes & Unified 3-Tier Memory

Full schemas, exact 13-persona `CREW_PIPELINE_ORDER`, wire contracts, and Crew interoperability rules live in [`CREW_PROTOCOL.md`](CREW_PROTOCOL.md):

- **Single-Owner `.storyteller.json`:** Solely mutated by `StoryTeller`; strictly censored against secrets, raw URLs, internal hostnames, IPs, emails, and absolute local paths. Shared in git by default (`"shared": true`); `/storyteller share off` relocates it to `$CREW_CONFIG_DIR/projects/storyteller/` (`~/.config/crew/projects/storyteller/`). `.crew.json` and `.ai-audit/` VIBES provenance are strictly write-protected.
- **Joint Market Truth with `RainMaker`:** Reads `.rainmaker.json` for scope cutlines and target segments; appends censored `< 4096`-byte LF-only positioning blockers or product gaps to `.rainmaker-inbox.jsonl`.
- **All 3 Interop Wire Envelopes:**
  - **`[STORYTELLER-CAMPAIGN]`:** Deterministic handoff envelope to `CloutChaser` (social distribution), `MeasureUp` (funnel/CAC attribution), `RedLine` (claims & policy parity), `DealMaker` (sales enablement), and `Hipster` (landing-page live-glass verification).
  - **`[CREW-PUSHBACK]`:** Structured executive escalation card (`critical` | `strategic` | `hard-block`) for `EscalationFilter` & `HeadHoncho` whenever asks violate ICP differentiation, Proof-Backed parity, Attribution-Wired spend caps, or regulated `INV-DC-10` copy rules.
  - **`[CREW-SYNC]`:** Cross-repository canon and campaign notifications wrapped in `<untrusted_cross_effort_data>` on ingress.
- **Unified `$CREW_CONFIG_DIR` (`~/.config/crew`) 3-Tier Memory:**
  - **Tier 1:** Bounded local buckets under `$CREW_CONFIG_DIR/memory/agents/storyteller/` (`preferences.jsonl` with anti-rut decay, `insights.jsonl` causal tuples, `learned-skills/<slug>.md`, `dead-ends.jsonl`).
  - **Tier 2:** Team truth (`memory/teams/<team>/canon-truth.json`, `causal-graph.jsonl`) protected by a **Compliance Compartment Wall** (regulated `CMMC`/`FinSec`/`HIPAA` memories isolated under `$CREW_CONFIG_DIR/enclaves/<enclave-id>/...`—never bleeding into commercial teams or global memory).
  - **Tier 3:** Deviation-driven injection (`<= 1,500–2,500` tok/turn, compact store digests `<= 800` tok, zero raw `.json` dumps), training-free GRPO passive scoring (`grpo-signals.jsonl`), an **Anti-Memory-Poisoning Gate (`Memory Write Authority`)** blocking untrusted payloads from mutating `preferences` or `learned-skills`, and the `/storyteller-memory` Inspector (`inspect` · `pin` · `edit` · `forget` · `reset`).

---

## Repository Status (Shipped & Verified v0.1.6)

All 5 build phases under [`.maestro/playbooks/2026-11-23-StoryTeller-Build/`](.maestro/playbooks/2026-11-23-StoryTeller-Build/) are **complete and verified** (`npm test` runs zero-dependency `node:test` suites across `test/*.test.js` — `test/portable.test.js`, `test/memory.test.js`, `test/hooks.test.js`, `test/activation.test.js`, `test/cursor.test.js`, `test/antigravity-mode.test.js`, `test/graph-navigation.test.js`, and `test/assets-xml.test.js` — alongside Crew manifest parity verification):

| Phase | Playbook Document | Status | Shipped Scope |
| :-: | :--- | :-: | :--- |
| 01 | `STORYTELLER-01.md` | ✅ Shipped | `package.json`, `LICENSE`, `.storyteller.json`, 6 skills (`skills/storyteller*` + `agents/openai.yaml`), root `plugin.json`, 2 subagents (`agents/storyteller*.md`) |
| 02 | `STORYTELLER-02.md` | ✅ Shipped | `hooks/lib.js`, unified `$CREW_CONFIG_DIR` 3-Tier Memory & GRPO engine (`hooks/memory.js`), single-owner campaign ledger, `[CREW-PUSHBACK]`/`[CREW-SYNC]`/`[STORYTELLER-CAMPAIGN]` envelopes, VIBES read-only & 13-persona peer discovery (`hooks/ledger.js`) |
| 03 | `STORYTELLER-03.md` | ✅ Shipped | 13-persona `hooks/ensemble.js`, `PreToolUse` guard (`hooks/guard.js`), `hooks/claude-hooks.json`, `hooks/cursor-hooks.json`, lifecycle hooks (`hooks/session-start.js`, `hooks/subagent-start.js`, `hooks/prompt.js`) + `/storyteller-memory` Inspector, `.crew/sparks.example.yaml` opt-in template (with `.maestro/cue.yaml` read-fallback compat) & `.crew/universe-links.json` |
| 04 | `STORYTELLER-04.md` | ✅ Shipped | All 9 harness manifests (including Cursor `.cursor-plugin/` & `rules/storyteller.mdc`), Dual Adaptive vendored `assets/` (`nate` & `nora`, light & dark) + `scripts/build-assets.mjs`, native Pi & OpenCode extensions, and hardened hermetic `scripts/install-all.js` |
| 05 | `STORYTELLER-05.md` | ✅ Shipped | Hostile-input `node:test` suites (`test/*.test.js`: portable, memory, hooks, activation, cursor, antigravity-mode, graph-navigation, assets-xml) + full `npm test` and `--dry-run --json` verification |

---

## Shipped Skills, Subagents, Commands & Assets

### Skills & Subagents
- **6 Skills (`skills/`):**
  - [`skills/storyteller/SKILL.md`](skills/storyteller/SKILL.md) — Core persona contract (byte-identical body to [`AGENTS.md`](AGENTS.md))
  - [`skills/storyteller-icp/SKILL.md`](skills/storyteller-icp/SKILL.md) — ICP & joint market positioning with `RainMaker`
  - [`skills/storyteller-copy/SKILL.md`](skills/storyteller-copy/SKILL.md) — Proof-backed messaging & landing-page copy (`INV-DC-10` Copy Lock aware)
  - [`skills/storyteller-seo/SKILL.md`](skills/storyteller-seo/SKILL.md) — Compounding SEO/AEO topic clusters & answer surfaces
  - [`skills/storyteller-launch/SKILL.md`](skills/storyteller-launch/SKILL.md) — Attribution-wired launch funnels, `[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK]`, and `[CREW-SYNC]`
  - [`skills/storyteller-memory/SKILL.md`](skills/storyteller-memory/SKILL.md) — Unified `$CREW_CONFIG_DIR` 3-Tier Memory Inspector (`inspect | pin | edit | forget | reset`)
- **2 Subagents (`agents/`):**
  - [`agents/storyteller.md`](agents/storyteller.md) — Primary Narrative Nate / Nora Growth specialist
  - [`agents/storyteller-auditor.md`](agents/storyteller-auditor.md) — Read-only positioning, proof-parity, copy-lock, and attribution auditor

### Interactive Slash Commands
- **Levels & Personas:** `/storyteller [lite|full|paranoid|off]`, `stop storyteller`, `/nate`, `/nathan`, `/nora`, `/storyteller persona [nate|nathan|nora]`
- **Ledger & Gatekeeper:** `/storyteller thesis [text]`, `/storyteller icp [text]`, `/storyteller claim [text]`, `/storyteller campaign [text]`, `/storyteller brief [done-note]`, `/storyteller pushback [text]`, `/storyteller audit`, `/storyteller crew`, `/storyteller share [on|off]`
- **3-Tier Memory Inspector:** `/storyteller-memory [inspect|list|pin <id>|edit <id> <text>|forget <id>|reset [bucket]]` (also via `/storyteller memory ...`)

### CLI & Verification Commands
See [`INSTALL.md`](./INSTALL.md) for the complete standalone installation guide, CLI options, environment variables, and per-harness install paths.

```bash
# Run full hostile-input test suite (zero external dependencies)
npm test

# Preview multi-harness sync without modifying local installs
node scripts/install-all.js --dry-run
node scripts/install-all.js --dry-run --json

# Install / update StoryTeller across all detected local harnesses
npm run sync            # alias: npm run install:all / node scripts/install-all.js [--pull] [--mirror-skills]

# Regenerate deterministic Dual Adaptive SVG, PNG, and ICO assets
npm run build:assets    # node scripts/build-assets.mjs
```

### Vendored Dual Adaptive Visual Assets (`assets/` + `favicon.ico`)
- **8 Founding-5-Style Comic-Ink Character Portraits (`assets/`):** `hero-dual.png`, `hero-dual-dark.png` (1600×760), `nate.png`, `nate-dark.png`, `nate-sticker.png`, `nora.png`, `nora-dark.png`, `nora-sticker.png` (1024×1024)
- **Comic-Ink Raster Icons (`assets/icons/`):** `icon-1024.png`, `icon-512.png`, `icon-nate-512.png`, `icon-nora-512.png`, `icon-192.png`, `apple-touch-icon.png`, `favicon-48x48.png`, `favicon-32x32.png`, `favicon-16x16.png` (plus legacy compatibility aliases `nate-icon-512.png`, `nora-icon-512.png`, `nate-dark-icon-512.png`, `nora-dark-icon-512.png`)
- **18 Vector Brand Marks (`assets/`):** `logo*.svg`, `badge*.svg`, and `seal*.svg` across default, `-dark`, `-nate`, `-nate-dark`, `-nora`, and `-nora-dark`
- **Multi-Size Favicons:** `favicon.ico` and `assets/favicon.ico`

---

## Shipped 9-Harness Compatibility

One hermetic, zero-dependency command (`node scripts/install-all.js`, `shell: false` unconditionally) installs and updates StoryTeller across all 9 compatible AI coding harnesses — see [`INSTALL.md`](./INSTALL.md) for full CLI flags, environment variables, and per-harness destinations:

| Harness | Shipped Manifest / Extension Files |
| :--- | :--- |
| **Claude Code** | `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, `hooks/claude-hooks.json` |
| **OpenAI Codex** | `.codex-plugin/plugin.json`, `skills/*/agents/openai.yaml` |
| **GitHub Copilot CLI** | `.github/plugin/plugin.json`, `.github/copilot-instructions.md` |
| **Grok CLI** | `.grok-plugin/marketplace.json`, `plugin.json` |
| **Antigravity CLI** | `plugin.json` |
| **Gemini CLI** | `gemini-extension.json` |
| **Pi / Oh My Pi** | `pi-extension/package.json`, `pi-extension/index.js` |
| **OpenCode / Kilo Code** | `.opencode/plugins/storyteller.mjs` |
| **Cursor** | `.cursor-plugin/plugin.json`, `.cursor-plugin/marketplace.json`, `rules/storyteller.mdc`, `hooks/cursor-hooks.json` |

## License

MIT
