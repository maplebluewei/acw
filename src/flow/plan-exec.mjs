// Execution bridge for smart delegation plans. Plan generation calls the
// selected read-only planner model once; confirmed plans are launched through
// the existing detached flow worker using `flow_directive`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_FLOW_TIMEOUT, die } from '../cli-args.mjs';
import { makeJobId, repoRoot, updateState, workspaceStateDir } from '../job-store.mjs';
import {
  buildJobArtifactPaths,
  resolveJobAttribution,
  spawnDetachedWorkerProcess,
} from '../worker-shared.mjs';
import { callTool } from '../mcp/tools.mjs';
import { buildHostCatalog, draftPlanFromPlannerOutput, pickPlannerCandidates } from './assign.mjs';
import {
  applyConnectivity,
  checkPlanConnectivity,
  probeHostConnectivity,
} from './connectivity.mjs';
import { isAuthError, markHostUnhealthy, scanRecentAuthFailures } from './host-health.mjs';
import { buildPlannerPrompt, parsePlannerOutput, planToDirective } from './plan.mjs';
import { createPlan, readPlan, transitionPlan } from './plan-store.mjs';

const ACW_BIN = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'bin',
  'acw.mjs'
);

function parseJson(text) {
  try {
    return JSON.parse(String(text || ''));
  } catch {
    return null;
  }
}

function toolText(result) {
  return (result?.content || []).map((item) => item.text || '').join('\n');
}

async function attemptPlanner(planner, { task, cwd, invoke }) {
  const prompt = buildPlannerPrompt(task);
  const sent = await invoke(
    'acw_send',
    {
      cwd,
      to: planner.target,
      prompt,
      readonly: true,
      raw: true,
      model: planner.model,
      effort: planner.effort,
      timeout: '10m',
    },
    { ACW_CALLER_HOST: 'panel' }
  );
  const sentJson = parseJson(toolText(sent));
  const jobId = sentJson?.job_id || sentJson?.id;
  if (sent?.isError || !jobId) {
    return { ok: false, error: `Planner dispatch failed: ${toolText(sent).slice(0, 240)}` };
  }
  const waited = await invoke('acw_wait', { cwd, id: jobId, timeout: '10m' }, null);
  const output = toolText(waited);
  if (!parsePlannerOutput(output)) {
    return { ok: false, error: `Planner output is not a valid plan: ${output.slice(0, 240)}` };
  }
  return { ok: true, output };
}

/** Probe every dispatchable host, then rebuild the catalog from fresh health data. */
async function prepareCatalog({ home, cwd, config, invoke }) {
  const scanned = await buildHostCatalog({ home, workspaceRoot: cwd, config });
  const connectivity = await probeHostConnectivity({
    hosts: [...scanned.readyHosts],
    cwd,
    call: invoke,
    models: scanned.defaultByHost,
  });
  const catalog = applyConnectivity(
    await buildHostCatalog({ home, workspaceRoot: cwd, config }),
    connectivity
  );
  return { catalog, connectivity };
}

function noPlannerResult(connectivity) {
  const failed = connectivity.failed.join(', ') || 'none';
  return {
    ok: false,
    error: `No usable planner model available after connectivity check (${failed})`,
    connectivity: connectivity.results,
  };
}

/** Call the best available read-only planner model, falling back on failure. */
export async function generatePlan({
  task,
  home = process.env.HOME || os.homedir(),
  cwd = process.cwd(),
  config = null,
  plannerOverride = null,
  call = null,
  maxCandidates = 3,
} = {}) {
  const cleanTask = String(task || '').trim();
  if (!cleanTask) return { ok: false, error: 'Task is required' };
  scanRecentAuthFailures({ root: repoRoot(cwd) });
  const invoke = call || ((tool, args, env) => callTool(ACW_BIN, tool, args, { env }));
  const { catalog, connectivity } = await prepareCatalog({ home, cwd, config, invoke });
  const candidates = plannerOverride
    ? [plannerOverride]
    : pickPlannerCandidates(catalog, maxCandidates);
  if (!candidates.length) return noPlannerResult(connectivity);
  let lastError = '';
  for (const planner of candidates) {
    try {
      const result = await attemptPlanner(planner, { task: cleanTask, cwd, invoke });
      if (result.ok) {
        // Rebuild the catalog after planner fallbacks: any host that failed
        // dispatch (especially invalid credentials) must not receive steps.
        const assignCatalog = applyConnectivity(
          await buildHostCatalog({ home, workspaceRoot: cwd, config }),
          connectivity
        );
        const draft = draftPlanFromPlannerOutput(result.output, cleanTask, assignCatalog, planner);
        if (!draft) {
          return { ok: false, error: 'Planner output could not be assigned to healthy hosts' };
        }
        return { ok: true, plan: createPlan(draft, { cwd }), connectivity: connectivity.results };
      }
      if (isAuthError(result.error)) markHostUnhealthy(planner.target, result.error);
      lastError = `${planner.target}/${planner.model}: ${result.error}`;
    } catch (err) {
      if (isAuthError(err.message)) markHostUnhealthy(planner.target, err.message);
      lastError = `${planner.target}/${planner.model}: ${err.message}`;
    }
  }
  return { ok: false, error: `All planner candidates failed. Last: ${lastError}` };
}

