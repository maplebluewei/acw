---
name: cursor
description: Point-to-point headless delegation to Cursor Agent CLI (`cursor-agent` / `agent`) via AxisCrossWeave ($acw:cursor). Delegate repository research, code review, scoped implementation and refactors to the Cursor Agent CLI while keeping its native toolchain and workspace permissions. Model shortcuts include `auto`.
---

# $acw:cursor — Delegate to Cursor Agent CLI (`cursor-agent` / `agent`)

`$acw:cursor` is a **persona-free** point-to-point delegation primitive. State the concrete task directly in `prompt`, and select `readonly: true` (research/review/verification) vs `readonly: false` (default writable workspace edits). Runs `unrestricted` by default unless `restricted: true` or `config.json` opts into OS sandboxing.

Every invocation carries `--trust`. `-p` does not skip the workspace-trust gate, so a first delegation into a directory the CLI has never seen fails with `Workspace Trust Required` (exit 1, no JSON) unless the workspace is trusted or `--force` is present — and `--force` must not ride along with `--mode ask`, since it authorises command execution.

## 1. Preferred Path: Bundled `acw` MCP Tools

Always prefer the bundled `acw` MCP tools over raw shell command calls—they run outside host command sandboxing and block cleanly inside a single tool call without polling overhead:

1. **Dispatch (`acw_send`):**
   Call MCP tool `acw_send` with:
   - `cwd`: **required** absolute path of your current repository/workspace
   - `to`: `"cursor"`
   - `prompt`: your task instructions
   - `readonly`: `true` for read-only inspection/review, `false` (default) when file edits are allowed
   - `restricted` *(optional)*: `true` to opt into strict OS sandboxing (defaults to `unrestricted`)
   - `model` *(optional)* / `effort` *(optional)* / `raw` *(optional)* / `timeout` *(optional, e.g. `"60m"`)*
   - **Models & effort (verbatim shortcut contract)**: pass user model shortcuts **verbatim** to `model` / `--model` (`auto`), pass explicit full model IDs or `<provider>/<model>` verbatim when specified, or omit `model` / `--model` when unspecified so `acw` uses effective target defaults (defaults to `auto` (inherit) so no `--model` is sent and the Cursor account default is kept; upstream has no built-in model aliases, so pass full model IDs from `agent models` or define `mappings.cursor` in your config). **Never guess or expand version numbers (such as `gpt-6.0-*`) or append effort suffixes (such as `-medium`) on the host side**—always pass reasoning effort separately via `effort` / `--effort` (Cursor Agent CLI has no `--effort` flag, so acw ignores effort overrides for this target and emits no effort flag) and let `acw` resolve shortcuts deterministically at runtime.

2. **Collect (`acw_wait`):**
   Call MCP tool `acw_wait` with `{ "cwd": "<workspace>", "id": "<job_id>", "timeout": "20m" }` (or `{ "cwd": "<workspace>", "ids": ["<id1>", "<id2>"], "timeout": "20m" }` for batch WaitAll).
   - `acw_wait` blocks quietly until the detached worker(s) finish and returns `status` + full deliverable outputs in one shot.
   - **Batch vs. separate `acw_wait`:** pass `ids: [id1, id2, ...]` when the next step needs all parallel outputs together (e.g., merging multi-module reviews or validating parallel subtasks together)—wakes the host only once. Issue separate `acw_wait` calls when parallel jobs are independent with uneven runtimes (e.g., 2 min vs. 15 min) and you want to act on whichever finishes first.
   - If `exit_code === 2` (`status === "running"`), call `acw_wait` again (batch timeout returns bounded <= 8 KiB JSON without duplicating completed bodies).
   - If `exit_code === 5` (`status === "attention"`), ask the user before calling `acw_continue`.

3. **Follow-up / Peek / Fast Q&A:**
   - Multi-turn continuation in the same cursor session: `acw_continue` (`cwd`, `id` or `last: true`, `prompt` with only the delta instruction) -> then `acw_wait` on the new job ID.
   - Mid-flight bounded snapshot (<= 8 KiB JSON with `phase` and `touched_files`): `acw_observe` (`cwd`, `id`).
   - Fast zero-tool foreground Q&A: `acw_ask` (`cwd`, `to: "cursor"`, `prompt`).
   - Cancel: `acw_cancel` (`cwd`, `id`).

4. **Result Handling & Evidence Boundaries:**
   - Preserve cursor's `file:line` citations, observed facts vs inferences, and severity ordering verbatim.
   - Never mask a failed or incomplete delegation with a silent host-side substitute—surface the delegation failure first.
   - When `readonly: true` was used for a review, present the findings before auto-applying controversial edits if the user only asked for a review.

## 2. CLI Fallback (only if `acw` MCP server is unavailable)

Run unsandboxed in your workspace directory:
```bash
node "<skill-dir>/../../bin/acw.mjs" send --to cursor [--readonly] --prompt "<task>"
node "<skill-dir>/../../bin/acw.mjs" wait <job-id...> --timeout 10m
```
