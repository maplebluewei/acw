import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FAKE_FILES } from '../helpers/paths.mjs';
import { applyPanelSession, panelSessionId, startPanelServer } from '../../src/panel/server.mjs';
import { clearHostScanCache } from '../../src/panel/host-scan.mjs';
import { updateState, workspaceStateDir } from '../../src/job-store.mjs';

const TOKEN = 'panel-test-token';
const BIN_KEYS = {
  agy: 'AGY_BIN',
  codex: 'CODEX_BIN',
  claude: 'CLAUDE_BIN',
  dsh: 'DSH_BIN',
  grok: 'GROK_BIN',
  cursor: 'CURSOR_BIN',
  kiro: 'KIRO_BIN',
};

async function withPanelServer(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-panel-http-home-'));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-panel-http-ws-'));
  const saved = {};
  const keys = [...Object.values(BIN_KEYS), 'ACW_HOME', 'ACW_CONFIG_DIR', 'ACW_PANEL_TOKEN'];
  for (const key of keys) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.ACW_HOME = path.join(home, '.acw');
  process.env.ACW_CONFIG_DIR = process.env.ACW_HOME;
  for (const [id, key] of Object.entries(BIN_KEYS)) process.env[key] = FAKE_FILES[id];
  clearHostScanCache();
  const started = await startPanelServer({ home, workspace, token: TOKEN, quiet: true });
  const base = started.url.replace(/\/$/, '');
  const get = (p) => fetch(base + p);
  const post = (p, body, auth = true) =>
    fetch(base + p, {
      method: 'POST',
      headers: {
        ...(auth ? { 'X-Panel-Token': TOKEN } : {}),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body || {}),
    });
  try {
    await fn({ get, post, home, workspace, token: started.token, sessionId: started.sessionId });
  } finally {
    await started.close();
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    clearHostScanCache();
    for (const dir of [home, workspace]) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }
}

test('panel serves its own UI plus the unmodified board assets', async () => {
  await withPanelServer(async ({ get }) => {
    const res = await get('/');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /acw-panel-app/u);
    assert.match(html, /\/board\.js/u);
    for (const file of ['/panel.css', '/panel.js', '/board.css', '/board.js']) {
      const asset = await get(file);
      assert.equal(asset.status, 200, `${file} failed`);
      assert.ok((await asset.text()).length > 100, `${file} empty`);
    }
    assert.equal((await get('/missing')).status, 404);
  });
});

test('panel serves the official per-host pixel icons', async () => {
  await withPanelServer(async ({ get }) => {
    for (const id of ['agy', 'codex', 'claude', 'dsh', 'grok', 'cursor', 'kiro', 'swarm']) {
      const icon = await get(`/icons/${id}.svg`);
      assert.equal(icon.status, 200, `${id} icon failed`);
      assert.match(icon.headers.get('content-type'), /image\/svg\+xml/u);
      assert.match(await icon.text(), /<svg/u);
    }
    const swarmIcon = await get('/icons/swarm.svg');
    assert.equal(swarmIcon.status, 200, 'swarm icon failed');
    assert.match(await swarmIcon.text(), /<svg/u);
    assert.equal((await get('/icons/unknown.svg')).status, 404);
  });
});

test('panel exposes a per-host model catalogue for the dispatch dropdown', async () => {
  await withPanelServer(async ({ get }) => {
    const res = await get('/api/models?host=claude');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.host, 'claude');
    assert.ok(data.models.length > 0, 'built-in aliases must keep the list usable offline');
    assert.ok(
      data.models.every((entry) => typeof entry.id === 'string' && typeof entry.source === 'string')
    );
    assert.ok(data.models.every((entry) => !/^(inherit|auto)$/iu.test(entry.id)));

    const swarmRes = await get('/api/models?host=swarm');
    const swarmData = await swarmRes.json();
    assert.equal(swarmRes.status, 200);
    assert.equal(swarmData.host, 'swarm');
    assert.ok(swarmData.sources.includes('aggregate'));
    assert.ok(swarmData.count > 0);

    assert.equal((await get('/api/models')).status, 400);
    assert.equal((await get('/api/models?host=nope')).status, 400);
  });
});

