# StoryTeller (`Narrative Nate`) — Technical Specification

> **Proof-Backed & Attribution-Wired Launch Invariant:** StoryTeller (**Narrative Nate**, default; switchable alter-ego: **Narrative Nora**, `v0.2.4`) crafts differentiated ICP positioning, proof-backed narratives, compounding SEO/AEO surfaces, and attribution-wired launch funnels in direct partnership with `RainMaker` (`Value Val`). StoryTeller **never** publishes unverified vaporware claims, approves untracked paid spend, or asserts formal regulatory certifications inside regulated enclaves (enforcing *"Control Readiness & Pre-Assessment Evidence"* under `INV-DC-10`).

---

## 1. Locked Persona Identity & Shared Pitch

| Attribute | Locked Value |
| :--- | :--- |
| **Handle / Repository** | `StoryTeller` (`v0.2.4`, `openasocket/StoryTeller`); slash commands (`/`, `@`, `$` prefixes): `/storyteller`, `/nate`, `/nathan`, `/nora`, `/storyteller-memory`, `/crew`, plus `stop storyteller` |
| **Primary Persona & Alter-Ego** | **Narrative Nate** (`nate`, default; alias `nathan`) · switchable alter-ego: **Narrative Nora** (`nora`) |
| **Role & Squad** | **Growth Squad** — Strategic Marketing & Positioning (ICP wedges, proof-backed copy, SEO/AEO clusters, attribution-wired launches) |
| **Visual Theme Posture** | Dual Adaptive — **Editorial Campaign Light** *(default)* / **Launch Night Dark**, harmonized under the Crew Universe Didot `C✦` / `Crew✦` house typography |
| **3 Non-Negotiable Gates** | `Differentiated · Proof-Backed · Attribution-Wired` |
| **Single-Owner Store** | `.storyteller.json` *(sole writer: StoryTeller)* |
| **Unified 3-Tier Memory Root** | `$CREW_CONFIG_DIR` *(fallback chain: `CREW_CONFIG_DIR` > `$XDG_CONFIG_HOME/crew` > `~/.config/crew`)* |
| **Canonical Wire Envelopes** | `[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK]`, `[CREW-SYNC]` |
| **Shared Intake Queue** | `.rainmaker-inbox.jsonl` *(append-only `< 4096`B UTF-8, LF-only; drained solely by RainMaker)* |
| **Automation Engine** | **Crew Spark (`✦`)** (`.crew/sparks.example.yaml` opt-in template copied to `.crew/sparks.yaml`, `crew spark`, optional `.maestro/cue.yaml` read-fallback) |
| **Standalone Activation & Rigor Levels** | **Silent standby by default** (`hooks/activation.js`: `0` bytes on `SessionStart`, ordinary prompts, generic subagents, and `PreToolUse` guard until explicitly activated); active rigor levels: `lite`, `full` *(active default)*, `paranoid` *(alias: `ultra`)*, `off` |

**Shared Pitch (aligned across `package.json`, all 9 harness manifests, and `README.md`):**

```text
Strategic marketing, differentiated positioning, proof-backed narratives, and attribution-wired launch funnels for the Crew Universe Growth Squad.
```

---

## 2. Complete Target Repository Layout

