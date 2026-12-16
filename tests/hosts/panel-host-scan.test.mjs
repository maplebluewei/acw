import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { FAKE_FILES } from '../helpers/paths.mjs';
import {
  buildHostPathSpecs,
  existingPaths,
  resolvePanelHome,
  resolvePanelHomeCandidates,
  scanPluginMounts,
} from '../../src/panel/host-paths.mjs';
import { clearHostScanCache, scanCliLayerSync, scanHosts } from '../../src/panel/host-scan.mjs';

const BIN_KEYS = {
  agy: 'AGY_BIN',
  codex: 'CODEX_BIN',
  claude: 'CLAUDE_BIN',
  dsh: 'DSH_BIN',
  grok: 'GROK_BIN',
  cursor: 'CURSOR_BIN',
  kiro: 'KIRO_BIN',
};

async function withPanelEnv(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-panel-home-'));
  const saved = {};
  const keys = [...Object.values(BIN_KEYS), 'ACW_HOME', 'ACW_CONFIG_DIR', 'ACW_PANEL_HOME'];
  for (const key of keys) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  process.env.ACW_HOME = path.join(home, '.acw');
  process.env.ACW_CONFIG_DIR = process.env.ACW_HOME;
  for (const [id, key] of Object.entries(BIN_KEYS)) process.env[key] = FAKE_FILES[id];
  clearHostScanCache();
  try {
    return await fn({ home, acwHome: process.env.ACW_HOME });
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    clearHostScanCache();
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test('host path specs cover all seven targets with platform-specific app paths', () => {
  const { home, specs } = buildHostPathSpecs({ home: '/tmp/panel-home', env: {} });
  assert.equal(home, '/tmp/panel-home');
  assert.deepEqual(Object.keys(specs).sort(), [...Object.keys(BIN_KEYS), 'swarm'].sort());
  for (const [id, spec] of Object.entries(specs)) {
    if (id === 'swarm') continue;
    assert.ok(Array.isArray(spec.pluginRoots) && spec.pluginRoots.length > 0);
    assert.ok(Array.isArray(spec.manifests) && spec.manifests.length > 0);
  }
  assert.ok(specs.cursor.appPaths.some((p) => p.includes('Cursor.app')));
  const win = buildHostPathSpecs({ home: 'C:\\Users\\me', env: {}, platform: 'win32' });
  assert.ok(win.specs.cursor.appPaths.some((p) => p.includes('Programs')));
});

test('resolvePanelHome prefers explicit value then ACW_PANEL_HOME', () => {
  assert.equal(resolvePanelHome('/tmp/explicit'), '/tmp/explicit');
  const prev = process.env.ACW_PANEL_HOME;
  process.env.ACW_PANEL_HOME = '/tmp/from-env';
  try {
    assert.equal(resolvePanelHome(''), '/tmp/from-env');
  } finally {
    if (prev === undefined) delete process.env.ACW_PANEL_HOME;
    else process.env.ACW_PANEL_HOME = prev;
  }
});

test('sandboxed HOME profiles also scan the real user home', () => {
  const realHome = path.join(os.tmpdir(), 'acw-real-home-fixture');
  const sandboxHome = path.join(realHome, '.wb-home-1');
  assert.deepEqual(resolvePanelHomeCandidates(sandboxHome, {}, realHome), [sandboxHome, realHome]);
  assert.deepEqual(resolvePanelHomeCandidates('/Users/someone', {}, realHome), ['/Users/someone']);
  assert.deepEqual(resolvePanelHomeCandidates('', { ACW_PANEL_HOME: '/tmp/pinned' }, realHome), [
    '/tmp/pinned',
  ]);
});

test('host path specs merge config and plugin roots across home candidates', () => {
  const realHome = path.join(os.tmpdir(), 'acw-real-home-fixture');
  const sandboxHome = path.join(realHome, '.wb-home-1');
  const { home, homeCandidates, specs } = buildHostPathSpecs({
    homeCandidates: [sandboxHome, realHome],
    env: {},
  });
  assert.equal(home, sandboxHome);
  assert.deepEqual(homeCandidates, [sandboxHome, realHome]);
  assert.ok(specs.agy.configPaths.includes(path.join(realHome, '.gemini')));
  assert.ok(specs.agy.configPaths.includes(path.join(sandboxHome, '.gemini')));
  assert.ok(
    specs.agy.pluginRoots.includes(path.join(realHome, '.gemini', 'config', 'plugins', 'acw'))
  );
  assert.ok(
    specs.agy.pluginRoots.includes(path.join(sandboxHome, '.gemini', 'config', 'plugins', 'acw'))
  );
});

test('sandboxed home discovers agy plugins installed under the real user home', async () => {
  const realHome = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-real-home-'));
  const sandboxHome = path.join(realHome, '.wb-home-1');
  const agyRoot = path.join(realHome, '.gemini', 'config', 'plugins', 'acw');
  fs.mkdirSync(sandboxHome, { recursive: true });
  fs.mkdirSync(agyRoot, { recursive: true });
  fs.writeFileSync(
    path.join(agyRoot, 'plugin.json'),
    JSON.stringify({ name: 'acw', version: '0.2.0' })
  );
  try {
    await withPanelEnv(async () => {
      const result = await scanHosts({
        home: sandboxHome,
        homeCandidates: [sandboxHome, realHome],
        force: true,
      });
      const agy = result.hosts.find((h) => h.id === 'agy');
      assert.equal(agy.plugin.mounted, true);
      assert.ok(agy.plugin.roots.includes(agyRoot));
      assert.equal(agy.plugin.version, '0.2.0');
      assert.equal(agy.status, 'ready');
      assert.deepEqual(result.scan_meta.home_candidates, [sandboxHome, realHome]);
    });
  } finally {
    fs.rmSync(realHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

test('plugin mount scan reads manifests and version from candidate roots', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-panel-plugin-'));
  try {
    fs.writeFileSync(
      path.join(root, 'plugin.json'),
      JSON.stringify({ name: 'acw', version: '9.9.9' })
    );
    const result = scanPluginMounts({
      pluginRoots: [root, path.join(root, 'missing')],
      manifests: ['plugin.json', '.mcp.json'],
    });
    assert.equal(result.roots.length, 1);
    assert.equal(result.manifests.length, 1);
    assert.equal(result.version, '9.9.9');
    assert.equal(existingPaths([root]).length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scanHosts reports env-sourced CLIs and caches the result', async () => {
  await withPanelEnv(async ({ home }) => {
    const first = await scanHosts({ home });
    assert.equal(first.hosts.length, 8);
    assert.equal(first.scan_meta.home, home);
    assert.equal(first.scan_meta.cached, false);
    for (const host of first.hosts.filter((h) => h.id !== 'swarm')) {
      assert.equal(host.cli.installed, true, `${host.id} CLI missing`);
      assert.equal(host.cli.source, 'env');
      assert.equal(host.status, 'needs_install');
      assert.ok(host.actions.includes('install'));
    }
    const swarm = first.hosts.find((h) => h.id === 'swarm');
    assert.equal(swarm.label, 'Acw Swarm');
    assert.equal(swarm.command, '/acw-swarm');
    assert.equal(swarm.status, 'ready');
    assert.equal(swarm.cli.installed, false);
    assert.ok(swarm.actions.includes('dispatch'));
    const second = await scanHosts({ home });
    assert.equal(second.scan_meta.cached, true);
    const forced = await scanHosts({ home, force: true });
    assert.equal(forced.scan_meta.cached, false);
  });
});

test('a mounted plugin upgrades status to ready and exposes drift', async () => {
  await withPanelEnv(async ({ home }) => {
    const codexRoot = path.join(home, '.codex', 'plugins', 'cache', 'acw');
    fs.mkdirSync(codexRoot, { recursive: true });
    fs.writeFileSync(
      path.join(codexRoot, 'plugin.json'),
      JSON.stringify({ name: 'acw', version: '0.0.1' })
    );
    clearHostScanCache();
    const result = await scanHosts({ home, force: true });
    const codex = result.hosts.find((h) => h.id === 'codex');
    assert.equal(codex.status, 'ready');
    assert.equal(codex.plugin.mounted, true);
    assert.equal(codex.plugin.drift, 'outdated');
    assert.ok(codex.actions.includes('dispatch'));
    assert.ok(!codex.actions.includes('install'));
  });
});

test('scanCliLayerSync agrees with the panel CLI layer', async () => {
  await withPanelEnv(async ({ home }) => {
    const [panel, direct] = [await scanHosts({ home, force: true }), scanCliLayerSync()];
    for (const host of panel.hosts) {
      assert.equal(host.cli.binary, direct[host.id]?.binary || null);
    }
  });
});
