# Installing StoryTeller (Standalone)

StoryTeller (**Narrative Nate**, default; switchable alter-ego: **Narrative Nora**) installs across all **9 supported AI coding harnesses** with a single hermetic, zero-dependency Node.js installer—no build step, no external npm dependencies, and `shell: false` unconditionally.

## Prerequisites

- **Node.js `>= 18`** (zero external runtime dependencies)
- At least one supported harness binary on `PATH` (`claude`, `codex`, `copilot`, `grok`, `agy` or `antigravity`, `gemini`, `pi` or `omp`, `opencode` or `kilo`, `cursor` or `cursor-agent`) or its existing harness configuration directory
- Optional: `git` on `PATH` (only required for opt-in `--pull` updates and recording `gitCommitSha` metadata)

## One-Command Multi-Harness Install

Run any of the following from the repository root:

```bash
node scripts/install-all.js
# or
npm run sync
# or
npm run install:all
```

*(StoryTeller has `"private": true` and is not published to npm; `storyteller-sync` is available locally only after running `npm link` from the repository root.)*

Common workflows:

```bash
# Preview detected harnesses, registry validation, and tooling policy without writing files
node scripts/install-all.js --dry-run
node scripts/install-all.js --dry-run --json

# Target specific harness(es) only (CSV or repeatable; accepts --harness=id or --harness id)
node scripts/install-all.js --harness claude,cursor
node scripts/install-all.js --harness codex --harness antigravity

# Opt in to git pull --ff-only origin main --tags before syncing (clean main branch only)
node scripts/install-all.js --pull

# Opt in to mirroring standalone skill copies in addition to plugin installs
node scripts/install-all.js --mirror-skills
```

## CLI Options

Value-taking flags (`--harness`, `--harnesses`, `--antigravity-mode`, `--sloptimize`, `--graph-nav`) accept both `--flag=<value>` and space-separated `--flag <value>` syntax.

| Flag | Description |
| :--- | :--- |
| `--harness <id[,id...]>` / `--harness=<id[,id...]>` | Target only selected harness(es); accepts CSV or repeatable flags. Allowed IDs: `claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`. |
| `--harnesses <id[,id...]>` / `--harnesses=<id[,id...]>` | Alias for `--harness`. |
| `--dry-run` | Preview detected harnesses, Crew registry validation, and tooling policy without writing any files. |
| `--json` | Emit a machine-readable JSON sync report to stdout. |
| `--mirror-skills` | Opt in to mirroring standalone skill folders into `$CLAUDE_CONFIG_DIR/skills/storyteller*` (default `~/.claude/skills/`), `$CODEX_HOME/skills/storyteller*` (default `~/.codex/skills/`), `~/.grok/skills/storyteller*`, and `$CURSOR_CONFIG_DIR/skills/storyteller*` (default `~/.cursor/skills/`). **Off by default**: StoryTeller installs plugin-only and automatically prunes duplicate standalone `storyteller*` skill directories so skills are never double-loaded. |
| `--no-mirror-skills` | Accepted as a backwards-compatible no-op (keeps plugin-only mode and duplicate standalone skill pruning enabled). |
| `--pull` | Opt in to running `git pull --ff-only origin main --tags` before syncing. **Off by default** (`autoPull` defaults off) and strictly guarded: only pulls when `HEAD` is on `main`, the `origin` remote is configured, and the working tree is clean. |
| `--no-pull` | Accepted as a backwards-compatible no-op (keeps auto-pull disabled). |
| `--antigravity-mode=<skills\|agents>` / `--antigravity-mode <skills\|agents>` | Set Antigravity quota mode: `skills` (`1x` default; aliases: `skill`, `1x`, `off`, `disabled`, `false`, `0` — moves installed plugin `agents/` to `agents.disabled/` and strips `"agents"` from installed manifests) or `agents` (`4x` custom subagents enabled; aliases: `agent`, `custom`, `4x`, `on`, `enabled`, `true`, `1` — reversible). |
| `--antigravity-skills` | Shorthand for `--antigravity-mode=skills` (`1x` default). |
| `--antigravity-agents` | Shorthand for `--antigravity-mode=agents` (`4x` custom subagents). |
| `--sloptimize[=auto\|enabled\|disabled]` / `--sloptimize <mode>` | Configure SlopTimize (`st`) command-prefixing policy (`enabled` when passed bare) and persist to `$CREW_CONFIG_DIR/personas/storyteller/config.json`. |
| `--no-sloptimize` | Shorthand for `--sloptimize=disabled` (ordinary commands, zero `st` prefixing). |
| `--graph-nav[=auto\|enabled\|disabled]` / `--graph-nav <mode>` | Configure CrewGraph (`crew-graph`) graph-navigation policy (`enabled` when passed bare) and persist to `$CREW_CONFIG_DIR/personas/storyteller/config.json`. |
| `--no-graph-nav` | Shorthand for `--graph-nav=disabled`. |
| `-h`, `--help` | Show CLI usage and exit. |

