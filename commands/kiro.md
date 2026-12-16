---
description: Delegate a task to Kiro CLI (`kiro-cli`) through AxisCrossWeave.
---

Use the Skill tool to load the `acw:kiro` skill from the acw plugin, then follow it
exactly — it is the source of truth for tool arguments and target boundaries.

This is the Kiro CLI target pinned to the V3 agent harness, suited to repository
research, code review, scoped implementation, and refactors. Model shortcuts:
`auto`.

Quick path via the bundled `acw` MCP tools (preferred over raw shell commands):

- `acw_send({ cwd, to: "kiro", prompt: "<task>", readonly: true|false })` →
  `acw_wait({ cwd, id: "<job_id>", timeout: "20m" })`
- `acw_observe` for progress, `acw_continue` for a follow-up turn, `acw_cancel`
  to cancel, `acw_ask` for a synchronous one-shot question.

Other acw commands: `/acw:agy`, `/acw:claude`, `/acw:codex`, `/acw:cursor`,
`/acw:dsh`, `/acw:grok`, `/acw:swarm`.

Request: $ARGUMENTS

If no request was supplied, list the commands above and ask which one to use.
