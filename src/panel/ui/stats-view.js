/* global window, document, fetch */
(function () {
  'use strict';

  // Context Insights dashboard for the ACW panel. Layout follows the reference
  // screenshot: header range presets -> 6 KPIs + 7-day usage -> Token & timing
  // donuts -> activity / skills / tools / host-model usage -> session cards.
  // All numbers come from /api/stats (aggregated ~/.acw/trajectories events).

  const DONUT_COLORS = [
    '#4fe3d0',
    '#6b8cff',
    '#b18cff',
    '#4ade9c',
    '#ffc46b',
    '#f472b6',
    '#ff7d8f',
    '#a78bfa',
  ];
  const HEAT_COLORS = ['rgba(148, 176, 224, 0.08)', '#1b3a5c', '#285596', '#3b74c9', '#6b8cff'];
  const RANGE_BUTTONS = [
    ['today', '今天'],
    ['7d', '近 7 天'],
    ['30d', '近 30 天'],
    ['all', '全部'],
  ];
  const WEEKDAYS = ['星期一', '', '星期三', '', '星期五', '', ''];

  const state = {
    preset: 'all',
    from: '',
    to: '',
    activityMode: 'tokens',
    skillMode: 'count',
    skillQuery: '',
    sessionFilter: 'all',
    sessionSort: 'recent',
    sessionStatus: 'all',
  };
  let lastData = null;
  let currentContainer = null;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [k, v] of Object.entries(attrs || {})) node.setAttribute(k, String(v));
    return node;
  }

  function button(label, className, onClick, active) {
    const node = el('button', className, label);
    node.type = 'button';
    if (active) node.dataset.active = 'true';
    node.addEventListener('click', onClick);
    return node;
  }

  function chip(label, active, onClick) {
    return button(label, 'panel-stat-chip', onClick, active);
  }

  function selectEl(options, value, onChange) {
    const node = el('select', 'panel-stat-select');
    for (const [key, label] of options) {
      const opt = el('option', '', label);
      opt.value = key;
      if (key === value) opt.selected = true;
      node.append(opt);
    }
    node.value = value;
    node.addEventListener('change', () => onChange(node.value));
    return node;
  }

  function inputEl(type, value, onInput, placeholder) {
    const node = el('input', 'panel-stat-input');
    node.type = type;
    node.value = value || '';
    if (placeholder) node.placeholder = placeholder;
    node.addEventListener('input', () => onInput(node.value));
    node.addEventListener('change', () => onInput(node.value));
    return node;
  }

  function fmtTokens(n) {
    const v = Number(n) || 0;
    if (v >= 1e9) return (v / 1e9).toFixed(1) + 'B';
    if (v >= 1e6) return (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return (v / 1e3).toFixed(1) + 'K';
    return String(Math.round(v));
  }

  function fmtMoney(n) {
    return '¥' + (Number(n) || 0).toFixed(2);
  }

  function fmtClock(ms) {
    const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    if (!total) return '0s';
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    if (h) return `${h}h${m}m${s}s`;
    if (m) return `${m}m${s}s`;
    return `${s}s`;
  }

  function fmtPct(share, digits) {
    const v = Number(share) || 0;
    const d = digits === undefined ? 1 : digits;
    if (v >= 0.99995) return '100%';
    if (v < 0.00005) return '<0.1%';
    return (v * 100).toFixed(d).replace(/\.?0+$/, '') + '%';
  }

  function fmtRelative(iso) {
    const t = Date.parse(iso);
    if (!Number.isFinite(t)) return '';
    const diff = Math.max(0, Date.now() - t);
    const mins = Math.floor(diff / 60000);
    if (mins < 1) return '刚刚';
    if (mins < 60) return `${mins} 分钟前`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours} 小时前`;
    return `${Math.floor(hours / 24)} 天前`;
  }

  function fmtDay(iso) {
    const text = String(iso || '');
    return text.length >= 10 ? text.slice(5, 10) : text;
  }

  function statCard(title, meta) {
    const card = el('div', 'panel-card panel-stat-card');
    const head = el('div', 'panel-stat-card-head');
    head.append(el('span', 'panel-stat-card-title', title));
    if (meta) head.append(el('span', 'panel-stat-card-meta', meta));
    card.append(head);
    return card;
  }

  function donut(items, centerValue, centerLabel, small) {
    const r = small ? 24 : 46;
    const size = small ? 64 : 120;
    const cx = size / 2;
    const width = small ? 7 : 13;
    const svg = svgEl('svg', {
      viewBox: `0 0 ${size} ${size}`,
      class: small ? 'panel-stat-mini-donut' : 'panel-stat-donut',
    });
    svg.append(
      svgEl('circle', {
        cx,
        cy: cx,
        r,
        fill: 'none',
        stroke: 'rgba(148, 176, 224, 0.12)',
        'stroke-width': width,
      })
    );
    const circumference = 2 * Math.PI * r;
    let offset = 0;
    (items || []).forEach((item, i) => {
      const share = Math.max(0, Number(item.share) || 0);
      if (share <= 0) return;
      const len = share * circumference;
      svg.append(
        svgEl('circle', {
          cx,
          cy: cx,
          r,
          fill: 'none',
          stroke: item.color || DONUT_COLORS[i % DONUT_COLORS.length],
          'stroke-width': width,
          'stroke-dasharray': `${len.toFixed(2)} ${(circumference - len).toFixed(2)}`,
          'stroke-dashoffset': (-offset).toFixed(2),
          transform: `rotate(-90 ${cx} ${cx})`,
        })
      );
      offset += len;
    });
    const val = svgEl('text', {
      x: cx,
      y: small ? 30 : 57,
      'text-anchor': 'middle',
      class: small ? 'panel-stat-mini-val' : 'panel-stat-donut-val',
    });
    val.textContent = centerValue;
    const lab = svgEl('text', {
      x: cx,
      y: small ? 41 : 74,
      'text-anchor': 'middle',
      class: small ? 'panel-stat-mini-lab' : 'panel-stat-donut-lab',
    });
    lab.textContent = centerLabel;
    svg.append(val, lab);
    return svg;
  }

  function rangeLabel(data) {
    const range = data.range || {};
    if (range.from && range.to) return `${range.from} → ${range.to}`;
    if (range.from) return `${range.from} 起`;
    if (range.to) return `截至 ${range.to}`;
    const days = data.daily || [];
    if (days.length >= 2) return `${days[0].date} → ${days[days.length - 1].date}`;
    return '全部范围';
  }

  function setRange(preset, from, to) {
    state.preset = preset;
    state.from = from || '';
    state.to = to || '';
    void loadStats(currentContainer, true, { preset, from: state.from, to: state.to });
  }

  function header(data) {
    const head = el('div', 'panel-stat-header');
    const rangeBar = el('div', 'panel-stat-range-bar');
    rangeBar.append(el('span', 'panel-stat-range-text', rangeLabel(data)));
    rangeBar.append(inputEl('date', state.from, (v) => setRange('custom', v, state.to)));
    rangeBar.append(el('span', 'panel-stat-range-sep', '→'));
    rangeBar.append(inputEl('date', state.to, (v) => setRange('custom', state.from, v)));
    for (const [key, label] of RANGE_BUTTONS) {
      rangeBar.append(chip(label, state.preset === key, () => setRange(key)));
    }
    head.append(rangeBar);
    return head;
  }

  function kpiCard(label, value, sub) {
    const card = el('div', 'panel-card panel-stat-kpi');
    card.append(
      el('span', 'panel-stat-kpi-label', label),
      el('span', 'panel-stat-kpi-value', String(value)),
      el('span', 'panel-stat-kpi-sub', sub || '')
    );
    return card;
  }

  function usage7dChart(daily) {
    const rows = (daily || []).slice(-7);
    const maxTokens = Math.max(1, ...rows.map((r) => r.tokens || 0));
    const maxCost = Math.max(0.01, ...rows.map((r) => r.cost_cny || 0));
    const svg = svgEl('svg', {
      viewBox: '0 0 420 106',
      preserveAspectRatio: 'none',
      class: 'panel-stat-usage-svg',
    });
    for (let i = 0; i <= 3; i += 1) {
      const y = 8 + (i * 72) / 3;
      svg.append(
        svgEl('line', {
          x1: 42,
          y1: y,
          x2: 378,
          y2: y,
          stroke: 'rgba(148, 176, 224, 0.12)',
          'stroke-width': 0.8,
        })
      );
      const left = svgEl('text', {
        x: 38,
        y: y + 3,
        'text-anchor': 'end',
        class: 'panel-stat-axis',
      });
      left.textContent = fmtTokens((maxTokens * (3 - i)) / 3);
      const right = svgEl('text', { x: 382, y: y + 3, class: 'panel-stat-axis' });
      right.textContent = fmtMoney((maxCost * (3 - i)) / 3);
      svg.append(left, right);
    }
    const step = 336 / Math.max(1, rows.length);
    rows.forEach((row, i) => {
      const base = 42 + i * step + step * 0.24;
      const tokenH = ((row.tokens || 0) / maxTokens) * 72;
      const costH = ((row.cost_cny || 0) / maxCost) * 72;
      const barW = Math.min(12, step * 0.22);
      svg.append(
        svgEl('rect', {
          x: base.toFixed(1),
          y: (80 - tokenH).toFixed(1),
          width: barW.toFixed(1),
          height: Math.max(1, tokenH).toFixed(1),
          rx: 2,
          fill: '#6b8cff',
        })
      );
      svg.append(
        svgEl('rect', {
          x: (base + barW + 3).toFixed(1),
          y: (80 - costH).toFixed(1),
          width: barW.toFixed(1),
          height: Math.max(1, costH).toFixed(1),
          rx: 2,
          fill: '#4fe3d0',
        })
      );
      const label = svgEl('text', {
        x: (42 + i * step + step / 2).toFixed(1),
        y: 96,
        'text-anchor': 'middle',
        class: 'panel-stat-axis',
      });
      label.textContent = fmtDay(row.date);
      svg.append(label);
    });
    const wrap = el('div', 'panel-stat-usage');
    wrap.append(svg);
    const legend = el('div', 'panel-stat-usage-legend');
    legend.append(
      el('span', 'panel-stat-legend-item', '■ Token'),
      el('span', 'panel-stat-legend-item', '■ 费用（按模型估算）')
    );
    legend.children[0].style.color = '#6b8cff';
    legend.children[1].style.color = '#4fe3d0';
    wrap.append(legend);
    return wrap;
  }

  function kpiAndUsageRow(data) {
    const row = el('div', 'panel-stat-top-row');
    const kpis = el('div', 'panel-stat-kpi-grid');
    kpis.append(
      kpiCard('全部会话', data.sessions || 0, '其中已归档 0 个'),
      kpiCard(
        'Token 消耗',
        fmtTokens(data.tokens?.total),
        `轮次 ${data.turns || data.messages || 0}`
      ),
      kpiCard(
        '预估费用',
        fmtMoney(data.cost_cny),
        `已计价 ${data.priced_sessions || 0}/${data.sessions || 0} 个会话`
      ),
      kpiCard('缓存命中', fmtPct(data.cache_hit_rate, 2), `含 ${data.sessions || 0} 个会话`),
      kpiCard('工具调用', data.tool_calls || 0, `工具类型 ${(data.top_tools || []).length} 种`),
      kpiCard('活跃时长', fmtClock(data.duration_ms), `模型调用 ${data.model_calls || 0}`)
    );
    row.append(kpis);
    const usageCard = statCard('近 7 天用量', 'Token / 预估费用');
    usageCard.append(usage7dChart(data.daily));
    row.append(usageCard);
    return row;
  }

  function breakdownRows(items, columns, withValue) {
    const grid = el('div', 'panel-stat-breakdown');
    grid.style.gridTemplateColumns = `repeat(${columns || 2}, minmax(0, 1fr))`;
    (items || []).forEach((item, i) => {
      const row = el('div', 'panel-stat-breakdown-row');
      const top = el('div', 'panel-stat-breakdown-top');
      const dot = el('span', 'panel-stat-dot');
      dot.style.background = item.color || DONUT_COLORS[i % DONUT_COLORS.length];
      const detail = item.detail || (withValue ? fmtTokens(item.value) : '');
      top.append(
        dot,
        el('span', 'panel-stat-breakdown-label', item.label),
        el('span', 'panel-stat-breakdown-pct', fmtPct(item.share))
      );
      row.append(top, el('span', 'panel-stat-breakdown-detail', detail));
      grid.append(row);
    });
    return grid;
  }

  function donutCard(title, meta, items, centerValue, centerLabel, withValue) {
    const card = statCard(title, meta);
    const body = el('div', 'panel-stat-donut-body');
    body.append(donut(items, centerValue, centerLabel));
    body.append(breakdownRows(items, 2, withValue));
    card.append(body);
    return card;
  }

  function donutRow(data) {
    const row = el('div', 'panel-stat-mid-row');
    row.append(
      donutCard(
        'Token 统计',
        '全部范围',
        data.token_breakdown || [],
        fmtTokens(data.tokens?.total),
        '总用量',
        true
      ),
      donutCard(
        '耗时统计',
        '输出速度 ' + (data.output_speed_tok_s || 0) + ' tok/s',
        (data.timing_breakdown || []).map((item) => ({
          ...item,
          detail: `${fmtClock(item.value)} · ${item.detail}`,
        })),
        fmtClock(data.duration_ms),
        '活跃时长',
        false
      )
    );
    return row;
  }

  function heatLevel(value, max) {
    if (!value) return 0;
    return Math.min(4, Math.max(1, Math.ceil((value / Math.max(1, max)) * 4)));
  }

  function calendarHeatmap(daily) {
    const wrap = el('div', 'panel-stat-calendar');
    const byDate = new Map((daily || []).map((d) => [d.date, d]));
    const dates = (daily || []).map((d) => d.date).sort();
    if (!dates.length) return wrap;
    const last = new Date(dates[dates.length - 1] + 'T00:00:00');
    const endDow = (last.getDay() + 6) % 7;
    const start = new Date(last.getTime() - (endDow + 8 * 7) * 86400000);
    const maxSessions = Math.max(1, ...(daily || []).map((d) => d.sessions || 0));
    const maxTokens = Math.max(1, ...(daily || []).map((d) => d.tokens || 0));
    const max = state.activityMode === 'tokens' ? maxTokens : maxSessions;
    const grid = el('div', 'panel-stat-calendar-grid');
    grid.style.gridTemplateColumns = '30px repeat(9, 1fr)';
    WEEKDAYS.forEach((name, r) => {
      grid.append(el('span', 'panel-stat-cal-weekday', name));
      for (let c = 0; c < 9; c += 1) {
        const day = new Date(start.getTime() + (c * 7 + r) * 86400000);
        const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(
          day.getDate()
        ).padStart(2, '0')}`;
        const entry = byDate.get(key);
        if (!entry) {
          grid.append(el('span', 'panel-stat-cal-cell panel-stat-cal-empty'));
          continue;
        }
        const val =
          state.activityMode === 'sessions'
            ? entry.sessions
            : state.activityMode === 'calendar'
              ? entry.sessions
              : entry.tokens;
        const cell = el('span', 'panel-stat-cal-cell');
        cell.style.background = HEAT_COLORS[heatLevel(val, max)];
        cell.title = `${key} · ${entry.sessions} 个会话 · ${fmtTokens(entry.tokens)} Token`;
        cell.addEventListener('click', () => setRange('custom', key, key));
        grid.append(cell);
      }
    });
    wrap.append(grid);
    const foot = el('div', 'panel-stat-calendar-foot');
    foot.append(el('span', 'panel-stat-cal-legend', '少'));
    for (const color of HEAT_COLORS) {
      const swatch = el('span', 'panel-stat-cal-swatch');
      swatch.style.background = color;
      foot.append(swatch);
    }
    foot.append(el('span', 'panel-stat-cal-legend', '多'));
    wrap.append(foot);
    return wrap;
  }

  function activityCard(data, container) {
    const card = statCard('活跃度');
    const modes = el('div', 'panel-stat-card-tools');
    for (const [key, label] of [
      ['calendar', '按日筛选'],
      ['sessions', '会话'],
      ['tokens', 'Token 消耗'],
    ]) {
      modes.append(
        chip(label, state.activityMode === key, () => {
          state.activityMode = key;
          renderStats(container, lastData || data);
        })
      );
    }
    card.append(modes);
    card.append(calendarHeatmap(data.daily));
    return card;
  }

  function barRankRows(items, accent, kind) {
    const rows = el('div', 'panel-stat-bar-list');
    const list = items || [];
    if (!list.length) {
      rows.append(el('div', 'panel-stat-empty', '暂无数据'));
      return rows;
    }
    const max = Math.max(1, ...list.map((r) => r.count || 0));
    list.forEach((item, i) => {
      const row = el('div', 'panel-stat-bar-row');
      const head = el('div', 'panel-stat-bar-head');
      head.append(
        el('span', 'panel-stat-bar-name', item.name),
        el('span', 'panel-stat-bar-count', '×' + item.count),
        el('span', 'panel-stat-bar-time', fmtRelative(item.last_at))
      );
      const track = el('span', 'panel-stat-bar-track');
      const fill = el('span', 'panel-stat-bar-fill');
      fill.style.width = `${Math.max(4, ((item.count || 0) / max) * 100).toFixed(1)}%`;
      fill.style.background = kind === 'rank' ? accent : DONUT_COLORS[i % DONUT_COLORS.length];
      track.append(fill);
      row.append(head, track);
      rows.append(row);
    });
    return rows;
  }

  function skillCard(data, container) {
    const card = statCard('技能加载');
    const tools = el('div', 'panel-stat-card-tools');
    tools.append(
      chip('次数', state.skillMode === 'count', () => {
        state.skillMode = 'count';
        renderStats(container, lastData || data);
      }),
      chip('最近', state.skillMode === 'recent', () => {
        state.skillMode = 'recent';
        renderStats(container, lastData || data);
      })
    );
    card.append(tools);
    card.append(
      inputEl(
        'search',
        state.skillQuery,
        (v) => {
          state.skillQuery = v;
          renderStats(container, lastData || data);
        },
        '搜索技能'
      )
    );
    let list = data.skills || [];
    if (state.skillQuery.trim()) {
      const q = state.skillQuery.trim().toLowerCase();
      list = list.filter((s) => String(s.name).toLowerCase().includes(q));
    }
    if (state.skillMode === 'recent') {
      list = [...list].sort((a, b) => Date.parse(b.last_at || 0) - Date.parse(a.last_at || 0));
    }
    card.append(barRankRows(list, '#b18cff', 'rank'));
    return card;
  }

  function rankBarCard(title, meta, items, accent) {
    const card = statCard(title, meta);
    card.append(barRankRows(items, accent, 'rank'));
    return card;
  }

  // Usage of every host split by the models it actually ran. Hosts without any
  // session in the selected range stay visible so the roster is always complete.
  function hostModelCard(data) {
    const byUsage = (a, b) =>
      (b.sessions || 0) - (a.sessions || 0) ||
      (b.tokens || 0) - (a.tokens || 0) ||
      String(a.target || a.name || '').localeCompare(String(b.target || b.name || ''));
    const hosts = [...(data.host_models || [])].sort(byUsage);
    const sessions = hosts.reduce((sum, h) => sum + (h.sessions || 0), 0);
    const card = statCard('宿主模型使用', `${hosts.length} 个宿主 · ${sessions} 次会话`);
    const list = el('div', 'panel-stat-host-model-list');
    if (!hosts.length) {
      list.append(el('div', 'panel-stat-empty', '暂无数据'));
      card.append(list);
      return card;
    }
    const max = Math.max(1, ...hosts.flatMap((h) => (h.models || []).map((m) => m.sessions || 0)));
    hosts.forEach((host, i) => {
      const group = el('div', 'panel-stat-host-model-group');
      const head = el('div', 'panel-stat-host-model-head');
      head.append(
        el('span', 'panel-stat-host-model-target', host.target),
        el(
          'span',
          'panel-stat-host-model-meta',
          `${host.sessions || 0} 次 · ${fmtTokens(host.tokens)}`
        )
      );
      group.append(head);
      const models = host.models || [];
      if (!models.length) {
        group.append(el('div', 'panel-stat-host-model-empty', '暂无数据'));
      } else {
        const rows = el('div', 'panel-stat-bar-list');
        for (const model of [...models].sort(byUsage)) {
          const row = el('div', 'panel-stat-bar-row');
          const rowHead = el('div', 'panel-stat-bar-head');
          rowHead.append(
            el('span', 'panel-stat-bar-name', model.name),
            el('span', 'panel-stat-bar-count', '×' + (model.sessions || 0)),
            el('span', 'panel-stat-bar-time', fmtTokens(model.tokens))
          );
          const track = el('span', 'panel-stat-bar-track');
          const fill = el('span', 'panel-stat-bar-fill');
          fill.style.width = `${Math.max(4, ((model.sessions || 0) / max) * 100).toFixed(1)}%`;
          fill.style.background = DONUT_COLORS[i % DONUT_COLORS.length];
          track.append(fill);
          row.append(rowHead, track);
          rows.append(row);
        }
        group.append(rows);
      }
      list.append(group);
    });
    card.append(list);
    return card;
  }

  function fourColumnRow(data, container) {
    const row = el('div', 'panel-stat-rank-grid');
    const toolTotal = (data.top_tools || []).reduce((sum, t) => sum + (t.count || 0), 0);
    row.append(
      activityCard(data, container),
      skillCard(data, container),
      rankBarCard(
        '工具调用',
        `${(data.top_tools || []).length} 个工具 · ${toolTotal} 次调用`,
        data.top_tools,
        '#6b8cff'
      ),
      hostModelCard(data)
    );
    return row;
  }

  function sessionTags(data) {
    const counts = new Map();
    for (const s of data.session_list || []) {
      const key = s.project || s.target || '默认';
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    const tags = el('div', 'panel-stat-session-tags');
    tags.append(
      chip(`全部 ${data.sessions || 0}`, state.sessionFilter === 'all', () => {
        state.sessionFilter = 'all';
        if (currentContainer) renderStats(currentContainer, lastData || data);
      })
    );
    for (const [name, count] of [...counts.entries()].slice(0, 4)) {
      tags.append(
        chip(`${name} ${count}`, state.sessionFilter === name, () => {
          state.sessionFilter = name;
          if (currentContainer) renderStats(currentContainer, lastData || data);
        })
      );
    }
    return tags;
  }

  function sessionCard(session) {
    const card = el('div', 'panel-card panel-stat-session-card');
    const head = el('div', 'panel-stat-session-head');
    head.append(el('span', 'panel-stat-session-title', session.title));
    head.append(el('span', 'panel-stat-session-time', fmtRelative(session.started_at)));
    card.append(head);
    const meta = el('div', 'panel-stat-session-meta');
    meta.append(
      el('span', 'panel-stat-session-tag', `${session.target || 'job'} · ${session.project || ''}`),
      el('span', 'panel-stat-session-date', fmtDay(session.started_at))
    );
    card.append(meta);
    const body = el('div', 'panel-stat-session-body');
    const parts = (session.token_parts || []).map((p) => ({
      ...p,
      share: session.tokens ? p.value / session.tokens : 0,
    }));
    body.append(donut(parts, fmtTokens(session.tokens), 'Token 用量', true));
    const stats = el('div', 'panel-stat-session-stats');
    stats.append(
      el('div', 'panel-stat-session-stat', `轮次  ${session.turns || 0}`),
      el('div', 'panel-stat-session-stat', `Token 总用量  ${fmtTokens(session.tokens)}`),
      el('div', 'panel-stat-session-stat', `总预估费用  ${fmtMoney(session.cost_cny)}`)
    );
    body.append(stats);
    card.append(body);
    card.append(el('div', 'panel-stat-session-last', `最后消息  ${session.last_message || '—'}`));
    return card;
  }

  function sessionSection(data, container) {
    const wrap = el('div', 'panel-stat-sessions');
    const head = el('div', 'panel-stat-sessions-head');
    head.append(el('span', 'panel-stat-section-title', `会话 ${data.sessions || 0}`));
    const tools = el('div', 'panel-stat-session-tools');
    tools.append(
      selectEl(
        [
          ['all', '全部会话（显示已归档）'],
          ['active', '仅进行中会话'],
        ],
        state.sessionStatus,
        (v) => {
          state.sessionStatus = v;
          renderStats(container, lastData || data);
        }
      ),
      selectEl(
        [
          ['recent', '最近更新'],
          ['tokens', 'Token 总量'],
          ['context', '当前 Context'],
        ],
        state.sessionSort,
        (v) => {
          state.sessionSort = v;
          renderStats(container, lastData || data);
        }
      )
    );
    head.append(tools, sessionTags(data));
    wrap.append(head);

    let list = (data.session_list || []).filter((s) => {
      const key = s.project || s.target || '默认';
      if (state.sessionFilter !== 'all' && key !== state.sessionFilter) {
        return false;
      }
      if (state.sessionStatus === 'active' && !/running|queued/i.test(String(s.status || ''))) {
        return false;
      }
      return true;
    });
    if (state.sessionSort === 'tokens') {
      list = [...list].sort((a, b) => (b.tokens || 0) - (a.tokens || 0));
    } else if (state.sessionSort === 'context') {
      list = [...list].sort((a, b) => (b.cache_hit_rate || 0) - (a.cache_hit_rate || 0));
    }
    const grid = el('div', 'panel-stat-session-grid');
    if (!list.length) {
      grid.append(el('div', 'panel-stat-empty panel-stat-empty-wide', '暂无会话数据'));
    } else {
      list.forEach((s) => grid.append(sessionCard(s)));
    }
    wrap.append(grid);
    return wrap;
  }

  function footer(data, container) {
    const foot = el('div', 'panel-stat-foot');
    foot.append(
      el('span', '', data.trajectory_root || '~/.acw/trajectories'),
      el('span', '', '最近更新 ' + (data.updated_at || '—'))
    );
    foot.append(button('数据刷新', 'panel-stat-refresh', () => void loadStats(container, true)));
    return foot;
  }

  function renderStats(container, data) {
    currentContainer = container;
    lastData = data;
    container.textContent = '';
    container.append(header(data));
    container.append(kpiAndUsageRow(data));
    container.append(donutRow(data));
    container.append(fourColumnRow(data, container));
    container.append(sessionSection(data, container));
    container.append(footer(data, container));
  }

  async function loadStats(container, refresh, options) {
    const opts = options || {};
    if (opts.preset) state.preset = opts.preset;
    if (opts.from !== undefined) state.from = opts.from;
    if (opts.to !== undefined) state.to = opts.to;
    if (!refresh && container.dataset.loaded === 'true') return;
    currentContainer = container;
    const query = [];
    if (state.preset && state.preset !== 'all' && state.preset !== 'custom') {
      query.push('range=' + encodeURIComponent(state.preset));
    }
    if (state.from) query.push('from=' + encodeURIComponent(state.from));
    if (state.to) query.push('to=' + encodeURIComponent(state.to));
    const url = '/api/stats' + (query.length ? '?' + query.join('&') : '');
    try {
      const res = await fetch(url);
      const data = await res.json();
      if (!data.ok) throw new Error(data.error || 'stats unavailable');
      renderStats(container, data);
      container.dataset.loaded = 'true';
    } catch (err) {
      container.textContent = '';
      const errCard = el('div', 'panel-card panel-stat-error');
      errCard.append(el('span', '', '统计加载失败：' + err.message));
      container.append(errCard);
    }
  }

  window.AcwStats = { render: renderStats, load: loadStats };
})();
