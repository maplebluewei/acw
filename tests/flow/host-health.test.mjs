import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { assignPlanSteps } from '../../src/flow/assign.mjs';
import {
  clearHostHealth,
  isAuthError,
  markHostUnhealthy,
  scanRecentAuthFailures,
  unhealthyHosts,
} from '../../src/flow/host-health.mjs';
import { repoRoot, workspaceStateDir } from '../../src/job-store.mjs';

const SAMPLE_PLAN = {
  stages: [
    {
      index: 1,
      kind: 'serial',
      steps: [
        {
          id: 's1',
          task: '分析配置',
          kind: 'analysis',
          readonly: true,
          files: [],
          depends_on: [],
          target: '',
          model: null,
        },
      ],
    },
  ],
};

function sampleCatalog(candidates) {
  return {
    readyHosts: new Set(candidates),
    candidates,
    modelsByHost: new Map([
      ['claude', new Set(['claude-sonnet-5'])],
      ['codex', new Set(['gpt-6.2-sol'])],
    ]),
    defaultByHost: new Map([
      ['claude', 'claude-sonnet-5'],
      ['codex', 'gpt-6.2-sol'],
    ]),
    statsByHost: new Map(),
    config: {},
  };
}

test('auth error detection covers CLI credential failures', () => {
  assert.equal(isAuthError('Invalid API key · Please run /login'), true);
  assert.equal(isAuthError('Job failed: Not signed in. run grok login --device-code'), true);
  assert.equal(isAuthError('401 unauthorized'), true);
  assert.equal(isAuthError('语法错误'), false);
});

test('unhealthy hosts expire and can be cleared', () => {
  clearHostHealth();
  const now = Date.now();
  markHostUnhealthy('claude', 'Invalid API key', now);
  assert.equal(unhealthyHosts(now).has('claude'), true);
  assert.equal(unhealthyHosts(now + 11 * 60 * 1000).has('claude'), false);
  markHostUnhealthy('grok', 'Not signed in', now);
  clearHostHealth();
  assert.equal(unhealthyHosts(now).size, 0);
});

test('recent auth failures seed unhealthy hosts and redirect assignment', () => {
  const tempHome = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-health-'));
  const previousHome = process.env.ACW_HOME;
  process.env.ACW_HOME = tempHome;
  try {
    clearHostHealth();
    const root = repoRoot(process.cwd());
    const stateDir = workspaceStateDir(root);
    fs.mkdirSync(stateDir, { recursive: true });
    const resultFile = path.join(stateDir, 'failed-claude.result.md');
    fs.writeFileSync(resultFile, 'Job failed: Invalid API key · Please run /login');
    const now = new Date().toISOString();
    fs.writeFileSync(
      path.join(stateDir, 'state.json'),
      JSON.stringify({
        jobs: [
          {
            id: 'claude-test',
            target: 'claude',
            status: 'error',
            finished_at: now,
            result_file: resultFile,
          },
        ],
      })
    );
    const blocked = scanRecentAuthFailures({ root });
    assert.equal(blocked.has('claude'), true);
    const catalog = sampleCatalog(['claude', 'codex']);
    catalog.candidates = catalog.candidates.filter((host) => !blocked.has(host));
    const assigned = assignPlanSteps(SAMPLE_PLAN, catalog);
    assert.equal(assigned.stages[0].steps[0].target, 'codex');
  } finally {
    if (previousHome === undefined) delete process.env.ACW_HOME;
    else process.env.ACW_HOME = previousHome;
    clearHostHealth();
    fs.rmSync(tempHome, { recursive: true, force: true });
  }
});