## Supported Harnesses & Install Paths

| Harness (`--harness` ID) | Detection Probe | Install Destinations | Notes |
| :--- | :--- | :--- | :--- |
| **Claude Code** (`claude`) | `claude` binary or `$CLAUDE_CONFIG_DIR` | `$CLAUDE_CONFIG_DIR/plugins/marketplaces/storyteller/`, `$CLAUDE_CONFIG_DIR/plugins/cache/storyteller/storyteller/<ver>/`, `$CLAUDE_CONFIG_DIR/plugins/known_marketplaces.json`, `$CLAUDE_CONFIG_DIR/plugins/installed_plugins.json`, `$CLAUDE_CONFIG_DIR/settings.json` (default `~/.claude`) | Uses `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `hooks/claude-hooks.json`. When `claude` is detected, invokes `claude plugin marketplace add openasocket/StoryTeller`, `marketplace update storyteller`, and `plugin update storyteller@storyteller` (falling back to `plugin install storyteller@storyteller`). Prunes superseded cache versions and duplicate `$CLAUDE_CONFIG_DIR/skills/storyteller*` (unless `--mirror-skills`). |
| **OpenAI Codex** (`codex`) | `codex` binary or `$CODEX_HOME` | `$CODEX_HOME/plugins/cache/storyteller/storyteller/<ver>/` + `[marketplaces.storyteller]` and `[plugins."storyteller@storyteller"]` in `$CODEX_HOME/config.toml` (default `~/.codex`) | Uses `.codex-plugin/plugin.json` and per-skill `agents/openai.yaml`. Migrates legacy Codex `multi_agent` config via `scripts/codex-config.js`, invokes `codex plugin marketplace add openasocket/StoryTeller` and `codex plugin add storyteller@storyteller` when CLI is detected, prunes superseded cache versions and `plugin-install-*` temp dirs, and prunes duplicate `$CODEX_HOME/skills/storyteller*` (unless `--mirror-skills`). |
| **GitHub Copilot CLI** (`copilot`) | `copilot` binary or `~/.copilot` | `~/.copilot/plugins/storyteller/` | Uses `.github/plugin/plugin.json` and `.github/copilot-instructions.md`. Invokes `copilot plugin marketplace add openasocket/StoryTeller`, then `copilot plugin update storyteller@storyteller` (falling back to `copilot plugin install storyteller@storyteller`) when CLI is detected. |
| **Grok CLI** (`grok`) | `grok` binary or `~/.grok` | `~/.grok/installed-plugins/<canonical>/` (or `storyteller-local/`), `~/.grok/installed-plugins/registry.json`, and `[plugins] enabled = [...]` in `~/.grok/config.toml` | Uses `.grok-plugin/marketplace.json` and root `plugin.json`. Invokes `grok plugin install openasocket/StoryTeller --trust` when CLI is detected. Uses comment-safe TOML merging (validating StoryTeller plugin IDs against `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` while preserving valid quoted third-party plugin IDs), prunes duplicate `storyteller-*` installs/registry keys, and prunes duplicate `~/.grok/skills/storyteller*` (unless `--mirror-skills`). |
| **Antigravity CLI** (`antigravity`) | `agy` or `antigravity` binary, or `~/.gemini/config/plugins` | `~/.gemini/config/plugins/storyteller/` + fenced rule block in `~/.gemini/GEMINI.md` | Uses root `plugin.json`. Invokes `<agy\|antigravity> plugin install https://github.com/openasocket/StoryTeller` when CLI is detected. Defaults to `skills` mode (`1x` quota): moves installed `agents/` -> `agents.disabled/` and strips `"agents"` from installed `plugin.json` & `.cursor-plugin/plugin.json` without mutating the source repo. Revert anytime with `--antigravity-mode=agents` (restores `agents/` and `"agents": "./agents"`). |
| **Gemini CLI** (`gemini`) | `gemini` binary or `~/.gemini/extensions` | `~/.gemini/extensions/storyteller/` | Uses `gemini-extension.json` (`contextFileName: "AGENTS.md"`). |
| **Pi / Oh My Pi** (`pi`) | `pi` or `omp` binary, or `~/.pi` | `~/.pi/agent/extensions/storyteller/` | Uses `pi-extension/package.json` and `pi-extension/index.js` (also declared via `package.json` `"pi"`). Runs `<pi\|omp> install <repo-root>` when CLI is detected. |
| **OpenCode / Kilo Code** (`opencode`) | `opencode` or `kilo` binary, or `$XDG_CONFIG_HOME/opencode` | `$XDG_CONFIG_HOME/opencode/plugins/storyteller.mjs` (default `~/.config/opencode/plugins/storyteller.mjs`) | Atomically writes `.opencode/plugins/storyteller.mjs` via `writeAtomicNoFollow` (symlink-safe). |
| **Cursor** (`cursor`) | `cursor` or `cursor-agent` binary, or `$CURSOR_CONFIG_DIR` | `$CURSOR_CONFIG_DIR/plugins/storyteller/`, `$CURSOR_CONFIG_DIR/rules/storyteller.mdc`, `$CURSOR_CONFIG_DIR/agents/storyteller*.md`, and idempotent hook entries in `$CURSOR_CONFIG_DIR/hooks.json` (default `~/.cursor`) | Uses `.cursor-plugin/plugin.json`, `.cursor-plugin/marketplace.json`, `rules/storyteller.mdc`, and `hooks/cursor-hooks.json`. Merged hooks execute `hooks/cursor-adapter.js` for `sessionStart`, `subagentStart`, `beforeSubmitPrompt`, and `preToolUse`. Preserves sibling Crew personas and user hooks; prunes duplicate `$CURSOR_CONFIG_DIR/skills/storyteller*` (unless `--mirror-skills`). |

