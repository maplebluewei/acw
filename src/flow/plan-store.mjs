// Out-of-tree plan persistence with a strict state machine and revision-based
// optimistic locking. Plans live under ~/.acw/plans/, never inside the repo.

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { acwHomeDir } from '../config.mjs';
import { validatePlan } from './plan.mjs';

const PLAN_ID_RE = /^plan-\d{12}-[a-f0-9]{6}$/u;
export const PLAN_TTL_MS = 30 * 60 * 1000;
const TRANSITIONS = Object.freeze({
  planned: new Set(['confirmed', 'cancelled', 'expired']),
  confirmed: new Set(['running', 'cancelled']),
  running: new Set(['done', 'failed', 'cancelled']),
  done: new Set(),
  failed: new Set(),
  cancelled: new Set(),
  expired: new Set(),
});

export function plansDir() {
  return path.join(acwHomeDir(), 'plans');
}

function planPath(id) {
  if (!PLAN_ID_RE.test(String(id || ''))) return null;
  return path.join(plansDir(), `${id}.json`);
}

export function makePlanId(now = Date.now()) {
  const stamp = new Date(now)
    .toISOString()
    .replace(/[-:TZ.]/gu, '')
    .slice(0, 12);
  return `plan-${stamp}-${randomBytes(3).toString('hex')}`;
}

function atomicWrite(file, plan) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(plan, null, 2) + '\n');
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

export function readPlan(id) {
  const file = planPath(id);
  if (!file || !fs.existsSync(file)) return null;
  try {
    const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (plan.status === 'planned' && Date.now() - Date.parse(plan.created_at) > PLAN_TTL_MS) {
      plan.status = 'expired';
      plan.updated_at = new Date().toISOString();
      atomicWrite(file, plan);
    }
    return plan;
  } catch {
    return null;
  }
}

export function createPlan(draft, { cwd = process.cwd(), id = null } = {}) {
  const planId = id || makePlanId();
  if (!PLAN_ID_RE.test(planId)) throw new Error(`Invalid plan id: ${planId}`);
  const now = new Date().toISOString();
  const plan = {
    ...draft,
    plan_id: planId,
    revision: 1,
    status: 'planned',
    cwd,
    created_at: now,
    updated_at: now,
  };
  const check = validatePlan(plan);
  if (!check.ok) throw new Error(check.errors.join('; '));
  atomicWrite(planPath(planId), plan);
  return plan;
}

export function updatePlan(id, mutate, { expectedRevision = null } = {}) {
  const file = planPath(id);
  if (!file) return { ok: false, error: 'Invalid plan id' };
  const current = readPlan(id);
  if (!current) return { ok: false, error: 'Plan not found' };
  if (expectedRevision !== null && current.revision !== expectedRevision) {
    return { ok: false, error: 'revision_conflict', plan: current };
  }
  if (!['planned', 'confirmed'].includes(current.status)) {
    return { ok: false, error: `Plan is ${current.status} and cannot be edited`, plan: current };
  }
  const next = mutate(current);
  if (!next) return { ok: false, error: 'Invalid plan update', plan: current };
  const candidate = {
    ...next,
    plan_id: id,
    revision: current.revision + 1,
    status: current.status,
    cwd: current.cwd,
    created_at: current.created_at,
    updated_at: new Date().toISOString(),
  };
  const check = validatePlan(candidate);
  if (!check.ok) return { ok: false, error: check.errors.join('; '), plan: current };
  atomicWrite(file, candidate);
  return { ok: true, plan: candidate };
}

export function transitionPlan(id, target, { expectedRevision = null, extra = {} } = {}) {
  const current = readPlan(id);
  if (!current) return { ok: false, error: 'Plan not found' };
  if (expectedRevision !== null && current.revision !== expectedRevision) {
    return { ok: false, error: 'revision_conflict', plan: current };
  }
  if (!TRANSITIONS[current.status]?.has(target)) {
    return { ok: false, error: `Cannot transition ${current.status} -> ${target}`, plan: current };
  }
  const next = {
    ...current,
    ...extra,
    status: target,
    revision: current.revision + 1,
    updated_at: new Date().toISOString(),
  };
  atomicWrite(planPath(id), next);
  return { ok: true, plan: next };
}
