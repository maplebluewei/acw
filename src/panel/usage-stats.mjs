import fs from 'node:fs';
import path from 'node:path';
import { acwHomeDir, BUILTIN_CONFIG } from '../config.mjs';
import { loadTrajectoryJobs } from '../job-store.mjs';
import {
  MAX_EVENTS_PER_JOB,
  MAX_TOP,
  MAX_SESSION_LIST,
  add,
  addLast,
  addHostModelUsage,
  addTokenBuckets,
  approxTokens,
  buildDaily,
  buildHostModelUsage,
  buildHeatmap,
  buildTimingBreakdown,
  buildTimeline,
  buildTokenBreakdown,
  cacheHitRateOf,
  collectSkillNames,
  emptySampling,
  eventTime,
  inferTargetFromId,
  parseDayBound,
  pickNumber,
  projectName,
  readJobPrompt,
  sampleKiroBreakdown,
  sessionCostCny,
  sessionTokenParts,
  skillNameFromTool,
  firstShellCommand,
  kiroToolName,
  tokenTotalOf,
  topEntries,
  topEntriesWithLast,
} from './usage-stats-helpers.mjs';

/**
 * Usage statistics for the panel dashboard. Aggregates session-level data from
 * every `*.events.jsonl` under `~/.acw/trajectories/` across host dialects:
 * - claude / cursor: system / assistant / result (result usage is final tally)
 * - codex: thread.started / item.* / turn.completed (usage per turn)
 * - grok: tool_call / usage / end (usage snapshots + final end usage)
 * - kiro: ACP sessionUpdate (tool_call_update + contextUsage)
 * - dsh: tool_call / tool_result
 * - agy: step_update with tool activity
 */

export function resolveAcwHome(homeOverride) {
  if (homeOverride) {
    // ctx.home is a user home; acw state lives under <home>/.acw.
    return homeOverride.endsWith('/.acw') ? homeOverride : path.join(homeOverride, '.acw');
  }
  return acwHomeDir();
}

export function trajectoryRoot(homeOverride) {
  return path.join(resolveAcwHome(homeOverride), 'trajectories');
}

function listTrajectoryDirs(homeOverride) {
  const root = trajectoryRoot(homeOverride);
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

function forEachEvent(file, visit) {
  let handle;
  try {
    handle = fs.openSync(file, 'r');
  } catch {
    return;
  }
  try {
    const text = fs.readFileSync(handle, 'utf8');
    const lines = text.split('\n');
    const cap = Math.min(lines.length, MAX_EVENTS_PER_JOB);
    for (let i = 0; i < cap; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event && typeof event === 'object') visit(event);
    }
  } catch {
    /* unreadable or partially-written event stream: keep what we got */
  } finally {
    try {
      fs.closeSync(handle);
    } catch {}
  }
}

// A final result tally replaces assistant-delta accumulation: claude and cursor
// emit usage on both; the result event is authoritative.
function setFinalUsage(session, usage) {
  session.finalUsageSeen = true;
  session.input_tokens = usage.input_tokens;
  session.output_tokens = usage.output_tokens;
  session.cache_read_tokens = usage.cache_read_tokens;
  session.cache_write_tokens = usage.cache_write_tokens || 0;
  if (usage.reasoning_tokens) {
    session.reasoning_tokens = Math.max(session.reasoning_tokens, usage.reasoning_tokens);
  }
}

function newSession(meta) {
  return {
    ...meta,
    events: 0,
    messages: 0,
    model_calls: 0,
    tool_calls: 0,
    errors: 0,
    turns: 0,
    cost_usd: null,
    api_ms: 0,
    last_message: null,
    models: new Set(),
    tools: new Map(),
    skills: new Map(),
    skillLoads: new Set(),
    sampling: emptySampling(),
    commands: new Map(),
    input_tokens: 0,
    output_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    reasoning_tokens: 0,
    duration_ms: 0,
    started_at: meta.started_at || null,
    timestamp_ms: null,
  };
}

function textOfContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((item) => item?.text || '').join(' ');
  return '';
}

function addLoadedSkills(session, values) {
  const before = session.skillLoads.size;
  collectSkillNames(values, session.skillLoads);
  session.sampling.weights.skillInject += (session.skillLoads.size - before) * 300;
}

function handleSystem(session, event) {
  addLoadedSkills(session, event.skills);
  session.sampling.weights.toolDefs += (event.tools || []).length * 10;
}

