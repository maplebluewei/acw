import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const STATS_SOURCE = read('src/panel/ui/stats-view.js');
const SERVER_SOURCE = read('src/panel/server.mjs');
const PANEL_SOURCE = read('src/panel/ui/panel.js');
const CSS_SOURCE = read('src/panel/ui/panel.css');

function sampleDaily() {
  const out = [];
  const now = new Date();
  for (let i = 62; i >= 0; i -= 1) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
    out.push({
      date,
      sessions: i === 0 ? 2 : 0,
      tokens: i === 0 ? 1000 : 0,
      cost_cny: i === 0 ? 0.1 : 0,
      tool_calls: i === 0 ? 3 : 0,
    });
  }
  return out;
}

const SAMPLE = {
  ok: true,
  sessions: 5,
  events: 961,
  messages: 137,
  model_calls: 702,
  tool_calls: 342,
  errors: 3,
  turns: 15,
  tokens: {
    input: 6_630_226,
    output: 76_443,
    cache_read: 7_149_644,
    cache_write: 0,
    reasoning: 20_972,
    total: 13_877_285,
  },
  cost_cny: 1.96,
  priced_sessions: 5,
  cache_hit_rate: 0.9666,
  duration_ms: 5_520_000,
  api_ms: 1_010_000,
  output_speed_tok_s: 14,
  token_breakdown: [
    { label: '系统提示词', value: 98_600, share: 0.007, detail: '≈98.6K', color: '#b18cff' },
    { label: '工具定义', value: 2_200_000, share: 0.159, detail: '≈2.2M', color: '#ffc46b' },
    { label: '用户消息', value: 1_600_000, share: 0.115, detail: '≈1.6M', color: '#4ade9c' },
    { label: '技能注入', value: 1_700_000, share: 0.123, detail: '≈1.7M', color: '#ff9f6b' },
    { label: '模型思考', value: 20_972, share: 0.002, detail: '≈21.0K', color: '#a78bfa' },
    { label: '注入内容', value: 7_149_644, share: 0.515, detail: '≈7.1M', color: '#4fe3d0' },
    { label: '工具调用', value: 250_700, share: 0.018, detail: '≈250.7K', color: '#6b8cff' },
    { label: '模型回复', value: 76_443, share: 0.006, detail: '≈76.4K', color: '#f472b6' },
  ],
  timing_breakdown: [
    {
      label: '模型等待',
      value: 2_170_000,
      share: 0.392,
      detail: '36m10s · 72次',
      color: '#6b8cff',
    },
    {
      label: '模型思考',
      value: 1_950_000,
      share: 0.352,
      detail: '32m30s · 65次',
      color: '#b18cff',
    },
    { label: '模型回复', value: 90_000, share: 0.016, detail: '1m30s · 63次', color: '#f472b6' },
    {
      label: '工具执行',
      value: 1_120_000,
      share: 0.203,
      detail: '18m40s · 790次',
      color: '#4ade9c',
    },
    { label: '工具回复', value: 160_000, share: 0.029, detail: '2m40s · 1296次', color: '#4fe3d0' },
    { label: '其他开销', value: 30_000, share: 0.007, detail: '30s · 10次', color: '#ffc46b' },
  ],
  timeline: [
    { label: '10:00', tokens: 1000, tool_calls: 2 },
    { label: '11:00', tokens: 2000, tool_calls: 4 },
  ],
  heatmap: { days: 7, slots: 12, cells: Array(84).fill(0) },
  daily: sampleDaily(),
  usage_7d: sampleDaily().slice(-7),
  session_list: [
    {
      id: 'claude-1',
      title: '检查未使用的 CSS 样式',
      target: 'dsh',
      project: 'dsh-context',
      model: 'sonnet',
      status: 'done',
      started_at: '2026-12-23T10:00:00.000Z',
      last_at: '2026-12-23T10:05:00.000Z',
      turns: 4,
      tokens: 173_000,
      cost_cny: 1.15,
      tool_calls: 12,
      duration_ms: 300_000,
      last_message: '检查未使用的 CSS 样式',
      cache_hit_rate: 0.96,
      token_parts: [
        { label: '缓存注入', value: 160_000, color: '#2dd4bf' },
        { label: '输入上下文', value: 10_000, color: '#4f8dff' },
      ],
    },
  ],
  projects: [{ name: 'acw', tokens: 13_877_285, sessions: 5, share: 1 }],
  skills: [{ name: 'sth-doc', count: 5, last_at: '2026-12-23T10:00:00.000Z' }],
  by_model: [{ model: 'gpt-6.2-sol', tokens: 11_500_586, share: 0.828 }],
  by_target: [{ target: 'codex', tokens: 11_500_586, share: 0.828 }],
  host_models: [
    {
      target: 'codex',
      sessions: 3,
      tokens: 11_500_586,
      models: [
        {
          name: 'gpt-6.2-sol',
          sessions: 2,
          tokens: 11_000_000,
          share: 0.957,
          last_at: '2026-12-23T10:00:00.000Z',
        },
        {
          name: 'gpt-6.2-carbon',
          sessions: 1,
          tokens: 500_586,
          share: 0.043,
          last_at: '2026-12-22T10:00:00.000Z',
        },
      ],
    },
    {
      target: 'claude',
      sessions: 1,
      tokens: 19_503,
      models: [{ name: 'sonnet', sessions: 1, tokens: 19_503, share: 1, last_at: null }],
    },
    { target: 'kiro', sessions: 0, tokens: 0, models: [] },
  ],
  top_tools: [{ name: 'run_command', count: 408, last_at: '2026-12-23T10:00:00.000Z' }],
  top_commands: [{ name: 'python', count: 228, last_at: '2026-12-23T10:00:00.000Z' }],
  range: { from: null, to: null, preset: 'all' },
  scan_ms: 12,
  updated_at: '2026-12-23T00:00:00.000Z',
  trajectory_root: '~/.acw/trajectories',
};

