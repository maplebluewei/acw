#!/usr/bin/env node
/**
 * Ensure a local acw PANEL server is running and print the URL to open in the
 * WorkBuddy result/preview panel.
 *
 * Usage:
 *   node scripts/open-panel.mjs [--json] [--force] [--repo <dir>] [--home <dir>]
 *     [--cwd <dir>] [--record <url>]
 *
 * Default output: one URL line. With --json: a structured payload.
 *
 * Why the extra logic exists:
 *  - WorkBuddy sandboxes often override HOME with `<realHome>/.wb-home-1`, whose
 *    `.acw/trajectories` contains only empty test dirs. The real acw state lives
 *    under the real user home's `.acw`. Choose the home with actual state files.
 *  - A panel server must stay alive after this script exits, so spawn it detached.
 *  - A detached child may inherit the command sandbox's file-read policy: it can
 *    bind a port and answer JSON APIs while every static route returns
 *    500 {"error":"Cannot serve /"}. Probe the real UI before returning a URL.
 *  - Reuse a healthy server instead of piling up new ports on every invocation.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SKILL_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNTIME_DIR = path.join(SKILL_DIR, '.runtime');
const RUNTIME_FILE = path.join(RUNTIME_DIR, 'panel.json');
const START_OUT = path.join(RUNTIME_DIR, 'panel.out.json');
const START_ERR = path.join(RUNTIME_DIR, 'panel.err.log');
const HEALTH_TIMEOUT_MS = 2000;
const START_TIMEOUT_MS = 15000;
const STATIC_READY_TIMEOUT_MS = 8000;
const SANDBOX_HOME_RE = /^\.[a-z0-9][a-z0-9._-]*-home-\d+$/iu;

function parseArgs(argv) {
  const opts = { json: false, force: false, repo: null, home: null, cwd: null, record: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--json') opts.json = true;
    else if (arg === '--force') opts.force = true;
    else if (['--repo', '--home', '--cwd', '--record'].includes(arg)) {
      const value = argv[i + 1];
      if (!value || value.startsWith('--')) throw new Error(`Missing value for ${arg}`);
      opts[arg.slice(2)] = value;
      i += 1;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function isAcwRepo(dir) {
  if (!dir) return false;
  try {
    return (
      fs.existsSync(path.join(dir, 'bin', 'acw.mjs')) &&
      fs.existsSync(path.join(dir, 'src', 'panel', 'cli.mjs'))
    );
  } catch {
    return false;
  }
}

function unique(list) {
  return [...new Set(list.filter(Boolean).map((item) => path.resolve(item)))];
}

function realHomeCandidates() {
  const out = [os.homedir()];
  try {
    out.push(os.userInfo().homedir);
  } catch {
    /* userInfo unavailable */
  }
  const primary = os.homedir();
  if (SANDBOX_HOME_RE.test(path.basename(primary))) out.push(path.dirname(primary));
  return unique(out);
}

function addChildRepos(list, parent, depth = 1) {
  try {
    for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const child = path.join(parent, entry.name);
      if (isAcwRepo(child)) list.push(child);
      else if (depth > 0 && !entry.name.startsWith('.')) addChildRepos(list, child, depth - 1);
    }
  } catch {
    /* unreadable directory */
  }
}

function resolveRepo(opts) {
  const candidates = [];
  if (opts.repo) candidates.push(opts.repo);
  if (process.env.ACW_REPO) candidates.push(process.env.ACW_REPO);
  let cur = process.cwd();
  for (let i = 0; i < 6; i += 1) {
    candidates.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  for (const home of realHomeCandidates()) {
    candidates.push(path.join(home, 'acw'));
    for (const base of ['AISpace', 'Documents', 'Projects', 'IdeaProjects', 'src', 'repos']) {
      const root = path.join(home, base);
      if (isAcwRepo(root)) candidates.push(root);
      addChildRepos(candidates, root, 1);
    }
  }
  return unique(candidates).find(isAcwRepo) || null;
}

function countStates(home) {
  const root = path.join(home, '.acw', 'trajectories');
  try {
    return fs.readdirSync(root, { withFileTypes: true }).filter(
      (entry) => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, 'state.json'))
    ).length;
  } catch {
    return 0;
  }
}

function homeCandidates(opts) {
  const list = [];
  if (opts.home) list.push(opts.home);
  if (process.env.ACW_PANEL_HOME) list.push(process.env.ACW_PANEL_HOME);
  list.push(...realHomeCandidates());
  return unique(list);
}

function resolveHome(opts) {
  const candidates = homeCandidates(opts);
  if (opts.home) return path.resolve(opts.home);
  let best = candidates[0];
  let bestCount = -1;
  for (const candidate of candidates) {
    const count = countStates(candidate);
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

function readRuntime() {
  try {
    return JSON.parse(fs.readFileSync(RUNTIME_FILE, 'utf8'));
  } catch {
    return null;
  }
}

function writeRuntime(info) {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  fs.writeFileSync(RUNTIME_FILE, `${JSON.stringify(info, null, 2)}\n`);
}

async function fetchTextOk(url, pathname) {
  const target = new URL(url);
  target.pathname = pathname;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const response = await fetch(target, { signal: controller.signal });
    if (!response.ok) return false;
    return (await response.text()).length > 100;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

// A port-bound server whose static reads are blocked still answers /api/*,
// so a JSON-only health check is not enough. Require the actual HTML + board
// bundle before we consider a URL openable. Probe twice: a detached child can
// read files for a moment and lose that permission right after the launcher
// exits, which would otherwise hand a 500 page to the preview panel.
async function staticHealthy(url) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!(await fetchTextOk(url, '/')) || !(await fetchTextOk(url, '/board.js'))) return false;
    if (attempt === 0) await sleep(200);
  }
  return true;
}

