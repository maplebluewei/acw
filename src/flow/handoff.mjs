import fs from 'node:fs';
import path from 'node:path';
import { die, readTaskPrompt } from '../cli-args.mjs';
import { resolveJob, workspaceStateDir } from '../job-store.mjs';
import { excerpt } from '../observation.mjs';
import { handoffChainOf, recordHandoffEvent } from './coordination.mjs';

const HANDOFF_SCHEMA = 1;
const MAX_ITEMS = 8;
const DONE_RE = /^\s*(?:[-*]|\d+[.)])\s*(?:\[x\]|✅|已完成|完成)\s*:?\s*/i;
const TODO_RE = /^\s*(?:[-*]|\d+[.)])\s*(?:\[ \]|TODO|待办|未完成)\s*:?\s*/i;
const EVIDENCE_RE =
  /(?:[\w./-]+\.(?:mjs|js|ts|tsx|md|json|css|html|py|go|rs)|tests?\s+\d+|exit\s+0|passed|ok\b)/i;

function handoffDir(root) {
  return path.join(workspaceStateDir(root), 'handoffs');
}

export function handoffFilePath(jobId, root) {
  return path.join(handoffDir(root), `${jobId}.json`);
}

export function readHandoff(jobId, root) {
  const file = handoffFilePath(jobId, root);
  if (!fs.existsSync(file)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export function writeHandoff(note, root) {
  const dir = handoffDir(root);
  fs.mkdirSync(dir, { recursive: true });
  const file = handoffFilePath(note.job_id, root);
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(note, null, 2) + '\n');
  fs.renameSync(tmp, file);
  return file;
}

export function detectHandoffCycle(chain, targetJobId) {
  const seen = Array.isArray(chain) ? chain : [];
  const index = seen.indexOf(targetJobId);
  return index === -1
    ? { hasCycle: false, path: [] }
    : { hasCycle: true, path: [...seen.slice(index), targetJobId] };
}

function resultTextOf(job) {
  const file = job?.result_file;
  if (file && fs.existsSync(file)) {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      /* fall through to inline output */
    }
  }
  return typeof job?.output === 'string' ? job.output : '';
}

function pickLines(text, matcher, stripPrefix = true) {
  const lines = String(text || '').split(/\r?\n/);
  const out = [];
  for (const raw of lines) {
    if (matcher.test(raw)) {
      out.push((stripPrefix ? raw.replace(matcher, '') : raw).trim());
      if (out.length >= MAX_ITEMS) break;
    }
  }
  return out;
}

export function extractHandoffFields(job, resultText = '') {
  const goalSource = job?.prompt || job?.prompt_preview || job?.task || '';
  const goal = String(goalSource).split(/\r?\n/)[0].trim().slice(0, 200) || '(untitled)';
  const done = pickLines(resultText, DONE_RE);
  const todo = pickLines(resultText, TODO_RE);
  const evidence = pickLines(resultText, EVIDENCE_RE, false);
  const next = todo[0] || (job?.status === 'done' ? '复核交付结果并集成' : '继续执行并补齐证据');
  return { goal, done, todo, evidence, next };
}

export function buildHandoffNote({ job, resultText, to = '', from = '', note = '', chain = [] }) {
  const fields = extractHandoffFields(job, resultText);
  return {
    schema: HANDOFF_SCHEMA,
    job_id: job.id,
    from: from || job.flow_id || '',
    to,
    status: job.status || 'unknown',
    ...fields,
    ...(note ? { note: excerpt(note, 1000).text } : {}),
    chain: [...(Array.isArray(chain) ? chain : []), job.id],
    created_at: new Date().toISOString(),
  };
}

export function formatHandoffNote(note) {
  const rows = [
    `[acw-handoff ${note.job_id}${note.to ? ` -> ${note.to}` : ''}]`,
    `Goal: ${note.goal}`,
    `Done: ${note.done.length ? note.done.join('; ') : '(none recorded)'}`,
    `Todo: ${note.todo.length ? note.todo.join('; ') : '(none recorded)'}`,
    `Evidence: ${note.evidence.length ? note.evidence.join('; ') : '(none recorded)'}`,
    `Next: ${note.next}`,
  ];
  if (note.note) rows.push(`Note: ${note.note}`);
  return rows.join('\n') + '\n';
}

export function cmdFlowHandoff(opts) {
  const jobId = opts._[1] || '';
  if (!jobId) die('`flow handoff` requires a <job-id>');
  const { job, root } = resolveJob(jobId);
  let prevChain = [];
  if (opts.from) {
    prevChain = handoffChainOf(opts.from, root);
    if (!prevChain.length) prevChain = readHandoff(opts.from, root)?.chain || [];
  }
  const cycle = detectHandoffCycle(prevChain, jobId);
  if (cycle.hasCycle) {
    die(`handoff cycle detected: ${cycle.path.join(' -> ')}`);
  }
  const hasPrompt =
    opts.prompt !== undefined || opts.promptFile !== undefined || Boolean(opts.stdin);
  const noteText =
    opts.note !== undefined ? String(opts.note) : hasPrompt ? readTaskPrompt(opts) : '';
  const built = buildHandoffNote({
    job,
    resultText: resultTextOf(job),
    to: opts.to || '',
    from: opts.from || '',
    note: noteText,
    chain: prevChain,
  });
  const file = writeHandoff(built, root);
  recordHandoffEvent(built, root);
  if (opts.json) {
    process.stdout.write(JSON.stringify({ ...built, file }, null, 2) + '\n');
    return;
  }
  process.stdout.write(formatHandoffNote(built));
}