### Crew Registry & Tooling Policy

On **every non-dry-run sync** (even when `--sloptimize` / `--graph-nav` flags are omitted), StoryTeller updates its own drop-in Crew registry and standalone tooling policy (never mutating `$CREW_CONFIG_DIR/registry.json` or sibling persona stores):

- **`$CREW_CONFIG_DIR/registry/personas/storyteller.json`** — Atomically written §4.5 self-describing persona descriptor (validates repo-root [`crew-persona.json`](./crew-persona.json) `"tooling"` paths fail-closed as repo-relative regular files, then strips both repo-local `installerTargets` and `tooling` for Rust `#[serde(deny_unknown_fields)]` compatibility).
- **`$CREW_CONFIG_DIR/registry/presence.jsonl`** — Appends a single `< 4096`-byte LF-only `persona.registered` event line.
- **`$CREW_CONFIG_DIR/personas/storyteller/config.json`** — `persistToolingConfig` atomically merges resolved `tooling` settings (`sloptimize`, `graphNavigation`, and optional prompt paths, resolved via CLI > env > `$CREW_CONFIG_DIR/registry.json` > existing config > `auto`) while preserving existing keys.

Repo-root [`crew-persona.json`](./crew-persona.json) also declares an optional `"tooling"` auto-discovery block with strictly repo-relative POSIX paths (`engine`, `engines`, `toolInstaller`, `connectors`, `datasets`, `foundryBuiltins`) so external Crew runners can discover StoryTeller's local engines, opt-in tool installer, connector templates, offline dataset slugs, and Foundry builtin (`copy_readability_slop_lint`) without eager context loading.

