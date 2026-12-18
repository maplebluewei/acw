---
description: Run or inspect a programmable cross-harness AxisCrossWeave flow.
---

Use the Skill tool to load the `acw:swarm` skill from the acw plugin, then follow it
exactly — it defines the `agent`, `synthesize`, `orchestrate`, and `refine`
primitives, the flow file layout, and the trace format.

Quick path via the bundled `acw` MCP tools (preferred over raw shell commands):

- `acw_swarm({ cwd, flow: "<name-or-path>", prompt: "<prompt>" })` →
  `acw_wait({ cwd, id: "<flow-id>", timeout: "30m" })`
- `acw flow trace [<flow-id>] --markdown` for the Mermaid execution trace.

Flows live in `<workspace>/.acw/flows/<name>/flow.mjs` or
`~/.acw/flows/<name>/flow.mjs`, or can be passed as an explicit `.mjs` path.

**Directive chains need no `.mjs`.** When the request itself contains
`/acw-<target>` tokens — e.g. `使用 /acw-codex审查代码 /acw-cursor复查代码
/acw-claude给出总结` — call `acw_swarm({ cwd, flow: "directive", prompt: "<the
whole chain>" })` instead of looking for a flow file. Each token becomes one
ordered step, the text up to the next token is that step's task, every step
receives all previous steps' outputs as context, and `acw_wait` returns a final
Markdown report of the chain. `$acw:codex`, `/acw:codex` and `acw-codex` work
too, and Chinese task text may be glued onto a token (`/acw-codex审查代码`).
Each step may specify `--model <id>` / `--effort <level>` (or `/acw-agy/<id>`
and `<id>模型`); the option is removed from the task text and passed to that
step's host CLI. To run several instances of the SAME host in parallel, speak
a count before the single token (`并行三个/acw-agy 分别review A、B、C`,
`并行两个 /acw-kiro ...`, `一个 /acw-cursor ...`; digits also work). A
comma/顿号-separated list is assigned one item per step; the runner tells each
step that it runs in parallel. A `然后把结果交给…` handoff is stripped from the
previous step. Steps marked `并行` (or count-expanded) with the same target form one
parallel stage; `汇总` / `总结` / `串行` or a different target closes it.
`flow` can be omitted when the chain is in `prompt`; `auto`,
`inline`, `chain` and `pipeline` are aliases. Pass the chain through verbatim —
do not rewrite it into a `.mjs` script or split it into separate point-to-point
delegations.
`acw flow list --json` reports it under `builtins: [{ name: "directive" }]`.

Point-to-point delegation commands: `/acw:agy`, `/acw:claude`, `/acw:codex`,
`/acw:cursor`, `/acw:dsh`, `/acw:grok`, `/acw:kiro`.

Request: $ARGUMENTS

If no request was supplied, list saved flows and ask what to run.