function stubEl(tag = 'div') {
  const node = {
    tag,
    className: '',
    textContent: '',
    children: [],
    attrs: {},
    title: '',
    style: { setProperty() {} },
    dataset: {},
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    addEventListener() {},
    append(...kids) {
      for (const kid of kids) if (kid) this.children.push(kid);
    },
  };
  return node;
}

function loadStatsView(fetchImpl) {
  const ctx = vm.createContext({
    window: {},
    document: {
      createElement: stubEl,
      createElementNS: (_ns, tag) => stubEl(tag),
    },
    fetch: fetchImpl,
  });
  vm.runInContext(STATS_SOURCE, ctx);
  return ctx.window.AcwStats;
}

function collect(node, acc = []) {
  acc.push(node.className || '', node.textContent || '');
  for (const kid of node.children || []) collect(kid, acc);
  return acc;
}

test('stats view renders the Context Insights layout', () => {
  const AcwStats = loadStatsView(async () => ({ ok: true, json: async () => SAMPLE }));
  const container = stubEl();
  AcwStats.render(container, SAMPLE);
  const all = JSON.stringify(collect(container));
  assert.ok(!all.includes('上下文洞察'), 'no title text');
  assert.ok(!all.includes('插件设置'), 'no settings button');
  for (const title of [
    '今天',
    '近 7 天',
    '近 30 天',
    '全部会话',
    'Token 消耗',
    '预估费用',
    '缓存命中',
    '工具调用',
    '活跃时长',
    '近 7 天用量',
    'Token 统计',
    '耗时统计',
    '活跃度',
    '技能加载',
    '宿主模型使用',
    '输出速度 14 tok/s',
    '系统提示词',
    '工具定义',
    '用户消息',
    '技能注入',
    '模型思考',
    '注入内容',
    '工具调用',
    '模型回复',
    '模型等待',
    '工具回复',
    '工具执行',
    '其他开销',
    '按日筛选',
    'Token 总量',
    '检查未使用的 CSS 样式',
  ]) {
    assert.ok(all.includes(title), `renders ${title}`);
  }
  assert.match(all, /13\.9M/);
  assert.match(all, /1h32m0s/);
  assert.match(all, /51\.5%/);
  assert.match(all, /96\.66%/);
  assert.match(all, /¥1\.96/);
  assert.match(all, /sth-doc/);
  assert.match(all, /gpt-6\.2-sol/);
  assert.match(all, /3 个宿主 · 4 次会话/);
  assert.ok(!all.includes('命令执行'), 'command execution card is gone');
});

test('stats view keeps idle hosts visible with an empty-model note', () => {
  const AcwStats = loadStatsView(async () => ({ ok: true, json: async () => SAMPLE }));
  const container = stubEl();
  AcwStats.render(container, {
    ...SAMPLE,
    host_models: [
      {
        target: 'codex',
        sessions: 2,
        tokens: 1000,
        models: [
          { name: 'gpt-6.2-sol', sessions: 1, tokens: 800, share: 0.8, last_at: null },
          { name: 'gpt-6.2-carbon', sessions: 1, tokens: 200, share: 0.2, last_at: null },
        ],
      },
      { target: 'kiro', sessions: 0, tokens: 0, models: [] },
    ],
  });
  const all = JSON.stringify(collect(container));
  assert.match(all, /2 个宿主 · 2 次会话/);
  assert.match(all, /kiro/);
  assert.match(all, /暂无数据/);
  assert.match(all, /×1/);
});

