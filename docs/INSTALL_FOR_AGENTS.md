# Installing & Upgrading AxisCrossWeave — A Guide for Coding Agents

You are a coding agent asked to install, upgrade, or verify **AxisCrossWeave**. Follow this guide top to bottom. When you finish (or get blocked), report the outcome to the user **in the user's own language** — the language they have been using with you, not necessarily English.

> [!IMPORTANT]
> If you reached this file through a URL, read its **raw** text — `curl -fsSL https://raw.githubusercontent.com/maplebluewei/acw/master/docs/INSTALL_FOR_AGENTS.md` — or clone the repo. Fetching a rendered HTML page through a web-summarizing tool can paraphrase commands and break installation.

## 0. Prerequisites

1. **Node.js `>= 20.6` and `git`** — verify `node --version` and `git --version`. AxisCrossWeave uses pure ESM with zero runtime dependencies.
2. **Target harness CLIs (`agy`, `claude`, `codex`, `dsh`, `grok`, `cursor-agent`, `kiro-cli`)** — check which CLIs are installed and authenticated on this machine (`command -v agy claude codex dsh grok cursor-agent kiro-cli` on macOS/Linux, or `Get-Command agy, claude, codex, dsh, grok, cursor-agent, kiro-cli` in PowerShell). AxisCrossWeave only needs the host you run in plus whichever peer harnesses the user wants to delegate to.
   - **Never install or authenticate missing target CLIs yourself.** If a target CLI the user wants is missing or unauthenticated, tell them how to install/sign in to that CLI and let them handle it.

## 1. Detect Which Host Harness You Are Running In

Follow the section matching the host harness you are currently running inside (or the host(s) the user asked you to set up):

- **Antigravity (`agy`)** — you use `/acw-*` skills, `run_command`, and plugins under `~/.gemini/config/plugins/` → **Section 2a**
- **Claude Code (`claude`)** — you use `/acw:*` skills, `CLAUDE.md`, and `claude plugin` → **Section 2b**
- **OpenAI Codex (`codex`)** — you use `$acw:*` skills, `AGENTS.md`, and `codex plugin` → **Section 2c**
- **DeepSeek Harness (`dsh`)** — you run inside DeepSeek Harness (Desktop or Web), have `plugin_manager` or `dsh plugin`, and invoke `/acw-*` skills → **Section 2d**
- **Grok Build (`grok`)** — you run inside xAI Grok Build CLI and manage plugins via `grok plugin` → **Section 2e**
- **Cursor (`cursor-agent` / `agent`)** — you use `/acw-*` skills, load plugins from **Customize → Plugins** or `~/.cursor/plugins/local/`, and the checkout ships an Agent Plugins 1.0.0 `plugin.json` → **Section 2f**
- **Kiro CLI (`kiro`)** — you use `kiro-cli chat`, global Agent Skills under `~/.kiro/skills/`, and a custom `acw` agent → **Section 2g**

## 2a. Antigravity (`agy`) — Install / Upgrade

**Install** (or point `ACW_REPO` to a user-provided local checkout path):

- macOS / Linux (bash/zsh):

  ```bash
  git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
  node ~/.acw/repo/bin/acw.mjs install --host agy
  ```

- Windows (PowerShell):

  ```powershell
  git clone https://github.com/maplebluewei/acw.git "$HOME\.acw\repo"
  node "$HOME\.acw\repo\bin\acw.mjs" install --host agy
  ```

`install --host agy` detects installed peer CLIs (`agy`, `codex`, `claude`, `dsh`, `grok`, `cursor`, `kiro`), writes `~/.gemini/config/plugins/acw/` (skills `acw-<target>` + `acw-swarm` + `acw-jobs` + sidecar `acw_board`), and initializes `~/.acw/config.json` and `~/.acw/targets.json`. Pass `--force` if the user wants skills mounted even for targets not yet installed.

**Upgrade** an existing `~/.acw/repo` install:

```bash
git -C ~/.acw/repo pull --ff-only
node ~/.acw/repo/bin/acw.mjs install --host agy
```

_(On Windows PowerShell, replace `~/.acw/repo` with `"$HOME\.acw\repo"`.)_

Tell the user to **reload/restart Antigravity** if skills or the `AxisCrossWeave` sidebar panel do not appear immediately.

## 2b. Claude Code (`claude`) — Install / Upgrade

Use the `claude` CLI (humans can type `/plugin ...` in the TUI; from shell tools, run `claude plugin ...`):

**Install** (use a local path instead of `maplebluewei/acw` if the user supplied a local checkout):