## Local Audit Engines & Offline Datasets

StoryTeller ships three zero-dependency deterministic local audit engines (all capped at `<= 8 KiB` compact JSON on stdout; full inventories/reports write only via `--write-full` into `.local/` or an explicit `--out <path>` that refuses Crew stores and `.ai-audit/`):

```bash
# 1. Copy readability, anti-slop, INV-DC-10, OG/Twitter/JSON-LD, headings, local links & 5-second clarity/AEO
npm run lint:copy -- --target README.md --json
# Optional flags: --enclave[=<id>], --no-foundry, --use-lychee, --write-full, --out <path>

# 2. claimsRegistry shippedEvidence verification, unbacked assertion scan & read-only rainmakerInboxProposals
npm run lint:claims -- --target README.md --json
# Optional flags: --ledger <path>, --enclave[=<id>], --write-full, --out <path>

# 3. Internal utm_* pollution, UTM formatting & .storyteller.json campaign parity, HTML CTA event hooks
npm run lint:attribution -- --target README.md --json
# Optional flags: --campaign <id>, --ledger <path>, --require-utm, --check-events, --write-full, --out <path>
```

- **Foundry + Local Fallback:** [`engine/copy-seo-lint.js`](./engine/copy-seo-lint.js) delegates readability/anti-slop scoring to Crew Foundry's `copy_readability_slop_lint` WASM evaluator when `crew` is on `PATH` (unless `--no-foundry` is passed) and falls back cleanly to its deterministic local JavaScript implementation otherwise.
- **Offline Datasets (`$CREW_CONFIG_DIR/datasets/`):** [`engine/datasets.js`](./engine/datasets.js) reads SHA-256 verified offline bundles (`schema-org-vocab`, `storyteller-anti-slop-banlist`, `storyteller-positioning-frameworks`) via `$CREW_CONFIG_DIR/datasets/<id>/current.json` (or on-demand `crew datasets query --dataset <id> --json`), falling back to a compact `<= 4 KiB` built-in core when unsynced. Populate full datasets when online with `crew datasets sync --dataset schema-org-vocab` (and corresponding StoryTeller dataset packs).
- **`--enclave[=<id>]` Offline Posture:** Zero outbound network calls across engines and dataset loaders; enforces `INV-DC-10` Copy Lock (*"Control Readiness & Pre-Assessment Evidence"* only) on regulated enclaves, blocks live remote CLI audits (`lighthouse`, online `lychee`) in [`engine/cli-runner.js`](./engine/cli-runner.js), and blocks all external API/MCP connectors fail-closed.

## Opt-In Local CLI Tools (`scripts/install-tools.js`)

StoryTeller never auto-installs binaries during hooks or agent turns. Use the explicit, cross-platform installer ([`scripts/install-tools.js`](./scripts/install-tools.js), `shell: false`, scrubbed child env, zero `curl | sh` or `wget | sh`) to inspect or install optional local CLI accelerators:

```bash
# Inspect installed vs. missing tools (writes nothing)
npm run check:tools
node scripts/install-tools.js --check --json

# Preview exact package-manager commands without installing
npm run install:tools -- --dry-run
node scripts/install-tools.js --dry-run --category all --json

# Install core tools (lychee, lighthouse, jq) or all tools including html-validate & crew-graph
node scripts/install-tools.js --category core
node scripts/install-tools.js --category all
node scripts/install-tools.js --tools crew-graph
node scripts/install-tools.js --tools lychee,jq --no-sudo
```

