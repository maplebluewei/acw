/* global window, document, fetch, URLSearchParams, navigator, AcwBoard, MutationObserver, setTimeout, clearTimeout, AcwStats, AcwPlanPreview */
(function () {
  'use strict';

  const params = new URLSearchParams(window.location.search);
  const token = params.get('token') || '';
  let currentWorkspace = params.get('workspace') || '';
  let currentSessionId = params.get('sessionId') || '';
  let selectedHost = null;
  let hostsData = null;
  let boardApi = null;
  let noticeTimer = null;
  let flowJobsByRoot = new Map();
  let flowModelsLoadedFor = null;
  let modelsHost = null;
  let modelsSeq = 0;
  const listeners = new Set();

  const STATUS_LABELS = {
    ready: '可用',
    plugin_only: '仅插件',
    app_only: '仅配置',
    needs_install: '需安装',
    unavailable: '未安装',
  };

  const HOST_ACCENTS = {
    agy: '#6b8cff',
    codex: '#4fe3d0',
    claude: '#ffc46b',
    dsh: '#b18cff',
    grok: '#ff7d8f',
    cursor: '#5ad1ff',
    kiro: '#9d7bff',
    swarm: '#57e0b4',
  };

  // Honeycomb workflow view: geometry and status palette. The board keeps its
  // own linear path DOM; we only read it and paint a hive-style graph in the
  // panel layer, so `src/ui/acw-board.js` stays untouched.
  const SVG_NS = 'http://www.w3.org/2000/svg';
  // Regular pointy-top hexagon (H = 2W/√3). Pointy-top cells tile into a real
  // honeycomb: columns share vertical edges, and consecutive rows interlock by
  // a quarter cell-height while alternating by half a column.
  const FLOW_HEX_W = 124;
  const FLOW_HEX_H = Math.round((FLOW_HEX_W * 2) / Math.sqrt(3));
  // Slim seams keep each cell readable without breaking the hive silhouette.
  const FLOW_HIVE_GAP_X = 8;
  const FLOW_HIVE_GAP_Y = 6;
  // Distance from a pointy-top hexagon's centre to its edge along (ux, uy).
  // Used to land arrowheads on the cell boundary instead of inside the cell.
  function flowHexEdgeDistance(ux, uy, apothem) {
    let distance = Infinity;
    for (let k = 0; k < 6; k += 1) {
      const angle = (k * Math.PI) / 3;
      const projection = ux * Math.cos(angle) + uy * Math.sin(angle);
      if (projection > 0) distance = Math.min(distance, apothem / projection);
    }
    return distance;
  }
  const FLOW_STATUS_COLORS = {
    done: '#4ade9c',
    running: '#ffc46b',
    queued: '#94a3c0',
    error: '#ff7d8f',
    attention: '#ff7d8f',
    canceled: '#62708d',
    cancelled: '#62708d',
  };

  // Static, trusted markup: delete glyph for the injected task-card button.
  const TRASH_ICON_SVG =
    '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">' +
    '<path d="M3.8 5.6h12.4M8 3.4h4M5.6 5.6l.7 10.2c0 .7.6 1.2 1.3 1.2h4.8c.7 0 1.3-.5 1.3-1.2l.7-10.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M8.4 8.6v5.4M11.6 8.6v5.4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>' +
    '</svg>';

  // Static, trusted markup: dual-arc refresh glyph with a cyan→blue gradient.
  const REFRESH_ICON_SVG =
    '<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false">' +
    '<defs><linearGradient id="acwPanelRefresh" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#4fe3d0"/><stop offset="1" stop-color="#6b8cff"/>' +
    '</linearGradient></defs>' +
    '<path d="M4.3 8.4A6.1 6.1 0 0 1 14.4 5.1l1.5 1.5" fill="none" stroke="url(#acwPanelRefresh)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M16.3 3.1v3.6h-3.6" fill="none" stroke="url(#acwPanelRefresh)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M15.7 11.6A6.1 6.1 0 0 1 5.6 14.9l-1.5-1.5" fill="none" stroke="url(#acwPanelRefresh)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M3.7 16.9v-3.6h3.6" fill="none" stroke="url(#acwPanelRefresh)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<circle cx="10" cy="10" r="1.25" fill="#4fe3d0"/>' +
    '</svg>';

  const app = document.getElementById('acw-panel-app');
  // Toast popup lives on document.body with fixed positioning so notices never
  // push the topbar/cards down or change the page layout.
  const noticeEl = el('div', 'panel-notice');
  noticeEl.hidden = true;
  const noticeText = el('span', 'panel-notice-text');
  const noticeClose = el('button', 'panel-notice-close', '×');
  noticeClose.type = 'button';
  noticeClose.setAttribute('aria-label', '关闭提示');
  noticeClose.addEventListener('click', () => {
    noticeEl.hidden = true;
    if (noticeTimer) clearTimeout(noticeTimer);
  });
  noticeEl.append(noticeText, noticeClose);
  const workspaceSelect = el('select');
  const homeLabel = el('span', 'panel-home-chip panel-mono');
  const scanMeta = el('span', 'panel-section-meta panel-mono');
  const hostGrid = el('div', 'panel-host-grid');
  const dispatchTo = el('select');
  const dispatchPrompt = el('textarea');
  const dispatchModel = el('select');
  dispatchModel.title = '从当前宿主支持的模型中选择；留空表示继承宿主默认';
  const boardMount = el('div');
  boardMount.id = 'acw-board-mount';
  const progressView = el('div', 'panel-progress-view');

  // Stats dashboard ("大盘") view: sibling of the main grid, toggled from
  // the topbar. Rendering lives in stats-view.js (window.AcwStats).
  const statsView = el('div', 'panel-stats-view');
  let statsActive = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showNotice(text, kind) {
    noticeText.textContent = String(text || '');
    noticeEl.dataset.kind = kind || 'info';
    noticeEl.hidden = false;
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => {
      noticeEl.hidden = true;
    }, 6000);
  }

  async function api(path, options = {}) {
    const headers = { ...(options.headers || {}) };
    if (token) headers['X-Panel-Token'] = token;
    if (options.body) headers['Content-Type'] = 'application/json';
    const res = await fetch(path, { ...options, headers, cache: 'no-store' });
    let data;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw new Error((data && (data.error || data.message)) || `HTTP ${res.status}`);
    }
    return data || {};
  }

  function buildTopbar() {
    const bar = el('div', 'panel-topbar');
    const brand = el('div', 'panel-brand');
    brand.append(
      el('span', 'panel-brand-mark'),
      el('span', 'panel-title', 'ACW-跨AGENT多宿主统一编排'),
      el('span', 'panel-brand-tag', 'PANEL')
    );
    const wsField = el('div', 'panel-topbar-field');
    wsField.append(el('span', 'panel-label', '工作区'), workspaceSelect);
    const refreshBtn = el('button', 'panel-btn panel-refresh-btn');
    refreshBtn.type = 'button';
    const refreshIcon = el('span', 'panel-refresh-icon');
    refreshIcon.innerHTML = REFRESH_ICON_SVG;
    refreshBtn.append(refreshIcon, el('span', '', '刷新扫描'));
    refreshBtn.addEventListener('click', () => void refreshScan(refreshBtn));
    const statsBtn = el('button', 'panel-btn panel-stats-btn');
    statsBtn.type = 'button';
    statsBtn.textContent = '大盘';
    statsBtn.addEventListener('click', () => toggleStats(statsBtn));
    const spacer = el('div', 'panel-spacer');
    bar.append(
      brand,
      el('span', 'panel-topbar-divider'),
      wsField,
      homeLabel,
      spacer,
      refreshBtn,
      statsBtn
    );
    return bar;
  }

  function sectionHead(index, title, hint, meta) {
    const head = el('div', 'panel-section-head');
    const heading = el('div', 'panel-section-heading');
    heading.append(el('span', 'panel-section-title', title));
    if (hint) {
      const hintEl = el('span', 'panel-section-hint', hint);
      hintEl.title = hint; // single-line layout may ellipsize long hints
      heading.append(hintEl);
    }
    head.append(el('span', 'panel-section-index', index), heading);
    if (meta) head.append(meta);
    return head;
  }

  function buildHostsCard() {
    const card = el('div', 'panel-card');
    card.append(
      sectionHead('01 / DISCOVERY', '宿主列表', '三层扫描：CLI · 应用 · 插件', scanMeta),
      hostGrid
    );
    return card;
  }

  function field(label, control, wide) {
    const wrap = el('label', `panel-field${wide ? ' panel-field-wide' : ''}`);
    wrap.append(el('span', '', label), control);
    return wrap;
  }

  const planPreview = AcwPlanPreview
    ? AcwPlanPreview.create({
        api,
        showNotice,
        hosts: () => (hostsData && hostsData.hosts) || [],
      })
    : null;

  function buildDispatchCard() {
    const card = el('div', 'panel-card');
    const head = sectionHead(
      '02 / DISPATCH',
      '委派任务',
      '默认选中第一个可用宿主，也可通过宿主列表或下拉框切换'
    );
    const grid = el('div', 'panel-dispatch-grid');
    grid.append(field('目标宿主', dispatchTo));
    grid.append(field('模型', dispatchModel));
    const promptField = field('任务指令', dispatchPrompt, true);
    grid.append(promptField);
    const actions = el('div', 'panel-dispatch-actions');
    const planBtn = el('button', 'panel-btn', '生成执行计划');
    planBtn.type = 'button';
    planBtn.addEventListener('click', () => void submitPlan(planBtn));
    const submit = el('button', 'panel-btn panel-btn-primary', '发起委派 →');
    submit.type = 'button';
    submit.addEventListener('click', () => void submitDispatch());
    actions.append(planBtn, submit);
    card.append(head, grid, actions);
    if (planPreview) card.append(planPreview.element);
    return card;
  }

  function buildBoardCard() {
    const card = el('div', 'panel-card panel-board-card');
    card.append(
      sectionHead('03 / TASKS', '任务面板', '三视图 / 本会话 / 工作区 / 蜂群'),
      progressView,
      boardMount
    );
    return card;
  }

  // 01 + 02 stack on the left, 03 sits alongside them and stretches to match.
  function buildMainGrid() {
    const grid = el('div', 'panel-main-grid');
    const left = el('div', 'panel-main-left');
    left.append(buildHostsCard(), buildDispatchCard());
    grid.append(left, buildBoardCard());
    return grid;
  }

  const mainGrid = buildMainGrid();

  function buildFooter() {
    const footer = el('div', 'panel-footer');
    footer.append(
      el('span', '', '织枢 PANEL · LOCAL CONTROL PLANE'),
      el('span', '', '仅监听 127.0.0.1 · 只读优先 · 写操作需令牌确认')
    );
    return footer;
  }

  function hostIcon(hostId) {
    const node = el('span', 'panel-host-icon');
    const img = el('img');
    img.src = `/icons/${hostId}.svg`;
    img.alt = '';
    node.appendChild(img);
    return node;
  }

  // Keep only the semantic core of the version string; CLI labels, commit
  // hashes and parenthetical build metadata belong to the scan API, not here.
  function hostVersion(host) {
    const raw = host.cli.version || host.plugin.version || '';
    const core = String(raw).match(/\d+(?:\.\d+){1,3}/);
    return core ? `v ${core[0]}` : '';
  }

  function createHostCard(host) {
    const card = el('div', 'panel-host');
    card.dataset.hostId = host.id;
    card.dataset.status = host.status;
    card.style.setProperty('--accent', HOST_ACCENTS[host.id] || '#6b8cff');
    const head = el('div', 'panel-host-head');
    const names = el('div', 'panel-host-names');
    names.append(
      el('span', 'panel-host-cmd panel-mono', host.command),
      el('span', 'panel-host-label', host.label)
    );
    // Availability badge is pinned to the card's top-right corner; the version
    // sits right-aligned on the row below, leaving the name column full width.
    const badge = el(
      'span',
      'panel-badge panel-host-badge',
      STATUS_LABELS[host.status] || host.status
    );
    badge.dataset.status = host.status;
    const versionRow = el('div', 'panel-host-version-row');
    versionRow.append(el('span', 'panel-host-version panel-mono', hostVersion(host)));
    head.append(hostIcon(host.id), names);
    card.append(head, badge, versionRow);
    const actions = el('div', 'panel-host-actions');
    const dispatchBtn = el('button', 'panel-host-primary', '发任务 →');
    dispatchBtn.type = 'button';
    dispatchBtn.disabled = !host.actions.includes('dispatch');
    dispatchBtn.addEventListener('click', () => selectHost(host));
    const copyBtn = el('button', '', '复制');
    copyBtn.type = 'button';
    copyBtn.title = `复制 ${host.command} 指令`;
    copyBtn.addEventListener('click', () => void copyCommand(host));
    const installBtn = el('button', '', '安装');
    installBtn.type = 'button';
    installBtn.title = `安装 / 更新 ${host.label} 的 acw 插件`;
    installBtn.disabled = !host.actions.includes('install');
    installBtn.addEventListener('click', () => void installHost(host));
    actions.append(dispatchBtn, copyBtn, installBtn);
    card.append(actions);
    // Anywhere on the card selects the host; the action buttons keep their own
    // behaviour (copy / install / dispatch) without a second selection event.
    card.addEventListener('click', (ev) => {
      if (ev.target && ev.target.closest && ev.target.closest('button')) return;
      selectHost(host);
    });
    return card;
  }

  function renderHosts() {
    hostGrid.textContent = '';
    const hosts = hostsData ? hostsData.hosts || [] : [];
    for (const host of hosts) hostGrid.appendChild(createHostCard(host));
    dispatchTo.textContent = '';
    const usable = hosts.filter((h) => h.actions.includes('dispatch'));
    for (const host of hosts) {
      const optionLabel = host.id === 'swarm' ? 'Acw Swarm(swarm)' : `${host.label} (${host.id})`;
      const opt = el('option', '', optionLabel);
      opt.value = host.id;
      opt.disabled = !host.actions.includes('dispatch');
      dispatchTo.appendChild(opt);
    }
    // Default the dispatch form to the first ready (green) host, falling back
    // to any host that can still receive jobs.
    if (!selectedHost || !usable.some((h) => h.id === selectedHost)) {
      const preferred = usable.find((h) => h.status === 'ready') || usable[0] || hosts[0];
      selectedHost = preferred ? preferred.id : null;
    }
    dispatchTo.value = selectedHost || '';
    for (const card of hostGrid.children) {
      card.dataset.selected = String(card.dataset.hostId === selectedHost);
    }
    void loadModels(selectedHost);
    const meta = hostsData && hostsData.scan_meta;
    scanMeta.textContent = meta
      ? `${hosts.length} HOSTS · ${meta.elapsed_ms}ms · ${meta.cached ? 'CACHED' : 'LIVE'}`
      : '';
    if (meta) homeLabel.textContent = `HOME ${meta.home}`;
  }

  // Resolves a leading slash directive (or a pasted directive chain) into the
  // target + prompt the dispatch API expects. Kept headless: no command names
  // are rendered in the dispatch card.
  function availableCommands() {
    const hosts = hostsData ? hostsData.hosts || [] : [];
    return hosts
      .filter((host) => host.command)
      .map((host) => ({
        id: host.id,
        command: host.command,
        label: host.label,
        hint: host.id === 'swarm' ? '蜂群指令链' : '委派任务',
      }));
  }

  function syncDispatchTarget(id) {
    selectedHost = id;
    dispatchTo.value = id;
    for (const card of hostGrid.children) {
      card.dataset.selected = String(card.dataset.hostId === id);
    }
    void loadModels(id);
  }

  // `cursor --list-models` exposes CLI display names with effort/speed
  // suffixes (e.g. `grok-4.7-low`, `cursor-grok-4.6-medium`). Those are not
  // catalog IDs accepted by `--model` on fixed-settings plans such as Plus;
  // normalize them to the base model ID both here and in the backend catalog.
  const CURSOR_MODEL_SUFFIX_RE =
    /(?:-(?:low|medium|high|xhigh|max|minimal|extra-high)(?:-fast)?|-fast)$/iu;

  function normalizeModelId(hostId, value) {
    const id = String(value || '').trim();
    if (hostId !== 'cursor' || !id) return id;
    const bare = id.replace(/^cursor-/iu, '');
    return bare.replace(CURSOR_MODEL_SUFFIX_RE, '') || bare;
  }

  // Repopulate the model dropdown from the selected host. An empty value keeps
  // acw's original behaviour: omit --model and let the host CLI choose. The
  // probed default is only shown as a hint on that option.
  function paintModelOptions(hostId, data) {
    dispatchModel.textContent = '';
    const fallback = normalizeModelId(hostId, data?.default_model);
    const inherit = el('option', '', fallback ? `继承宿主默认（${fallback}）` : '继承宿主默认');
    inherit.value = '';
    dispatchModel.appendChild(inherit);
    const seen = new Set();
    for (const raw of data?.models || []) {
      const id = normalizeModelId(hostId, raw.id);
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const option = el('option', '', id);
      option.value = id;
      option.title = `${id} · ${raw.source}`;
      dispatchModel.appendChild(option);
    }
    dispatchModel.disabled = (data?.models || []).length === 0;
  }

  async function loadModels(hostId) {
    const id = String(hostId || '');
    if (!id || id === modelsHost) return;
    modelsHost = id;
    const seq = ++modelsSeq;
    dispatchModel.textContent = '';
    const loading = el('option', '', '读取模型列表…');
    loading.value = '';
    dispatchModel.appendChild(loading);
    dispatchModel.disabled = true;
    try {
      const data = await api(`api/models?host=${encodeURIComponent(id)}`);
      if (seq !== modelsSeq) return;
      paintModelOptions(id, data);
    } catch (err) {
      if (seq !== modelsSeq) return;
      paintModelOptions(id, null);
      showNotice(`模型列表读取失败：${err.message}`, 'error');
    }
  }

  const DIRECTIVE_TOKEN_RE = /(?:\/acw[-:]|\$acw:|acw[-:])([a-z][a-z0-9_-]*)/giu;

  // Resolve a leading directive (or a bare directive chain) into the target +
  // prompt the dispatch API expects.
  function resolveSlashInvocation(prompt) {
    const match = /^\s*\/acw[-:]([a-z][a-z0-9_-]*)([\s\S]*)$/iu.exec(prompt);
    const known = new Set(availableCommands().map((cmd) => cmd.id));
    const tokens = [...prompt.matchAll(DIRECTIVE_TOKEN_RE)].map((m) => m[1].toLowerCase());
    if (match && known.has(match[1].toLowerCase())) {
      const id = match[1].toLowerCase();
      const rest = String(match[2] || '').trim();
      const chainTokens = [...rest.matchAll(DIRECTIVE_TOKEN_RE)].map((m) => m[1].toLowerCase());
      if (id === 'swarm' || chainTokens.length > 0) {
        return { to: 'swarm', prompt: rest || prompt.trim() };
      }
      return { to: id, prompt: rest };
    }
    // A pasted `/acw-* ... /acw-*` chain without an explicit command runs as a swarm.
    if (tokens.length > 1 && known.has('swarm')) {
      return { to: 'swarm', prompt: prompt.trim() };
    }
    return null;
  }

  // Clipboard API is often blocked in embedded webviews / iframes even on a
  // secure localhost origin. Keep a selection-based fallback that runs inside
  // the same click gesture, and always remove the temporary textarea.
  function legacyCopy(text) {
    const tmp = el('textarea');
    tmp.value = text;
    tmp.setAttribute('readonly', '');
    tmp.style.position = 'fixed';
    tmp.style.top = '-1000px';
    tmp.style.opacity = '0';
    app.appendChild(tmp);
    try {
      tmp.select();
      if (tmp.setSelectionRange) tmp.setSelectionRange(0, text.length);
      return Boolean(document.execCommand && document.execCommand('copy') !== false);
    } finally {
      tmp.remove();
    }
  }

  async function copyCommand(host) {
    const command = String(host?.command || '').trim();
    if (!command) {
      showNotice('该宿主暂无可复制的指令', 'error');
      return;
    }
    const text = `${command} `;
    let copied;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      } else {
        copied = legacyCopy(text);
      }
    } catch {
      try {
        copied = legacyCopy(text);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      showNotice(`已复制 ${command}，可粘贴到宿主输入框`, 'ok');
    } else {
      showNotice(`复制失败，请手动复制：${command}`, 'error');
    }
  }

  function selectHost(host) {
    selectedHost = host.id;
    dispatchTo.value = host.id;
    for (const card of hostGrid.children) {
      card.dataset.selected = String(card.dataset.hostId === selectedHost);
    }
    void loadModels(host.id);
    dispatchPrompt.focus();
    showNotice(`已选择 ${host.label}，填写任务指令后发起委派`, 'info');
  }

  async function installHost(host) {
    if (!window.confirm(`将安装 / 更新 ${host.label} 的 acw 插件，可能写入宿主插件目录。继续？`)) {
      return;
    }
    try {
      const res = await api('api/install', {
        method: 'POST',
        body: JSON.stringify({ host: host.id }),
      });
      showNotice(`${host.label} 插件安装完成（${res.results?.length || 0} 项结果）`, 'ok');
      await loadHosts(true);
    } catch (err) {
      showNotice(`安装失败：${err.message}`, 'error');
    }
  }

  async function submitDispatch() {
    const prompt = String(dispatchPrompt.value || '').trim();
    if (!prompt) {
      showNotice('请先填写任务指令', 'error');
      dispatchPrompt.focus();
      return;
    }
    const invocation = resolveSlashInvocation(prompt);
    if (!invocation && /^\/acw(?:[-:]?[a-z0-9_-]*)?\s*$/iu.test(prompt)) {
      showNotice('请填写有效的任务指令', 'error');
      dispatchPrompt.focus();
      return;
    }
    const to = invocation ? invocation.to : dispatchTo.value;
    const effectivePrompt = invocation ? invocation.prompt : prompt;
    if (invocation) syncDispatchTarget(to);
    if (!effectivePrompt) {
      showNotice('请补充任务内容后再发起委派', 'error');
      dispatchPrompt.focus();
      return;
    }
    const body = {
      to,
      prompt: effectivePrompt,
      workspace: currentWorkspace,
    };
    if (dispatchModel.value.trim()) body.model = dispatchModel.value.trim();
    try {
      const res = await api('api/dispatch', { method: 'POST', body: JSON.stringify(body) });
      showNotice(`已发起任务 ${res.job_id || ''}，下方任务面板将在 2 秒内刷新`, 'ok');
      dispatchPrompt.value = '';
    } catch (err) {
      showNotice(`委派失败：${err.message}`, 'error');
    }
  }

  async function submitPlan(btn) {
    const prompt = dispatchPrompt.value.trim();
    if (!prompt) {
      showNotice('请填写复杂任务后再生成执行计划', 'error');
      dispatchPrompt.focus();
      return;
    }
    if (!planPreview) {
      showNotice('执行计划预览组件未加载', 'error');
      return;
    }
    if (btn) {
      btn.disabled = true;
      btn.textContent = '正在生成执行计划…';
    }
    try {
      const res = await api('api/plan', {
        method: 'POST',
        body: JSON.stringify({ prompt, workspace: currentWorkspace }),
      });
      planPreview.setPlan(res.plan);
      dispatchPrompt.value = '';
      const failed = Object.entries(res.connectivity || {})
        .filter(([, item]) => item && item.ok === false)
        .map(([host]) => host);
      const checked = Object.keys(res.connectivity || {}).length;
      const probeNote = checked
        ? `连通性检查 ${checked} 个宿主${failed.length ? `，${failed.join('、')} 不可用已排除` : '，全部可用'}；`
        : '';
      showNotice(
        `已生成执行计划 ${res.plan.plan_id}，${probeNote}请确认流程图后执行`,
        failed.length ? 'warn' : 'ok'
      );
    } catch (err) {
      showNotice(`生成执行计划失败：${err.message}`, 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '生成执行计划';
      }
    }
  }

  async function loadWorkspaces() {
    try {
      const data = await api('api/workspaces');
      workspaceSelect.textContent = '';
      for (const item of data.workspaces || []) {
        const opt = el('option', '', item.workspace);
        opt.value = item.workspace;
        workspaceSelect.appendChild(opt);
      }
      if (!currentWorkspace) currentWorkspace = data.current || '';
      if (!currentSessionId) currentSessionId = data.session_id || '';
      workspaceSelect.value = currentWorkspace;
      homeLabel.textContent = data.home ? `HOME ${data.home}` : '';
    } catch (err) {
      showNotice(`读取工作区失败：${err.message}`, 'error');
    }
  }

  async function loadHosts(refresh) {
    try {
      hostsData = await api(`api/hosts${refresh ? '?refresh=1' : ''}`);
      renderHosts();
      return true;
    } catch (err) {
      showNotice(`宿主扫描失败：${err.message}`, 'error');
      return false;
    }
  }

  async function refreshScan(button) {
    if (button.disabled) return;
    button.disabled = true;
    button.dataset.busy = 'true';
    try {
      const ok = await loadHosts(true);
      if (!ok) return;
      if (statsActive && window.AcwStats) void AcwStats.load(statsView, true);
      const meta = hostsData && hostsData.scan_meta;
      const count = hostsData && hostsData.hosts ? hostsData.hosts.length : 0;
      showNotice(`已重新扫描宿主：${count} 个宿主 · ${meta ? meta.elapsed_ms : 0}ms · LIVE`, 'ok');
    } finally {
      button.disabled = false;
      button.dataset.busy = 'false';
    }
  }

  function toggleStats(button) {
    statsActive = !statsActive;
    statsView.dataset.active = String(statsActive);
    button.dataset.active = String(statsActive);
    button.textContent = statsActive ? '面板' : '大盘';
    mainGrid.hidden = statsActive;
    if (statsActive) void AcwStats.load(statsView, false);
  }

  function buildAdapter() {
    return {
      host: 'agy',
      getInitialState() {
        return { workspaceLabel: currentWorkspace, sessionId: currentSessionId || null };
      },
      subscribe(onUpdate) {
        listeners.add(onUpdate);
        return () => listeners.delete(onUpdate);
      },
      prefillInput(text) {
        dispatchPrompt.value = String(text || '');
        dispatchPrompt.focus();
      },
      fetchBoard({ scope } = {}) {
        const q = new URLSearchParams();
        if (currentWorkspace) q.set('workspace', currentWorkspace);
        if (scope) q.set('scope', scope);
        return api(`api/board?${q.toString()}`);
      },
      fetchDetail(jobId) {
        const q = new URLSearchParams({ id: jobId });
        if (currentWorkspace) q.set('workspace', currentWorkspace);
        return api(`api/job?${q.toString()}`);
      },
      cancelJob(jobId) {
        return api('api/cancel', {
          method: 'POST',
          body: JSON.stringify({ id: jobId, workspace: currentWorkspace }),
        });
      },
    };
  }

  // The embedded board renders its own cards, so inject the delete button from
  // the panel layer and keep it attached across re-renders via an observer.
  function decorateTaskCards() {
    for (const card of boardMount.querySelectorAll('.acw-task-card')) {
      const jobId = card.dataset.jobId;
      if (!jobId || card.querySelector('.panel-task-delete')) continue;
      const btn = el('button', 'panel-task-delete');
      btn.type = 'button';
      btn.title = `删除任务 ${jobId}`;
      btn.setAttribute('aria-label', `删除任务 ${jobId}`);
      btn.innerHTML = TRASH_ICON_SVG;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void deleteTask(jobId);
      });
      // Place it right after the status icon inside the flex row so the two
      // align on the same line. Inserting into .acw-task-right (instead of next
      // to the status node) keeps it intact when board replaces the icon.
      const statusRow = card.querySelector('.acw-task-right') || card;
      statusRow.appendChild(btn);
    }
    // Swarm cards carry their member job ids from the board layer. Inject one
    // delete control per flow that removes the root and every step together.
    for (const card of boardMount.querySelectorAll('.acw-swarm-card')) {
      if (card.querySelector('.panel-task-delete')) continue;
      let ids = [];
      try {
        ids = JSON.parse(card.dataset.flowJobIds || '[]');
      } catch {
        ids = [];
      }
      if (!Array.isArray(ids) || !ids.length) continue;
      const btn = el('button', 'panel-task-delete');
      btn.type = 'button';
      btn.title = `删除蜂群 ${ids.length} 个任务`;
      btn.setAttribute('aria-label', `删除蜂群 ${ids.length} 个任务`);
      btn.innerHTML = TRASH_ICON_SVG;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void deleteJobs(ids);
      });
      const head = card.querySelector('.acw-swarm-card-head') || card;
      head.appendChild(btn);
    }
  }

  async function deleteJobs(ids) {
    if (!window.confirm(`确认永久删除蜂群的 ${ids.length} 个任务？该操作不可撤销。`)) return;
    try {
      const res = await api('api/delete', {
        method: 'POST',
        body: JSON.stringify({ ids, workspace: currentWorkspace }),
      });
      if (!res.ok) throw new Error(res.error || 'Delete failed');
      showNotice(res.message || `已删除 ${res.deleted?.length || ids.length} 个任务`, 'ok');
      if (boardApi && typeof boardApi.refresh === 'function') {
        await boardApi.refresh({ force: true });
      }
    } catch (err) {
      showNotice(`删除失败：${err.message}`, 'error');
    }
  }

  async function deleteTask(jobId) {
    if (!window.confirm(`确认永久删除任务 ${jobId}？该操作不可撤销。`)) return;
    try {
      const res = await api('api/delete', {
        method: 'POST',
        body: JSON.stringify({ id: jobId, workspace: currentWorkspace }),
      });
      if (!res.ok) throw new Error(res.error || 'Delete failed');
      showNotice(res.message || `已删除任务 ${jobId}`, 'ok');
      decorateTaskCards();
      if (boardApi && typeof boardApi.refresh === 'function') {
        await boardApi.refresh({ force: true });
      }
    } catch (err) {
      showNotice(`删除失败：${err.message}`, 'error');
    }
  }

  function normalizeFlowStatus(status) {
    const value = String(status || '').toLowerCase();
    return FLOW_STATUS_COLORS[value] ? value : 'queued';
  }

  function normalizeFlowTarget(raw) {
    const value = String(raw || '')
      .trim()
      .toLowerCase();
    if (value === 'antigravity' || value === 'agy') return 'agy';
    if (value === 'deepseek' || value === 'deepseek-harness' || value === 'dsh') return 'dsh';
    if (value === 'claude-code' || value === 'claude') return 'claude';
    if (Object.prototype.hasOwnProperty.call(HOST_ACCENTS, value)) return value;
    return 'swarm';
  }

  function svgEl(name, attrs) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attrs || {})) {
      node.setAttribute(key, String(value));
    }
    return node;
  }

  function parseStepTitle(title) {
    const match = /(\d+)(?:\.(\d+))?(?:\s*步)?\s*·\s*(.+)$/u.exec(String(title || ''));
    if (!match) return { stage: '', sub: '', target: '' };
    return { stage: match[1], sub: match[2] || '', target: match[3].trim() };
  }

  function taskBriefFromPrompt(raw) {
    const lines = String(raw || '')
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter(Boolean);
    for (const line of lines) {
      if (
        /^\[(?:standing instructions|acw delegation context|acw follow-up[^\]]*|task)\]$/iu.test(
          line
        )
      ) {
        continue;
      }
      if (/^##\s*(?:task|context|background)\s*$/iu.test(line)) continue;
      const plain = line.replace(/^#+\s*/u, '').trim();
      if (plain.length > 1) return plain;
    }
    return '';
  }

  // The board text only carries target + duration. Pull the model version from
  // the same board payload and line it up by step/target so the honeycomb cell
  // can show a real model id instead of guessing from the harness name.
  async function loadFlowModels() {
    const workspace = currentWorkspace;
    if (flowModelsLoadedFor === workspace) return;
    flowModelsLoadedFor = workspace;
    const query = new URLSearchParams({ scope: 'flow' });
    if (workspace) query.set('workspace', workspace);
    try {
      const data = await api(`api/board?${query.toString()}`);
      const byRoot = new Map();
      for (const job of Array.isArray(data && data.jobs) ? data.jobs : []) {
        const rootId = String(job.flow_id || '').trim();
        // Steps only: the flow root is rendered from the card header, and
        // `flow_stage` / `flow_group` are free-form so the board's own sort
        // order is the reliable way to line a step up with its job.
        if (!rootId || rootId === job.id || String(job.target || '') === 'flow') continue;
        const bucket = byRoot.get(rootId) || [];
        bucket.push(job);
        byRoot.set(rootId, bucket);
      }
      for (const bucket of byRoot.values()) {
        bucket.sort(
          (a, b) =>
            Date.parse(String(a.started_at || '')) - Date.parse(String(b.started_at || '')) ||
            String(a.id).localeCompare(String(b.id))
        );
      }
      flowJobsByRoot = byRoot;
      // prompt_preview collapses to "[Standing Instructions]" for flow steps,
      // so read the full prompt of each step to recover its real task brief.
      const detailJobs = [...byRoot.values()].flat().slice(0, 40);
      await Promise.all(
        detailJobs.map(async (job) => {
          try {
            const detailQuery = new URLSearchParams({ id: String(job.id) });
            if (workspace) detailQuery.set('workspace', workspace);
            const detail = await api(`api/job?${detailQuery.toString()}`);
            job.taskBrief = taskBriefFromPrompt(detail && detail.prompt);
          } catch {
            job.taskBrief = '';
          }
        })
      );
    } catch {
      // Keep the sentinel so a failed probe cannot retrigger on every render;
      // a workspace change or explicit refresh will try again.
      return;
    }
    decorateFlowGraphs();
  }

  // Walk the rendered nodes in board order and attach the matching job's task
  // brief and full model id. Root uses its own model field (the flow name).
  function attachFlowJobDetails(root, stages, rootId) {
    const jobs = flowJobsByRoot.get(rootId) || [];
    let cursor = 0;
    if (root) {
      root.model = root.sub.split('·')[0].trim();
      root.prompt = '';
    }
    for (const stage of stages) {
      for (const info of stage.nodes) {
        const job = jobs[cursor] || null;
        cursor += 1;
        info.model = String((job && (job.effective_model || job.model)) || '').trim();
        info.prompt = String((job && (job.taskBrief || job.prompt_preview)) || '').trim();
      }
    }
  }

  function readFlowNode(button, stageLabel, isRoot) {
    const title = (button.querySelector('.acw-swarm-node-title')?.textContent || '').trim();
    const sub = (button.querySelector('.acw-swarm-node-sub')?.textContent || '').trim();
    const state = (button.querySelector('.acw-swarm-node-state')?.textContent || '').trim();
    const parsed = isRoot ? { stage: '', sub: '', target: '' } : parseStepTitle(title);
    const info = {
      title,
      sub,
      state,
      isRoot,
      status: normalizeFlowStatus(button.dataset.status),
      target: isRoot ? 'flow' : sub.split('·')[0].trim() || parsed.target,
      stage: parsed.stage,
      subStep: parsed.sub,
      stageLabel,
      model: '',
      prompt: '',
      button,
    };
    return info;
  }

  function parseFlowPath(path) {
    const stages = [];
    let root = null;
    for (const child of Array.from(path.children || [])) {
      if (child.classList.contains('acw-swarm-node')) {
        const info = readFlowNode(child, '', !root);
        if (!root) root = info;
        else stages.push({ label: '', nodes: [info] });
        continue;
      }
      if (child.classList.contains('acw-swarm-branch')) {
        const label = (child.querySelector('.acw-swarm-branch-label')?.textContent || '').trim();
        const nodes = Array.from(
          child.querySelectorAll('.acw-swarm-branch-steps .acw-swarm-node')
        ).map((node) => readFlowNode(node, label, false));
        if (nodes.length) stages.push({ label, nodes });
      }
    }
    return { root, stages };
  }

  function flowGraphSignature(root, stages) {
    const nodeSig = (info) => [
      info.title,
      info.sub,
      info.state,
      info.status,
      info.model,
      info.prompt,
    ];
    return JSON.stringify([
      root ? nodeSig(root) : null,
      stages.map((stage) => [stage.label, stage.nodes.map(nodeSig)]),
    ]);
  }

  function flowDisplayTitle(info) {
    // Show the board's full step title (e.g. "第 2 步 · cursor"); the cell
    // wraps it instead of abbreviating the task name.
    return String(info.title || '').trim() || info.title;
  }

  function createFlowHex(info, x, y, width, height) {
    const node = el('button', 'panel-flow-hex');
    node.type = 'button';
    node.dataset.status = info.status;
    node.style.left = `${Math.round(x)}px`;
    node.style.top = `${Math.round(y)}px`;
    node.style.width = `${Math.round(width)}px`;
    node.style.height = `${Math.round(height)}px`;
    node.style.setProperty('--hex-accent', FLOW_STATUS_COLORS[info.status]);
    const labelParts = [
      info.stageLabel,
      info.title,
      info.prompt,
      info.model || info.sub,
      info.state,
    ].filter(Boolean);
    node.title = labelParts.join(' · ');

    const rim = el('span', 'panel-hex-rim');
    const face = el('span', 'panel-hex-face');
    const icon = el('span', 'panel-hex-icon');
    const img = el('img');
    img.src = `/icons/${normalizeFlowTarget(info.target)}.svg`;
    img.alt = '';
    img.addEventListener(
      'error',
      () => {
        icon.textContent = '◆';
      },
      { once: true }
    );
    icon.appendChild(img);
    node.append(
      rim,
      face,
      icon,
      el('span', 'panel-hex-title', flowDisplayTitle(info)),
      el('span', 'panel-hex-desc', info.prompt || info.title),
      el('span', 'panel-hex-model panel-mono', info.model || 'inherit'),
      el('span', 'panel-hex-state', info.state)
    );

    // The visible hex is only a proxy: clicking it activates the original
    // board node so step details and focus state stay in one place.
    if (info.button && !info.button.disabled) {
      node.addEventListener('click', () => info.button.click());
    } else {
      node.disabled = true;
    }
    return node;
  }

  function buildFlowGraph(root, stages, cardWidth) {
    const rows = [];
    if (root) rows.push([root]);
    for (const stage of stages) rows.push(stage.nodes);
    if (!rows.length) return null;

    const width = FLOW_HEX_W;
    const height = FLOW_HEX_H;
    // True honeycomb steps: one cell-width between neighbours in a row, three
    // quarters of a cell-height between rows, and a half-column stagger on
    // alternate rows so every cell nests into the row above it.
    const stepX = width + FLOW_HIVE_GAP_X;
    const stepY = height * 0.75 + FLOW_HIVE_GAP_Y;
    // One shared centre column keeps rows of different lengths aligned to the
    // same grid. Centring each row independently makes the hive look scattered.
    const widest = Math.max(...rows.map((row) => row.length), 1);
    const centerColumn = (widest - 1) / 2;

    const placements = [];
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    const track = (point) => {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x + width);
      maxY = Math.max(maxY, point.y + height);
    };

    rows.forEach((row, rowIndex) => {
      const stagger = rowIndex % 2 === 0 ? 0 : 0.5;
      const placed = row.map((info, colIndex) => {
        // Aim at the shared centre, then snap onto this row's half-column grid
        // so the hexagon shares slanted edges with the rows above and below.
        const ideal = centerColumn + (colIndex - (row.length - 1) / 2);
        const column = Math.round(ideal - stagger) + stagger;
        const cx = column * stepX;
        const cy = rowIndex * stepY;
        const point = {
          info,
          cx,
          cy,
          x: cx - width / 2,
          y: cy - height / 2,
        };
        track(point);
        return point;
      });
      placements.push(placed);
    });

    const contentWidth = maxX - minX;
    const contentHeight = maxY - minY;
    const fitWidth = Math.max(260, (cardWidth || 560) - 28);
    const gridWidth = Math.max(fitWidth, contentWidth + 24);
    const gridHeight = contentHeight + 24;
    const offsetX = (gridWidth - contentWidth) / 2 - minX;
    const offsetY = 12 - minY;
    for (const row of placements) {
      for (const point of row) {
        point.x += offsetX;
        point.y += offsetY;
        point.cx += offsetX;
        point.cy += offsetY;
      }
    }

    const graph = el('div', 'panel-flow-graph acw-swarm-fold');
    graph.style.width = `${gridWidth}px`;
    graph.style.height = `${gridHeight}px`;

    const svg = svgEl('svg', {
      class: 'panel-flow-lines',
      width: gridWidth,
      height: gridHeight,
      viewBox: `0 0 ${gridWidth} ${gridHeight}`,
      'aria-hidden': 'true',
    });
    // Direction arrows: one marker per line colour (pending / done). The arrow
    // makes a purely sequential chain's left-right stagger read as an ordered
    // hive rather than loose cells.
    const defs = svgEl('defs');
    for (const [id, fill] of [
      ['panel-flow-arrow', 'rgba(112,160,255,0.9)'],
      ['panel-flow-arrow-done', 'rgba(74,222,156,0.95)'],
    ]) {
      const marker = svgEl('marker', {
        id,
        viewBox: '0 0 10 10',
        refX: 8,
        refY: 5,
        markerWidth: 6,
        markerHeight: 6,
        orient: 'auto-start-reverse',
      });
      marker.appendChild(svgEl('path', { d: 'M 0 1 L 9 5 L 0 9 z', fill }));
      defs.appendChild(marker);
    }
    svg.appendChild(defs);

    // Connect neighbouring hive cells only. A full cross-join between stages
    // turns the graph into a knot of crossing lines; hex adjacency keeps the
    // order readable while a fallback still links every wide-fork child.
    const appendLine = (from, to) => {
      const dx = to.cx - from.cx;
      const dy = to.cy - from.cy;
      const length = Math.hypot(dx, dy) || 1;
      const ux = dx / length;
      const uy = dy / length;
      // End both segments exactly on the hexagon edges. A tight hive leaves a
      // slim seam, so this short span reads as a small arrow in that seam.
      const edge = flowHexEdgeDistance(ux, uy, width / 2);
      const line = svgEl('line', {
        x1: from.cx + ux * edge,
        y1: from.cy + uy * edge,
        x2: to.cx - ux * edge,
        y2: to.cy - uy * edge,
        'marker-end': 'url(#panel-flow-arrow)',
      });
      const done = from.info.status === 'done' && to.info.status === 'done';
      line.dataset.done = String(done);
      if (done) line.setAttribute('marker-end', 'url(#panel-flow-arrow-done)');
      svg.appendChild(line);
    };
    for (let i = 0; i < placements.length - 1; i += 1) {
      const linked = new Set();
      for (const from of placements[i]) {
        for (const to of placements[i + 1]) {
          if (Math.abs(to.cx - from.cx) > stepX * 1.05) continue;
          linked.add(to);
          appendLine(from, to);
        }
      }
      // A cell with no adjacent parent (wide fork) still needs an incoming
      // arrow, so fall back to the closest parent instead of leaving it loose.
      for (const to of placements[i + 1]) {
        if (linked.has(to)) continue;
        let nearest = placements[i][0];
        for (const from of placements[i]) {
          if (Math.abs(from.cx - to.cx) < Math.abs(nearest.cx - to.cx)) nearest = from;
        }
        if (nearest) appendLine(nearest, to);
      }
    }
    graph.appendChild(svg);
    for (const row of placements) {
      for (const point of row) {
        graph.appendChild(createFlowHex(point.info, point.x, point.y, width, height));
      }
    }
    return graph;
  }

  function decorateFlowGraphs() {
    void loadFlowModels();
    for (const card of boardMount.querySelectorAll('.acw-swarm-card')) {
      const path = card.querySelector('.acw-swarm-path');
      if (!path) continue;
      const { root, stages } = parseFlowPath(path);
      if (!root && !stages.length) continue;
      const rootId = (card.querySelector('.acw-swarm-id')?.textContent || '').trim();
      attachFlowJobDetails(root, stages, rootId);
      const signature = flowGraphSignature(root, stages);
      const previous = card.querySelector('.panel-flow-graph');
      if (previous && previous.dataset.signature === signature) continue;
      const graph = buildFlowGraph(root, stages, card.clientWidth || boardMount.clientWidth);
      if (!graph) continue;
      graph.dataset.signature = signature;
      // The honeycomb is part of the collapsible body. A freshly injected (or
      // signature-refreshed) overlay must adopt the card's current expanded
      // state, otherwise it stays visible on a collapsed swarm row.
      graph.hidden = card.dataset.expanded !== 'true';
      if (previous) previous.replaceWith(graph);
      else card.insertBefore(graph, card.querySelector('.acw-swarm-current'));
    }
  }

  function watchTaskCards() {
    decorateTaskCards();
    decorateFlowGraphs();
    if (typeof MutationObserver !== 'function') return;
    const observer = new MutationObserver(() => {
      decorateTaskCards();
      decorateFlowGraphs();
    });
    observer.observe(boardMount, { childList: true, subtree: true });
  }

  function mountBoard() {
    const Board = typeof AcwBoard !== 'undefined' ? AcwBoard : window.AcwBoard;
    if (!Board || typeof Board.mount !== 'function') {
      showNotice('任务面板组件未加载（board.js 缺失）', 'error');
      return;
    }
    boardApi = Board.mount(boardMount, buildAdapter());
    watchTaskCards();
  }

  async function boot() {
    document.body.append(noticeEl);
    app.append(buildTopbar(), mainGrid, statsView, buildFooter());
    workspaceSelect.addEventListener('change', () => {
      currentWorkspace = workspaceSelect.value;
      flowJobsByRoot = new Map();
      flowModelsLoadedFor = null;
      if (window.AcwProgress) void window.AcwProgress.setWorkspace(currentWorkspace, progressView);
      for (const fn of listeners) {
        try {
          fn({ workspaceLabel: currentWorkspace, sessionId: currentSessionId || null });
        } catch {
          /* ignore subscriber errors */
        }
      }
      showNotice(`已切换工作区：${currentWorkspace}`, 'info');
    });
    dispatchTo.addEventListener('change', () => void loadModels(dispatchTo.value));
    await loadWorkspaces();
    await loadHosts(false);
    mountBoard();
    if (window.AcwProgress) {
      window.AcwProgress.mount(progressView, {
        api,
        workspace: currentWorkspace,
        pollMs: 5000,
      });
    }
    if (new URLSearchParams(window.location.search).get('view') === 'stats') {
      const btn = document.querySelector('.panel-stats-btn');
      if (btn) toggleStats(btn);
    }
  }

  void boot();
})();
