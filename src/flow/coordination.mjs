import fs from 'node:fs';
import path from 'node:path';
import { workspaceStateDir } from '../job-store.mjs';

const COORD_SCHEMA = 1;
const MAX_EVENTS = 2000;

export function coordinationEnabled() {
  return process.env.ACW_SWARM_COORD !== '0';
}

export function coordinationLogPath(root) {
  return path.join(workspaceStateDir(root), 'coordination.jsonl');
}

export function appendCoordinationEvent(event, root) {
  if (!coordinationEnabled()) return null;
  const row = { schema: COORD_SCHEMA, ts: new Date().toISOString(), ...event };
  fs.appendFileSync(coordinationLogPath(root), JSON.stringify(row) + '\n');
  return row;
}

export function loadCoordinationEvents(root, { limit = MAX_EVENTS } = {}) {
  const file = coordinationLogPath(root);
  if (!fs.existsSync(file)) return [];
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  const out = [];
  for (const line of lines.slice(-Math.max(1, limit))) {
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === 'object') out.push(parsed);
    } catch {
      /* ignore truncated trailing line */
    }
  }
  return out;
}

export function handoffChainOf(jobId, root) {
  const events = loadCoordinationEvents(root).filter((e) => e.type === 'handoff');
  const chain = [];
  const guard = new Set();
  let current = jobId;
  while (current && !guard.has(current)) {
    guard.add(current);
    chain.unshift(current);
    const hit = events.find((e) => e.job_id === current && e.from);
    current = hit?.from || null;
  }
  return chain;
}

export function recordHandoffEvent(note, root) {
  return appendCoordinationEvent(
    {
      type: 'handoff',
      job_id: note.job_id,
      from: note.from || null,
      to: note.to || null,
      chain: note.chain,
    },
    root
  );
}
