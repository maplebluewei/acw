import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const HOST_LABELS = {
  agy: 'Antigravity',
  codex: 'Codex CLI',
  claude: 'Claude Code',
  dsh: 'DeepSeek Harness',
  grok: 'Grok',
  cursor: 'Cursor',
  kiro: 'Kiro CLI',
};

export const HOST_COMMAND = Object.fromEntries(
  Object.keys(HOST_LABELS).map((id) => [id, `/acw-${id}`])
);

const POSIX_APPS = {
  agy: ['/Applications/Antigravity.app'],
  codex: ['/Applications/Codex.app'],
  claude: [],
  dsh: ['/Applications/DeepSeek Harness.app'],
  grok: ['/Applications/Grok.app'],
  cursor: ['/Applications/Cursor.app'],
  kiro: ['/Applications/Kiro CLI.app'],
};

function winApps(home, env) {
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  return {
    agy: [path.join(local, 'Programs', 'Antigravity')],
    codex: [path.join(local, 'Programs', 'Codex')],
    claude: [],
    dsh: [path.join(local, 'Programs', 'DeepSeek Harness')],
    grok: [path.join(local, 'Programs', 'Grok')],
    cursor: [path.join(local, 'Programs', 'Cursor')],
    kiro: [path.join(local, 'Programs', 'Kiro CLI')],
  };
}

function homeConfigs(home, env) {
  const acwHome = env.ACW_HOME || env.ACW_CONFIG_DIR || path.join(home, '.acw');
  return {
    agy: [path.join(home, '.gemini')],
    codex: [path.join(home, '.codex'), path.join(acwHome, 'codex-marketplace')],
    claude: [path.join(home, '.claude')],
    dsh: [path.join(home, 'Documents', 'deepseek-harness')],
    grok: [path.join(home, '.grok'), path.join(acwHome, 'grok-plugin')],
    cursor: [path.join(home, '.cursor')],
    kiro: [path.join(home, '.kiro')],
  };
}

function pluginRoots(home, env) {
  const acwHome = env.ACW_HOME || env.ACW_CONFIG_DIR || path.join(home, '.acw');
  return {
    agy: [env.ACW_AGY_PLUGINS_DIR || path.join(home, '.gemini', 'config', 'plugins')].map((root) =>
      path.join(root, 'acw')
    ),
    codex: [
      env.ACW_CODEX_MARKETPLACE_DIR || path.join(acwHome, 'codex-marketplace'),
      path.join(home, '.codex', 'plugins', 'cache', 'acw'),
    ],
    claude: [path.join(home, '.claude', 'plugins', 'marketplaces', 'maplebluewei-acw')],
    dsh: [path.join(home, 'Documents', 'deepseek-harness', 'default-workspace', 'acw')],
    grok: [env.ACW_GROK_PLUGIN_DIR || path.join(acwHome, 'grok-plugin')],
    cursor: [env.ACW_CURSOR_PLUGINS_DIR || path.join(home, '.cursor', 'plugins', 'local')].map(
      (root) => path.join(root, 'acw')
    ),
    kiro: [env.ACW_KIRO_AGENTS_DIR || path.join(home, '.kiro', 'agents')],
  };
}

const PLUGIN_MANIFESTS = {
  agy: ['plugin.json'],
  codex: ['.codex-plugin/plugin.json', '.agents/plugins/marketplace.json', 'plugin.json'],
  claude: ['.claude-plugin/plugin.json', 'plugin.json'],
  dsh: ['dsh/package.json', 'plugin.json'],
  grok: ['.grok-plugin/plugin.json', 'plugin.json'],
  cursor: ['plugin.json'],
  kiro: ['acw.json', 'settings/mcp.json'],
};

export function resolvePanelHome(rawHome) {
  const candidate =
    typeof rawHome === 'string' && rawHome.trim()
      ? rawHome.trim()
      : process.env.ACW_PANEL_HOME || os.homedir();
  return path.resolve(candidate);
}

export function buildHostPathSpecs({ home, env = process.env, platform = process.platform } = {}) {
  const resolvedHome = resolvePanelHome(home);
  const apps = platform === 'win32' ? winApps(resolvedHome, env) : POSIX_APPS;
  const configs = homeConfigs(resolvedHome, env);
  const roots = pluginRoots(resolvedHome, env);
  const specs = {};
  for (const id of Object.keys(HOST_LABELS)) {
    specs[id] = {
      appPaths: apps[id] || [],
      configPaths: configs[id] || [],
      pluginRoots: roots[id] || [],
      manifests: PLUGIN_MANIFESTS[id] || [],
    };
  }
  return { home: resolvedHome, specs };
}

export function existingPaths(candidates) {
  const out = [];
  for (const candidate of Array.isArray(candidates) ? candidates : []) {
    try {
      if (fs.existsSync(candidate)) out.push(candidate);
    } catch {
      /* ignore unreadable paths */
    }
  }
  return out;
}

export function readManifestMeta(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      name: typeof parsed.name === 'string' ? parsed.name : null,
      version: typeof parsed.version === 'string' ? parsed.version : null,
      acwBin: typeof parsed.acwBin === 'string' ? parsed.acwBin : null,
    };
  } catch {
    return null;
  }
}

export function scanPluginMounts(spec) {
  const roots = existingPaths(spec.pluginRoots);
  const manifests = [];
  let version = null;
  for (const root of roots) {
    for (const rel of spec.manifests) {
      const file = path.join(root, rel);
      if (!fs.existsSync(file)) continue;
      const meta = readManifestMeta(file);
      manifests.push({ file, ...(meta || {}) });
      if (meta?.version && !version) version = meta.version;
    }
  }
  return { roots, manifests, version };
}
