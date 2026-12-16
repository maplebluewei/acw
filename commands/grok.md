---
description: Delegate a task to xAI Grok Build (`grok`) through AxisCrossWeave.
---

Use the Skill tool to load the `acw:grok` skill from the acw plugin, then follow it
exactly — it is the source of truth for tool arguments and target boundaries.

This is the xAI Grok Build CLI target, suited to repository research, fast code
review, real-time web/X research, second-opinion debugging, and scoped
implementation. Model shortcuts: `build`, `fast`.

Quick path via the bundled `acw` MCP tools (preferred over raw shell commands):

- `acw_send({ cwd, to: "grok", prompt: "<task>", readonly: true|false })` →
  `acw_wait({ cwd, id: "<job_id>", timeout: "20m" })`
- `acw_observe` for progress, `acw_continue` for a follow-up turn, `acw_cancel`
  to cancel, `acw_ask` for a synchronous one-shot question.

Other acw commands: `/acw:agy`, `/acw:claude`, `/acw:codex`, `/acw:cursor`,
`/acw:dsh`, `/acw:kiro`, `/acw:swarm`.

Request: $ARGUMENTS

If no request was supplied, list the commands above and ask which one to use.