test('panel owns a stable session id and folds legacy panel jobs into it', () => {
  const saved = process.env.ACW_PANEL_SESSION_ID;
  delete process.env.ACW_PANEL_SESSION_ID;
  try {
    const sid = panelSessionId('/Users/maple-blue');
    assert.match(sid, /^panel-[0-9a-f]{16}$/u);
    assert.equal(panelSessionId('/Users/maple-blue'), sid, 'session id must survive restarts');
    assert.notEqual(panelSessionId('/other/home'), sid, 'session id must be home-scoped');
    const ctx = { sessionId: sid };
    const board = {
      jobs: [
        { id: 'legacy', caller_host: 'panel', caller_session_id: null, caller_match: false },
        { id: 'dsh', caller_host: 'dsh', caller_session_id: 'other', caller_match: false },
        { id: 'own', caller_host: 'panel', caller_session_id: sid, caller_match: true },
      ],
    };
    applyPanelSession(board, sid, ctx);
    assert.equal(board.jobs[0].caller_match, true);
    assert.equal(board.jobs[0].caller_session_id, sid);
    assert.equal(board.jobs[1].caller_match, false, 'other hosts must not be adopted');
    assert.equal(board.jobs[2].caller_match, true);
    const foreign = { jobs: [{ caller_host: 'panel', caller_session_id: null }] };
    assert.equal(applyPanelSession(foreign, 'foreign-session', ctx), foreign);
    assert.equal(foreign.jobs[0].caller_session_id, null);
  } finally {
    if (saved === undefined) delete process.env.ACW_PANEL_SESSION_ID;
    else process.env.ACW_PANEL_SESSION_ID = saved;
  }
});

test('read APIs return host, workspace, board and aggregate payloads', async () => {
  await withPanelServer(async ({ get, home, workspace, sessionId }) => {
    const hosts = await (await get('/api/hosts')).json();
    assert.equal(hosts.ok, true);
    assert.equal(hosts.hosts.length, 8);
    assert.equal(hosts.scan_meta.home, home);
    const spaces = await (await get('/api/workspaces')).json();
    assert.equal(spaces.current, workspace);
    assert.ok(spaces.workspaces.length >= 1);
    assert.equal(spaces.session_id, sessionId);
    const board = await (await get('/api/board')).json();
    assert.equal(board.ok, true);
    assert.ok(Array.isArray(board.jobs));
    assert.equal(board.caller_session_id, sessionId, 'board must use the panel session');
    const aggregate = await (await get('/api/aggregate')).json();
    assert.equal(aggregate.ok, true);
    assert.ok(Array.isArray(aggregate.jobs));
  });
});

test('write APIs require the token and validate their payloads', async () => {
  await withPanelServer(async ({ post }) => {
    const unauthorized = await post('/api/cancel', { id: 'x' }, false);
    assert.equal(unauthorized.status, 401);
    assert.equal((await unauthorized.json()).error, 'unauthorized');

    const missingId = await post('/api/cancel', {});
    assert.equal(missingId.status, 400);
    assert.match((await missingId.json()).error, /Missing job id/u);

    const badTarget = await post('/api/dispatch', { to: 'nope', prompt: 'hi' });
    assert.equal(badTarget.status, 400);
    assert.match((await badTarget.json()).error, /Unknown target/u);

    const badWorkspace = await post('/api/dispatch', {
      to: 'codex',
      prompt: 'hi',
      workspace: '/not/registered',
    });
    assert.equal(badWorkspace.status, 400);
    assert.match((await badWorkspace.json()).error, /Workspace is not registered/u);

    const badHost = await post('/api/install', { host: 'nope' });
    assert.equal(badHost.status, 400);
    assert.match((await badHost.json()).error, /Invalid host/u);

    const oversized = await post('/api/dispatch', { to: 'codex', prompt: 'x'.repeat(70_000) });
    assert.equal(oversized.status, 400);
    assert.equal((await oversized.json()).error, 'Request body too large');
  });
});

test('dispatch stamps the panel session and the board adapter exposes it', () => {
  const server = fs.readFileSync(new URL('../../src/panel/server.mjs', import.meta.url), 'utf8');
  const ui = fs.readFileSync(new URL('../../src/panel/ui/panel.js', import.meta.url), 'utf8');
  assert.match(server, /ACW_CALLER_SESSION_ID: ctx\.sessionId/u, 'dispatch lacks session stamp');
  assert.match(server, /get\('conversationId'\) \|\| ctx\.sessionId/u, 'board lacks fallback');
  assert.match(ui, /sessionId: currentSessionId \|\| null/u, 'adapter lacks session id');
});

