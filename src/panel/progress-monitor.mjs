import fs from 'node:fs';
import path from 'node:path';
import { workspaceStateDir } from '../job-store.mjs';
import { listWorkspaceBoard } from '../sidebar-state.mjs';
import { usageStats } from './usage-stats.mjs';

const DONE_STATUSES = new Set(['done', 'completed', 'succeeded', 'success']);
const WAIT_STATUSES = new Set(['queued', 'waiting', 'pending', 'blocked', 'paused']);
const ACTIVE_STATUSES = new Set(['running', 'active', 'in_progress', 'starting']);
const ERROR_STATUSES = new Set([
  'error',
  'failed',
  'crashed',
  'attention',
  'canceled',
  'cancelled',
]);

function categoryOf(status) {
  const s = String(status || '').toLowerCase();
  if (ACTIVE_STATUSES.has(s)) return 'running';
  if (WAIT_STATUSES.has(s)) return 'waiting';
  if (ERROR_STATUSES.has(s)) return 'error';
  if (DONE_STATUSES.has(s)) return 'done';
  return 'waiting';
}

function distinct(values) {
  return [...new Set(values.filter(Boolean))];
}

function isFlowRoot(job) {
  return Boolean(job && job.id && job.target === 'flow');
}

function isFlowStep(job) {
  return Boolean(job && job.id && job.flow_id && job.flow_id !== job.id);
}

function swarmStatus(root, steps) {
  const statuses = [root?.status, ...steps.map((step) => step.status)];
  if (statuses.some((s) => ACTIVE_STATUSES.has(String(s || '').toLowerCase()))) return 'running';
  if (statuses.some((s) => WAIT_STATUSES.has(String(s || '').toLowerCase()))) return 'waiting';
  if (statuses.some((s) => ERROR_STATUSES.has(String(s || '').toLowerCase()))) return 'error';
  return 'done';
}

function rosterStagesOf(workspace, flowId) {
  if (!flowId) return [];
  const dir = path.join(workspaceStateDir(workspace), 'jobs');
  let names;
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  for (const name of names) {
    if (!name.startsWith(`${flowId}-`) || !name.endsWith('.roster.json')) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      if (Array.isArray(parsed?.stages)) return parsed.stages;
    } catch {
      /* ignore incomplete roster */
    }
  }
  return [];
}

function stageProgress(stages) {
  if (!stages.length) return null;
  return {
    passed: stages.filter((s) => s.status === 'passed').length,
    total: stages.length,
    active: stages.find((s) => s.status === 'active')?.id || null,
  };
}

function stepCountsOf(steps) {
  const counts = { done: 0, running: 0, waiting: 0, error: 0 };
  for (const step of steps) counts[categoryOf(step.status)] += 1;
  return counts;
}

function makeSwarmUnit(id, root, steps, stages = []) {
  const jobs = [root, ...steps].filter(Boolean);
  return {
    id,
    kind: 'swarm',
    status: swarmStatus(root, steps),
    members: distinct(steps.map((step) => step.target || root?.target || 'swarm')),
    job_ids: distinct(jobs.map((job) => job.id)),
    started_at: root?.started_at || steps[0]?.started_at || null,
    finished_at: root?.finished_at || steps.at(-1)?.finished_at || null,
    prompt_preview: root?.prompt_preview || steps[0]?.prompt_preview || '',
    steps: steps.length,
    done_steps: steps.filter((step) => categoryOf(step.status) === 'done').length,
    step_counts: stepCountsOf(steps),
    active_step_members: distinct(
      steps.filter((step) => categoryOf(step.status) === 'running').map((step) => step.target)
    ),
    stages,
    stage_progress: stageProgress(stages),
  };
}

function buildUnits(jobs, workspace) {
  const normal = [];
  const byFlow = new Map();
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (isFlowRoot(job)) {
      const group = byFlow.get(job.id) || { root: job, steps: [] };
      group.root = job;
      byFlow.set(job.id, group);
    } else if (isFlowStep(job)) {
      const group = byFlow.get(job.flow_id) || { root: null, steps: [] };
      group.steps.push(job);
      byFlow.set(job.flow_id, group);
    } else {
      normal.push({
        id: job.id,
        kind: 'normal',
        status: job.status,
        members: [job.target || job.id.split('-')[0]],
        job_ids: [job.id],
        started_at: job.started_at || null,
        finished_at: job.finished_at || null,
        prompt_preview: job.prompt_preview || '',
      });
    }
  }
  const swarm = [...byFlow.entries()]
    .sort((a, b) => String(b[0]).localeCompare(String(a[0])))
    .map(([id, group]) =>
      makeSwarmUnit(
        id,
        group.root,
        group.steps,
        rosterStagesOf(workspace, group.root?.flow_id || id)
      )
    );
  return { normal, swarm };
}

