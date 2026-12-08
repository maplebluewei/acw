---
description: Run or inspect a programmable cross-harness AxisCrossWeave flow.
---

Use the Skill tool to load the `acw:flow` skill from the acw plugin, then follow it
exactly — it defines the `agent`, `synthesize`, `orchestrate`, and `refine`
primitives, the flow file layout, and the trace format.

Quick path via the bundled `acw` MCP tools (preferred over raw shell commands):

- `acw_flow({ cwd, flow: "<name-or-path>", prompt: "<prompt>" })` →
  `acw_wait({ cwd, id: "<flow-id>", timeout: "30m" })`
- `acw flow trace [<flow-id>] --markdown` for the Mermaid execution trace.

Flows live in `<workspace>/.acw/flows/<name>/flow.mjs` or
`~/.acw/flows/<name>/flow.mjs`, or can be passed as an explicit `.mjs` path.

Point-to-point delegation commands: `/acw:agy`, `/acw:claude`, `/acw:codex`,
`/acw:cursor`, `/acw:dsh`, `/acw:grok`, `/acw:kiro`.

Request: $ARGUMENTS

If no request was supplied, list saved flows and ask what to run.