```text
StoryTeller/
├── AGENTS.md                           # Core persona ruleset (<= 110 lines, byte-identical to skills/storyteller/SKILL.md body)
├── CREW_PROTOCOL.md                    # 13-persona & §4.5 dynamic interop, wire envelopes, 3-tier memory & Crew Spark contract
├── INSTALL.md                          # Cross-platform 9-harness installation, Antigravity 1x/4x & tooling guide
├── LICENSE                             # GNU AGPL-3.0-only License
├── README.md                           # Product overview, 3 Gates, skills, commands, vendored assets & 9-harness install guide
├── SPEC.md                             # This technical specification
├── package.json                        # Zero-dependency Node >=18 manifest (v0.2.4), bin: storyteller-sync, pi entry
├── crew-persona.json                   # §4.5 self-describing persona manifest (priority 80, installerTargets for 9 harnesses)
├── plugin.json                         # Antigravity CLI & Grok CLI root manifest (skills: "./skills", agents: "./agents", NO hooks key)
├── gemini-extension.json               # Gemini CLI manifest (contextFileName: "AGENTS.md")
├── .storyteller.json                   # Sanitized single-owner positioning & campaign ledger (shared: true by default)
├── .gitignore                          # Excludes local scratch, logs, node_modules, /.crew/graph.json, /.propellerhead-graph/, /rustygraphify-out/, .sloptimize/, env files
├── favicon.ico                         # Multi-resolution 6-frame (16/32/48/64/128/256) ICO brand mark
├── .claude-plugin/
│   ├── plugin.json                     # Claude Code manifest (hooks: ["./hooks/claude-hooks.json"])
│   └── marketplace.json                # Claude Code marketplace catalog
├── .codex-plugin/
│   └── plugin.json                     # OpenAI Codex manifest (name, version, description, skills: "./skills/" — NO hooks key)
├── .cursor-plugin/
│   ├── plugin.json                     # Cursor manifest (rules: "./rules", skills: "./skills", agents: "./agents", hooks: "./hooks/cursor-hooks.json")
│   └── marketplace.json                # Cursor plugin marketplace catalog
├── .crew/
│   ├── sparks.example.yaml             # Opt-in Crew Spark (✦) starter automation template (never commit active .crew/sparks.yaml)
│   └── universe-links.json             # Repo-safe Crew Universe topology manifest (zero secrets/URLs/local paths/UUIDs)
├── .github/
│   ├── copilot-instructions.md         # GitHub Copilot adapter pointing to AGENTS.md & skills/
│   ├── plugin/
│   │   └── plugin.json                 # GitHub Copilot CLI manifest (skills: "skills/", NO hooks key)
│   └── workflows/
│       └── ci.yml                      # CI workflow running zero-dependency Node test suite
├── .grok-plugin/
│   └── marketplace.json                # Grok CLI marketplace manifest (source: "./")
├── .opencode/
│   └── plugins/
│       └── storyteller.mjs             # OpenCode / Kilo Code native ESM adapter (setup + server)
├── pi-extension/
│   ├── package.json                    # { "type": "module" }
│   └── index.js                        # Pi / Oh My Pi native ESM extension (commands, status strip, context hooks)
├── rules/
│   └── storyteller.mdc                 # Cursor agent rule (alwaysApply: false, standby-aware)
├── lib/
│   ├── auto-update.js                  # Solo-mode daily (24h) auto-updater (CrewFlashMob deferral, atomic 0o600 state, wx lockfile, HTTPS/git safety)
│   └── fs-safe.js                      # Shared fail-closed symlink checks, bounded reads, O_EXCL|O_NOFOLLOW atomic writes & CREW_CONFIG_DIR resolver
├── agents/
│   ├── storyteller.md                  # Primary Narrative Nate (alter-ego: Narrative Nora) Growth subagent (maxTurns: 500)
│   └── storyteller-auditor.md          # Read-only positioning, proof-parity, copy-lock & attribution auditor subagent (maxTurns: 500)
├── skills/                             # NO skills/plugin.json (test-enforced; Antigravity uses root plugin.json)
│   ├── storyteller/
│   │   ├── SKILL.md                    # Core skill (body byte-identical to AGENTS.md, <= 110 lines)
│   │   └── agents/openai.yaml          # Codex/OpenAI skill UI metadata
│   ├── storyteller-icp/
│   │   ├── SKILL.md                    # ICP & joint market positioning with RainMaker
│   │   └── agents/openai.yaml          # Codex/OpenAI skill UI metadata
│   ├── storyteller-copy/
│   │   ├── SKILL.md                    # Proof-backed messaging & landing-page copy (INV-DC-10 Copy Lock aware)
│   │   └── agents/openai.yaml          # Codex/OpenAI skill UI metadata
│   ├── storyteller-seo/
│   │   ├── SKILL.md                    # Compounding SEO/AEO topic clusters & answer surfaces
│   │   └── agents/openai.yaml          # Codex/OpenAI skill UI metadata
│   ├── storyteller-launch/
│   │   ├── SKILL.md                    # Attribution-wired launch funnels & wire envelopes
│   │   └── agents/openai.yaml          # Codex/OpenAI skill UI metadata
│   └── storyteller-memory/
│       ├── SKILL.md                    # Unified $CREW_CONFIG_DIR 3-Tier Memory inspector
│       └── agents/openai.yaml          # Codex/OpenAI skill UI metadata
├── hooks/                              # NO hooks/hooks.json (test-enforced)
│   ├── claude-hooks.json               # Claude Code SessionStart, SubagentStart, UserPromptSubmit, PreToolUse wiring
│   ├── cursor-hooks.json               # Cursor v1 hooks wiring (sessionStart, subagentStart, beforeSubmitPrompt, preToolUse)
│   ├── cursor-adapter.js               # Cursor <-> native hook bridge (shell: false; exits 2 on PreToolUse deny)
│   ├── activation.js                   # Standalone silent-standby, one-shot, /storyteller on, /crew on & env activation coordinator
│   ├── tooling.js                      # Pure-fs/PATH tri-state SlopTimize (st) & CrewGraph (crew-graph) probe + Option A ownership handoff (< 1ms, zero host paths)
│   ├── lib.js                          # Shared config, levels, personas, session state, stdin/stdout helpers, rules()
│   ├── ensemble.js                     # 13-persona fallback + §4.5 dynamic registry, Layer 2 detectHarness(env), leader election & footer adaptation
│   ├── ledger.js                       # Single-owner .storyteller.json, RT-GATE-01 multi-view censorship, inbox, wire & delta-brief builders
│   ├── memory.js                       # Canonical $CREW_CONFIG_DIR 3-Tier Memory, Compartment Wall, anti-poisoning & GRPO
│   ├── guard.js                        # PreToolUse guard (fail-closed .ai-audit/, .crew.json, EL-01/EL-04, RT-GATE-01, sibling stores, launch gates)
│   ├── prompt.js                       # UserPromptSubmit command router (/storyteller, /nate, /nathan, /nora, /storyteller-memory, /crew)
│   ├── session-start.js                # SessionStart silent-standby-gated rules + TOOLING + compact digest + memory (<= 1,100 tok empty when active)
│   └── subagent-start.js               # SubagentStart silent-standby-gated rules + TOOLING + compact digest + memory propagator
├── scripts/
│   ├── build-assets.mjs                # Pure Node zero-dependency Dual Adaptive visual asset generator
│   ├── antigravity-mode.js             # Reversible Antigravity 1x skills (default) <-> 4x agents mode switcher & GEMINI.md rule manager
│   ├── cursor-sync.js                  # Cross-platform Cursor plugin/rules/agents/hooks.json sync & duplicate-skill pruner
│   ├── codex-config.js                 # Hardened Codex legacy multi_agent -> agents.enabled migration via codex app-server JSON-RPC
│   └── install-all.js                  # Hermetic RT-GATE-10 cross-platform 9-harness installer, registry publisher & cache pruner
├── assets/                             # Vendored Dual Adaptive SVGs, PNG icons/hero art (nate & nora, light & dark) & favicon.ico
└── test/                               # 8 test suites (75 tests total, zero external dependencies)
    ├── activation.test.js              # Standalone silent-standby default, one-shot, /crew on|off, subagent gating & env opt-in tests
    ├── antigravity-mode.test.js        # Antigravity 1x skills vs 4x agents manifest stripping, agents.disabled toggle & symlink safety tests
    ├── assets-xml.test.js              # Vendored Dual Adaptive SVG/XML hygiene & structure tests
    ├── cursor.test.js                  # Cursor manifest, rule, adapter (exit 2 deny), cursor-sync & hooks.json merge tests
    ├── graph-navigation.test.js        # Lazy-load graph-nav & SlopTimize contract, CLI flags, runtime probe & zero-host-path tests
    ├── hooks.test.js                   # Ensemble, §4.5 registry, hostile guard (EL-01/EL-04/RT-GATE vectors), ledger, prompt & token-budget tests
    ├── memory.test.js                  # $CREW_CONFIG_DIR 3-Tier Memory, Compartment Wall, anti-poisoning, GRPO & cap tests
    └── portable.test.js                # 9-harness parity, ESM imports, assets, Crew Spark template, installer & hygiene tests
```

