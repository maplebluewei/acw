---
description: Delegate a task to Google Antigravity (`agy`) through AxisCrossWeave.
---

Use the Skill tool to load the `acw:agy` skill from the acw plugin, then follow it
exactly — it is the source of truth for tool arguments and target boundaries.

This is the Google Antigravity CLI target, suited to repository-wide research,
multimodal / large-context analysis, review, and implementation. Model shortcuts:
`neon`, `carbon`, `hydrogen`, `opus`, `sonnet`.

Quick path via the bundled `acw` MCP tools (preferred over raw shell commands):

- `acw_send({ cwd, to: "agy", prompt: "<task>", readonly: true|false })` →
  `acw_wait({ cwd, id: "<job_id>", timeout: "20m" })`
- `acw_observe` for progress, `acw_continue` for a follow-up turn, `acw_cancel`
  to cancel, `acw_ask` for a synchronous one-shot question.

Other acw commands: `/acw:claude`, `/acw:codex`, `/acw:cursor`, `/acw:dsh`,
`/acw:grok`, `/acw:kiro`, `/acw:swarm`.

Request: $ARGUMENTS

If no request was supplied, list the commands above and ask which one to use.
