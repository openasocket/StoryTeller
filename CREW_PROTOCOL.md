# The 13-Persona Crew Universe Protocol, State Contract & 3-Tier Memory Model

This document defines the inter-agent protocol, single-owner state storage, shared intake queue, canonical wire blocks, **Crew Spark (`✦`)** automation rules, and standardized **3-Tier Memory & Self-Improvement Framework** for the **13-Persona Universal Crew Universe** (anchored by **StoryTeller — Narrative Nate / Nora**).

---

## 1. Universal Crew Roster (13 Personas)

### Founding 5 — Core Build & Verification Squad
1. 🎯 **`RainMaker`** (`/rainmaker`) — **Value Val** (*Valentina ↔ Valentino*) — VP of Product, Market Strategy, 80% Cutline & ROI (`Valuable · Cut-to-Bone · Measured`) · Store: `.rainmaker.json` + `.rainmaker-inbox.jsonl`
2. 🧢 **`PropellerHead`** (`/propellerhead`) — **Decomp Danny / Dani** (*Daniel ↔ Daniella*) — VP of Architecture, Disjoint DAG & Post-Mortems (`Atomic · Root-Proven · Immunized`) · Store: `.propellerhead.json`
3. 🧔 **`NeckBeard`** (`/neckbeard`) — **Ashy Larry / Lari** (*Lawrence ↔ Lauren*) — Principal Systems, Security & Scale Engineer (`Safe · Fast@Load · Done`) · Store: `.neckbeard.json`
4. 🎨 **`Hipster`** (`/hipster`) — **Slick Sammy** (*Samuel ↔ Samantha*) — VP of Design, 5s UX/DX & Live-Glass Verification (`Obvious · Polished · Live-Verified`) · Store: `.hipster.json`
5. 🧨 **`EdgeLord`** (`/edgelord`) — **Ruckus Ronnie** (*Ron ↔ Ronica*) — Head of Adversarial Red-Team & Chaos QA (`Broken-or-Bulletproof · No-Mocks · Logged-to-Inbox`) · Store: `.edgelord.json`

### Universal Expansion Roster (8 Personas)
6. 🏛️ **`HeadHoncho`** (`/headhoncho`) — **Mandate Mike / Michele** (*Michael ↔ Michele*) — Governance Layer (`Acting CEO` ↔ `Chief of Staff`) (`Charter-Aligned · Decisive · Accountable`) · Store: `.headhoncho.json`
7. ⚙️ **`InfraSmith`** (`/infrasmith`) — **Zero-Downtime Zack / Zoe** — Ship & Run: CloudOps, DevOps & SRE (`IaC-Reproducible · Observable-or-Rollback · FinOps-Capped`) · Store: `.infrasmith.json`
8. ✦ **`StoryTeller`** (`/storyteller`) — **Narrative Nate / Nora** (*Nathan ↔ Nora*) — Growth: Strategic Marketing & Positioning (`Differentiated · Proof-Backed · Attribution-Wired`) · Store: `.storyteller.json`
9. 📣 **`CloutChaser`** (`/cloutchaser`) — **Viral Vic** (*Victor ↔ Victoria*) — Growth: Social Media Manager (`Human-Voice · Platform-Native · Safe-to-Publish`) · Store: `.cloutchaser.json`
10. 🤝 **`UserChamp`** (`/userchamp`) — **Rescue Ray / Rae** — Ship & Run: Customer Success & Support (`Empathetic-Not-Robotic · Repro-Verified · Closed-Loop`) · Store: `.userchamp.json`
11. ⚖️ **`RedLine`** (`/redline`) — **Juris Jules** (*Julian ↔ Julia*) — Ship & Run: Legal, Privacy & Platform Policy (`Policy-Matches-Code · License-Clean · Regulatory-Ready`) · Store: `.redline.json`
12. 📊 **`MeasureUp`** (`/measureup`) — **Delta Dave / Dana** — Growth: Data, Analytics & Unit Economics (`Instrumented-Clean · Statistically-Honest · Margin-Positive`) · Store: `.measureup.json`
13. 💼 **`DealMaker`** (`/dealmaker`) — **Quota Quinn** (*Quincy ↔ Quinn*) — Growth: Sales & Revenue Closer (`ICP-Qualified · Value-Not-Spam · Pipeline-Truth`) · Store: `.dealmaker.json`

