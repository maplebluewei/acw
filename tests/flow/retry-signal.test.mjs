import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDirectiveRunner } from '../../src/flow/directive.mjs';
import {
  classifyAbnormalInterruption,
  inspectCancelEvidence,
  isAbnormalSignalCancellation,
  withAbnormalSignalRetry,
} from '../../src/flow/retry-signal.mjs';

const signalError = Object.assign(
  new Error(
    'Flow step codex-261225085140-53d107 (codex) failed with status "canceled": ' +
      'Execution canceled.'
  ),
  { reason: 'canceled', jobId: 'codex-261225085140-53d107' }
);

// A readonly grok step tried to run `node -e`; headless `dontAsk` could not
// approve it, so the host cancelled its own turn and acw reported target_error.
const hostCancelError = Object.assign(
  new Error(
    'Flow step grok-261226020755-aa947d (grok) failed with status "error": Job failed:\n' +
      'Grok Build turn did not complete normally (stopReason=cancelled).'
  ),
  { reason: 'target_error', jobId: 'grok-261226020755-aa947d' }
);

function noWait() {
  return Promise.resolve();
}

test('abnormal signal cancellation is distinguished from explicit cancel', () => {
  assert.equal(isAbnormalSignalCancellation({ err: signalError }), true);
  assert.equal(
    isAbnormalSignalCancellation({ err: signalError, job: { status: 'canceled' } }),
    true
  );
  assert.equal(isAbnormalSignalCancellation({ err: signalError, ctxAborted: true }), false);
  assert.equal(
    isAbnormalSignalCancellation({
      err: signalError,
      job: { status: 'canceled', cancel_requested_at: '2026-12-25T08:52:32.693Z' },
    }),
    false
  );
  assert.equal(isAbnormalSignalCancellation({ err: signalError, cancelMarkerExists: true }), false);
  assert.equal(
    isAbnormalSignalCancellation({
      err: Object.assign(new Error('Invalid API key · Please run /login'), {
        reason: 'auth_failed',
      }),
    }),
    false
  );
  assert.equal(
    isAbnormalSignalCancellation({
      err: Object.assign(new Error('Flow execution canceled with incomplete teardown (boom).'), {
        reason: 'canceled',
      }),
    }),
    false
  );
});

test('host turn cancellation is a distinct retryable interruption', () => {
  assert.equal(classifyAbnormalInterruption({ err: hostCancelError }), 'host');
  assert.equal(isAbnormalSignalCancellation({ err: hostCancelError }), true);
  assert.equal(classifyAbnormalInterruption({ err: signalError }), 'signal');
  assert.equal(
    classifyAbnormalInterruption({
      err: Object.assign(
        new Error('Grok Build turn did not complete normally (stopReason=cancelled).'),
        {
          reason: 'target_error',
        }
      ),
      ctxAborted: true,
    }),
    null
  );
  assert.equal(
    classifyAbnormalInterruption({
      err: hostCancelError,
      job: { status: 'error', cancel_requested_at: '2026-12-26T02:08:31.760Z' },
    }),
    null
  );
  assert.equal(
    classifyAbnormalInterruption({
      err: new Error('unexpected status 451 Unavailable For Legal Reasons'),
    }),
    null
  );
});

test('host cancellation retry uses a hardened read-only prompt', async () => {
  const prompts = [];
  let calls = 0;
  const wrapped = withAbnormalSignalRetry(
    async (_step, prompt) => {
      prompts.push(prompt);
      calls += 1;
      if (calls === 1) throw hostCancelError;
      return { text: 'ok' };
    },
    {
      wait: noWait,
      backoffMs: 0,
      retryPrompt: (prompt) => `${prompt}\n\n## 重试约束（必须遵守）`,
    }
  );
  const out = await wrapped({}, '原始 prompt', { cwd: process.cwd() });
  assert.equal(out.text, 'ok');
  assert.equal(calls, 2);
  assert.equal(prompts[0], '原始 prompt');
  assert.match(prompts[1], /重试约束（必须遵守）/);
});

