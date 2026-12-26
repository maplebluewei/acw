import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { assignPlanSteps, pickPlannerModel } from '../../src/flow/assign.mjs';
import { startPlanJob } from '../../src/flow/plan-exec.mjs';
import {
  buildPlannerPrompt,
  buildPlanStages,
  movePlanStep,
  parsePlannerOutput,
  planToDirective,
  validatePlan,
} from '../../src/flow/plan.mjs';
import { createPlan, readPlan, transitionPlan, updatePlan } from '../../src/flow/plan-store.mjs';
import { loadState } from '../../src/job-store.mjs';
import { applyPanelSession } from '../../src/panel/server.mjs';

function sampleCatalog() {
  const readyHosts = new Set(['codex', 'claude', 'cursor', 'kiro']);
  const modelsByHost = new Map([
    ['codex', new Set(['gpt-6.2-sol'])],
    ['claude', new Set(['claude-sonnet-5', 'claude-opus-5'])],
    ['cursor', new Set(['composer-2.5'])],
    ['kiro', new Set(['grok-4.7'])],
  ]);
  return {
    readyHosts,
    candidates: [...readyHosts],
    modelsByHost,
    defaultByHost: new Map([['claude', 'claude-sonnet-5']]),
    statsByHost: new Map(),
    config: { planner: { target: 'claude', model: 'claude-opus-5' } },
  };
}

function sampleDraft() {
  return {
    raw_task: '重构登录并补测试',
    summary: '分析、实现与测试三阶段',
    planner: { target: 'claude', model: 'claude-opus-5', effort: 'high' },
    stages: [
      {
        index: 1,
        kind: 'serial',
        groupId: null,
        steps: [
          {
            id: 's1',
            task: '分析登录链路',
            kind: 'analysis',
            readonly: true,
            files: ['src/login.mjs'],
            depends_on: [],
            target: 'codex',
            model: 'gpt-6.2-sol',
            reason: '分析',
          },
        ],
      },
      {
        index: 2,
        kind: 'parallel',
        groupId: 'directive-stage-2',
        steps: [
          {
            id: 's2',
            task: '实现重构',
            kind: 'implement',
            readonly: false,
            files: ['src/login.mjs'],
            depends_on: ['s1'],
            target: 'cursor',
            model: 'composer-2.5',
            reason: '实现',
          },
          {
            id: 's3',
            task: '编写测试',
            kind: 'test',
            readonly: false,
            files: ['tests/login.test.mjs'],
            depends_on: ['s1'],
            target: 'kiro',
            model: 'grok-4.7',
            reason: '测试',
          },
        ],
      },
    ],
  };
}

test('parsePlannerOutput accepts fenced JSON and normalizes ids/deps', () => {
  const raw = [
    'Here is the plan:',
    '```json',
    JSON.stringify({
      summary: 'two steps',
      steps: [
        { id: 'a', task: 'Inspect', kind: 'analysis', readonly: true, files: ['a.mjs'] },
        { id: 'b', task: 'Edit', kind: 'implement', depends_on: ['a'] },
      ],
    }),
    '```',
  ].join('\n');
  const parsed = parsePlannerOutput(raw);
  assert.equal(parsed.steps.length, 2);
  assert.equal(parsed.steps[0].id, 's1');
  assert.deepEqual(parsed.steps[1].depends_on, ['s1']);
});

test('buildPlanStages layers DAG, splits file write conflicts and caps batch size', () => {
  const steps = [
    { id: 's1', task: 'a', readonly: false, files: ['x'], depends_on: [] },
    { id: 's2', task: 'b', readonly: false, files: ['x'], depends_on: [] },
    { id: 's3', task: 'c', readonly: true, files: ['y'], depends_on: [] },
    { id: 's4', task: 'd', readonly: false, files: ['z'], depends_on: ['s2'] },
  ];
  const stages = buildPlanStages(steps);
  assert.equal(stages.length, 3);
  assert.equal(stages[0].steps.length, 2, 's1 and s3 run in parallel');
  assert.deepEqual(
    stages[0].steps.map((s) => s.id),
    ['s1', 's3']
  );
  assert.deepEqual(
    stages[1].steps.map((s) => s.id),
    ['s2']
  );
  assert.deepEqual(
    stages[2].steps.map((s) => s.id),
    ['s4']
  );
});

test('validatePlan detects cycles, cross-batch dependency violations and whitelist misses', () => {
  const draft = sampleDraft();
  const catalog = sampleCatalog();
  const valid = validatePlan(draft, {
    readyHosts: catalog.readyHosts,
    allowedModels: catalog.modelsByHost,
  });
  assert.equal(valid.ok, true, valid.errors.join('; '));

  const badDep = structuredClone(draft);
  badDep.stages[0].steps[0].depends_on = ['s2'];
  assert.equal(validatePlan(badDep).ok, false);

  const badOrder = structuredClone(draft);
  badOrder.stages[1].steps[0].depends_on = ['s3'];
  assert.equal(validatePlan(badOrder).ok, false);

  const badModel = structuredClone(draft);
  badModel.stages[1].steps[0].model = 'invented-model';
  assert.equal(validatePlan(badModel, { allowedModels: catalog.modelsByHost }).ok, false);
});

test('movePlanStep accepts valid batch moves and rejects dependency inversions', () => {
  const draft = sampleDraft();
  const moved = movePlanStep(draft, 's2', 1);
  assert.equal(moved, null, 's2 depends on s1 and cannot move to batch 1');
  const same = movePlanStep(draft, 's2', 2);
  assert.equal(same.stages[1].steps.length, 2);
});

