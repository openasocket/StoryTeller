# Installing StoryTeller (Standalone)

StoryTeller (**Narrative Nate / Nora**) installs across all **9 supported AI coding harnesses** with a single hermetic, zero-dependency Node.js installer—no build step, no external npm dependencies, and `shell: false` unconditionally.

## Prerequisites

- **Node.js `>= 18`** (zero external runtime dependencies)
- At least one supported harness installed (`claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`)
- Optional: `git` on `PATH` (only required for opt-in `--pull` updates and recording commit metadata)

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

# Target specific harness(es) only (CSV or repeatable)
node scripts/install-all.js --harness claude,cursor
node scripts/install-all.js --harness codex --harness antigravity

# Opt in to git pull --ff-only origin main --tags before syncing (clean main branch only)
node scripts/install-all.js --pull

# Opt in to mirroring standalone skill copies in addition to plugin installs
node scripts/install-all.js --mirror-skills
```

## CLI Options

| Flag | Description |
| :--- | :--- |
| `--harness <id[,id...]>` | Target only selected harness(es); accepts CSV or repeatable flags. Allowed IDs: `claude`, `codex`, `copilot`, `grok`, `antigravity`, `gemini`, `pi`, `opencode`, `cursor`. |
| `--harnesses <id[,id...]>` | Alias for `--harness <id[,id...]>`. |
| `--dry-run` | Preview detected harnesses, Crew registry validation, and tooling policy without writing any files. |
| `--json` | Emit a machine-readable JSON sync report to stdout. |
| `--mirror-skills` | Opt in to mirroring standalone skill folders into `~/.{claude,codex,grok,cursor}/skills/storyteller*`. **Off by default**: StoryTeller installs plugin-only and automatically prunes duplicate standalone `~/.<harness>/skills/storyteller*` directories so skills are never double-loaded. |
| `--pull` | Opt in to running `git pull --ff-only origin main --tags` before syncing. **Off by default** (`autoPull` defaults off) and strictly guarded: only pulls when `HEAD` is on `main`, the `origin` remote is configured, and the working tree is clean. |
| `--no-pull` | Accepted as a backwards-compatible no-op (keeps auto-pull disabled). |
| `--antigravity-mode=<skills\|agents>` | Set Antigravity quota mode: `skills` (`1x` default; moves installed plugin `agents/` to `agents.disabled/`) or `agents` (`4x` custom subagents enabled, reversible). |
| `--antigravity-skills` | Shorthand for `--antigravity-mode=skills` (`1x` default). |
| `--antigravity-agents` | Shorthand for `--antigravity-mode=agents` (`4x` custom subagents). |
| `--sloptimize[=auto\|enabled\|disabled]` | Configure SlopTimize (`st`) command-prefixing policy (`enabled` when passed bare) and persist to `$CREW_CONFIG_DIR/personas/storyteller/config.json`. |
| `--no-sloptimize` | Shorthand for `--sloptimize=disabled` (ordinary commands, zero `st` prefixing). |
| `--graph-nav[=auto\|enabled\|disabled]` | Configure RustyGraphify graph-navigation policy (`enabled` when passed bare) and persist to `$CREW_CONFIG_DIR/personas/storyteller/config.json`. |
| `--no-graph-nav` | Shorthand for `--graph-nav=disabled`. |
| `-h`, `--help` | Show CLI usage and exit. |

## Supported Harnesses & Install Paths

| Harness (`--harness` ID) | Install Destinations | Notes |
| :--- | :--- | :--- |
| **Claude Code** (`claude`) | `$CLAUDE_CONFIG_DIR/plugins/marketplaces/storyteller/`, `$CLAUDE_CONFIG_DIR/plugins/cache/storyteller/storyteller/<ver>/`, `known_marketplaces.json`, `installed_plugins.json`, `$CLAUDE_CONFIG_DIR/settings.json` (default `~/.claude`) | Uses `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`, and `hooks/claude-hooks.json`. Prunes superseded cache versions and duplicate `~/.claude/skills/storyteller*` (unless `--mirror-skills`). |
| **OpenAI Codex** (`codex`) | `$CODEX_HOME/plugins/cache/storyteller/storyteller/<ver>/` + `[marketplaces.storyteller]` and `[plugins."storyteller@storyteller"]` in `$CODEX_HOME/config.toml` (default `~/.codex`) | Uses `.codex-plugin/plugin.json` and per-skill `agents/openai.yaml`. Migrates legacy Codex `multi_agent` config via `scripts/codex-config.js`, prunes superseded cache versions and `plugin-install-*` temp dirs, and prunes duplicate `$CODEX_HOME/skills/storyteller*` (unless `--mirror-skills`). |
| **GitHub Copilot CLI** (`copilot`) | `~/.copilot/plugins/storyteller/` | Uses `.github/plugin/plugin.json` and `.github/copilot-instructions.md`. Invokes `copilot plugin marketplace add` / `update` / `install` when CLI is detected. |
| **Grok CLI** (`grok`) | `~/.grok/installed-plugins/<canonical>/` (or `storyteller-local/`), `registry.json`, and `[plugins] enabled = [...]` in `~/.grok/config.toml` | Uses `.grok-plugin/marketplace.json` and root `plugin.json`. Uses comment-safe TOML merging (validating StoryTeller plugin IDs against `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` while preserving valid quoted third-party plugin IDs), prunes duplicate `storyteller-*` installs/registry keys, and prunes duplicate `~/.grok/skills/storyteller*` (unless `--mirror-skills`). |
| **Antigravity CLI** (`antigravity`) | `~/.gemini/config/plugins/storyteller/` + fenced rule block in `~/.gemini/GEMINI.md` | Uses root `plugin.json`. Defaults to `skills` mode (`1x` quota, moving installed `agents/` -> `agents.disabled/` without mutating the source repo). Revert anytime with `--antigravity-mode=agents`. |
| **Gemini CLI** (`gemini`) | `~/.gemini/extensions/storyteller/` | Uses `gemini-extension.json` (`contextFileName: "AGENTS.md"`). |
| **Pi / Oh My Pi** (`pi`) | `~/.pi/agent/extensions/storyteller/` | Uses `pi-extension/package.json` and `pi-extension/index.js` (also declared via `package.json` `"pi"`). Runs `pi`/`omp install` when detected. |
| **OpenCode / Kilo Code** (`opencode`) | `$XDG_CONFIG_HOME/opencode/plugins/storyteller.mjs` (default `~/.config/opencode/plugins/storyteller.mjs`) | Copies `.opencode/plugins/storyteller.mjs`. |
| **Cursor** (`cursor`) | `$CURSOR_CONFIG_DIR/plugins/storyteller/`, `rules/storyteller.mdc`, `agents/storyteller*.md`, and idempotent hook entries in `$CURSOR_CONFIG_DIR/hooks.json` (default `~/.cursor`) | Uses `.cursor-plugin/plugin.json`, `.cursor-plugin/marketplace.json`, `rules/storyteller.mdc`, and `hooks/cursor-hooks.json`. Preserves sibling Crew personas and user hooks; prunes duplicate `$CURSOR_CONFIG_DIR/skills/storyteller*` (unless `--mirror-skills`). |

### Crew Registry & Tooling Policy

On every non-dry-run sync, StoryTeller also updates its own drop-in Crew registry and standalone tooling policy (never mutating `$CREW_CONFIG_DIR/registry.json` or sibling persona stores):

- **`$CREW_CONFIG_DIR/registry/personas/storyteller.json`** — Atomically written §4.5 self-describing persona descriptor (strips repo-local `installerTargets`).
- **`$CREW_CONFIG_DIR/registry/presence.jsonl`** — Appends a single `< 4096`-byte LF-only `persona.registered` event line.
- **`$CREW_CONFIG_DIR/personas/storyteller/config.json`** — Atomically merges persisted `tooling` settings (`sloptimize`, `graphNavigation`, and optional prompt paths) while preserving existing keys.

## Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `CREW_CONFIG_DIR` | `~/.config/crew` | Base directory for Crew registry, 3-tier memory, and StoryTeller's `personas/storyteller/config.json`. |
| `CREW_ANTIGRAVITY_MODE` | `skills` | Antigravity quota mode (`skills`/`1x` or `agents`/`4x`); CLI flags take precedence. |
| `CREW_SLOPTIMIZE_MODE` | `auto` | SlopTimize (`st`) command-prefixing mode (`auto`, `enabled`, `disabled`); CLI flags take precedence. |
| `ST_DISABLED` | *(unset)* | Set `ST_DISABLED=1` for a hard runtime opt-out of SlopTimize (`st`) command prefixing. |
| `CREW_GRAPH_NAVIGATION_MODE` | `auto` | RustyGraphify graph-navigation mode (`auto`, `enabled`, `disabled`); CLI flags take precedence. |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | Custom Claude Code configuration root. |
| `CODEX_HOME` | `~/.codex` | Custom OpenAI Codex configuration root. |
| `CURSOR_CONFIG_DIR` | `~/.cursor` | Custom Cursor configuration root. |
| `XDG_CONFIG_HOME` | `~/.config` | Base XDG config directory used to locate `opencode/plugins/storyteller.mjs`. |
| `STORYTELLER_LEVEL` | *(unset)* | Override default StoryTeller enforcement level (`lite`, `full`, `paranoid`, `off`). |
