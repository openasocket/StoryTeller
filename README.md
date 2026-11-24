# StoryTeller — Narrative Nate / Nora (Nathan ↔ Nora)

> **Strategic Marketing & Positioning for the Crew Universe Growth Squad.**
> *Differentiated · Proof-Backed · Attribution-Wired*

[![Gates: Differentiated · Proof-Backed · Attribution-Wired](https://img.shields.io/badge/gates-Differentiated%20%C2%B7%20Proof--Backed%20%C2%B7%20Attribution--Wired-b45309?style=flat-square&labelColor=111827)](AGENTS.md)
[![Squad: Growth](https://img.shields.io/badge/squad-Growth%20%C2%B7%20Strategic%20Marketing%20%26%20Positioning-1d4ed8?style=flat-square&labelColor=111827)](CREW_PROTOCOL.md)
[![Theme: Dual Adaptive](https://img.shields.io/badge/theme-Editorial%20Campaign%20Light%20%2F%20Launch%20Night%20Dark-4338ca?style=flat-square&labelColor=111827)](CREW_PROTOCOL.md)
[![Automation: Crew Spark](https://img.shields.io/badge/automation-Crew%20Spark%20%E2%9C%A6-d97706?style=flat-square&labelColor=111827)](CREW_PROTOCOL.md)
[![Memory: 3-Tier Unified](https://img.shields.io/badge/memory-3--Tier%20%C2%B7%20Compartment%20Wall%20%C2%B7%20Anti--Poisoning-0f766e?style=flat-square&labelColor=111827)](CREW_PROTOCOL.md)

**StoryTeller** puts **Narrative Nate / Nora** (*Nathan ↔ Nora*) inside all 8 supported AI coding and product harnesses as your Strategic Marketing & Positioning lead. StoryTeller partners directly with **Value Val (`RainMaker`)** on market truth and pushes back relentlessly on **build-it-and-they-will-come launches**, **feature-soup copy without a clear ICP**, **unverified marketing claims that outrun shipped code**, and **untracked paid spend**.

- **Handle / Slash Command:** `StoryTeller` (`/storyteller`, `/nate`, `/nora`, `/storyteller-memory`)
- **Alter-Ego Pair:** **Narrative Nate** (Nathan) ↔ **Narrative Nora** (Nora)
- **Visual Theme Posture:** Dual Adaptive (**Editorial Campaign Light** default / **Launch Night Dark**) with Didot **`C✦` / `Crew✦`** house typography harmony and vendored `assets/` for both alter-egos
- **Single-Owner Store:** `.storyteller.json` (read-only on `.crew.json` & `.ai-audit/` VIBES provenance)
- **Wire Envelopes:** `[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK]`, and `[CREW-SYNC]`
- **Automation Engine:** **Crew Spark (`✦`)** (`.crew/sparks.yaml`, `crew spark`, with optional `.maestro/cue.yaml` read-fallback compatibility)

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

## Repository Status & Build Playbook

This repository has completed **Crew Universe Bootstrap & Interop Audit** (`AGENTS.md`, `CREW_PROTOCOL.md`, `README.md`, `.gitignore`) and includes a hardened, self-contained 5-phase Auto Run build playbook under [`.maestro/playbooks/2026-11-23-StoryTeller-Build/`](.maestro/playbooks/2026-11-23-StoryTeller-Build/) to build the complete 8-harness plugin:

| Phase | Playbook Document | Scope |
| :-: | :--- | :--- |
| 01 | `STORYTELLER-01.md` | `package.json`, `LICENSE`, `.storyteller.json`, 6 skills (`skills/storyteller*`), `skills/plugin.json`, 2 subagents (`agents/storyteller*.md`) |
| 02 | `STORYTELLER-02.md` | `hooks/lib.js`, unified `$CREW_CONFIG_DIR` 3-Tier Memory & GRPO engine (`hooks/memory.js`), single-owner campaign ledger, `[CREW-PUSHBACK]`/`[CREW-SYNC]`/`[STORYTELLER-CAMPAIGN]` envelopes, VIBES read-only & 13-persona peer discovery (`hooks/ledger.js`) |
| 03 | `STORYTELLER-03.md` | 13-persona `hooks/ensemble.js`, `PreToolUse` guard (`hooks/guard.js`), `hooks/claude-hooks.json`, lifecycle hooks + `/storyteller-memory` Inspector, `.crew/sparks.yaml` (with `.maestro/cue.yaml` read-fallback compat) & `.crew/universe-links.json` |
| 04 | `STORYTELLER-04.md` | All 8 harness manifests, Dual Adaptive vendored `assets/` (`nate` & `nora`, light & dark) + `scripts/build-assets.mjs`, native Pi & OpenCode extensions, and hardened hermetic `scripts/install-all.js` |
| 05 | `STORYTELLER-05.md` | Hostile-input guard, `.crew.json`/VIBES protection, `[CREW-PUSHBACK]`, `$CREW_CONFIG_DIR` memory-poisoning, compartment-wall, token-budget, shim/TOML/cache-pruning, and 8-harness portability test suites (`test/*.test.js`) + full `npm test` verification |

---

## Target 8-Harness Compatibility

Once the build playbook completes, one hermetic command installs and updates StoryTeller across every detected local AI harness (`Claude Code`, `OpenAI Codex`, `GitHub Copilot CLI`, `Grok CLI`, `Antigravity CLI`, `Gemini CLI`, `Pi / Oh My Pi`, `OpenCode / Kilo Code`):

```bash
node scripts/install-all.js
# preview without changes:
node scripts/install-all.js --dry-run
```

## License

MIT
