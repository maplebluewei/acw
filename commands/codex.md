---
description: Delegate a task to OpenAI Codex (`codex`) through AxisCrossWeave.
---

Use the Skill tool to load the `acw:codex` skill from the acw plugin, then follow
it exactly — it is the source of truth for tool arguments and target boundaries.

This is the OpenAI Codex CLI target, suited to code review, second-opinion
debugging, repository research, and scoped implementation. Model shortcuts:
`sol`, `terra`, `astra`, `luna`, `spark`.

Quick path via the bundled `acw` MCP tools (preferred over raw shell commands):

- `acw_send({ cwd, to: "codex", prompt: "<task>", readonly: true|false })` →
  `acw_wait({ cwd, id: "<job_id>", timeout: "20m" })`
- `acw_observe` for progress, `acw_continue` for a follow-up turn, `acw_cancel`
  to cancel, `acw_ask` for a synchronous one-shot question.

Other acw commands: `/acw:agy`, `/acw:claude`, `/acw:cursor`, `/acw:dsh`,
`/acw:grok`, `/acw:kiro`, `/acw:swarm`.

Request: $ARGUMENTS

If no request was supplied, list the commands above and ask which one to use.