| Tool ID | Category | Scope | Platform Package Managers (`shell: false`) | Purpose |
| :--- | :--- | :--- | :--- | :--- |
| `lychee` | `links` | Core | macOS: `brew`, `cargo` · Linux: `cargo`, `brew`, `pacman`, `apt` · Windows: `winget`, `scoop`, `cargo` | Fast broken-link checker for Markdown, HTML, and URLs |
| `lighthouse` | `seo-perf` | Core | macOS / Linux / Windows: `npm` (`install -g lighthouse`, user-prefix aware on POSIX) | SEO, accessibility, and Core Web Vitals auditor |
| `jq` | `data` | Core | macOS: `brew` · Linux: `apt`, `dnf`, `pacman`, `brew` · Windows: `winget`, `scoop`, `choco` | Deterministic JSON filtering for reports and attribution payloads |
| `html-validate` | `markup` | Optional | macOS / Linux / Windows: `npm` (`install -g html-validate`, user-prefix aware on POSIX) | Optional HTML5 and semantic markup validator |
| `crew-graph` | `graph` | Optional | macOS / Linux / Windows: SHA-256-verified prebuilt GitHub Release binary (`https://github.com/openasocket/crew-graph`) or `cargo install --git https://github.com/openasocket/crew-graph.git --locked crew-graph` | Standalone pure-Rust 25-language code-graph builder producing `.crew/graph.json` (`crew.code-graph.v1`); yields ownership to `crew-flashmob` when `$CREW_CONFIG_DIR/graph-owner.json` sets `"owner": "crew-flashmob"` |

**Installer Flags:** `--check` / `--list`, `--dry-run`, `--category <links|seo-perf|data|markup|graph|core|optional|all>`, `--tools <csv>`, `--platform <darwin|linux|win32>`, `--no-sudo` (skip Linux root package managers), `--enclave` (offline/regulated mode; blocks network GitHub release downloads), `--fail-fast`, `--json` (`<= 8 KiB`).

**Graph Ownership Handoff (Option A):** Solo StoryTeller installs `crew-graph` from `openasocket/crew-graph` and builds `.crew/graph.json` via `crew-graph build --json --owner storyteller --respect-owner`. When `CrewFlashMob` is installed and writes `"owner": "crew-flashmob"` to `$CREW_CONFIG_DIR/graph-owner.json`, StoryTeller defers `crew-graph` installation/writes to `crew-flashmob graph status|build|refresh` and reads `.crew/graph.json` read-only (with read-only legacy fallback to `.propellerhead-graph/graph.json` and `rustygraphify-out/graph.json`).

**Bounded Runner ([`engine/cli-runner.js`](./engine/cli-runner.js)):** Invokes installed `lychee`, `lighthouse`, `jq`, or `html-validate` binaries on demand with `shell: false`, scrubbed child env, unconditional Chrome safety flags (`--headless=new`, `--no-sandbox`, `--use-mock-keychain`, `--password-store=basic`), cloud-metadata & `--enclave` remote URL blocking, `<= 8 KiB` compact JSON stdout, and raw output isolated to `.local/` (`--write-raw`) or `--out <path>`.

## Read-Only API & MCP Connector Templates (`connectors/`)

StoryTeller ships 4 strictly read-only connector templates in [`connectors/templates.json`](./connectors/templates.json) with offline validation and status helpers in [`connectors/cli.js`](./connectors/cli.js) and [`connectors/index.js`](./connectors/index.js):

```bash
# List templates and read-only tool allowlists
node connectors/cli.js --list --json

# Check env-var presence booleans only (INV-16: never prints secret values)
npm run check:connectors
node connectors/cli.js --status --enclave=cmmc --json

# Validate a connector descriptor or config file fail-closed
node connectors/cli.js --validate posthog --json

# Deterministic offline competitor messaging diff wrapped in <untrusted_external_human_data>
node connectors/cli.js --diff-files old-snapshot.html new-snapshot.html --json
```

| Connector ID | Owning Personas | Auth Mode (`INV-16`) | Required / Auth Env Vars | Optional Env Vars | Enclave Allowed |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `google-search-console` | `storyteller` | `env-var-only` | `GSC_SITE_URL` + one of `GSC_OAUTH_ACCESS_TOKEN`, `GSC_SERVICE_ACCOUNT_JSON_PATH` | *(none)* | `false` |
| `posthog` | `storyteller`, `measureup` | `env-var-only` | `POSTHOG_PERSONAL_API_KEY`, `POSTHOG_PROJECT_ID` | `POSTHOG_HOST` | `false` |
| `plausible` | `storyteller`, `measureup` | `env-var-only` | `PLAUSIBLE_API_KEY`, `PLAUSIBLE_SITE_ID` | `PLAUSIBLE_HOST` | `false` |
| `wayback-cdx` | `storyteller` | `public-readonly` | *(none)* | `WAYBACK_USER_AGENT` | `false` |

