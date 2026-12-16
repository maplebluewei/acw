// Keep this import sibling-local: marketplace installers flat-copy src/mcp/*.mjs into
// the plugin's mcp/ directory, so `../flow/...` would break the stdio MCP server.
import { resolveDirectiveInput } from './directive-input.mjs';

export const FLOW_MCP_TOOL = {
  name: 'acw_swarm',
  description:
    'Launch a detached `acw-swarm` programmable multi-agent workflow. Two modes: ' +
    '(A) a saved `.mjs` flow (`<workspace>/.acw/flows/<name>/flow.mjs`, ' +
    '`~/.acw/flows/<name>/flow.mjs`, single-file `<name>.mjs`, or explicit ' +
    '`.mjs`/directory path); (B) a directive chain written directly in the request, ' +
    'e.g. `使用 /acw-codex审查代码 /acw-cursor复查代码 /acw-claude给出总结` — pass the ' +
    'whole chain as `prompt` (with `flow: "directive"` or no `flow`), and each `/acw-<target>` ' +
    'becomes an ordered pipeline step whose output feeds the next step, no `.mjs` needed. ' +
    'Also list flows (`list: true`) or inspect a run trace (`trace: "<flow-id>"`). ' +
    'Returns `job_id` (`flow-xxxx`); collect with `acw_wait`, peek with `acw_observe`, ' +
    'or abort with `acw_cancel`.',
  inputSchema: {
    type: 'object',
    properties: {
      cwd: {
        type: 'string',
        description: 'Absolute path to the workspace/repository directory.',
      },
      flow: {
        type: 'string',
        description:
          'Saved flow preset name (e.g. "dev") or path to a `.mjs` flow file/directory. ' +
          'For a directive chain, set this to "directive" ' +
          '(or "auto"/"inline"/"chain"/"pipeline") and put the `/acw-*` chain in `prompt`; ' +
          'omitting `flow` also works when the ' +
          'chain is in `prompt`. The whole chain may alternatively be passed here directly.',
      },
      prompt: {
        type: 'string',
        description:
          'Task instructions passed as `prompt` to the flow entry function, OR a directive ' +
          'chain such as `使用 /acw-codex审查代码 /acw-cursor复查代码 /acw-claude给出总结`.',
      },
      list: {
        type: 'boolean',
        description: 'Set true to list discovered workspace and global flows instead of running.',
      },
      trace: {
        type: 'string',
        description: 'Flow ID (`flow-xxxx`) to inspect its stage profile / Mermaid trace.',
      },
      markdown: {
        type: 'boolean',
        description: 'With `trace`, return a PR-ready Markdown report with Mermaid loop diagram.',
      },
      timeout: {
        type: 'string',
        description: 'Optional flow hard limit up to "120m" (default "120m").',
      },
      restricted: {
        type: 'boolean',
        description:
          'Set true to propagate restricted target permissions (`--restricted`) across all ' +
          'spawned child harness executions; false/omitted uses acw config default ' +
          '("unrestricted").',
      },
    },
    required: ['cwd'],
  },
};

function hasValidFlowLaunchId(stdout) {
  try {
    const parsed = JSON.parse(String(stdout || '').trim());
    if (!parsed || typeof parsed !== 'object') return false;
    const jobId = typeof parsed.job_id === 'string' && parsed.job_id.trim();
    const flowId = typeof parsed.flow_id === 'string' && parsed.flow_id.trim();
    return Boolean(jobId || flowId);
  } catch {
    return false;
  }
}

export async function runFlowMcpTool(runCliAsync, formatTextOutcome, acwBin, args, cwd, env) {
  if (args.list) {
    const res = await runCliAsync(acwBin, ['flow', 'list', '--json'], { cwd, env });
    return formatTextOutcome(res, res.exitCode !== 0);
  }
  if (args.trace) {
    const fmt = args.markdown ? '--markdown' : '--json';
    const res = await runCliAsync(acwBin, ['flow', 'trace', String(args.trace), fmt], {
      cwd,
      env,
    });
    return formatTextOutcome(res, res.exitCode !== 0);
  }
  const flowSpec = String(args.flow || '').trim();
  const promptText = String(args.prompt ?? '');
  if (!flowSpec && !promptText.trim()) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text:
            'acw_swarm requires a `flow` name/path or a `/acw-*` directive chain in `prompt` ' +
            '(or `list: true` / `trace: "<id>"`).',
        },
      ],
    };
  }
  if (flowSpec.startsWith('-')) {
    return {
      isError: true,
      content: [{ type: 'text', text: `acw_swarm: invalid flow specifier "${flowSpec}".` }],
    };
  }
  // A directive chain is carried over stdin as the task; the reserved `directive`
  // specifier tells the CLI to parse it instead of resolving a `.mjs` file.
  const directiveInput = resolveDirectiveInput(flowSpec, promptText);
  const effectiveFlowSpec = directiveInput ? 'directive' : flowSpec;
  const stdinText = directiveInput ? directiveInput.text : promptText;
  if (!effectiveFlowSpec) {
    return {
      isError: true,
      content: [
        {
          type: 'text',
          text:
            'acw_swarm: `prompt` has no `/acw-<target>` directive chain. Provide a saved ' +
            '`flow` name/path, or a chain such as ' +
            '`使用 /acw-codex审查代码 /acw-cursor复查代码 /acw-claude给出总结`.',
        },
      ],
    };
  }
  const cliArgs = ['flow', 'run', '--stdin', '--json'];
  if (args.restricted === true) cliArgs.push('--restricted');
  else if (args.restricted === false) cliArgs.push('--unrestricted');
  if (args.timeout) cliArgs.push('--timeout', String(args.timeout));
  cliArgs.push('--', effectiveFlowSpec);
  const res = await runCliAsync(acwBin, cliArgs, {
    cwd,
    stdinText,
    env,
  });
  return formatTextOutcome(res, res.exitCode !== 0 || !hasValidFlowLaunchId(res.stdout));
}