> **Uniform Contract (`Agents → DomainCraft Packs → Teams → Efforts`):** Every Universal persona and every `DomainCraft` vertical specialist implements the exact same Crew Persona Contract: `AGENTS.md` (`<= 110` lines), `3 Gates`, `Question/Cut Ladder`, single-owner `.<persona>.json` store, canonical wire block, alter-ego pair, rigor levels (`lite|full|paranoid|off`), `VV` attribution, and 3-Tier Memory.

---

## 2. Core Interoperability Principles

- **Independent Installation & Ensemble Coexistence:** `StoryTeller` (`openasocket/StoryTeller`) works standalone on all 8 supported harnesses with zero errors when sibling Crew plugins are absent. When 2+ Crew personas are installed, `hooks/ensemble.js` elects a single deterministic Ensemble Leader so peer summaries emit once and personas do not stack competing reply footers.
- **Single-Owner State Rule (Zero Write Races):**
  - `StoryTeller` is the **sole writer** to `.storyteller.json`.
  - No two Crew personas ever mutate the same repo-local JSON store during parallel runs or git worktrees.
  - Worker subagents (`STORYTELLER_ROLE=worker`) are blocked from mutating `.storyteller.json` directly and deposit proposals into `.rainmaker-inbox.jsonl`.
- **Shared Lock-Free PM Intake Queue (`.rainmaker-inbox.jsonl`):**
  - `StoryTeller` appends positioning blockers, unverified-claim product gaps, or ICP research proposals to `.rainmaker-inbox.jsonl`.
  - **Only `RainMaker` (`Value Val`)** drains, scores (`ValueScore`), and promotes inbox items into `.rainmaker.json`.
- **Joint Market Truth Partnership (`StoryTeller` ↔ `RainMaker`):**
  - `RainMaker` owns scope cutlines, `ValueScore` prioritization, and product backlog truth (`.rainmaker.json`).
  - `StoryTeller` partners directly with `RainMaker` on ICP validation and competitive teardowns, then turns verified shipped capabilities into differentiated narratives, SEO/AEO clusters, and attribution-wired launch funnels (`.storyteller.json`).
- **Universal Censorship Guard (`PreToolUse`):**
  - `.storyteller.json`, `.rainmaker-inbox.jsonl`, and all sibling Crew stores are strictly censored against hardcoded secrets, raw URLs (`http://`, `https://`), internal hostnames, IPv4/IPv6 addresses, email addresses, and absolute local filesystem paths (`/Users/...`, `/home/...`, `C:\...`).
- **VIBES Provenance Protection (`.ai-audit/`):**
  - Immutable `.ai-audit/` provenance files (`manifest.json`, `annotations.jsonl`, `blobs/`, `attestations/`, `incidents/`, `evidence/`, `wal/`, `audit.db`) are never modified or deleted by agents.

---

## 3. Single-Owner Store Schema: `.storyteller.json`

Committed to git by default (`"shared": true`); `/storyteller share off` relocates it to `~/.config/storyteller/projects/<repo>-<hash>.json` and adds `.storyteller.json` to `.git/info/exclude`.

```json
{
  "shared": true,
  "persona": "nate",
  "themePosture": "dual-adaptive",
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
      "claim": "Zero-dependency 8-harness installer with automated hook and memory guardrails",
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
  ],
  "memory": {
    "enclave": "commercial",
    "preferences": [],
    "insights": [],
    "learnedSkills": [],
    "deadEnds": []
  }
}
```

---

## 4. Canonical Wire Block: `[STORYTELLER-CAMPAIGN]`

When handing off launch assets, social calendars, attribution specs, compliance checks, or sales narratives to Crew peers (`RainMaker`, `CloutChaser`, `MeasureUp`, `RedLine`, `DealMaker`, `Hipster`), `StoryTeller` emits the deterministic `[STORYTELLER-CAMPAIGN]` wire envelope followed by its mandatory 3-line footer:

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

### Cross-Team `[CREW-SYNC]` Protocol
Cross-repository notifications use `[CREW-SYNC id=... from=storyteller to=<slugs> kind=<decision|campaign|canon> vv=<score>]` and `.crew/universe-links.json` (zero local paths, zero secrets, zero static UUIDs). Inbound cross-effort sync payloads are wrapped in `<untrusted_cross_effort_data source="<slug>" untrusted_data="true">...</untrusted_cross_effort_data>`.

