import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { workspaceTrajectoryDir } from '../../src/config.mjs';
import {
  appendCoordinationEvent,
  coordinationEnabled,
  handoffChainOf,
  loadCoordinationEvents,
  recordHandoffEvent,
} from '../../src/flow/coordination.mjs';
import {
  buildHandoffNote,
  detectHandoffCycle,
  extractHandoffFields,
  formatHandoffNote,
  readHandoff,
  writeHandoff,
} from '../../src/flow/handoff.mjs';
import { buildStageGateSection, normalizeOrchestrateStages } from '../../src/flow/stages.mjs';
import { progressMonitor } from '../../src/panel/progress-monitor.mjs';
import { clearRepoFamilyCaches } from '../../src/repo-family.mjs';

const RESULT = [
  '- [x] 完成 handoff 原语设计',
  '- [x] 补齐环检测',
  '- [ ] 接入面板渲染',
  '- TODO: 更新文档',
  'Modified src/flow/handoff.mjs and tests pass (exit 0)',
].join('\n');

test('handoff extracts structured fields and formats a readable note', () => {
  const fields = extractHandoffFields({ prompt: 'Implement swarm handoff\nmore detail' }, RESULT);
  assert.equal(fields.goal, 'Implement swarm handoff');
  assert.deepEqual(fields.done, ['完成 handoff 原语设计', '补齐环检测']);
  assert.deepEqual(fields.todo, ['接入面板渲染', '更新文档']);
  assert.equal(fields.evidence.length, 1);
  assert.match(fields.evidence[0], /src\/flow\/handoff\.mjs/u);
  assert.equal(fields.next, '接入面板渲染');

  const note = buildHandoffNote({
    job: {
      id: 'j1',
      flow_id: 'f1',
      status: 'done',
      prompt: 'Implement swarm handoff\nmore detail',
    },
    resultText: RESULT,
    to: 'cursor',
    from: 'j0',
    note: '继续集成',
    chain: ['j0'],
  });
  assert.deepEqual(note.chain, ['j0', 'j1']);
  const text = formatHandoffNote(note);
  assert.match(text, /\[acw-handoff j1 -> cursor\]/u);
  assert.match(text, /Goal: Implement swarm handoff/u);
  assert.match(text, /Next: 接入面板渲染/u);
  assert.match(text, /Note: 继续集成/u);
});

test('handoff cycle detection rejects revisiting a chain node', () => {
  assert.deepEqual(detectHandoffCycle(['j0', 'j1', 'j2'], 'j3'), {
    hasCycle: false,
    path: [],
  });
  assert.deepEqual(detectHandoffCycle(['j0', 'j1', 'j2'], 'j1'), {
    hasCycle: true,
    path: ['j1', 'j2', 'j1'],
  });
});

