// Panel HTTP routes for smart delegation plans. Generation is read-only;
// execution starts only after an explicit `/api/plan/confirm` call.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveJobStatus, lookupJob, repoRoot } from '../job-store.mjs';
import { buildHostCatalog } from '../flow/assign.mjs';
import { confirmAndRunPlan, generatePlan } from '../flow/plan-exec.mjs';
import { movePlanStep, validatePlan } from '../flow/plan.mjs';
import { readPlan, transitionPlan, updatePlan } from '../flow/plan-store.mjs';
import { callTool } from '../mcp/tools.mjs';

const ACW_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'bin',
  'acw.mjs'
);

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  });
  res.end(body);
}

function resolvePlanCwd(raw, ctx) {
  const value = String(raw || ctx.workspace || '').trim();
  if (!value) return null;
  const resolved = path.resolve(value);
  return ctx.workspaces.has(resolved) ? resolved : null;
}

function syncRunningPlan(plan) {
  if (plan?.status !== 'running' || !plan.job_id) return plan;
  try {
    const found = lookupJob(plan.job_id, repoRoot(plan.cwd));
    const status = found?.job ? liveJobStatus(found.job) : null;
    if (status === 'done') {
      return transitionPlan(plan.plan_id, 'done').plan || plan;
    }
    if (['error', 'failed', 'crashed', 'attention', 'canceled', 'cancelled'].includes(status)) {
      const target = status === 'canceled' || status === 'cancelled' ? 'cancelled' : 'failed';
      const error = readPlanResultFile(plan).slice(0, 800);
      return transitionPlan(plan.plan_id, target, { extra: error ? { error } : {} }).plan || plan;
    }
  } catch {
    /* keep running until state is readable */
  }
  return plan;
}

export function handlePlanGet(res, url) {
  if (url.pathname !== '/api/plan') return false;
  const id = String(url.searchParams.get('id') || '').trim();
  if (!id) {
    sendJson(res, 400, { ok: false, error: 'Missing plan id' });
    return true;
  }
  const plan = syncRunningPlan(readPlan(id));
  if (!plan) {
    sendJson(res, 404, { ok: false, error: 'Plan not found' });
    return true;
  }
  sendJson(res, 200, { ok: true, plan });
  return true;
}

function applyStepEdit(plan, body, catalog) {
  const steps = plan.stages.flatMap((stage) => stage.steps);
  const step = steps.find((item) => item.id === body.step_id);
  if (!step) return null;
  const next = {
    ...step,
    task: body.task !== undefined ? String(body.task).trim().slice(0, 600) : step.task,
    target: body.target !== undefined ? String(body.target).trim() : step.target,
    model: body.model !== undefined ? (body.model ? String(body.model).trim() : null) : step.model,
  };
  if (!next.task) return null;
  if (next.target !== step.target || next.model !== step.model) {
    const allowed = catalog.modelsByHost.get(next.target) || new Set();
    if (!catalog.readyHosts.has(next.target) || (next.model && !allowed.has(next.model))) {
      return null;
    }
    next.reason = '用户手动指定宿主与模型';
    next.confidence = 1;
  }
  const stages = plan.stages.map((stage) => ({
    ...stage,
    steps: stage.steps.map((item) => (item.id === step.id ? next : item)),
  }));
  return { ...plan, stages };
}

async function handlePlanEdit(res, body, ctx) {
  const id = String(body?.plan_id || '').trim();
  const plan = readPlan(id);
  if (!plan) {
    sendJson(res, 404, { ok: false, error: 'Plan not found' });
    return;
  }
  const cwd = resolvePlanCwd(plan.cwd, ctx);
  const catalog = cwd ? await buildHostCatalog({ home: ctx.home, workspaceRoot: cwd }) : null;
  const updated = updatePlan(
    id,
    (current) => {
      if (body.batch !== undefined) {
        return movePlanStep(current, body.step_id, Number(body.batch));
      }
      return applyStepEdit(
        current,
        body,
        catalog || { readyHosts: new Set(), modelsByHost: new Map() }
      );
    },
    { expectedRevision: Number(body.revision) }
  );
  if (!updated.ok) {
    sendJson(res, 400, { ok: false, error: updated.error, plan: updated.plan });
    return;
  }
  const check = validatePlan(updated.plan, {
    readyHosts: catalog?.readyHosts,
    allowedModels: catalog?.modelsByHost,
  });
  if (!check.ok) {
    // Revert the revision bump so the client keeps the last valid plan.
    updatePlan(id, (current) => ({ ...current, stages: plan.stages }), {
      expectedRevision: updated.plan.revision,
    });
    sendJson(res, 400, { ok: false, error: check.errors.join('; '), plan });
    return;
  }
  sendJson(res, 200, { ok: true, plan: updated.plan });
}

