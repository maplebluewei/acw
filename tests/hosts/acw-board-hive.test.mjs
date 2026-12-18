import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT_DIR } from '../helpers/paths.mjs';

// Minimal DOM shim: the hive graph is built with createElementNS, SVG
// setAttribute, and style.setProperty, none of which the polling test's shim
// needs. Keep this one focused on the honeycomb rendering path.
function attachInnerHtml(node) {
  let htmlVal = '';
  Object.defineProperties(node, {
    innerHTML: {
      get() {
        return htmlVal;
      },
      set(value) {
        htmlVal = String(value ?? '');
        node.children = htmlVal.trim() ? [createFakeNode('svg')] : [];
      },
    },
    firstChild: {
      get() {
        return node.children[0] || null;
      },
    },
  });
}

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
  attachInnerHtml(node);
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
    assert.equal(
      container.querySelector('.acw-swarm-prefix').textContent,
      'swarm · ',
      'every swarm row is labelled with the swarm prefix'
    );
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

test('collapsed swarm name is compact while keeping the full prompt in its tooltip', async () => {
  const longPrompt = '并行审查五个模块并汇总改进建议，输出最终报告';
  const jobs = hiveJobs.map((job, index) =>
    index === 0 ? { ...job, prompt_preview: longPrompt } : job
  );
  await withBoard(async ({ AcwBoard, container }) => {
    const board = AcwBoard.mount(container, {
      host: 'dsh',
      flowHive: true,
      getInitialState: () => ({ workspaceLabel: '/ws', sessionId: 's1' }),
      fetchBoard: async () => ({ workspace: '/ws', caller_session_id: 's1', jobs }),
    });
    await flush();
    container.querySelectorAll('.acw-seg-btn')[2].click();

    const card = container.querySelector('.acw-swarm-card');
    assert.equal(card.dataset.expanded, 'false', 'swarm list starts collapsed');
    const hostIcon = container.querySelector('.acw-swarm-host-icon');
    assert.ok(hostIcon, 'collapsed row shows the swarm host icon');
    assert.ok(hostIcon.children.length > 0, 'swarm host icon renders its SVG');
    const brief = container.querySelector('.acw-swarm-brief');
    assert.ok(brief, 'collapsed row has a brief');
    assert.equal(brief.textContent, '并行审查5模块', 'long name reduced to one compact clause');
    assert.ok([...brief.textContent].length <= 12, 'visible name stays short');
    assert.equal(brief.title, longPrompt, 'full task name remains available on hover');
    const css = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.css'), 'utf8');
    assert.match(css, /\.acw-swarm-brief\s*\{[^}]*text-align:\s*left/u, 'brief is left aligned');
    assert.match(css, /\.acw-swarm-prefix\s*\{[^}]*flex:\s*none/u, 'prefix cannot squash the name');

    // The collapsed row keeps its start time but never shows elapsed duration.
    const meta = container.querySelector('.acw-swarm-meta');
    assert.ok(meta, 'collapsed row has a time chip');
    assert.ok(meta.textContent.trim(), 'start time is still shown');
    assert.doesNotMatch(
      meta.textContent,
      /·|\b\d+s\b|\b\d+m\d+s\b/u,
      'no duration in the swarm list'
    );
    const boardSource = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.js'), 'utf8');
    const timeFn = boardSource.match(/function swarmTime\([\s\S]*?\n {2}\}/u)?.[0] || '';
    assert.ok(timeFn, 'swarmTime exists');
    assert.doesNotMatch(
      timeFn,
      /formatClockDuration|elapsedMs/u,
      'swarmTime only formats the start time'
    );
    assert.match(
      css,
      /\.acw-swarm-meta:empty\s*\{\s*display:\s*none/u,
      'empty time chip is hidden'
    );

    board.destroy();
  });
});

test('PANEL honeycomb overlay is folded together with the swarm card', () => {
  const panel = fs.readFileSync(path.join(ROOT_DIR, 'src/panel/ui/panel.js'), 'utf8');
  const css = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.css'), 'utf8');
  assert.match(panel, /'panel-flow-graph acw-swarm-fold'/u, 'overlay is a foldable part');
  assert.match(
    panel,
    /graph\.hidden\s*=\s*card\.dataset\.expanded\s*!==\s*'true'/u,
    'injected graph adopts the current collapsed state'
  );
  assert.match(
    css,
    /\.acw-swarm-card \.acw-swarm-fold\[hidden\]\s*\{\s*display:\s*none\s*!important/u,
    'hidden folds are forced off even when a graph sets display'
  );
});

test('swarm icon assets use the honeycomb bee glyph', () => {
  const iconDir = path.join(ROOT_DIR, 'assets', 'icons');
  const pixel = fs.readFileSync(path.join(iconDir, 'acw-swarm-pixel.svg'), 'utf8');
  const smooth = fs.readFileSync(path.join(iconDir, 'acw-swarm.svg'), 'utf8');
  assert.match(pixel, /#FFC24B/u, 'honey fill');
  assert.match(pixel, /#A9F0E6/u, 'bee wings');
  assert.match(smooth, /<polygon/u, 'hexagon cells');
  assert.match(smooth, /<ellipse/u, 'bee body');
});

test('hive-enabled swarm rows stay left aligned in dsh/agy sidebars', () => {
  // `flowHive: true` marks the card with data-hive. Centring the whole card
  // also centred the collapsed head row, so short `swarm · <name>` rows drifted
  // to the middle in dsh/agy while PANEL (no flowHive) stayed flush left.
  const css = fs.readFileSync(path.join(ROOT_DIR, 'src/ui/acw-board.css'), 'utf8');
  const bundle = fs.readFileSync(path.join(ROOT_DIR, 'dsh', 'client.js'), 'utf8');
  for (const [label, text] of [
    ['board css', css],
    ['dsh bundle', bundle],
  ]) {
    const cardRule = /\.acw-swarm-card\[data-hive='true'\]\s*\{([^}]*)\}/u.exec(text);
    assert.ok(cardRule, `${label} has a hive card rule`);
    assert.doesNotMatch(
      cardRule[1],
      /align-items:\s*center/u,
      `${label} must not centre the whole card (it also centres the head row)`
    );
    assert.match(cardRule[1], /align-items:\s*stretch/u, `${label} keeps card items stretched`);
    assert.match(
      text,
      /\.acw-swarm-card-head\s*\{[^}]*justify-content:\s*flex-start/u,
      `${label} keeps the collapsed row flush left`
    );
    assert.match(
      text,
      /\.acw-hive-graph\s*\{[^}]*margin-left:\s*auto[^}]*margin-right:\s*auto/u,
      `${label} centres only the graph`
    );
    assert.match(
      text,
      /^\.acw-swarm-brief\s*\{[^}]*text-align:\s*left/mu,
      `${label} keeps the visible name left aligned`
    );
  }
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