test('signal cancellation retry keeps the original prompt', async () => {
  const prompts = [];
  let calls = 0;
  const wrapped = withAbnormalSignalRetry(
    async (_step, prompt) => {
      prompts.push(prompt);
      calls += 1;
      if (calls === 1) throw signalError;
      return { text: 'ok' };
    },
    { wait: noWait, backoffMs: 0, retryPrompt: (prompt) => `${prompt}\n\nHARDENED` }
  );
  await wrapped({}, '原始 prompt', { cwd: process.cwd() });
  assert.deepEqual(prompts, ['原始 prompt', '原始 prompt']);
});

test('inspectCancelEvidence reads explicit cancel markers from acw state', async () => {
  const err = Object.assign(new Error('Execution canceled.'), {
    reason: 'canceled',
    jobId: 'codex-261225085140-53d107',
  });
  const root = '/nonexistent-root-for-retry-signal-test';
  const clean = inspectCancelEvidence(err, { root });
  assert.equal(clean.jobId, 'codex-261225085140-53d107');
  assert.equal(clean.job, null);
  assert.equal(clean.cancelMarkerExists, false);
  assert.equal(isAbnormalSignalCancellation({ err, ...clean }), true);
});

test('withAbnormalSignalRetry retries once on abnormal signal and succeeds', async () => {
  let calls = 0;
  const wrapped = withAbnormalSignalRetry(
    async () => {
      calls += 1;
      if (calls === 1) throw signalError;
      return { text: 'ok' };
    },
    { wait: noWait, backoffMs: 0 }
  );
  const out = await wrapped({}, 'prompt', { cwd: process.cwd() });
  assert.equal(out.text, 'ok');
  assert.equal(calls, 2);
});

test('withAbnormalSignalRetry does not retry explicit cancels or business errors', async () => {
  for (const scenario of [
    { name: 'explicit', err: signalError, opts: { isAborted: () => true } },
    { name: 'business', err: new Error('Invalid API key'), opts: {} },
  ]) {
    let calls = 0;
    const wrapped = withAbnormalSignalRetry(
      async () => {
        calls += 1;
        throw scenario.err;
      },
      { wait: noWait, backoffMs: 0, ...scenario.opts }
    );
    await assert.rejects(wrapped({}, 'prompt', {}), scenario.err);
    assert.equal(calls, 1, scenario.name);
  }
});

test('withAbnormalSignalRetry preserves error after exhausting retries', async () => {
  let calls = 0;
  const wrapped = withAbnormalSignalRetry(
    async () => {
      calls += 1;
      throw signalError;
    },
    { wait: noWait, backoffMs: 0 }
  );
  await assert.rejects(wrapped({}, 'prompt', {}), (err) => {
    assert.equal(err, signalError);
    assert.equal(err.retriedAfterSignal, 1);
    return true;
  });
  assert.equal(calls, 2);
});

test('readonly directive steps forbid command execution in the prompt', async () => {
  const prompts = [];
  const runner = createDirectiveRunner(
    {
      raw: '/acw-grok A',
      readonly: true,
      steps: [{ index: 1, target: 'grok', token: '/acw-grok', task: '分析代码', readonly: true }],
    },
    {
      runStep: async (_step, prompt) => {
        prompts.push(prompt);
        return { text: 'done' };
      },
    }
  );
  await runner({ prompt: 'base' });
  assert.match(prompts[0], /禁止执行终端命令/);
});

test('directive runner retries only the interrupted parallel step', async () => {
  const calls = [];
  const runner = createDirectiveRunner(
    {
      raw: '/acw-codex A /acw-grok B',
      steps: [
        { index: 1, target: 'codex', token: '/acw-codex', task: 'A' },
        { index: 2, target: 'grok', token: '/acw-grok', task: 'B' },
      ],
      stages: [
        {
          index: 1,
          kind: 'parallel',
          steps: [
            { index: 1, target: 'codex', token: '/acw-codex', task: 'A' },
            { index: 2, target: 'grok', token: '/acw-grok', task: 'B' },
          ],
        },
      ],
    },
    {
      runStep: async (step) => {
        calls.push(step.target);
        if (step.target === 'grok' && calls.filter((c) => c === 'grok').length === 1) {
          throw signalError;
        }
        return { text: `${step.target} done`, jobId: `${step.target}-job` };
      },
    }
  );
  const report = await runner({ prompt: 'base' });
  assert.deepEqual(calls, ['codex', 'grok', 'grok']);
  assert.match(report, /codex done/);
  assert.match(report, /grok done/);
});
