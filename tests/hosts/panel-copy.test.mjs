import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const SOURCE = fs.readFileSync(path.join(ROOT, 'src', 'panel', 'ui', 'panel.js'), 'utf8');

// panel.js is a classic script, so exercise the real copy helpers in a vm with
// injected browser globals instead of reimplementing their logic in the test.
function loadCopyCommand(opts = {}) {
  const { clipboard = true, writeError = false, execResult = true, execThrows = false } = opts;
  const start = SOURCE.indexOf('  function legacyCopy(text) {');
  const end = SOURCE.indexOf('  function selectHost(host) {');
  assert.ok(start > 0 && end > start, 'copy helpers exist in panel.js');
  const appended = [];
  const removed = [];
  const notices = [];
  const writes = [];
  const ctx = vm.createContext({
    el(tag) {
      assert.equal(tag, 'textarea');
      const node = {
        value: '',
        style: {},
        setAttribute() {},
        select() {},
        setSelectionRange() {},
        remove() {
          removed.push(node);
        },
      };
      return node;
    },
    app: {
      appendChild(node) {
        appended.push(node);
      },
    },
    navigator: clipboard
      ? {
          clipboard: {
            writeText: async (text) => {
              writes.push(text);
              if (writeError) throw new Error('NotAllowedError: clipboard blocked');
            },
          },
        }
      : {},
    document: {
      execCommand: () => {
        if (execThrows) throw new Error('execCommand blocked');
        return execResult;
      },
    },
    showNotice(text, kind) {
      notices.push({ text, kind });
    },
  });
  vm.runInContext(`${SOURCE.slice(start, end)}\nglobalThis.copyCommand = copyCommand;`, ctx);
  return { copyCommand: ctx.copyCommand, appended, removed, notices, writes };
}

const HOST = { command: '/acw-swarm' };

test('copy button uses the clipboard API when it is available', async () => {
  const env = loadCopyCommand();
  await env.copyCommand(HOST);
  assert.deepEqual(env.writes, ['/acw-swarm ']);
  assert.equal(env.appended.length, 0, 'no textarea needed');
  assert.equal(env.notices[0].kind, 'ok');
  assert.match(env.notices[0].text, /已复制 \/acw-swarm/u);
});

test('copy button falls back to execCommand when clipboard write is rejected', async () => {
  const env = loadCopyCommand({ writeError: true });
  await env.copyCommand(HOST);
  assert.equal(env.writes.length, 1, 'modern API was attempted first');
  assert.equal(env.appended.length, 1, 'selection fallback ran');
  assert.equal(env.appended[0].value, '/acw-swarm ');
  assert.equal(env.removed.length, 1, 'temporary textarea removed');
  assert.equal(env.notices[0].kind, 'ok');
  assert.match(env.notices[0].text, /已复制 \/acw-swarm/u);
});

test('copy button falls back when the clipboard API is missing', async () => {
  const env = loadCopyCommand({ clipboard: false });
  await env.copyCommand(HOST);
  assert.equal(env.appended.length, 1);
  assert.equal(env.removed.length, 1);
  assert.equal(env.notices[0].kind, 'ok');
});

test('copy button reports a usable manual value instead of a bare error', async () => {
  const env = loadCopyCommand({ clipboard: false, execResult: false });
  await env.copyCommand(HOST);
  assert.equal(env.notices[0].kind, 'error');
  assert.match(env.notices[0].text, /请手动复制：\/acw-swarm/u);
  assert.equal(env.removed.length, 1, 'textarea cleaned up even on failure');
});

test('copy button survives both clipboard and execCommand failures', async () => {
  const env = loadCopyCommand({ writeError: true, execThrows: true });
  await env.copyCommand(HOST);
  assert.equal(env.notices[0].kind, 'error');
  assert.equal(env.removed.length, 1, 'finally still removes the textarea');
});

test('copy button guards hosts without a command', async () => {
  const env = loadCopyCommand();
  await env.copyCommand({});
  assert.equal(env.writes.length, 0);
  assert.equal(env.appended.length, 0);
  assert.equal(env.notices[0].kind, 'error');
  assert.match(env.notices[0].text, /暂无可复制的指令/u);
});