function handleUser(session, event) {
  const text = textOfContent(event.message?.content);
  const marker = '[acw delegation context]';
  const idx = text.indexOf(marker);
  if (idx < 0) {
    session.sampling.weights.userMessage += approxTokens(text);
    return;
  }
  const end = text.indexOf('\n\n', idx);
  const split = end > idx ? end : text.length;
  session.sampling.weights.systemPrompt += approxTokens(text.slice(idx, split));
  session.sampling.weights.userMessage += approxTokens(text.slice(split));
}

function handleAssistant(session, event) {
  session.messages += 1;
  session.model_calls += 1;
  session.sampling.stages.modelReply += 1;
  const message = event.message || {};
  if (message.model) session.models.add(message.model);
  if (!session.finalUsageSeen) {
    const usage = message.usage || {};
    addTokenBuckets(session, 'input_tokens', usage.input_tokens);
    addTokenBuckets(session, 'output_tokens', usage.output_tokens);
    addTokenBuckets(session, 'cache_read_tokens', usage.cache_read_input_tokens);
    addTokenBuckets(session, 'cache_write_tokens', usage.cache_creation_input_tokens);
    addTokenBuckets(session, 'reasoning_tokens', usage.reasoning_tokens);
  }
  for (const item of message.content || []) {
    if (!item) continue;
    if (item.type === 'text' && !session.last_message && item.text) {
      session.last_message = String(item.text).trim().slice(0, 160);
    }
    if (item.type === 'tool_use') {
      session.tool_calls += 1;
      session.sampling.weights.toolCall += approxTokens(JSON.stringify(item.input || {}));
      add(session.tools, item.name);
      const skill = skillNameFromTool(item.name, item.input);
      if (skill) add(session.skills, skill);
    }
  }
}

function handleResult(session, event) {
  const usage = event.usage || {};
  if (!session.messages) session.messages += 1;
  setFinalUsage(session, {
    input_tokens: pickNumber(usage.input_tokens, usage.inputTokens),
    output_tokens: pickNumber(usage.output_tokens, usage.outputTokens),
    cache_read_tokens: pickNumber(
      usage.cache_read_tokens,
      usage.cacheReadTokens,
      usage.cache_read_input_tokens,
      usage.cached_input_tokens
    ),
    cache_write_tokens: pickNumber(
      usage.cache_write_tokens,
      usage.cacheWriteTokens,
      usage.cache_creation_input_tokens
    ),
    reasoning_tokens: pickNumber(usage.reasoning_tokens, usage.reasoningTokens),
  });
  if (Number.isFinite(event.duration_ms)) {
    session.duration_ms = Math.max(session.duration_ms, event.duration_ms);
  }
  if (Number.isFinite(event.duration_api_ms)) {
    session.api_ms = Math.max(session.api_ms, event.duration_api_ms);
  }
  if (Number.isFinite(event.num_turns)) session.turns = Math.max(session.turns, event.num_turns);
  if (Number.isFinite(event.total_cost_usd)) session.cost_usd = event.total_cost_usd;
  if (typeof event.result === 'string' && event.result.trim()) {
    session.last_message = event.result.trim().slice(0, 160);
  }
}

function handleTurnCompleted(session, event) {
  const usage = event.usage || {};
  addTokenBuckets(session, 'input_tokens', usage.input_tokens);
  addTokenBuckets(session, 'output_tokens', usage.output_tokens);
  addTokenBuckets(session, 'cache_read_tokens', usage.cached_input_tokens);
  session.messages += 1;
  session.model_calls += 1;
}

function handleUsage(session, event) {
  const u = event.usage || {};
  const peak = session.usagePeak || {};
  session.usagePeak = {
    input_tokens: Math.max(peak.input_tokens || 0, u.input_tokens || 0),
    output_tokens: Math.max(peak.output_tokens || 0, u.output_tokens || 0),
    cache_read_tokens: Math.max(peak.cache_read_tokens || 0, u.cache_read_input_tokens || 0),
    reasoning_tokens: Math.max(peak.reasoning_tokens || 0, u.reasoning_tokens || 0),
  };
  session.model_calls += 1;
}

function handleEnd(session, event) {
  session.usageEnd = event.usage || null;
  session.duration_ms = Math.max(session.duration_ms, event.duration_ms || 0);
}

