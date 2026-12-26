// Smart delegation planning: turn a natural-language complex task into a
// structured, dependency-aware plan with explicit parallel batches and
// host/model assignments. Execution reuses `createDirectiveRunner()` through
// `planToDirective()`, so the worker, trace, progress and hive graph stay shared.

export const PLAN_KINDS = Object.freeze([
  'reasoning',
  'analysis',
  'review',
  'implement',
  'test',
  'synthesis',
  'research',
]);
export const PLAN_HOSTS = Object.freeze([
  'agy',
  'codex',
  'claude',
  'dsh',
  'grok',
  'cursor',
  'kiro',
]);
export const MAX_PLAN_STEPS = 12;
export const MAX_BATCH_STEPS = 4;
export const MAX_STEP_FILES = 20;

const FENCE_JSON_RE = /```(?:json)?\s*([\s\S]*?)```/giu;
const STEP_ID_RE = /^s\d{1,2}$/iu;

export function cleanStepId(raw, fallback = 1) {
  const value = String(raw || '').trim();
  if (STEP_ID_RE.test(value)) return `s${Number.parseInt(value.slice(1), 10)}`;
  if (/^\d{1,2}$/u.test(value)) return `s${Number.parseInt(value, 10)}`;
  return `s${fallback}`;
}

function normalizeFiles(raw) {
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((x) => String(x || '').trim()).filter(Boolean))].slice(
    0,
    MAX_STEP_FILES
  );
}

function normalizeKind(raw) {
  const value = String(raw || '')
    .trim()
    .toLowerCase();
  return PLAN_KINDS.includes(value) ? value : 'implement';
}

function normalizeStep(raw, index, idMap) {
  const task = String(raw?.task || raw?.description || '')
    .trim()
    .slice(0, 600);
  const deps = Array.isArray(raw?.depends_on)
    ? raw.depends_on
        .map((dep) => idMap.get(cleanStepId(dep)) || cleanStepId(dep))
        .filter((dep) => STEP_ID_RE.test(dep))
    : [];
  return {
    id: `s${index + 1}`,
    task,
    kind: normalizeKind(raw?.kind),
    readonly: Boolean(raw?.readonly),
    files: normalizeFiles(raw?.files),
    depends_on: [...new Set(deps)].filter((dep) => dep !== `s${index + 1}`),
    target: '',
    model: null,
    effort: null,
    reason: '',
    confidence: null,
  };
}

/** Extract the JSON object emitted by the planning model, tolerating prose/fences. */
export function parsePlannerOutput(text) {
  const source = String(text || '').trim();
  const candidates = [];
  const fenced = [...source.matchAll(FENCE_JSON_RE)];
  for (const match of fenced) candidates.push(match[1].trim());
  candidates.push(source);
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(source.slice(start, end + 1));

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate);
      const list = Array.isArray(parsed) ? parsed : parsed?.steps;
      if (!Array.isArray(list) || !list.length) continue;
      const idMap = new Map();
      list.slice(0, MAX_PLAN_STEPS).forEach((item, index) => {
        idMap.set(cleanStepId(item?.id, index + 1), `s${index + 1}`);
      });
      const steps = list
        .slice(0, MAX_PLAN_STEPS)
        .map((item, index) => normalizeStep(item, index, idMap))
        .filter((step) => step.task);
      if (steps.length) {
        return {
          summary: String(parsed?.summary || '')
            .trim()
            .slice(0, 300),
          steps,
        };
      }
    } catch {
      /* try next candidate */
    }
  }
  return null;
}

/** Build the strict, read-only JSON-only prompt for the planning model. */
export function buildPlannerPrompt(task, catalogText = '') {
  const rules = [
    'You are a read-only task planner for AxisCrossWeave (acw).',
    'Decompose the user task into 1-12 concrete, independently verifiable steps.',
    'Return ONLY one JSON object; no prose, no markdown fences.',
    'Schema: {"summary": string, "steps": [{"id":"s1","task":string,' +
      '"kind":"reasoning|analysis|review|implement|test|synthesis|research",' +
      '"readonly":boolean,"files":string[],"depends_on":string[]}]}.',
    'Use depends_on to express real data dependencies; steps with no dependency' +
      ' between them can run in parallel.',
    'Set readonly=true for investigation/review steps that must not edit files.',
    'List only concrete file paths the step reads or writes; use [] when unknown.',
    'Do NOT choose host models or /acw-* targets; acw assigns them afterwards.',
    `User task:\n${String(task || '').trim()}`,
  ];
  if (catalogText) rules.push(`Workspace context:\n${String(catalogText).slice(0, 1500)}`);
  return rules.join('\n\n');
}

export function filesConflict(left, right) {
  if (left.readonly || right.readonly) return false;
  const leftFiles = left.files || [];
  const rightFiles = right.files || [];
  if (!leftFiles.length || !rightFiles.length) return false;
  const set = new Set(leftFiles);
  return rightFiles.some((file) => set.has(file));
}

/**
 * Layer steps by their `depends_on` DAG. Independent steps in the same layer
 * become a parallel batch; file write conflicts or batch-cap overflow push a
 * step into a later layer. Returns [] when dependencies are cyclic/invalid.
 */
export function buildPlanStages(steps) {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const done = new Set();
  const remaining = [...steps];
  const stages = [];
  while (remaining.length) {
    const layer = [];
    for (const step of remaining) {
      if (layer.length >= MAX_BATCH_STEPS) break;
      const ready = (step.depends_on || []).every((dep) => done.has(dep) || !byId.has(dep));
      if (!ready || layer.some((other) => filesConflict(step, other))) continue;
      layer.push(step);
    }
    if (!layer.length) return [];
    for (const step of layer) done.add(step.id);
    for (const step of layer) remaining.splice(remaining.indexOf(step), 1);
    const index = stages.length + 1;
    const parallel = layer.length > 1;
    stages.push({
      index,
      kind: parallel ? 'parallel' : 'serial',
      groupId: parallel ? `directive-stage-${index}` : null,
      steps: layer.map((step, position) => ({ ...step, order: position + 1 })),
    });
  }
  return stages;
}

