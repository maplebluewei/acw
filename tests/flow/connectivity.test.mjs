import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  applyConnectivity,
  checkPlanConnectivity,
  planHosts,
  probeHostConnectivity,
  readConnectivity,
} from '../../src/flow/connectivity.mjs';
import { clearHostHealth, unhealthyHosts } from '../../src/flow/host-health.mjs';
import { generatePlan } from '../../src/flow/plan-exec.mjs';

async function withTempHome(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-connectivity-'));
  const previous = process.env.ACW_HOME;
  process.env.ACW_HOME = dir;
  clearHostHealth();
  try {
    return await fn(dir);
  } finally {
    clearHostHealth();
    if (previous === undefined) delete process.env.ACW_HOME;
    else process.env.ACW_HOME = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const okResult = { content: [{ type: 'text', text: 'OK' }] };
const claudeFailure = {
  isError: true,
  content: [{ type: 'text', text: 'Invalid API key · Please run /login' }],
};

function fakeProbeCall(calls) {
  return async (tool, args) => {
    calls.push({ tool, to: args.to });
    if (tool === 'acw_ask') return args.to === 'claude' ? claudeFailure : okResult;
    return okResult;
  };
}

const PLAN = {
  stages: [
    {
      index: 1,
      steps: [
        { id: 's1', target: 'codex' },
        { id: 's2', target: 'claude' },
      ],
    },
  ],
};

test('probeHostConnectivity excludes broken hosts and persists the result', async () =>
  withTempHome(async (dir) => {
    const calls = [];
    const probe = await probeHostConnectivity({
      hosts: ['codex', 'grok', 'claude'],
      cwd: process.cwd(),
      call: fakeProbeCall(calls),
    });
    assert.deepEqual(probe.healthy, ['codex', 'grok']);
    assert.deepEqual(probe.failed, ['claude']);
    assert.equal(probe.probed, 3);
    assert.equal(probe.results.claude.ok, false);
    assert.match(probe.results.claude.error, /Invalid API key/);
    assert.equal(unhealthyHosts().has('claude'), true);
    assert.equal(readConnectivity().claude.ok, false);
    assert.equal(fs.existsSync(path.join(dir, 'host-connectivity.json')), true);

    const catalog = applyConnectivity(
      { candidates: ['codex', 'grok', 'claude'], readyHosts: new Set(['codex', 'grok', 'claude']) },
      probe
    );
    assert.deepEqual(catalog.candidates, ['codex', 'grok']);
  }));

test('fresh probe results are cached and successful probing clears a health ban', async () =>
  withTempHome(async () => {
    const calls = [];
    await probeHostConnectivity({
      hosts: ['claude', 'codex'],
      cwd: process.cwd(),
      call: fakeProbeCall(calls),
    });
    assert.equal(unhealthyHosts().has('claude'), true);
    const cached = await probeHostConnectivity({
      hosts: ['claude', 'codex'],
      cwd: process.cwd(),
      call: () => {
        throw new Error('should not probe again');
      },
    });
    assert.equal(cached.probed, 0);
    assert.deepEqual(cached.failed, ['claude']);

    const recovered = await probeHostConnectivity({
      hosts: ['claude'],
      cwd: process.cwd(),
      call: fakeProbeCall(calls),
      force: true,
      now: Date.now() + 11 * 60 * 1000,
    });
    assert.equal(recovered.failed.length, 1);

    const healed = await probeHostConnectivity({
      hosts: ['claude'],
      cwd: process.cwd(),
      call: async () => okResult,
      force: true,
      now: Date.now() + 12 * 60 * 1000,
    });
    assert.deepEqual(healed.healthy, ['claude']);
    assert.equal(unhealthyHosts().has('claude'), false);
  }));

test('plan hosts and confirm-side guard only check hosts in the plan', async () =>
  withTempHome(async () => {
    assert.deepEqual(planHosts(PLAN), ['codex', 'claude']);
    const calls = [];
    const check = await checkPlanConnectivity(PLAN, {
      cwd: process.cwd(),
      call: fakeProbeCall(calls),
    });
    assert.deepEqual(check.failed, ['claude']);
    assert.equal(calls.filter((item) => item.tool === 'acw_ask').length, 2);
  }));

test('generatePlan never assigns steps to a host that failed the connectivity check', async () =>
  withTempHome(async () => {
    const calls = [];
    const call = async (tool, args) => {
      calls.push({ tool, to: args.to });
      if (tool === 'acw_ask') return args.to === 'claude' ? claudeFailure : okResult;
      if (tool === 'acw_send') {
        return { content: [{ type: 'text', text: JSON.stringify({ job_id: 'planner-job' }) }] };
      }
      if (tool === 'acw_wait') {
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                summary: 'two-step check',
                steps: [
                  { id: 's1', task: '分析代码', kind: 'analysis', readonly: true },
                  { id: 's2', task: '审查结果', kind: 'review', readonly: true },
                ],
              }),
            },
          ],
        };
      }
      return okResult;
    };
    const result = await generatePlan({
      task: '分析并审查代码',
      cwd: process.cwd(),
      call,
      maxCandidates: 3,
    });
    assert.equal(result.ok, true, result.error);
    const targets = result.plan.stages.flatMap((stage) => stage.steps.map((step) => step.target));
    assert.ok(targets.length > 0);
    assert.equal(targets.includes('claude'), false);
    assert.equal(result.connectivity.claude?.ok, false);
    assert.ok(calls.some((item) => item.tool === 'acw_ask' && item.to === 'claude'));
  }));
