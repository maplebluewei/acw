/* global window, document, fetch, URLSearchParams, navigator, AcwBoard, MutationObserver, setTimeout, clearTimeout */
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
  const noticeEl = el('div', 'panel-notice');
  noticeEl.hidden = true;
  const workspaceSelect = el('select');
  const homeLabel = el('span', 'panel-home-chip panel-mono');
  const scanMeta = el('span', 'panel-section-meta panel-mono');
  const hostGrid = el('div', 'panel-host-grid');
  const dispatchTo = el('select');
  const dispatchPrompt = el('textarea');
  const dispatchReadonly = el('input');
  dispatchReadonly.type = 'checkbox';
  const dispatchModel = el('input');
  dispatchModel.type = 'text';
  dispatchModel.placeholder = '可选，继承宿主默认';
  const dispatchEffort = el('input');
  dispatchEffort.type = 'text';
  dispatchEffort.placeholder = 'low/medium/high/xhigh/max';
  const boardMount = el('div');
  boardMount.id = 'acw-board-mount';
  const globalCard = el('div', 'panel-card');
  globalCard.hidden = true;
  const globalList = el('div', 'panel-global-list');

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showNotice(text, kind) {
    noticeEl.textContent = String(text || '');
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
    refreshBtn.addEventListener('click', () => void loadHosts(true));
    const globalBtn = el('button', 'panel-btn', '全局任务');
    globalBtn.type = 'button';
    globalBtn.addEventListener('click', () => void toggleGlobal(globalBtn));
    const spacer = el('div', 'panel-spacer');
    bar.append(
      brand,
      el('span', 'panel-topbar-divider'),
      wsField,
      homeLabel,
      spacer,
      refreshBtn,
      globalBtn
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
    grid.append(field('推理强度', dispatchEffort));
    const checkWrap = el('div', 'panel-field');
    const inline = el('div', 'panel-inline');
    inline.append(dispatchReadonly, el('span', '', '只读（不修改文件）'));
    checkWrap.append(el('span', '', '权限'), inline);
    grid.append(checkWrap);
    grid.append(field('任务指令', dispatchPrompt, true));
    const actions = el('div', 'panel-dispatch-actions');
    const submit = el('button', 'panel-btn panel-btn-primary', '发起委派 →');
    submit.type = 'button';
    submit.addEventListener('click', () => void submitDispatch());
    actions.append(submit);
    card.append(head, grid, actions);
    return card;
  }

  function buildBoardCard() {
    const card = el('div', 'panel-card panel-board-card');
    card.append(
      sectionHead('03 / TASKS', '任务面板', '三视图 / 本会话 / 工作区 / 工作流'),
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

  function buildGlobalCard() {
    globalCard.append(
      sectionHead('04 / AGGREGATE', '全局任务', '跨工作区汇总 ~/.acw/trajectories'),
      globalList
    );
    return globalCard;
  }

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
    const badge = el('span', 'panel-badge', STATUS_LABELS[host.status] || host.status);
    badge.dataset.status = host.status;
    head.append(hostIcon(host.id), names);
    card.append(head);
    const metaRow = el('div', 'panel-host-meta-row');
    metaRow.append(el('span', 'panel-host-version panel-mono', hostVersion(host)), badge);
    card.append(metaRow);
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
      const opt = el('option', '', `${host.label} (${host.id})`);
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
    const meta = hostsData && hostsData.scan_meta;
    scanMeta.textContent = meta
      ? `${hosts.length} HOSTS · ${meta.elapsed_ms}ms · ${meta.cached ? 'CACHED' : 'LIVE'}`
      : '';
    if (meta) homeLabel.textContent = `HOME ${meta.home}`;
  }

  async function copyCommand(host) {
    const text = `${host.command} `;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const tmp = el('textarea');
        tmp.value = text;
        app.appendChild(tmp);
        tmp.select();
        document.execCommand('copy');
        tmp.remove();
      }
      showNotice(`已复制 ${text.trim()}，可粘贴到宿主输入框`, 'ok');
    } catch {
      showNotice('复制失败，请手动复制指令', 'error');
    }
  }

  function selectHost(host) {
    selectedHost = host.id;
    dispatchTo.value = host.id;
    for (const card of hostGrid.children) {
      card.dataset.selected = String(card.dataset.hostId === selectedHost);
    }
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
    const body = {
      to: dispatchTo.value,
      prompt,
      workspace: currentWorkspace,
      readonly: dispatchReadonly.checked,
    };
    if (dispatchModel.value.trim()) body.model = dispatchModel.value.trim();
    if (dispatchEffort.value.trim()) body.effort = dispatchEffort.value.trim();
    try {
      const res = await api('api/dispatch', { method: 'POST', body: JSON.stringify(body) });
      showNotice(`已发起任务 ${res.job_id || ''}，下方任务面板将在 2 秒内刷新`, 'ok');
      dispatchPrompt.value = '';
    } catch (err) {
      showNotice(`委派失败：${err.message}`, 'error');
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
    } catch (err) {
      showNotice(`宿主扫描失败：${err.message}`, 'error');
    }
  }

  async function toggleGlobal(button) {
    globalCard.hidden = !globalCard.hidden;
    button.dataset.active = String(!globalCard.hidden);
    if (globalCard.hidden) return;
    try {
      const data = await api('api/aggregate');
      globalList.textContent = '';
      for (const job of data.jobs || []) {
        const row = el('div', 'panel-global-row');
        row.dataset.status = job.status || '';
        row.append(
          el('span', 'panel-global-status', `${job.target || 'job'} · ${job.status}`),
          el('span', 'panel-mono', job.id),
          el('span', 'panel-global-path panel-mono', job.workspace_root || job.trajectory_dir || '')
        );
        globalList.appendChild(row);
      }
      showNotice(`全局任务 ${globalList.children.length} 条`, 'info');
    } catch (err) {
      showNotice(`读取全局任务失败：${err.message}`, 'error');
    }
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

  function watchTaskCards() {
    decorateTaskCards();
    if (typeof MutationObserver !== 'function') return;
    const observer = new MutationObserver(() => decorateTaskCards());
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
    app.append(buildTopbar(), noticeEl, buildMainGrid(), buildGlobalCard(), buildFooter());
    workspaceSelect.addEventListener('change', () => {
      currentWorkspace = workspaceSelect.value;
      for (const fn of listeners) {
        try {
          fn({ workspaceLabel: currentWorkspace, sessionId: currentSessionId || null });
        } catch {
          /* ignore subscriber errors */
        }
      }
      showNotice(`已切换工作区：${currentWorkspace}`, 'info');
    });
    await loadWorkspaces();
    await loadHosts(false);
    mountBoard();
  }

  void boot();
})();
