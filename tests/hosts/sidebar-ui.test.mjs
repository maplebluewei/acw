import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { apply as applyDshPlugin } from '../../dsh/index.mjs';
import { installForAgyHost } from '../../src/installer.mjs';
import { updateState } from '../../src/job-store.mjs';
import {
  cancelBoardJob,
  listWorkspaceBoard,
  readBoardJobDetail,
} from '../../src/sidebar-state.mjs';
import { startSidecarServer } from '../../src/sidecar/server.mjs';
import { buildDshClientBundle, syncDshClient } from '../../src/ui/sync-dsh-client.mjs';
import { FAKE_FILES, ROOT_DIR } from '../helpers/paths.mjs';
import { loadDshClientModule, runAcwInHome, withTempWorkspace } from '../helpers/sidebar.mjs';

const { codex: FAKE_CODEX } = FAKE_FILES;

test('sidebar covers every harness with a pixel icon and a capability chip', () => {
  const board = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.js'), 'utf8');
  const bundle = fs.readFileSync(path.join(ROOT_DIR, 'dsh', 'client.js'), 'utf8');
  for (const target of ['agy', 'claude', 'codex', 'cursor', 'dsh', 'grok', 'kiro']) {
    assert.match(
      board,
      new RegExp(`^    ${target}:`, 'm'),
      `TARGET_PIXEL_SVGS is missing ${target}`
    );
    assert.ok(
      board.includes(`{ id: '${target}', cmd: '/acw-${target}' }`),
      `capability grid is missing /acw-${target}`
    );
    assert.ok(
      bundle.includes(`/acw-${target}`),
      `generated dsh/client.js is missing /acw-${target}`
    );
  }
  assert.ok(board.includes('    flow:'), 'TARGET_PIXEL_SVGS is missing flow');
  assert.ok(board.includes("'acw-swarm-wrap'"), 'board is missing the workflow module');
  assert.ok(board.includes('function buildFlowGroups'), 'board is missing flow group helper');
  const css = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.css'), 'utf8');
  assert.match(css, /\.acw-swarm-node/u, 'board css is missing workflow nodes');
  assert.ok(bundle.includes('acw-swarm-wrap'), 'generated dsh/client.js is missing the module');
  assert.match(
    board,
    /segmented\.append\(sessionBtn, workspaceBtn, flowDivider, flowToggle\)/u,
    'workflow toggle must sit in the same segmented bar as session/workspace'
  );
  assert.match(board, /flowWrap\.append\(flowBody\)/u, 'flow wrap should only hold the body');
  assert.match(css, /\.acw-seg-divider/u, 'board css is missing the segmented divider');
  assert.ok(bundle.includes('acw-seg-divider'), 'generated client is missing the inline toggle');
});

test('workflow view is diagram-only while session/workspace keep flow steps', () => {
  const boardSource = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.js'), 'utf8');
  const bundle = fs.readFileSync(path.join(ROOT_DIR, 'dsh', 'client.js'), 'utf8');
  assert.match(boardSource, /function isFlowRoot\(job\)/u, 'missing flow-root predicate');
  assert.match(boardSource, /function isFlowStep\(job\)/u, 'missing flow-step predicate');
  assert.match(boardSource, /applyScopeSelection\('flow', true\)/u, 'flow tab is not a scope');
  assert.match(
    boardSource,
    /listEl\.hidden = state\.scope === 'flow'/u,
    'workflow view still renders task cards'
  );
  assert.match(
    boardSource,
    /state\.jobs\.filter\(\(j\) => !isFlowRoot\(j\)\)/u,
    'task views must only exclude the flow root, not its steps'
  );
  assert.match(boardSource, /if \(!isFlowJob\(job\)\) continue/u, 'diagram membership drifted');
  assert.match(boardSource, /flowWrap\.hidden = !showFlows/u, 'diagram is not scope-gated');
  assert.match(boardSource, /acw-swarm-step-detail/u, 'path nodes lost their in-view detail');
  assert.match(boardSource, /acw-swarm-step-locate/u, 'step detail lost its locate action');
  assert.match(
    boardSource,
    /section\.append\(sectionBar, workspaceStrip, errorBanner, flowWrap, listEl\)/u,
    'workspace label must sit above the flow diagram, like in the task views'
  );
  assert.doesNotMatch(boardSource, /flowExpanded/u, 'workflow tab must not be a disclosure');
  assert.doesNotMatch(boardSource, /api\/flow/u, 'unexpected new backend endpoint');
  assert.match(
    bundle,
    /state\.jobs\.filter\(\(j\) => !isFlowRoot\(j\)\)/u,
    'generated client is out of sync'
  );
});

