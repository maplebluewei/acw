---
description: Delegate a task to DeepSeek Harness (`dsh`) through AxisCrossWeave.
---

Use the Skill tool to load the `acw:dsh` skill from the acw plugin, then follow it
exactly — it is the source of truth for tool arguments and target boundaries.

This is the DeepSeek Harness CLI target, suited to repository research,
verification, second-opinion debugging, and implementation. Model shortcuts:
`flash`, `pro`, `v4.1-flash`, `v4-pro`.

Quick path via the bundled `acw` MCP tools (preferred over raw shell commands):

- `acw_send({ cwd, to: "dsh", prompt: "<task>", readonly: true|false })` →
  `acw_wait({ cwd, id: "<job_id>", timeout: "20m" })`
- `acw_observe` for progress, `acw_continue` for a follow-up turn, `acw_cancel`
  to cancel, `acw_ask` for a synchronous one-shot question.

Other acw commands: `/acw:agy`, `/acw:claude`, `/acw:codex`, `/acw:cursor`,
`/acw:grok`, `/acw:kiro`, `/acw:swarm`.

Request: $ARGUMENTS

If no request was supplied, list the commands above and ask which one to use.
