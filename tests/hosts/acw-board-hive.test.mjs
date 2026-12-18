import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../helpers/paths.mjs';

// Minimal DOM shim: the hive graph is built with createElementNS, SVG
// setAttribute, and style.setProperty, none of which the polling test's shim
// needs. Keep this one focused on the honeycomb rendering path.
function createFakeNode(tag) {
  const listeners = new Map();
  let textVal = '';
  const node = {
    tagName: tag,
    className: '',
    hidden: false,
    disabled: false,
    isConnected: true,
    scrollTop: 0,
    rects: [{ width: 320, height: 600 }],
    style: { setProperty() {} },
    dataset: {},
    classList: {
      add(...names) {
        const set = new Set(
          String(node.className || '')
            .split(/\s+/u)
            .filter(Boolean)
        );
        for (const n of names) set.add(n);
        node.className = [...set].join(' ');
      },
    },
    children: [],
    parentNode: null,
    attributes: {},
    get textContent() {
      return textVal;
    },
    set textContent(v) {
      textVal = String(v ?? '');
      node.children = [];
    },
    get firstElementChild() {
      return node.children[0] || null;
    },
    get nextElementSibling() {
      if (!node.parentNode) return null;
      const idx = node.parentNode.children.indexOf(node);
      return idx >= 0 ? node.parentNode.children[idx + 1] || null : null;
    },
    getClientRects() {
      return node.rects;
    },
    setAttribute(name, value) {
      if (name === 'class') node.className = String(value);
      else if (name === 'style') node.style = String(value);
      else if (name.startsWith('data-')) {
        const key = name.slice(5).replace(/-([a-z])/gu, (_, c) => c.toUpperCase());
        node.dataset[key] = String(value);
      }
      node.attributes[name] = String(value);
    },
    getAttribute(name) {
      return node.attributes[name] ?? null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    click() {
      const ev = { stopPropagation() {} };
      for (const fn of listeners.get('click') || []) fn(ev);
    },
    appendChild(child) {
      if (!child) return child;
      child.parentNode = node;
      node.children.push(child);
      return child;
    },
    append(...items) {
      for (const it of items) node.appendChild(it);
    },
    replaceChildren(...items) {
      node.children = [];
      for (const it of items) node.appendChild(it);
    },
    insertBefore(child, ref) {
      const idx = node.children.indexOf(ref);
      child.parentNode = node;
      node.children.splice(idx < 0 ? node.children.length : idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = node.children.indexOf(child);
      if (idx >= 0) node.children.splice(idx, 1);
      return child;
    },
    querySelector(sel) {
      return node.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const out = [];
      const classes = (sel.match(/\.[a-z0-9_-]+/giu) || []).map((c) => c.slice(1));
      const walk = (n) => {
        for (const child of n.children || []) {
          const nodeClasses = String(child.className || '').split(/\s+/u);
          if (classes.every((c) => nodeClasses.includes(c))) out.push(child);
          walk(child);
        }
      };
      walk(node);
      return out;
    },
  };
  return node;
}

async function withBoard(fn) {
  const saved = {
    window: globalThis.window,
    document: globalThis.document,
    IntersectionObserver: globalThis.IntersectionObserver,
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
    setInterval: globalThis.setInterval,
    clearInterval: globalThis.clearInterval,
  };
  const container = createFakeNode('div');
  const doc = {
    hidden: false,
    body: createFakeNode('body'),
    createElement: createFakeNode,
    createElementNS: (_ns, tag) => createFakeNode(tag),
    createTextNode: (t) => ({ textContent: String(t) }),
    addEventListener() {},
    removeEventListener() {},
    querySelector: () => null,
  };
  globalThis.window = globalThis;
  globalThis.document = doc;
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  globalThis.setTimeout = (cb) => ({ cb, ms: 2000 });
  globalThis.clearTimeout = () => {};
  globalThis.setInterval = () => ({});
  globalThis.clearInterval = () => {};

  const boardSrc = fs.readFileSync(path.join(ROOT_DIR, 'src', 'ui', 'acw-board.js'), 'utf8');
  new Function(boardSrc)();
  try {
    await fn({ AcwBoard: globalThis.AcwBoard, container });
  } finally {
    Object.assign(globalThis, saved);
  }
}

const flush = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => process.nextTick(r));
};