function usageByJob(home) {
  const stats = usageStats({ home });
  const map = new Map();
  for (const item of stats.session_list || []) {
    const id = path.basename(String(item.id || ''), '.events.jsonl');
    if (!id) continue;
    const prev = map.get(id) || {
      tokens: 0,
      cache_read: 0,
      cache_write: 0,
      input: 0,
      output: 0,
    };
    const part = (...labels) => item.token_parts?.find((p) => labels.includes(p.label))?.value || 0;
    prev.tokens += item.tokens || 0;
    prev.input += part('输入上下文');
    prev.output += part('模型输出', '模型回复');
    prev.cache_read += part('缓存注入', '注入内容');
    prev.cache_write += part('缓存写入');
    map.set(id, prev);
  }
  return map;
}

function sumTokens(units, usageMap) {
  const out = { input: 0, output: 0, cache_read: 0, cache_write: 0, total: 0 };
  for (const unit of units) {
    for (const id of unit.job_ids) {
      const usage = usageMap.get(id);
      if (!usage) continue;
      out.input += usage.input;
      out.output += usage.output;
      out.cache_read += usage.cache_read;
      out.cache_write += usage.cache_write;
      out.total += usage.tokens;
    }
  }
  return out;
}

function noticeOf(counts, units) {
  if (!units.length) return '暂无任务，发起委派或运行 /acw-swarm 后开始监控';
  if (counts.waiting > 0) return `${counts.waiting} 等待前置，其余已开工`;
  if (counts.running > 0) return `${counts.running} 个任务执行中，已交付 ${counts.done} 个`;
  if (counts.error > 0) return `${counts.error} 个任务需要关注，其余已交付`;
  // All delivered: no notice bar (the KPI cards already show the final state).
  return '';
}

function tallyUnit(unit, counts, members, activeMembers) {
  // Swarm progress is measured by child jobs, not by the swarm container.
  const tally =
    unit.kind === 'swarm'
      ? unit.step_counts
      : { done: 0, running: 0, waiting: 0, error: 0, [categoryOf(unit.status)]: 1 };
  for (const key of ['done', 'running', 'waiting', 'error']) counts[key] += tally[key] || 0;
  for (const member of unit.members) members.add(member);
  const active =
    unit.kind === 'swarm'
      ? unit.active_step_members
      : categoryOf(unit.status) === 'running'
        ? unit.members
        : [];
  for (const member of active) activeMembers.add(member);
}

function metricOf(units, usageMap) {
  const counts = { done: 0, running: 0, waiting: 0, error: 0 };
  const members = new Set();
  const activeMembers = new Set();
  for (const unit of units) tallyUnit(unit, counts, members, activeMembers);
  const total = counts.done + counts.running + counts.waiting + counts.error;
  const tokens = sumTokens(units, usageMap);
  const cacheTotal = tokens.cache_read + tokens.input + tokens.cache_write;
  return {
    total,
    done: counts.done,
    running: counts.running,
    waiting: counts.waiting,
    error: counts.error,
    progress: total ? Math.round((counts.done / total) * 100) : 0,
    active_members: activeMembers.size,
    total_members: members.size,
    tokens,
    cache_hit_rate: cacheTotal ? tokens.cache_read / cacheTotal : 0,
    notice: noticeOf(counts, units),
    segments: [
      { key: 'running', label: '进行中', count: counts.running, color: '#4f8dff' },
      { key: 'waiting', label: '等待依赖', count: counts.waiting, color: '#f29900' },
      { key: 'done', label: '已交付', count: counts.done, color: '#34a853' },
      ...(counts.error
        ? [{ key: 'error', label: '异常', count: counts.error, color: '#ff7d8f' }]
        : []),
    ],
  };
}

export function progressMonitor({ workspace, home } = {}) {
  const board = listWorkspaceBoard(workspace);
  const { normal, swarm } = buildUnits(board.jobs, board.workspace);
  const usageMap = usageByJob(home);
  return {
    ok: true,
    workspace: board.workspace,
    updated_at: new Date().toISOString(),
    counts: { normal: normal.length, swarm: swarm.length, all: normal.length + swarm.length },
    stages: swarm.flatMap((unit) => unit.stages.map((s) => ({ ...s, swarm_id: unit.id }))),
    modes: {
      all: metricOf([...normal, ...swarm], usageMap),
      normal: metricOf(normal, usageMap),
      swarm: {
        ...metricOf(swarm, usageMap),
        stage_progress: swarm.some((u) => u.stages.length)
          ? stageProgress(swarm.flatMap((u) => u.stages))
          : null,
      },
    },
  };
}