test('stats view handles empty data and /api/stats failure', async () => {
  const AcwStats = loadStatsView(async () => ({ ok: true, json: async () => SAMPLE }));
  const empty = stubEl();
  AcwStats.render(empty, {
    ...SAMPLE,
    daily: [],
    session_list: [],
    skills: [],
    top_tools: [],
    top_commands: [],
    host_models: [],
  });
  assert.equal(JSON.stringify(collect(empty)).split('暂无数据').length - 1, 3);

  const failing = loadStatsView(async () => {
    throw new Error('boom');
  });
  const container = stubEl();
  container.dataset = {};
  await failing.load(container, true);
  assert.match(JSON.stringify(collect(container)), /统计加载失败：boom/);
});

test('usageStats aggregates costs, cache hit, daily series and session cards', async () => {
  const { usageStats } = await import(path.join(ROOT, 'src/panel/usage-stats.mjs'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-stats-'));
  const traj = path.join(tmp, '.acw', 'trajectories', 'ws-demo');
  fs.mkdirSync(path.join(traj, 'jobs'), { recursive: true });
  const evFile = path.join(traj, 'jobs', 'claude-1.events.jsonl');
  const specFile = path.join(traj, 'jobs', 'claude-1.spec.json');
  fs.writeFileSync(specFile, JSON.stringify({ prompt: '检查未使用的 CSS 样式' }));
  fs.writeFileSync(
    path.join(traj, 'state.json'),
    JSON.stringify({
      jobs: [
        {
          id: 'claude-1',
          target: 'claude',
          model: 'sonnet',
          cwd: '/tmp/ws-demo',
          started_at: '2026-12-23T10:00:00.000Z',
          finished_at: '2026-12-23T10:00:05.000Z',
          spec_file: specFile,
          events_file: evFile,
        },
      ],
    })
  );
  fs.writeFileSync(
    evFile,
    [
      JSON.stringify({
        type: 'assistant',
        message: {
          model: 'claude-sonnet-5',
          usage: {
            input_tokens: 100,
            output_tokens: 5,
            cache_read_input_tokens: 900,
          },
          content: [
            { type: 'tool_use', name: 'Skill', input: { skill: 'sth-doc' } },
            { type: 'tool_use', name: 'Bash', input: { command: 'python -c 1' } },
          ],
        },
      }),
      JSON.stringify({
        type: 'result',
        usage: {
          input_tokens: 100,
          output_tokens: 5,
          cache_read_input_tokens: 900,
          reasoning_tokens: 2,
        },
        duration_ms: 4200,
        duration_api_ms: 4000,
        num_turns: 3,
        total_cost_usd: 0.05,
        result: 'done',
      }),
    ].join('\n') + '\n'
  );
  const stats = usageStats({ home: tmp });
  assert.equal(stats.sessions, 1);
  assert.equal(stats.messages, 1);
  assert.equal(stats.model_calls, 1);
  assert.equal(stats.tool_calls, 2);
  assert.equal(stats.tokens.input, 100, 'result usage only, not double-counted');
  assert.equal(stats.tokens.cache_read, 900);
  assert.equal(stats.tokens.output, 5);
  assert.equal(stats.tokens.reasoning, 2);
  assert.equal(stats.duration_ms, 5000);
  assert.equal(stats.api_ms, 4000);
  assert.equal(stats.turns, 3);
  assert.equal(stats.cost_cny, 0.36, 'uses reported total_cost_usd');
  assert.equal(stats.priced_sessions, 1);
  assert.equal(stats.cache_hit_rate, 0.9);
  assert.equal(stats.token_breakdown.length, 8);
  assert.equal(stats.timing_breakdown.length, 6);
  assert.equal(
    stats.token_breakdown.reduce((sum, item) => sum + item.value, 0),
    stats.tokens.total,
    'token slices conserve total'
  );
  assert.equal(stats.daily.length, 63);
  assert.equal(stats.usage_7d.length, 7);
  assert.equal(stats.session_list.length, 1);
  assert.equal(stats.session_list[0].title, '检查未使用的 CSS 样式');
  assert.equal(stats.session_list[0].last_message, 'done');
  assert.equal(stats.session_list[0].cost_cny, 0.36);
  assert.equal(stats.projects[0].name, 'ws-demo');
  assert.equal(stats.skills[0].name, 'sth-doc');
  assert.ok(stats.skills[0].last_at);
  assert.equal(stats.by_target[0].target, 'claude');
  assert.equal(stats.by_model[0].model, 'sonnet');
  assert.equal(stats.top_tools[0].name, 'Skill');
  const hostUsage = stats.host_models.find((h) => h.target === 'claude');
  assert.equal(hostUsage.sessions, 1);
  assert.equal(hostUsage.models[0].name, 'sonnet');
  assert.equal(hostUsage.models[0].sessions, 1);
  assert.equal(hostUsage.models[0].share, 1);
  assert.ok(hostUsage.models[0].last_at);
  assert.ok(
    stats.host_models.some((h) => h.models.length === 0),
    'hosts with no sessions stay in the roster'
  );
  assert.equal(stats.timeline.length, 12);
  assert.equal(stats.heatmap.cells.length, 84);

  const narrow = usageStats({ home: tmp, from: '2020-01-01', to: '2020-01-02' });
  assert.equal(narrow.sessions, 0, 'filters sessions by day range');
  assert.equal(narrow.session_list.length, 0);
  assert.equal(narrow.host_models.length, stats.host_models.length);
  assert.ok(narrow.host_models.every((h) => h.models.length === 0));
});

test('host model usage sorts by session count descending', async () => {
  const { buildHostModelUsage } = await import('../../src/panel/usage-stats-helpers.mjs');
  const map = new Map([
    [
      'codex:gpt-6.2-sol',
      {
        target: 'codex',
        model: 'gpt-6.2-sol',
        sessions: 2,
        tokens: 9_000_000,
        last_at: '2026-12-26T00:00:00.000Z',
      },
    ],
    [
      'codex:glm-5.4',
      {
        target: 'codex',
        model: 'glm-5.4',
        sessions: 6,
        tokens: 1000,
        last_at: '2026-12-26T00:00:00.000Z',
      },
    ],
    [
      'grok:grok-4.7',
      {
        target: 'grok',
        model: 'grok-4.7',
        sessions: 11,
        tokens: 100,
        last_at: '2026-12-26T00:00:00.000Z',
      },
    ],
  ]);
  const usage = buildHostModelUsage(map, ['codex', 'grok', 'cursor']);
  assert.deepEqual(
    usage.map((h) => h.target),
    ['grok', 'codex', 'cursor']
  );
  assert.deepEqual(
    usage[1].models.map((m) => m.name),
    ['glm-5.4', 'gpt-6.2-sol']
  );
  assert.match(STATS_SOURCE, /\(b\.sessions \|\| 0\) - \(a\.sessions \|\| 0\)/u);
});

test('panel server exposes /api/stats with range filters and new styles', () => {
  assert.match(SERVER_SOURCE, /\/api\/stats/u);
  assert.match(SERVER_SOURCE, /resolveStatsRange/u);
  assert.match(SERVER_SOURCE, /\/stats-view\.js/u);
  assert.match(PANEL_SOURCE, /panel-stats-view/u);
  assert.match(PANEL_SOURCE, /AcwStats\.load/u);
  assert.match(PANEL_SOURCE, /mainGrid\.hidden = statsActive/u);
  assert.match(PANEL_SOURCE, /button\.textContent = statsActive \? '面板' : '大盘'/u);
  assert.match(PANEL_SOURCE, /refreshBtn\.addEventListener\('click', \(\) => void refreshScan/u);
  assert.match(PANEL_SOURCE, /AcwStats\.load\(statsView, true\)/u);
  assert.match(CSS_SOURCE, /panel-refresh-spin/u);
  assert.match(CSS_SOURCE, /\.panel-stats-view\[data-active='true'\]/u);
  assert.match(CSS_SOURCE, /\.panel-stat-kpi-grid/u);
  assert.match(CSS_SOURCE, /\.panel-stat-calendar-grid/u);
  assert.match(CSS_SOURCE, /\.panel-stat-session-grid/u);
  assert.match(CSS_SOURCE, /\.panel-stat-host-model-list/u);
  assert.match(CSS_SOURCE, /\.panel-stats-view \{[\s\S]*?--stat-ink: var\(--ink\)/u);
  assert.match(CSS_SOURCE, /\.panel-stat-sessions-head \{[\s\S]*?justify-content: flex-start/u);
});