```bash
claude plugin marketplace add maplebluewei/acw
claude plugin install acw@acw
```

**Upgrade** an existing install:

```bash
claude plugin marketplace update acw
claude plugin update acw@acw
```

> [!IMPORTANT]
> `claude plugin install` does not upgrade an already-installed plugin, and `claude plugin update` skips updating if `version` in `.claude-plugin/plugin.json` has not bumped. If the marketplace git commit moved without a version bump (check `gitCommitSha` in `~/.claude/plugins/installed_plugins.json` against `git -C ~/.claude/plugins/marketplaces/acw log -1`), refresh explicitly:
>
> ```bash
> claude plugin uninstall acw@acw && claude plugin install acw@acw
> ```

Verify with `claude plugin list` that `acw@acw` is enabled. **A Claude Code restart is required** before `/acw:*` skills and the `acw` MCP server load into the active session.

## 2c. OpenAI Codex (`codex`) — Install / Upgrade

**Install** (or pass a local checkout path if the user supplied one):

```bash
codex plugin marketplace add https://github.com/maplebluewei/acw
codex plugin add acw@acw
```

**Upgrade** an existing install:

```bash
codex plugin marketplace upgrade
codex plugin add acw@acw
```

**Restart Codex** afterwards — Codex caches plugins per version directory.

> [!NOTE]
> Once loaded, always prefer the bundled **`acw_*` MCP tools** (`acw_send`, `acw_wait`, `acw_continue`, `acw_observe`, `acw_ask`, `acw_cancel`, `acw_swarm`) over raw shell fallback calls, because the MCP server runs outside Codex's command sandbox where peer CLIs need network/keychain/local socket access.

## 2d. DeepSeek Harness (`dsh`) — Install / Upgrade

Requires `pnpm` on `PATH` when installing via CLI.

- If you have the native `plugin_manager` tool in your session:

  ```json
  {
    "action": "install_bundle",
    "target": "github:maplebluewei/acw",
    "enabled": true
  }
  ```

- Or from the terminal (`--profile desktop` for the Desktop app, `--profile web` for Web):

  ```bash
  dsh plugin --profile desktop add github:maplebluewei/acw
  ```

  _(For a local checkout during development, pass `/absolute/path/to/acw` instead of `github:maplebluewei/acw`.)_

**Upgrade** to a newer tag or commit ref:

```bash
dsh plugin --profile desktop add 'github:maplebluewei/acw#<tag-or-commit>'
```

Once enabled, the Cordis bundle (`dsh/index.mjs` + `dsh/client.js`) registers `/acw-*` skills (including `/acw-swarm`), native `acw_*` tools (including `acw_swarm`), `/acw-ctl`, and the right-sidebar task panel.

## 2e. Grok Build (`grok`) — Install / Upgrade

**Install** — generate a dedicated `/acw-*` plugin and install it from a local path. Do **not** install the checkout root directly: Grok registers plugin skills under their bare frontmatter `name` and only qualifies them with the plugin name on collisions, which would expose `/kiro`, `/cursor`, … instead of `/acw-*`.

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host grok
grok plugin uninstall acw
grok plugin install ~/.acw/grok-plugin --trust
```

**Upgrade** an existing install:

```bash
git -C ~/.acw/repo pull --ff-only
node ~/.acw/repo/bin/acw.mjs install --host grok
grok plugin update acw
```

Restart Grok Build afterwards so the generated `skills/`, `commands/` and `acw` MCP server load cleanly into the active session.

## 2f. Cursor — Install / Upgrade (Agent Plugins 1.0.0)

AxisCrossWeave ships two Agent Plugins 1.0.0 surfaces for Cursor:

- **Local plugin (recommended)** — `acw install --host cursor` writes a self-contained bundle to `~/.cursor/plugins/local/acw/` (`plugin.json` + `mcp.json` + `skills/` at the plugin root).
- **Repository manifest** — the checkout root has a spec-conformant `plugin.json` + `mcp.json`, so the repository can also be imported as an Agent Plugin from GitHub.

**Install** (set `ACW_CURSOR_PLUGINS_DIR` to override the destination):

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host cursor
```

`install --host cursor` detects installed peer CLIs (`agy`, `codex`, `claude`, `dsh`, `grok`, `cursor`, `kiro`) and writes one `/acw-<target>` skill per installed target plus `/acw-swarm` (and the internal, non-invocable `acw-jobs`). Pass `--force` to mount skills for targets not installed yet. It also copies the zero-dependency `bin/` + `src/` into the bundle, so the `acw` MCP server (`acw_send`, `acw_wait`, `acw_swarm`, ...) is self-contained.

