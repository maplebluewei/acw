// Host/model matching for smart delegation plans. All model ids are checked
// against the live `listHostModels()` whitelist; the planner never invents ids.

import { loadEffectiveConfig } from '../config.mjs';
import { scanHosts } from '../panel/host-scan.mjs';
import { listHostModels } from '../panel/model-catalog.mjs';
import { usageStats } from '../panel/usage-stats.mjs';
import { unhealthyHosts } from './host-health.mjs';
import { buildPlanStages, parsePlannerOutput } from './plan.mjs';

const KIND_PROFILES = Object.freeze({
  reasoning: {
    hosts: { codex: 5, claude: 4, agy: 3 },
    hints: ['sol', 'opus', 'sonnet', 'hydrogen', 'terra'],
    effort: 'high',
  },
  analysis: {
    hosts: { codex: 5, claude: 4, grok: 3, agy: 3 },
    hints: ['sol', 'sonnet', 'terra', 'grok-4.7', 'hydrogen'],
    effort: 'high',
  },
  review: {
    hosts: { claude: 5, cursor: 4, codex: 4, agy: 3 },
    hints: ['opus', 'sonnet', 'composer', 'sol', 'hydrogen'],
    effort: 'high',
  },
  implement: {
    hosts: { cursor: 5, codex: 4, kiro: 3, grok: 3 },
    hints: ['composer', 'sol', 'terra', 'build', 'grok-4.7'],
    effort: 'medium',
  },
  test: {
    hosts: { kiro: 5, cursor: 4, codex: 3 },
    hints: ['grok-4.7', 'deepseek', 'composer', 'sol'],
    effort: 'medium',
  },
  synthesis: {
    hosts: { claude: 5, codex: 4, grok: 3 },
    hints: ['sonnet', 'opus', 'sol', 'grok-4.7'],
    effort: 'high',
  },
  research: {
    hosts: { grok: 5, agy: 4, codex: 3 },
    hints: ['grok-4.7', 'hydrogen', 'neon', 'sol'],
    effort: 'medium',
  },
});
const EFFORT_HOSTS = new Set(['codex', 'claude', 'agy', 'grok']);

// Earlier hints in a profile are stronger matches for that task category.
function modelMatchesHint(model, hints) {
  const lower = String(model || '').toLowerCase();
  const index = hints.findIndex((hint) => lower.includes(hint.toLowerCase()));
  return index < 0 ? 0 : Math.max(3, 15 - index * 3);
}

function scoreHost(host, kind, catalog) {
  const profile = KIND_PROFILES[kind] || KIND_PROFILES.implement;
  const weight = profile.hosts[host] || 1;
  const usage = catalog.statsByHost.get(host) || { sessions: 0, tokens: 0 };
  const experience = Math.min(3, Math.log10(1 + usage.sessions) * 1.5);
  return weight * 10 + experience + (catalog.defaultByHost.has(host) ? 1 : 0);
}

function scorePair(host, model, kind, catalog) {
  const profile = KIND_PROFILES[kind] || KIND_PROFILES.implement;
  const preferred = catalog.defaultByHost.get(host) === model ? 1 : 0;
  return scoreHost(host, kind, catalog) + modelMatchesHint(model, profile.hints) + preferred;
}

function bestPair(kind, catalog, onlyHost = null) {
  let best = null;
  for (const host of catalog.candidates) {
    if (onlyHost && host !== onlyHost) continue;
    for (const model of catalog.modelsByHost.get(host) || []) {
      const score = scorePair(host, model, kind, catalog);
      if (!best || score > best.score || (score === best.score && host < best.target)) {
        best = { target: host, model, score };
      }
    }
  }
  return best;
}

