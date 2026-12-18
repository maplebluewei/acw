import fs from 'node:fs';
import { liveJobStatus, loadTrajectoryJobs, pidAlive, updateState } from '../job-store.mjs';
import { resolveFamilyTrajectories } from '../repo-family.mjs';
import { resolveBoardWorkspace } from '../sidebar-state.mjs';

function reject(jobId, error, status = null) {
  return { ok: false, job_id: jobId, status, error };
}

function findJob(workspace, targetId) {
  for (const entry of resolveFamilyTrajectories(workspace)) {
    const job = loadTrajectoryJobs(entry.trajectory_dir).find((j) => j?.id === targetId);
    if (job) return { job, root: entry.workspace_root || workspace };
  }
  return null;
}

function unlinkArtifacts(job) {
  const files = [
    job.spec_file,
    job.spec_file ? `${job.spec_file}.cancel` : null,
    job.events_file,
    job.progress_file,
    job.result_file,
    job.result_file ? `${job.result_file}.status.json` : null,
    typeof job.spec_file === 'string'
      ? job.spec_file.replace(/\.spec\.json$/u, '.trace.json')
      : null,
    job.log_file,
  ];
  let removed = 0;
  for (const file of files) {
    if (!file) continue;
    try {
      fs.unlinkSync(file);
      removed += 1;
    } catch {
      /* artifacts may already be gone */
    }
  }
  return removed;
}

// Permanently removes one terminal job: drop it from the locked state file and
// unlink every artifact the board reads. Running jobs must be canceled first.
export function deleteBoardJob(workspaceInput, jobId) {
  const workspace = resolveBoardWorkspace(workspaceInput);
  const targetId = typeof jobId === 'string' ? jobId.trim() : '';
  if (!targetId) return reject(null, 'Job ID is required.');
  const found = findJob(workspace, targetId);
  if (!found) return reject(targetId, `No job "${targetId}" recorded in this workspace.`);
  const status = liveJobStatus(found.job);
  if (status === 'running' || pidAlive(found.job.pid)) {
    return reject(targetId, 'Job is still running; cancel it before deleting.', status);
  }
  const removed = updateState((state) => {
    const before = Array.isArray(state.jobs) ? state.jobs : [];
    state.jobs = before.filter((j) => j?.id !== targetId);
    return before.length - state.jobs.length;
  }, found.root);
  if (!removed) return reject(targetId, 'Job entry was not found in the state file.', status);
  return {
    ok: true,
    job_id: targetId,
    status,
    message: `Deleted job ${targetId}.`,
    removed_files: unlinkArtifacts(found.job),
  };
}

// Deletes a whole swarm (flow root plus its step jobs) in one call. Each job
// is resolved and removed independently so a missing or still-running member
// is reported without discarding the ones that can be safely deleted.
export function deleteBoardJobs(workspaceInput, jobIds) {
  const ids = [
    ...new Set(Array.isArray(jobIds) ? jobIds.map((id) => String(id || '').trim()) : []),
  ].filter(Boolean);
  if (!ids.length) return { ok: false, error: 'No job ids provided.', deleted: [] };
  const deleted = [];
  const failed = [];
  let removedFiles = 0;
  for (const id of ids) {
    const result = deleteBoardJob(workspaceInput, id);
    if (result.ok) {
      deleted.push(id);
      removedFiles += result.removed_files || 0;
    } else {
      failed.push({ id, error: result.error, status: result.status });
    }
  }
  return {
    ok: deleted.length > 0,
    deleted,
    failed,
    removed_files: removedFiles,
    message: `Deleted ${deleted.length} job(s).`,
  };
}