---

## 3. Zero-Dependency Node `>=18` Runtime, Manifest Split & 9-Harness Installer Contract

1. **Zero External Dependencies:** All hooks, memory engines, asset builders, installers, and tests run strictly on Node.js `>=18` built-in modules. No `node_modules/` installation is required.
2. **Atomic Persistence, Symlink Safety & Least-Privilege Modes (`lib/fs-safe.js`):** State files, local configs, registry descriptors, and JSON ledgers enforce ancestor/leaf/tree symlink checks (`assertNoAncestorSymlinks`, `assertNotSymlinkIfExists`, `assertNoSymlinksInTree`), bounded regular-file UTF-8 reads (`O_NOFOLLOW`), strict plain-object JSON parsing, and atomic sibling `.tmp` writes via `O_CREAT|O_EXCL|O_NOFOLLOW` + `fs.renameSync` (`0o700` directories, `0o600` files) with guaranteed `.tmp` cleanup on failure.
3. **Hardened Subprocess Execution (`RT-GATE-10`):** `scripts/install-all.js` executes every child process with `shell: false` and `scrubChildEnv` (stripping `NODE_OPTIONS`, `NODE_PATH`, `NODE_EXTRA_CA_CERTS`, `NODE_TLS_REJECT_UNAUTHORIZED`, `ELECTRON_RUN_AS_NODE`, `LD_PRELOAD`, `LD_LIBRARY_PATH`, `LD_AUDIT`, `DYLD_*`, `GIT_*` overrides, `BASH_ENV`, `ENV`, `ZDOTDIR`, and setting `GIT_CONFIG_NOSYSTEM=1`). Windows `.cmd`/`.bat` shims resolve strictly to contained `.js`/`.cjs`/`.mjs` Node entrypoints run via `process.execPath`, rejecting shell metacharacters, control characters, trailing dots/spaces, symlinks escaping the bin root, `..` traversal, and unsafe Windows script extensions (`.ps1`, `.vbs`, `.js`, `.jse`, `.wsf`, `.wsh`, `.hta`).
4. **9-Harness Installer CLI (`scripts/install-all.js`):**
   - **Supported Harnesses (9):** `claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`.
   - **Selective Targeting & Error Isolation:** `--harness <id[,id...]>` / `--harnesses <id[,id...]>` (repeatable or CSV, fail-closed on unknown/empty IDs). Each harness sync runs inside an isolated wrapper so a single harness error reports `status: "error"` without aborting sibling harnesses.
   - **Opt-In Git Pull & Skill Deduplication:** `--pull` enables guarded `git pull --ff-only origin main --tags` (`autoPull` defaults **OFF**; `--no-pull` retained for compatibility). `--mirror-skills` opts into mirroring StoryTeller skills into standalone `~/.{claude,codex,grok,cursor}/skills/` (default prunes duplicate standalone skill directories; `--no-mirror-skills` retained for compatibility).
   - **Antigravity 1x Skills / 4x Agents Mode (`scripts/antigravity-mode.js`):** `--antigravity-mode=<skills|agents>`, `--antigravity-skills` *(default `1x`)*, `--antigravity-agents` *(4x custom subagents)*, or `CREW_ANTIGRAVITY_MODE`. Default `skills` mode moves installed `agents/` → `agents.disabled/`, strips `"agents"` from installed `plugin.json` and `.cursor-plugin/plugin.json` (while keeping repo files untouched), and upserts the fenced 1x rule block in `~/.gemini/GEMINI.md`.
   - **Cursor Sync (`scripts/cursor-sync.js`) & Codex Migration (`scripts/codex-config.js`):** Cursor syncs `.cursor-plugin`, `rules/storyteller.mdc`, `agents/`, and idempotently merges `hooks/cursor-adapter.js` into `~/.cursor/hooks.json` (bridging `sessionStart`, `subagentStart`, `beforeSubmitPrompt`, `preToolUse`, exiting `2` on deny). Codex sync invokes `scripts/codex-config.js` to migrate legacy `features.multi_agent` → `agents.enabled` via `codex app-server` JSON-RPC without regex-corrupting TOML.
   - **Tooling Policy Flags:** `--sloptimize[=auto|enabled|disabled]` / `--no-sloptimize` and `--graph-nav[=auto|enabled|disabled]` / `--no-graph-nav` inherit from Crew env / `$CREW_CONFIG_DIR/registry.json` and persist atomically to `$CREW_CONFIG_DIR/personas/storyteller/config.json` (never mutating `registry.json`).
   - **§4.5 Drop-In Presence Registration:** Writes `$CREW_CONFIG_DIR/registry/personas/storyteller.json` atomically—stripping `installerTargets` for Rust `#[serde(deny_unknown_fields)]` compatibility while keeping repo `crew-persona.json` intact—and appends a `< 4096`-byte LF-only event line to `$CREW_CONFIG_DIR/registry/presence.jsonl` via `O_NOFOLLOW`.
   - **Additional Flags & Cache Hygiene:** `--dry-run` (zero disk writes), `--json`, `-h`/`--help`; prunes superseded Claude, Codex, and Grok cache versions while preserving sibling Crew plugins; validates Grok plugin IDs with `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$`.
