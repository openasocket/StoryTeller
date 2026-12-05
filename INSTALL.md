# Installing StoryTeller (Standalone)

StoryTeller (**Narrative Nate / Nora**) installs across all **9 supported AI coding harnesses** with a single hermetic, zero-dependency Node.js installer—no build step, no external npm dependencies, and `shell: false` unconditionally.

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
| `--graph-nav[=auto\|enabled\|disabled]` / `--graph-nav <mode>` | Configure RustyGraphify graph-navigation policy (`enabled` when passed bare) and persist to `$CREW_CONFIG_DIR/personas/storyteller/config.json`. |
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

- **`$CREW_CONFIG_DIR/registry/personas/storyteller.json`** — Atomically written §4.5 self-describing persona descriptor (strips repo-local `installerTargets`).
- **`$CREW_CONFIG_DIR/registry/presence.jsonl`** — Appends a single `< 4096`-byte LF-only `persona.registered` event line.
- **`$CREW_CONFIG_DIR/personas/storyteller/config.json`** — `persistToolingConfig` atomically merges resolved `tooling` settings (`sloptimize`, `graphNavigation`, and optional prompt paths, resolved via CLI > env > `$CREW_CONFIG_DIR/registry.json` > existing config > `auto`) while preserving existing keys.

## Environment Variables

### Core Paths, Mode & Tooling

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CREW_CONFIG_DIR` | `$XDG_CONFIG_HOME/crew` (fallback `~/.config/crew`) | Base directory for Crew registry, 3-tier memory, local ledgers, and StoryTeller's `personas/storyteller/config.json`. |
| `XDG_CONFIG_HOME` | `~/.config` | Base XDG config directory controlling both OpenCode (`$XDG_CONFIG_HOME/opencode/plugins/storyteller.mjs`) and the default `CREW_CONFIG_DIR` (`$XDG_CONFIG_HOME/crew`). |
| `CREW_ANTIGRAVITY_MODE` | `skills` | Antigravity quota mode (`skills`/`1x` or `agents`/`4x`, plus aliases); CLI flags take precedence. |
| `CREW_SLOPTIMIZE_MODE` | `auto` | SlopTimize (`st`) command-prefixing mode (`auto`, `enabled`, `disabled`); CLI flags take precedence. |
| `ST_DISABLED` | *(unset)* | Set `ST_DISABLED=1` for a hard runtime opt-out of SlopTimize (`st`) command prefixing. |
| `CREW_GRAPH_NAVIGATION_MODE` | `auto` | RustyGraphify graph-navigation mode (`auto`, `enabled`, `disabled`); CLI flags take precedence. |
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