test('flow groups are derived from board jobs without a backend API change', () => {
  const boardSource = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.js'), 'utf8');
  const loadBoard = new Function('globalThis', `${boardSource}\nreturn AcwBoard;`);
  const { buildFlowGroups } = loadBoard({});
  const groups = buildFlowGroups([
    {
      id: 'flow-1',
      target: 'flow',
      model: 'directive',
      status: 'running',
      started_at: '2026-12-11T07:00:00.000Z',
      phase: 'directive 2/3 · cursor',
      elapsed_ms: 120000,
    },
    {
      id: 'kiro-2',
      target: 'kiro',
      flow_id: 'flow-1',
      flow_stage: 'directive-2-kiro',
      status: 'running',
      started_at: '2026-12-11T07:02:00.000Z',
      elapsed_ms: 42000,
    },
    {
      id: 'kiro-1',
      target: 'kiro',
      flow_id: 'flow-1',
      flow_stage: 'directive-1-kiro',
      status: 'done',
      started_at: '2026-12-11T07:01:00.000Z',
      elapsed_ms: 60000,
    },
  ]);

  assert.equal(groups.length, 1);
  assert.equal(groups[0].status, 'running');
  assert.equal(groups[0].phase, 'directive 2/3 · cursor');
  assert.deepEqual(
    groups[0].steps.map((step) => step.id),
    ['kiro-1', 'kiro-2']
  );
  assert.equal(groups[0].current.id, 'kiro-2');
  assert.doesNotMatch(boardSource, /api\/flow/u);
});

test('parallel flow stages are grouped side by side from shared flow_group ids', () => {
  const boardSource = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.js'), 'utf8');
  const loadBoard = new Function('globalThis', `${boardSource}\nreturn AcwBoard;`);
  const { buildFlowGroups } = loadBoard({});
  const groups = buildFlowGroups([
    {
      id: 'flow-parallel',
      target: 'flow',
      status: 'done',
      started_at: '2026-12-11T08:00:00.000Z',
      finished_at: '2026-12-11T08:09:58.000Z',
      elapsed_ms: 598000,
    },
    {
      id: 'cursor-review',
      target: 'cursor',
      flow_id: 'flow-parallel',
      flow_stage: 'directive-1-cursor',
      flow_group: 'directive-stage-1',
      status: 'done',
      started_at: '2026-12-11T08:00:01.000Z',
      elapsed_ms: 406000,
    },
    {
      id: 'cursor-simplify',
      target: 'cursor',
      flow_id: 'flow-parallel',
      flow_stage: 'directive-2-cursor',
      flow_group: 'directive-stage-1',
      status: 'done',
      started_at: '2026-12-11T08:00:02.000Z',
      elapsed_ms: 83000,
    },
    {
      id: 'kiro-summary',
      target: 'kiro',
      flow_id: 'flow-parallel',
      flow_stage: 'directive-3-kiro',
      status: 'done',
      started_at: '2026-12-11T08:06:40.000Z',
      elapsed_ms: 108000,
    },
  ]);

  assert.equal(groups.length, 1);
  assert.deepEqual(
    groups[0].stages.map((stage) => ({
      parallel: stage.parallel,
      steps: stage.steps.map((step) => step.id),
    })),
    [
      { parallel: true, steps: ['cursor-review', 'cursor-simplify'] },
      { parallel: false, steps: ['kiro-summary'] },
    ]
  );
  assert.match(boardSource, /acw-swarm-branch/u);
  const css = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.css'), 'utf8');
  assert.match(css, /\.acw-swarm-branch-steps/u);
});

