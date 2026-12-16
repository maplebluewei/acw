import { cliCommandPrefix } from './installer-templates.mjs';

/**
 * Kiro CLI custom agent config (`~/.kiro/agents/acw.json`).
 *
 * Kiro's agent schema plays the same role as the codex/claude host manifests:
 * `prompt` carries the standing instructions, `tools` declares the MCP toolset,
 * `permissions.rules` pre-approves it for headless runs, and `resources` mounts
 * the global Agent Skills so `/acw-*` slash commands activate them.
 */
export function renderKiroAgentConfig({ mountedTargets = [], acwBin, skillsUriPattern } = {}) {
  const cmd = cliCommandPrefix(acwBin);
  const skillLine = mountedTargets.length
    ? `Per-target guides installed as skills: ${mountedTargets.map((t) => `/acw-${t}`).join(', ')}.`
    : 'No per-target skills were installed (no peer harness CLI was detected).';
  const prompt = [
    'You are running with AxisCrossWeave (acw), a persona-free cross-harness delegation',
    'primitive. It hands a concrete task to another coding-agent CLI as a detached job and',
    'returns structured output, so you can use a different model, get a second opinion, run',
    'parallel reviewers, or offload long work without blocking this session.',
    '',
    '## Delegation loop',
    '1. Choose the target harness for the job (see the per-target skills).',
    '2. State the concrete task in `prompt`; set `readonly: true` for research, review, or',
    '   verification only, and leave it false when the job should edit the workspace.',
    '3. Start it with `acw_send` (detached, returns `job_id`) or `acw_ask` (synchronous).',
    '4. Collect with `acw_wait`; use `acw_wait` with `ids: [...]` when several jobs must all',
    '   land together. Read the body with `acw_result`, or `acw_observe` for a bounded snapshot.',
    '5. Continue the same native conversation with `acw_continue` when follow-up is needed.',
    '',
    '## Tools',
    '- `acw_send` / `acw_ask` — start detached / synchronous delegation.',
    '- `acw_wait` / `acw_observe` / `acw_result` — collect progress and output.',
    '- `acw_continue` — reply inside a prior job thread.',
    '- `acw_swarm` — launch, list, or trace programmable multi-agent workflows.',
    '- `acw_status` / `acw_cancel` — inspect or stop recorded jobs.',
    '',
    '## Skills',
    skillLine,
    'Invoke `/acw-swarm` for the workflow authoring guide and `/acw-jobs` for the job',
    'lifecycle reference.',
    '## Rules',
    '- Always pass an absolute `cwd` for the workspace the job should run in.',
    '- Never invent model IDs: use the shortcuts each skill documents, or a full ID the target',
    '  CLI reports.',
    '- Report the returned `job_id` so the user can follow up, and surface delegation failures',
    '  verbatim instead of substituting host-side guesses.',
    '',
    `CLI fallback if the MCP server is unavailable: \`${cmd} send --to <target> [--readonly] ` +
      `--prompt "<task>"\` then \`${cmd} wait <job-id> --timeout 10m\`.`,
  ].join('\n');

  return {
    name: 'acw',
    description:
      'Delegate work to other coding-agent CLIs and run programmable cross-harness ' +
      'workflows via AxisCrossWeave.',
    prompt,
    tools: ['read', 'grep', 'glob', 'todo', '@acw'],
    includeMcpJson: true,
    // `tools` only declares availability; headless sessions refuse anything without
    // an explicit rule, so pre-approve the delegation surface (read-only local
    // inspection + the acw MCP tools) and leave shell writes behind confirmation.
    permissions: {
      rules: [
        { capability: 'fs_read', effect: 'allow' },
        { capability: 'mcp', match: ['acw/*'], effect: 'allow' },
        { capability: 'skill', match: ['acw-*'], effect: 'allow' },
      ],
    },
    resources: mountedTargets.length
      ? [skillsUriPattern || 'skill://~/.kiro/skills/acw-*/SKILL.md']
      : [],
    welcomeMessage: 'acw ready — delegate to another harness or run a flow.',
  };
}
