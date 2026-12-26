// Short-lived credential health tracking for hosts used by smart delegation.
// A host whose CLI is installed and plugin-mounted can still fail to dispatch
// (e.g. invalid API key); excluding it from automatic assignment prevents a
// confirmed plan from dying on its first parallel batch.

import fs from 'node:fs';
import path from 'node:path';
import { acwHomeDir } from '../config.mjs';
import { repoRoot, workspaceStateDir } from '../job-store.mjs';

const UNHEALTHY_TTL_MS = 10 * 60 * 1000;
const MAX_UNHEALTHY_TTL_MS = 6 * 60 * 60 * 1000;
const MAX_FAILURES = 6;
const RECENT_LOOKBACK_MS = 6 * 60 * 60 * 1000;
const RESULT_PREVIEW_LIMIT = 64 * 1024;
const AUTH_ERROR_RE =
  /(invalid api key|not signed in|unauthorized|please run \/login|authentication failed|\b401\b|token expired|未登录|登录已过期|鉴权失败)/iu;
const TARGET_RE = /"target"\s*:\s*"([a-z][a-z0-9_-]*)"/u;

const unhealthy = new Map();

function healthFile() {
  return path.join(acwHomeDir(), 'host-health.json');
}

function loadPersisted(now) {
  try {
    const raw = JSON.parse(fs.readFileSync(healthFile(), 'utf8'));
    for (const [host, entry] of Object.entries(raw || {})) {
      if (entry && Number(entry.until) > now) {
        const current = unhealthy.get(host);
        if (!current || Number(entry.until) > current.until) {
          unhealthy.set(host, {
            until: Number(entry.until),
            reason: String(entry.reason || '').slice(0, 300),
            failures: Number(entry.failures) || 1,
          });
        }
      }
    }
  } catch {
    /* no persisted health yet */
  }
}

function savePersisted(now) {
  try {
    const file = healthFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const payload = {};
    for (const [host, entry] of unhealthy) {
      if (entry.until > now) payload[host] = entry;
    }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } catch {
    /* health persistence is an optimization, never a hard requirement */
  }
}

export function isAuthError(text) {
  return AUTH_ERROR_RE.test(String(text || ''));
}

export function markHostUnhealthy(host, reason = 'auth_error', now = Date.now()) {
  const target = String(host || '').trim();
  if (!target || target === 'flow' || target === 'swarm') return;
  loadPersisted(now);
  const current = unhealthy.get(target);
  const failures =
    current && current.until > now ? Math.min(MAX_FAILURES, (current.failures || 1) + 1) : 1;
  const ttl = Math.min(UNHEALTHY_TTL_MS * 2 ** (failures - 1), MAX_UNHEALTHY_TTL_MS);
  unhealthy.set(target, { until: now + ttl, reason: String(reason).slice(0, 300), failures });
  savePersisted(now);
}

/** Clear a host's ban after a successful live connectivity probe. */
export function markHostHealthy(host, now = Date.now()) {
  const target = String(host || '').trim();
  if (!target) return;
  unhealthy.delete(target);
  savePersisted(now);
}

export function clearHostHealth() {
  unhealthy.clear();
  try {
    fs.unlinkSync(healthFile());
  } catch {
    /* nothing to clear */
  }
}

export function unhealthyHosts(now = Date.now()) {
  loadPersisted(now);
  for (const [host, entry] of unhealthy) {
    if (entry.until <= now) unhealthy.delete(host);
  }
  return new Set(unhealthy.keys());
}

function readResultSnippet(file) {
  try {
    if (!file || !fs.existsSync(file)) return '';
    return fs.readFileSync(file, 'utf8').slice(0, RESULT_PREVIEW_LIMIT);
  } catch {
    return '';
  }
}

function inferFailedTarget(job, text) {
  if (job.target && job.target !== 'flow') return job.target;
  const match = TARGET_RE.exec(text);
  return match && match[1] !== 'flow' ? match[1] : null;
}

/** Seed unhealthy hosts from recent failed jobs recorded in the workspace state. */
export function scanRecentAuthFailures({ root = repoRoot(process.cwd()), now = Date.now() } = {}) {
  const stateFile = path.join(workspaceStateDir(root), 'state.json');
  let jobs;
  try {
    jobs = JSON.parse(fs.readFileSync(stateFile, 'utf8'))?.jobs || [];
  } catch {
    return unhealthyHosts(now);
  }
  const seen = new Set();
  for (const job of jobs) {
    if (!['error', 'failed'].includes(job.status)) continue;
    const finished = Date.parse(job.finished_at || '');
    if (!finished || now - finished > RECENT_LOOKBACK_MS) continue;
    const text = readResultSnippet(job.result_file);
    if (!isAuthError(text)) continue;
    const target = inferFailedTarget(job, text);
    if (!target || seen.has(target)) continue;
    seen.add(target);
    markHostUnhealthy(target, text, now);
  }
  return unhealthyHosts(now);
}
