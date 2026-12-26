/* global window, document, setInterval, clearInterval */
// Task progress monitor strip shown above the dispatch card. Renders real
// progress for normal tasks, swarm (flow) tasks, or both together.
(() => {
  const MODES = [
    { id: 'all', label: '全部' },
    { id: 'normal', label: '普通任务' },
    { id: 'swarm', label: '蜂群任务' },
  ];
  const SEGMENT_COLORS = {
    running: 'var(--blue)',
    waiting: 'var(--amber)',
    done: 'var(--green)',
    error: 'var(--red)',
  };
  const DOT_COLORS = {
    green: 'var(--green)',
    blue: 'var(--blue)',
    cyan: 'var(--cyan)',
    amber: 'var(--amber)',
  };

  const state = { mode: 'all', data: null, container: null, api: null, workspace: '', timer: null };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function fmtCompact(value) {
    const n = Number(value) || 0;
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
    return String(Math.round(n));
  }

  function fmtPct(value) {
    return `${((Number(value) || 0) * 100).toFixed(1)}%`;
  }

  function dot(color) {
    const node = el('span', 'panel-progress-dot');
    node.style.background = DOT_COLORS[color] || color;
    return node;
  }

  function kpiCard(label, color, value, sub, extra) {
    const card = el('div', 'panel-progress-kpi');
    const head = el('div', 'panel-progress-kpi-label');
    head.append(dot(color), el('span', '', label));
    card.append(head);
    const body = el('div', 'panel-progress-kpi-body');
    const info = el('div', 'panel-progress-kpi-info');
    info.append(
      el('div', 'panel-progress-kpi-value', value),
      el('div', 'panel-progress-kpi-sub', sub)
    );
    body.append(info);
    if (extra) body.append(extra);
    card.append(body);
    return card;
  }

  function progressRing(pct) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('class', 'panel-progress-ring');
    const r = 17;
    const circumference = 2 * Math.PI * r;
    const ratio = Math.max(0, Math.min(1, Number(pct) / 100));
    const bg = document.createElementNS(ns, 'circle');
    bg.setAttribute('cx', '24');
    bg.setAttribute('cy', '24');
    bg.setAttribute('r', String(r));
    bg.setAttribute('class', 'panel-progress-ring-bg');
    const fg = document.createElementNS(ns, 'circle');
    fg.setAttribute('cx', '24');
    fg.setAttribute('cy', '24');
    fg.setAttribute('r', String(r));
    fg.setAttribute('class', 'panel-progress-ring-fg');
    fg.setAttribute('stroke-dasharray', circumference.toFixed(2));
    fg.setAttribute('stroke-dashoffset', (circumference * (1 - ratio)).toFixed(2));
    const label = document.createElementNS(ns, 'text');
    label.setAttribute('x', '24');
    label.setAttribute('y', '27');
    label.setAttribute('text-anchor', 'middle');
    label.setAttribute('class', 'panel-progress-ring-text');
    label.textContent = `${Math.round(pct)}%`;
    svg.append(bg, fg, label);
    return svg;
  }

  function renderTabs(data) {
    const tabs = el('div', 'panel-progress-tabs');
    for (const mode of MODES) {
      const count = data.counts?.[mode.id] || 0;
      const btn = el('button', 'panel-progress-tab', `${mode.label} ${count}`);
      btn.type = 'button';
      btn.dataset.mode = mode.id;
      btn.dataset.active = String(state.mode === mode.id);
      btn.addEventListener('click', () => {
        state.mode = mode.id;
        render(state.container, state.data);
      });
      tabs.append(btn);
    }
    return tabs;
  }

  function renderKpis(m) {
    const grid = el('div', 'panel-progress-kpis');
    grid.append(
      kpiCard(
        '任务进度',
        'green',
        `${m.done}/${m.total}`,
        `进行中 ${m.running} · 等待依赖 ${m.waiting}`,
        progressRing(m.progress)
      ),
      kpiCard(
        '活跃成员',
        'blue',
        `${m.active_members}/${m.total_members}`,
        `${m.active_members} 执行中 · ${m.total_members - m.active_members} 待命`
      ),
      kpiCard(
        '实时 Token',
        'blue',
        fmtCompact(m.tokens.total),
        `输入 ${fmtCompact(m.tokens.input)} · 输出 ${fmtCompact(m.tokens.output)}`
      )
    );
    const cacheCard = kpiCard(
      '缓存命中',
      'cyan',
      fmtPct(m.cache_hit_rate),
      `缓存读取 ${fmtCompact(m.tokens.cache_read)}`
    );
    cacheCard
      .querySelector('.panel-progress-kpi-sub')
      .classList.add('panel-progress-kpi-sub-green');
    grid.append(cacheCard);
    return grid;
  }

  function renderSegments(m) {
    const wrap = el('div', 'panel-progress-bar-wrap');
    const track = el('div', 'panel-progress-track');
    const visible = (m.segments || []).filter((seg) => seg.count > 0);
    for (const seg of visible) {
      const bar = el('span', 'panel-progress-seg');
      bar.style.flex = String(seg.count);
      bar.style.background = SEGMENT_COLORS[seg.key] || 'var(--faint)';
      bar.title = `${seg.label} ${seg.count}`;
      track.append(bar);
    }
    if (!visible.length) track.append(el('span', 'panel-progress-seg panel-progress-seg-empty'));
    const legend = el('div', 'panel-progress-legend');
    for (const seg of m.segments || []) {
      const item = el('span', 'panel-progress-legend-item');
      const swatch = el('span', 'panel-progress-dot');
      swatch.style.background = SEGMENT_COLORS[seg.key] || 'var(--faint)';
      item.append(swatch, el('span', '', `${seg.label} ${seg.count}`));
      legend.append(item);
    }
    wrap.append(track, legend);
    return wrap;
  }

  function renderStages(data) {
    const stages = data.stages || [];
    if (!stages.length) return null;
    const wrap = el('div', 'panel-progress-stages');
    for (const s of stages) {
      const status = s.status || 'pending';
      const item = el('span', `panel-progress-stage panel-progress-stage-${status}`);
      item.append(el('span', 'panel-progress-stage-id', s.id), el('span', '', s.title));
      if (s.evidence) item.title = `evidence: ${s.evidence}`;
      wrap.append(item);
    }
    return wrap;
  }

  function renderNotice(m) {
    if (!m.notice) return null;
    const bar = el('div', 'panel-progress-notice');
    bar.append(el('span', 'panel-progress-notice-icon', '◆'), el('span', '', m.notice));
    return bar;
  }

  function render(container, data) {
    state.container = container;
    if (data) state.data = data;
    container.textContent = '';
    if (!state.data) {
      container.append(el('div', 'panel-progress-empty', '正在读取任务进度…'));
      return;
    }
    const dataNow = state.data;
    const m = dataNow.modes?.[state.mode] || dataNow.modes?.all;
    if (!m) return;
    const head = el('div', 'panel-progress-head');
    head.append(
      el('span', 'panel-progress-title', '任务进度监控'),
      renderTabs(dataNow),
      el('span', 'panel-progress-time', `更新 ${new Date(dataNow.updated_at).toLocaleTimeString()}`)
    );
    const blocks = [head, renderKpis(m), renderSegments(m)];
    const stages = renderStages(dataNow);
    if (stages) blocks.push(stages);
    const notice = renderNotice(m);
    if (notice) blocks.push(notice);
    container.append(...blocks);
  }

  async function load(container, refresh = false) {
    if (refresh) state.container = container;
    if (!state.api) return null;
    try {
      const q = state.workspace ? `?workspace=${encodeURIComponent(state.workspace)}` : '';
      const data = await state.api(`api/progress${q}`);
      render(container, data);
      return data;
    } catch (err) {
      container.textContent = '';
      container.append(el('div', 'panel-progress-empty', `读取任务进度失败：${err.message}`));
      return null;
    }
  }

  function mount(container, options = {}) {
    state.api = options.api || null;
    state.workspace = options.workspace || '';
    state.mode = options.mode || 'all';
    state.container = container;
    render(container, null);
    void load(container);
    if (options.pollMs) {
      if (state.timer) clearInterval(state.timer);
      state.timer = setInterval(() => void load(container), options.pollMs);
    }
  }

  function setWorkspace(workspace, container) {
    state.workspace = workspace || '';
    state.container = container || state.container;
    return load(state.container);
  }

  window.AcwProgress = { mount, render, load, setWorkspace };
})();