5. **Repository Hygiene & Strict Manifest Split (Test-Enforced):**
   - Zero absolute POSIX or Windows local filesystem paths, zero secrets, and zero static UUIDs in tracked files.
   - Zero forbidden internal host tokens (`CLAUDE_PLUGIN_ROOT`, `hookSpecificOutput`, `the guard`) in `AGENTS.md` or `skills/storyteller/SKILL.md`.
   - `hooks/hooks.json` and `skills/plugin.json` MUST NOT exist.
   - Root `plugin.json` (`skills: "./skills"`, `agents: "./agents"`), `.codex-plugin/plugin.json` (`name`, `version`, `description`, `skills: "./skills/"` ONLY), and `.github/plugin/plugin.json` strictly omit `"hooks"`.
   - Only `.claude-plugin/plugin.json` (`hooks: ["./hooks/claude-hooks.json"]`) and `.cursor-plugin/plugin.json` (`hooks: "./hooks/cursor-hooks.json"`) declare hooks.
   - `.grok-plugin/marketplace.json` MUST set `plugins[0].source` to `"./"`.

---

## 4. 13-Persona `CREW_PIPELINE_ORDER`, §4.5 Dynamic Registry & Layer 2 Harness Scoping

### 4.1 Canonical 13-Persona Fallback & Leader Election
`hooks/ensemble.js` implements deterministic Ensemble Leader election across the 13 built-in Crew Universe personas (core priorities `10..130`, stepping by `10`; `storyteller = 80`) merged with any dynamically registered specialists:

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