function handleToolCall(session, event) {
  session.tool_calls += 1;
  session.sampling.weights.toolCall += approxTokens(
    JSON.stringify(event.input || event.rawInput || {})
  );
  session.sampling.stages.toolExec += 1;
  session.sampling.stages.toolReply += 1;
  const name = event.toolName || event.title;
  add(session.tools, name);
  const skill = skillNameFromTool(name, event.input || event.rawInput);
  if (skill) add(session.skills, skill);
}

function handleAvailableCommands(session, event) {
  addLoadedSkills(session, event.commands);
}

function handleItemStarted(session, event) {
  const item = event.item || {};
  if (item.type === 'command_execution') {
    add(session.commands, firstShellCommand(item.command));
    session.tool_calls += 1;
    return;
  }
  if (item.type === 'mcp_tool_call' || item.type === 'web_search') {
    session.tool_calls += 1;
    session.sampling.stages.toolExec += 1;
    add(session.tools, item.tool || item.type);
  }
}

function handleKiroCommands(update, session) {
  const skills = (update.availableCommands || [])
    .filter((cmd) => cmd?._meta?.kiro?.type === 'skill')
    .map((cmd) => cmd.name || cmd._meta.kiro.originalName);
  addLoadedSkills(session, skills);
  sampleKiroBreakdown(update, session.sampling);
}

function handleKiroUpdate(session, event) {
  const update = event.data?.update || {};
  const kind = update.sessionUpdate;
  if (kind === 'tool_call_update') {
    session.tool_calls += 1;
    session.sampling.stages.toolReply += 1;
    add(session.tools, kiroToolName(update));
    return;
  }
  if (kind === 'tool_call') session.sampling.stages.toolExec += 1;
  if (kind === 'available_commands_update') handleKiroCommands(update, session);
  if (kind === 'session_info_update') sampleKiroBreakdown(update, session.sampling);
  if (kind === 'agent_message_chunk') {
    if (!session.messages) session.messages += 1;
  } else if (kind === 'user_message_chunk') {
    session.messages += 1;
  }
  if (Number.isFinite(event.timestamp_ms)) session.timestamp_ms = event.timestamp_ms;
}

function handleStepUpdate(session, event) {
  const step = event.step_update || event;
  const name = step.tool_name || step.toolName;
  if (name) {
    add(session.tools, name);
    session.tool_calls += 1;
    session.sampling.stages.toolExec += 1;
    const skill = skillNameFromTool(name, step.input || step.rawInput);
    if (skill) add(session.skills, skill);
  }
}

const EVENT_HANDLERS = {
  system: handleSystem,
  user: handleUser,
  available_commands: handleAvailableCommands,
  assistant: handleAssistant,
  result: handleResult,
  'turn.completed': handleTurnCompleted,
  usage: handleUsage,
  end: handleEnd,
  tool_call: handleToolCall,
  'item.started': handleItemStarted,
  sessionUpdate: handleKiroUpdate,
  step_update: handleStepUpdate,
  error: (session) => {
    session.errors += 1;
  },
  tool_result: (session, event) => {
    if (event.isError || event.is_error || event.error) session.errors += 1;
  },
  'tool/result': (session, event) => {
    if (event.isError || event.is_error || event.error) session.errors += 1;
  },
  runFinished: (session, event) => {
    const payload = event.data?.payload || {};
    session.duration_ms = Math.max(
      session.duration_ms,
      payload.durationMs || payload.totalDurationMs || 0
    );
  },
  runStarted: (session, event) => {
    if (!session.models.size && event.data?.payload?.model) {
      session.models.add(event.data.payload.model);
    }
  },
};

function resolveGrokUsage(session) {
  if (session.usageEnd) {
    const u = session.usageEnd;
    addTokenBuckets(session, 'input_tokens', u.input_tokens);
    addTokenBuckets(session, 'output_tokens', u.output_tokens);
    addTokenBuckets(session, 'cache_read_tokens', u.cache_read_input_tokens);
    addTokenBuckets(session, 'reasoning_tokens', u.reasoning_tokens);
  } else if (session.usagePeak) {
    addTokenBuckets(session, 'input_tokens', session.usagePeak.input_tokens);
    addTokenBuckets(session, 'output_tokens', session.usagePeak.output_tokens);
    addTokenBuckets(session, 'cache_read_tokens', session.usagePeak.cache_read_tokens);
    addTokenBuckets(session, 'reasoning_tokens', session.usagePeak.reasoning_tokens);
  }
  delete session.usageEnd;
  delete session.usagePeak;
  session.models = [...session.models].filter(Boolean);
}

