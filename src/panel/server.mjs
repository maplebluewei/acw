import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { callTool } from '../mcp/tools.mjs';
import { runInstall } from '../installer.mjs';
import { cancelBoardJob, listWorkspaceBoard, readBoardJobDetail } from '../sidebar-state.mjs';
import { aggregateBoard, listKnownWorkspaces } from './board-aggregator.mjs';
import { deleteBoardJob, deleteBoardJobs } from './job-delete.mjs';
import { HOST_LABELS, resolvePanelHomeCandidates } from './host-paths.mjs';
import { scanHosts } from './host-scan.mjs';
import { listHostModels } from './model-catalog.mjs';
import { usageStats, trajectoryRoot as usageTrajectoryRoot } from './usage-stats.mjs';
import { progressMonitor } from './progress-monitor.mjs';
import { handlePlanGet, handlePlanPost } from './plan-routes.mjs';

const PANEL_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(PANEL_DIR, '..', '..');
const UI_DIR = path.join(PANEL_DIR, 'ui');
const ACW_BIN = path.join(REPO_ROOT, 'bin', 'acw.mjs');
const BIND_HOST = '127.0.0.1';
const MAX_JSON_BODY_BYTES = 64 * 1024;

// Canonical host glyphs from the repo's icon set (same source as the board's
// TARGET_PIXEL_SVGS), exposed under /icons/<id>.svg for the host matrix.
const HOST_ICON_FILES = {
  agy: 'antigravity-pixel.svg',
  codex: 'codex-pixel.svg',
  claude: 'claude-code-pixel.svg',
  dsh: 'deepseek-harness-pixel.svg',
  grok: 'grok-pixel.svg',
  cursor: 'cursor-pixel.svg',
  kiro: 'kiro-pixel.svg',
};

// The workflow graph uses the acw-swarm glyph for its coordinator node. Keep
// it in the same explicit allowlist so no arbitrary asset path is exposed.
const PANEL_ICON_FILES = {
  ...HOST_ICON_FILES,
  swarm: 'acw-swarm-pixel.svg',
};

const STATIC_FILES = {
  '/': { file: path.join(UI_DIR, 'index.html'), type: 'text/html; charset=utf-8' },
  '/panel.css': { file: path.join(UI_DIR, 'panel.css'), type: 'text/css; charset=utf-8' },
  '/panel.js': {
    file: path.join(UI_DIR, 'panel.js'),
    type: 'application/javascript; charset=utf-8',
  },
  '/stats-view.js': {
    file: path.join(UI_DIR, 'stats-view.js'),
    type: 'application/javascript; charset=utf-8',
  },
  '/progress-view.js': {
    file: path.join(UI_DIR, 'progress-view.js'),
    type: 'application/javascript; charset=utf-8',
  },
  '/plan-preview.js': {
    file: path.join(UI_DIR, 'plan-preview.js'),
    type: 'application/javascript; charset=utf-8',
  },
  '/board.css': {
    file: path.join(REPO_ROOT, 'src', 'ui', 'acw-board.css'),
    type: 'text/css; charset=utf-8',
  },
  '/board.js': {
    file: path.join(REPO_ROOT, 'src', 'ui', 'acw-board.js'),
    type: 'application/javascript; charset=utf-8',
  },
  ...Object.fromEntries(
    Object.entries(PANEL_ICON_FILES).map(([id, name]) => [
      `/icons/${id}.svg`,
      {
        file: path.join(REPO_ROOT, 'assets', 'icons', name),
        type: 'image/svg+xml',
      },
    ])
  ),
};

function trajectoryRootForStats(home) {
  return usageTrajectoryRoot(home);
}

function resolveStatsRange(params) {
  const from = String(params.get('from') || '');
  const to = String(params.get('to') || '');
  const preset = String(params.get('range') || (from || to ? 'custom' : 'all'));
  const dayPattern = /^\d{4}-\d{2}-\d{2}$/u;
  if (dayPattern.test(from) || dayPattern.test(to)) {
    return {
      from: dayPattern.test(from) ? from : null,
      to: dayPattern.test(to) ? to : null,
      preset,
    };
  }
  const now = new Date();
  const day = (offset) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  };
  const today = day(0);
  if (preset === 'today') return { from: today, to: today, preset };
  if (preset === '7d') return { from: day(-6), to: today, preset };
  if (preset === '30d') return { from: day(-29), to: today, preset };
  return { from: null, to: null, preset: 'all' };
}