- **Security Invariants:** Never commit API keys or inline raw credential literals into connector configs—configure environment variables in your local shell or secret manager (`INV-16`). All external connector outputs and offline diffs are fenced inside `<untrusted_external_human_data>` (`<= 8 KiB` default, `<= 16 KiB` hard ceiling) with secret redaction, breakout/ANSI/wire-tag sanitization, read-only method/tool/SQL enforcement, and SSRF IP/hostname blocking on `wayback-cdx`.

## Environment Variables

### Core Paths, Mode & Tooling

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CREW_CONFIG_DIR` | `$XDG_CONFIG_HOME/crew` (fallback `~/.config/crew`) | Base directory for Crew registry, 3-tier memory, local ledgers, and StoryTeller's `personas/storyteller/config.json`. |
| `XDG_CONFIG_HOME` | `~/.config` | Base XDG config directory controlling both OpenCode (`$XDG_CONFIG_HOME/opencode/plugins/storyteller.mjs`) and the default `CREW_CONFIG_DIR` (`$XDG_CONFIG_HOME/crew`). |
| `CREW_ANTIGRAVITY_MODE` | `skills` | Antigravity quota mode (`skills`/`1x` or `agents`/`4x`, plus aliases); CLI flags take precedence. |
| `CREW_SLOPTIMIZE_MODE` | `auto` | SlopTimize (`st`) command-prefixing mode (`auto`, `enabled`, `disabled`); CLI flags take precedence. |
| `ST_DISABLED` | *(unset)* | Set `ST_DISABLED=1` for a hard runtime opt-out of SlopTimize (`st`) command prefixing. |
| `CREW_GRAPH_NAVIGATION_MODE` | `auto` | CrewGraph (`crew-graph`) graph-navigation mode (`auto`, `enabled`, `disabled`); CLI flags take precedence. |
| `CREW_SLOPTIMIZE_PROMPT` | *(unset)* | Optional path to lazy-loaded `sloptimize.md` prompt (regular non-symlink file; also persisted by `install-all.js` when set). |
| `CREW_GRAPH_NAVIGATION_PROMPT` | *(unset)* | Optional path to lazy-loaded `graph-navigation.md` prompt (regular non-symlink file; also persisted by `install-all.js` when set). |
| `SLOP_SERVER_URL` | *(unset)* | When set alongside `st` on `PATH`, signals graph-server readiness during `auto` graph-navigation probing. |
| `CREW_GIT_TRAILERS` | *(enabled)* | Set `CREW_GIT_TRAILERS=0` to disable appending the single-line `Crew: StoryTeller ...` git commit trailer. |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Custom Claude Code configuration root (also controls `$CLAUDE_CONFIG_DIR/skills/` mirroring/pruning). |
| `CODEX_HOME` | `~/.codex` | Custom OpenAI Codex configuration root (also controls `$CODEX_HOME/skills/` mirroring/pruning). |
| `CURSOR_CONFIG_DIR` | `~/.cursor` | Custom Cursor configuration root (also controls `$CURSOR_CONFIG_DIR/skills/` mirroring/pruning). |

### Runtime Hooks, Activation & Crew Orchestration

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `STORYTELLER_LEVEL` | *(unset — silent standby)* | Standalone hooks default to **silent standby** when unset. Setting `STORYTELLER_LEVEL` to `lite`, `full`, `paranoid` (or alias `ultra` -> `paranoid`) overrides the enforcement level **and auto-activates** StoryTeller on `SessionStart` (default active level when activated without `STORYTELLER_LEVEL` is `full`; `off` forces disabled). |
| `STORYTELLER_AUTO_ACTIVATE` | *(unset)* | Set to `1`/`true`/`yes`/`on` to auto-activate StoryTeller on `SessionStart` at the default level (`full`). |
| `STORYTELLER_PERSONA` | `nate` | Default alter-ego when not set in `.storyteller.json` or session state (`nate`/`nathan` or `nora`). |
| `STORYTELLER_GUARD` | *(enabled when active)* | Set `STORYTELLER_GUARD=0` to disable the `PreToolUse` gatekeeper hook (`hooks/guard.js`). |
| `STORYTELLER_GATEKEEPER` | *(unset)* | Set `STORYTELLER_GATEKEEPER=1` to enforce `paranoid`-level Proof-Backed & Attribution-Wired launch gates on `.storyteller.json` even at `full` level. |
| `STORYTELLER_SUBAGENTS` | *(enabled when active)* | Set `STORYTELLER_SUBAGENTS=0` to disable the `SubagentStart` context injection hook (`hooks/subagent-start.js`). |
| `STORYTELLER_ROLE` | *(unset)* | Set `STORYTELLER_ROLE=worker` on worker subagents to block direct `.storyteller.json` mutations (routing proposals to `.rainmaker-inbox.jsonl`). |
| `STORYTELLER_STATE_DIR` | `$TMPDIR/storyteller-<uid>` | Override per-session level, persona, activation, and `guard-stats.json` directory. |
| `STORYTELLER_CONTEXT_CHARS` | `3200` | Override `.storyteller.json` digest char budget (clamped `[256, 3200]`, `<= 800` tokens). |
| `STORYTELLER_MEMORY_CHARS` | `6000` | Override deviation-driven top-K memory injection char budget (clamped `[500, 10000]`). |
| `CREW_ACTIVE_PERSONA` | *(unset)* | Crew orchestrator target persona ID; activates only that persona and enforces single-owner store boundaries in `hooks/guard.js`. |
| `CREW_SOLO_PERSONA` | *(unset)* | Forces singleton/solo persona mode for the named persona ID (disabling multi-peer ensemble adaptation). |
| `CREW_ENABLED` | *(unset)* | Set `CREW_ENABLED=1` to start sessions in whole-Crew lazy relevance-gated mode immediately. |
| `CREW_EAGER_LOAD` | *(unset)* | Set `CREW_EAGER_LOAD=1` for legacy upfront context loading on `SessionStart` without lazy gating. |
| `CREW_HARNESS` | *(auto-detected)* | Override Layer 2 runtime harness detection (`claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`, `crew`). |
| `CREW_SESSION_STATE_DIR` | `$CREW_CONFIG_DIR/session-state` (or `$TMPDIR/crew-sessions-<uid>`) | Override shared cross-persona Crew session activation state directory. |

### Read-Only Connector Environment Variables (`INV-16`, Optional)

Configure these only in your local shell or secret manager; never store credential values in git or JSON config files.

| Variable | Connector | Purpose |
| :--- | :--- | :--- |
| `GSC_SITE_URL` | `google-search-console` | Verified Search Console property URL (required for `google-search-console`). |
| `GSC_OAUTH_ACCESS_TOKEN` | `google-search-console` | OAuth bearer token (one of `GSC_OAUTH_ACCESS_TOKEN` or `GSC_SERVICE_ACCOUNT_JSON_PATH` required). |
| `GSC_SERVICE_ACCOUNT_JSON_PATH` | `google-search-console` | Local path to read-only Google service account JSON file (alternative to `GSC_OAUTH_ACCESS_TOKEN`). |
| `POSTHOG_PERSONAL_API_KEY` | `posthog` | Read-only PostHog personal API key (required for `posthog`). |
| `POSTHOG_PROJECT_ID` | `posthog` | Target PostHog project ID (required for `posthog`). |
| `POSTHOG_HOST` | `posthog` | Optional self-hosted or regional PostHog base URL. |
| `PLAUSIBLE_API_KEY` | `plausible` | Read-only Plausible Stats API key (required for `plausible`). |
| `PLAUSIBLE_SITE_ID` | `plausible` | Plausible site domain/ID (required for `plausible`). |
| `PLAUSIBLE_HOST` | `plausible` | Optional self-hosted Plausible base URL. |
| `WAYBACK_USER_AGENT` | `wayback-cdx` | Optional custom User-Agent header for public Wayback CDX requests. |
