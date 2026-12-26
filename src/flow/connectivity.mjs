// Pre-dispatch connectivity probing for smart delegation plans.
//
// `scanHosts()` only checks CLI install / plugin mounts / --version, which
// cannot detect an expired API key. Before generating or confirming a plan,
// each candidate host is asked one tiny synchronous read-only question through
// `acw ask` (foreground, no job created, no board pollution). Results are
// cached for a short window and mirrored into host-health so a broken host is
// excluded from automatic assignment even after a panel restart.

import fs from 'node:fs';
import path from 'node:path';
import { acwHomeDir } from '../config.mjs';
import { isAuthError, markHostHealthy, markHostUnhealthy } from './host-health.mjs';

export const PROBE_TTL_MS = 10 * 60 * 1000;
export const PROBE_TIMEOUT = '60s';
const PROBE_PROMPT = 'Reply with exactly the single word OK.';
const PROBE_FAILURE_RE = /(timed out|timeout|not installed|execution canceled|not signed in)/iu;
const ERROR_PREVIEW = 240;

function cacheFile() {
  return path.join(acwHomeDir(), 'host-connectivity.json');
}

function loadCache(now) {
  try {
    const raw = JSON.parse(fs.readFileSync(cacheFile(), 'utf8'));
    const out = new Map();
    for (const [host, entry] of Object.entries(raw || {})) {
      if (entry && Number(entry.checked_at) > now - PROBE_TTL_MS) {
        out.set(host, { ...entry, cached: true });
      }
    }
    return out;
  } catch {
    return new Map();
  }
}

function saveCache(entries, now) {
  try {
    const file = cacheFile();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const payload = {};
    for (const [host, entry] of entries) {
      if (Number(entry.checked_at) > now - PROBE_TTL_MS) {
        payload[host] = {
          ok: Boolean(entry.ok),
          checked_at: Number(entry.checked_at),
          error: String(entry.error || ''),
        };
      }
    }
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(payload, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } catch {
    /* probe cache is an optimization, never a hard requirement */
  }
}

export function readConnectivity(now = Date.now()) {
  return Object.fromEntries(loadCache(now));
}

export function planHosts(plan) {
  return [
    ...new Set(
      (plan?.stages || [])
        .flatMap((stage) => stage.steps || [])
        .map((step) => String(step.target || '').trim())
        .filter(Boolean)
    ),
  ];
}

function resultText(result) {
  return (result?.content || [])
    .map((item) => item.text || '')
    .join('\n')
    .trim();
}

async function probeOne(host, { cwd, call, models, timeout, now }) {
  const args = { cwd, to: host, prompt: PROBE_PROMPT, timeout };
  const model = models.get(host);
  if (model) args.model = model;
  try {
    const result = await call('acw_ask', args, { ACW_CALLER_HOST: 'panel' });
    const text = resultText(result);
    const broken =
      Boolean(result?.isError) || !text || isAuthError(text) || PROBE_FAILURE_RE.test(text);
    return {
      ok: !broken,
      checked_at: now,
      error: broken ? text.slice(0, ERROR_PREVIEW) : '',
    };
  } catch (err) {
    const reason = String(err?.message || err);
    return { ok: false, checked_at: now, error: reason.slice(0, ERROR_PREVIEW) };
  }
}

function summarizeProbe(hosts, entries, now) {
  const results = {};
  const healthy = [];
  const failed = [];
  for (const host of hosts) {
    const entry = entries.get(host);
    if (!entry || !entry.ok) {
      failed.push(host);
      results[host] = {
        ok: false,
        checked_at: entry?.checked_at ?? now,
        error: entry?.error || 'connectivity not checked',
        cached: Boolean(entry?.cached),
      };
      if (entry && entry.error) markHostUnhealthy(host, `connectivity: ${entry.error}`, now);
      continue;
    }
    healthy.push(host);
    results[host] = { ...entry, cached: Boolean(entry.cached) };
    if (!entry.cached) markHostHealthy(host);
  }
  return { healthy, failed, results };
}

/**
 * Probe hosts concurrently; fresh cache entries are reused. Failures mark the
 * host unhealthy (persisted), successes clear an existing health ban.
 */
export async function probeHostConnectivity({
  hosts = [],
  cwd = process.cwd(),
  call,
  models = new Map(),
  timeout = PROBE_TIMEOUT,
  now = Date.now(),
  force = false,
} = {}) {
  const entries = loadCache(now);
  const pending = hosts.filter((host) => force || !entries.has(host));
  if (call && pending.length) {
    const probed = await Promise.all(
      pending.map(async (host) => [host, await probeOne(host, { cwd, call, models, timeout, now })])
    );
    for (const [host, entry] of probed) entries.set(host, entry);
  }
  saveCache(entries, now);
  return { ...summarizeProbe(hosts, entries, now), probed: pending.length, checked_at: now };
}

/** Remove hosts that failed the connectivity probe from automatic assignment. */
export function applyConnectivity(catalog, probe) {
  const healthy = new Set(probe.healthy || []);
  return {
    ...catalog,
    candidates: (catalog.candidates || []).filter((host) => healthy.has(host)),
  };
}

/** Confirm-side guard: re-check only the hosts actually used by the plan. */
export async function checkPlanConnectivity(plan, { cwd, call, force = false } = {}) {
  return probeHostConnectivity({ hosts: planHosts(plan), cwd, call, force });
}