function sendResponse(res, status, contentType, body) {
  res.writeHead(status, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  res.end(body);
}

function sendJson(res, status, payload) {
  sendResponse(res, status, 'application/json; charset=utf-8', JSON.stringify(payload));
}

function isAuthorized(req, url, token) {
  if (req.method === 'GET' || !token) return true;
  const header = req.headers['x-panel-token'];
  const provided = Array.isArray(header) ? header[0] : header || url.searchParams.get('token');
  return provided === token;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    let tooLarge = false;
    const chunks = [];
    req.on('data', (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_JSON_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      if (!tooLarge) chunks.push(buf);
    });
    req.on('end', () => {
      if (tooLarge) {
        reject(new Error('Request body too large'));
        return;
      }
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function resolveWorkspace(raw, ctx) {
  if (raw === undefined || raw === null || String(raw).trim() === '') return ctx.workspace;
  const candidate = path.resolve(String(raw).trim());
  return ctx.workspaces.has(candidate) ? candidate : null;
}

// The panel is a standalone host, so it owns a stable session id instead of
// borrowing a conversation id from an IDE. Deriving it from `home` keeps the
// "current session" view stable across panel restarts without new state files.
export function panelSessionId(home) {
  const explicit = String(process.env.ACW_PANEL_SESSION_ID || '').trim();
  if (explicit) return explicit;
  return `panel-${createHash('sha256')
    .update(String(home || ''))
    .digest('hex')
    .slice(0, 16)}`;
}

// Dispatches made before this session id existed (including early plan jobs)
// have no caller_session_id; fold panel-origin and unattributed jobs into the
// panel session so they are visible in the "this session" view.
export function applyPanelSession(board, conv, ctx) {
  if (!board || conv !== ctx.sessionId) return board;
  for (const job of board.jobs || []) {
    if (!job.caller_session_id && (!job.caller_host || job.caller_host === 'panel')) {
      job.caller_host = 'panel';
      job.caller_session_id = ctx.sessionId;
      job.caller_match = true;
    }
  }
  return board;
}

function serveStatic(res, pathname) {
  const asset = STATIC_FILES[pathname];
  if (!asset) return false;
  try {
    sendResponse(res, 200, asset.type, fs.readFileSync(asset.file));
    return true;
  } catch {
    sendJson(res, 500, { ok: false, error: `Cannot serve ${pathname}` });
    return true;
  }
}

async function handleGetRoute(res, url, ctx) {
  const pathname = url.pathname;
  if (Object.prototype.hasOwnProperty.call(STATIC_FILES, pathname)) {
    return serveStatic(res, pathname);
  }
  if (pathname === '/api/hosts') {
    const result = await scanHosts({
      home: ctx.home,
      force: url.searchParams.has('refresh'),
      includeContracts: url.searchParams.get('contracts') === '1',
    });
    sendJson(res, 200, { ok: true, ...result });
    return true;
  }
  if (pathname === '/api/models') {
    const host = String(url.searchParams.get('host') || '')
      .trim()
      .toLowerCase();
    if (!host) {
      sendJson(res, 400, { ok: false, error: 'Missing host' });
      return true;
    }
    const result = listHostModels(host, {
      home: ctx.home,
      homeCandidates: resolvePanelHomeCandidates(ctx.home, process.env),
      workspaceRoot: ctx.workspace,
    });
    sendJson(res, result.ok ? 200 : 400, { ok: result.ok, ...result });
    return true;
  }
  if (pathname === '/api/workspaces') {
    sendJson(res, 200, {
      ok: true,
      current: ctx.workspace,
      home: ctx.home,
      session_id: ctx.sessionId,
      workspaces: [
        { workspace: ctx.workspace, exists: true, last_active_at: null },
        ...listKnownWorkspaces().filter((w) => w.workspace !== ctx.workspace),
      ],
    });
    return true;
  }
  if (pathname === '/api/board') {
    const workspace = resolveWorkspace(url.searchParams.get('workspace'), ctx);
    if (!workspace) {
      sendJson(res, 400, { ok: false, error: 'Workspace is not registered' });
      return true;
    }
    const conv = url.searchParams.get('conversationId') || ctx.sessionId;
    const board = listWorkspaceBoard(workspace, { callerSessionId: conv });
    sendJson(res, 200, { ok: true, ...applyPanelSession(board, conv, ctx) });
    return true;
  }
  if (pathname === '/api/job') {
    const id = String(url.searchParams.get('id') || '').trim();
    if (!id) {
      sendJson(res, 400, { ok: false, error: 'Missing job id' });
      return true;
    }
    const workspace = resolveWorkspace(url.searchParams.get('workspace'), ctx);
    if (!workspace) {
      sendJson(res, 400, { ok: false, error: 'Workspace is not registered' });
      return true;
    }
    const detail = readBoardJobDetail(workspace, id);
    sendJson(res, detail.ok ? 200 : 404, detail);
    return true;
  }
  if (pathname === '/api/aggregate') {
    sendJson(res, 200, aggregateBoard());
    return true;
  }
  if (pathname === '/api/stats') {
    const range = resolveStatsRange(url.searchParams);
    const stats = usageStats({ home: ctx.home, from: range.from, to: range.to });
    stats.trajectory_root = trajectoryRootForStats(ctx.home);
    stats.range = { ...stats.range, preset: range.preset };
    sendJson(res, 200, stats);
    return true;
  }
  if (pathname === '/api/progress') {
    const workspace = resolveWorkspace(url.searchParams.get('workspace'), ctx);
    if (!workspace) {
      sendJson(res, 400, { ok: false, error: 'Workspace is not registered' });
      return true;
    }
    sendJson(res, 200, progressMonitor({ workspace, home: ctx.home }));
    return true;
  }
  return false;
}

function parseToolText(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function validateDispatch(body, ctx) {
  const to = String(body?.to || '').trim();
  const prompt = String(body?.prompt || '').trim();
  const workspace = resolveWorkspace(body?.workspace || body?.cwd, ctx);
  if (!workspace) return { error: 'Workspace is not registered' };
  if (!Object.prototype.hasOwnProperty.call(HOST_LABELS, to)) {
    return { error: `Unknown target "${to}"` };
  }
  if (!prompt) return { error: 'Prompt is required' };
  const args = { cwd: workspace, to, prompt };
  if (body.readonly) args.readonly = true;
  if (body.raw) args.raw = true;
  for (const key of ['model', 'effort', 'timeout']) {
    if (typeof body[key] === 'string' && body[key].trim()) args[key] = body[key].trim();
  }
  return { args };
}

async function handleDispatchRoute(res, body, ctx) {
  const validated = validateDispatch(body, ctx);
  if (validated.error) {
    sendJson(res, 400, { ok: false, error: validated.error });
    return;
  }
  // `swarm` is a panel-only host: dispatch directive chains through the
  // bundled acw_swarm tool instead of acw_send (which needs a peer CLI).
  const isSwarm = validated.args.to === 'swarm';
  const tool = isSwarm ? 'acw_swarm' : 'acw_send';
  const args = isSwarm
    ? { cwd: validated.args.cwd, prompt: validated.args.prompt }
    : validated.args;
  const result = await callTool(ACW_BIN, tool, args, {
    env: { ACW_CALLER_HOST: 'panel', ACW_CALLER_SESSION_ID: ctx.sessionId },
  });
  const text = result.content?.map((c) => c.text).join('\n') || '';
  const parsed = parseToolText(text);
  sendJson(res, result.isError ? 400 : 200, {
    ok: !result.isError,
    job_id: parsed?.job_id || parsed?.flow_id || parsed?.id || null,
    output: text,
  });
}

async function handleInstallRoute(res, body) {
  const host = String(body?.host || 'all').toLowerCase();
  if (!['all', 'agy', 'codex', 'cursor', 'kiro', 'grok'].includes(host)) {
    sendJson(res, 400, { ok: false, error: `Invalid host "${host}"` });
    return;
  }
  const outcome = runInstall({ host, force: Boolean(body?.force) });
  sendJson(res, 200, { ok: true, host, results: outcome.results });
}

function handleDeleteRoute(res, url, body, ctx) {
  const id = String(body?.id || url.searchParams.get('id') || '').trim();
  const ids = Array.isArray(body?.ids)
    ? body.ids.map((item) => String(item || '').trim()).filter(Boolean)
    : [];
  if (!id && !ids.length) {
    sendJson(res, 400, { ok: false, error: 'Missing job id' });
    return true;
  }
  const workspace = resolveWorkspace(body?.workspace, ctx);
  if (!workspace) {
    sendJson(res, 400, { ok: false, error: 'Workspace is not registered' });
    return true;
  }
  const result = id ? deleteBoardJob(workspace, id) : deleteBoardJobs(workspace, ids);
  sendJson(res, result.ok ? 200 : 400, result);
  return true;
}

async function handlePostRoute(req, res, url, body, ctx) {
  if (await handlePlanPost(res, url, body, ctx)) return true;
  if (url.pathname === '/api/cancel') {
    const id = String(body?.id || url.searchParams.get('id') || '').trim();
    if (!id) {
      sendJson(res, 400, { ok: false, error: 'Missing job id' });
      return true;
    }
    const workspace = resolveWorkspace(body?.workspace, ctx);
    if (!workspace) {
      sendJson(res, 400, { ok: false, error: 'Workspace is not registered' });
      return true;
    }
    sendJson(res, 200, await cancelBoardJob(workspace, id));
    return true;
  }
  if (url.pathname === '/api/delete') return handleDeleteRoute(res, url, body, ctx);
  if (url.pathname === '/api/dispatch') {
    await handleDispatchRoute(res, body, ctx);
    return true;
  }
  if (url.pathname === '/api/install') {
    await handleInstallRoute(res, body);
    return true;
  }
  return false;
}

function buildContext({ home, workspace, token, sessionId }) {
  const current = path.resolve(workspace);
  const workspaces = new Set([current]);
  for (const entry of listKnownWorkspaces()) workspaces.add(entry.workspace);
  return {
    home,
    workspace: current,
    workspaces,
    token,
    sessionId: String(sessionId || '').trim() || panelSessionId(home),
  };
}

export async function startPanelServer({
  port = 0,
  token,
  home,
  workspace = process.cwd(),
  sessionId,
  quiet = false,
} = {}) {
  const expectedToken = token === undefined ? randomBytes(16).toString('hex') : String(token || '');
  const ctx = buildContext({ home, workspace, token: expectedToken, sessionId });
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${BIND_HOST}`);
      if (!isAuthorized(req, url, expectedToken)) {
        sendJson(res, 401, { ok: false, error: 'unauthorized' });
        return;
      }
      if (req.method === 'GET' && handlePlanGet(res, url)) return;
      if (req.method === 'GET' && (await handleGetRoute(res, url, ctx))) return;
      if (req.method === 'POST') {
        let body;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err.message });
          return;
        }
        if (await handlePostRoute(req, res, url, body, ctx)) return;
      }
      sendJson(res, 404, { ok: false, error: 'Not Found' });
    } catch (err) {
      sendJson(res, 500, { ok: false, error: err?.message || 'Internal server error' });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(Number(port) || 0, BIND_HOST, () => {
      const addr = server.address();
      const actualPort = typeof addr === 'object' && addr ? addr.port : Number(port) || 0;
      const url = `http://${BIND_HOST}:${actualPort}/`;
      if (!quiet) {
        const suffix = expectedToken ? `?token=${expectedToken}` : '';
        process.stdout.write(`[acw panel] ${url}${suffix}\n`);
      }
      resolve({
        server,
        host: BIND_HOST,
        port: actualPort,
        token: expectedToken,
        sessionId: ctx.sessionId,
        url,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(() => done());
          }),
      });
    });
  });
}
