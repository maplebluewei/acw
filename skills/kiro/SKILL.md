---
name: kiro
description: Point-to-point headless delegation to Kiro CLI (`kiro-cli`) via AxisCrossWeave ($acw:kiro). Delegate repository research, code review, scoped implementation and refactors to Kiro on the V3 agent harness while keeping its native toolchain and workspace permissions. Model shortcuts include `auto`.
---

# $acw:kiro — Delegate to Kiro CLI (`kiro-cli`)

`$acw:kiro` is a **persona-free** point-to-point delegation primitive. State the concrete task directly in `prompt`, and select `readonly: true` (research/review/verification) vs `readonly: false` (default writable workspace edits). Runs `unrestricted` by default unless `restricted: true` or `config.json` opts into OS sandboxing.

Every run pins the V3 agent harness (`chat --v3 --no-interactive --output-format=stream-json --trust-workspace`), so a delegated job never drifts onto the V2 harness that headless runs default to. stdout carries the run's ACP events as JSON Lines.

## 1. Preferred Path: Bundled `acw` MCP Tools

Always prefer the bundled `acw` MCP tools over raw shell command calls—they run outside host command sandboxing and block cleanly inside a single tool call without polling overhead:

1. **Dispatch (`acw_send`):**
   Call MCP tool `acw_send` with:
   - `cwd`: **required** absolute path of your current repository/workspace
   - `to`: `"kiro"`
   - `prompt`: your task instructions
   - `readonly`: `true` for read-only inspection/review, `false` (default) when file edits are allowed
   - `restricted` *(optional)*: `true` to narrow the trusted tool set (defaults to `unrestricted`)
   - `model` *(optional)* / `effort` *(optional)* / `raw` *(optional)* / `timeout` *(optional, e.g. `"60m"`)*
   - **Models & effort (verbatim shortcut contract)**: pass user model shortcuts **verbatim** to `model` / `--model` (`auto`), pass explicit full model IDs or `<provider>/<model>` verbatim when specified, or omit `model` / `--model` when unspecified so `acw` uses effective target defaults (defaults to `auto` (inherit) so no `--model` is sent and Kiro's `chat.defaultModel` is kept; list real IDs with `kiro-cli chat --list-models`, or define `mappings.kiro` in your config). **Never guess or expand version numbers or append effort suffixes on the host side**—Kiro only accepts effort levels the selected model supports, so `acw` forwards `--effort` only when you pass one of `low|medium|high|xhigh|max` explicitly.

2. **Collect (`acw_wait`):**
   Call MCP tool `acw_wait` with `{ "cwd": "<workspace>", "id": "<job_id>", "timeout": "20m" }` (or `{ "cwd": "<workspace>", "ids": ["<id1>", "<id2>"], "timeout": "20m" }` for batch WaitAll).
   - `acw_wait` blocks quietly until the detached worker(s) finish and returns `status` + full deliverable outputs in one shot.
   - **Batch vs. separate `acw_wait`:** pass `ids: [id1, id2, ...]` when the next step needs all parallel outputs together (e.g., merging multi-module reviews or validating parallel subtasks together)—wakes the host only once. Issue separate `acw_wait` calls when parallel jobs are independent with uneven runtimes (e.g., 2 min vs. 15 min) and you want to act on whichever finishes first.
   - If `exit_code === 2` (`status === "running"`), call `acw_wait` again (batch timeout returns bounded <= 8 KiB JSON without duplicating completed bodies).
   - If `exit_code === 5` (`status === "attention"`), ask the user before calling `acw_continue`.

3. **Follow-up / Peek / Fast Q&A:**
   - Multi-turn continuation in the same Kiro session: `acw_continue` (`cwd`, `id` or `last: true`, `prompt` with only the delta instruction) -> then `acw_wait` on the new job ID. acw resumes through `--resume-id`.
   - Mid-flight bounded snapshot (<= 8 KiB JSON with `phase` and `touched_files`): `acw_observe` (`cwd`, `id`).
   - Fast zero-tool foreground Q&A: `acw_ask` (`cwd`, `to: "kiro"`, `prompt`).
   - Cancel: `acw_cancel` (`cwd`, `id`).

4. **Kiro-Specific Boundaries:**
   - `readonly: true` maps to `--trust-tools=fs_read,grep,glob,code,introspect`; Kiro has no `--mode ask`, so anything outside that set is **denied** in non-interactive mode instead of waiting for approval. Pass `restricted: true` to narrow further to `fs_read`.
   - `restricted: true` on a writable run trusts `fs_read,fs_write`, and on the V3 harness the V2 name `fs_write` trusts the whole write capability, **deletes included**.
   - `--trust-tools` cannot approve Hook confirmations; a repository with `.kiro/hooks` needs `--trust-all-tools`, otherwise the run is denied.
   - Sub-agents need their `allow` rules in the parent agent's `permissions.rules`; `--trust-tools` alone does not cover them.
   - Preserve Kiro's `file:line` citations, observed facts vs inferences, and severity ordering verbatim, and never mask a failed delegation with a host-side substitute.
   - Hand a session back to a human with `kiro-cli chat --resume-id <sessionId>`.

## 2. CLI Fallback (only if `acw` MCP server is unavailable)

Run unsandboxed in your workspace directory:
```bash
node "<skill-dir>/../../bin/acw.mjs" send --to kiro [--readonly] --prompt "<task>"
node "<skill-dir>/../../bin/acw.mjs" wait <job-id...> --timeout 10m
```