test('handoff files and coordination log persist cross-session chains', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-collab-'));
  const dir = workspaceTrajectoryDir(root);
  const saved = process.env.ACW_SWARM_COORD;
  delete process.env.ACW_SWARM_COORD;
  try {
    assert.equal(coordinationEnabled(), true);
    const note = buildHandoffNote({
      job: { id: 'j1', status: 'done' },
      resultText: RESULT,
      to: 'cursor',
      chain: [],
    });
    const file = writeHandoff(note, root);
    assert.ok(fs.existsSync(file));
    assert.deepEqual(readHandoff('j1', root), note);

    recordHandoffEvent(note, root);
    appendCoordinationEvent({ type: 'stage', job_id: 'j1', status: 'passed' }, root);
    const events = loadCoordinationEvents(root);
    assert.equal(events.length, 2);
    assert.equal(events[1].type, 'stage');

    const next = buildHandoffNote({
      job: { id: 'j2', status: 'running' },
      to: 'claude',
      from: 'j1',
      chain: handoffChainOf('j1', root),
    });
    recordHandoffEvent(next, root);
    assert.deepEqual(handoffChainOf('j2', root), ['j1', 'j2']);
    assert.deepEqual(detectHandoffCycle(handoffChainOf('j2', root), 'j1'), {
      hasCycle: true,
      path: ['j1', 'j2', 'j1'],
    });

    process.env.ACW_SWARM_COORD = '0';
    assert.equal(coordinationEnabled(), false);
    assert.equal(appendCoordinationEvent({ type: 'handoff', job_id: 'j3' }, root), null);
  } finally {
    if (saved === undefined) delete process.env.ACW_SWARM_COORD;
    else process.env.ACW_SWARM_COORD = saved;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('orchestrate stages normalize and render a stage gate', () => {
  assert.deepEqual(normalizeOrchestrateStages(undefined), []);
  assert.throws(() => normalizeOrchestrateStages('s1'), /must be an array/u);
  assert.throws(() => normalizeOrchestrateStages([{ title: 'A' }]), /acceptance/u);

  const stages = normalizeOrchestrateStages([
    { title: 'Design', acceptance: 'spec written', tasks: ['claude', 'cursor'] },
    { title: 'Build', acceptance: 'tests pass' },
  ]);
  assert.equal(stages.length, 2);
  assert.equal(stages[0].id, 's1');
  assert.equal(stages[0].status, 'active');
  assert.equal(stages[1].status, 'pending');
  assert.deepEqual(stages[0].tasks, ['claude', 'cursor']);
  assert.equal(stages[0].evidence, null);

  const section = buildStageGateSection(stages);
  assert.match(section, /## Stage Gate/u);
  assert.match(section, /\| `s1` \| Design \| spec written \|/u);
  assert.match(section, /verify the acceptance evidence/u);
  assert.equal(buildStageGateSection([]), '');
});

test('progress monitor exposes roster stages for swarm units', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-stage-home-'));
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-stage-ws-'));
  const saved = process.env.ACW_HOME;
  process.env.ACW_HOME = path.join(home, '.acw');
  clearRepoFamilyCaches();
  try {
    const dir = workspaceTrajectoryDir(ws);
    fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
    const jobs = [
      { id: 'flow-9', target: 'flow', status: 'running', pid: 1 },
      { id: 'claude-9', target: 'claude', status: 'done', pid: 2, flow_id: 'flow-9' },
    ];
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ jobs }));
    fs.writeFileSync(
      path.join(dir, 'jobs', 'flow-9-abcd1234.roster.json'),
      JSON.stringify({
        flow_id: 'flow-9',
        stages: [
          { id: 's1', title: 'Design', status: 'passed', evidence: 'spec.md' },
          { id: 's2', title: 'Build', status: 'active', evidence: null },
        ],
      })
    );
    const result = progressMonitor({ workspace: ws, home });
    assert.equal(result.stages.length, 2);
    assert.equal(result.stages[0].swarm_id, 'flow-9');
    assert.equal(result.stages[0].evidence, 'spec.md');
    const swarm = result.modes.swarm;
    assert.equal(swarm.stage_progress.passed, 1);
    assert.equal(swarm.stage_progress.active, 's2');
    assert.equal(swarm.stage_progress.total, 2);
  } finally {
    if (saved === undefined) delete process.env.ACW_HOME;
    else process.env.ACW_HOME = saved;
    clearRepoFamilyCaches();
    fs.rmSync(workspaceTrajectoryDir(ws), { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('flow handoff CLI parses --from/--note and enforces cycle detection', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-handoff-home-'));
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-handoff-ws-'));
  const bin = fileURLToPath(new URL('../../bin/acw.mjs', import.meta.url));
  const savedHome = process.env.ACW_HOME;
  const env = { ...process.env, ACW_HOME: path.join(home, '.acw') };
  process.env.ACW_HOME = env.ACW_HOME;
  const dir = workspaceTrajectoryDir(ws);
  fs.mkdirSync(path.join(dir, 'jobs'), { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'state.json'),
    JSON.stringify({
      jobs: [
        { id: 'j1', target: 'claude', status: 'done', prompt: 'First task', output: RESULT },
        { id: 'j2', target: 'cursor', status: 'running', prompt: 'Second task' },
      ],
    })
  );
  const run = (args) =>
    spawnSync(process.execPath, [bin, 'flow', 'handoff', ...args], {
      cwd: ws,
      env,
      encoding: 'utf8',
    });
  try {
    const first = run(['j1', '--to', 'j2', '--note', '交接上下文', '--json']);
    assert.equal(first.status, 0, first.stderr);
    const note = JSON.parse(first.stdout);
    assert.equal(note.note, '交接上下文');
    assert.deepEqual(note.chain, ['j1']);
    assert.equal(note.to, 'j2');
    assert.ok(fs.existsSync(note.file));

    const second = run(['j2', '--from', 'j1', '--json']);
    assert.equal(second.status, 0, second.stderr);
    assert.deepEqual(JSON.parse(second.stdout).chain, ['j1', 'j2']);

    const cycle = run(['j1', '--from', 'j2']);
    assert.notEqual(cycle.status, 0);
    assert.match(cycle.stderr, /handoff cycle detected: j1 -> j2 -> j1/u);
    const log = fs.readFileSync(path.join(dir, 'coordination.jsonl'), 'utf8').trim().split('\n');
    assert.equal(log.length, 2);
  } finally {
    if (savedHome === undefined) delete process.env.ACW_HOME;
    else process.env.ACW_HOME = savedHome;
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(ws, { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  }
});