async function healthy(url) {
  try {
    const target = new URL(url);
    target.pathname = '/api/workspaces';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(target, { signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) return false;
    const data = await response.json();
    if (!data?.ok || !data?.session_id) return false;
    return staticHealthy(url);
  } catch {
    return false;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function startServer({ repo, home, workspace }) {
  fs.mkdirSync(RUNTIME_DIR, { recursive: true });
  fs.writeFileSync(START_OUT, '');
  fs.writeFileSync(START_ERR, '');
  const outFd = fs.openSync(START_OUT, 'a');
  const errFd = fs.openSync(START_ERR, 'a');
  const args = [
    path.join(repo, 'bin', 'acw.mjs'),
    'panel',
    '--json',
    '--no-open',
    '--home',
    home,
    '--cwd',
    workspace,
  ];
  let child;
  try {
    child = spawn(process.execPath, args, {
      cwd: repo,
      detached: true,
      stdio: ['ignore', outFd, errFd],
    });
    child.unref();
  } finally {
    fs.closeSync(outFd);
    fs.closeSync(errFd);
  }

  let payload = null;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      payload = JSON.parse(fs.readFileSync(START_OUT, 'utf8').trim());
    } catch {
      payload = null;
    }
    if (payload?.ok && payload?.url) break;
    await sleep(150);
  }
  if (!payload?.ok || !payload?.url) {
    const stderr = fs.readFileSync(START_ERR, 'utf8').trim();
    throw new Error(`acw panel failed to start${stderr ? `: ${stderr.slice(-400)}` : ''}`);
  }

  // The startup JSON only proves the socket is listening. Wait until the UI is
  // actually served; otherwise kill the broken instance and fail loudly with a
  // concrete fallback instead of handing a 500 page to the preview panel.
  const readyDeadline = Date.now() + STATIC_READY_TIMEOUT_MS;
  let ready = false;
  while (Date.now() < readyDeadline) {
    if (await staticHealthy(payload.url)) {
      ready = true;
      break;
    }
    await sleep(150);
  }
  if (!ready) {
    try {
      if (child.pid) process.kill(child.pid);
    } catch {
      /* already gone */
    }
    const stderr = fs.readFileSync(START_ERR, 'utf8').trim();
    const script = path.join(SKILL_DIR, 'scripts', 'open-panel.mjs');
    throw new Error(
      'acw panel started but its UI is unreadable (static routes return 500; the ' +
        'detached process likely inherited the command sandbox file-read policy). ' +
        'Fallback: start the server as a background task, then register its URL:\n' +
        `  cd ${repo} && node bin/acw.mjs panel --json --no-open ` +
        `--home ${home} --cwd ${workspace}\n` +
        `  node ${script} --record <url>\n` +
        (stderr ? `panel stderr: ${stderr.slice(-300)}\n` : '') +
        'No new URL was recorded, so no broken 500 page will be opened.'
    );
  }

  const info = {
    url: payload.url,
    token: payload.token || null,
    pid: child.pid || null,
    repo,
    home,
    workspace,
    started_at: new Date().toISOString(),
  };
  writeRuntime(info);
  return { ...info, reused: false };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.record) {
    if (!(await healthy(opts.record))) {
      throw new Error(`Not a healthy acw panel (UI/static check failed): ${opts.record}`);
    }
    const url = new URL(opts.record);
    const info = {
      url: opts.record,
      token: url.searchParams.get('token'),
      pid: null,
      repo: resolveRepo(opts),
      home: resolveHome(opts),
      workspace: path.resolve(opts.cwd || process.cwd()),
      started_at: new Date().toISOString(),
    };
    writeRuntime(info);
    const result = { ok: true, ...info, reused: true, recorded: true };
    process.stdout.write(opts.json ? `${JSON.stringify(result)}\n` : `${result.url}\n`);
    return;
  }

  const repo = resolveRepo(opts);
  if (!repo) {
    throw new Error('Cannot locate the acw repository. Pass --repo <dir> or set ACW_REPO.');
  }
  const home = resolveHome(opts);
  const workspace = path.resolve(opts.cwd || process.cwd());

  let info = null;
  if (!opts.force) {
    const runtime = readRuntime();
    if (runtime?.url && (await healthy(runtime.url))) info = { ...runtime, reused: true };
  }
  if (!info) info = await startServer({ repo, home, workspace });

  const result = { ok: true, ...info };
  process.stdout.write(opts.json ? `${JSON.stringify(result)}\n` : `${result.url}\n`);
}

main().catch((error) => {
  process.stderr.write(`acw-panel skill: ${error?.message || error}\n`);
  process.exitCode = 1;
});
