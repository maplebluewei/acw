/* global document, navigator, localStorage, IntersectionObserver, setTimeout, clearTimeout, setInterval, clearInterval */
const AcwBoard = (function () {
  const RUNNING_POLL_MS = 2000;
  const IDLE_POLL_MS = 8000;
  const TICK_MS = 1000;
  const LANG_STORAGE_KEY = 'acw-board-lang';
  const CAP_STORAGE_KEY = 'acw-board-cap-open';
  const FLOW_GROUP_LIMIT = 50;

  const I18N = {
    zh: {
      capSub: '跨宿主异步编排',
      capHintCopy: '点击任意工具复制指令',
      capHintInsert: '点击任意工具填入下方输入框',
      tasksTitle: '委派任务',
      scopeSession: '本会话',
      scopeWorkspace: '工作区',
      emptySessionTitle: '当前会话暂无委派任务',
      emptySessionSub: '同工作区其他会话仍有委派记录。',
      emptyWorkspaceTitle: '当前工作区暂无委派任务',
      emptyWorkspaceSub:
        '通过 AxisCrossWeave 向 agy / codex / claude / dsh / grok / cursor / kiro 派发任务或运行 /acw-swarm 蜂群时，会实时显示在这里。',
      waitingSessionTitle: '等待打开会话',
      showWorkspaceBtn: (n) => `查看工作区全部 (${n})`,
      emptyFlowTitle: '当前工作区暂无蜂群',
      emptyFlowSub: '运行 /acw-swarm 后，蜂群执行路径与状态会显示在这里。',
      queryLabel: '提问',
      replyLabel: '回复',
      expandText: '展开阅读',
      collapseText: '收起',
      copyText: '复制',
      copiedInline: '已复制',
      insertedInline: '已填入',
      loadingDetail: '正在读取记录…',
      noReplyYet: '正在等待目标助手输出…',
      liveWaiting: '等待首个工具调用…',
      continueCopy: '复制续接命令',
      continueInsert: '继续追问 · 填入输入框',
      traceCopy: '复制追踪命令',
      traceInsert: '查看追踪 · 填入输入框',
      cancelBtn: '停止任务',
      cancelingBtn: '正在停止…',
      readOnly: '只读',
      thisSession: '本会话',
      justNow: '刚刚',
      minsAgo: (m) => `${m} 分钟前`,
      todayAt: (hm) => `今天 ${hm}`,
      yesterdayAt: (hm) => `昨天 ${hm}`,
      refreshTip: '刷新当前工作区委派记录',
      modelTitleExplicit: (m) => `模型：${bareModelId(m)}`,
      modelTitleEffective: (m, s) =>
        `模型：继承宿主 CLI 默认（acw 未向 CLI 指定 --model），派发时探测为 ${bareModelId(m)}（来源：${s || 'unknown'}）`,
      modelTitleInherit: () => '模型：未指定，继承宿主 CLI 默认（acw 未记录具体型号）',
      modelTitleFlow: (n) => `蜂群：${n}（此处显示的是蜂群名，不是模型）`,
      flowTitle: '蜂群',
      flowStep: (n, target) => `第 ${n} 步 · ${target}`,
      flowBranchStep: (stage, sub, target) => `${stage}.${sub} · ${target}`,
      flowParallelStage: (n, count) => `第 ${n} 步 · 并行 ${count} 项`,
      flowParallel: '并行',
      flowRunning: '进行中',
      flowQueued: '等待中',
      flowDone: '已完成',
      flowFailed: '失败',
      flowCanceled: '已停止',
      flowAttention: '需关注',
      flowCurrent: (phase) => `当前：${phase}`,
      flowMeta: (steps, duration) => `${steps} 个步骤 · ${duration}`,
      flowInspect: '查看步骤详情',
      flowLocate: '查看任务',
      flowStepEmpty: '暂无步骤摘要',
      flowNoPhase: '等待阶段更新',
      flowExpand: '展开蜂群详情',
      flowCollapse: '收起蜂群详情',
    },
    en: {
      capSub: 'Cross-harness delegation',
      capHintCopy: 'Click any target to copy its command',
      capHintInsert: 'Click any target to insert into input',
      tasksTitle: 'Tasks',
      scopeSession: 'Session',
      scopeWorkspace: 'Workspace',
      emptySessionTitle: 'No tasks in this session',
      emptySessionSub: 'Tasks delegated from other sessions exist in this workspace.',
      emptyWorkspaceTitle: 'No delegated tasks yet',
      emptyWorkspaceSub:
        'Tasks dispatched via AxisCrossWeave to agy, codex, claude, dsh, grok, cursor, kiro, or swarm runs appear here.',
      waitingSessionTitle: 'Waiting for active session',
      showWorkspaceBtn: (n) => `Show workspace (${n})`,
      emptyFlowTitle: 'No swarms in this workspace',
      emptyFlowSub: 'Run /acw-swarm to see execution paths and status here.',
      queryLabel: 'Query',
      replyLabel: 'Reply',
      expandText: 'Expand',
      collapseText: 'Collapse',
      copyText: 'Copy',
      copiedInline: 'Copied',
      insertedInline: 'Inserted',
      loadingDetail: 'Loading record…',
      noReplyYet: 'Waiting for target output…',
      liveWaiting: 'Waiting for first tool call…',
      continueCopy: 'Copy continue',
      continueInsert: 'Continue in input',
      traceCopy: 'Copy trace',
      traceInsert: 'Inspect trace',
      cancelBtn: 'Cancel',
      cancelingBtn: 'Canceling…',
      readOnly: 'read-only',
      thisSession: 'this session',
      justNow: 'Just now',
      minsAgo: (m) => `${m}m ago`,
      todayAt: (hm) => `Today ${hm}`,
      yesterdayAt: (hm) => `Yesterday ${hm}`,
      refreshTip: 'Refresh workspace delegations',
      modelTitleExplicit: (m) => `Model: ${bareModelId(m)}`,
      modelTitleEffective: (m, s) =>
        `Model: inherits the host CLI default (acw did not pass --model), probed as ${bareModelId(m)} at dispatch ` +
        `(source: ${s || 'unknown'})`,
      modelTitleInherit: () =>
        'Model: not specified, inherits the host CLI default (exact model not recorded)',
      modelTitleFlow: (n) => `Swarm: ${n} (this is a swarm name, not a model)`,
      flowTitle: 'Swarms',
      flowStep: (n, target) => `Step ${n} · ${target}`,
      flowBranchStep: (stage, sub, target) => `${stage}.${sub} · ${target}`,
      flowParallelStage: (n, count) => `Step ${n} · ${count} parallel`,
      flowParallel: 'parallel',
      flowRunning: 'Running',
      flowQueued: 'Queued',
      flowDone: 'Completed',
      flowFailed: 'Failed',
      flowCanceled: 'Canceled',
      flowAttention: 'Attention',
      flowCurrent: (phase) => `Current: ${phase}`,
      flowMeta: (steps, duration) => `${steps} steps · ${duration}`,
      flowInspect: 'Inspect step',
      flowLocate: 'Locate task',
      flowStepEmpty: 'No step summary',
      flowNoPhase: 'Waiting for phase update',
      flowExpand: 'Expand swarm details',
      flowCollapse: 'Collapse swarm details',
    },
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgNode(markup) {
    const wrap = document.createElement('span');
    wrap.innerHTML = markup;
    return wrap.firstChild;
  }

  function pixelRowsSvg(rows, width, height, viewBox) {
    const rects = [];
    for (let y = 0; y < rows.length; y += 1) {
      const row = rows[y];
      let x = 0;
      while (x < row.length) {
        if (row[x] !== 'X') {
          x += 1;
          continue;
        }
        let end = x;
        while (end < row.length && row[end] === 'X') end += 1;
        rects.push(`<rect x="${x * 2}" y="${y * 2}" width="${(end - x) * 2}" height="2"/>`);
        x = end;
      }
    }
    return (
      `<svg width="${width}" height="${height}" viewBox="${viewBox}" shape-rendering="crispEdges" ` +
      `fill="currentColor" aria-hidden="true" style="flex:none;display:block">${rects.join('')}</svg>`
    );
  }

  const PIXEL_ACW_SVG =
    '<svg width="17" height="17" viewBox="0 0 20 20" fill="none" shape-rendering="crispEdges" aria-hidden="true">' +
    '<g fill="#3B35B5"><rect x="3" y="1" width="14" height="1"/><rect x="2" y="2" width="16" height="1"/>' +
    '<rect x="0" y="3" width="20" height="4"/><rect x="5" y="7" width="10" height="1"/>' +
    '<rect x="7" y="8" width="6" height="1"/><rect x="8" y="9" width="4" height="1"/>' +
    '<rect x="9" y="10" width="2" height="1"/><rect x="0" y="13" width="2" height="1"/>' +
    '<rect x="18" y="13" width="2" height="1"/><rect x="0" y="14" width="4" height="1"/>' +
    '<rect x="16" y="14" width="4" height="1"/><rect x="0" y="15" width="5" height="1"/>' +
    '<rect x="15" y="15" width="5" height="1"/><rect x="0" y="16" width="6" height="1"/>' +
    '<rect x="14" y="16" width="6" height="1"/><rect x="1" y="17" width="5" height="1"/>' +
    '<rect x="14" y="17" width="5" height="1"/><rect x="2" y="18" width="5" height="1"/>' +
    '<rect x="13" y="18" width="5" height="1"/><rect x="3" y="19" width="4" height="1"/>' +
    '<rect x="13" y="19" width="4" height="1"/></g>' +
    '<g fill="#4C46CC"><rect x="3" y="0" width="14" height="1"/><rect x="2" y="1" width="1" height="1"/>' +
    '<rect x="17" y="1" width="1" height="1"/><rect x="1" y="2" width="1" height="1"/>' +
    '<rect x="18" y="2" width="1" height="1"/></g>' +
    '<g fill="#00C48C"><rect x="0" y="7" width="5" height="1"/><rect x="0" y="8" width="7" height="1"/>' +
    '<rect x="0" y="9" width="8" height="1"/><rect x="0" y="10" width="9" height="1"/>' +
    '<rect x="0" y="11" width="10" height="1"/><rect x="0" y="12" width="9" height="1"/>' +
    '<rect x="2" y="13" width="6" height="1"/><rect x="4" y="14" width="4" height="1"/>' +
    '<rect x="5" y="15" width="3" height="1"/><rect x="6" y="16" width="1" height="2"/></g>' +
    '<g fill="#00B4FF"><rect x="15" y="7" width="5" height="1"/><rect x="13" y="8" width="7" height="1"/>' +
    '<rect x="12" y="9" width="8" height="1"/><rect x="11" y="10" width="9" height="1"/>' +
    '<rect x="10" y="11" width="10" height="1"/><rect x="11" y="12" width="9" height="1"/>' +
    '<rect x="12" y="13" width="6" height="1"/><rect x="12" y="14" width="4" height="1"/>' +
    '<rect x="12" y="15" width="3" height="1"/><rect x="13" y="16" width="1" height="2"/></g>' +
    '<g fill="#FFE03D"><rect x="9" y="12" width="2" height="1"/><rect x="8" y="13" width="4" height="3"/>' +
    '<rect x="7" y="16" width="6" height="4"/></g></svg>';

  const TARGET_PIXEL_SVGS = {
    agy:
      '<svg width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#3D85FC"><rect x="9" y="8" width="1" height="1"/><rect x="10" y="9" width="1" height="1"/>' +
      '<rect x="10" y="10" width="2" height="1"/><rect x="11" y="11" width="2" height="1"/>' +
      '<rect x="12" y="12" width="2" height="1"/></g>' +
      '<g fill="#64B6F5"><rect x="6" y="8" width="1" height="1"/><rect x="4" y="10" width="2" height="1"/>' +
      '<rect x="4" y="11" width="1" height="1"/><rect x="2" y="12" width="2" height="1"/></g>' +
      '<g fill="#85C64E"><rect x="5" y="4" width="1" height="1"/><rect x="5" y="5" width="2" height="1"/>' +
      '<rect x="4" y="6" width="2" height="1"/><rect x="4" y="7" width="1" height="1"/><rect x="4" y="8" width="1" height="1"/></g>' +
      '<g fill="#F6912E"><rect x="7" y="2" width="2" height="1"/><rect x="7" y="3" width="2" height="1"/>' +
      '<rect x="7" y="4" width="2" height="1"/><rect x="8" y="5" width="1" height="1"/></g>' +
      '<g fill="#955FA5"><rect x="9" y="6" width="3" height="1"/><rect x="11" y="7" width="1" height="1"/>' +
      '<rect x="11" y="8" width="1" height="1"/></g>' +
      '<g fill="#EF5441"><rect x="9" y="3" width="1" height="1"/><rect x="9" y="4" width="2" height="1"/>' +
      '<rect x="9" y="5" width="2" height="1"/></g>' +
      '<g fill="#6C73D8"><rect x="9" y="7" width="2" height="1"/><rect x="10" y="8" width="1" height="1"/>' +
      '<rect x="11" y="9" width="1" height="1"/><rect x="12" y="10" width="1" height="1"/></g>' +
      '<g fill="#D9B031"><rect x="6" y="3" width="1" height="1"/><rect x="6" y="4" width="1" height="1"/>' +
      '<rect x="7" y="5" width="1" height="1"/></g>' +
      '<g fill="#43AEAA"><rect x="6" y="6" width="1" height="1"/><rect x="5" y="7" width="2" height="1"/>' +
      '<rect x="5" y="8" width="1" height="1"/><rect x="4" y="9" width="2" height="1"/>' +
      '<rect x="3" y="10" width="1" height="1"/><rect x="3" y="11" width="1" height="1"/></g></svg>',
    codex:
      '<svg width="16" height="16" viewBox="0 0 20 20" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#B1A7FF"><rect x="6" y="1" width="4" height="1"/><rect x="5" y="2" width="6" height="1"/>' +
      '<rect x="5" y="3" width="10" height="1"/></g>' +
      '<g fill="#8FA2FF"><rect x="4" y="4" width="12" height="1"/><rect x="2" y="5" width="15" height="1"/>' +
      '<rect x="1" y="6" width="16" height="1"/><rect x="1" y="7" width="16" height="1"/></g>' +
      '<g fill="#6E89FF"><rect x="1" y="8" width="5" height="1"/><rect x="8" y="8" width="9" height="1"/>' +
      '<rect x="1" y="9" width="6" height="1"/><rect x="9" y="9" width="9" height="1"/>' +
      '<rect x="2" y="10" width="6" height="1"/><rect x="10" y="10" width="9" height="1"/>' +
      '<rect x="3" y="11" width="4" height="1"/><rect x="9" y="11" width="10" height="1"/></g>' +
      '<g fill="#5064FF"><rect x="3" y="12" width="3" height="1"/><rect x="8" y="12" width="3" height="1"/>' +
      '<rect x="15" y="12" width="4" height="1"/><rect x="3" y="13" width="16" height="1"/>' +
      '<rect x="3" y="14" width="15" height="1"/><rect x="4" y="15" width="12" height="1"/></g>' +
      '<g fill="#3941FF"><rect x="5" y="16" width="10" height="1"/><rect x="9" y="17" width="6" height="1"/>' +
      '<rect x="10" y="18" width="4" height="1"/></g>' +
      '<g fill="#FFFFFF"><rect x="6" y="8" width="2" height="1"/><rect x="7" y="9" width="2" height="1"/>' +
      '<rect x="8" y="10" width="2" height="1"/><rect x="7" y="11" width="2" height="1"/>' +
      '<rect x="6" y="12" width="2" height="1"/><rect x="11" y="12" width="4" height="1"/></g></svg>',
    claude:
      '<svg width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#D97757"><rect x="2" y="3" width="12" height="1"/><rect x="2" y="4" width="12" height="1"/>' +
      '<rect x="2" y="5" width="2" height="1"/><rect x="5" y="5" width="6" height="1"/>' +
      '<rect x="12" y="5" width="2" height="1"/><rect x="2" y="6" width="2" height="1"/>' +
      '<rect x="5" y="6" width="6" height="1"/><rect x="12" y="6" width="2" height="1"/>' +
      '<rect x="0" y="7" width="16" height="1"/><rect x="0" y="8" width="16" height="1"/>' +
      '<rect x="2" y="9" width="12" height="1"/><rect x="2" y="10" width="12" height="1"/>' +
      '<rect x="3" y="11" width="1" height="1"/><rect x="5" y="11" width="1" height="1"/>' +
      '<rect x="10" y="11" width="1" height="1"/><rect x="12" y="11" width="1" height="1"/>' +
      '<rect x="3" y="12" width="1" height="1"/><rect x="5" y="12" width="1" height="1"/>' +
      '<rect x="10" y="12" width="1" height="1"/><rect x="12" y="12" width="1" height="1"/></g></svg>',
    dsh:
      '<svg width="17" height="15" viewBox="0 0 22 20" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#5B6E8C"><rect x="10" y="2" width="2" height="1"/><rect x="15" y="2" width="1" height="1"/>' +
      '<rect x="4" y="3" width="7" height="1"/><rect x="15" y="3" width="2" height="1"/>' +
      '<rect x="20" y="3" width="2" height="1"/><rect x="2" y="4" width="5" height="1"/>' +
      '<rect x="15" y="4" width="1" height="1"/><rect x="19" y="4" width="2" height="1"/>' +
      '<rect x="1" y="5" width="3" height="1"/><rect x="1" y="6" width="2" height="1"/></g>' +
      '<g fill="#4285F4"><rect x="7" y="4" width="5" height="1"/><rect x="16" y="4" width="2" height="1"/>' +
      '<rect x="21" y="4" width="1" height="1"/><rect x="4" y="5" width="9" height="1"/>' +
      '<rect x="16" y="5" width="5" height="1"/><rect x="3" y="6" width="11" height="1"/>' +
      '<rect x="16" y="6" width="4" height="1"/><rect x="0" y="7" width="15" height="1"/>' +
      '<rect x="16" y="7" width="3" height="1"/><rect x="0" y="8" width="2" height="1"/>' +
      '<rect x="5" y="8" width="7" height="1"/><rect x="14" y="8" width="4" height="1"/>' +
      '<rect x="0" y="9" width="2" height="1"/><rect x="7" y="9" width="6" height="1"/>' +
      '<rect x="15" y="9" width="3" height="1"/><rect x="0" y="10" width="2" height="1"/>' +
      '<rect x="8" y="10" width="3" height="1"/><rect x="12" y="10" width="2" height="1"/>' +
      '<rect x="15" y="10" width="3" height="1"/><rect x="9" y="11" width="5" height="1"/>' +
      '<rect x="10" y="12" width="3" height="1"/></g>' +
      '<g fill="#2554A8"><rect x="0" y="11" width="2" height="1"/><rect x="14" y="11" width="3" height="1"/>' +
      '<rect x="1" y="12" width="2" height="1"/><rect x="13" y="12" width="3" height="1"/>' +
      '<rect x="1" y="13" width="2" height="1"/><rect x="11" y="13" width="4" height="1"/>' +
      '<rect x="2" y="14" width="2" height="1"/><rect x="7" y="14" width="2" height="1"/>' +
      '<rect x="12" y="14" width="4" height="1"/><rect x="3" y="15" width="14" height="1"/>' +
      '<rect x="4" y="16" width="9" height="1"/><rect x="6" y="17" width="6" height="1"/></g>' +
      '<g fill="#FFFFFF"><rect x="2" y="8" width="3" height="1"/><rect x="12" y="8" width="2" height="1"/>' +
      '<rect x="2" y="9" width="5" height="1"/><rect x="13" y="9" width="2" height="1"/>' +
      '<rect x="2" y="10" width="6" height="1"/><rect x="11" y="10" width="1" height="1"/>' +
      '<rect x="14" y="10" width="1" height="1"/><rect x="2" y="11" width="7" height="1"/>' +
      '<rect x="3" y="12" width="7" height="1"/><rect x="3" y="13" width="8" height="1"/>' +
      '<rect x="4" y="14" width="3" height="1"/><rect x="9" y="14" width="3" height="1"/></g></svg>',
    grok:
      '<svg width="16" height="16" viewBox="0 0 20 20" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#475569"><rect x="4" y="0" width="12" height="1"/><rect x="2" y="1" width="2" height="1"/>' +
      '<rect x="16" y="1" width="2" height="1"/><rect x="1" y="2" width="1" height="2"/>' +
      '<rect x="18" y="2" width="1" height="2"/><rect x="0" y="4" width="1" height="6"/>' +
      '<rect x="19" y="4" width="1" height="6"/></g>' +
      '<g fill="#334155"><rect x="4" y="1" width="12" height="1"/><rect x="0" y="10" width="1" height="6"/>' +
      '<rect x="19" y="10" width="1" height="6"/><rect x="1" y="16" width="1" height="2"/>' +
      '<rect x="18" y="16" width="1" height="2"/><rect x="2" y="18" width="2" height="1"/>' +
      '<rect x="16" y="18" width="2" height="1"/><rect x="4" y="19" width="12" height="1"/></g>' +
      '<g fill="#1E293B"><rect x="2" y="2" width="16" height="1"/><rect x="2" y="3" width="14" height="1"/>' +
      '<rect x="17" y="3" width="1" height="1"/><rect x="1" y="4" width="7" height="1"/>' +
      '<rect x="13" y="4" width="2" height="1"/><rect x="17" y="4" width="2" height="1"/>' +
      '<rect x="1" y="5" width="5" height="1"/><rect x="12" y="5" width="2" height="1"/>' +
      '<rect x="16" y="5" width="3" height="1"/><rect x="1" y="6" width="4" height="2"/>' +
      '<rect x="8" y="6" width="5" height="1"/><rect x="7" y="7" width="5" height="1"/>' +
      '<rect x="15" y="6" width="4" height="2"/><rect x="1" y="8" width="3" height="2"/>' +
      '<rect x="6" y="8" width="5" height="1"/><rect x="13" y="8" width="1" height="1"/>' +
      '<rect x="6" y="9" width="4" height="1"/><rect x="12" y="9" width="2" height="1"/>' +
      '<rect x="16" y="8" width="3" height="2"/></g>' +
      '<g fill="#0F172A"><rect x="1" y="10" width="3" height="2"/><rect x="6" y="10" width="3" height="1"/>' +
      '<rect x="11" y="10" width="3" height="1"/><rect x="6" y="11" width="8" height="1"/>' +
      '<rect x="16" y="10" width="3" height="2"/><rect x="1" y="12" width="4" height="2"/>' +
      '<rect x="7" y="12" width="6" height="1"/><rect x="7" y="13" width="5" height="1"/>' +
      '<rect x="15" y="12" width="4" height="2"/><rect x="1" y="14" width="3" height="1"/>' +
      '<rect x="6" y="14" width="2" height="1"/><rect x="14" y="14" width="5" height="1"/>' +
      '<rect x="1" y="15" width="2" height="1"/><rect x="5" y="15" width="2" height="1"/>' +
      '<rect x="12" y="15" width="7" height="1"/><rect x="2" y="16" width="1" height="1"/>' +
      '<rect x="4" y="16" width="14" height="1"/><rect x="2" y="17" width="16" height="1"/>' +
      '<rect x="4" y="18" width="12" height="1"/></g>' +
      '<g fill="#CBD5E1"><rect x="12" y="4" width="1" height="1"/><rect x="9" y="10" width="1" height="1"/>' +
      '<rect x="7" y="15" width="1" height="1"/></g>' +
      '<g fill="#FFFFFF"><rect x="16" y="3" width="1" height="1"/><rect x="8" y="4" width="4" height="1"/>' +
      '<rect x="15" y="4" width="2" height="1"/><rect x="6" y="5" width="6" height="1"/>' +
      '<rect x="14" y="5" width="2" height="1"/><rect x="5" y="6" width="3" height="1"/>' +
      '<rect x="13" y="6" width="2" height="1"/><rect x="5" y="7" width="2" height="1"/>' +
      '<rect x="12" y="7" width="3" height="1"/><rect x="4" y="8" width="2" height="4"/>' +
      '<rect x="11" y="8" width="2" height="1"/><rect x="10" y="9" width="2" height="1"/>' +
      '<rect x="10" y="10" width="1" height="1"/><rect x="14" y="8" width="2" height="4"/>' +
      '<rect x="5" y="12" width="2" height="2"/><rect x="13" y="12" width="2" height="1"/>' +
      '<rect x="12" y="13" width="3" height="1"/><rect x="4" y="14" width="2" height="1"/>' +
      '<rect x="8" y="14" width="6" height="1"/><rect x="3" y="15" width="2" height="1"/>' +
      '<rect x="8" y="15" width="4" height="1"/><rect x="3" y="16" width="1" height="1"/></g></svg>',
    cursor:
      '<svg width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#F1F5F9"><rect x="7" y="1" width="2" height="1"/><rect x="6" y="2" width="4" height="1"/>' +
      '<rect x="5" y="3" width="6" height="1"/><rect x="4" y="4" width="8" height="1"/>' +
      '<rect x="3" y="5" width="10" height="1"/><rect x="2" y="6" width="12" height="1"/>' +
      '<rect x="1" y="7" width="14" height="1"/></g>' +
      '<g fill="#A8B3C4"><rect x="2" y="8" width="12" height="1"/><rect x="3" y="9" width="10" height="1"/>' +
      '<rect x="4" y="10" width="8" height="1"/><rect x="5" y="11" width="6" height="1"/>' +
      '<rect x="6" y="12" width="4" height="1"/><rect x="7" y="13" width="2" height="1"/></g></svg>',
    kiro:
      '<svg width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">' +
      '<g fill="#7C3AED"><rect x="3" y="2" width="3" height="12"/></g>' +
      '<g fill="#A78BFA"><rect x="6" y="6" width="2" height="2"/><rect x="7" y="5" width="2" height="2"/>' +
      '<rect x="8" y="4" width="2" height="2"/><rect x="9" y="3" width="2" height="2"/>' +
      '<rect x="10" y="2" width="2" height="2"/></g>' +
      '<g fill="#C4B5FD"><rect x="6" y="9" width="2" height="2"/><rect x="7" y="10" width="2" height="2"/>' +
      '<rect x="8" y="11" width="2" height="2"/><rect x="9" y="12" width="2" height="2"/>' +
      '<rect x="10" y="13" width="2" height="1"/></g>' +
      '<g fill="#EDE9FE"><rect x="3" y="3" width="1" height="3"/></g></svg>',
    flow: `<svg width="16" height="16" viewBox="0 0 20 20" shape-rendering="crispEdges" aria-hidden="true">
      <g fill="#3B35B5"><rect x="3" y="1" width="14" height="1"/><rect x="2" y="2" width="16" height="1"/>
      <rect x="0" y="3" width="20" height="14"/><rect x="1" y="17" width="18" height="1"/>
      <rect x="2" y="18" width="16" height="1"/><rect x="3" y="19" width="14" height="1"/></g>
      <g fill="#4C46CC"><rect x="3" y="0" width="14" height="1"/><rect x="2" y="1" width="1" height="1"/>
      <rect x="17" y="1" width="1" height="1"/><rect x="1" y="2" width="1" height="1"/>
      <rect x="18" y="2" width="1" height="1"/></g>
      <g fill="#221A4E"><rect x="8" y="1" width="4" height="1"/><rect x="7" y="2" width="6" height="1"/>
      <rect x="6" y="3" width="8" height="3"/><rect x="7" y="6" width="6" height="1"/>
      <rect x="8" y="7" width="4" height="1"/><rect x="3" y="8" width="4" height="1"/>
      <rect x="2" y="9" width="6" height="1"/><rect x="1" y="10" width="8" height="3"/>
      <rect x="2" y="13" width="6" height="1"/><rect x="3" y="14" width="4" height="1"/>
      <rect x="13" y="8" width="4" height="1"/><rect x="12" y="9" width="6" height="1"/>
      <rect x="11" y="10" width="8" height="3"/><rect x="12" y="13" width="6" height="1"/>
      <rect x="13" y="14" width="4" height="1"/></g>
      <g fill="#FFC24B"><rect x="8" y="2" width="4" height="1"/><rect x="7" y="3" width="6" height="3"/>
      <rect x="8" y="6" width="4" height="1"/><rect x="3" y="9" width="4" height="1"/>
      <rect x="2" y="10" width="6" height="3"/><rect x="3" y="13" width="4" height="1"/>
      <rect x="13" y="9" width="4" height="1"/><rect x="12" y="10" width="6" height="3"/>
      <rect x="13" y="13" width="4" height="1"/></g>
      <g fill="#FFE6A3"><rect x="8" y="3" width="2" height="1"/>
      <rect x="3" y="10" width="2" height="1"/><rect x="13" y="10" width="2" height="1"/></g>
      <g fill="#A9F0E6"><rect x="7" y="8" width="2" height="1"/><rect x="11" y="8" width="2" height="1"/></g>
      <g fill="#2A1E10"><rect x="9" y="7" width="1" height="1"/><rect x="10" y="7" width="1" height="1"/>
      <rect x="9" y="8" width="2" height="4"/></g>
      <g fill="#FFD166"><rect x="9" y="9" width="2" height="1"/><rect x="9" y="11" width="2" height="1"/></g></svg>`,
  };

  // Honeycomb swarm graph. Same pointy-top geometry as the PANEL hive view so
  // the dsh/agy sidebars render an identical swarm shape: regular hexagons
  // (H = 2W/√3) tiled into a real honeycomb, slim seams, adjacent-only arrowed
  // links. Only enabled by hosts that pass `flowHive: true` on mount; PANEL
  // keeps painting its own overlay on the linear path.
  const HIVE_SVG_NS = 'http://www.w3.org/2000/svg';
  const HIVE_HEX_W = 124;
  const HIVE_HEX_H = Math.round((HIVE_HEX_W * 2) / Math.sqrt(3));
  const HIVE_GAP_X = 8;
  const HIVE_GAP_Y = 6;
  const HIVE_STATUS_COLORS = {
    done: '#4ade9c',
    running: '#ffc46b',
    queued: '#94a3c0',
    error: '#ff7d8f',
    attention: '#ff7d8f',
    canceled: '#62708d',
    cancelled: '#62708d',
    crashed: '#ff7d8f',
  };

  function hiveStatus(status) {
    const value = String(status || '').toLowerCase();
    return HIVE_STATUS_COLORS[value] ? value : 'queued';
  }

  function hiveTarget(raw) {
    const value = String(raw || '')
      .trim()
      .toLowerCase();
    if (value === 'antigravity' || value === 'agy') return 'agy';
    if (value === 'deepseek' || value === 'deepseek-harness' || value === 'dsh') return 'dsh';
    if (value === 'claude-code' || value === 'claude') return 'claude';
    if (Object.prototype.hasOwnProperty.call(TARGET_PIXEL_SVGS, value)) return value;
    return 'flow';
  }

  function hiveSvgEl(name, attrs) {
    const node = document.createElementNS(HIVE_SVG_NS, name);
    for (const [key, value] of Object.entries(attrs || {})) {
      node.setAttribute(key, String(value));
    }
    return node;
  }

  // Distance from a pointy-top hexagon's centre to its edge along (ux, uy),
  // used to land arrowheads on the cell boundary instead of inside the cell.
  function hiveEdgeDistance(ux, uy, apothem) {
    let distance = Infinity;
    for (let k = 0; k < 6; k += 1) {
      const angle = (k * Math.PI) / 3;
      const projection = ux * Math.cos(angle) + uy * Math.sin(angle);
      if (projection > 0) distance = Math.min(distance, apothem / projection);
    }
    return distance;
  }

  const QUERY_GLYPH_SVG = pixelRowsSvg(
    ['.XXXXX.', 'XXXXXXX', 'XX.X.XX', 'XXXXXXX', '.XXXXX.', '.XX....', '.X.....'],
    14,
    14,
    '0 0 14 14'
  );
  const REPLY_GLYPH_SVG = pixelRowsSvg(
    ['XXXX..', 'XXXXX.', 'XXXXXX', 'X....X', 'XXXXXX', 'X...XX', 'XXXXXX'],
    14,
    14,
    '-1 0 14 14'
  );
  const TASKS_GLYPH_SVG = pixelRowsSvg(
    ['XX.XXXX', '.......', 'XX.XXXX', '.......', 'XX.XXX.'],
    14,
    14,
    '0 -2 14 14'
  );
  const REFRESH_GLYPH_SVG = pixelRowsSvg(
    ['.XXXX.X', 'X....XX', '....XXX', '.......', 'XXX....', 'XX....X', 'X.XXXX.'],
    14,
    14,
    '0 0 14 14'
  );

  const PIXEL_ZH_SVG = pixelRowsSvg(
    ['...X...', 'XXXXXXX', 'X..X..X', 'X..X..X', 'XXXXXXX', '...X...', '...X...', '...X...'],
    10.5,
    12,
    '0 0 14 16'
  );
  const PIXEL_SLASH_SVG = pixelRowsSvg(
    ['....', '...X', '..X.', '..X.', '.X..', '.X..', 'X...', '....'],
    6,
    12,
    '0 0 8 16'
  );
  const PIXEL_EN_SVG = pixelRowsSvg(
    [
      '...........',
      'XXXXX.X...X',
      'X.....XX..X',
      'XXXX..X.X.X',
      'X.....X..XX',
      'X.....X...X',
      'XXXXX.X...X',
      '...........',
    ],
    16.5,
    12,
    '0 0 22 16'
  );

  const CHECK_INLINE_SVG =
    '<svg width="11" height="11" viewBox="0 0 14 14" fill="none" aria-hidden="true">' +
    '<path d="M2.5 7.4L5.6 10.5L11.5 3.8" stroke="currentColor" stroke-width="2" ' +
    'stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function createDisclosureEl(open, size) {
    const px = size === 'sm' ? 14 : 16;
    const span = el('span', 'acw-disclosure');
    span.dataset.open = String(Boolean(open));
    span.dataset.size = size || 'md';
    span.setAttribute('aria-hidden', 'true');
    const main = open ? '#F6912E' : 'var(--acw-muted)';
    const dot = open ? '#F6912E' : 'var(--acw-border-strong)';
    span.appendChild(
      svgNode(
        `<svg width="${px}" height="${px}" viewBox="0 0 16 16" shape-rendering="crispEdges">` +
          `<rect x="2" y="7" width="2" height="2" fill="${dot}"/>` +
          `<g fill="${main}">` +
          '<rect x="6" y="3" width="2" height="10"/><rect x="8" y="5" width="2" height="6"/>' +
          '<rect x="10" y="6" width="2" height="4"/><rect x="12" y="7" width="2" height="2"/>' +
          '</g></svg>'
      )
    );
    return span;
  }

  function createPixelStatusIcon(status) {
    const s = String(status || 'done').toLowerCase();
    const wrap = el('span', 'acw-status-icon-wrap');
    if (s === 'running' || s === 'queued') {
      wrap.classList.add('acw-pixel-hourglass');
      wrap.title = 'Running';
      wrap.appendChild(
        svgNode(
          '<svg width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges">' +
            '<g fill="var(--acw-secondary)">' +
            '<rect x="2" y="1" width="12" height="2"/><rect x="2" y="13" width="12" height="2"/>' +
            '<rect x="3" y="3" width="2" height="3"/><rect x="11" y="3" width="2" height="3"/>' +
            '<rect x="5" y="6" width="2" height="2"/><rect x="9" y="6" width="2" height="2"/>' +
            '<rect x="5" y="8" width="2" height="2"/><rect x="9" y="8" width="2" height="2"/>' +
            '<rect x="3" y="10" width="2" height="3"/><rect x="11" y="10" width="2" height="3"/></g>' +
            '<g fill="#FBBC04"><rect x="7" y="5" width="2" height="2"/>' +
            '<rect x="7" y="8" width="2" height="2"/><rect x="5" y="10" width="6" height="3"/></g></svg>'
        )
      );
      return wrap;
    }
    const palette =
      s === 'error' || s === 'crashed'
        ? {
            color: '#C8553D',
            title: 'Failed',
            glyph:
              '<rect x="5" y="5" width="2" height="2"/><rect x="9" y="5" width="2" height="2"/><rect x="7" y="7" width="2" height="2"/><rect x="5" y="9" width="2" height="2"/><rect x="9" y="9" width="2" height="2"/>',
          }
        : s === 'canceled' || s === 'cancelled'
          ? {
              color: '#6E7781',
              title: 'Canceled',
              glyph: '<rect x="5" y="7" width="6" height="2"/>',
            }
          : s === 'attention'
            ? {
                color: '#E3B04B',
                title: 'Attention',
                glyph:
                  '<rect x="7" y="4" width="2" height="5"/><rect x="7" y="10" width="2" height="2"/>',
              }
            : {
                color: '#34A853',
                title: 'Completed',
                glyph:
                  '<rect x="4" y="8" width="2" height="2"/><rect x="6" y="10" width="2" height="2"/>' +
                  '<rect x="8" y="7" width="2" height="3"/><rect x="10" y="5" width="2" height="2"/>',
              };
    wrap.title = palette.title;
    wrap.appendChild(
      svgNode(
        `<svg width="16" height="16" viewBox="0 0 16 16" shape-rendering="crispEdges">` +
          `<rect x="4" y="2" width="8" height="12" fill="${palette.color}" fill-opacity="0.14"/>` +
          `<rect x="2" y="4" width="12" height="8" fill="${palette.color}" fill-opacity="0.14"/>` +
          `<g fill="${palette.color}" fill-opacity="0.85">` +
          '<rect x="4" y="1" width="8" height="1"/><rect x="4" y="14" width="8" height="1"/>' +
          '<rect x="1" y="4" width="1" height="8"/><rect x="14" y="4" width="1" height="8"/>' +
          '<rect x="2" y="2" width="2" height="2"/><rect x="12" y="2" width="2" height="2"/>' +
          '<rect x="2" y="12" width="2" height="2"/><rect x="12" y="12" width="2" height="2"/>' +
          `</g><g fill="${palette.color}">${palette.glyph}</g></svg>`
      )
    );
    return wrap;
  }

  function readSavedLang() {
    try {
      const saved = localStorage.getItem(LANG_STORAGE_KEY);
      if (saved === 'zh' || saved === 'en') return saved;
    } catch {
      /* ignore */
    }
    if (typeof navigator !== 'undefined' && /^zh/i.test(navigator.language || '')) return 'zh';
    return 'en';
  }

  function readSavedCapOpen() {
    try {
      const saved = localStorage.getItem(CAP_STORAGE_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch {
      /* ignore */
    }
    return false;
  }

  // The flow root represents the workflow itself; steps are ordinary delegated
  // tasks that a workflow spawned. The path diagram uses both, while the task
  // list only excludes the root: steps stay visible in session/workspace.
  function isFlowRoot(job) {
    return Boolean(job && job.id && job.target === 'flow');
  }

  function isFlowStep(job) {
    return Boolean(job && job.id && job.flow_id && job.flow_id !== job.id);
  }

  // Membership rule for buildFlowGroups so the diagram never disagrees with the
  // tab: roots and their steps both belong to the workflow data set.
  function isFlowJob(job) {
    return isFlowRoot(job) || isFlowStep(job);
  }

  function parseFlowTime(iso) {
    const ms = Date.parse(String(iso || ''));
    return Number.isFinite(ms) ? ms : 0;
  }

  const PARALLEL_START_WINDOW_MS = 3000;

  // Runs created before `flow_group` attribution (and hand-written flows without it)
  // still deserve a fork/join view. Steps dispatched by the same Promise.all start
  // within milliseconds of each other, so a tight start-time window is a reliable
  // signal that they belong to one parallel stage.
  function inferParallelGroupIds(steps) {
    const ids = new Map();
    let anchor = null;
    let anchorStart = 0;
    let groupId = null;
    for (const step of steps) {
      const start = parseFlowTime(step.started_at);
      const together =
        anchor && start > 0 && anchorStart > 0 && start - anchorStart <= PARALLEL_START_WINDOW_MS;
      if (together) {
        if (!groupId) groupId = `inferred-${anchor.id}`;
        ids.set(anchor.id, groupId);
        ids.set(step.id, groupId);
        continue;
      }
      anchor = step;
      anchorStart = start;
      groupId = null;
    }
    return ids;
  }

  function buildFlowGroups(jobs) {
    const byId = new Map();
    const ensure = (id) => {
      let group = byId.get(id);
      if (!group) {
        group = { id, root: null, steps: [] };
        byId.set(id, group);
      }
      return group;
    };
    for (const job of Array.isArray(jobs) ? jobs : []) {
      if (!isFlowJob(job)) continue;
      if (job.target === 'flow') ensure(job.id).root = job;
      if (job.flow_id && job.flow_id !== job.id) ensure(job.flow_id).steps.push(job);
    }
    const active = ['running', 'queued'];
    const failed = ['error', 'crashed'];
    const canceled = ['canceled', 'cancelled'];
    return [...byId.values()]
      .filter((group) => group.root || group.steps.length > 0)
      .map((group) => {
        const steps = [...group.steps].sort(
          (a, b) =>
            parseFlowTime(a.started_at) - parseFlowTime(b.started_at) ||
            String(a.id).localeCompare(String(b.id))
        );
        const stages = [];
        const byGroupId = new Map();
        const hasExplicitGroups = steps.some((step) => String(step.flow_group || '').trim());
        const inferred = hasExplicitGroups ? null : inferParallelGroupIds(steps);
        for (const step of steps) {
          const gid =
            String(step.flow_group || '').trim() || (inferred ? inferred.get(step.id) || '' : '');
          if (gid && byGroupId.has(gid)) {
            byGroupId.get(gid).steps.push(step);
            continue;
          }
          const stage = { groupId: gid || null, parallel: Boolean(gid), steps: [step] };
          stages.push(stage);
          if (gid) byGroupId.set(gid, stage);
        }
        stages.forEach((stage, position) => {
          stage.index = position + 1;
          stage.parallel = stage.parallel && stage.steps.length > 1;
        });
        const rootStatus = String(group.root?.status || '');
        const stepStatuses = steps.map((step) => String(step.status || ''));
        const isRunning =
          active.includes(rootStatus) || stepStatuses.some((status) => active.includes(status));
        const isAttention = rootStatus === 'attention' || stepStatuses.includes('attention');
        const isFailed =
          failed.includes(rootStatus) || stepStatuses.some((status) => failed.includes(status));
        const isCanceled =
          !isAttention &&
          !isFailed &&
          stepStatuses.length > 0 &&
          stepStatuses.every((status) => canceled.includes(status));
        const status = isRunning
          ? 'running'
          : isAttention
            ? 'attention'
            : isFailed
              ? 'error'
              : isCanceled
                ? 'canceled'
                : rootStatus || 'done';
        const current = steps.find((step) => active.includes(String(step.status || ''))) || null;
        const last = steps[steps.length - 1] || null;
        const recordedMs = Number(group.root?.elapsed_ms);
        const startMs = parseFlowTime(group.root?.started_at || steps[0]?.started_at);
        const elapsedMs = Number.isFinite(recordedMs)
          ? recordedMs
          : Math.max(0, parseFlowTime(last?.finished_at) - startMs);
        const phase = String(
          group.root?.phase ||
            group.root?.latest_text ||
            current?.phase ||
            current?.latest_text ||
            current?.flow_stage ||
            steps.find((step) => step.flow_stage)?.flow_stage ||
            ''
        );
        return { ...group, steps, stages, status, current, elapsedMs, phase };
      })
      .sort(
        (a, b) =>
          parseFlowTime(b.root?.started_at || b.steps[0]?.started_at) -
          parseFlowTime(a.root?.started_at || a.steps[0]?.started_at)
      )
      .slice(0, FLOW_GROUP_LIMIT);
  }

  function flowStatusLabel(status, tr) {
    const value = String(status || 'done');
    if (value === 'running' || value === 'queued') return tr.flowRunning;
    if (value === 'error' || value === 'crashed') return tr.flowFailed;
    if (value === 'canceled' || value === 'cancelled') return tr.flowCanceled;
    if (value === 'attention') return tr.flowAttention;
    return tr.flowDone;
  }

  const DIRECTIVE_STAGE_RE = /^directive-(\d+)-([a-z0-9_-]+)$/iu;

  function shortFlowStage(stage, flowId = '') {
    const value = String(stage || '').trim();
    const match = DIRECTIVE_STAGE_RE.exec(value);
    if (!match) return value;
    const tag = swarmRandomTag(flowId);
    return tag ? `dir-${tag}-${Number(match[1])}` : `d-${Number(match[1])}`;
  }

  // Map each step job id to its hive ordinal (`1.1`, `2.3`, ...), matching the
  // batch/step labels in the swarm graph. The task list uses this instead of
  // the prompt's linear "第 N/M 步" so parallel steps read as parallel.
  // A single-step batch drops the ".1" suffix and reads just as the batch number.
  function buildStepOrdinals(jobs) {
    const ordinals = new Map();
    for (const group of buildFlowGroups(jobs)) {
      for (const stage of group.stages || []) {
        stage.steps.forEach((step, position) => {
          ordinals.set(
            step.id,
            stage.steps.length === 1 ? `${stage.index}` : `${stage.index}.${position + 1}`
          );
        });
      }
    }
    return ordinals;
  }

  // The swarm id ends with a six-char random tag (`swarm-261225014955-fd2c55`).
  // Reuse it as the short task name so every step of one swarm shares a label.
  function swarmRandomTag(flowId) {
    const suffix = displayFlowId(flowId).split('-').pop() || '';
    return suffix.slice(-6);
  }

  function formatStepPreview(job, ordinal = '') {
    const source = String(job?.prompt_preview || '').trim();
    if (!ordinal || !job?.flow_id) return source;
    const tag = swarmRandomTag(job.flow_id);
    if (!tag) return source;
    const target = String(job.target || '').trim();
    return `[swarm · ${tag} · ${ordinal} · ${target}]`;
  }

  function displayFlowId(id) {
    const value = String(id || '').trim();
    return value.startsWith('flow-') ? `swarm-${value.slice(5)}` : value;
  }

  function flowNodeLabel(job, tr, stageInfo = null, position = 0) {
    const target = String(job?.target || 'agent');
    if (stageInfo) {
      if (stageInfo.parallel) {
        return tr.flowBranchStep(stageInfo.index, position + 1, target);
      }
      return tr.flowStep(stageInfo.index, target);
    }
    const stage = String(job?.flow_stage || '').trim();
    const match = DIRECTIVE_STAGE_RE.exec(stage);
    if (match) return tr.flowStep(Number(match[1]), match[2]);
    return stage || target;
  }

  function formatClockDuration(ms) {
    const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    if (s < 60) return `${s}s`;
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${String(rem).padStart(2, '0')}`;
  }

  // The collapsed swarm row shows a short name plus a time tag. Keep the full
  // prompt as a tooltip, but reduce the visible label to the first meaningful
  // clause (and compact spoken counts like "五个模块" to "5模块") so long task
  // descriptions do not dominate the list.
  const SWARM_NAME_MAX_WIDTH = 24;
  // Match the session task rows' "host · detail" role label: every swarm row
  // is labelled `swarm · <task name>` instead of a bare prompt fragment.
  const SWARM_NAME_PREFIX = 'swarm · ';
  const WIDE_CHAR_RE =
    /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}]/u;
  const COUNT_WORD_MAP = {
    一: '1',
    二: '2',
    两: '2',
    三: '3',
    四: '4',
    五: '5',
    六: '6',
    七: '7',
    八: '8',
    九: '9',
    十: '10',
  };
  const LATE_CONNECTIVE_RE = /并(?!行)|然后|接着|随后|之后|以及|再(?=.)/gu;

  function clipDisplayWidth(text, maxWidth) {
    let width = 0;
    let out = '';
    for (const char of Array.from(text)) {
      const charWidth = WIDE_CHAR_RE.test(char) ? 2 : 1;
      if (width + charWidth > maxWidth) return `${out.trimEnd()}…`;
      out += char;
      width += charWidth;
    }
    return out;
  }

  function compactSwarmName(raw) {
    let text = String(raw || '')
      .replace(/^\s*(?:\/acw[-:][\w-]+|#+)\s*/iu, '')
      .replace(/^\s*(?:请|帮我|麻烦|使用|用|依次|按顺序|先|然后|接着|再|接下来|随后|最后)\s*/iu, '')
      .replace(/\s*\/?acw[-:][\w-]+\s*/giu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (!text) return '';

    // Prefer one clause; "并行审查五个模块并汇总建议" becomes "并行审查五个模块".
    // A short leading "并" (e.g. "审查并重构蜂巢布局") is kept as part of the name.
    const clause = text.split(/[，。；,;!！?？\n]/u).find((part) => part.trim()) || text;
    text = clause;
    for (const match of clause.matchAll(LATE_CONNECTIVE_RE)) {
      if (match.index >= 4) {
        text = clause.slice(0, match.index);
        break;
      }
    }
    text = text
      .trim()
      .replace(
        /([一二两三四五六七八九十])个(?=[\w\u4e00-\u9fff])/gu,
        (_, digit) => COUNT_WORD_MAP[digit]
      );
    return clipDisplayWidth(text, SWARM_NAME_MAX_WIDTH);
  }

  function swarmBrief(group, tr) {
    const raw = String(group.root?.prompt_preview || group.root?.prompt || '').trim();
    for (const line of raw.split(/\r?\n/u)) {
      const text = line.trim();
      if (!text || /^\[/u.test(text) || /^#+\s*(task|context|background)\s*$/iu.test(text)) {
        continue;
      }
      const full = text.replace(/^#+\s*/u, '').trim();
      return { label: compactSwarmName(full) || full, full };
    }
    const full = String(group.phase || '').trim() || tr.flowTitle;
    return { label: compactSwarmName(full) || full, full };
  }

  // The collapsed swarm row shows only when the swarm started. Durations are
  // deliberately omitted here: the list stays a compact "brief + time" line,
  // while step-level timing still lives inside the expanded diagram/details.
  function swarmTime(group, tr) {
    const started = group.root?.started_at || group.steps[0]?.started_at;
    return formatTimeTag(started, tr);
  }

  function formatTimeTag(isoStr, t) {
    if (!isoStr) return '';
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) return '';
    const now = new Date();
    const d = new Date(ms);
    const diffSec = Math.floor((now.getTime() - ms) / 1000);
    if (diffSec >= 0 && diffSec < 60) return t.justNow;
    if (diffSec >= 60 && diffSec < 3600) return t.minsAgo(Math.floor(diffSec / 60));
    const pad = (n) => String(n).padStart(2, '0');
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const sameDay =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    if (sameDay) return t.todayAt(hm);
    const yest = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const isYest =
      d.getFullYear() === yest.getFullYear() &&
      d.getMonth() === yest.getMonth() &&
      d.getDate() === yest.getDate();
    if (isYest) return t.yesterdayAt(hm);
    if (d.getFullYear() === now.getFullYear()) {
      return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${hm}`;
    }
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function bareModelId(raw) {
    const s = String(raw || '').trim();
    // Cursor CLI encodes fixed settings in the model id itself, e.g.
    // `grok-4.6[effort=medium,fast=false]`. Delegation cards show only the
    // primary model id, never effort/speed/context knobs.
    return s.replace(/\[[^\]]*\]\s*$/u, '').trim();
  }

  function shortModelLabel(model, _effort, effectiveModel = null) {
    const base = bareModelId(model);
    const effective = bareModelId(effectiveModel);
    // A null model means the caller never picked one: the driver resolved an
    // `inherit`/`auto`/`default` sentinel to null so the host CLI keeps its own
    // default. Rendering that as "default" implied a model literally named
    // default. Keep the full model id — stripping vendor prefixes turned
    // `deepseek-3.2` into `3.2` and `grok-4.7` into `4.7`, which collide across
    // targets and disagree with the full ids shown by the flow trace renderer.
    // Newer jobs carry a dispatch-time snapshot of the host default in
    // `effective_model`. When present, that id is the useful label on its own:
    // the "inherited, not explicitly chosen" nuance lives in the role tooltip
    // (modelTitleEffective) rather than competing with the id on the card.
    // Jobs without a snapshot (legacy, or a probe that failed) still show
    // `inherit` so an unknown model is never implied. Effort is intentionally
    // omitted from both the card and the tooltip.
    return base || effective || 'inherit';
  }

  function formatWorkspaceLabel(raw) {
    const s = String(raw || '').trim();
    if (!s) return 'Active workspace';
    const parts = s.replace(/\/+$/, '').split('/').filter(Boolean);
    if (parts.length <= 2) return s;
    return `…/${parts.slice(-2).join('/')}`;
  }

  function formatActivityItem(act) {
    if (!act) return '';
    if (typeof act === 'string') return act.trim();
    const tool = String(act.tool || act.kind || act.label || 'step').trim();
    let detail = '';
    const rawPreview = act.input_preview || act.detail || '';
    if (typeof rawPreview === 'string' && rawPreview.trim()) {
      const trimmed = rawPreview.trim();
      if (trimmed.startsWith('{')) {
        try {
          const parsed = JSON.parse(trimmed);
          const candidate =
            parsed.Path ||
            parsed.path ||
            parsed.file_path ||
            parsed.filePath ||
            parsed.target_file ||
            parsed.CommandLine ||
            parsed.command ||
            parsed.query ||
            '';
          if (typeof candidate === 'string' && candidate.trim()) {
            const parts = candidate.trim().split(/[/\\]/);
            detail = parts[parts.length - 1] || candidate.trim();
          }
        } catch {
          /* ignore */
        }
      }
      if (!detail) detail = trimmed.slice(0, 36);
    }
    return detail ? `${tool}: ${detail.slice(0, 36)}` : tool;
  }

  function collapseActivities(list) {
    if (!Array.isArray(list)) return [];
    const out = [];
    for (const act of list) {
      const label = formatActivityItem(act);
      if (!label) continue;
      const prev = out[out.length - 1];
      if (prev && prev.label === label) prev.count += 1;
      else out.push({ label, count: 1 });
    }
    return out.reverse();
  }

  function appendInlineRichNodes(parent, line) {
    const parts = String(line).split(/(`[^`]+`|\*\*[^*]+\*\*)/gu);
    for (const part of parts) {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        parent.appendChild(el('code', 'acw-md-code-inline', part.slice(1, -1)));
      } else if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
        parent.appendChild(el('strong', '', part.slice(2, -2)));
      } else if (part) {
        parent.appendChild(document.createTextNode(part));
      }
    }
  }

  function renderFormattedMarkdown(rawText) {
    const text = String(rawText || '').trim();
    const root = el('div', 'acw-md');
    if (!text) return root;
    const lines = text.split(/\r?\n/u);
    let listEl = null;
    let inCode = false;
    let codeLines = [];

    const flushList = () => {
      if (listEl) {
        root.appendChild(listEl);
        listEl = null;
      }
    };

    for (const line of lines) {
      if (line.trim().startsWith('```')) {
        flushList();
        if (inCode) {
          root.appendChild(el('pre', 'acw-md-pre', codeLines.join('\n')));
          codeLines = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }
      if (inCode) {
        codeLines.push(line);
        continue;
      }
      const trimmed = line.trim();
      if (!trimmed) {
        flushList();
        continue;
      }
      const hMatch = /^(#{1,4})\s+(.+)$/u.exec(trimmed);
      if (hMatch) {
        flushList();
        const hEl = el('div', 'acw-md-h');
        appendInlineRichNodes(hEl, hMatch[2]);
        root.appendChild(hEl);
        continue;
      }
      const bMatch = /^(?:[-*]|\d+\.)\s+(.+)$/u.exec(trimmed);
      if (bMatch) {
        if (!listEl) listEl = el('ul', 'acw-md-list');
        const li = el('li');
        appendInlineRichNodes(li, bMatch[1]);
        listEl.appendChild(li);
        continue;
      }
      flushList();
      const pEl = el('p', 'acw-md-p');
      appendInlineRichNodes(pEl, trimmed);
      root.appendChild(pEl);
    }
    flushList();
    if (codeLines.length > 0) root.appendChild(el('pre', 'acw-md-pre', codeLines.join('\n')));
    return root;
  }

  async function copyTextSafe(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      /* ignore */
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return Boolean(ok);
    } catch {
      return false;
    }
  }

  function isLongBlock(text, maxLines, maxChars) {
    if (!text) return false;
    return text.split(/\r?\n/u).length > maxLines || text.length > maxChars;
  }

  function mount(container, adapter) {
    if (!container) throw new Error('AcwBoard.mount requires a container element');
    const host = adapter && adapter.host === 'dsh' ? 'dsh' : 'agy';
    // `flowHive` opts a host into the honeycomb swarm graph. PANEL leaves it
    // off and paints its own overlay; the dsh/agy sidebars enable it so their
    // workflow view matches the panel's hive layout without panel.js present.
    const flowHive = Boolean(adapter && adapter.flowHive);
    const initial = (adapter && adapter.getInitialState && adapter.getInitialState()) || {};

    const state = {
      destroyed: false,
      lang: readSavedLang(),
      capExpanded: readSavedCapOpen(),
      scope: 'workspace',
      flowStepFocus: null,
      stepOrdinals: new Map(),
      userPinnedScope: false,
      lastAutoSessionId: initial.sessionId || null,
      workspace: initial.workspaceLabel || '',
      callerSessionId: initial.sessionId || null,
      jobs: [],
      notice: '',
      error: '',
      manualRefreshing: false,
      inFlight: false,
      queuedRefresh: false,
      expanded: new Set(),
      expandedBlocks: new Set(),
      expandedFlows: new Set(),
      details: new Map(),
      detailLoading: new Set(),
      detailQueued: new Set(),
      canceling: new Set(),
      copiedKeys: new Set(),
      pollTimer: null,
      tickTimer: null,
    };

    const t = () => I18N[state.lang] || I18N.en;

    container.textContent = '';
    const root = el('div', 'acw-board');
    root.dataset.acwHost = host;
    const scrollEl = el('div', 'acw-scroll');
    root.appendChild(scrollEl);
    container.appendChild(root);

    // CUJ 1: Collapsible Quick Dispatch Card
    const capCard = el('div', 'acw-cap-card');
    const capHeader = el('div', 'acw-cap-header');
    const capToggle = el('button', 'acw-cap-toggle');
    capToggle.type = 'button';
    let capChevron = createDisclosureEl(state.capExpanded, 'md');
    const capLogo = svgNode(PIXEL_ACW_SVG);
    const capTitle = el('span', 'acw-cap-title', 'acw');
    const capSub = el('span', 'acw-cap-subtitle');
    capToggle.append(capChevron, capLogo, capTitle, capSub);

    const langBtn = el('button', 'acw-lang-btn acw-mono');
    langBtn.type = 'button';
    langBtn.title = '切换中英文 (中 / EN)';
    const zhOpt = el('span', 'acw-lang-opt');
    zhOpt.appendChild(svgNode(PIXEL_ZH_SVG));
    const slashOpt = el('span', 'acw-lang-sep');
    slashOpt.appendChild(svgNode(PIXEL_SLASH_SVG));
    const enOpt = el('span', 'acw-lang-opt');
    enOpt.appendChild(svgNode(PIXEL_EN_SVG));
    langBtn.append(zhOpt, slashOpt, enOpt);
    const capActions = el('div', 'acw-cap-header-actions');
    capActions.appendChild(langBtn);
    capHeader.append(capToggle, capActions);

    const capBody = el('div', 'acw-cap-body');
    const capGrid = el('div', 'acw-cap-grid');
    const capHintRow = el('div', 'acw-cap-hint');
    capBody.append(capGrid, capHintRow);
    capCard.append(capHeader, capBody);

    // CUJ 2: Delegated Tasks Section
    const section = el('div', 'acw-section');
    const sectionBar = el('div', 'acw-section-bar');
    const sectionTitle = el('span', 'acw-section-title');
    const sectionGlyph = el('span', 'acw-section-glyph');
    sectionGlyph.appendChild(svgNode(TASKS_GLYPH_SVG));
    const sectionTitleText = el('span');
    sectionTitle.append(sectionGlyph, sectionTitleText);

    const sectionControls = el('div', 'acw-section-controls');
    const segmented = el('div', 'acw-segmented');
    segmented.setAttribute('role', 'tablist');

    const sessionBtn = el('button', 'acw-seg-btn');
    sessionBtn.type = 'button';
    const sessionBtnText = el('span');
    const sessionCountEl = el('span', 'acw-seg-count acw-mono', '0');
    sessionBtn.append(sessionBtnText, sessionCountEl);

    const workspaceBtn = el('button', 'acw-seg-btn');
    workspaceBtn.type = 'button';
    const workspaceBtnText = el('span');
    const workspaceCountEl = el('span', 'acw-seg-count acw-mono', '0');
    workspaceBtn.append(workspaceBtnText, workspaceCountEl);
    const flowToggle = el('button', 'acw-seg-btn acw-swarm-toggle');
    flowToggle.type = 'button';
    const flowTitle = el('span', 'acw-swarm-title');
    const flowCount = el('span', 'acw-seg-count acw-mono', '0');
    flowToggle.append(flowTitle, flowCount);
    const flowDivider = el('span', 'acw-seg-divider');
    flowDivider.setAttribute('aria-hidden', 'true');
    segmented.append(sessionBtn, workspaceBtn, flowDivider, flowToggle);

    const refreshBtn = el('button', 'acw-icon-btn acw-mono');
    refreshBtn.type = 'button';
    const refreshGlyph = el('span', 'acw-refresh-glyph');
    refreshGlyph.appendChild(svgNode(REFRESH_GLYPH_SVG));
    refreshBtn.appendChild(refreshGlyph);

    sectionControls.append(segmented, refreshBtn);
    sectionBar.append(sectionTitle, sectionControls);

    const workspaceStrip = el('div', 'acw-workspace-strip acw-mono');
    const errorBanner = el('div', 'acw-error-banner');
    errorBanner.hidden = true;

    const flowWrap = el('div', 'acw-swarm-wrap');
    flowWrap.hidden = true;
    const flowBody = el('div', 'acw-swarm-body');
    flowWrap.append(flowBody);

    const listEl = el('div', 'acw-task-list');
    // Workspace label and error banner always sit directly under the section
    // bar, so the workflow diagram opens in the same place the task list does.
    section.append(sectionBar, workspaceStrip, errorBanner, flowWrap, listEl);
    scrollEl.append(capCard, section);

    const cardRecords = new Map();
    let capGridSig = '';
    let flowSig = '';

    function markCopied(key) {
      state.copiedKeys.add(key);
      renderAll();
      setTimeout(() => {
        if (state.destroyed) return;
        state.copiedKeys.delete(key);
        renderAll();
      }, 1500);
    }

    async function triggerDraftOrCopy(text, copyKey) {
      if (adapter && typeof adapter.prefillInput === 'function') {
        try {
          await adapter.prefillInput(text);
        } catch {
          /* ignore */
        }
      }
      await copyTextSafe(text);
      markCopied(copyKey);
    }

    function applyScopeSelection(nextScope, pinned) {
      state.scope =
        nextScope === 'flow' ? 'flow' : nextScope === 'session' ? 'session' : 'workspace';
      if (pinned) state.userPinnedScope = true;
      renderAll();
    }

    capToggle.addEventListener('click', () => {
      state.capExpanded = !state.capExpanded;
      try {
        localStorage.setItem(CAP_STORAGE_KEY, String(state.capExpanded));
      } catch {
        /* ignore */
      }
      renderHeaderAndCaps();
    });

    flowToggle.addEventListener('click', () => applyScopeSelection('flow', true));

    langBtn.addEventListener('click', () => {
      state.lang = state.lang === 'zh' ? 'en' : 'zh';
      try {
        localStorage.setItem(LANG_STORAGE_KEY, state.lang);
      } catch {
        /* ignore */
      }
      renderAll();
    });

    sessionBtn.addEventListener('click', () => applyScopeSelection('session', true));
    workspaceBtn.addEventListener('click', () => applyScopeSelection('workspace', true));
    refreshBtn.addEventListener('click', () => {
      void handleManualRefresh();
    });

    async function loadDetail(jobId, force) {
      if (state.destroyed || !adapter || !adapter.fetchDetail) return;
      if (state.detailLoading.has(jobId)) {
        if (force) state.detailQueued.add(jobId);
        return;
      }
      state.detailLoading.add(jobId);
      try {
        const detail = await adapter.fetchDetail(jobId);
        if (!state.destroyed && detail && detail.ok !== false) {
          state.details.set(jobId, detail);
        }
      } catch {
        /* ignore */
      } finally {
        state.detailLoading.delete(jobId);
      }
      if (state.destroyed) return;
      renderCardById(jobId);
      if (state.detailQueued.has(jobId)) {
        const stillRelevant = state.expanded.has(jobId) && state.jobs.some((j) => j.id === jobId);
        if (!stillRelevant) {
          state.detailQueued.delete(jobId);
        } else if (isVisible()) {
          state.detailQueued.delete(jobId);
          void loadDetail(jobId, false);
        }
      }
    }

    async function handleCancel(jobId) {
      if (state.destroyed || !adapter || !adapter.cancelJob || state.canceling.has(jobId)) return;
      state.canceling.add(jobId);
      renderCardById(jobId);
      try {
        const res = await adapter.cancelJob(jobId);
        if (res && res.ok === false && res.message) state.error = res.message;
      } catch (err) {
        state.error = (err && err.message) || 'Failed to cancel task.';
      } finally {
        state.canceling.delete(jobId);
        await refresh();
      }
    }

    function updateLiveStrip(strip, detailRec, job, detail) {
      const tr = t();
      const isRunning = job.status === 'running';
      const acts =
        (detail && detail.progress && detail.progress.recent_activities) ||
        job.recent_activities ||
        [];
      const visible = isRunning || acts.length > 0;
      strip.hidden = !visible;
      if (!visible) return;

      const steps = collapseActivities(acts);
      const nextSig = JSON.stringify([steps, steps.length === 0 ? tr.liveWaiting : '']);
      if (detailRec.liveSig === nextSig) return;
      detailRec.liveSig = nextSig;
      strip.textContent = '';
      if (steps.length === 0) {
        const ph = el('span', 'acw-step-pill is-current is-placeholder');
        ph.appendChild(el('span', 'acw-step-pill-label', tr.liveWaiting));
        strip.appendChild(ph);
        return;
      }
      steps.forEach((step, idx) => {
        const pill = el('span', idx === 0 ? 'acw-step-pill is-current' : 'acw-step-pill');
        pill.title = step.label;
        pill.appendChild(el('span', 'acw-step-pill-label', step.label));
        if (step.count > 1) {
          pill.appendChild(el('span', 'acw-step-pill-count acw-mono', `×${step.count}`));
        }
        strip.appendChild(pill);
      });
    }

    function createQaCardRecord(kind, jobId, blockKey, isReply) {
      const card = el('div', 'acw-qa-card');
      card.dataset.kind = kind;

      const head = el('div', 'acw-qa-head');
      const badge = el('span', 'acw-qa-badge');
      const glyph = el('span', 'acw-qa-glyph');
      glyph.dataset.kind = kind;
      glyph.appendChild(svgNode(isReply ? REPLY_GLYPH_SVG : QUERY_GLYPH_SVG));
      const labelEl = el('span', '');
      badge.append(glyph, labelEl);

      const actions = el('div', 'acw-qa-actions');
      const toggleBlock = (ev) => {
        ev.stopPropagation();
        if (state.expandedBlocks.has(blockKey)) state.expandedBlocks.delete(blockKey);
        else state.expandedBlocks.add(blockKey);
        renderCardById(jobId);
      };

      const expHead = el('button', 'acw-link-btn');
      expHead.type = 'button';
      expHead.hidden = true;
      expHead.addEventListener('click', toggleBlock);

      const copyKey = `copy:${blockKey}`;
      const copyBtn = el('button', 'acw-link-btn');
      copyBtn.type = 'button';

      const viewport = el('div', 'acw-qa-viewport');
      viewport.dataset.kind = kind;

      const expBar = el('button', 'acw-expand-bar');
      expBar.type = 'button';
      expBar.hidden = true;
      expBar.addEventListener('click', toggleBlock);

      const qaRec = {
        card,
        labelEl,
        expHead,
        copyBtn,
        viewport,
        expBar,
        isReply,
        blockKey,
        copyKey,
        currentText: '',
        labelText: '',
        expLabel: '',
        copySig: '',
        textSig: null,
        viewState: '',
      };

      copyBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void copyTextSafe(qaRec.currentText).then((ok) => {
          if (ok && !state.destroyed) markCopied(copyKey);
        });
      });

      actions.append(expHead, copyBtn);
      head.append(badge, actions);
      card.append(head, viewport, expBar);
      return qaRec;
    }

    function updateQaCardRecord(qaRec, text) {
      const tr = t();
      const safeText = String(text || '');
      qaRec.currentText = safeText;

      const nextLabel = qaRec.isReply ? tr.replyLabel : tr.queryLabel;
      if (qaRec.labelText !== nextLabel) {
        qaRec.labelEl.textContent = nextLabel;
        qaRec.labelText = nextLabel;
      }

      const long = qaRec.isReply ? isLongBlock(safeText, 6, 280) : isLongBlock(safeText, 3, 150);
      const isExp = state.expandedBlocks.has(qaRec.blockKey);

      qaRec.expHead.hidden = !long;
      qaRec.expBar.hidden = !long;
      if (long) {
        const nextExpLabel = isExp ? `${tr.collapseText} ▴` : `${tr.expandText} ▾`;
        if (qaRec.expLabel !== nextExpLabel) {
          qaRec.expHead.textContent = nextExpLabel;
          qaRec.expBar.textContent = nextExpLabel;
          qaRec.expLabel = nextExpLabel;
        }
      }

      const copied = state.copiedKeys.has(qaRec.copyKey);
      const copyLabel = copied ? tr.copiedInline : tr.copyText;
      const nextCopySig = `${copied}:${copyLabel}`;
      if (qaRec.copySig !== nextCopySig) {
        qaRec.copySig = nextCopySig;
        qaRec.copyBtn.dataset.copied = String(copied);
        qaRec.copyBtn.textContent = '';
        if (copied) {
          qaRec.copyBtn.append(svgNode(CHECK_INLINE_SVG), el('span', '', copyLabel));
        } else {
          qaRec.copyBtn.appendChild(el('span', '', copyLabel));
        }
      }

      const nextState = !long ? 'short' : isExp ? 'expanded' : 'collapsed';
      if (qaRec.viewState !== nextState) {
        qaRec.viewport.dataset.state = nextState;
        qaRec.viewState = nextState;
        if (nextState !== 'expanded') {
          qaRec.viewport.scrollTop = 0;
        }
      }

      if (qaRec.textSig !== safeText) {
        const prevTop = qaRec.viewport.scrollTop || 0;
        if (qaRec.isReply) {
          const mdNode = renderFormattedMarkdown(safeText);
          if (typeof qaRec.viewport.replaceChildren === 'function') {
            qaRec.viewport.replaceChildren(mdNode);
          } else {
            qaRec.viewport.textContent = '';
            qaRec.viewport.appendChild(mdNode);
          }
        } else {
          qaRec.viewport.textContent = safeText;
        }
        if (nextState === 'expanded' && prevTop > 0) {
          qaRec.viewport.scrollTop = prevTop;
        }
        qaRec.textSig = safeText;
      }
    }

    function createDetailRecord(jobId) {
      const wrap = el('div', 'acw-task-detail');
      const liveStrip = el('div', 'acw-live-strip');
      liveStrip.hidden = true;

      const qaStack = el('div', 'acw-qa-stack');
      const queryCard = createQaCardRecord('query', jobId, `${jobId}:q`, false);
      const replyCard = createQaCardRecord('reply', jobId, `${jobId}:r`, true);
      qaStack.append(queryCard.card, replyCard.card);

      const filesList = el('div', 'acw-files-list');
      filesList.hidden = true;

      const footer = el('div', 'acw-continue-bar');
      const meta = el('div', 'acw-footer-meta');
      const footerActions = el('div', 'acw-footer-actions');

      const cancelBtn = el('button', 'acw-cancel-btn');
      cancelBtn.type = 'button';
      cancelBtn.hidden = true;
      cancelBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void handleCancel(jobId);
      });

      const contBtn = el('button', 'acw-continue-btn');
      contBtn.type = 'button';

      const detailRec = {
        wrap,
        liveStrip,
        queryCard,
        replyCard,
        filesList,
        meta,
        cancelBtn,
        contBtn,
        liveSig: '',
        filesSig: '',
        metaSig: '',
        cancelSig: '',
        contSig: '',
        contDraft: '',
        contKey: '',
      };

      contBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        void triggerDraftOrCopy(detailRec.contDraft, detailRec.contKey);
      });

      footerActions.append(cancelBtn, contBtn);
      footer.append(meta, footerActions);
      wrap.append(liveStrip, qaStack, filesList, footer);
      return detailRec;
    }

    function updateDetailRecord(detailRec, job) {
      const tr = t();
      const detail = state.details.get(job.id);
      const isRunning = job.status === 'running';

      updateLiveStrip(detailRec.liveStrip, detailRec, job, detail);

      const qText = (detail && detail.prompt) || job.prompt_preview || job.id;
      const rText = isRunning
        ? (detail && detail.progress && detail.progress.latest_text) ||
          job.latest_text ||
          tr.noReplyYet
        : (detail && detail.result_text) ||
          (detail && detail.progress && detail.progress.latest_text) ||
          job.latest_text ||
          (detail && detail.log_tail) ||
          (state.detailLoading.has(job.id) ? tr.loadingDetail : tr.noReplyYet);

      updateQaCardRecord(detailRec.queryCard, qText);
      updateQaCardRecord(detailRec.replyCard, rText);

      const files =
        (detail && detail.progress && detail.progress.touched_files) || job.touched_files || [];
      const visibleFiles = files.slice(0, 8);
      detailRec.filesList.hidden = visibleFiles.length === 0;
      if (visibleFiles.length > 0) {
        const nextFilesSig = JSON.stringify(visibleFiles);
        if (detailRec.filesSig !== nextFilesSig) {
          detailRec.filesSig = nextFilesSig;
          detailRec.filesList.textContent = '';
          for (const f of visibleFiles) {
            detailRec.filesList.appendChild(el('span', 'acw-file-pill acw-mono', f));
          }
        }
      }

      const nextMetaSig = JSON.stringify([
        job.id,
        job.flow_id || '',
        job.flow_stage || '',
        job.target || '',
        job.conversation_id || '',
      ]);
      if (detailRec.metaSig !== nextMetaSig) {
        detailRec.metaSig = nextMetaSig;
        detailRec.meta.textContent = '';
        detailRec.meta.appendChild(el('span', 'acw-meta-chip acw-mono', job.id));
        if (job.flow_id && job.target !== 'flow') {
          const flowId = displayFlowId(job.flow_id);
          const flowChip = el('span', 'acw-meta-chip acw-mono', flowId);
          flowChip.title = `Swarm: ${flowId}${job.flow_stage ? ` · ${job.flow_stage}` : ''}`;
          detailRec.meta.appendChild(flowChip);
        }
        if (job.conversation_id) {
          const convChip = el('span', 'acw-meta-chip acw-mono', job.conversation_id);
          convChip.title = `Session: ${job.conversation_id}`;
          detailRec.meta.appendChild(convChip);
        }
      }

      detailRec.cancelBtn.hidden = !isRunning;
      if (isRunning) {
        const isCanceling = state.canceling.has(job.id);
        const cancelLabel = isCanceling ? tr.cancelingBtn : tr.cancelBtn;
        const nextCancelSig = `${isCanceling}:${cancelLabel}`;
        if (detailRec.cancelSig !== nextCancelSig) {
          detailRec.cancelSig = nextCancelSig;
          detailRec.cancelBtn.disabled = isCanceling;
          detailRec.cancelBtn.textContent = cancelLabel;
        }
      }

      const canInsert = Boolean(adapter && typeof adapter.prefillInput === 'function');
      const isFlowTarget = job.target === 'flow';
      const contKey = `${isFlowTarget ? 'trace' : 'cont'}:${job.id}`;
      const contCopied = state.copiedKeys.has(contKey);
      const contDraft = isFlowTarget
        ? canInsert
          ? `/acw-swarm Inspect trace for ${job.id} `
          : `acw flow trace ${job.id} --markdown`
        : canInsert
          ? `/acw-${job.target || 'agy'} Continue task ${job.id}: `
          : `acw continue --id ${job.id} --prompt "..."`;
      const contLabel = isFlowTarget
        ? canInsert
          ? tr.traceInsert
          : tr.traceCopy
        : canInsert
          ? tr.continueInsert
          : tr.continueCopy;
      const doneLabel = canInsert ? tr.insertedInline : tr.copiedInline;
      detailRec.contKey = contKey;
      detailRec.contDraft = contDraft;
      const nextContSig = JSON.stringify([contCopied, contLabel, doneLabel, contDraft]);
      if (detailRec.contSig !== nextContSig) {
        detailRec.contSig = nextContSig;
        detailRec.contBtn.dataset.copied = String(contCopied);
        detailRec.contBtn.title = contDraft;
        detailRec.contBtn.textContent = '';
        if (contCopied) {
          detailRec.contBtn.append(svgNode(CHECK_INLINE_SVG), el('span', '', doneLabel));
        } else {
          detailRec.contBtn.appendChild(el('span', '', `${contLabel} ↗`));
        }
      }
    }

    function createCardRecord(jobId) {
      const card = el('article', 'acw-task-card');
      card.dataset.jobId = jobId;
      const summary = el('button', 'acw-task-summary');
      summary.type = 'button';

      let chevEl = createDisclosureEl(false, 'sm');
      const iconBox = el('div', 'acw-task-icon');
      const main = el('div', 'acw-task-main');
      const top = el('div', 'acw-task-top');
      const roleEl = el('span', 'acw-task-role acw-mono');
      const pillsWrap = el('span', '');
      pillsWrap.style.display = 'inline-flex';
      pillsWrap.style.gap = '4px';
      top.append(roleEl, pillsWrap);

      const preview = el('div', 'acw-task-query-preview');
      main.append(top, preview);

      const right = el('div', 'acw-task-right');
      const timeEl = el('span', 'acw-time-tag');
      let statusIcon = createPixelStatusIcon('done');
      right.append(timeEl, statusIcon);

      summary.append(chevEl, iconBox, main, right);
      card.appendChild(summary);

      summary.addEventListener('click', () => {
        if (state.expanded.has(jobId)) {
          state.expanded.delete(jobId);
          state.detailQueued.delete(jobId);
        } else {
          state.expanded.add(jobId);
          void loadDetail(jobId, false);
        }
        renderCardById(jobId);
      });

      return {
        card,
        summary,
        getChev: () => chevEl,
        setChev: (next) => {
          chevEl.replaceWith(next);
          chevEl = next;
        },
        iconBox,
        roleEl,
        pillsWrap,
        preview,
        timeEl,
        getStatusIcon: () => statusIcon,
        setStatusIcon: (next) => {
          statusIcon.replaceWith(next);
          statusIcon = next;
        },
        iconTarget: '',
        statusSig: '',
        pillsSig: '',
        detail: null,
      };
    }

    function updateCardRecord(rec, job) {
      const tr = t();
      const isRunning = job.status === 'running';
      const isExpanded = state.expanded.has(job.id);
      rec.card.dataset.running = String(isRunning);
      rec.summary.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');

      if (rec.getChev().dataset.open !== String(isExpanded)) {
        rec.setChev(createDisclosureEl(isExpanded, 'sm'));
      }

      const targetId = job.target || 'agy';
      if (rec.iconTarget !== targetId) {
        rec.iconBox.textContent = '';
        rec.iconBox.appendChild(svgNode(TARGET_PIXEL_SVGS[targetId] || TARGET_PIXEL_SVGS.agy));
        rec.iconTarget = targetId;
      }

      const modelTag =
        targetId === 'flow'
          ? String(job.model || '').trim() || 'swarm'
          : shortModelLabel(job.model, job.effort, job.effective_model);
      const nextRole = `${targetId === 'flow' ? 'swarm' : targetId} · ${modelTag}`;
      if (rec.roleEl.textContent !== nextRole) rec.roleEl.textContent = nextRole;
      const labels = t();
      const modelTitle =
        targetId === 'flow'
          ? labels.modelTitleFlow(modelTag)
          : job.model
            ? labels.modelTitleExplicit(String(job.model).trim())
            : job.effective_model
              ? labels.modelTitleEffective(
                  String(job.effective_model).trim(),
                  job.effective_model_source
                )
              : labels.modelTitleInherit();
      if (rec.roleEl.title !== modelTitle) rec.roleEl.title = modelTitle;

      const nextPillsSig = JSON.stringify([
        Boolean(job.caller_match),
        job.worktree_name || '',
        job.workspace_root || '',
        job.target || '',
        job.flow_stage || '',
        job.flow_id || '',
        job.flow_role || '',
        Boolean(job.readonly),
        state.lang,
      ]);
      if (rec.pillsSig !== nextPillsSig) {
        rec.pillsSig = nextPillsSig;
        rec.pillsWrap.textContent = '';
        if (job.caller_match) {
          rec.pillsWrap.appendChild(el('span', 'acw-pill is-session', tr.thisSession));
        }
        if (job.worktree_name) {
          const wtPill = el('span', 'acw-pill is-worktree acw-mono', `wt:${job.worktree_name}`);
          wtPill.title = job.workspace_root || job.worktree_name;
          rec.pillsWrap.appendChild(wtPill);
        }
        if (job.target !== 'flow' && job.flow_stage) {
          const stage = shortFlowStage(job.flow_stage, job.flow_id);
          const stagePill = el('span', 'acw-pill is-flow acw-mono', stage);
          const role =
            job.flow_role && job.flow_role !== job.flow_stage ? ` · ${job.flow_role}` : '';
          stagePill.title = `${stage} · ${displayFlowId(job.flow_id || 'flow')}${role}`;
          rec.pillsWrap.appendChild(stagePill);
        }
        if (job.readonly) {
          rec.pillsWrap.appendChild(el('span', 'acw-pill', tr.readOnly));
        }
      }

      const nextPreview = formatStepPreview(job, state.stepOrdinals.get(job.id)) || job.id;
      if (rec.preview.textContent !== nextPreview) rec.preview.textContent = nextPreview;

      if (isRunning && job.started_at) {
        if (rec.timeEl.className !== 'acw-running-timer acw-mono') {
          rec.timeEl.className = 'acw-running-timer acw-mono';
        }
        rec.timeEl.dataset.runningStart = job.started_at;
        const nextClock = formatClockDuration(Date.now() - Date.parse(job.started_at));
        if (rec.timeEl.textContent !== nextClock) rec.timeEl.textContent = nextClock;
      } else {
        if (rec.timeEl.className !== 'acw-time-tag') {
          rec.timeEl.className = 'acw-time-tag';
        }
        delete rec.timeEl.dataset.runningStart;
        const tag = formatTimeTag(job.finished_at || job.started_at, tr);
        const dur = formatClockDuration(job.elapsed_ms);
        const nextTime = tag || dur;
        if (rec.timeEl.textContent !== nextTime) rec.timeEl.textContent = nextTime;
        rec.timeEl.title = tag ? `${tag} · ${dur}` : dur;
      }

      if (rec.statusSig !== job.status) {
        rec.setStatusIcon(createPixelStatusIcon(job.status));
        rec.statusSig = job.status;
      }

      if (!isExpanded) {
        if (rec.detail) {
          rec.detail.wrap.remove();
          rec.detail = null;
        }
        return;
      }

      if (!rec.detail) {
        rec.detail = createDetailRecord(job.id);
        rec.card.appendChild(rec.detail.wrap);
      }
      updateDetailRecord(rec.detail, job);
    }

    function renderCardById(jobId) {
      const rec = cardRecords.get(jobId);
      const job = state.jobs.find((j) => j.id === jobId);
      if (rec && job) updateCardRecord(rec, job);
    }

    function renderHeaderAndCaps() {
      const tr = t();
      const canInsert = Boolean(adapter && typeof adapter.prefillInput === 'function');
      if (capChevron.dataset.open !== String(state.capExpanded)) {
        const nextChev = createDisclosureEl(state.capExpanded, 'md');
        capChevron.replaceWith(nextChev);
        capChevron = nextChev;
      }
      capToggle.setAttribute('aria-expanded', String(state.capExpanded));
      capSub.textContent = tr.capSub;
      zhOpt.dataset.active = String(state.lang === 'zh');
      enOpt.dataset.active = String(state.lang === 'en');
      capBody.hidden = !state.capExpanded;

      if (state.capExpanded) {
        const nextCapGridSig = JSON.stringify([
          state.lang,
          canInsert,
          [...state.copiedKeys].filter((k) => k.startsWith('cap:')),
        ]);
        if (capGridSig !== nextCapGridSig) {
          capGridSig = nextCapGridSig;
          capGrid.textContent = '';
          const caps = [
            { id: 'agy', cmd: '/acw-agy' },
            { id: 'codex', cmd: '/acw-codex' },
            { id: 'claude', cmd: '/acw-claude' },
            { id: 'dsh', cmd: '/acw-dsh' },
            { id: 'grok', cmd: '/acw-grok' },
            { id: 'cursor', cmd: '/acw-cursor' },
            { id: 'kiro', cmd: '/acw-kiro' },
            { id: 'flow', cmd: '/acw-swarm' },
          ];
          for (const cap of caps) {
            const copyKey = `cap:${cap.id}`;
            const copied = state.copiedKeys.has(copyKey);
            const item = el('button', 'acw-cap-item');
            item.type = 'button';
            item.dataset.copied = String(copied);
            const icon = el('div', 'acw-cap-icon');
            icon.appendChild(svgNode(TARGET_PIXEL_SVGS[cap.id]));
            const cmdRow = el('div', 'acw-cap-cmd acw-mono');
            cmdRow.appendChild(el('span', '', cap.cmd));
            if (copied) {
              const doneTag = el('span', 'acw-cap-copied');
              doneTag.append(
                svgNode(CHECK_INLINE_SVG),
                el('span', '', canInsert ? tr.insertedInline : tr.copiedInline)
              );
              cmdRow.appendChild(doneTag);
            }
            item.append(icon, cmdRow);
            item.addEventListener('click', () => void triggerDraftOrCopy(`${cap.cmd} `, copyKey));
            capGrid.appendChild(item);
          }
          capHintRow.textContent = canInsert ? tr.capHintInsert : tr.capHintCopy;
        }
      }

      sectionTitleText.textContent = tr.tasksTitle;
      const taskJobs = state.jobs.filter((j) => !isFlowRoot(j));
      const sessionMatches = taskJobs.filter((j) => j.caller_match).length;
      sessionBtnText.textContent = tr.scopeSession;
      workspaceBtnText.textContent = tr.scopeWorkspace;
      flowTitle.textContent = tr.flowTitle;
      sessionCountEl.textContent = String(sessionMatches);
      workspaceCountEl.textContent = String(taskJobs.length);
      flowCount.textContent = String(buildFlowGroups(state.jobs).length);
      sessionBtn.dataset.active = String(state.scope === 'session');
      workspaceBtn.dataset.active = String(state.scope === 'workspace');
      flowToggle.dataset.active = String(state.scope === 'flow');
      sessionBtn.setAttribute('aria-selected', String(state.scope === 'session'));
      workspaceBtn.setAttribute('aria-selected', String(state.scope === 'workspace'));
      flowToggle.setAttribute('aria-selected', String(state.scope === 'flow'));

      refreshBtn.dataset.refreshing = String(state.manualRefreshing);
      refreshBtn.title = tr.refreshTip;

      workspaceStrip.textContent = formatWorkspaceLabel(state.workspace);
      workspaceStrip.title = state.workspace || '';
      errorBanner.hidden = !state.error;
      errorBanner.textContent = state.error || '';
    }

    function renderEmptyState(visibleJobs) {
      if (visibleJobs.length > 0) return false;
      const tr = t();
      cardRecords.clear();
      listEl.textContent = '';
      const box = el('div', 'acw-empty-state');
      const taskJobs = state.jobs.filter((j) => !isFlowRoot(j));
      if (state.notice) {
        box.append(
          el('div', 'acw-empty-title', tr.waitingSessionTitle),
          el('div', 'acw-empty-sub', state.notice)
        );
      } else if (state.scope === 'session' && taskJobs.length > 0) {
        box.append(
          el('div', 'acw-empty-title', tr.emptySessionTitle),
          el('div', 'acw-empty-sub', tr.emptySessionSub)
        );
        const btn = el('button', 'acw-action-btn', tr.showWorkspaceBtn(taskJobs.length));
        btn.type = 'button';
        btn.addEventListener('click', () => applyScopeSelection('workspace', true));
        box.appendChild(btn);
      } else {
        box.append(
          el('div', 'acw-empty-title', tr.emptyWorkspaceTitle),
          el('div', 'acw-empty-sub', tr.emptyWorkspaceSub)
        );
      }
      listEl.appendChild(box);
      return true;
    }

    // A swarm card is collapsed to a brief + time row by default. Expanding
    // reveals the diagram (honeycomb for dsh/agy, PANEL's injected graph for
    // the panel) plus the phase row. The state lives in `state.expandedFlows`
    // so it survives the periodic re-render; DOM visibility is toggled in
    // place to avoid disturbing PANEL's MutationObserver-injected graph.
    function applyFlowCardExpanded(card, groupId) {
      const expanded = state.expandedFlows.has(groupId);
      card.dataset.expanded = expanded ? 'true' : 'false';
      const head = card.querySelector('.acw-swarm-card-head');
      if (head) {
        head.setAttribute('aria-expanded', expanded ? 'true' : 'false');
        head.title = expanded ? t().flowCollapse : t().flowExpand;
      }
      const toggle = card.querySelector('.acw-swarm-chevron');
      if (toggle) toggle.textContent = expanded ? '▾' : '▸';
      for (const part of card.querySelectorAll('.acw-swarm-fold')) {
        part.hidden = !expanded;
      }
    }

    function toggleFlowCard(card, groupId) {
      if (state.expandedFlows.has(groupId)) state.expandedFlows.delete(groupId);
      else state.expandedFlows.add(groupId);
      applyFlowCardExpanded(card, groupId);
    }

    // The workflow tab has no task list, so clicking a path node expands that
    // step's summary inside the flow card instead of scrolling to a card.
    function toggleFlowStepDetail(jobId) {
      if (!jobId || state.destroyed) return;
      state.flowStepFocus = state.flowStepFocus === jobId ? null : jobId;
      flowSig = '';
      renderFlows();
    }

    function locateFlowStep(jobId) {
      if (!jobId || state.destroyed) return;
      // Steps are ordinary delegated tasks, so they live in the workspace view.
      applyScopeSelection('workspace', true);
      // "Locate" must leave the target card in the same selected/expanded state
      // as clicking the card itself, otherwise the jump lands on a collapsed
      // task and the step details are not visible.
      if (!state.expanded.has(jobId)) {
        state.expanded.add(jobId);
        void loadDetail(jobId, false);
      }
      const rec = cardRecords.get(jobId);
      if (rec) {
        renderCardById(jobId);
        if (typeof rec.card.scrollIntoView === 'function') {
          rec.card.scrollIntoView({ block: 'nearest' });
        }
      }
    }

    function createFlowStepDetail(step, tr) {
      const job = state.jobs.find((j) => j.id === step.id) || step;
      const detail = el('div', 'acw-swarm-step-detail acw-swarm-fold');
      detail.append(
        el(
          'div',
          'acw-swarm-step-meta acw-mono',
          `${shortFlowStage(job.flow_stage || step.flow_stage || 'step', job.flow_id || step.flow_id)} · ${job.target || step.target || 'agent'} · ${formatClockDuration(job.elapsed_ms ?? step.elapsed_ms)}`
        ),
        el(
          'div',
          'acw-swarm-step-preview',
          String(job.prompt_preview || '').trim() || tr.flowStepEmpty
        )
      );
      if (isFlowStep(job)) {
        const locate = el('button', 'acw-swarm-step-locate', tr.flowLocate);
        locate.type = 'button';
        locate.addEventListener('click', () => locateFlowStep(step.id));
        detail.appendChild(locate);
      }
      return detail;
    }

    function createFlowNode(label, sub, status, onClick, tr) {
      const node = el('button', 'acw-swarm-node');
      node.type = 'button';
      node.dataset.status = status;
      node.title = `${label} · ${sub} · ${tr.flowInspect}`;
      node.append(
        el('span', 'acw-swarm-node-title', label),
        el('span', 'acw-swarm-node-sub acw-mono', sub),
        el('span', 'acw-swarm-node-state', flowStatusLabel(status, tr))
      );
      node.addEventListener('click', onClick);
      return node;
    }

    function createHiveHex(info, x, y, width, height) {
      const node = el('button', 'acw-hive-hex');
      node.type = 'button';
      node.dataset.status = info.status;
      node.style.left = `${Math.round(x)}px`;
      node.style.top = `${Math.round(y)}px`;
      node.style.width = `${Math.round(width)}px`;
      node.style.height = `${Math.round(height)}px`;
      node.style.setProperty('--hive-accent', HIVE_STATUS_COLORS[info.status]);
      const parts = [info.stageLabel, info.title, info.prompt, info.model, info.state].filter(
        Boolean
      );
      node.title = parts.join(' · ');

      const rim = el('span', 'acw-hive-rim');
      const face = el('span', 'acw-hive-face');
      const icon = el('span', 'acw-hive-icon');
      icon.appendChild(
        svgNode(TARGET_PIXEL_SVGS[hiveTarget(info.target)] || TARGET_PIXEL_SVGS.flow)
      );
      node.append(
        rim,
        face,
        icon,
        el('span', 'acw-hive-title', info.title),
        el('span', 'acw-hive-desc', info.prompt || info.sub),
        el('span', 'acw-hive-model acw-mono', info.model || 'inherit'),
        el('span', 'acw-hive-state', info.state)
      );
      if (info.jobId) node.addEventListener('click', () => toggleFlowStepDetail(info.jobId));
      else node.disabled = true;
      return node;
    }

    // Build the same honeycomb the PANEL paints, but straight from the flow
    // group data (which already carries model/target/status), so the dsh and
    // agy sidebars need no extra detail probes and no panel.js overlay.
    function buildHiveGraph(group, tr) {
      const rows = [];
      if (group.root) {
        rows.push([
          {
            jobId: group.root.id || null,
            stageLabel: '',
            title: 'swarm',
            sub: String(group.root.model || 'swarm'),
            prompt: '',
            model: String(group.root.model || 'swarm'),
            state: flowStatusLabel(group.status, tr),
            status: hiveStatus(group.status),
            target: 'flow',
          },
        ]);
      }
      for (const stage of group.stages || []) {
        const label = stage.parallel ? tr.flowParallelStage(stage.index, stage.steps.length) : '';
        const nodes = stage.steps.map((step, position) => ({
          jobId: step.id,
          stageLabel: label,
          title: flowNodeLabel(step, tr, stage, position),
          sub: `${step.target || 'agent'} · ${formatClockDuration(step.elapsed_ms)}`,
          prompt: String(step.prompt_preview || '').trim(),
          model: shortModelLabel(step.model, step.effort, step.effective_model),
          state: flowStatusLabel(step.status, tr),
          status: hiveStatus(step.status),
          target: step.target,
        }));
        if (nodes.length) rows.push(nodes);
      }
      if (!rows.length) return null;

      const width = HIVE_HEX_W;
      const height = HIVE_HEX_H;
      const stepX = width + HIVE_GAP_X;
      const stepY = height * 0.75 + HIVE_GAP_Y;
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
      const fitWidth = Math.max(260, (flowBody.clientWidth || 560) - 28);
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

      const graph = el('div', 'acw-hive-graph acw-swarm-fold');
      graph.style.width = `${gridWidth}px`;
      graph.style.height = `${gridHeight}px`;
      const svg = hiveSvgEl('svg', {
        class: 'acw-hive-lines',
        width: gridWidth,
        height: gridHeight,
        viewBox: `0 0 ${gridWidth} ${gridHeight}`,
        'aria-hidden': 'true',
      });
      const defs = hiveSvgEl('defs');
      for (const [id, fill] of [
        ['acw-hive-arrow', 'rgba(112,160,255,0.9)'],
        ['acw-hive-arrow-done', 'rgba(74,222,156,0.95)'],
      ]) {
        const marker = hiveSvgEl('marker', {
          id,
          viewBox: '0 0 10 10',
          refX: 8,
          refY: 5,
          markerWidth: 6,
          markerHeight: 6,
          orient: 'auto-start-reverse',
        });
        marker.appendChild(hiveSvgEl('path', { d: 'M 0 1 L 9 5 L 0 9 z', fill }));
        defs.appendChild(marker);
      }
      svg.appendChild(defs);

      const appendLine = (from, to) => {
        const dx = to.cx - from.cx;
        const dy = to.cy - from.cy;
        const length = Math.hypot(dx, dy) || 1;
        const ux = dx / length;
        const uy = dy / length;
        const edge = hiveEdgeDistance(ux, uy, width / 2);
        const line = hiveSvgEl('line', {
          class: 'acw-hive-line',
          x1: from.cx + ux * edge,
          y1: from.cy + uy * edge,
          x2: to.cx - ux * edge,
          y2: to.cy - uy * edge,
          'marker-end': 'url(#acw-hive-arrow)',
        });
        const done = from.info.status === 'done' && to.info.status === 'done';
        line.dataset.done = String(done);
        if (done) line.setAttribute('marker-end', 'url(#acw-hive-arrow-done)');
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
          graph.appendChild(createHiveHex(point.info, point.x, point.y, width, height));
        }
      }
      return graph;
    }

    function renderFlows() {
      // The path diagram belongs exclusively to the workflow tab; the other
      // two views never render it, even when flow jobs exist in the payload.
      const showFlows = state.scope === 'flow';
      flowWrap.hidden = !showFlows;
      flowBody.hidden = !showFlows;
      if (!showFlows) return;
      const groups = buildFlowGroups(state.jobs);
      const tr = t();
      if (groups.length === 0) {
        flowSig = '';
        flowBody.textContent = '';
        const empty = el('div', 'acw-swarm-empty acw-empty-state');
        empty.append(
          el('div', 'acw-empty-title', tr.emptyFlowTitle),
          el('div', 'acw-empty-sub', tr.emptyFlowSub)
        );
        flowBody.appendChild(empty);
        return;
      }

      const nextSig = JSON.stringify([
        state.lang,
        state.flowStepFocus,
        groups.map((group) => [
          group.id,
          group.status,
          group.phase,
          Math.round(group.elapsedMs / 1000),
          group.root?.id || '',
          group.steps.map((step) => [
            step.id,
            step.status,
            step.flow_stage || '',
            step.flow_group || '',
            step.target || '',
            Math.round(Number(step.elapsed_ms) || 0),
          ]),
          group.stages.map((stage) => [
            stage.index,
            stage.parallel,
            stage.steps.map((step) => step.id),
          ]),
        ]),
      ]);
      if (flowSig === nextSig) return;
      flowSig = nextSig;
      flowBody.textContent = '';

      for (const group of groups) {
        const card = el('div', 'acw-swarm-card');
        card.dataset.status = group.status;
        // Expose every job belonging to this flow so host layers (panel) can
        // delete the whole swarm with one action instead of guessing from DOM.
        card.dataset.flowJobIds = JSON.stringify(
          [group.root?.id, ...group.steps.map((step) => step.id)].filter(Boolean)
        );
        const head = el('div', 'acw-swarm-card-head');
        head.setAttribute('role', 'button');
        head.setAttribute('tabindex', '0');
        head.title = tr.flowExpand;
        // Match the session task rows: disclosure arrow, host icon, task name,
        // then time/status. The swarm host uses the dedicated honeycomb glyph.
        const hostIcon = el('span', 'acw-swarm-host-icon');
        hostIcon.appendChild(svgNode(TARGET_PIXEL_SVGS.flow));
        // Keep the id element for PANEL's detail association, but visually
        // demote it: the collapsed row leads with the human task brief + time.
        const idEl = el('span', 'acw-swarm-id acw-mono', group.id);
        idEl.title = group.id;
        const brief = swarmBrief(group, tr);
        const briefEl = el('span', 'acw-swarm-brief', brief.label);
        briefEl.title = brief.full;
        head.append(
          el('span', 'acw-swarm-chevron acw-mono', '▸'),
          hostIcon,
          el('span', 'acw-swarm-prefix acw-mono', SWARM_NAME_PREFIX),
          briefEl,
          idEl,
          el('span', 'acw-swarm-status', flowStatusLabel(group.status, tr)),
          el('span', 'acw-swarm-meta acw-mono', swarmTime(group, tr)),
          createPixelStatusIcon(group.status)
        );
        head.addEventListener('click', (ev) => {
          // The host-injected delete button stops propagation itself; ignore
          // clicks that originate from any other nested control just in case.
          if (ev.target && ev.target.closest && ev.target.closest('button')) return;
          toggleFlowCard(card, group.id);
        });
        head.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            toggleFlowCard(card, group.id);
          }
        });

        const path = el('div', 'acw-swarm-path acw-swarm-fold');
        const rootSub = String(group.root?.model || 'swarm');
        const rootNode = createFlowNode(
          'swarm',
          rootSub,
          group.status,
          () => {
            if (group.root) toggleFlowStepDetail(group.root.id);
          },
          tr
        );
        rootNode.disabled = !group.root;
        path.appendChild(rootNode);
        let previousParallel = false;
        for (const stage of group.stages) {
          path.appendChild(
            el(
              'span',
              previousParallel ? 'acw-swarm-link acw-swarm-join' : 'acw-swarm-link',
              previousParallel ? '⇢' : '›'
            )
          );
          if (!stage.parallel) {
            const step = stage.steps[0];
            path.appendChild(
              createFlowNode(
                flowNodeLabel(step, tr, stage, 0),
                `${step.target || 'agent'} · ${formatClockDuration(step.elapsed_ms)}`,
                String(step.status || 'done'),
                () => toggleFlowStepDetail(step.id),
                tr
              )
            );
          } else {
            const branch = el('div', 'acw-swarm-branch');
            branch.dataset.stage = String(stage.index);
            branch.appendChild(
              el(
                'div',
                'acw-swarm-branch-label',
                tr.flowParallelStage(stage.index, stage.steps.length)
              )
            );
            const branchSteps = el('div', 'acw-swarm-branch-steps');
            stage.steps.forEach((step, position) => {
              branchSteps.appendChild(
                createFlowNode(
                  flowNodeLabel(step, tr, stage, position),
                  `${step.target || 'agent'} · ${formatClockDuration(step.elapsed_ms)}`,
                  String(step.status || 'done'),
                  () => toggleFlowStepDetail(step.id),
                  tr
                )
              );
            });
            branch.appendChild(branchSteps);
            path.appendChild(branch);
          }
          previousParallel = stage.parallel;
        }

        const current = el(
          'div',
          'acw-swarm-current acw-swarm-fold',
          group.phase ? tr.flowCurrent(group.phase) : tr.flowNoPhase
        );
        current.title = group.phase || '';
        // Hosts that opt in (dsh/agy) get the honeycomb graph built straight
        // from the group data. PANEL leaves flowHive off so its own overlay
        // keeps reading this linear path, exactly as before.
        let diagram = path;
        if (flowHive) {
          card.dataset.hive = 'true';
          diagram = buildHiveGraph(group, tr) || path;
        }
        card.append(head, diagram, current);
        const focusedStep =
          (group.root && group.root.id === state.flowStepFocus ? group.root : null) ||
          group.steps.find((step) => step.id === state.flowStepFocus) ||
          null;
        if (focusedStep) card.appendChild(createFlowStepDetail(focusedStep, tr));
        flowBody.appendChild(card);
        applyFlowCardExpanded(card, group.id);
      }
    }

    function renderAll() {
      state.stepOrdinals = buildStepOrdinals(state.jobs);
      renderHeaderAndCaps();
      renderFlows();
      // The workflow tab owns the path diagram and nothing else: no delegated
      // task cards render beneath it. Session/workspace are the only views with
      // a task list; they show flow steps but never the flow root itself.
      listEl.hidden = state.scope === 'flow';
      if (state.scope === 'flow') {
        cardRecords.clear();
        listEl.textContent = '';
        return;
      }
      const taskJobs = state.jobs.filter((j) => !isFlowRoot(j));
      const visibleJobs =
        state.scope === 'session' ? taskJobs.filter((j) => j.caller_match) : taskJobs;
      if (renderEmptyState(visibleJobs)) return;

      const emptyNode = listEl.querySelector('.acw-empty-state');
      if (emptyNode) emptyNode.remove();

      const visibleIds = new Set(visibleJobs.map((j) => j.id));
      for (const [id, rec] of cardRecords.entries()) {
        if (!visibleIds.has(id)) {
          rec.card.remove();
          cardRecords.delete(id);
        }
      }

      let cursor = listEl.firstElementChild;
      for (const job of visibleJobs) {
        let rec = cardRecords.get(job.id);
        if (!rec) {
          rec = createCardRecord(job.id);
          cardRecords.set(job.id, rec);
        }
        updateCardRecord(rec, job);
        if (rec.card !== cursor) {
          const qTop = rec.detail ? rec.detail.queryCard.viewport.scrollTop || 0 : 0;
          const rTop = rec.detail ? rec.detail.replyCard.viewport.scrollTop || 0 : 0;
          listEl.insertBefore(rec.card, cursor);
          if (rec.detail) {
            if (qTop > 0) rec.detail.queryCard.viewport.scrollTop = qTop;
            if (rTop > 0) rec.detail.replyCard.viewport.scrollTop = rTop;
          }
        } else {
          cursor = cursor.nextElementSibling;
        }
      }
    }

    function isVisible() {
      if (state.destroyed) return false;
      if (typeof document !== 'undefined' && document.hidden) return false;
      if ('isConnected' in container && !container.isConnected) return false;
      if (
        typeof container.getClientRects === 'function' &&
        container.getClientRects().length === 0
      ) {
        return false;
      }
      return true;
    }

    function stopTimers() {
      if (state.pollTimer) {
        clearTimeout(state.pollTimer);
        state.pollTimer = null;
      }
      if (state.tickTimer) {
        clearInterval(state.tickTimer);
        state.tickTimer = null;
      }
    }

    function scheduleNextPoll() {
      if (state.pollTimer) {
        clearTimeout(state.pollTimer);
        state.pollTimer = null;
      }
      if (!isVisible()) {
        stopTimers();
        return;
      }
      const hasRunning = state.jobs.some((j) => j.status === 'running');
      state.pollTimer = setTimeout(
        () => {
          state.pollTimer = null;
          void refresh();
        },
        hasRunning ? RUNNING_POLL_MS : IDLE_POLL_MS
      );

      if (hasRunning && !state.tickTimer) {
        state.tickTimer = setInterval(() => {
          const nodes = listEl.querySelectorAll('[data-running-start]');
          for (const node of nodes) {
            const started = Date.parse(node.dataset.runningStart || '');
            if (Number.isFinite(started)) {
              node.textContent = formatClockDuration(Date.now() - started);
            }
          }
        }, TICK_MS);
      } else if (!hasRunning && state.tickTimer) {
        clearInterval(state.tickTimer);
        state.tickTimer = null;
      }
    }

    async function refresh(refreshOpts) {
      if (state.destroyed || !adapter || !adapter.fetchBoard) return;
      if (!(refreshOpts && refreshOpts.force) && !isVisible()) {
        stopTimers();
        return;
      }
      if (state.inFlight) {
        state.queuedRefresh = true;
        return;
      }
      if (state.pollTimer) {
        clearTimeout(state.pollTimer);
        state.pollTimer = null;
      }
      state.inFlight = true;
      try {
        const board = await adapter.fetchBoard({ scope: state.scope });
        if (state.destroyed) return;
        const prevStatuses = new Map(state.jobs.map((j) => [j.id, j.status]));
        state.jobs = Array.isArray(board && board.jobs) ? board.jobs : [];
        state.workspace = (board && board.workspace) || state.workspace;
        state.callerSessionId = (board && board.caller_session_id) || state.callerSessionId || null;
        state.notice = (board && board.notice) || '';
        state.error = '';

        if (state.lastAutoSessionId !== null && state.callerSessionId !== state.lastAutoSessionId) {
          state.userPinnedScope = false;
        }
        if (state.callerSessionId) state.lastAutoSessionId = state.callerSessionId;
        if (!state.userPinnedScope) {
          const hasMatch =
            Boolean(state.callerSessionId) &&
            state.jobs.some((j) => j.caller_match && !isFlowRoot(j));
          state.scope = hasMatch ? 'session' : 'workspace';
        }

        renderAll();

        for (const id of state.expanded) {
          const job = state.jobs.find((j) => j.id === id);
          if (!job) {
            state.detailQueued.delete(id);
            continue;
          }
          const prev = prevStatuses.get(id);
          if (
            !state.details.has(id) ||
            job.status === 'running' ||
            prev !== job.status ||
            state.detailQueued.has(id)
          ) {
            state.detailQueued.delete(id);
            void loadDetail(id, true);
          }
        }
      } catch (err) {
        if (!state.destroyed) {
          state.error = (err && err.message) || 'Unable to load workspace tasks.';
          renderHeaderAndCaps();
        }
      } finally {
        state.inFlight = false;
        if (!state.destroyed) {
          if (state.queuedRefresh && isVisible()) {
            state.queuedRefresh = false;
            void refresh();
          } else {
            state.queuedRefresh = false;
            renderHeaderAndCaps();
            scheduleNextPoll();
          }
        }
      }
    }

    async function handleManualRefresh() {
      if (state.destroyed || state.manualRefreshing) return;
      state.manualRefreshing = true;
      renderHeaderAndCaps();
      const minSpin = new Promise((resolve) => setTimeout(resolve, 560));
      try {
        await Promise.all([refresh({ force: true }), minSpin]);
      } finally {
        if (!state.destroyed) {
          state.manualRefreshing = false;
          renderHeaderAndCaps();
        }
      }
    }

    function onVisibilityChange() {
      if (state.destroyed) return;
      if (!isVisible()) {
        stopTimers();
      } else if (!state.pollTimer && !state.inFlight) {
        void refresh();
      }
    }

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    let observer = null;
    if (typeof IntersectionObserver === 'function') {
      observer = new IntersectionObserver((entries) => {
        const last = entries && entries[entries.length - 1];
        if (!last) return;
        if (last.isIntersecting) onVisibilityChange();
        else stopTimers();
      });
      observer.observe(container);
    }

    const unsubscribe =
      adapter && adapter.subscribe
        ? adapter.subscribe((update) => {
            if (state.destroyed) return;
            if (update && update.workspaceLabel !== undefined) {
              state.workspace = update.workspaceLabel || '';
            }
            if (
              update &&
              update.sessionId !== undefined &&
              update.sessionId !== state.callerSessionId
            ) {
              state.callerSessionId = update.sessionId || null;
              state.userPinnedScope = false;
            }
            if (isVisible()) void refresh();
          })
        : null;

    renderAll();
    if (isVisible()) void refresh();

    return {
      refresh,
      setScope(nextScope) {
        applyScopeSelection(nextScope, true);
      },
      destroy() {
        state.destroyed = true;
        stopTimers();
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisibilityChange);
        }
        if (observer) observer.disconnect();
        if (typeof unsubscribe === 'function') unsubscribe();
        container.textContent = '';
      },
    };
  }

  // `mount` is the only runtime entry point; exposing the label formatter lets
  // unit tests assert the exact model text without driving the whole DOM.
  return {
    mount,
    shortModelLabel,
    buildFlowGroups,
    flowNodeLabel,
    buildStepOrdinals,
    formatStepPreview,
    shortFlowStage,
  };
})();

if (typeof globalThis !== 'undefined') {
  globalThis.AcwBoard = AcwBoard;
}
