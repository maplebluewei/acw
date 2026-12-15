import fs from 'node:fs';
import path from 'node:path';
import { acwHomeDir } from '../config.mjs';
import { liveJobStatus, loadTrajectoryJobs } from '../job-store.mjs';

const MAX_JOBS = 200;
const MAX_WORKSPACES = 20;

function trajectoryRoot() {
  return path.join(acwHomeDir(), 'trajectories');
}

function listTrajectoryDirs() {
  const root = trajectoryRoot();
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(root, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'state.json')));
}

function collectJobs() {
  const jobs = [];
  const seen = new Set();
  for (const dir of listTrajectoryDirs()) {
    for (const job of loadTrajectoryJobs(dir)) {
      if (!job?.id || seen.has(job.id)) continue;
      seen.add(job.id);
      jobs.push({ job, trajectoryDir: dir });
    }
  }
  return jobs;
}

function elapsedMs(job, status) {
  const start = Date.parse(job.started_at || '');
  if (!Number.isFinite(start)) return 0;
  const end = status === 'running' ? Date.now() : Date.parse(job.finished_at || '') || Date.now();
  return Math.max(0, end - start);
}

function summarizeJob({ job, trajectoryDir }) {
  const status = liveJobStatus(job);
  return {
    id: job.id,
    target: job.target || null,
    status,
    model: job.model || null,
    effective_model: job.effective_model || null,
    readonly: Boolean(job.readonly),
    started_at: job.started_at || null,
    finished_at: job.finished_at || null,
    elapsed_ms: elapsedMs(job, status),
    caller_host: job.caller_host || null,
    caller_session_id: job.caller_session_id || null,
    flow_id: job.flow_id || null,
    flow_stage: job.flow_stage || null,
    workspace_root: job.cwd || null,
    trajectory_dir: trajectoryDir,
    has_result: Boolean(job.result_file && fs.existsSync(job.result_file)),
  };
}

function compareJobs(a, b) {
  const rank = (j) => (j.status === 'running' ? 0 : 1);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  const at = Date.parse(a.started_at || '') || 0;
  const bt = Date.parse(b.started_at || '') || 0;
  if (bt !== at) return bt - at;
  return String(b.id || '').localeCompare(String(a.id || ''));
}

export function listKnownWorkspaces(jobsInput) {
  const byPath = new Map();
  for (const { job } of jobsInput || collectJobs()) {
    const cwd = typeof job.cwd === 'string' ? job.cwd : '';
    if (!cwd || !path.isAbsolute(cwd)) continue;
    const stamp = Date.parse(job.started_at || '') || 0;
    const prev = byPath.get(cwd);
    if (!prev || stamp > prev.stamp) byPath.set(cwd, { path: cwd, stamp });
  }
  return [...byPath.values()]
    .sort((a, b) => b.stamp - a.stamp)
    .slice(0, MAX_WORKSPACES)
    .map(({ path: workspace, stamp }) => ({
      workspace,
      exists: fs.existsSync(workspace),
      last_active_at: stamp ? new Date(stamp).toISOString() : null,
    }));
}

export function aggregateBoard({ limit = MAX_JOBS } = {}) {
  const cap = Math.max(1, Math.min(Number(limit) || MAX_JOBS, MAX_JOBS));
  const all = collectJobs();
  const jobs = all.map(summarizeJob).sort(compareJobs).slice(0, cap);
  return {
    ok: true,
    updated_at: new Date().toISOString(),
    trajectory_root: trajectoryRoot(),
    workspaces: listKnownWorkspaces(all),
    jobs,
    truncated: all.length > cap,
  };
}