/** Gather host availability, model whitelist and historical usage in one pass. */
export async function buildHostCatalog({ home, workspaceRoot, config = null } = {}) {
  const effective = config || loadEffectiveConfig({ workspaceRoot }).config;
  const scan = await scanHosts({ home });
  const readyHosts = new Set();
  const modelsByHost = new Map();
  const defaultByHost = new Map();
  const candidates = [];
  const blocked = unhealthyHosts();
  for (const host of scan.hosts || []) {
    if (host.id === 'swarm' || !host.actions?.includes('dispatch')) continue;
    readyHosts.add(host.id);
    const listed = listHostModels(host.id, {
      home,
      workspaceRoot,
      config: effective,
    });
    const models = (listed.models || []).map((entry) => entry.id).filter(Boolean);
    modelsByHost.set(host.id, new Set(models));
    if (listed.default_model) defaultByHost.set(host.id, listed.default_model);
    if (host.status === 'ready' && models.length && !blocked.has(host.id)) {
      candidates.push(host.id);
    }
  }
  const statsByHost = new Map();
  try {
    const stats = usageStats({ home });
    for (const entry of stats.host_models || []) {
      statsByHost.set(entry.target, {
        sessions: entry.sessions || 0,
        tokens: entry.tokens || 0,
      });
    }
  } catch {
    /* usage stats are an optimization, never a hard requirement */
  }
  return {
    readyHosts,
    candidates,
    modelsByHost,
    defaultByHost,
    statsByHost,
    config: effective,
  };
}

/** Ranked read-only planner pairs (one model per host) for capability-fit fallback. */
export function pickPlannerCandidates(catalog, limit = 3) {
  const cfg = catalog.config?.planner || {};
  const explicit =
    cfg.target &&
    cfg.model &&
    catalog.candidates.includes(cfg.target) &&
    catalog.modelsByHost.get(cfg.target)?.has(cfg.model)
      ? { target: cfg.target, model: cfg.model, score: 1000 }
      : null;
  const ranked = [...catalog.candidates]
    .map((host) => {
      const pair = bestPair('reasoning', catalog, host);
      return pair ? { target: host, model: pair.model, score: pair.score } : null;
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score || a.target.localeCompare(b.target));
  const out = explicit ? [explicit] : [];
  for (const pair of ranked) {
    if (out.some((item) => item.target === pair.target)) continue;
    out.push(pair);
    if (out.length >= limit) break;
  }
  return out.map((pair) => ({
    ...pair,
    effort: cfg.effort || (EFFORT_HOSTS.has(pair.target) ? 'high' : null),
  }));
}

/** Choose the read-only planning model: explicit config first, then capability fit. */
export function pickPlannerModel(catalog) {
  const chosen = pickPlannerCandidates(catalog, 1)[0];
  if (!chosen) return null;
  return {
    ...chosen,
    reason: `按长上下文推理与结构化输出能力从实时模型目录中选择 ${chosen.target} / ${chosen.model}`,
    candidates: pickPlannerCandidates(catalog, catalog.candidates.length).map((item) => ({
      target: item.target,
      model: item.model,
    })),
  };
}

/** Assign a concrete host + model + reason to every step of a draft plan. */
export function assignPlanSteps(plan, catalog) {
  const stages = (plan.stages || []).map((stage) => ({
    ...stage,
    steps: (stage.steps || []).map((step) => {
      const chosen = bestPair(step.kind, catalog);
      const effort =
        chosen && EFFORT_HOSTS.has(chosen.target)
          ? KIND_PROFILES[step.kind]?.effort || 'medium'
          : null;
      return {
        ...step,
        target: chosen?.target || '',
        model: chosen?.model || null,
        effort,
        confidence: chosen ? Number(Math.min(0.99, 0.5 + chosen.score / 80).toFixed(2)) : 0,
        reason: chosen
          ? `${step.kind} 类任务优先 ${chosen.target} / ${chosen.model}（可用模型白名单校验通过）`
          : '没有可用的宿主模型，请手动指定',
      };
    }),
  }));
  return { ...plan, stages };
}

/** Build a complete draft plan from a planner model's JSON output. */
export function draftPlanFromPlannerOutput(rawOutput, task, catalog, planner) {
  const parsed = parsePlannerOutput(rawOutput);
  if (!parsed) return null;
  const stages = buildPlanStages(parsed.steps);
  if (!stages.length) return null;
  const now = new Date().toISOString();
  return assignPlanSteps(
    {
      plan_id: '',
      revision: 1,
      status: 'planned',
      raw_task: String(task || '').trim(),
      summary: parsed.summary,
      planner,
      stages,
      created_at: now,
      updated_at: now,
    },
    catalog
  );
}