- Only the deterministic leader (`isEnsembleLeader === true`) emits the `[13-Persona Crew Ensemble Active: ...]` (or `[Crew Ensemble Active (<N> peers): ...]` when dynamic specialists are present) banner and `Crew Peers [active]` digest, while `formatEnsembleRules` adapts `End every reply with ...` to prevent footer stacking across multiple installed plugins.

### 4.2 §4.5 Dynamic N-Persona Registry & Anti-Hijack Invariants
- `loadPersonaRegistry(env)` dynamically loads `$CREW_CONFIG_DIR/registry/personas/*.json` (alongside append-only `$CREW_CONFIG_DIR/registry/presence.jsonl`) and merges valid descriptors with the 13-persona built-in fallback, sorting deterministically by **`(pipelinePriority ASC, id ASC)`**.
- **Anti-Hijack Guards (`validatePersonaDescriptor` + `readSafeDescriptorFile`):**
  - Rejects symlinks (`lstatSync().isSymbolicLink()` + `O_NOFOLLOW`), non-regular files, and descriptors `> 32,768` bytes.
  - Rejects malformed IDs (`!/^[a-z][a-z0-9-]{1,47}$/`), reserved IDs (`crew`, `ai-audit`, `maestro`, `all`, `coordinator`), and mismatched `storeFile` (`storeFile !== '.' + id + '.json'`).
  - Rejects any descriptor containing secrets, URLs, internal hostnames, IPv4 addresses, email addresses, or absolute local paths.
  - **Priority Clamping:** Non-core / third-party specialists with `pipelinePriority < 200` are clamped to `200` so third-party personas can never hijack Ensemble leadership from core personas (`10..130`).

### 4.3 Layer 2 `detectHarness(env)` Runtime Scoping
- `detectHarness(env)` (`< 1ms`, zero filesystem reads, zero subprocesses) identifies the active harness from `CREW_HARNESS` (explicit override) or ambient harness environment variables (`CLAUDE_PLUGIN_ROOT`/`CLAUDECODE`/`CLAUDE_CODE_ENTRYPOINT`, `CODEX_THREAD_ID`/`CODEX_SANDBOX`/`CODEX_CI`, `GROK_SESSION_ID`/`GROK_WORKSPACE_ROOT`/`GROK_HOOK_EVENT`, `ANTIGRAVITY_CLI`/`ANTIGRAVITY_AGENT`/`AGY_SESSION_ID`, `CURSOR_PLUGIN_ROOT`/`CURSOR_TRACE_ID`, `COPILOT_CLI`/`GITHUB_COPILOT_CLI`, `GEMINI_CLI`/`GEMINI_EXTENSION_ROOT`, `PI_CODING_AGENT_DIR`/`OMP_SESSION_ID`, `OPENCODE_SESSION_ID`/`KILO_SESSION_ID`, `CREW_APP`/`CREW_RUN_ID`).
- `detectCrewEnsemble('storyteller', cwd, env)` scopes plugin-directory discovery to ONLY the detected harness (plus workspace-local `.<id>.json` stores and `$CREW_CONFIG_DIR/registry/personas/*.json`), falling back to all 9 harnesses only when no ambient harness is detected or its root is absent (honoring `CREW_SOLO_PERSONA=storyteller`).

---

## 5. Standalone Activation, Commands & Tri-State Tooling Probe

### 5.1 Standalone Silent-Standby Default (`hooks/activation.js`)
- **Silent Standby:** By default, StoryTeller runs in silent standby: `hooks/session-start.js`, `hooks/prompt.js` (on ordinary prompts), `hooks/subagent-start.js` (on generic/utility/sibling subagents), and `hooks/guard.js` emit `0` bytes and do not interfere until explicitly activated.
- **Activation Paths:**
  1. **One-Shot Task:** `/storyteller <prompt>` (or `@`/`$` prefix, optional rigor level prefix) activates StoryTeller + guard for that turn only and returns to standby on the next ordinary prompt.
  2. **Session Enable (Single Persona):** `/storyteller on|enable|lite|full|paranoid|ultra` (active default level: `full`; disable with `/storyteller off|disable` or `stop storyteller`).
  3. **Whole-Crew Lazy Mode:** `/crew on|enable|lite|full|paranoid` enables relevance-gated hydration across installed peers (`/crew status`, `/crew off`).
  4. **Targeted Subagent:** `SubagentStart` automatically activates for `storyteller` / `storyteller-*` subagents even when the parent session is in standby (`STORYTELLER_SUBAGENTS=0` disables).
  5. **Environment Opt-In:** `CREW_ACTIVE_PERSONA=storyteller`, `CREW_SOLO_PERSONA=storyteller`, `CREW_ENABLED=1`, `CREW_EAGER_LOAD=1`, `STORYTELLER_LEVEL=<lite|full|paranoid|ultra>`, or `STORYTELLER_AUTO_ACTIVATE=1` (`STORYTELLER_GUARD=0` disables the PreToolUse guard).

