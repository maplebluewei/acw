import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { workspaceTrajectoryDir } from '../../src/config.mjs';
import { progressMonitor } from '../../src/panel/progress-monitor.mjs';
import { clearRepoFamilyCaches } from '../../src/repo-family.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const PROGRESS_SOURCE = read('src/panel/ui/progress-view.js');
const MONITOR_SOURCE = read('src/panel/progress-monitor.mjs');
const PANEL_SOURCE = read('src/panel/ui/panel.js');
const SERVER_SOURCE = read('src/panel/server.mjs');
const CSS_SOURCE = read('src/panel/ui/panel.css');
const HTML_SOURCE = read('src/panel/ui/index.html');

const SAMPLE = {
  ok: true,
  updated_at: '2026-12-23T09:00:00.000Z',
  counts: { normal: 2, swarm: 1, all: 3 },
  modes: {
    all: {
      total: 6,
      done: 3,
      running: 2,
      waiting: 1,
      error: 0,
      progress: 50,
      active_members: 2,
      total_members: 4,
      tokens: {
        input: 41_800,
        output: 14_600,
        cache_read: 127_800,
        cache_write: 0,
        total: 194_500,
      },
      cache_hit_rate: 0.754,
      notice: '16 等待前置，其余已开工',
      segments: [
        { key: 'running', label: '进行中', count: 2, color: '#4f8dff' },
        { key: 'waiting', label: '等待依赖', count: 1, color: '#f29900' },
        { key: 'done', label: '已交付', count: 3, color: '#34a853' },
      ],
    },
    normal: {
      total: 2,
      done: 2,
      running: 0,
      waiting: 0,
      error: 0,
      progress: 100,
      active_members: 0,
      total_members: 2,
      tokens: { input: 1000, output: 500, cache_read: 500, cache_write: 0, total: 2000 },
      cache_hit_rate: 0.25,
      notice: '全部 2 个任务已交付',
      segments: [
        { key: 'running', label: '进行中', count: 0, color: '#4f8dff' },
        { key: 'waiting', label: '等待依赖', count: 0, color: '#f29900' },
        { key: 'done', label: '已交付', count: 2, color: '#34a853' },
      ],
    },
    swarm: {
      total: 1,
      done: 1,
      running: 0,
      waiting: 0,
      error: 0,
      progress: 100,
      active_members: 0,
      total_members: 2,
      tokens: { input: 1000, output: 500, cache_read: 500, cache_write: 0, total: 2000 },
      cache_hit_rate: 0.25,
      notice: '全部 1 个任务已交付',
      segments: [
        { key: 'running', label: '进行中', count: 0, color: '#4f8dff' },
        { key: 'waiting', label: '等待依赖', count: 0, color: '#f29900' },
        { key: 'done', label: '已交付', count: 1, color: '#34a853' },
      ],
    },
  },
};

function stubEl(tag = 'div') {
  return {
    tag,
    className: '',
    textContent: '',
    children: [],
    attrs: {},
    title: '',
    style: { setProperty() {} },
    classList: { add() {} },
    dataset: {},
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    addEventListener() {},
    append(...kids) {
      for (const kid of kids) if (kid) this.children.push(kid);
    },
    querySelector() {
      return stubEl('span');
    },
  };
}

function loadProgressView(apiImpl) {
  const ctx = vm.createContext({
    window: {},
    document: {
      createElement: stubEl,
      createElementNS: (_ns, tag) => stubEl(tag),
    },
    setInterval: () => 1,
    clearInterval: () => {},
  });
  vm.runInContext(PROGRESS_SOURCE, ctx);
  const view = ctx.window.AcwProgress;
  view.load = apiImpl || view.load;
  return view;
}

function collect(node, acc = []) {
  acc.push(node.className || '', node.attrs?.class || '', node.textContent || '');
  for (const kid of node.children || []) collect(kid, acc);
  return acc;
}

function writeJob(dir, job) {
  const eventsFile = path.join(dir, `${job.id}.events.jsonl`);
  const usage = job.usage || { input_tokens: 100, output_tokens: 50, cache_read_input_tokens: 200 };
  fs.writeFileSync(eventsFile, `${JSON.stringify({ type: 'result', usage })}\n`);
  return {
    ...job,
    pid: process.pid,
    cwd: dir,
    events_file: eventsFile,
    started_at: job.started_at || '2026-12-23T09:00:00.000Z',
    finished_at: job.finished_at || '2026-12-23T09:01:00.000Z',
  };
}

test('progress view renders the four KPI cards, ring, bar and notice', () => {
  const view = loadProgressView();
  const container = stubEl();
  view.render(container, SAMPLE);
  const all = JSON.stringify(collect(container));
  for (const text of [
    '任务进度监控',
    '全部 3',
    '普通任务 2',
    '蜂群任务 1',
    '任务进度',
    '3/6',
    '进行中 2 · 等待依赖 1',
    '活跃成员',
    '2/4',
    '2 执行中 · 2 待命',
    '实时 Token',
    '194.5k',
    '输入 41.8k · 输出 14.6k',
    '缓存命中',
    '75.4%',
    '缓存读取 127.8k',
    '进行中 2',
    '等待依赖 1',
    '已交付 3',
    '16 等待前置，其余已开工',
    '50%',
  ]) {
    assert.ok(all.includes(text), `missing ${text}`);
  }
  assert.ok(all.includes('panel-progress-ring'), 'missing donut ring');
  assert.ok(all.includes('panel-progress-track'), 'missing segmented track');
  assert.ok(all.includes('panel-progress-notice'), 'missing notice bar');
});

