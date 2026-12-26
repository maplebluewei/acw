// Directive workflows turn a plain `/acw-swarm 使用 /acw-codex审查代码 /acw-cursor复查代码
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
  buildDirectiveStages,
  isDirectiveAlias,
  looksLikeDirective,
  parseDirective,
  resolveDirectiveInput,
} from '../mcp/directive-input.mjs';
import { buildDirectiveStages } from '../mcp/directive-input.mjs';
import { withAbnormalSignalRetry } from './retry-signal.mjs';

// Appended only when a host cancelled its own turn (e.g. a readonly step tried
// to run a command needing interactive approval). Retries must not repeat it.
const READONLY_RETRY_CONSTRAINT =
  '## 重试约束（必须遵守）\n' +
  '上一次执行因宿主会话在 headless 模式下无法审批命令而被取消。' +
  '本次只通过阅读文件与静态推理完成分析，直接以文字输出结论；' +
  '严禁调用任何终端/命令执行工具（如 node -e、脚本、测试命令），也不要请求审批或写文件。';

function stepHeading(item, prefix) {
  const model = item.model ? ` · ${item.model}` : '';
  return `${prefix} 第 ${item.index} 步 · ${item.token}${model} · ${item.task}`;
}

function renderPriorBlock(prior) {
  if (prior.length === 0) return '';
  const sections = prior.map(
    (item) =>
      `${stepHeading(item, '###')}` +
      `${item.jobId ? `（\`${item.jobId}\`）` : ''}\n\n${item.text.trim() || '(no output)'}`
  );
  return `## 前序步骤结果\n\n${sections.join('\n\n---\n\n')}\n\n`;
}