function extractSession(jobFile, meta) {
  const session = newSession(meta);
  forEachEvent(jobFile, (event) => {
    session.events += 1;
    const handler = EVENT_HANDLERS[event.type];
    if (handler) handler(session, event);
  });
  resolveGrokUsage(session);
  return session;
}

function jobFileList(homeOverride) {
  const files = [];
  for (const dir of listTrajectoryDirs(homeOverride)) {
    const project = path.basename(dir);
    for (const job of loadTrajectoryJobs(dir)) {
      if (!job?.events_file || !fs.existsSync(job.events_file)) continue;
      files.push({
        file: job.events_file,
        target: job.target || inferTargetFromId(job.id),
        model: job.model || job.effective_model || null,
        project: projectName(job.cwd) || project,
        title: readJobPrompt(job.spec_file),
        status: job.status || null,
        started_at: job.started_at || null,
        finished_at: job.finished_at || null,
        duration_ms:
          job.started_at && job.finished_at
            ? Math.max(0, Date.parse(job.finished_at) - Date.parse(job.started_at))
            : 0,
      });
    }
  }
  return files;
}

function emptyStats(from, to) {
  return {
    ok: true,
    sessions: 0,
    events: 0,
    messages: 0,
    model_calls: 0,
    tool_calls: 0,
    errors: 0,
    turns: 0,
    tokens: { input: 0, output: 0, cache_read: 0, cache_write: 0, reasoning: 0, total: 0 },
    cost_cny: 0,
    priced_sessions: 0,
    cache_hit_rate: 0,
    duration_ms: 0,
    api_ms: 0,
    output_speed_tok_s: 0,
    token_breakdown: [],
    timing_breakdown: [],
    timeline: [],
    heatmap: null,
    daily: [],
    usage_7d: [],
    session_list: [],
    projects: [],
    skills: [],
    by_target: [],
    by_model: [],
    host_models: [],
    top_tools: [],
    top_commands: [],
    range: { from: from || null, to: to || null },
    scan_ms: 0,
    updated_at: new Date().toISOString(),
  };
}

function emptyContext() {
  return {
    maps: {
      targetTokens: new Map(),
      modelTokens: new Map(),
      projectTokens: new Map(),
      projectSessions: new Map(),
      targetDuration: new Map(),
      targetSessions: new Map(),
      toolLast: new Map(),
      commandLast: new Map(),
      skillLast: new Map(),
      hostModels: new Map(),
    },
    samples: [],
    sessionList: [],
    totals: emptySampling(),
  };
}

function accumulateSampling(ctx, session) {
  const total = ctx.totals;
  for (const key of Object.keys(total.weights)) {
    total.weights[key] += session.sampling.weights[key] || 0;
  }
  for (const key of Object.keys(total.stages)) {
    total.stages[key] += session.sampling.stages[key] || 0;
  }
  total.stages.modelWait += session.model_calls;
  total.stages.modelThink += session.reasoning_tokens > 0 ? session.model_calls : 0;
  total.stages.modelReply += session.messages;
  total.stages.other += session.errors;
}

function accumulateSession(stats, ctx, meta, session) {
  const total = tokenTotalOf(session);
  const duration = Math.max(session.duration_ms, meta.duration_ms || 0);
  const time = eventTime(session, meta);
  const model = meta.model || session.models[0] || null;
  const costCny = sessionCostCny(session, model);
  const lastAt = meta.finished_at || meta.started_at || null;
  const turns = session.turns || session.messages;
  const m = ctx.maps;

  stats.sessions += 1;
  stats.events += session.events;
  stats.messages += session.messages;
  stats.model_calls += session.model_calls;
  stats.tool_calls += session.tool_calls;
  stats.errors += session.errors;
  stats.turns += turns;
  stats.duration_ms += duration;
  stats.api_ms += session.api_ms;
  stats.cost_cny += costCny;
  stats.priced_sessions += 1;
  stats.tokens.input += session.input_tokens;
  stats.tokens.output += session.output_tokens;
  stats.tokens.cache_read += session.cache_read_tokens;
  stats.tokens.cache_write += session.cache_write_tokens;
  stats.tokens.reasoning += session.reasoning_tokens;
  stats.tokens.total += total;

  add(m.targetTokens, meta.target, total);
  add(m.targetDuration, meta.target, duration);
  add(m.targetSessions, meta.target, 1);
  add(m.projectTokens, meta.project, total);
  add(m.projectSessions, meta.project, 1);
  if (model) add(m.modelTokens, model, total);
  for (const [name, count] of session.tools) addLast(m.toolLast, name, count, lastAt);
  for (const [name, count] of session.commands) addLast(m.commandLast, name, count, lastAt);
  for (const [name, count] of session.skills) addLast(m.skillLast, name, count, lastAt);
  for (const skill of session.skillLoads) addLast(m.skillLast, skill, 1, lastAt);
  addHostModelUsage(m.hostModels, meta.target, model, total, lastAt);
  accumulateSampling(ctx, session);
  ctx.samples.push({ time, tokens: total, tool_calls: session.tool_calls, cost_cny: costCny });
  ctx.sessionList.push({
    id: meta.file,
    title: meta.title || meta.project || meta.target,
    target: meta.target,
    project: meta.project,
    model,
    status: meta.status,
    started_at: meta.started_at,
    last_at: lastAt,
    turns,
    tokens: total,
    cost_cny: costCny,
    tool_calls: session.tool_calls,
    duration_ms: duration,
    last_message: session.last_message || '',
    cache_hit_rate: cacheHitRateOf(session),
    token_parts: sessionTokenParts(session),
  });
}

