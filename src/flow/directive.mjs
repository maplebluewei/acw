// Directive workflows turn a plain `/acw-flow 使用 /acw-codex审查代码 /acw-cursor复查代码
// /acw-claude给出总结` request into an ordered, context-carrying pipeline without
// requiring a `.mjs` file. Each `/acw-<target>` token starts one step; the text up to
// the next token (or the end) is that step's task.
//
// The parser lives in `src/mcp/directive-input.mjs` and is re-exported here so existing
// `src/flow/` callers keep their import paths. Reason: marketplace installers flat-copy
// only `src/mcp/*.mjs`, so the stdio MCP server must never import `../flow/...` (see the
// note in directive-input.mjs). This file itself stays dependency-free at import time;
// `agent()` / `runtime.mjs` are imported lazily inside the runner, which only ever runs
// in the detached flow worker.

export {
  DIRECTIVE_ALIASES,
  DIRECTIVE_TARGETS,
  buildDirectiveChainLabel,
  isDirectiveAlias,
  looksLikeDirective,
  parseDirective,
  resolveDirectiveInput,
} from '../mcp/directive-input.mjs';

function renderPriorBlock(prior) {
  if (prior.length === 0) return '';
  const sections = prior.map(
    (item) =>
      `### 第 ${item.index} 步 · ${item.token} · ${item.task}` +
      `${item.jobId ? `（\`${item.jobId}\`）` : ''}\n\n${item.text.trim() || '(no output)'}`
  );
  return `## 前序步骤结果\n\n${sections.join('\n\n---\n\n')}\n\n`;
}

function buildStepPrompt({ plan, step, index, total, prior, basePrompt }) {
  const parts = [
    `[acw-flow 指令式工作流 · 第 ${index + 1}/${total} 步 · ${step.token}]`,
    `原始工作流指令：${plan.raw}`,
  ];
  const context = [plan.preamble, basePrompt].filter((item) => item && item.trim()).join('\n');
  if (context.trim()) parts.push(`整体任务背景：\n${context.trim()}`);
  parts.push(renderPriorBlock(prior));
  parts.push(
    `## 本步骤任务\n\n${step.task}\n\n` +
      `请基于前序结果完成本步骤任务，输出清晰、可独立理解的结论；` +
      `不要重复前序步骤已完成的工作。你的输出会作为后续步骤的上下文。`
  );
  return parts.filter(Boolean).join('\n\n');
}

function renderReport(plan, prior) {
  const head = [
    '# 指令式工作流执行报告',
    '',
    `- 执行链路：${plan.steps.map((step) => `\`${step.token}\``).join(' → ')}`,
    `- 步骤数：${plan.steps.length}`,
    `- 原始指令：${plan.raw}`,
    plan.readonly ? '- 访问模式：只读（read-only）' : '',
  ].filter(Boolean);
  const sections = prior.map(
    (item) =>
      `## 第 ${item.index} 步 · ${item.token} · ${item.task}\n\n` +
      `${item.jobId ? `- job: \`${item.jobId}\`\n` : ''}\n${item.text.trim() || '(no output)'}`
  );
  return [...head, '', ...sections].join('\n\n---\n\n');
}

/**
 * Build a standard flow runner (`async ({ prompt, cwd, trace }) => output`) that walks
 * the steps in order. `runStep` is injectable for unit tests; the default uses the
 * `agent()` primitive so stage profiling, trace steps, progress pills, cancellation and
 * `effective_model` snapshots all behave exactly like a hand-written `.mjs` flow.
 */
export function createDirectiveRunner(plan, { runStep } = {}) {
  const steps = plan?.steps || [];
  if (steps.length === 0) {
    throw new Error('directive workflow has no steps to run.');
  }
  const invoke =
    runStep ||
    (async (step, stepPrompt, callOpts) => {
      const { agent } = await import('./primitives.mjs');
      const preset = agent(step.target, {
        readonly: Boolean(step.readonly),
        role: callOpts.role,
      });
      const session = await preset.run(stepPrompt, {
        stage: callOpts.stage,
        role: callOpts.role,
      });
      return { text: session.text, jobId: session.jobId };
    });

  return async (flowArgs = {}) => {
    const { ensureFlowContext, publishFlowStage } = await import('./runtime.mjs');
    const ctx = ensureFlowContext();
    const basePrompt = String(flowArgs.prompt || '').trim();
    const prior = [];
    const results = [];

    for (let index = 0; index < steps.length; index += 1) {
      const step = steps[index];
      const stage = `directive-${index + 1}-${step.target}`;
      publishFlowStage(ctx, {
        phase: `directive ${index + 1}/${steps.length} · ${step.token}`,
        status: 'running',
        text: step.task,
      });
      const stepPrompt = buildStepPrompt({
        plan,
        step,
        index,
        total: steps.length,
        prior,
        basePrompt,
      });
      let outcome;
      try {
        outcome = await invoke(step, stepPrompt, {
          stage,
          role: stage,
          cwd: flowArgs.cwd,
          index,
        });
      } catch (err) {
        publishFlowStage(ctx, {
          phase: `directive ${index + 1}/${steps.length} · ${step.token}`,
          status: 'error',
          text: err?.message || 'step failed',
        });
        const detail = err?.message || err;
        throw Object.assign(
          new Error(`directive step ${index + 1} (${step.token} · ${step.task}) failed: ${detail}`),
          { cause: err }
        );
      }
      const text = typeof outcome === 'string' ? outcome : String(outcome?.text ?? '');
      const item = {
        index: index + 1,
        target: step.target,
        token: step.token,
        task: step.task,
        text,
        jobId: typeof outcome === 'object' && outcome ? outcome.jobId || null : null,
      };
      prior.push(item);
      results.push(item);
      publishFlowStage(ctx, {
        phase: `directive ${index + 1}/${steps.length} · ${step.token}`,
        status: 'done',
      });
    }
    return renderReport(plan, results);
  };
}
