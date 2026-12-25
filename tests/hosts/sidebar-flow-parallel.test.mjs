import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../helpers/paths.mjs';

const boardPath = path.join(ROOT_DIR, 'src/ui/acw-board.js');
const cssPath = path.join(ROOT_DIR, 'src/ui/acw-board.css');

function loadBoard() {
  const source = fs.readFileSync(boardPath, 'utf8');
  return new Function('globalThis', `${source}\nreturn AcwBoard;`)({});
}

test('runs without flow_group still fork on overlapping start times', () => {
  const { buildFlowGroups } = loadBoard();
  const groups = buildFlowGroups([
    {
      id: 'flow-legacy',
      target: 'flow',
      status: 'done',
      started_at: '2026-12-11T08:52:12.623Z',
      finished_at: '2026-12-11T08:54:55.980Z',
      elapsed_ms: 163357,
    },
    {
      id: 'cursor-review',
      target: 'cursor',
      flow_id: 'flow-legacy',
      flow_stage: 'directive-1-cursor',
      status: 'done',
      started_at: '2026-12-11T08:52:12.736Z',
      finished_at: '2026-12-11T08:53:33.547Z',
      elapsed_ms: 80811,
    },
    {
      id: 'cursor-simplify',
      target: 'cursor',
      flow_id: 'flow-legacy',
      flow_stage: 'directive-2-cursor',
      status: 'done',
      started_at: '2026-12-11T08:52:12.745Z',
      finished_at: '2026-12-11T08:53:03.673Z',
      elapsed_ms: 50927,
    },
    {
      id: 'kiro-summary',
      target: 'kiro',
      flow_id: 'flow-legacy',
      flow_stage: 'directive-3-kiro',
      status: 'done',
      started_at: '2026-12-11T08:53:33.571Z',
      finished_at: '2026-12-11T08:54:55.943Z',
      elapsed_ms: 82371,
    },
  ]);

  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].stages.map((stage) => ({
      index: stage.index,
      parallel: stage.parallel,
      steps: stage.steps.map((step) => step.id),
    })),
    [
      { index: 1, parallel: true, steps: ['cursor-review', 'cursor-simplify'] },
      { index: 2, parallel: false, steps: ['kiro-summary'] },
    ]
  );
});

test('serial runs with distinct start times stay linear', () => {
  const { buildFlowGroups } = loadBoard();
  const groups = buildFlowGroups([
    { id: 'f', target: 'flow', status: 'done', started_at: '2026-12-11T09:00:00.000Z' },
    {
      id: 'a',
      target: 'codex',
      flow_id: 'f',
      flow_stage: 'directive-1-codex',
      status: 'done',
      started_at: '2026-12-11T09:00:01.000Z',
    },
    {
      id: 'b',
      target: 'cursor',
      flow_id: 'f',
      flow_stage: 'directive-2-cursor',
      status: 'done',
      started_at: '2026-12-11T09:01:10.000Z',
    },
    {
      id: 'c',
      target: 'claude',
      flow_id: 'f',
      flow_stage: 'directive-3-claude',
      status: 'done',
      started_at: '2026-12-11T09:02:20.000Z',
    },
  ]);
  assert.deepEqual(
    groups[0].stages.map((stage) => [stage.index, stage.parallel, stage.steps.length]),
    [
      [1, false, 1],
      [2, false, 1],
      [3, false, 1],
    ]
  );
});

test('flow groups are no longer capped at three', () => {
  const source = fs.readFileSync(boardPath, 'utf8');
  assert.match(
    source,
    /const FLOW_GROUP_LIMIT = (?:50|[4-9]\d*);/u,
    'flow group cap must exceed the old hardcoded three'
  );
  const { buildFlowGroups } = loadBoard();
  const jobs = [];
  for (let i = 1; i <= 6; i += 1) {
    const id = `flow-${i}`;
    jobs.push({ id, target: 'flow', status: 'done', started_at: `2026-12-18T09:0${i}:00.000Z` });
    jobs.push({
      id: `step-${i}`,
      target: 'cursor',
      flow_id: id,
      status: 'done',
      started_at: `2026-12-18T09:0${i}:01.000Z`,
    });
  }
  assert.equal(buildFlowGroups(jobs).length, 6);
});