const hiveJobs = [
  {
    id: 'flow-hive',
    target: 'flow',
    status: 'running',
    started_at: '2026-01-01T00:00:00Z',
    model: 'swarm',
    prompt_preview: '审查并重构蜂巢布局',
  },
  {
    id: 'hive-agy',
    target: 'agy',
    flow_id: 'flow-hive',
    flow_stage: 'directive-1-agy',
    flow_group: 'g1',
    status: 'done',
    started_at: '2026-01-01T00:00:01Z',
    effective_model: 'agy-hydrogen',
    prompt_preview: '审查实现',
  },
  {
    id: 'hive-kiro',
    target: 'kiro',
    flow_id: 'flow-hive',
    flow_stage: 'directive-1-kiro',
    flow_group: 'g1',
    status: 'done',
    started_at: '2026-01-01T00:00:01Z',
    effective_model: 'kiro-model',
    prompt_preview: '汇总结果',
  },
  {
    id: 'hive-cursor',
    target: 'cursor',
    flow_id: 'flow-hive',
    flow_stage: 'directive-2-cursor',
    status: 'queued',
    started_at: '2026-01-01T00:00:02Z',
    prompt_preview: '复查',
  },
];

test('flowHive renders a honeycomb graph instead of the linear path', async () => {
  await withBoard(async ({ AcwBoard, container }) => {
    const board = AcwBoard.mount(container, {
      host: 'dsh',
      flowHive: true,
      getInitialState: () => ({ workspaceLabel: '/ws', sessionId: 's1' }),
      fetchBoard: async () => ({ workspace: '/ws', caller_session_id: 's1', jobs: hiveJobs }),
    });
    await flush();
    container.querySelectorAll('.acw-seg-btn')[2].click();

    const card = container.querySelector('.acw-swarm-card');
    assert.ok(card, 'swarm card exists');
    assert.equal(card.dataset.hive, 'true');
    // Swarms are collapsed by default: header shows a brief + time, the honeycomb
    // is present in the DOM but folded away until the header is clicked.
    assert.equal(card.dataset.expanded, 'false');
    const folds = container.querySelectorAll('.acw-swarm-fold');
    assert.ok(folds.length > 0 && folds.every((f) => f.hidden), 'all diagram parts folded');
    const briefText = container
      .querySelectorAll('.acw-swarm-brief')
      .map((n) => n.textContent)
      .join(' ');
    assert.match(briefText, /审查并重构蜂巢布局/, 'collapsed row shows the swarm brief');
    assert.ok(container.querySelector('.acw-swarm-chevron'));

    // Expanding reveals the graph and flips the state/aria markers.
    card.querySelector('.acw-swarm-card-head').click();
    assert.equal(card.dataset.expanded, 'true');
    assert.ok(container.querySelectorAll('.acw-swarm-fold').every((f) => !f.hidden));
    assert.equal(card.querySelector('.acw-swarm-card-head').getAttribute('aria-expanded'), 'true');

    assert.equal(container.querySelectorAll('.acw-hive-graph').length, 1);
    // Root + three steps = four hexagonal cells.
    assert.equal(container.querySelectorAll('.acw-hive-hex').length, 4);
    assert.equal(container.querySelectorAll('.acw-hive-line').length, 4, 'adjacent links');
    const lines = container.querySelectorAll('.acw-hive-line');
    assert.ok(lines.every((l) => l.getAttribute('x1') && l.getAttribute('marker-end')));
    assert.equal(lines.filter((l) => l.dataset.done === 'true').length, 0);
    const allText = container
      .querySelectorAll('.acw-hive-hex')
      .map((h) => h.children.map((c) => c.textContent).join(' '))
      .join('\n');
    assert.match(allText, /agy-hydrogen/, 'model shown on hex');
    assert.match(allText, /审查实现/, 'task brief shown on hex');

    // Clicking a hex expands the matching step detail, like the linear node.
    container.querySelectorAll('.acw-hive-hex')[1].click();
    assert.equal(container.querySelectorAll('.acw-swarm-step-detail').length, 1);

    board.destroy();
  });
});

test('flowHive stays off unless a host opts in', async () => {
  await withBoard(async ({ AcwBoard, container }) => {
    const jobs = [
      { id: 'flow-x', target: 'flow', status: 'done', started_at: '2026-01-01T00:00:00Z' },
      {
        id: 'step-x',
        target: 'cursor',
        flow_id: 'flow-x',
        flow_stage: 'directive-1-cursor',
        status: 'done',
        started_at: '2026-01-01T00:00:01Z',
      },
    ];
    const board = AcwBoard.mount(container, {
      host: 'agy',
      getInitialState: () => ({ workspaceLabel: '/ws', sessionId: 's1' }),
      fetchBoard: async () => ({ workspace: '/ws', caller_session_id: 's1', jobs }),
    });
    await flush();
    container.querySelectorAll('.acw-seg-btn')[2].click();

    assert.equal(container.querySelectorAll('.acw-hive-graph').length, 0);
    assert.equal(container.querySelectorAll('.acw-swarm-path').length, 1, 'linear path intact');
    assert.equal(container.querySelector('.acw-swarm-card').dataset.hive, undefined);

    board.destroy();
  });
});