test('model labels show only the primary model id without effort or fixed settings', () => {
  const boardPath = path.join(ROOT_DIR, 'src/ui/acw-board.js');
  const boardSource = fs.readFileSync(boardPath, 'utf8');
  // Supply a throwaway `globalThis` so the browser-side global assignment at the
  // end of the source does not leak into the test process.
  const loadBoard = new Function('globalThis', `${boardSource}\nreturn AcwBoard;`);
  const { shortModelLabel } = loadBoard({});

  assert.equal(shortModelLabel('deepseek-3.2', null), 'deepseek-3.2');
  assert.equal(shortModelLabel('grok-4.7', null), 'grok-4.7');
  assert.equal(shortModelLabel('claude-sonnet-5-5', null), 'claude-sonnet-5-5');
  assert.equal(shortModelLabel('gpt-6.2-sol', 'high'), 'gpt-6.2-sol');
  assert.equal(shortModelLabel('gemini-4-hydrogen-high', 'high'), 'gemini-4-hydrogen-high');
  assert.equal(shortModelLabel('grok-4.6[effort=medium,fast=false]', 'medium'), 'grok-4.6');
  assert.equal(
    shortModelLabel('grok-4.7[context=256k,reasoning_effort=medium,fast=false]', 'medium'),
    'grok-4.7'
  );
  assert.equal(shortModelLabel(null, null), 'inherit');
  assert.equal(shortModelLabel(null, 'low'), 'inherit');
  assert.equal(shortModelLabel('', null), 'inherit');
  assert.equal(shortModelLabel(null, null, 'grok-4.7'), 'grok-4.7');
  assert.equal(shortModelLabel(null, 'high', 'deepseek-3.2'), 'deepseek-3.2');
  assert.equal(shortModelLabel('', null, 'composer-2.5'), 'composer-2.5');
  assert.equal(shortModelLabel(null, 'low', 'gpt-6-astra'), 'gpt-6-astra');
  assert.equal(shortModelLabel(null, 'medium', 'grok-4.6[effort=medium,fast=false]'), 'grok-4.6');
  assert.equal(shortModelLabel('grok-4.7', null, 'ignored-snapshot'), 'grok-4.7');

  assert.doesNotMatch(boardSource, /replace\(\/\^deepseek-\//);
  assert.doesNotMatch(boardSource, /return 'default'/);
  // The snapshot replaces the old "· inherit" suffix; the nuance is in the tooltip.
  assert.doesNotMatch(boardSource, /· inherit/);
  assert.doesNotMatch(boardSource, /推理强度：/);
  assert.doesNotMatch(boardSource, /· Effort:/);
  const bundle = fs.readFileSync(path.join(ROOT_DIR, 'dsh', 'client.js'), 'utf8');
  assert.match(bundle, /modelTitleInherit/);
  assert.match(bundle, /modelTitleEffective/);
  assert.match(bundle, /roleEl\.title/);
});

test('board items forward model_inherit so inherited models stay distinguishable', async () => {
  await withTempWorkspace(async ({ repo }) => {
    updateState((state) => {
      state.jobs.push(
        {
          id: 'kiro-inherit-001',
          target: 'kiro',
          status: 'done',
          model: null,
          model_inherit: true,
          started_at: '2026-01-01T00:00:00.000Z',
          finished_at: '2026-01-01T00:00:05.000Z',
        },
        {
          id: 'kiro-explicit-001',
          target: 'kiro',
          status: 'done',
          model: 'deepseek-3.2',
          model_inherit: false,
          started_at: '2026-01-01T00:00:01.000Z',
          finished_at: '2026-01-01T00:00:06.000Z',
        },
        {
          id: 'legacy-null-001',
          target: 'cursor',
          status: 'done',
          started_at: '2026-01-01T00:00:02.000Z',
          finished_at: '2026-01-01T00:00:07.000Z',
        },
        {
          id: 'cursor-effective-001',
          target: 'cursor',
          status: 'done',
          model: null,
          model_inherit: true,
          effective_model: 'composer-2.5',
          effective_model_source: 'host_cli',
          started_at: '2026-01-01T00:00:03.000Z',
          finished_at: '2026-01-01T00:00:08.000Z',
        }
      );
    }, repo);

    const board = listWorkspaceBoard(pathToFileURL(repo).href, {
      callerSessionId: 'no-such-session',
    });
    const inheritJob = board.jobs.find((j) => j.id === 'kiro-inherit-001');
    const explicitJob = board.jobs.find((j) => j.id === 'kiro-explicit-001');
    const legacyJob = board.jobs.find((j) => j.id === 'legacy-null-001');
    const effectiveJob = board.jobs.find((j) => j.id === 'cursor-effective-001');
    assert.equal(inheritJob.model, null);
    assert.equal(inheritJob.model_inherit, true);
    assert.equal(inheritJob.effective_model, null, 'historical jobs have no snapshot');
    assert.equal(explicitJob.model, 'deepseek-3.2');
    assert.equal(explicitJob.model_inherit, false);
    assert.equal(legacyJob.model, null);
    assert.equal(legacyJob.model_inherit, true, 'legacy jobs without the flag count as inherit');
    assert.equal(effectiveJob.model, null, 'the snapshot never rewrites the requested model');
    assert.equal(effectiveJob.model_inherit, true);
    assert.equal(effectiveJob.effective_model, 'composer-2.5');
    assert.equal(effectiveJob.effective_model_source, 'host_cli');
  });
});

test('sidebar-state queries board, caller attribution, legacy jobs, and safe cancel', async () => {
  await withTempWorkspace(async ({ repo, home }) => {
    // 1. Insert a legacy job without caller_host / caller_session_id
    const legacyResult = path.join(home, 'legacy.result.md');
    fs.writeFileSync(legacyResult, 'Legacy output\n');
    updateState((state) => {
      state.jobs.push({
        id: 'codex-legacy-001',
        target: 'codex',
        status: 'done',
        readonly: true,
        model: 'gpt-6.2-sol',
        started_at: '2026-01-01T00:00:00.000Z',
        finished_at: '2026-01-01T00:00:05.000Z',
        result_file: legacyResult,
        log_file: path.join(home, 'legacy.log'),
      });
    }, repo);

    // 2. Launch a finished job with Antigravity caller session attribution
    const sendDone = runAcwInHome(
      ['send', '--to', 'agy', '--readonly', '--json', '--prompt', 'Audit sidebar module'],
      {
        cwd: repo,
        home,
        env: { ACW_CALLER_HOST: 'agy', ANTIGRAVITY_CONVERSATION_ID: 'conv-alpha' },
      }
    );
    assert.equal(sendDone.code, 0, sendDone.stderr);
    const doneId = JSON.parse(sendDone.stdout).job_id;
    const waitDone = runAcwInHome(['wait', doneId, '--timeout', '10s'], { cwd: repo, home });
    assert.equal(waitDone.code, 0, waitDone.stderr);

    // 3. Launch a running hanging job for another session to verify sort order & safe cancel
    const sendHang = runAcwInHome(
      ['send', '--to', 'codex', '--json', '--prompt', 'Long running task'],
      {
        cwd: repo,
        home,
        env: {
          FAKE_CODEX_HANG: '1',
          ACW_CALLER_HOST: 'dsh',
          ACW_CALLER_SESSION_ID: 'dsh-sess-2',
        },
      }
    );
    assert.equal(sendHang.code, 0, sendHang.stderr);
    const hangId = JSON.parse(sendHang.stdout).job_id;

    // Query via file:// URI
    const board = listWorkspaceBoard(pathToFileURL(repo).href, { callerSessionId: 'conv-alpha' });
    assert.equal(fs.realpathSync.native(board.workspace), fs.realpathSync.native(repo));
    assert.equal(board.caller_session_id, 'conv-alpha');
    assert.equal(board.jobs.length, 3);
    // Running job sorts first, then newest finished (doneId), then older legacy job
    assert.equal(board.jobs[0].id, hangId);
    assert.equal(board.jobs[0].status, 'running');
    assert.equal(board.jobs[0].caller_host, 'dsh');
    assert.equal(board.jobs[0].caller_match, false);

    const matchedJob = board.jobs.find((j) => j.id === doneId);
    assert.equal(matchedJob.caller_host, 'agy');
    assert.equal(matchedJob.caller_session_id, 'conv-alpha');
    assert.equal(matchedJob.caller_match, true);
    assert.match(matchedJob.prompt_preview, /Audit sidebar module/);
    assert.equal(matchedJob.has_result, true);

    const legacyJob = board.jobs.find((j) => j.id === 'codex-legacy-001');
    assert.equal(legacyJob.caller_host, null);
    assert.equal(legacyJob.caller_session_id, null);
    assert.equal(legacyJob.caller_match, false);

    // Detail view + missing job safety
    const detail = readBoardJobDetail(repo, doneId);
    assert.equal(detail.ok, true);
    assert.match(detail.result_text, /Audit sidebar module/);
    assert.equal(detail.diagnostics.job_id, doneId);
    assert.equal(readBoardJobDetail(repo, 'missing-job').ok, false);

    // Safe cancel never exits process on missing or running jobs
    const missingCancel = await cancelBoardJob(repo, 'does-not-exist');
    assert.equal(missingCancel.ok, false);

    const cancelRes = await cancelBoardJob(repo, hangId);
    assert.equal(cancelRes.ok, true);
    assert.equal(cancelRes.status, 'canceled');
    const idempotentCancel = await cancelBoardJob(repo, hangId);
    assert.equal(idempotentCancel.ok, true);
    assert.equal(idempotentCancel.status, 'canceled');
  });
});

test('dsh client bundle has zero drift, exposes ./client, and runs /acw-ctl', async () => {
  await withTempWorkspace(async ({ repo, home }) => {
    // 1. Verify zero drift between src/ui/* + dsh/client-bridge.js and dsh/client.js
    const syncCheck = syncDshClient({ write: false });
    const diskClient = fs.readFileSync(path.join(ROOT_DIR, 'dsh', 'client.js'), 'utf8');
    assert.equal(diskClient, buildDshClientBundle());
    assert.equal(syncCheck.changed, false);
    assert.doesNotMatch(diskClient, /^\s*(?:import|export)\s/m);
    assert.match(diskClient, /\/acw-swarm/);
    assert.match(diskClient, /acw flow trace/);
    assert.match(diskClient, /targetId === 'flow'/);

    // 2. Verify dsh/package.json manifest
    const dshPkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'dsh', 'package.json'), 'utf8'));
    assert.equal(dshPkg.exports['./client'], './client.js');
    assert.equal(dshPkg.dsh.client.platform, 'web');
    assert.deepEqual(dshPkg.dsh.client.inject, [
      '@deepseek-ai/dsh-client-ui-sidebar-right',
      '@deepseek-ai/dsh-client-ui-session',
      '@deepseek-ai/dsh-client-ui-conversation',
      '@deepseek-ai/dsh-api-remotes',
    ]);

    // 3. Verify client.js UMD registration via simulated __ModuleLoader__
    const loadedModule = loadDshClientModule(diskClient);
    const tabRegs = [];
    const slotRegs = [];
    loadedModule.apply({
      effect: (fn) => fn(),
      sidebarRightTabs: { register: (cfg) => tabRegs.push(cfg) },
      slots: {
        inject: (_slot, cb) => cb(),
        register: (meta) => slotRegs.push(meta.name),
      },
      sidebarRight: {},
      remote: { commands: {} },
    });
    assert.equal(tabRegs[0].id, 'acw-dsh');
    assert.equal(tabRegs[0].kind, 'acw');
    assert.deepEqual(slotRegs, [
      'sidebar.right.pane.tab',
      'sidebar.right.pane.tab.title',
      'conversation.session.header.actions',
    ]);

    // 4. Verify dsh/index.mjs registers /acw-ctl and handles list / detail / cancel
    const registeredCommands = [];
    const registeredTools = [];
    applyDshPlugin({
      inject(deps, fn) {
        if (deps[0] === 'tools') {
          fn({ get: () => null, tools: { register: (t) => registeredTools.push(t) } });
        } else if (deps[0] === 'commands') {
          fn({ get: () => null, commands: { register: (c) => registeredCommands.push(c) } });
        }
      },
    });
    const ctl = registeredCommands.find((c) => c.name === 'acw-ctl');
    const sendTool = registeredTools.find((t) => t.name === 'acw_send');
    assert.ok(ctl && sendTool, 'expected /acw-ctl and acw_send registrations');

    const fakeAgent = { session: { id: 'dsh-s42', header: { id: 'dsh-s42', cwd: repo } } };
    const savedEnv = {
      CODEX_BIN: process.env.CODEX_BIN,
      ACW_CONFIG_DIR: process.env.ACW_CONFIG_DIR,
      FAKE_CODEX_HANG: process.env.FAKE_CODEX_HANG,
    };
    process.env.CODEX_BIN = FAKE_CODEX;
    process.env.ACW_CONFIG_DIR = home;
    process.env.FAKE_CODEX_HANG = '1';
    let dshSend;
    try {
      dshSend = await sendTool.execute({ to: 'codex', prompt: 'DSH task' }, { agent: fakeAgent });
    } finally {
      for (const [key, val] of Object.entries(savedEnv)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    }
    assert.equal(dshSend.ok, true, dshSend.output);
    const hangId = JSON.parse(dshSend.output).job_id;

    const listRes = await ctl.handler({ agent: fakeAgent, rawInput: '{"action":"list"}' });
    assert.equal(listRes.kind, 'success');
    const listBody = JSON.parse(listRes.text);
    assert.equal(listBody.jobs[0].id, hangId);
    assert.equal(listBody.jobs[0].caller_host, 'dsh');
    assert.equal(listBody.jobs[0].caller_session_id, 'dsh-s42');
    assert.equal(listBody.jobs[0].caller_match, true);

    const detailRes = await ctl.handler({
      agent: fakeAgent,
      rawInput: JSON.stringify({ action: 'detail', id: hangId }),
    });
    assert.equal(detailRes.kind, 'success');
    assert.equal(JSON.parse(detailRes.text).job_id, hangId);

    const cancelRes = await ctl.handler({
      agent: fakeAgent,
      rawInput: JSON.stringify({ action: 'cancel', id: hangId }),
    });
    assert.equal(cancelRes.kind, 'success');
    assert.equal(JSON.parse(cancelRes.text).status, 'canceled');
  });
});