function hasDependencyCycle(steps) {
  const byId = new Map(steps.map((step) => [step.id, step]));
  const state = new Map();
  const visit = (id) => {
    if (state.get(id) === 2) return false;
    if (state.get(id) === 1) return true;
    state.set(id, 1);
    const step = byId.get(id);
    for (const dep of step?.depends_on || []) {
      if (byId.has(dep) && visit(dep)) return true;
    }
    state.set(id, 2);
    return false;
  };
  return steps.some((step) => visit(step.id));
}

function checkStageConflicts(stages) {
  const errors = [];
  for (const stage of stages) {
    const batch = stage.steps || [];
    if (batch.length > MAX_BATCH_STEPS) {
      errors.push(`第 ${stage.index} 批超过 ${MAX_BATCH_STEPS} 个步骤上限`);
    }
    for (let i = 0; i < batch.length; i += 1) {
      for (let j = i + 1; j < batch.length; j += 1) {
        if (filesConflict(batch[i], batch[j])) {
          errors.push(`第 ${stage.index} 批存在文件写入冲突：${batch[i].id} 与 ${batch[j].id}`);
        }
      }
    }
  }
  return errors;
}

function validateSteps(steps, stageOf, { allowedModels, readyHosts }, errors) {
  const ids = new Set(steps.map((step) => step.id));
  if (ids.size !== steps.length) errors.push('步骤 ID 重复');
  for (const step of steps) {
    if (!String(step.task || '').trim()) errors.push(`${step.id} 缺少任务描述`);
    for (const dep of step.depends_on || []) {
      if (!ids.has(dep)) errors.push(`${step.id} 依赖未知步骤 ${dep}`);
      else if (stageOf.get(dep) >= stageOf.get(step.id)) {
        errors.push(`${step.id} 的依赖 ${dep} 必须位于更早的批次`);
      }
    }
    if (readyHosts && !readyHosts.has(step.target)) {
      errors.push(`${step.id} 的宿主 ${step.target || '未指定'} 当前不可用`);
    }
    if (allowedModels && step.model) {
      const allowed = allowedModels.get(step.target) || new Set();
      if (!allowed.has(step.model)) {
        errors.push(`${step.id} 的模型 ${step.model} 不在 ${step.target} 可用列表中`);
      }
    }
  }
}

/** Validate plan structure, dependencies, batch conflicts and host/model whitelist. */
export function validatePlan(plan, options = {}) {
  const errors = [];
  const stages = plan?.stages || [];
  const steps = stages.flatMap((stage) => stage.steps || []);
  if (!stages.length || !steps.length) errors.push('计划至少需要 1 个步骤');
  if (steps.length > MAX_PLAN_STEPS) errors.push(`计划不能超过 ${MAX_PLAN_STEPS} 个步骤`);
  const stageOf = new Map();
  stages.forEach((stage) => {
    for (const step of stage.steps || []) stageOf.set(step.id, stage.index);
  });
  validateSteps(steps, stageOf, options, errors);
  if (hasDependencyCycle(steps)) errors.push('步骤依赖存在环');
  errors.push(...checkStageConflicts(stages));
  return { ok: errors.length === 0, errors: [...new Set(errors)] };
}

/** Convert a validated plan into the directive plan consumed by createDirectiveRunner(). */
export function planToDirective(plan) {
  const steps = (plan.stages || []).flatMap((stage) => stage.steps || []);
  return {
    raw: plan.raw_task || '',
    preamble: plan.summary || '',
    readonly: steps.every((step) => Boolean(step.readonly)),
    steps: steps.map((step) => ({
      id: step.id,
      target: step.target,
      token: `/acw-${step.target}`,
      task: step.task,
      readonly: Boolean(step.readonly),
      model: step.model || null,
      effort: step.effort || null,
    })),
    stages: (plan.stages || []).map((stage) => ({
      index: stage.index,
      kind: stage.kind,
      groupId: stage.groupId || null,
      steps: (stage.steps || []).map((step) => ({
        id: step.id,
        target: step.target,
        token: `/acw-${step.target}`,
        task: step.task,
        readonly: Boolean(step.readonly),
        model: step.model || null,
        effort: step.effort || null,
      })),
    })),
    parallel: (plan.stages || []).some((stage) => stage.kind === 'parallel'),
    chain: steps.map((step) => step.target).join(' → '),
    label: `plan: ${plan.plan_id || 'inline'}`,
  };
}

/** Move a step to a different batch, preserving dependency and conflict checks. */
export function movePlanStep(plan, stepId, targetBatch) {
  const stages = (plan.stages || []).map((stage) => ({
    ...stage,
    steps: stage.steps.filter((step) => step.id !== stepId),
  }));
  const index = Number(targetBatch);
  if (!Number.isInteger(index) || index < 1 || index > stages.length) {
    return null;
  }
  const step = (plan.stages || []).flatMap((s) => s.steps).find((s) => s.id === stepId);
  if (!step) return null;
  stages[index - 1].steps.push(step);
  const next = {
    ...plan,
    stages: stages.map((stage, position) => ({
      ...stage,
      index: position + 1,
      kind: stage.steps.length > 1 ? 'parallel' : 'serial',
      groupId: stage.steps.length > 1 ? `directive-stage-${position + 1}` : null,
      steps: stage.steps.map((item, order) => ({ ...item, order: order + 1 })),
    })),
  };
  return validatePlan(next).ok ? next : null;
}
