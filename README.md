<p align="center"><img src="assets/logo/acw.svg" width="330" alt="ACW (AxisCrossWeave)"></p>

<h1 align="center">AxisCrossWeave: Cross-Harness Coding Agent CLI, Plugin &amp; MCP</h1>

<p align="center"><a href="README.md">English</a> | <a href="README.zh-CN.md">Simplified Chinese</a></p>

> **About the name** — **AxisCrossWeave** is the English rendering of 合纵连横 (_Vertical and Horizontal Alliances_): **axis** + **cross** + **weave**, for weaving peer coding-agent CLIs across both axes. It ships consistently under the **`acw` prefix**: CLI `acw`, config directory `~/.acw/`, `ACW_*` environment variables, `acw_*` MCP tools, `/acw:*` slash commands, `/acw-*` Agent Plugin skills, and `acw@acw` plugin IDs.

<p align="center">
  <a href="https://antigravity.google/product/antigravity-cli"><img src="assets/badges/antigravity-plugin.svg" height="20" alt="Antigravity: plugin"></a> <a href="https://developers.openai.com/codex/"><img src="assets/badges/codex-plugin.svg" height="20" alt="Codex: plugin"></a> <a href="#install"><img src="assets/badges/dsh-plugin.svg" height="20" alt="DeepSeek Harness: plugin"></a><br>
  <a href="https://claude.com/claude-code"><img src="assets/badges/claude-code-plugin.svg" height="20" alt="Claude Code: plugin"></a> <a href="#install"><img src="assets/badges/grok-plugin.svg" height="20" alt="Grok Build: plugin"></a><br>
  <a href="#acw-swarm"><img src="assets/badges/acw-swarm.svg" height="20" alt="acw-swarm: workflow"></a> <a href="LICENSE"><img src="assets/badges/license-mit.svg" height="20" alt="license: MIT"></a>
</p>

