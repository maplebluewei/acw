// Detect abnormal interruptions that are NOT an explicit user `acw cancel`, so
// a directive workflow can retry that single step instead of failing the plan.
// Two families are covered:
//   - "signal": external SIGTERM / host process-tree reaper (status "canceled").
//   - "host": the host CLI cancelled its own turn internally, e.g. a readonly
//     step tried to run a command that needs interactive approval in a headless
//     session, producing `stopReason=cancelled` and a `target_error` job.
//
// Explicit cancellation always leaves evidence: an abort signal on the flow
// context, `cancel_requested_at` on the job, or a `<spec_file>.cancel` marker.
// Abnormal interruptions have none of those.

import fs from 'node:fs';
import { loadState, repoRoot } from '../job-store.mjs';

export const ABNORMAL_SIGNAL_MAX_RETRIES = 1;
export const ABNORMAL_SIGNAL_BACKOFF_MS = 1200;

const JOB_ID_RE = /\b(?:flow|codex|grok|cursor|claude|kiro|agy|dsh)-\d{6}-[a-z0-9]{6}\b/i;
const CANCEL_SIGNATURE_RE =
  /(?:Execution canceled\.|Flow execution canceled|failed with status "canceled")/i;
const HOST_CANCEL_SIGNATURE_RE =
  /(?:stopReason=cancel(?:led|ed)|did not complete normally \(stopReason=|headless run cannot ask for approval|cannot ask for approval|No one can approve this action in a non-interactive session)/i;
const EXPLICIT_CANCEL_MSG_RE = /Flow execution canceled(?:,|\s+with incomplete teardown)/i;

export function extractJobId(err) {
  if (typeof err?.jobId === 'string' && err.jobId) return err.jobId;
  const match = String(err?.message || '').match(JOB_ID_RE);
  return match ? match[0] : null;
}

/** Inspect acw state for the job behind an error and its explicit-cancel markers. */
export function inspectCancelEvidence(err, { cwd = process.cwd(), root = null } = {}) {
  const jobId = extractJobId(err);
  let job = null;
  let cancelMarkerExists = false;
  if (jobId) {
    try {
      const stateRoot = root || repoRoot(cwd);
      job = (loadState(stateRoot).jobs || []).find((j) => j.id === jobId) || null;
      if (job?.spec_file) cancelMarkerExists = fs.existsSync(`${job.spec_file}.cancel`);
    } catch {
      /* state not readable: fall back to error signature only */
    }
  }
  return { jobId, job, cancelMarkerExists };
}

export function isExplicitCancellation({
  err,
  job = null,
  ctxAborted = false,
  cancelMarkerExists = false,
} = {}) {
  if (ctxAborted || job?.cancel_requested_at || cancelMarkerExists) return true;
  return EXPLICIT_CANCEL_MSG_RE.test(String(err?.message || ''));
}

/** True only for a cancellation with no explicit-cancel evidence. */
export function isAbnormalSignalCancellation({
  err,
  job = null,
  ctxAborted = false,
  cancelMarkerExists = false,
} = {}) {
  return classifyAbnormalInterruption({ err, job, ctxAborted, cancelMarkerExists }) !== null;
}

/**
 * Return 'signal', 'host', or null. Host-side turn cancellations are reported
 * as a normal `target_error` (status "error"), so they need their own signature
 * rather than the canceled-status check used for external signals.
 */
export function classifyAbnormalInterruption({
  err,
  job = null,
  ctxAborted = false,
  cancelMarkerExists = false,
} = {}) {
  if (!err) return null;
  if (isExplicitCancellation({ err, job, ctxAborted, cancelMarkerExists })) return null;
  const message = String(err?.message || '');
  const canceledReason =
    err?.reason === 'canceled' || err?.status === 'canceled' || job?.status === 'canceled';
  if (canceledReason || CANCEL_SIGNATURE_RE.test(message)) return 'signal';
  if (HOST_CANCEL_SIGNATURE_RE.test(message)) return 'host';
  return null;
}

/**
 * Wrap a step invoker so an abnormal interruption retries once (with a short
 * backoff). Explicit cancellations and ordinary host/model errors propagate.
 * `retryPrompt` may return a hardened prompt for host-side turn cancellations.
 */
export function withAbnormalSignalRetry(
  invoke,
  {
    maxRetries = ABNORMAL_SIGNAL_MAX_RETRIES,
    backoffMs = ABNORMAL_SIGNAL_BACKOFF_MS,
    isAborted = () => false,
    onRetry = null,
    retryPrompt = null,
    inspect = inspectCancelEvidence,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}
) {
  return async (step, prompt, callOpts) => {
    let attempt = 0;
    let currentPrompt = prompt;
    while (true) {
      try {
        return await invoke(step, currentPrompt, callOpts);
      } catch (err) {
        const evidence = inspect(err, { cwd: callOpts?.cwd });
        const kind = classifyAbnormalInterruption({ err, ...evidence });
        const retryable = attempt < maxRetries && !isAborted() && kind !== null;
        if (!retryable) {
          if (attempt > 0) err.retriedAfterSignal = attempt;
          throw err;
        }
        attempt += 1;
        if (kind === 'host' && retryPrompt) {
          currentPrompt = retryPrompt(currentPrompt, {
            step,
            callOpts,
            attempt,
            err,
            kind,
            ...evidence,
          });
        }
        onRetry?.({ step, callOpts, attempt, err, kind, ...evidence });
        if (backoffMs > 0) await wait(backoffMs);
      }
    }
  };
}