Open **Customize → Plugins** in Cursor (or run **Developer: Reload Window**) and confirm the `acw` plugin, its `/acw-*` skills, and the `acw` MCP server appear. Skills are invoked as `/acw-codex`, `/acw-swarm`, etc.

> [!NOTE]
> `/acw-cursor` from a Cursor host is **self-delegation**: acw starts a separate headless `agent` CLI process with its own session, never your current chat. Use it only when you explicitly want a detached second Cursor session.
>
> When the repository is imported directly as a plugin instead of using `install --host cursor`, Agent Plugins discovers skills by directory name, so they appear as `/agy`, `/codex`, ..., `/flow` (the same `skills/` tree Codex uses). Prefer the local bundle for the consistent `/acw-*` experience.

**Upgrade** an existing `~/.acw/repo` install:

```bash
git -C ~/.acw/repo pull --ff-only
node ~/.acw/repo/bin/acw.mjs install --host cursor
```

Restart Cursor (or reload the window) afterwards. The Cursor Agent CLI itself (`agent`) remains a delegation target — install it with `curl https://cursor.com/install -fsS | bash` + `agent login` if it is missing.

## 2g. Kiro CLI (`kiro`) — Install / Upgrade

Kiro CLI consumes the open [Agent Skills](https://agentskills.io) standard, so acw's `SKILL.md` documents work there unchanged; Kiro additionally adds a custom-agent layer that plays the same role as the codex/claude host manifests.

**Install** (set `ACW_KIRO_SKILLS_DIR` / `ACW_KIRO_AGENTS_DIR` / `ACW_KIRO_MCP_CONFIG` to relocate outputs, and `ACW_NODE_BIN` to pin the node used in the MCP entry):

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host kiro
```

`install --host kiro` does three things and never destroys your existing setup:

1. **Skills** → `~/.kiro/skills/acw-<target>/SKILL.md` for every installed peer CLI, plus `acw-swarm` and the internal `acw-jobs`. Kiro exposes them as `/acw-codex`, `/acw-swarm`, … slash commands, and its default agent loads them automatically.
2. **Custom agent** → `~/.kiro/agents/acw.json`: a `prompt` with the standing delegation workflow, `tools: ["read","grep","glob","todo","@acw"]`, `includeMcpJson: true`, and `permissions.rules` that pre-approve `mcp acw/*` and `skill acw-*` so headless runs do not stall on approval prompts. `resources` mounts the skills via `skill://~/.kiro/skills/acw-*/SKILL.md`.
3. **MCP** → merges `mcpServers.acw` into `~/.kiro/settings/mcp.json`, preserving any servers and the `powers` block Kiro maintains.

`--force` mounts skills for targets whose CLI is not installed yet.

**Verify** (all zero-token):

```bash
kiro-cli mcp list                      # acw should appear under 🤖 default
kiro-cli agent list                    # acw should appear as a Global agent
kiro-cli agent validate --path ~/.kiro/agents/acw.json
```

**Use**:

```bash
kiro-cli --agent acw chat              # the pre-configured agent (instructions + tools + skills)
kiro-cli chat                          # default agent still picks up the /acw-* skills
```

**Upgrade**:

```bash
git -C ~/.acw/repo pull --ff-only
node ~/.acw/repo/bin/acw.mjs install --host kiro
```

Then start a new `kiro-cli` session. Two Kiro-specific notes: the agent's `permissions.rules` only auto-approve `acw` tools and read-only inspection — `shell` writes still ask; and if you invoke the MCP tools from a plain `kiro-cli chat` (not `--agent acw`) in headless mode, pass `--trust-tools=@acw` explicitly.

## 2h. WorkBuddy (`workbuddy`) — Install / Upgrade

WorkBuddy extends capabilities through user-level Skills and custom MCP connectors; it has no custom sidebar webview, so the acw board is opened in the right-side result panel by the `acw-panel` skill rather than mounted as a permanent sidebar plugin.

**Install** (set `ACW_WORKBUDDY_HOME` to relocate the profile, and `ACW_NODE_BIN` to pin the node used in the MCP entry):

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host workbuddy
```

`install --host workbuddy` writes:

1. **Skills** → `~/.workbuddy/skills/`: `acw-panel` (one-line "open the acw board" skill, including `scripts/open-panel.mjs`), `acw-<target>` for every installed peer CLI, `acw-swarm`, and `acw-jobs`. Skill frontmatter is adapted to WorkBuddy's `name` / `description` / `agent_created` convention.
2. **MCP connector** → merges `mcpServers.acw` into `~/.workbuddy/mcp.json` as a stdio server running `src/mcp/acw-mcp.mjs` from the acw checkout, using a stable node binary (never an app-managed one that disappears on upgrade).

Only the generated `acw-*` skill directories are replaced; other user skills and `acw-panel/.runtime/` (live panel URL state) are preserved. `--force` mounts skills for targets whose CLI is not installed yet.

**Activate**: WorkBuddy does not auto-activate custom connectors. Open the connector management page, use the custom connectors entry at the top right, and click **Trust** on the `acw` server. Start a new conversation afterwards so the installed skills are loaded.

**Use**: say "open the acw board" (or "打开 acw 看板") — the `acw-panel` skill starts the local PANEL server, reuses a healthy one when available, and opens the URL in the result panel. The `acw` MCP tools (`acw_send`, `acw_wait`, `acw_swarm`, ...) and the `/acw-*` skills are then available for delegation.

**Upgrade**:

```bash
git -C ~/.acw/repo pull --ff-only
node ~/.acw/repo/bin/acw.mjs install --host workbuddy
```

## 3. Verification & Optional Smoke Test

1. **Zero-token CLI & contract verification (run this automatically):**
   Locate the installed `acw` root (`~/.acw/repo` for `agy` / `cursor`; `~/.cursor/plugins/local/acw` for the generated Cursor bundle; `installPath` from `~/.claude/plugins/installed_plugins.json` for `claude`; `codex plugin list` path for `codex`) and run:

   ```bash
   node "<acw-root>/bin/acw.mjs" doctor --check
   ```

   This probes installed peer binaries and verifies `--help` CLI flag contracts without spending any model tokens.
   - If a peer CLI shows `NOT FOUND` even though it is installed in a non-standard path, tell the user they can set `AGY_BIN` / `CODEX_BIN` / `CLAUDE_BIN` / `DSH_BIN` / `GROK_BIN` / `CURSOR_BIN` / `KIRO_BIN` or pin binaries via `acw install`.

2. **Optional live smoke test (ask the user before spending model quota):**
   After restarting the host harness (or invoking `acw` directly), ask the user if they want to run a quick zero-tool check on a target of their choice:
   - Via skill/MCP: e.g. `/acw-codex` / `/acw:codex` / `$acw:codex` asking `"reply with OK"` (calls `acw_ask`), or
   - Via CLI: `node "<acw-root>/bin/acw.mjs" doctor --ping` (pings every installed target).

## 4. Config & Execution Model Notes

- **Permissions**: Tool-using `send` runs `unrestricted` by default so builds, tests, and local sockets do not stall. Pass `--readonly` (or `readonly: true`) for inspection/review, and `--restricted` (or `"permissions": "restricted"` in `config.json`) when OS sandboxing is wanted.
- **Layered config**: Effective settings merge built-ins → `~/.acw/config.json` → `~/.acw/trajectories/<repo-hash>/config.json` → `<workspace>/.acw/config.json`. Run `acw config` to inspect active defaults and override provenance, or `acw config --init --global` to create a starter override file.
- **Out-of-tree state**: Job logs, diffs, and trajectories live under `~/.acw/trajectories/` so the target repository's `git status` stays clean.
- **Programmable workflows (`acw-swarm`)**: Store multi-step `.mjs` workflows in `<workspace>/.acw/flows/<name>/flow.mjs` (or `<name>.mjs`) or `~/.acw/flows/`; invoke via `/acw-swarm` / `/acw:swarm` / `$acw:swarm` (`acw_swarm` MCP or `acw flow` CLI) and inspect stage profiles with `acw flow trace`. Inline `/acw-<target>` chains need no file: `acw flow directive --stdin --json` (or `acw_swarm({ cwd, flow: "directive", prompt: "<chain>" })`); `auto`, `inline`, `chain`, and `pipeline` are aliases.

## 5. Report Back

Summarize cleanly in the user's language:

1. Whether install/upgrade succeeded (and from GitHub or a local checkout).
2. The `doctor --check` inventory (which of `agy`, `codex`, `claude`, `dsh`, `grok`, `cursor`, `kiro` are `READY` vs `NOT FOUND`).
3. Whether the user needs to **restart/reload** their host client before using `/acw-*` / `/acw:*` / `$acw:*` (Claude Code, Codex, Grok Build, and Cursor all cache plugins).
4. Offer the optional live smoke test if not already run.