function finalizeStats(stats, ctx) {
  const m = ctx.maps;
  const cacheTotal = stats.tokens.cache_read + stats.tokens.input + stats.tokens.cache_write;
  stats.cost_cny = Math.round(stats.cost_cny * 100) / 100;
  stats.cache_hit_rate = cacheTotal ? stats.tokens.cache_read / cacheTotal : 0;
  stats.session_list = ctx.sessionList
    .sort((a, b) => Date.parse(b.started_at || 0) - Date.parse(a.started_at || 0))
    .slice(0, MAX_SESSION_LIST);

  const timeline = [];
  const addTimeline = buildTimeline(ctx.samples, timeline);
  for (const s of ctx.samples) addTimeline(s.time, s.tokens, s.tool_calls);
  stats.timeline = timeline.map(({ label, tokens, tool_calls }) => ({ label, tokens, tool_calls }));
  stats.heatmap = buildHeatmap(ctx.samples);
  stats.daily = buildDaily(ctx.samples);
  stats.usage_7d = stats.daily.slice(-7);
  stats.token_breakdown = buildTokenBreakdown(stats.tokens, ctx.totals.weights);
  stats.timing_breakdown = buildTimingBreakdown(stats.duration_ms, stats.api_ms, ctx.totals.stages);
  stats.output_speed_tok_s = stats.duration_ms
    ? Math.round((stats.tokens.output / stats.duration_ms) * 1000)
    : 0;
  stats.projects = topEntries(m.projectTokens, MAX_TOP).map((entry) => ({
    name: entry.name,
    tokens: entry.count,
    sessions: m.projectSessions.get(entry.name) || 0,
    share: stats.tokens.total ? entry.count / stats.tokens.total : 0,
  }));
  stats.by_target = topEntries(m.targetTokens, MAX_TOP).map((entry) => ({
    target: entry.name,
    tokens: entry.count,
    share: stats.tokens.total ? entry.count / stats.tokens.total : 0,
  }));
  stats.by_model = topEntries(m.modelTokens, MAX_TOP).map((entry) => ({
    model: entry.name,
    tokens: entry.count,
    share: stats.tokens.total ? entry.count / stats.tokens.total : 0,
  }));
  stats.host_models = buildHostModelUsage(m.hostModels, Object.keys(BUILTIN_CONFIG.defaults));
  stats.skills = topEntriesWithLast(m.skillLast, MAX_TOP);
  stats.top_tools = topEntriesWithLast(m.toolLast, MAX_TOP);
  stats.top_commands = topEntriesWithLast(m.commandLast, MAX_TOP);
}

export function usageStats({ home, from, to } = {}) {
  const startedAt = Date.now();
  const fromBound = parseDayBound(from);
  const toBound = parseDayBound(to);
  const stats = emptyStats(fromBound?.key, toBound?.key);
  const ctx = emptyContext();

  for (const meta of jobFileList(home)) {
    let session;
    try {
      session = extractSession(meta.file, meta);
    } catch {
      continue;
    }
    const time = eventTime(session, meta);
    if (fromBound && time < fromBound.start) continue;
    if (toBound && time > toBound.end) continue;
    accumulateSession(stats, ctx, meta, session);
  }
  finalizeStats(stats, ctx);
  stats.scan_ms = Date.now() - startedAt;
  return stats;
}