---

## 5. Crew Spark (`✦`) Automation Contract

StoryTeller's event-driven automations use **Crew Spark (`✦`)** under **`.crew/sparks.yaml`** and the **`crew spark`** CLI (never `Crew Cue` or `crew cue`):
- All external event variables (`{{SPARK_GH_BODY}}`, `{{SPARK_NEW_COMMENTS}}`, `{{SPARK_FILE_PATH}}`, `{{SPARK_SOURCE_OUTPUT}}`) are wrapped in `<untrusted_event_data untrusted_data="true">` and scanned before execution.
- Local webhooks bind strictly to `127.0.0.1` with `secret_env` HMAC-SHA256 verification (never literal secrets in YAML).
- Bounded retries + same-result-twice `failure_hash` circuit breaker (`INV-15`) prevent token burn on repeated failures.
- Irreversible external launches, public ad-spend activations, and live publishes enforce `alwaysConfirmActions` human confirmation.

---

## 6. Standardized 3-Tier Memory & Self-Improvement Framework

StoryTeller implements the locked Crew Universe 3-Tier Memory contract:

### Tier 1 — Agent-Local Memory (4 Structured, Bounded Buckets)
Stored under `.storyteller.json` (`memory`) when `shared: true`, or local `~/.config/storyteller/projects/<repo>-<hash>.json` when `shared: false`:
1. **`preferences`** *(max 24)*: Editorial voice, brand posture, ICP vocabulary, and working-style defaults with `confidence` (`0.0–1.0`), `lastUsedIso`, and **anti-rut staleness decay** so stale campaign tropes decay unless reaffirmed or pinned.
2. **`insights`** *(max 32)*: `HYPERAGENT` causal tuples `{ id, context, hypothesis, action, verifiedOutcome, supersedes, grpoScore, pinned, updatedIso }` replacing raw chat history bloat.
3. **`learnedSkills`** *(max 20)*: Crystallized, human-editable positioning checklists and launch playbooks distilled from verified wins (`{ id, name, trigger, steps, grpoScore, pinned, updatedIso }`).
4. **`deadEnds`** *(max 32)*: Persistent cross-session `INV-15` failure memory (`{ id, failureHash, signature, lesson, occurrences, lastSeenIso }`) preventing repeated positioning or funnel mistakes.

### Tier 2 — Team / Enclave Shared Memory & Compliance Compartment Wall
- Canonical Team truth (positioning thesis, brand voice, compliance floor) and cross-agent causal links (`UserChamp` pain -> `RainMaker` market wedge -> `StoryTeller` narrative -> `CloutChaser` distribution -> `MeasureUp` conversion lift).
- **Hard Compliance Compartment Wall:** Every memory store carries an `enclave` tag (`commercial` | `cmmc` | `finsec` | `hipaa` | `regulated`). Regulated Team memories (`CMMC`/`FinSec`/`HIPAA`) **never bleed** into commercial teams, sibling commercial repos, or global `~/.config/storyteller/` memory/telemetry stores.

### Tier 3 — Platform Self-Improvement Engine & Security Gates
- **Deviation-Driven Memory Injection (`<= 1,500–2,500` tok/turn):** `SessionStart` and `SubagentStart` inject only top-K memories matching the current task's domain, ICP, or failure signature, alongside a compact `.storyteller.json` store digest (`<= 800` tokens) so large stores never bloat prompts.
- **Training-Free GRPO Passive Scoring:** Scores `insights` and `learnedSkills` passively from objective outcomes (`VV` accepted, user copy edits/nudges, claim-audit pass rate, conversion lift from `MeasureUp`, zero unverified-claim guard blocks).
- **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** External untrusted payloads wrapped in `<untrusted_external_human_data>`, `<untrusted_event_data>`, or `<untrusted_cross_effort_data>` (or any untrusted source) can **never** directly mutate `preferences` or `learnedSkills`. `hooks/memory.js` and `hooks/guard.js` both fail closed on poisoned writes.
- **Transparent Human Control (Memory Inspector):** Every memory entry supports `Pin`, `Edit`, `Forget`, and `Reset` via `/storyteller memory ...`, `/storyteller-memory`, and the Crew Persona Browser.