test('swarm is a selectable panel host backed by the acw_swarm tool', () => {
  const scan = fs.readFileSync(new URL('../../src/panel/host-scan.mjs', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../../src/panel/server.mjs', import.meta.url), 'utf8');
  const ui = fs.readFileSync(new URL('../../src/panel/ui/panel.js', import.meta.url), 'utf8');
  assert.match(scan, /buildSwarmDescriptor/u);
  assert.match(scan, /PANEL_HOST_IDS/u);
  assert.match(server, /isSwarm \? 'acw_swarm' : 'acw_send'/u);
  assert.match(ui, /resolveSlashInvocation/u);
  assert.doesNotMatch(ui, /renderCommandBar|panel-command-chip|\/acw 命令/u);
});

test('delete API validates its payload before removing a job', async () => {
  await withPanelServer(async ({ post }) => {
    const missing = await post('/api/delete', {});
    assert.equal(missing.status, 400);
    assert.match((await missing.json()).error, /Missing job id/u);

    const badWorkspace = await post('/api/delete', { id: 'x', workspace: '/not/registered' });
    assert.equal(badWorkspace.status, 400);
    assert.match((await badWorkspace.json()).error, /Workspace is not registered/u);

    const unknown = await post('/api/delete', { id: 'does-not-exist' });
    assert.equal(unknown.status, 400);
    assert.match((await unknown.json()).error, /No job/u);
  });
});

test('delete API removes a terminal job from state and disk', async () => {
  await withPanelServer(async ({ post, workspace }) => {
    const dir = workspaceStateDir(workspace);
    const specFile = path.join(dir, 'jobs', 'job-delete-1.spec.json');
    fs.mkdirSync(path.dirname(specFile), { recursive: true });
    fs.writeFileSync(specFile, '{}');
    updateState((state) => {
      state.jobs.push({
        id: 'job-delete-1',
        status: 'done',
        target: 'codex',
        spec_file: specFile,
        result_file: path.join(dir, 'jobs', 'job-delete-1.result.md'),
      });
    }, workspace);

    const res = await post('/api/delete', { id: 'job-delete-1', workspace });
    assert.equal(res.status, 200);
    assert.equal((await res.json()).ok, true);
    assert.equal(fs.existsSync(specFile), false, 'artifacts must be unlinked');
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    assert.equal(
      state.jobs.some((j) => j.id === 'job-delete-1'),
      false
    );
  });
});

test('delete API removes a whole swarm by job ids', async () => {
  await withPanelServer(async ({ post, workspace }) => {
    const dir = workspaceStateDir(workspace);
    const jobsDir = path.join(dir, 'jobs');
    fs.mkdirSync(jobsDir, { recursive: true });
    const ids = ['flow-root', 'flow-step-1', 'flow-step-2'];
    const files = [];
    updateState((state) => {
      for (const id of ids) {
        const specFile = path.join(jobsDir, `${id}.spec.json`);
        fs.writeFileSync(specFile, '{}');
        files.push(specFile);
        state.jobs.push({
          id,
          status: 'done',
          target: id === 'flow-root' ? 'flow' : 'cursor',
          flow_id: id === 'flow-root' ? undefined : 'flow-root',
          spec_file: specFile,
        });
      }
    }, workspace);

    const res = await post('/api/delete', { ids, workspace });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.deepEqual(body.deleted.sort(), [...ids].sort());
    assert.equal(body.removed_files, ids.length, 'every job artifact must be unlinked');
    for (const file of files) assert.equal(fs.existsSync(file), false);
    const state = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'));
    assert.equal(
      state.jobs.some((j) => ids.includes(j.id)),
      false
    );
  });
});

test('swarm cards expose job ids and the panel injects a delete control', () => {
  const board = fs.readFileSync(new URL('../../src/ui/acw-board.js', import.meta.url), 'utf8');
  const ui = fs.readFileSync(new URL('../../src/panel/ui/panel.js', import.meta.url), 'utf8');
  const server = fs.readFileSync(new URL('../../src/panel/server.mjs', import.meta.url), 'utf8');
  assert.match(board, /dataset\.flowJobIds = JSON\.stringify/u, 'board must expose member jobs');
  assert.match(ui, /querySelectorAll\('\.acw-swarm-card'\)/u, 'panel must decorate swarm cards');
  assert.match(ui, /deleteJobs\(ids\)/u, 'panel must batch-delete a swarm');
  assert.match(server, /deleteBoardJobs\(workspace, ids\)/u, 'server must accept batch ids');
});

test('board routes reject unregistered workspaces', async () => {
  await withPanelServer(async ({ get }) => {
    const res = await get('/api/board?workspace=/not/registered');
    assert.equal(res.status, 400);
    assert.match((await res.json()).error, /Workspace is not registered/u);
    const job = await get('/api/job?id=x');
    assert.equal(job.status, 404);
    assert.match((await job.json()).error, /No job/u);
  });
});