### 5.2 Slash Command & Subcommand Surface (`hooks/prompt.js`)
- Prefixes: `/`, `@`, or `$` (plus namespaced `storyteller:storyteller` and bare `stop storyteller` / `storyteller off` / `nate off` / `nathan off` / `nora off`).
- Persona & Session Commands: `/storyteller [on|enable|off|disable|status|lite|full|paranoid|ultra]`, `/storyteller <one-shot prompt>`, `/nate`, `/nathan`, `/nora`, `/crew [on|enable|off|disable|status|lite|full|paranoid]`.
- Ledger, Audit & Memory Subcommands:
  - `persona [nate|nathan|nora]`, `thesis [text]`, `icp [segment | pain | alternative]`, `claim [claim | evidence]`, `campaign [title | wedge]`
  - `brief|delta|digest [override]` (4-part Launch Delta Brief), `pushback [critical|strategic|hard-block] [text]`, `audit`, `crew`
  - `memory [inspect|list|pin <id>|edit <id> <text>|forget <id>|reset [bucket]]` (also `/storyteller-memory ...`)
  - `share [on|off]`

### 5.3 Tri-State Tooling Probe (`hooks/tooling.js`)
- Pure-fs/PATH (`< 1ms`, zero subprocesses) probe for **SlopTimize (`st`)** and **CrewGraph (`crew-graph`, `graph-nav`)** supporting tri-state modes `auto | enabled | disabled` (default `auto`). Checks `.crew/graph.json` first (with read-only legacy fallback to `.propellerhead-graph/graph.json` and `rustygraphify-out/graph.json`), locates `crew-graph` on `PATH` or user bin dirs (`$CREW_CONFIG_DIR/bin`, `~/.local/bin`, `~/.cargo/bin`) with fail-closed symlink checks, and yields graph ownership to `crew-flashmob` whenever `$CREW_CONFIG_DIR/graph-owner.json` or `.crew/graph.json` declares `"owner": "crew-flashmob"`.
- **Runtime Precedence:** `ST_DISABLED=1` (hard off for `st`) > process env (`CREW_SLOPTIMIZE_MODE`, `CREW_GRAPH_NAVIGATION_MODE`) > persisted standalone config (`$CREW_CONFIG_DIR/personas/storyteller/config.json`) > Crew registry (`$CREW_CONFIG_DIR/registry.json`) > `'auto'`.
- Emits a compact `TOOLING: st=... | graph-nav=...` directive in active `SessionStart`, `SubagentStart`, and one-shot/level-switch contexts using abstract `$CREW_SLOPTIMIZE_PROMPT` / `$CREW_GRAPH_NAVIGATION_PROMPT` references—never leaking raw host filesystem paths.

---

## 6. Single-Owner Store (`.storyteller.json`) & PreToolUse Gatekeeper (`hooks/guard.js`)

### 6.1 Single-Owner Store & Sharing Modes
- `StoryTeller` is the **sole writer** of `.storyteller.json` (storing `positioningThesis`, `icpSegments`, `claimsRegistry`, `seoAeoClusters`, `campaigns`, `enclave`, `teamSlug`, `persona`, `themePosture`, `shared`).
- Shared in git by default (`"shared": true`); `/storyteller share off` relocates the store to `$CREW_CONFIG_DIR/projects/storyteller/<repo>-<hash>.json` and adds `.storyteller.json` to `.git/info/exclude`.

### 6.2 Fail-Closed Guard, S4 Parity & Multi-View `RT-GATE-01` Censorship
When active (`hooks/activation.js`), `hooks/guard.js` enforces the following non-bypassable controls at `full` and `paranoid` levels (returning `null` at `lite`/`off` or during silent standby):