test('parallel nodes are labelled 1.1/1.2 and later stages renumber to step 2', () => {
  const { buildFlowGroups, flowNodeLabel } = loadBoard();
  const jobs = [
    { id: 'f', target: 'flow', status: 'done', started_at: '2026-12-11T09:00:00.000Z' },
    {
      id: 'c1',
      target: 'cursor',
      flow_id: 'f',
      flow_stage: 'directive-1-cursor',
      status: 'done',
      started_at: '2026-12-11T09:00:01.000Z',
    },
    {
      id: 'c2',
      target: 'cursor',
      flow_id: 'f',
      flow_stage: 'directive-2-cursor',
      status: 'done',
      started_at: '2026-12-11T09:00:01.100Z',
    },
    {
      id: 'k1',
      target: 'kiro',
      flow_id: 'f',
      flow_stage: 'directive-3-kiro',
      status: 'done',
      started_at: '2026-12-11T09:01:20.000Z',
    },
  ];
  const tr = {
    flowStep: (n, target) => `Step ${n} · ${target}`,
    flowBranchStep: (stage, sub, target) => `${stage}.${sub} · ${target}`,
    flowParallelStage: (n, count) => `Step ${n} · ${count} parallel`,
  };
  const [first, second] = buildFlowGroups(jobs)[0].stages;
  assert.equal(first.index, 1);
  assert.equal(second.index, 2);
  assert.equal(flowNodeLabel(first.steps[0], tr, first, 0), '1.1 · cursor');
  assert.equal(flowNodeLabel(first.steps[1], tr, first, 1), '1.2 · cursor');
  assert.equal(flowNodeLabel(second.steps[0], tr, second, 0), 'Step 2 · kiro');
  assert.equal(tr.flowParallelStage(1, 2), 'Step 1 · 2 parallel');

  const css = fs.readFileSync(cssPath, 'utf8');
  assert.match(
    css,
    /\.acw-swarm-branch-steps\s*\{[^}]*flex-direction:\s*column/u,
    'parallel nodes must stack vertically'
  );
  assert.match(
    fs.readFileSync(boardPath, 'utf8'),
    /acw-swarm-join/u,
    'parallel branches must converge with a join arrow'
  );
});

test('task preview uses swarm tag, hive ordinal and target, including legacy prompts', () => {
  const { formatStepPreview } = loadBoard();
  const job = {
    id: 'g1',
    flow_id: 'flow-261225014955-fd2c55',
    target: 'grok',
    prompt_preview: '[acw-swarm 蜂群任务 · 第 8/8 步 · /acw-grok]',
  };
  assert.equal(formatStepPreview(job, '4'), '[swarm · fd2c55 · 4 · grok]');
  assert.equal(
    formatStepPreview(
      { ...job, target: 'kiro', prompt_preview: '[acw-swarm 蜂群任务 · 第 5/8 步 · /acw-kiro]' },
      '2.3'
    ),
    '[swarm · fd2c55 · 2.3 · kiro]'
  );
  assert.equal(formatStepPreview(job), job.prompt_preview);
  assert.equal(formatStepPreview({ ...job, flow_id: '' }, '4'), job.prompt_preview);
  assert.equal(formatStepPreview({ prompt_preview: '普通任务摘要' }, ''), '普通任务摘要');
});

test('flow stage pills use dir-<swarm tag>-N instead of a bare d-N id', () => {
  const { shortFlowStage } = loadBoard();
  assert.equal(shortFlowStage('directive-8-grok', 'flow-261225014955-fd2c55'), 'dir-fd2c55-8');
  assert.equal(shortFlowStage('directive-1-cursor', 'swarm-261225014955-fd2c55'), 'dir-fd2c55-1');
  assert.equal(shortFlowStage('directive-1-cursor'), 'd-1');
  assert.equal(shortFlowStage('custom-stage', 'flow-261225014955-fd2c55'), 'custom-stage');
});

test('step ordinals mirror the hive batch/step labels', () => {
  const { buildStepOrdinals } = loadBoard();
  const jobs = [
    { id: 'f', target: 'flow', status: 'done', started_at: '2026-12-11T09:00:00.000Z' },
    {
      id: 'c1',
      target: 'cursor',
      flow_id: 'f',
      flow_stage: 'directive-1-cursor',
      flow_group: 'directive-stage-1',
      status: 'done',
      started_at: '2026-12-11T09:00:01.000Z',
    },
    {
      id: 'c2',
      target: 'cursor',
      flow_id: 'f',
      flow_stage: 'directive-2-cursor',
      flow_group: 'directive-stage-1',
      status: 'done',
      started_at: '2026-12-11T09:00:01.100Z',
    },
    {
      id: 'k1',
      target: 'kiro',
      flow_id: 'f',
      flow_stage: 'directive-3-kiro',
      flow_group: 'directive-stage-2',
      status: 'done',
      started_at: '2026-12-11T09:01:20.000Z',
    },
    {
      id: 'k2',
      target: 'kiro',
      flow_id: 'f',
      flow_stage: 'directive-4-kiro',
      flow_group: 'directive-stage-2',
      status: 'done',
      started_at: '2026-12-11T09:01:20.100Z',
    },
    {
      id: 'k3',
      target: 'kiro',
      flow_id: 'f',
      flow_stage: 'directive-5-kiro',
      flow_group: 'directive-stage-2',
      status: 'done',
      started_at: '2026-12-11T09:01:20.200Z',
    },
    {
      id: 'g1',
      target: 'grok',
      flow_id: 'f',
      flow_stage: 'directive-8-grok',
      status: 'done',
      started_at: '2026-12-11T09:03:00.000Z',
    },
  ];
  const ordinals = buildStepOrdinals(jobs);
  assert.equal(ordinals.get('c1'), '1.1');
  assert.equal(ordinals.get('c2'), '1.2');
  assert.equal(ordinals.get('k1'), '2.1');
  assert.equal(ordinals.get('k2'), '2.2');
  assert.equal(ordinals.get('k3'), '2.3');
  assert.equal(ordinals.get('g1'), '3');
});
