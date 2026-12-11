// Target-specific refinements for delegated-agent SKILL.md bodies.
//
// These passages capture real target behavior the generic Codex/Cursor skill
// template cannot express. They live here (rather than inline in
// installer-templates.mjs) so every generated copy — the repository `skills/`
// bundle, the Codex marketplace, and the Cursor/Kiro host plugins — stays in
// sync without pushing installer-templates.mjs past its 600-line cap.

const CURSOR_TRUST_NOTE =
  `Every invocation carries \`--trust\`. \`-p\` does not skip the workspace-trust ` +
  `gate, so a first delegation into a directory the CLI has never seen fails ` +
  `with \`Workspace Trust Required\` (exit 1, no JSON) unless the workspace is ` +
  `trusted or \`--force\` is present — and \`--force\` must not ride along with ` +
  `\`--mode ask\`, since it authorises command execution.`;

const KIRO_V3_NOTE =
  `Every run pins the V3 agent harness ` +
  `(\`chat --v3 --no-interactive --output-format=stream-json --trust-workspace\`), ` +
  `so a delegated job never drifts onto the V2 harness that headless runs ` +
  `default to. stdout carries the run's ACP events as JSON Lines.`;

// Inserted immediately after the persona-free intro paragraph.
export function targetHarnessNote(targetId) {
  if (targetId === 'cursor') return `${CURSOR_TRUST_NOTE}\n\n`;
  if (targetId === 'kiro') return `${KIRO_V3_NOTE}\n\n`;
  return '';
}

const KIRO_MODELS_CONTRACT =
  `**Models & effort (verbatim shortcut contract)**: pass user model shortcuts ` +
  `**verbatim** to \`model\` / \`--model\` (\`auto\`), pass explicit full model IDs ` +
  `or \`<provider>/<model>\` verbatim when specified, or omit \`model\` / \`--model\` ` +
  `when unspecified so \`acw\` uses effective target defaults (defaults to \`auto\` ` +
  `(inherit) so no \`--model\` is sent and Kiro's \`chat.defaultModel\` is kept; ` +
  `list real IDs with \`kiro-cli chat --list-models\`, or define \`mappings.kiro\` ` +
  `in your config). **Never guess or expand version numbers or append effort ` +
  `suffixes on the host side**—Kiro only accepts effort levels the selected model ` +
  `supports, so \`acw\` forwards \`--effort\` only when you pass one of ` +
  `\`low|medium|high|xhigh|max\` explicitly.`;

// Overrides the generic `formatModelsContractNote` for targets whose contract
// is materially different from the shared template.
export function targetModelsContract(targetId, fallback) {
  return targetId === 'kiro' ? KIRO_MODELS_CONTRACT : fallback;
}

// Overrides the generic `restricted` description in the acw_send recipe.
export function targetRestrictedNote(targetId) {
  return targetId === 'kiro' ? 'narrow the trusted tool set' : 'opt into strict OS sandboxing';
}

// Appended to the multi-turn continuation line for targets that resume by id.
export function targetResumeNote(targetId) {
  return targetId === 'kiro' ? ' acw resumes through `--resume-id`.' : '';
}

// Display label used where the body refers to the target by name in prose.
export function targetSessionLabel(targetId) {
  return targetId === 'kiro' ? 'Kiro' : targetId;
}

const KIRO_BOUNDARY_SECTION =
  `4. **Kiro-Specific Boundaries:**\n` +
  `   - \`readonly: true\` maps to \`--trust-tools=fs_read,grep,glob,code,introspect\`; ` +
  `Kiro has no \`--mode ask\`, so anything outside that set is **denied** in ` +
  `non-interactive mode instead of waiting for approval. Pass \`restricted: true\` ` +
  `to narrow further to \`fs_read\`.\n` +
  `   - \`restricted: true\` on a writable run trusts \`fs_read,fs_write\`, and on ` +
  `the V3 harness the V2 name \`fs_write\` trusts the whole write capability, ` +
  `**deletes included**.\n` +
  `   - \`--trust-tools\` cannot approve Hook confirmations; a repository with ` +
  `\`.kiro/hooks\` needs \`--trust-all-tools\`, otherwise the run is denied.\n` +
  `   - Sub-agents need their \`allow\` rules in the parent agent's ` +
  `\`permissions.rules\`; \`--trust-tools\` alone does not cover them.\n` +
  `   - Preserve Kiro's \`file:line\` citations, observed facts vs inferences, ` +
  `and severity ordering verbatim, and never mask a failed delegation with a ` +
  `host-side substitute.\n` +
  `   - Hand a session back to a human with \`kiro-cli chat --resume-id ` +
  `<sessionId>\`.\n\n`;

// Replaces the generic "Result Handling & Evidence Boundaries" step (step 4).
export function targetBoundarySection(targetId, fallback) {
  return targetId === 'kiro' ? KIRO_BOUNDARY_SECTION : fallback;
}