1. **Fail-Closed Immutable `.ai-audit/` Protection (`RT-GATE-08` & `EL-01` S4 Parity):** Blocks ALL file-tool mutations, Codex `apply_patch`/`patch_file` hunks, Grok/Cursor file & shell tools (`write_file`, `edit_file`, `create_file`, `search_replace`, `run_terminal_command`, `shell`, `exec_command`, `shell_command`, `terminal`), and Bash mutations/deletions targeting **any** path under `.ai-audit/` (not a filename allowlist—blocking known and arbitrary unknown files alike, defeating `..` traversal, case tricks, backslashes, trailing dots, NTFS ADS suffixes, symlink/ancestor escapes via `fs.realpathSync`, and `ln`/`ln -s` source arguments pointing into `.ai-audit/`).
2. **Read-Only `.crew.json` Control Plane Protection (`EL-01` S4 Parity):** Blocks all file-tool, `apply_patch`/`patch_file`, symlink-resolved, `ln`/`ln -s` source, and Bash mutations targeting `.crew.json`.
3. **Multi-View `RT-GATE-01` De-Obfuscation (`hooks/ledger.js` + `hooks/guard.js`):** Every store write, edit, inbox entry, and secret scan evaluates multiple bounded inspection views matching `Crew/crates/crew-core/src/guard.rs`:
   - `raw`
   - `normalized` (zero-width/bidi/Trojan-Source/tag/NUL stripping + Unicode `NFKC` + confusable slash/dot folding)
   - `json_unescaped` (iterative `\uXXXX` including UTF-16 surrogate pairs, `\xXX`, `\/`, and `\\` escape decoding up to depth 3)
   - `url_decoded` (iterative `%XX` percent-decoding up to depth 3)
   - `base64_decoded` (RFC 4648 standard `+/` and URL-safe `-_`, padded/unpadded, delimiter-split sub-tokens, MIME multi-line blocks, and nested Base64 layers—bounded to 128 candidates and 4096 decoded bytes)
   - Never echoes raw secret values in denial messages.
4. **Single-Owner & Dynamic N-Sibling Store Isolation:** Blocks worker subagents (`STORYTELLER_ROLE=worker`) and non-owner active personas from mutating `.storyteller.json`. Dynamically resolves all 12 built-in AND dynamically registered sibling stores from `$CREW_CONFIG_DIR/registry/personas/*.json` (e.g. `.cmmc-auditor.json`) and blocks ALL `Write`/`Edit`/`MultiEdit`/`apply_patch`/Bash mutations to any sibling store in **both Solo and Ensemble modes** UNLESS `CREW_ACTIVE_PERSONA` explicitly matches that store's `ownerId` (and when owned, still strictly enforces multi-view censorship).
5. **Lock-Free `.rainmaker-inbox.jsonl` Bounds:** Enforces `< 4096`-byte UTF-8 per line, strict LF-only (`\n`), multi-view censorship, and Compliance Compartment Wall isolation.
6. **Hard Compliance Compartment Wall & Regulated `INV-DC-10` Copy Lock:** Blocks regulated markers (`CUI`, `ITAR`, `HIPAA-PHI`, `PCI-PAN`, `FOUO`, `SECRET//`) from entering commercial/global stores or memory, and blocks false formal certification claims inside regulated enclaves (`cmmc`, `finsec`, `hipaa`, `regulated`).
7. **Credentials & Unsafe Shell/TLS Operations (`EL-04`, enforced at BOTH `full` AND `paranoid`):** Blocks provider secrets (`SECRETS`), generic literal credentials (`GENERIC_SECRET`, ignoring placeholders), unsafe shell patterns (`UNSAFE_SHELL`: `curl|sh`/`wget|sh`, `curl -k`/`--insecure`, `NODE_TLS_REJECT_UNAUTHORIZED=0`, `GIT_SSL_NO_VERIFY`, `git config http.sslVerify false`, `chmod 777`/`a+rwx`/`o+w`, `git commit|push --no-verify`), and unsafe TLS code patterns (`UNSAFE_CODE`: `verify=False`, `rejectUnauthorized: false`, `InsecureSkipVerify: true`, `NODE_TLS_REJECT_UNAUTHORIZED=0`, `CURLOPT_SSL_VERIFYPEER`).
8. **Paranoid & Gatekeeper Launch Gates (`paranoid` level OR `STORYTELLER_GATEKEEPER=1`):** Blocks marking `.storyteller.json` campaigns `active`/`launched` without verified `claimsRegistry` evidence (`Proof-Backed`), and blocks marking campaigns `launched` or allocating `paidSpendUsd > 0` without `attribution.wired === true`, non-empty `utmCampaign`, and non-empty `primaryEvent` (`Attribution-Wired`).

---

## 7. Unified `$CREW_CONFIG_DIR` 3-Tier Memory & Token Budgets