test('all-delivered notice is hidden and KPI cards stay on one row', () => {
  const view = loadProgressView();
  const container = stubEl();
  const data = JSON.parse(JSON.stringify(SAMPLE));
  data.modes.all.notice = '';
  view.render(container, data);
  const all = JSON.stringify(collect(container));
  assert.ok(!all.includes('panel-progress-notice'), 'all-delivered notice bar should be hidden');
  assert.ok(!all.includes('个任务已交付'), 'no all-delivered text');
  assert.ok(!MONITOR_SOURCE.includes('全部 '), 'aggregator no longer emits all-delivered text');
  assert.match(
    CSS_SOURCE,
    /\.panel-board-card \.panel-progress-kpis \{\s*grid-template-columns: repeat\(4/u
  );
  assert.equal(
    collect(container).filter((s) => s === 'panel-progress-kpi').length,
    4,
    'four KPI cards'
  );
});

test('progressMonitor aggregates normal and swarm tasks from real state', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-progress-home-'));
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-progress-ws-'));
  const saved = process.env.ACW_HOME;
  process.env.ACW_HOME = path.join(home, '.acw');
  clearRepoFamilyCaches();
  try {
    const dir = workspaceTrajectoryDir(ws);
    fs.mkdirSync(dir, { recursive: true });
    const jobs = [
      writeJob(dir, { id: 'claude-1', target: 'claude', status: 'done', pid: 1 }),
      writeJob(dir, { id: 'cursor-2', target: 'cursor', status: 'running', pid: 2 }),
      writeJob(dir, { id: 'flow-1', target: 'flow', status: 'running', pid: 3 }),
      writeJob(dir, {
        id: 'grok-3',
        target: 'grok',
        status: 'done',
        pid: 4,
        flow_id: 'flow-1',
        flow_stage: 's1',
      }),
      writeJob(dir, {
        id: 'kiro-4',
        target: 'kiro',
        status: 'queued',
        pid: 5,
        flow_id: 'flow-1',
        flow_stage: 's2',
      }),
    ];
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ jobs }));
    const result = progressMonitor({ workspace: ws, home });
    assert.deepEqual(result.counts, { normal: 2, swarm: 1, all: 3 });
    // Progress counts swarm child jobs, not the swarm container itself.
    assert.equal(result.modes.all.total, 4);
    assert.equal(result.modes.all.done, 2);
    assert.equal(result.modes.all.running, 2);
    assert.equal(result.modes.all.waiting, 0);
    assert.equal(result.modes.swarm.total, 2, 'swarm counts its two child jobs');
    assert.equal(result.modes.swarm.done, 1);
    assert.equal(result.modes.swarm.running, 1);
    assert.equal(result.modes.swarm.waiting, 0);
    assert.equal(result.modes.swarm.progress, 50);
    assert.equal(result.modes.normal.done, 1);
    assert.equal(result.modes.normal.running, 1);
    assert.equal(result.modes.all.tokens.total, 5 * 350);
    assert.ok(result.modes.all.cache_hit_rate > 0.5);
    assert.match(result.modes.swarm.notice, /等待前置|执行中/u);
  } finally {
    if (saved === undefined) delete process.env.ACW_HOME;
    else process.env.ACW_HOME = saved;
    clearRepoFamilyCaches();
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('panel wires progress monitor inside tasks card and removes global tasks', () => {
  assert.ok(!PANEL_SOURCE.includes('全局任务'), 'no global tasks button');
  assert.ok(!PANEL_SOURCE.includes('toggleGlobal'), 'no global tasks toggle');
  assert.match(
    PANEL_SOURCE,
    /app\.append\(buildTopbar\(\), mainGrid, statsView, buildFooter\(\)\)/u
  );
  assert.match(PANEL_SOURCE, /document\.body\.append\(noticeEl\)/u);
  assert.match(CSS_SOURCE, /\.panel-notice \{\s*position: fixed;\s*top: 50%;\s*left: 50%;/u);
  assert.match(PANEL_SOURCE, /sectionHead\('03 \/ TASKS'[\s\S]*?progressView,\s*boardMount/u);
  assert.match(PANEL_SOURCE, /window\.AcwProgress\.mount\(progressView/u);
  assert.match(SERVER_SOURCE, /\/api\/progress/u);
  assert.match(SERVER_SOURCE, /\/progress-view\.js/u);
  assert.match(HTML_SOURCE, /\/progress-view\.js/u);
  assert.match(CSS_SOURCE, /\.panel-progress-kpis/u);
  assert.match(CSS_SOURCE, /\.panel-progress-track/u);
  assert.match(CSS_SOURCE, /\.panel-progress-notice/u);
});