async function handlePlanCreate(res, body, ctx) {
  const cwd = resolvePlanCwd(body?.workspace || body?.cwd, ctx);
  if (!cwd) {
    sendJson(res, 400, { ok: false, error: 'Workspace is not registered' });
    return;
  }
  const task = String(body?.prompt || body?.task || '').trim();
  if (!task) {
    sendJson(res, 400, { ok: false, error: 'Prompt is required' });
    return;
  }
  const call = (tool, args, env) =>
    callTool(ACW_BIN, tool, args, {
      env: {
        ACW_CALLER_HOST: 'panel',
        ACW_CALLER_SESSION_ID: ctx.sessionId,
        ...(env || {}),
      },
    });
  try {
    const result = await generatePlan({ task, home: ctx.home, cwd, call });
    if (!result.ok) {
      sendJson(res, 400, { ok: false, error: result.error });
      return;
    }
    sendJson(res, 200, { ok: true, plan: result.plan, connectivity: result.connectivity || {} });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message });
  }
}

async function handlePlanConfirm(res, body, ctx) {
  const id = String(body?.plan_id || '').trim();
  const plan = readPlan(id);
  if (!plan) {
    sendJson(res, 404, { ok: false, error: 'Plan not found' });
    return;
  }
  const cwd = resolvePlanCwd(plan.cwd, ctx);
  if (!cwd) {
    sendJson(res, 400, { ok: false, error: 'Workspace is not registered' });
    return;
  }
  const call = (tool, args, env) =>
    callTool(ACW_BIN, tool, args, {
      env: {
        ACW_CALLER_HOST: 'panel',
        ACW_CALLER_SESSION_ID: ctx.sessionId,
        ...(env || {}),
      },
    });
  let result;
  try {
    result = await confirmAndRunPlan(id, {
      expectedRevision: Number(body.revision),
      cwd,
      call,
      callerHost: 'panel',
      callerSessionId: ctx.sessionId,
    });
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message });
    return;
  }
  if (!result.ok) {
    sendJson(res, 400, {
      ok: false,
      error: result.error,
      plan: readPlan(id),
      ...(result.connectivity ? { connectivity: result.connectivity } : {}),
    });
    return;
  }
  sendJson(res, 200, { ok: true, plan: result.plan, job_id: result.job_id });
}

function handlePlanReject(res, body) {
  const id = String(body?.plan_id || '').trim();
  const result = transitionPlan(id, 'cancelled', { expectedRevision: Number(body.revision) });
  if (!result.ok) {
    sendJson(res, 400, { ok: false, error: result.error, plan: result.plan });
    return;
  }
  sendJson(res, 200, { ok: true, plan: result.plan });
}

export async function handlePlanPost(res, url, body, ctx) {
  const pathname = url.pathname;
  if (pathname === '/api/plan') {
    await handlePlanCreate(res, body, ctx);
    return true;
  }
  if (pathname === '/api/plan/edit') {
    await handlePlanEdit(res, body, ctx);
    return true;
  }
  if (pathname === '/api/plan/confirm') {
    await handlePlanConfirm(res, body, ctx);
    return true;
  }
  if (pathname === '/api/plan/reject') {
    handlePlanReject(res, body);
    return true;
  }
  return false;
}

export function readPlanResultFile(plan) {
  if (!plan?.job_id) return '';
  try {
    const job = lookupJob(plan.job_id, repoRoot(plan.cwd))?.job;
    return job?.result_file && fs.existsSync(job.result_file)
      ? fs.readFileSync(job.result_file, 'utf8')
      : '';
  } catch {
    return '';
  }
}
