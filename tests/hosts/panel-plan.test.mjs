import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createPlan, readPlan } from '../../src/flow/plan-store.mjs';
import { clearHostScanCache } from '../../src/panel/host-scan.mjs';
import { startPanelServer } from '../../src/panel/server.mjs';

const TOKEN = 'plan-panel-token';

function samplePlan() {
  return {
    raw_task: '重构登录并补测试',
    summary: '分析与并行实现',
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
            target: 'claude',
            model: 'claude-opus-5',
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

async function withPanel(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-plan-home-'));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-plan-ws-'));
  const saved = process.env.ACW_HOME;
  process.env.ACW_HOME = path.join(home, '.acw');
  clearHostScanCache();
  const server = await startPanelServer({ home, workspace, token: TOKEN, quiet: true });
  const base = server.url.replace(/\/$/, '');
  const post = (pathname, body, auth = true) =>
    fetch(base + pathname, {
      method: 'POST',
      headers: {
        ...(auth ? { 'X-Panel-Token': TOKEN } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body || {}),
    });
  try {
    await fn({ base, post, workspace });
  } finally {
    await server.close();
    if (saved === undefined) delete process.env.ACW_HOME;
    else process.env.ACW_HOME = saved;
  }
}

test('plan routes serve preview script, read plans, edit batches and enforce auth', async () => {
  await withPanel(async ({ base, post, workspace }) => {
    const plan = createPlan(samplePlan(), { cwd: workspace });
    const get = await fetch(`${base}/api/plan?id=${plan.plan_id}&token=${TOKEN}`);
    assert.equal(get.status, 200);
    const body = await get.json();
    assert.equal(body.ok, true);
    assert.equal(body.plan.plan_id, plan.plan_id);

    const script = await fetch(`${base}/plan-preview.js?token=${TOKEN}`);
    assert.equal(script.status, 200);
    assert.match(await script.text(), /AcwPlanPreview/u);

    const unauthorized = await post('/api/plan/reject', { plan_id: plan.plan_id }, false);
    assert.equal(unauthorized.status, 401);

    const stale = await post('/api/plan/edit', {
      plan_id: plan.plan_id,
      revision: 99,
      step_id: 's2',
      batch: 2,
    });
    assert.equal(stale.status, 400);
    assert.equal((await stale.json()).error, 'revision_conflict');

    const invalid = await post('/api/plan/edit', {
      plan_id: plan.plan_id,
      revision: plan.revision,
      step_id: 's2',
      batch: 1,
    });
    assert.equal(invalid.status, 400);
    assert.equal(readPlan(plan.plan_id).revision, plan.revision);

    const rejected = await post('/api/plan/reject', {
      plan_id: plan.plan_id,
      revision: plan.revision,
    });
    assert.equal(rejected.status, 200);
    assert.equal((await rejected.json()).plan.status, 'cancelled');
  });
});