test('Antigravity sidecar enforces token auth and emits sidecar.json', async () => {
  await withTempWorkspace(async ({ repo, home }) => {
    const sidecar = await startSidecarServer({
      port: 0,
      token: 'test-tok',
      workspaceFallback: repo,
      quiet: true,
    });

    try {
      // 1. Static assets & HTML shell
      const htmlRes = await fetch(`${sidecar.url}/`);
      assert.equal(htmlRes.status, 200);
      const html = await htmlRes.text();
      assert.match(html, /\/board\.css/);
      assert.match(html, /\/board\.js/);
      assert.match(html, /\/sidecar-bridge\.js/);

      const jsRes = await fetch(`${sidecar.url}/board.js`);
      assert.equal(jsRes.status, 200);
      assert.match(await jsRes.text(), /AcwBoard/);

      // 2. Launch a hanging job and query /api/board + /api/job + /api/cancel
      const hang = runAcwInHome(['send', '--to', 'codex', '--json', '--prompt', 'Sidecar job'], {
        cwd: repo,
        home,
        env: { FAKE_CODEX_HANG: '1', ANTIGRAVITY_CONVERSATION_ID: 'agy-conv-9' },
      });
      const hangId = JSON.parse(hang.stdout).job_id;

      const wsParam = encodeURIComponent(pathToFileURL(repo).href);
      const boardRes = await fetch(
        `${sidecar.url}/api/board?workspace=${wsParam}&conversationId=agy-conv-9`
      );
      assert.equal(boardRes.status, 200);
      const boardJson = await boardRes.json();
      assert.equal(boardJson.jobs[0].id, hangId);
      assert.equal(boardJson.jobs[0].caller_match, true);

      const jobRes = await fetch(`${sidecar.url}/api/job?id=${encodeURIComponent(hangId)}`);
      assert.equal(jobRes.status, 200);
      assert.equal((await jobRes.json()).job_id, hangId);

      // Unauthorized POST without token -> 401
      const unauthCancel = await fetch(`${sidecar.url}/api/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace: repo, id: hangId }),
      });
      assert.equal(unauthCancel.status, 401);

      // Authorized POST with X-Sidecar-Token -> 200
      const authCancel = await fetch(`${sidecar.url}/api/cancel`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Sidecar-Token': 'test-tok',
        },
        body: JSON.stringify({ workspace: repo, id: hangId }),
      });
      assert.equal(authCancel.status, 200);
      const cancelBody = await authCancel.json();
      assert.equal(cancelBody.ok, true);
      assert.equal(cancelBody.status, 'canceled');

      // 3. Verify installForAgyHost sidecar.json & plugin.json schema compliance
      const agyPluginsRoot = path.join(home, 'agy-plugins');
      const agyInstall = installForAgyHost({
        discovered: { agy: { installed: true } },
        pluginsRoot: agyPluginsRoot,
      });
      const sidecarJsonPath = path.join(
        agyInstall.pluginDir,
        'sidecars',
        'acw_board',
        'sidecar.json'
      );
      assert.equal(fs.existsSync(sidecarJsonPath), true);
      const sidecarManifest = JSON.parse(fs.readFileSync(sidecarJsonPath, 'utf8'));
      assert.equal(sidecarManifest.command, process.execPath);
      assert.ok(sidecarManifest.args[0].endsWith(path.join('src', 'sidecar', 'server.mjs')));
      assert.equal(sidecarManifest.has_web_ui, true);
      assert.equal(sidecarManifest.restart_policy, 'always');
      assert.equal(sidecarManifest.agent_permissions.allows_user_interactions, false);
      const entrypoints = sidecarManifest.ui_config.views.map((v) => v.entrypoint);
      assert.deepEqual(entrypoints, [
        'SIDECAR_UI_ENTRYPOINT_AUX_PANE',
        'SIDECAR_UI_ENTRYPOINT_SIDEBAR',
      ]);

      const pluginJson = JSON.parse(
        fs.readFileSync(path.join(agyInstall.pluginDir, 'plugin.json'), 'utf8')
      );
      const allowedKeys = new Set([
        'name',
        'description',
        'logo',
        'suggestedPrompts',
        'displayName',
        'version',
        'author',
        'homepage',
        'repository',
        'disabled',
      ]);
      for (const key of Object.keys(pluginJson)) {
        assert.ok(allowedKeys.has(key), `unexpected plugin.json key: ${key}`);
      }
    } finally {
      await sidecar.close();
    }
  });
});

test('dsh and agy sidebars opt into the honeycomb swarm graph', () => {
  const dshBridge = fs.readFileSync(path.join(ROOT_DIR, 'dsh', 'client-bridge.js'), 'utf8');
  const agyBridge = fs.readFileSync(
    path.join(ROOT_DIR, 'src', 'sidecar', 'sidecar-bridge.js'),
    'utf8'
  );
  assert.match(dshBridge, /flowHive:\s*true/, 'dsh bridge enables the hive graph');
  assert.match(agyBridge, /flowHive:\s*true/, 'agy bridge enables the hive graph');
  // The generated bundle must carry the same opt-in so the shipped plugin
  // renders the hive without needing a regeneration at host runtime.
  const bundle = fs.readFileSync(path.join(ROOT_DIR, 'dsh', 'client.js'), 'utf8');
  assert.match(bundle, /flowHive:\s*true/, 'generated dsh bundle enables the hive graph');
  assert.match(bundle, /acw-hive-hex/, 'generated dsh bundle includes hive cells');
});