**Unified orchestration across coding agents — call Codex, Claude Code, Antigravity, DeepSeek Harness, Grok Build, Cursor Agent CLI, and Kiro CLI from one another.**
A zero-dependency CLI, native host plugin, and stdio MCP server for background async delegation and programmable cross-harness workflows ([`acw-swarm`](#acw-swarm)).

[![AxisCrossWeave orchestration adapter connecting Antigravity, Codex, Claude Code, DeepSeek Harness, Grok Build, Cursor Agent CLI, and Kiro CLI](assets/design.png)](assets/design.svg)

<p align="center"><a href="#install"><b>Install</b></a> · <a href="#core-cujs"><b>Core CUJs</b></a> · <a href="#acw-panel"><b>acw panel</b></a> · <a href="#acw-swarm"><b>acw-swarm</b></a> · <a href="#how-it-works"><b>How It Works</b></a> · <a href="#how-axiscrossweave-compares"><b>Compare</b></a> · <a href="#faq"><b>FAQ</b></a></p>

## 40s Demo

https://github.com/user-attachments/assets/f51a33fc-486c-479c-95d5-3cf35a1aeab1

## Why AxisCrossWeave

Frontier coding models perform best inside the native harnesses they were co-trained with—so the real unit of orchestration is **`Model × Harness`**, and different ecosystems bring distinct strengths: **Gemini 4 Carbon** (`agy`) for architecture and planning, **GPT-6.2-Sol** (`codex`) for deep bug-hunting review, **GPT-6.1-Terra** (`codex`) for live GUI and browser computer use, and **Claude** (`claude`) for frontend craft. Combining them unlocks massive leverage; humans can bridge harnesses manually with handoff prompts today, but orchestration belongs to the agents themselves.

AxisCrossWeave turns cross-harness delegation into an **async, progressively disclosed protocol** behind one unified adapter: your host dispatches peer `Model × Harness` units in the background, stays unblocked with a clean context window, and pulls live status or full execution traces only when needed. Reach for `/acw-<harness>` for ad-hoc dispatches, or codify recurring multi-step loops into reusable, host-agnostic workflows with [`acw-swarm`](#acw-swarm).

![Why AxisCrossWeave minimalist line-art diagram: moving from manual handoff ("You are the router") to AxisCrossWeave ("Agents orchestrate peers") across Model × Harness units with async progressive disclosure](assets/why.png)

## Core CUJs

### Basic dispatch: one command, zero plumbing

Invoke `/acw-<harness>` (or `/acw:<harness>` in Claude Code, `$acw:<harness>` in Codex) and specify any target **model**, **reasoning effort**, or **timeout** right in your prompt:

```text
/acw-codex Use sol (high effort, 20m timeout) to review src/webhook/ and flag real edge cases.
```

> [!TIP]
> **Handled automatically under the hood (no need to manage this yourself):** Your host agent autonomously frames context (inline text or `--prompt-file`), launches a detached background session (`send`), monitors progress non-blockingly (`wait` / bounded `observe`, inspecting full trajectory logs only if needed), and collects the result—or resumes the same session (`continue`) for follow-up turns.

### Unified live sidebar (`agy` & `dsh`)

Installing on **Antigravity (`agy`)** or **DeepSeek Harness (`dsh`)** adds the unified AxisCrossWeave sidebar panel—tracking live background runs across all connected harnesses, inspecting Q&A outputs, and aggregating sibling Git worktrees (`wt:*`) in one view ([Install ↓](#install)):

<p align="center">
  <img src="assets/sidebar-extension.png" width="420" alt="Unified ACW sidebar inside Antigravity (agy) and DeepSeek Harness (dsh): /acw-* quick commands with official host icons, and session / workspace / workflow task views tracking Codex, Claude Code, Antigravity and DeepSeek Harness runs">
</p>

<a id="acw-panel"></a>

### Standalone host panel (`acw panel`)

`acw panel` starts a local, optional dashboard with a dark, console-style UI. It scans every supported harness on the machine and puts host selection next to the exact same task board used by the `agy` / `dsh` sidebars:

```bash
acw panel                       # opens http://127.0.0.1:<port>/?token=<random>
acw panel --home /Users/me --cwd /path/to/repo --no-open --json
npm run panel                   # equivalent to `acw panel`
```

<p align="center">
  <img src="assets/acw-panel.png" width="760" alt="ACW standalone host panel: discovered-host cards on the left, task board with session / workspace / workflow views on the right, dark console styling">
</p>

- **Three-layer scan**: CLI binaries (resolved with `resolveTargetBinary` + concurrent, timeout-bounded `--version` probes, 30 s cache), host app / config traces, and acw plugin mounts (manifests + version drift). Statuses: `ready`, `plugin_only`, `app_only`, `needs_install`, `unavailable`. Cards show each host's official pixel icon, name and major version — driven by live scan data, not a hardcoded list.
- **Host selection**: click anywhere on a card to select it (the dispatch form defaults to the first usable host), copy the `/acw-<target>` command, dispatch a task, or install / update that host's plugin (explicit confirmation required). Unusable targets are disabled in the selector.
- **`/acw` command palette**: type `/acw` in the task prompt to pick from every command exposed by the live host list, or prefix a task with `/acw-<host>` (e.g. `/acw-codex review this diff`) to invoke that command directly. `/acw-swarm` ("蜂群") is a selectable panel-only host backed by the bundled `acw_swarm` tool — paste a `/acw-*` directive chain to fan out a swarm with no peer CLI required.
- **Task board**: the existing `AcwBoard.mount()` widget is embedded unchanged — session / workspace / swarm views, flow diagrams, details and cancellation all behave identically, and panel-dispatched jobs appear under **this session** via a stable panel session id. Each task card has a delete action that permanently removes the job and its artifacts (running jobs must be cancelled first). A "global tasks" view aggregates `~/.acw/trajectories` across workspaces.
- **Local and safe**: bound to `127.0.0.1`, `no-store`, random token on write APIs, workspace allowlist, read-only by default. Zero runtime dependencies, no new persistent state, no changes to CLI / MCP contracts.
- Use `--home` (or `ACW_PANEL_HOME`) when the shell's `$HOME` differs from the real user directory, otherwise plugin mounts may be missed. `ACW_PANEL_TOKEN` can pin the token. `acw panel --json` prints `url`, `token`, `session_id`, `home` and `workspace` for scripting.

### Cross-ecosystem workflows

- <img src="assets/badges/cuj-parallel-review.svg" height="18" alt="Parallel Review"> **Fan out 2× Sol slice reviews from Carbon** _(Antigravity → 2× Codex)_ — Split deep code reviews across modules without blocking local tests; staggered async results merge cleanly on wakeup:

  > `/acw-codex` _"Fan out 2 `sol` reviews across `webhook/` and `retry/` for real bugs."_

  ![Gemini 4 Carbon uses 2 GPT-6.2-Sol reviewers to audit webhook/ & retry/ in parallel without blocking](assets/cuj-carbon-sol.svg)

- <img src="assets/badges/cuj-second-brain.svg" height="18" alt="Second Brain"> **Multi-turn Carbon second brain for Astra** _(Codex ⇄ Antigravity)_ — Stress-test migration plans against a second model family and follow up in the same session while staying unblocked locally:

  > `$acw:agy` _"Ask `carbon` to stress-test `docs/plan.md`, propose a cleaner route, and verify crash recovery."_

  ![GPT-6.2-Astra consults Gemini 4 Carbon across 2 turns to stress-test docs/plan.md & verify crash safety](assets/cuj-astra-carbon.svg)

- <img src="assets/badges/cuj-computer-use.svg" height="18" alt="Computer Use"> **Live browser & GUI testing via Terra** _(Claude Code → Codex)_ — Keep code and unit-test orchestration in **Claude Sonnet**, while **GPT-6.1-Terra** drives the live browser to catch layout bugs:

  > `/acw:codex` _"Have `terra` open the local app and walk through the checkout coupon flow."_

  <img src="assets/cuj-claude-terra-en.gif" width="540" alt="Claude Sonnet uses GPT-6.1-Terra to drive the browser GUI, test SAVE20 at 375px, and catch a mobile CTA bug">

<details>
<summary>More workflows (quota offloading & multi-stage research pipeline)</summary>

- <img src="assets/badges/cuj-fast-sidecars.svg" height="18" alt="Fast Sidecars"> **Offload repo scans & race checks to protect Fable quota** _(Claude Code → Antigravity + DeepSeek Harness)_ — Save scarce flagship context and quota by delegating repo surveys and concurrency checks simultaneously:

  > _"Map auth token refresh with `hydrogen` and verify 401 race conditions with `v4.1-flash`."_

  ![Claude Fable offloads auth mapping to Gemini 4 Hydrogen & race checks to DeepSeek V4.1 Flash in parallel](assets/cuj-fanout-sidecars.svg)

- <img src="assets/badges/cuj-full-pipeline.svg" height="18" alt="Full Pipeline"> **End-to-end research & review pipeline from Carbon** _(Antigravity ⇄ Codex + ×N Antigravity)_ — Drive a full plan → gate → bulk experiment → final audit → fix pass loop across **Astra**, **Hydrogen ×N**, and **Sol**:

  > _"Have `astra` review my spec, fan out `hydrogen` across all experiment configs, audit with `sol`, and send `sol`'s fixes back to `hydrogen` for one final pass."_

  ![Carbon (host) plans with Astra, fans out Hydrogen ×N, audits via Sol, and passes fixes to Hydrogen](assets/cuj-research-pipeline.svg)

</details>

<a id="acw-swarm"></a>

## <img src="assets/icons/acw-swarm.svg" width="22" height="22" alt=""> acw-swarm

Unlike vendor-locked workflows tied to a single coding app or proprietary DSL, `acw-swarm` is an open, cross-harness workflow layer: write a routine once in `.acw/flows/<name>/flow.mjs` (or `~/.acw/flows/`, plain `.mjs` with native `.md` prompt imports and zero runtime dependencies), trigger it from any host, and compose across any `Model × Harness` using four primitives mapped to foundational [effective agent workflow patterns](https://www.anthropic.com/research/building-effective-agents):

| Primitive                       | What it does                                                                                                                                                                                                                                                                   |
| :------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`agent(spec, opts)`**         | **Prompt chaining, routing & sectioning** — stateless `Model × Harness` unit (`effort`, `readonly`, JSON `schema` self-repair, `{ cwd }`). `.run()` returns a resumable `Session` (`.continue()`, `.touches()`, `.diff`) composed with plain `await`, `if`, and `Promise.all`. |
| **`synthesize(prompt, opts)`**  | **Parallelization (voting)** — runs diverse `agents` independently in parallel (`readonly`) without anchoring each other, then merges consensus and trade-offs via `synthesizer`.                                                                                              |
| **`orchestrate(prompt, opts)`** | **Orchestrator-workers** — a central `lead` dynamically breaks down open-ended tasks at runtime, delegates `0..N` parallel subtasks across `workers`, and returns `lead`'s resumable `Session`.                                                                                |
| **`refine(session, opts)`**     | **Evaluator-optimizer** — iterative loop where `evaluator` (agent or JS fn) audits L0 git manifests and feeds rework back into the generator's `session` via `.continue()` until `pass` or P0 `blocked`.                                                                       |

> `/acw-swarm` _"Run `dev` to fix retry lock bounds (#20)."_

**Directive chains — no `.mjs` needed.** Write the workflow straight into the
request and `acw_swarm` builds an ordered pipeline at runtime. Each
`/acw-<target>` token is one step, the text up to the next token is its task,
every step receives all previous steps' outputs as context, and `acw_wait`
returns a Markdown report of the whole chain:

> `/acw-swarm 使用 /acw-codex审查代码  /acw-cursor复查代码  /acw-claude给出总结`

Use `acw_swarm({ cwd, flow: "directive", prompt: "<the chain>" })` (or
`acw flow directive --stdin --json` with the chain on stdin). `flow` may be
omitted when the chain is in `prompt`; `auto` / `inline` / `chain` / `pipeline`
are aliases, and the chain can also be passed in the `flow` slot directly.
`$acw:codex`, `/acw:codex`, `acw-codex` work too, and Chinese task text can be
glued right onto a token (`/acw-codex审查代码`). A `只读` / `read-only` in the
leading text makes every step read-only; inside one step's text it scopes to
that step only. Named `.mjs` flows are never hijacked, even if their prompt
mentions `/acw-codex` in prose. `acw flow list --json` reports it under
`builtins: [{ name: "directive" }]`.

**Parallel stages.** Mark each step in a batch with `并行` / `同时` / `parallel`:
same-target marked steps collapse into one parallel stage (a `Promise.all` fork),
sharing only the previous stage's outputs — never each other's. A `汇总` /
`总结` / `串行` keyword or a different target closes the batch with a join:

> `/acw-swarm 使用 /acw-codex审查代码  /acw-cursor并行复查A  /acw-cursor并行复查B  /acw-claude汇总给出总结`

![Animated acw-swarm directive chain: one /acw-swarm request is parsed into a serial codex step, a parallel two-branch cursor fork/join stage, and a serial claude summary; the workflow view lights each node running then done, and acw_wait returns a Markdown report](assets/cuj-acw-swarm-directive.svg)

For named `.mjs` flows, the detached runner also profiles stage bottlenecks —
launch `dev/flow.mjs` out-of-process across Cursor Agent CLI (account default)
and GPT-6.2-Sol (high) and inspect the proportional swimlane trace:

![Animated acw-swarm demo: launch dev/flow.mjs detached from your coding app across Cursor Agent CLI (account default) and GPT-6.2-Sol (high), rendering a proportional swimlane trace and stage bottleneck profile](assets/cuj-acw-swarm.svg)

Your host agent runs the workflow detached out-of-process (or can author a new flow for you), keeps your context window clean, and profiles stage bottlenecks automatically (with optional PR-ready Mermaid traces via `trace.upsertIn(prBody)`). See [`.acw/flows/review/flow.mjs`](.acw/flows/review/flow.mjs) for this repo's live parallel review + simplify flow.

<details>
<summary>Full example: end-to-end feature workflow composing all 4 primitives (<code>.acw/flows/ship/flow.mjs</code>)</summary>

```js
import { agent, synthesize, orchestrate, refine } from 'acw/flow';
import specPrompt from './spec.md'; // colocated .md/.txt files import directly as UTF-8 strings

// `cursor` has no model aliases or `--effort` flag; it inherits the account's default model.
const architect = agent('cursor', { readonly: true });
const secAuditor = agent('codex/gpt-6.2-sol', { effort: 'high', readonly: true });
const techLead = agent('cursor');
const moduleCoder = agent('cursor', {
  description: 'Implement scoped module edits and unit tests.',
});

export default async ({ prompt: taskPrompt }) => {
  // 1. Parallelization (voting): unanchored multi-model analysis -> unified plan
  const plan = await synthesize(`${specPrompt}\n\n${taskPrompt}`, {
    agents: [architect, secAuditor],
    synthesizer: architect,
    stage: 'plan',
  });

  // 2. Orchestrator-workers: central lead dynamically delegates to workers -> resumable Session
  let leadSession = await orchestrate(plan.text, {
    lead: techLead,
    workers: { coder: moduleCoder, explorer: architect },
    stage: 'implement',
  });

  // 3. Evaluator-optimizer: iterative audit & rework over compact L0 git manifests
  leadSession = await refine(leadSession, {
    evaluator: secAuditor,
    criteria: 'Follow REVIEW.md. Flag real bugs and race conditions only.',
    maxRounds: 2,
    stage: 'review',
  });
  if (leadSession.blocked) return leadSession; // halt only on true P0 blockers

  // 4. Prompt chaining: resume the same lead session to run gates & summarize
  return await leadSession.continue('Run full test gates and summarize the changes.', {
    stage: 'verify',
  });
};
```

</details>

## Install

Requires **Node.js `>= 20.6`** plus whichever coding agent CLIs you want to connect (`agy`, `claude`, `codex`, `dsh`, `grok`, `cursor-agent`, `kiro-cli`).

Kiro CLI is a one-liner: `curl -fsSL https://cli.kiro.dev/install | bash` (or `brew install kiro-cli`), then `kiro-cli login`. Headless runs need a stored login or `KIRO_API_KEY`, and `acw doctor --check` reports Kiro as `READY` only when `kiro-cli chat --help` exposes the flags acw relies on.

> [!TIP]
> <img src="assets/icons/acw-pixel.svg" width="16" height="16" alt=""> **Recommended — For agents:** Paste this into any coding agent to let it detect your environment, install AxisCrossWeave, and verify CLI contracts automatically:
>
> ```text
> Read the raw text of https://raw.githubusercontent.com/maplebluewei/acw/master/docs/INSTALL_FOR_AGENTS.md
> (curl it — do not work from a summary) and follow it to install and verify AxisCrossWeave for the harness you are running in.
> Respond in the user's language.
> ```

<details>
<summary>Manual install (per harness)</summary>

**Antigravity (`agy`)**

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host agy
```

**Claude Code (`claude`)**

```bash
claude plugin marketplace add maplebluewei/acw
claude plugin install acw@acw
```

**OpenAI Codex (`codex`)**

```bash
codex plugin marketplace add https://github.com/maplebluewei/acw
codex plugin add acw@acw
```

**DeepSeek Harness (`dsh`)**

```bash
dsh plugin --profile desktop add github:maplebluewei/acw
```

_(Or in the DeepSeek Harness desktop app: **Plugins** → install from `github:maplebluewei/acw`.)_

**Grok Build (`grok`)**

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host grok
grok plugin uninstall acw
grok plugin install ~/.acw/grok-plugin --trust
```

This generates a self-contained plugin at `~/.acw/grok-plugin/` with `skills/acw-*` and `commands/acw-*.md`, so Grok Build registers `/acw-codex`, `/acw-swarm`, … as slash commands. Grok names plugin skills after their frontmatter `name` and only qualifies them with the plugin name on collisions, so installing the repository root directly from a marketplace instead exposes bare `/kiro`, `/cursor` names. Restart Grok Build to load the generated plugin.

**Cursor (Agent Plugins 1.0.0)**

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host cursor
```

This writes a self-contained Agent Plugin to `~/.cursor/plugins/local/acw/` — a strict 1.0.0 `plugin.json`, a root `mcp.json`, and `skills/` exposing `/acw-*` skills plus the `acw` MCP server. Open **Customize → Plugins** or reload the window to load it. The repository root also ships the same spec-conformant `plugin.json` + `mcp.json`, so it can be imported as a plugin from GitHub by any Agent Plugins–compatible client. The Cursor Agent CLI (`agent`, installed via `curl https://cursor.com/install -fsS | bash` + `agent login`) remains available as a delegation target with `send --to cursor`.

**Kiro CLI (Agent Skills + custom agent)**

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host kiro
```

This writes global Agent Skills to `~/.kiro/skills/acw-*/SKILL.md` (so `/acw-codex`, `/acw-swarm`, … work as slash commands), a global custom agent at `~/.kiro/agents/acw.json` (standing instructions + `@acw` toolset + pre-approved `mcp acw/*` and `skill acw-*` rules), and merges the `acw` stdio server into `~/.kiro/settings/mcp.json`. Start it with `kiro-cli --agent acw chat`; the default agent also picks up the skills on its own.

**WorkBuddy (`workbuddy`)**

```bash
git clone https://github.com/maplebluewei/acw.git ~/.acw/repo
node ~/.acw/repo/bin/acw.mjs install --host workbuddy
```

This installs user-level skills into `~/.workbuddy/skills/` (`acw-panel` for "open the acw board", plus `acw-<target>`, `acw-swarm`, and `acw-jobs`) and merges the `acw` stdio server into `~/.workbuddy/mcp.json`. Only the generated `acw-*` skills are replaced; other skills and the `acw-panel` runtime state are preserved. After installation, open the connector management page and click **Trust** on the new `acw` custom connector to activate the MCP server.

</details>

<details>
<summary>Upgrading & diagnostics</summary>

- **Antigravity (`agy`)**: `git -C ~/.acw/repo pull --ff-only && node ~/.acw/repo/bin/acw.mjs install --host agy`
- **Claude Code (`claude`)**: `claude plugin marketplace update acw && claude plugin update acw@acw`
- **OpenAI Codex (`codex`)**: `codex plugin marketplace upgrade && codex plugin add acw@acw`
- **DeepSeek Harness (`dsh`)**: `dsh plugin --profile desktop add 'github:maplebluewei/acw#<tag-or-commit>'`
- **Grok Build (`grok`)**: `git -C ~/.acw/repo pull --ff-only && node ~/.acw/repo/bin/acw.mjs install --host grok && grok plugin update acw` (then restart Grok Build)
- **Cursor**: `git -C ~/.acw/repo pull --ff-only && node ~/.acw/repo/bin/acw.mjs install --host cursor` (then reload the window)
- **Kiro CLI**: `git -C ~/.acw/repo pull --ff-only && node ~/.acw/repo/bin/acw.mjs install --host kiro` (then start a new `kiro-cli` session)
- **WorkBuddy**: `git -C ~/.acw/repo pull --ff-only && node ~/.acw/repo/bin/acw.mjs install --host workbuddy` (then start a new conversation to load the skills)

Claude Code, Codex, and Cursor cache plugins by version and require a restart after upgrading. Run `node <acw-repo>/bin/acw.mjs doctor --check` (zero tokens) at any time to verify installed CLI binaries and flag contracts; see [docs/INSTALL_FOR_AGENTS.md](docs/INSTALL_FOR_AGENTS.md) for cache-refresh and Windows notes.

</details>

## Harnesses

| Harness                         | Ecosystem                   | Invocation | Built-in model shortcuts                                       |
| ------------------------------- | --------------------------- | ---------- | -------------------------------------------------------------- |
| **Antigravity** (`agy`)         | Google · Gemini & Claude    | `/acw-*`   | `neon`, `carbon`, `hydrogen`, `opus`, `sonnet`                 |
| **Codex** (`codex`)             | OpenAI · GPT                | `$acw:*`   | `sol`, `terra`, `astra`, `luna`, `spark`                       |
| **Claude Code** (`claude`)      | Anthropic · Claude          | `/acw:*`   | `sonnet`, `opus`, `haiku`, `fable`                             |
| **DeepSeek Harness** (`dsh`)    | DeepSeek & custom providers | `/acw-*`   | `v4.1-flash` / `flash`, `v4-pro` / `pro`, `<provider>/<model>` |
| **Grok Build** (`grok`)         | xAI · Grok                  | `/acw-*`   | `build`, `fast`                                                |
| **Cursor Agent CLI** (`cursor`) | Cursor · multi-provider     | `/acw-*`   | `auto` (inherit) / full model IDs                              |
| **Kiro CLI** (`kiro`)           | AWS · Kiro                  | `/acw-*`   | `auto` (inherit) / full model IDs                              |

Omitting `--model` (or passing `inherit`/`auto`) makes acw leave the flag off so the host CLI chooses its own default. Every dispatch records a snapshot of that default as `effective_model` (with `effective_model_source`) on the job record, the spec file and `--json` output; the task sidebar then renders the concrete id (e.g. `composer-2.5`) instead of an ambiguous `default`. Because the snapshot is a probe rather than a pinned `--model`, the "inherited, not explicitly chosen" nuance stays in the card's tooltip. Probes are read-only and timeout-bounded — `~/.codex/config.toml`, `~/.claude/settings*.json`, `~/.cursor/cli-config.json`, `~/.kiro/settings/cli.json`, `~/.grok/agent-host/models_cache.json`, `~/.dsh/profiles/*/cordis*.yml` (plus `~/.grok/config.json` / `~/.agy/config.json`), with `agent --list-models`, `grok models` and `kiro-cli chat --list-models --format json` as slower CLI fallbacks — and a failed probe never blocks a dispatch. Sources are `explicit`, `override`, `env`, `host_config`, `host_cli`, `acw_default` or `unresolved`. Where a harness exposes no reliable default, pin it with `ACW_EFFECTIVE_MODEL_<TARGET>` or `defaults.<target>.effectiveModel` in `~/.acw/config.json`; jobs recorded before this feature have no snapshot and keep rendering as `inherit`.

Cursor has no built-in model aliases and no `--effort` flag: `auto` keeps the account default (no `--model` emitted), full IDs come from `agent models`, and custom aliases can be added under `mappings.cursor` in `~/.acw/config.json`. Read-only delegation uses `--mode ask` (plain `-p` can still write files). Every run also passes `--trust`: `-p` does **not** skip the workspace-trust gate, so without it a first delegation into an unseen directory dies with `Workspace Trust Required` before any JSON is emitted (`--force` happens to satisfy the same gate, but it is a command-approval flag and must never ride along with `--mode ask`).

Claude Code 2.0.x predates `--effort`, `--no-session-persistence`, `--restricted` and `--permission-prompts`. acw probes `claude --help` once per run and drops whichever of those four the installed CLI does not advertise, so a 2.0.x install degrades (no effort override, no session-persistence suppression) instead of dying on `error: unknown option`. `acw doctor --check` reports such a CLI as `OK (… ; older CLI, skipped …)`.

Kiro runs through `kiro-cli chat --v3 --no-interactive --output-format=stream-json` with the prompt on stdin, and acw adds `--trust-workspace` so headless runs never stall on the "Trust this workspace?" prompt. `auto` keeps `chat.defaultModel` (no `--model` emitted); list IDs with `kiro-cli chat --list-models` or add aliases under `mappings.kiro`. `--effort` is forwarded only when you set it explicitly. Because Kiro has no `--mode ask`, read-only delegation is enforced with `--trust-tools=fs_read,grep,glob,code,introspect`, which denies every write/shell tool in non-interactive mode.

_More harnesses are on the way—AxisCrossWeave's driver layer is designed to plug in additional coding agent CLIs cleanly._

## How It Works

The timeline below follows a background task from dispatch to completion. Your host agent delegates a peer `Model × Harness` unit via `send`, waits non-blockingly (`wait` / batch `WaitAll`), inspects a bounded `<= 8 KiB` activity snapshot via `observe` only when needed, collects the clean report and diff, and can resume the exact same native session via `continue`:

[![AxisCrossWeave async delegation and progressive disclosure lifecycle: host dispatches a peer Model x Harness via send, waits non-blockingly, observes bounded <= 8 KiB snapshots on demand, and resumes via continue](assets/integration.png)](assets/integration.svg)

Full peer stream logs live out-of-tree under `~/.acw/trajectories/` so your repo stays clean. Wait expiry leaves the detached worker running; `cancel <id>` terminates the job and its descendant process group cleanly.

## How AxisCrossWeave Compares

| Approach                                       | Representative Tools                         | Core Difference from AxisCrossWeave                                                                                                                                                                                  |
| :--------------------------------------------- | :------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **One-way bridge plugins**                     | `openai/codex-plugin-cc`                     | Scoped to calling a single peer from one host (e.g., Claude Code → Codex). AxisCrossWeave is **symmetric across all 7 harnesses**, adding batch `WaitAll`, unified worktree sidebars, and programmable `acw-swarm`.  |
| **Centralized agent workbenches**              | T3 Code, Orca, Multica, AgentsRoom           | Standalone desktop ADEs or web boards where humans switch sessions in a new UI. AxisCrossWeave is a **decentralized plugin & CLI**: stay in your primary client and let your host agent dispatch peers on demand.    |
| **API proxies & model routers**                | `claude-code-router`, `9router`, CLIProxyAPI | Swap raw model APIs behind one client shell, losing native tool loops and client-only capabilities. AxisCrossWeave invokes official native headless CLIs locally, preserving full **`Model × Harness`** co-training. |
| **Manual Git worktrees & copy-paste handoffs** | Shell scripts, manual terminal tabs          | Humans manually copy prompts, watch runs, and relay diffs. AxisCrossWeave automates non-blocking background runs (`send`/`wait`), bounded `<= 8 KiB` snapshots (`observe`), and multi-stage `acw-swarm` pipelines.   |

## FAQ

### Can I call OpenAI Codex from Claude Code (and vice versa)?

Yes. AxisCrossWeave supports bidirectional, peer-to-peer delegation across **Antigravity (`agy`)**, **OpenAI Codex (`codex`)**, **Claude Code (`claude`)**, **DeepSeek Harness (`dsh`)**, **Grok Build (`grok`)**, **Cursor Agent CLI (`cursor`)**, and **Kiro CLI (`kiro`)** via native host slash commands (`/acw:codex` in Claude Code, `$acw:claude` or `$acw:agy` in Codex, `/acw-*` in Antigravity, DSH, Cursor, Kiro CLI, and Grok Build) and its stdio MCP server.

### How do I orchestrate Claude Code, Codex, and Antigravity together in one workflow?

Use `/acw-<harness>` for ad-hoc background dispatches, or save recurring multi-step pipelines in `.acw/flows/<name>/flow.mjs` with `acw/flow` (`agent`, `synthesize`, `orchestrate`, `refine`) and trigger them from any host via `/acw-swarm`.

### Does AxisCrossWeave require a new IDE, API keys, or reverse proxies?

No. AxisCrossWeave runs locally as a pure ESM Node.js CLI, native plugin, and MCP server on top of the official CLIs you already authenticate (`agy`, `codex`, `claude`, `dsh`, `grok`, `cursor-agent`, `kiro-cli`), reusing your existing subscriptions without proxying credentials.

### How does AxisCrossWeave avoid bloating my main context window?

Detached background workers write raw event streams out-of-tree under `~/.acw/trajectories/`. Your host agent stays unblocked, pulls bounded `<= 8 KiB` `observe` snapshots only when needed, and receives concise final deliverables—or compact L0 git change manifests during `refine()` loops.

### Why is there no `.cursor-plugin/` directory?

Cursor supports the vendor-neutral [Agent Plugins 1.0.0](https://agent-plugins.org/) standard, which discovers `plugin.json`, `skills/`, and `mcp.json` at the **plugin root** — no client-specific hidden directory needed. `acw install --host cursor` generates exactly that layout under `~/.cursor/plugins/local/acw/`, and the checkout root carries the same manifest so the repo can be imported from GitHub. `.claude-plugin/` / `.codex-plugin/` / etc. remain for clients with their own private formats; `/acw-*` skills and the `acw` MCP server behave identically in Cursor.

### Is there a UI for dispatching tasks outside a coding host?

Yes — run `acw panel` ([details](#acw-panel)) for a browser dashboard that discovers installed harnesses, dispatches tasks and shows the same live task board as the `agy` / `dsh` sidebars. It is optional, local-only (`127.0.0.1` + token) and changes no CLI / MCP contracts. For in-host use, keep using `/acw-<harness>` slash commands or the sidebar.

## Roadmap

- [ ] **Cross-machine peer delegation over SSH** — Fire-and-collect async task handoff across machines (LAN / Tailscale) via short-lived SSH, keeping remote credentials and execution isolated without long-lived connections.

## References and License

- **Community** — [LINUX DO](https://linux.do/) (_Where possible begins_, a developer & AI community).
- **License** — [MIT](LICENSE) © 2026 maplebluewei · Release notes in [`docs/releases/`](docs/releases/) · Architecture & contributor guide in [`AGENTS.md`](AGENTS.md).