/** Launch a confirmed plan in a detached flow worker using the directive runner. */
export function startPlanJob(
  plan,
  {
    cwd = plan.cwd || process.cwd(),
    root = repoRoot(cwd),
    timeout = DEFAULT_FLOW_TIMEOUT,
    callerHost = null,
    callerSessionId = null,
    spawnWorker = spawnDetachedWorkerProcess,
  } = {}
) {
  const id = makeJobId('flow');
  const paths = buildJobArtifactPaths(path.join(workspaceStateDir(root), 'jobs'), id);
  const attr = resolveJobAttribution(callerHost, callerSessionId, {
    flowId: id,
    flowStage: 'flow',
  });
  const directive = planToDirective(plan);
  const now = new Date().toISOString();
  const spec = {
    id,
    target: 'flow',
    flow_name: 'plan',
    flow_file: null,
    flow_scope: 'builtin',
    flow_specifier: plan.plan_id,
    flow_directive: directive,
    flow_chain: directive.chain,
    prompt: plan.raw_task,
    readonly: false,
    permissions: null,
    model: 'plan',
    effort: null,
    timeout,
    explicit_config_path: null,
    cwd,
    root,
    plan_id: plan.plan_id,
    ...attr,
    created_at: now,
  };
  fs.writeFileSync(paths.spec_file, JSON.stringify(spec, null, 2) + '\n');
  const record = {
    id,
    target: 'flow',
    flow_specifier: plan.plan_id,
    readonly: false,
    permissions: 'unrestricted',
    model: 'plan',
    effort: null,
    timeout,
    cwd,
    ...attr,
    status: 'running',
    pid: null,
    worker_identity: null,
    started_at: now,
    conversation_id: null,
    ...paths,
  };
  updateState((state) => {
    state.jobs.push(record);
  }, root);
  // Propagate caller attribution into the detached worker so every directive
  // sub-task it dispatches is also attributed to this session's board view.
  const workerEnv = {};
  if (attr.caller_host) workerEnv.ACW_CALLER_HOST = attr.caller_host;
  if (attr.caller_session_id) workerEnv.ACW_CALLER_SESSION_ID = attr.caller_session_id;
  const child = spawnWorker(id, cwd, paths.log_file, '_flow_worker', workerEnv);
  record.pid = child.pid;
  return { job_id: id, record };
}

/** Confirm a planned plan and start its detached worker. Single-consumption. */
export async function confirmAndRunPlan(
  planId,
  {
    expectedRevision = null,
    cwd = null,
    root = null,
    call = null,
    skipConnectivity = false,
    callerHost = null,
    callerSessionId = null,
  } = {}
) {
  const current = readPlan(planId);
  if (!current) return { ok: false, error: 'Plan not found' };
  if (!skipConnectivity) {
    const invoke = call || ((tool, args, env) => callTool(ACW_BIN, tool, args, { env }));
    const check = await checkPlanConnectivity(current, {
      cwd: cwd || current.cwd,
      call: invoke,
    });
    if (check.failed.length) {
      return {
        ok: false,
        error:
          `宿主连通性检查未通过：${check.failed.join('、')}。` +
          '请恢复凭证或在预览页改派宿主后重试',
        connectivity: check.results,
      };
    }
  }
  const confirmed = transitionPlan(planId, 'confirmed', { expectedRevision });
  if (!confirmed.ok) return confirmed;
  let started;
  try {
    started = startPlanJob(confirmed.plan, {
      cwd: cwd || confirmed.plan.cwd,
      ...(root ? { root } : {}),
      callerHost,
      callerSessionId,
    });
  } catch (err) {
    transitionPlan(planId, 'cancelled');
    return { ok: false, error: err.message };
  }
  const running = transitionPlan(planId, 'running', { extra: { job_id: started.job_id } });
  return { ok: true, plan: running.plan, job_id: started.job_id };
}

/** `acw flow plan "<task>" [--json]` or `acw flow plan --run <plan-id>`. */
export async function cmdFlowPlan(opts) {
  const cwd = process.cwd();
  const root = repoRoot(cwd);
  if (opts.run) {
    const result = await confirmAndRunPlan(String(opts.run).trim(), { cwd, root });
    if (!result.ok) die(result.error);
    process.stdout.write(
      opts.json
        ? JSON.stringify({ plan_id: result.plan.plan_id, job_id: result.job_id }) + '\n'
        : `Plan ${result.plan.plan_id} confirmed; job ${result.job_id} started.\n`
    );
    return;
  }
  const task = String(opts._[1] || '').trim();
  const result = await generatePlan({ task, cwd });
  if (!result.ok) die(result.error);
  if (opts.json) {
    process.stdout.write(JSON.stringify(result.plan, null, 2) + '\n');
    return;
  }
  const planner = `${result.plan.planner.target}/${result.plan.planner.model}`;
  process.stdout.write(`Plan ${result.plan.plan_id} (planner ${planner})\n`);
  for (const stage of result.plan.stages) {
    process.stdout.write(`  第 ${stage.index} 批${stage.kind === 'parallel' ? ' · 并行' : ''}\n`);
    for (const step of stage.steps) {
      process.stdout.write(
        `    ${step.id} ${step.target}/${step.model || 'default'} · ${step.task}\n`
      );
    }
  }
  process.stdout.write(`Confirm with: acw flow plan --run ${result.plan.plan_id}\n`);
}