function buildStepPrompt({ plan, step, index, total, prior, basePrompt, parallel = false }) {
  const parts = [
    `[acw-swarm 蜂群任务 · 第 ${index + 1}/${total} 步 · ${step.token}]`,
    `原始工作流指令：${plan.raw}`,
  ];
  if (parallel) {
    parts.push('执行模式：本步骤与同阶段其他步骤并行执行；不要依赖同阶段步骤的输出。');
  }
  const context = [plan.preamble, basePrompt].filter((item) => item && item.trim()).join('\n');
  if (context.trim()) parts.push(`整体任务背景：\n${context.trim()}`);
  parts.push(renderPriorBlock(prior));
  if (step.readonly || plan.readonly) {
    parts.push(
      '访问模式：只读分析（read-only）。仅通过阅读文件与静态推理完成，' +
        '禁止执行终端命令、脚本或任何需要交互审批的操作；' +
        'headless 会话无法审批，这类操作会直接取消整个任务。'
    );
  }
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
      `${stepHeading(item, '##')}\n\n` +
      `${item.jobId ? `- job: \`${item.jobId}\`\n` : ''}\n${item.text.trim() || '(no output)'}`
  );
  return [...head, '', ...sections].join('\n\n---\n\n');
}

function stepError(step, index, err) {
  const detail = err?.message || err;
  return Object.assign(
    new Error(`directive step ${index + 1} (${step.token} · ${step.task}) failed: ${detail}`),
    { cause: err }
  );
}

async function runSerialStage({
  stageSteps,
  ctx,
  plan,
  basePrompt,
  prior,
  results,
  invoke,
  steps,
  startIndex,
  publishFlowStage,
  flowArgs,
  toItem,
}) {
  for (let position = 0; position < stageSteps.length; position += 1) {
    const step = stageSteps[position];
    const index = startIndex + position;
    const stageName = `directive-${index + 1}-${step.target}`;
    const phase = `directive ${index + 1}/${steps.length} · ${step.token}`;
    publishFlowStage(ctx, { phase, status: 'running', text: step.task });
    let outcome;
    try {
      outcome = await invoke(
        step,
        buildStepPrompt({ plan, step, index, total: steps.length, prior, basePrompt }),
        {
          stage: stageName,
          role: stageName,
          cwd: flowArgs.cwd,
          index,
          groupId: null,
          parallel: false,
        }
      );
    } catch (err) {
      publishFlowStage(ctx, { phase, status: 'error', text: err?.message || 'step failed' });
      throw stepError(step, index, err);
    }
    const item = toItem(step, index, outcome);
    prior.push(item);
    results.push(item);
    publishFlowStage(ctx, { phase, status: 'done' });
  }
}

async function runParallelStage({
  stage,
  ctx,
  plan,
  basePrompt,
  prior,
  results,
  invoke,
  steps,
  startIndex,
  publishFlowStage,
  flowArgs,
  toItem,
}) {
  const priorSnapshot = prior.map((item) => ({ ...item }));
  publishFlowStage(ctx, {
    phase: `directive stage ${stage.index} · ${stage.steps.length} steps parallel`,
    status: 'running',
    text: stage.steps.map((s) => s.task).join(' | '),
  });
  const outcomes = await Promise.all(
    stage.steps.map(async (step, position) => {
      const index = startIndex + position;
      const stageName = `directive-${index + 1}-${step.target}`;
      const phase = `directive ${index + 1}/${steps.length} · ${step.token} (parallel)`;
      try {
        const outcome = await invoke(
          step,
          buildStepPrompt({
            plan,
            step,
            index,
            total: steps.length,
            prior: priorSnapshot,
            basePrompt,
            parallel: true,
          }),
          {
            stage: stageName,
            role: stageName,
            cwd: flowArgs.cwd,
            index,
            groupId: stage.groupId || `directive-stage-${stage.index}`,
            parallel: true,
          }
        );
        publishFlowStage(ctx, { phase, status: 'done' });
        return { ok: true, item: toItem(step, index, outcome) };
      } catch (err) {
        publishFlowStage(ctx, { phase, status: 'error', text: err?.message || 'step failed' });
        return { ok: false, error: stepError(step, index, err) };
      }
    })
  );
  const failed = outcomes.find((entry) => !entry.ok);
  for (const entry of outcomes) {
    if (entry.ok) {
      prior.push(entry.item);
      results.push(entry.item);
    }
  }
  if (failed) throw failed.error;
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
  const stages =
    Array.isArray(plan?.stages) && plan.stages.length ? plan.stages : buildDirectiveStages(steps);
  const baseInvoke =
    runStep ||
    (async (step, stepPrompt, callOpts) => {
      const { agent } = await import('./primitives.mjs');
      const preset = agent(step.target, {
        readonly: Boolean(step.readonly),
        role: callOpts.role,
        ...(step.model ? { model: step.model } : {}),
        ...(step.effort ? { effort: step.effort } : {}),
      });
      const session = await preset.run(stepPrompt, {
        stage: callOpts.stage,
        role: callOpts.role,
        groupId: callOpts.groupId || null,
      });
      return { text: session.text, jobId: session.jobId };
    });

  const toItem = (step, index, outcome) => ({
    index: index + 1,
    target: step.target,
    token: step.token,
    task: step.task,
    model: step.model || null,
    effort: step.effort || null,
    text: typeof outcome === 'string' ? outcome : String(outcome?.text ?? ''),
    jobId: typeof outcome === 'object' && outcome ? outcome.jobId || null : null,
  });

  return async (flowArgs = {}) => {
    const { ensureFlowContext, publishFlowStage } = await import('./runtime.mjs');
    const ctx = ensureFlowContext();
    const invoke = withAbnormalSignalRetry(baseInvoke, {
      isAborted: () => Boolean(ctx.closed || ctx.signal?.aborted),
      retryPrompt: (prompt) => `${prompt}\n\n${READONLY_RETRY_CONSTRAINT}`,
      onRetry: ({ step, callOpts, attempt, kind }) =>
        publishFlowStage(ctx, {
          phase: callOpts.role || callOpts.stage,
          status: 'running',
          text:
            kind === 'host'
              ? `${step.token} 宿主会话被中断，正以只读约束自动重试（第 ${attempt} 次）…`
              : `${step.token} 外部信号中断，正在自动重试（第 ${attempt} 次）…`,
        }),
    });
    const basePrompt = String(flowArgs.prompt || '').trim();
    const prior = [];
    const results = [];
    let cursor = 0;

    for (const stage of stages) {
      const stageSteps = Array.isArray(stage.steps) ? stage.steps : [];
      if (!stageSteps.length) continue;
      const startIndex = cursor;
      cursor += stageSteps.length;
      const shared = {
        ctx,
        plan,
        basePrompt,
        prior,
        results,
        invoke,
        steps,
        startIndex,
        publishFlowStage,
        flowArgs,
        toItem,
      };
      if (stage.kind === 'parallel' && stageSteps.length > 1) {
        await runParallelStage({ ...shared, stage });
      } else {
        await runSerialStage({ ...shared, stageSteps });
      }
    }
    return renderReport(plan, results);
  };
}
