import fs from 'node:fs';

export const MAX_TOP = 10;
export const MAX_EVENTS_PER_JOB = 20000;
export const TIMELINE_BUCKETS = 12;
export const HEATMAP_DAYS = 7;
export const HEATMAP_SLOTS = 12;
export const CALENDAR_DAYS = 63;
export const MAX_SESSION_LIST = 60;
export const USD_TO_CNY = 7.2;

// Used only when the host does not report an actual cost (claude result events
// include total_cost_usd). Prices are USD per 1M tokens from public list rates.
const FALLBACK_PRICING = [
  { match: /opus/i, input: 15, output: 75, cacheRead: 1.5, cacheWrite: 18.75 },
  { match: /sonnet/i, input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  { match: /haiku/i, input: 0.8, output: 4, cacheRead: 0.08, cacheWrite: 1 },
  { match: /gpt-6|gpt-5|codex/i, input: 2.5, output: 10, cacheRead: 0.25, cacheWrite: 0 },
  { match: /deepseek|dsh/i, input: 0.28, output: 0.42, cacheRead: 0.028, cacheWrite: 0 },
  { match: /grok/i, input: 2, output: 8, cacheRead: 0.5, cacheWrite: 0 },
  { match: /gemini/i, input: 1.25, output: 5, cacheRead: 0.31, cacheWrite: 0 },
  { match: /.*/, input: 1, output: 4, cacheRead: 0.1, cacheWrite: 0 },
];

export function add(map, key, value = 1) {
  if (!key) return;
  map.set(key, (map.get(key) || 0) + value);
}

export function addLast(map, key, count, lastAt) {
  if (!key) return;
  const prev = map.get(key) || { count: 0, last_at: null };
  const latest = lastAt && (!prev.last_at || lastAt > prev.last_at) ? lastAt : prev.last_at;
  map.set(key, { count: prev.count + count, last_at: latest });
}

export function addTokenBuckets(session, kind, value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return;
  session[kind] = (session[kind] || 0) + n;
}

export function pickNumber(...values) {
  for (const v of values) {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return 0;
}

export function topEntries(map, limit = MAX_TOP) {
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

export function topEntriesWithLast(map, limit = MAX_TOP) {
  return [...map.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, limit)
    .map(([name, entry]) => ({ name, count: entry.count, last_at: entry.last_at }));
}

export function firstShellCommand(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  // Strip the "/bin/zsh -lc '...'" wrapper codex commonly uses.
  const quoted = /^["'](.*)["']$/s.exec(text);
  let inner = quoted ? quoted[1] : text;
  const shellPrefix = /^(?:\/bin\/)?(?:zsh|bash|sh)\s+-lc\s+/i;
  if (shellPrefix.test(inner)) inner = inner.replace(shellPrefix, '');
  const quotedInner = /^["'](.*)["']$/s.exec(inner);
  if (quotedInner) inner = quotedInner[1];
  const first = inner.split(/[|;&\s]+/).filter(Boolean)[0] || 'shell';
  return first.length > 40 ? first.slice(0, 40) : first;
}

export function kiroToolName(update) {
  const id = String(update.toolCallId || '');
  if (id.includes('_call_')) return id.split('_call_')[0];
  const raw = update.rawInput || {};
  if (raw.command) return 'run_command';
  if (raw.path || raw.file_path) return update.title || 'file';
  if (raw.query || raw.url) return update.title || 'fetch';
  return update.title || 'tool';
}

export function skillNameFromTool(name, input) {
  const label = String(name || '');
  if (/skill/i.test(label)) {
    if (input && typeof input === 'object') {
      return String(input.skill || input.name || input.skill_name || label);
    }
    return label;
  }
  return null;
}

export function projectName(cwd) {
  const text = String(cwd || '')
    .trim()
    .replace(/\/+$/, '');
  if (!text) return null;
  const base = pathBasename(text);
  return base || null;
}

function pathBasename(text) {
  const parts = text.split('/');
  return parts[parts.length - 1] || null;
}

export function inferTargetFromId(id) {
  return String(id || '').split('-')[0] || 'job';
}

export function readJobPrompt(specFile) {
  if (!specFile || !fs.existsSync(specFile)) return null;
  try {
    const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
    const text = String(spec.prompt || '').trim();
    return text ? text.slice(0, 80) : null;
  } catch {
    return null;
  }
}

export function eventTime(session, meta) {
  if (session.timestamp_ms) return session.timestamp_ms;
  if (meta.started_at) return Date.parse(meta.started_at);
  return Date.now();
}

export function tokenTotalOf(session) {
  return (
    session.input_tokens +
    session.output_tokens +
    session.cache_read_tokens +
    session.cache_write_tokens +
    session.reasoning_tokens
  );
}

export function cacheHitRateOf(session) {
  const read = session.cache_read_tokens || 0;
  const total = read + (session.input_tokens || 0) + (session.cache_write_tokens || 0);
  return total ? read / total : 0;
}

export function estimateCostUsd(model, session) {
  const rate = FALLBACK_PRICING.find((p) => p.match.test(String(model || '')));
  const million = 1e6;
  return (
    (session.input_tokens * rate.input +
      session.output_tokens * rate.output +
      session.cache_read_tokens * rate.cacheRead +
      session.cache_write_tokens * rate.cacheWrite) /
    million
  );
}

export function sessionCostCny(session, model) {
  const usd = Number.isFinite(session.cost_usd)
    ? session.cost_usd
    : estimateCostUsd(model, session);
  return Math.round(usd * USD_TO_CNY * 10000) / 10000;
}

export function dateKey(ms) {
  const d = new Date(ms);
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${month}-${day}`;
}

export function parseDayBound(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value || ''));
  if (!match) return null;
  const start = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])).getTime();
  if (!Number.isFinite(start)) return null;
  return { start, end: start + 86400000 - 1, key: dateKey(start) };
}

export function makeBreakdown(entries, total) {
  return entries.map(({ label, value, detail, color }) => ({
    label,
    value,
    share: total ? value / total : 0,
    detail: detail || '',
    color,
  }));
}

export function buildHeatmap(samples) {
  const cells = Array.from({ length: HEATMAP_DAYS * HEATMAP_SLOTS }, () => 0);
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  for (const { time } of samples) {
    const date = new Date(time);
    const dayStart = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
    const dayDiff = Math.floor((todayStart - dayStart) / 86400000);
    if (dayDiff < 0 || dayDiff >= HEATMAP_DAYS) continue;
    const slot = Math.floor(date.getHours() / 2);
    cells[(HEATMAP_DAYS - 1 - dayDiff) * HEATMAP_SLOTS + slot] += 1;
  }
  return { days: HEATMAP_DAYS, slots: HEATMAP_SLOTS, cells };
}

export function buildTimeline(samples, timeline) {
  const times = samples.map((s) => s.time).filter(Number.isFinite);
  const end = times.length ? Math.max(...times) : Date.now();
  const width = 3600000; // 1 hour per bucket
  const start = end - (TIMELINE_BUCKETS - 1) * width;
  for (let i = 0; i < TIMELINE_BUCKETS; i += 1) {
    const from = start + i * width;
    timeline.push({
      label: `${String(new Date(from).getHours()).padStart(2, '0')}:00`,
      tokens: 0,
      tool_calls: 0,
      from,
      to: from + width,
    });
  }
  return (time, tokens, toolCalls) => {
    const idx = Math.floor((time - start) / width);
    if (idx >= 0 && idx < timeline.length) {
      timeline[idx].tokens += tokens;
      timeline[idx].tool_calls += toolCalls;
    }
  };
}

export function buildDaily(samples) {
  const map = new Map();
  for (const s of samples) {
    const key = dateKey(s.time);
    const entry = map.get(key) || {
      date: key,
      sessions: 0,
      tokens: 0,
      cost_cny: 0,
      tool_calls: 0,
    };
    entry.sessions += 1;
    entry.tokens += s.tokens;
    entry.cost_cny += s.cost_cny;
    entry.tool_calls += s.tool_calls;
    map.set(key, entry);
  }
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const out = [];
  for (let i = CALENDAR_DAYS - 1; i >= 0; i -= 1) {
    const key = dateKey(todayStart - i * 86400000);
    out.push(map.get(key) || { date: key, sessions: 0, tokens: 0, cost_cny: 0, tool_calls: 0 });
  }
  return out;
}

export function sessionTokenParts(session) {
  return [
    { label: '缓存注入', value: session.cache_read_tokens, color: '#4fe3d0' },
    { label: '输入上下文', value: session.input_tokens, color: '#6b8cff' },
    { label: '模型思考', value: session.reasoning_tokens, color: '#b18cff' },
    { label: '模型输出', value: session.output_tokens, color: '#4ade9c' },
    { label: '缓存写入', value: session.cache_write_tokens, color: '#ffc46b' },
  ];
}

// Grow-from-real-events sampling for the Context Insights token/timing cards.
// Weights only split observed input_tokens / duration_ms; totals stay exact.
export const TOKEN_SLICE_COLORS = {
  systemPrompt: '#b18cff',
  toolDefs: '#ffc46b',
  userMessage: '#4ade9c',
  skillInject: '#ff9f6b',
  modelThink: '#a78bfa',
  injected: '#4fe3d0',
  toolCall: '#6b8cff',
  modelReply: '#f472b6',
};

export const TIMING_SLICE_COLORS = {
  modelWait: '#6b8cff',
  modelThink: '#b18cff',
  modelReply: '#f472b6',
  toolExec: '#4ade9c',
  toolReply: '#4fe3d0',
  other: '#ffc46b',
};

export function approxTokens(text) {
  return Math.ceil(String(text || '').length / 4);
}

export function emptySampling() {
  return {
    weights: {
      systemPrompt: 0,
      toolDefs: 0,
      userMessage: 0,
      skillInject: 0,
      toolCall: 0,
    },
    stages: {
      modelWait: 0,
      modelThink: 0,
      modelReply: 0,
      toolExec: 0,
      toolReply: 0,
      other: 0,
    },
    contextPeak: 0,
  };
}

function isSkillCommand(name) {
  return /^acw[-:]|skill/i.test(String(name || ''));
}

export function collectSkillNames(values, target) {
  for (const value of values || []) {
    const name =
      typeof value === 'string'
        ? value
        : value?.name || value?._meta?.kiro?.originalName || value?.skill;
    if (name && isSkillCommand(name)) target.add(name);
  }
}

export function sampleKiroBreakdown(update, sampling) {
  const breakdown = update?._meta?.kiro?.breakdown || {};
  const w = sampling.weights;
  const contextFiles = breakdown.contextFiles || {};
  const files = contextFiles.items || [];
  const skillTokens = files.reduce(
    (sum, item) => (/\/skills?\//i.test(String(item?.name || '')) ? sum + (item.tokens || 0) : sum),
    0
  );
  w.systemPrompt = Math.max(
    w.systemPrompt,
    contextFiles.tokens - skillTokens + (breakdown.memory?.tokens || 0)
  );
  w.toolDefs = Math.max(w.toolDefs, breakdown.tools?.tokens || 0);
  w.userMessage = Math.max(w.userMessage, breakdown.yourPrompts?.tokens || 0);
  w.skillInject = Math.max(w.skillInject, skillTokens);
  const peak =
    (breakdownContextTotal(breakdown) || 0) +
    (breakdown.kiroResponses?.tokens || 0) +
    (breakdown.yourPrompts?.tokens || 0);
  sampling.contextPeak = Math.max(sampling.contextPeak, peak);
}

function breakdownContextTotal(breakdown) {
  return (
    (breakdown.contextFiles?.tokens || 0) +
    (breakdown.tools?.tokens || 0) +
    (breakdown.memory?.tokens || 0) +
    (breakdown.sessionFiles?.tokens || 0)
  );
}

export function distribute(total, items) {
  const sum = items.reduce((acc, item) => acc + Math.max(0, item.weight), 0);
  if (!total || sum <= 0) return items.map(() => 0);
  const values = items.map((item) => (total * Math.max(0, item.weight)) / sum);
  const assigned = Math.round(values.reduce((a, v) => a + v, 0));
  if (values.length && assigned !== total) {
    const idx = values.indexOf(Math.max(...values));
    values[idx] += total - assigned;
  }
  return values;
}

export function fmtApproxTokens(n) {
  const v = Number(n) || 0;
  if (v >= 1e9) return `≈${(v / 1e9).toFixed(1)}B`;
  if (v >= 1e6) return `≈${(v / 1e6).toFixed(1)}M`;
  if (v >= 1e3) return `≈${(v / 1e3).toFixed(1)}K`;
  return `≈${Math.round(v)}`;
}

export function fmtDuration(ms) {
  const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (!total) return '0ms';
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h) return `${h}h${m}m${s}s`;
  if (m) return `${m}m${s}s`;
  return `${total}s`;
}

export function buildTokenBreakdown(tokens, weights) {
  const known = (tokens.cache_read || 0) + (tokens.reasoning || 0) + (tokens.output || 0);
  const remainder = Math.max(0, (tokens.total || 0) - known);
  const slices = distribute(remainder, [
    { key: 'systemPrompt', weight: weights.systemPrompt },
    { key: 'toolDefs', weight: weights.toolDefs },
    { key: 'userMessage', weight: weights.userMessage },
    { key: 'skillInject', weight: weights.skillInject },
    { key: 'toolCall', weight: weights.toolCall },
  ]);
  const w = Object.fromEntries(
    slices.map((v, i) => [
      ['systemPrompt', 'toolDefs', 'userMessage', 'skillInject', 'toolCall'][i],
      v,
    ])
  );
  const entries = [
    ['系统提示词', w.systemPrompt, TOKEN_SLICE_COLORS.systemPrompt],
    ['工具定义', w.toolDefs, TOKEN_SLICE_COLORS.toolDefs],
    ['用户消息', w.userMessage, TOKEN_SLICE_COLORS.userMessage],
    ['技能注入', w.skillInject, TOKEN_SLICE_COLORS.skillInject],
    ['模型思考', tokens.reasoning || 0, TOKEN_SLICE_COLORS.modelThink],
    ['注入内容', tokens.cache_read || 0, TOKEN_SLICE_COLORS.injected],
    ['工具调用', w.toolCall, TOKEN_SLICE_COLORS.toolCall],
    ['模型回复', tokens.output || 0, TOKEN_SLICE_COLORS.modelReply],
  ];
  return makeBreakdown(
    entries.map(([label, value, color]) => ({
      label,
      value,
      color,
      detail: fmtApproxTokens(value),
    })),
    tokens.total
  );
}

export function buildTimingBreakdown(durationMs, apiMs, stages) {
  const total = Math.max(0, durationMs || 0);
  const api = Math.min(total, Math.max(0, apiMs || 0));
  const nonApi = total - api;
  const apiValues = distribute(api, [
    { key: 'modelWait', weight: stages.modelWait || 0 },
    { key: 'modelThink', weight: stages.modelThink || 0 },
    { key: 'modelReply', weight: stages.modelReply || 0 },
  ]);
  const nonApiValues = distribute(nonApi, [
    { key: 'toolExec', weight: stages.toolExec || 0 },
    { key: 'toolReply', weight: stages.toolReply || 0 },
    { key: 'other', weight: stages.other || 0 },
  ]);
  const values = {
    modelWait: apiValues[0],
    modelThink: apiValues[1],
    modelReply: apiValues[2],
    toolExec: nonApiValues[0],
    toolReply: nonApiValues[1],
    other: nonApiValues[2],
  };
  const entries = [
    ['模型等待', values.modelWait, stages.modelWait, TIMING_SLICE_COLORS.modelWait],
    ['模型思考', values.modelThink, stages.modelThink, TIMING_SLICE_COLORS.modelThink],
    ['模型回复', values.modelReply, stages.modelReply, TIMING_SLICE_COLORS.modelReply],
    ['工具执行', values.toolExec, stages.toolExec, TIMING_SLICE_COLORS.toolExec],
    ['工具回复', values.toolReply, stages.toolReply, TIMING_SLICE_COLORS.toolReply],
    ['其他开销', values.other, stages.other, TIMING_SLICE_COLORS.other],
  ];
  return makeBreakdown(
    entries.map(([label, value, count, color]) => ({
      label,
      value,
      color,
      detail: `${fmtDuration(value)} · ${Math.round(count || 0)}次`,
    })),
    total
  );
}

// Track how often each host ran each model. The "\0" separator keeps target ids
// and model ids in a single flat map key without risking collisions.
export function addHostModelUsage(map, target, model, tokens, lastAt) {
  const host = target || 'unknown';
  const name = model || '未记录';
  const key = `${host}\u0000${name}`;
  const entry = map.get(key) || {
    target: host,
    model: name,
    sessions: 0,
    tokens: 0,
    last_at: null,
  };
  entry.sessions += 1;
  entry.tokens += tokens;
  if (lastAt && (!entry.last_at || Date.parse(lastAt) > Date.parse(entry.last_at))) {
    entry.last_at = lastAt;
  }
  map.set(key, entry);
}

// Cross-tabulate every known host with the models it actually used. Hosts with
// no session in the selected range stay in the roster with an empty model list.
export function buildHostModelUsage(map, knownHosts = []) {
  const byTarget = new Map();
  for (const host of knownHosts) byTarget.set(host, []);
  for (const entry of map.values()) {
    if (!byTarget.has(entry.target)) byTarget.set(entry.target, []);
    byTarget.get(entry.target).push(entry);
  }
  return [...byTarget.entries()]
    .map(([target, entries]) => {
      const sessions = entries.reduce((sum, x) => sum + x.sessions, 0);
      const tokens = entries.reduce((sum, x) => sum + x.tokens, 0);
      return {
        target,
        sessions,
        tokens,
        models: [...entries]
          .sort(
            (a, b) =>
              b.sessions - a.sessions || b.tokens - a.tokens || a.model.localeCompare(b.model)
          )
          .map((x) => ({
            name: x.model,
            sessions: x.sessions,
            tokens: x.tokens,
            share: tokens ? x.tokens / tokens : 0,
            last_at: x.last_at,
          })),
      };
    })
    .sort(
      (a, b) => b.sessions - a.sessions || b.tokens - a.tokens || a.target.localeCompare(b.target)
    );
}