- **Root:** `$CREW_CONFIG_DIR` (fallback chain: `CREW_CONFIG_DIR` > `$XDG_CONFIG_HOME/crew` > `~/.config/crew`). Commercial buckets live under `memory/agents/storyteller/`, `memory/teams/<team>/`, and `memory/grpo-signals.jsonl`; regulated teams live strictly under `enclaves/<enclave-id>/`.
- **Bounded Tier 1 Caps:** `preferences.jsonl` (max 24, anti-rut exponential decay for non-pinned entries), `insights.jsonl` (max 32), `learned-skills/<slug>.md` (max 20), `dead-ends.jsonl` (max 32).
- **Anti-Memory-Poisoning Gate (`Memory Write Authority`):** Blocks untrusted XML wrappers (`<untrusted_external_human_data>`, `<untrusted_event_data>`, `<untrusted_cross_effort_data>`) and untrusted `trustTier`/`sourceTrust` from mutating `preferences.jsonl` or `learned-skills/`.
- **GRPO Passive Scoring:** Deterministic `[-10, 10]` scoring in scope-isolated `grpo-signals.jsonl`.
- **Human Inspector:** `/storyteller-memory [inspect|list|pin <id>|edit <id> <text>|forget <id>|reset [bucket]]` and `/storyteller memory ...`.
- **Strict Session Token Budgets:**
  - Standalone standby `hooks/session-start.js`: **`0` bytes** (`0` tokens) until activated.
  - Activated empty-workspace `hooks/session-start.js` output: **`<= 1,100` estimated tokens** (`bytes / 4 <= 1100`), omitting empty uninitialized/no-memory boilerplate.
  - Populated `.storyteller.json` digest: **`<= 800` tokens** (`<= 3,200` chars), never dumping raw JSON arrays.
  - Deviation-driven memory injection: **`<= 1,500` tokens** default (`6,000` chars), **`<= 2,500` tokens** hard ceiling (`10,000` chars).

---

## 8. Wire Envelopes, Cost-Shaped Tiering, 4-Part Delta Brief & Crew Spark (`✦`) Opt-In Automation

- **Wire Envelopes (`hooks/ledger.js`):** `[STORYTELLER-CAMPAIGN]`, `[CREW-PUSHBACK id=... from=storyteller severity=critical|strategic|hard-block]`, `[CREW-SYNC id=... from=storyteller to=... kind=decision|campaign|canon vv=...]`, and `[STORYTELLER-DELTA-BRIEF]` (`formatLaunchDeltaBrief`, exposed via `/storyteller brief|delta|digest`).
- **Cost-Shaped Model Tiering (`docsCopy` vs. `leadSpec` / `opsChecksAndTriage`):** Routine README edits, changelogs, release notes, PR text, and draft iterations route to Crew's fast/low-cost or local `docsCopy` tier; deterministic pre-filters and standing launch digests run at `$0` (`opsChecksAndTriage`); frontier reasoning (`leadSpec`) is reserved strictly for core brand narrative, ICP wedge, and positioning breakthroughs.
- **4-Part Launch Delta Brief:** Standing launch/campaign digests strictly follow `Done · Waiting on You · Failed · Cost/Attribution`, censored via `sanitizeText`.
- **Mandatory Git Commits, `Crew:` Trailer & Explicit Release Notes:** Every git commit MUST include a clear subject line plus a concise bulleted body (what changed + verification; never bare 1-line commits) ending with one single-line `Crew:` trailer (`Crew: StoryTeller (<short-skill>) <https://thecrewis.here/storyteller>`, `Crew: StoryTeller <https://thecrewis.here/storyteller>`, or `plan.gitTrailer` during FlashMob; skipped ONLY if `CREW_GIT_TRAILERS=0` or `"gitTrailers": false`). Every tag / GitHub Release MUST pass explicit written Markdown release notes (`gh release create vX.Y.Z --title "vX.Y.Z" --notes "..."` or `--notes-file`) covering `## What's Changed`, highlights, commits included, verification results, and a `**Full Changelog**` compare link—NEVER bare `--generate-notes` alone.
- **Crew Spark (`✦`) Opt-In Template:** Repository ships `.crew/sparks.example.yaml` (never an active committed `.crew/sparks.yaml`, test-enforced) so sample automations never auto-fire unexpectedly. Users copy `.crew/sparks.example.yaml` to `.crew/sparks.yaml` to enable `crew spark` automations; `hooks/ledger.js` `resolveSparkConfigPath` reads `.crew/sparks.yaml` first with read-only `.maestro/cue.yaml` fallback.

---

## 9. Verification & Acceptance Criteria

1. `npm test` (`node --test test/*.test.js`) passes 100% across all 8 test suites (75 tests total) with zero external dependencies, including all hostile guard regression vectors (`.ai-audit/manifest.json`, `.ai-audit/trace.json`, symlink/`ln -s` escapes, `apply_patch`, clean built-in & dynamic sibling stores, JSON `\u002f`-escaped local path in `.storyteller.json`, and Base64-encoded `ghp_...` PAT in `.storyteller.json`).
2. Standalone `hooks/session-start.js` emits `0` bytes in default standby; when activated on an empty workspace, output satisfies `Buffer.byteLength(stdout, 'utf8') / 4 <= 1100`.
3. `AGENTS.md` and `skills/storyteller/SKILL.md` body after YAML frontmatter are byte-identical and `<= 110` lines.
4. `node scripts/install-all.js --dry-run` exits `0` cleanly across all 9 harnesses without mutating disk.
5. Zero absolute POSIX or Windows local filesystem paths or hardcoded secrets in any tracked repository file.