test('planToDirective keeps cross-host parallel stages', () => {
  const directive = planToDirective(sampleDraft());
  assert.equal(directive.stages[1].kind, 'parallel');
  assert.deepEqual(
    directive.stages[1].steps.map((s) => s.target),
    ['cursor', 'kiro']
  );
  assert.equal(directive.stages[1].steps[0].token, '/acw-cursor');
});

test('planner selection and step assignment respect explicit config and model whitelist', () => {
  const catalog = sampleCatalog();
  const planner = pickPlannerModel(catalog);
  assert.equal(planner.target, 'claude');
  assert.equal(planner.model, 'claude-opus-5');
  const draft = assignPlanSteps(
    {
      stages: [
        {
          index: 1,
          kind: 'serial',
          steps: [
            {
              id: 's1',
              task: 'Inspect',
              kind: 'analysis',
              readonly: true,
              files: [],
              depends_on: [],
            },
          ],
        },
      ],
    },
    catalog
  );
  const step = draft.stages[0].steps[0];
  assert.ok(catalog.modelsByHost.get(step.target).has(step.model));
  assert.match(step.reason, /白名单校验通过/);
});

test('plan store enforces revision CAS and state machine', () => {
  const saved = process.env.ACW_HOME;
  process.env.ACW_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-plan-store-'));
  try {
    const plan = createPlan(sampleDraft(), { cwd: process.cwd() });
    assert.equal(plan.revision, 1);
    assert.equal(plan.status, 'planned');
    assert.match(plan.plan_id, /^plan-\d{12}-[a-f0-9]{6}$/u);
    assert.deepEqual(readPlan(plan.plan_id), plan);

    const stale = updatePlan(plan.plan_id, (current) => current, { expectedRevision: 99 });
    assert.equal(stale.ok, false);
    assert.equal(stale.error, 'revision_conflict');

    const edited = updatePlan(plan.plan_id, (current) => movePlanStep(current, 's2', 2), {
      expectedRevision: 1,
    });
    assert.equal(edited.ok, true);
    assert.equal(edited.plan.revision, 2);

    const confirmed = transitionPlan(plan.plan_id, 'confirmed', { expectedRevision: 2 });
    assert.equal(confirmed.ok, true);
    assert.equal(transitionPlan(plan.plan_id, 'confirmed').ok, false);
    assert.equal(transitionPlan(plan.plan_id, 'running').ok, true);
    assert.equal(transitionPlan(plan.plan_id, 'done').ok, true);
  } finally {
    if (saved === undefined) delete process.env.ACW_HOME;
    else process.env.ACW_HOME = saved;
  }
});

test('buildPlannerPrompt forbids model invention and demands JSON only', () => {
  const prompt = buildPlannerPrompt('Refactor login');
  assert.match(prompt, /Return ONLY one JSON object/u);
  assert.match(prompt, /Do NOT choose host models/u);
  assert.match(prompt, /Refactor login/u);
});

test('startPlanJob propagates caller session to spec, state and detached worker env', () => {
  const saved = process.env.ACW_HOME;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-plan-attr-'));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-plan-ws-'));
  process.env.ACW_HOME = path.join(home, '.acw');
  try {
    const plan = createPlan(sampleDraft(), { cwd: workspace });
    let spawnArgs = null;
    const started = startPlanJob(plan, {
      cwd: workspace,
      root: workspace,
      callerHost: 'panel',
      callerSessionId: 'sess-abc',
      spawnWorker: (...args) => {
        spawnArgs = args;
        return { pid: 424242 };
      },
    });
    assert.equal(spawnArgs[3], '_flow_worker');
    assert.equal(spawnArgs[4].ACW_CALLER_HOST, 'panel');
    assert.equal(spawnArgs[4].ACW_CALLER_SESSION_ID, 'sess-abc');
    const spec = JSON.parse(fs.readFileSync(started.record.spec_file, 'utf8'));
    assert.equal(spec.caller_host, 'panel');
    assert.equal(spec.caller_session_id, 'sess-abc');
    assert.equal(spec.flow_id, started.job_id);
    const stateJob = loadState(workspace).jobs.find((j) => j.id === started.job_id);
    assert.equal(stateJob.caller_host, 'panel');
    assert.equal(stateJob.caller_session_id, 'sess-abc');
    assert.equal(stateJob.flow_id, started.job_id);

    const board = {
      jobs: [
        { id: 'legacy-plan', caller_host: null, caller_session_id: null, caller_match: false },
        {
          id: 'other-session',
          caller_host: 'codex',
          caller_session_id: 'other',
          caller_match: false,
        },
        { id: 'panel-legacy', caller_host: 'panel', caller_session_id: null, caller_match: false },
      ],
    };
    applyPanelSession(board, 'sess-abc', { sessionId: 'sess-abc' });
    assert.equal(board.jobs[0].caller_match, true);
    assert.equal(board.jobs[0].caller_host, 'panel');
    assert.equal(board.jobs[1].caller_match, false);
    assert.equal(board.jobs[2].caller_match, true);

    const routes = fs.readFileSync(
      new URL('../../src/panel/plan-routes.mjs', import.meta.url),
      'utf8'
    );
    assert.match(routes, /callerSessionId: ctx\.sessionId/u);
  } finally {
    if (saved === undefined) delete process.env.ACW_HOME;
    else process.env.ACW_HOME = saved;
  }
});
