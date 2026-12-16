import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { acwHomeDir } from '../config.mjs';
import {
  buildSpawnCommand,
  discoverAllTargets,
  loadPinnedTargets,
  resolveTargetBinary,
} from '../targets.mjs';
import { checkTargetCliContract } from '../contract-check.mjs';
import {
  HOST_LABELS,
  HOST_COMMAND,
  buildHostPathSpecs,
  existingPaths,
  scanPluginMounts,
  resolvePanelHome,
} from './host-paths.mjs';

const CACHE_TTL_MS = 30_000;
const PROBE_TIMEOUT_MS = 3000;
const PANEL_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TARGET_ENV_VARS = {
  agy: 'AGY_BIN',
  codex: 'CODEX_BIN',
  claude: 'CLAUDE_BIN',
  dsh: 'DSH_BIN',
  grok: 'GROK_BIN',
  cursor: 'CURSOR_BIN',
  kiro: 'KIRO_BIN',
};

// Only these seven IDs map to real peer CLIs. `swarm` is a panel-only host that
// dispatches directive chains through this repo's own `acw_swarm` tool.
const CLI_TARGET_IDS = ['agy', 'codex', 'claude', 'dsh', 'grok', 'cursor', 'kiro'];
const PANEL_HOST_IDS = [...CLI_TARGET_IDS, 'swarm'];
let cache = null;

export function clearHostScanCache() {
  cache = null;
}

export function scanCliLayerSync() {
  return discoverAllTargets();
}

function readRepoVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(PANEL_ROOT, 'package.json'), 'utf8'));
    return typeof pkg.version === 'string' ? pkg.version : null;
  } catch {
    return null;
  }
}

function probeVersionAsync(binary) {
  return new Promise((resolve) => {
    if (!binary) {
      resolve(null);
      return;
    }
    let spawnCmd;
    try {
      spawnCmd = buildSpawnCommand(binary, ['--version']);
    } catch {
      resolve(null);
      return;
    }
    let settled = false;
    let stdout = '';
    let stderr = '';
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    let child;
    try {
      child = spawn(spawnCmd.cmd, spawnCmd.args, {
        windowsHide: true,
        windowsVerbatimArguments: Boolean(spawnCmd.windowsVerbatimArguments),
      });
    } catch {
      finish(null);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      finish(null);
    }, PROBE_TIMEOUT_MS);
    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', () => {
      clearTimeout(timer);
      finish(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        finish(null);
        return;
      }
      finish(`${stdout}\n${stderr}`.trim().split('\n')[0]?.trim() || null);
    });
  });
}

async function probeCliLayer() {
  const binaries = Object.fromEntries(CLI_TARGET_IDS.map((id) => [id, resolveTargetBinary(id)]));
  const entries = await Promise.all(
    CLI_TARGET_IDS.map(async (id) => [id, await probeVersionAsync(binaries[id])])
  );
  return { binaries, versions: Object.fromEntries(entries) };
}

function inferBinarySource(id, binary, pinned, env) {
  if (!binary) return null;
  const fromEnv = env[TARGET_ENV_VARS[id]];
  if (fromEnv && path.resolve(fromEnv) === path.resolve(binary)) return 'env';
  if (pinned?.binary && path.resolve(pinned.binary) === path.resolve(binary)) return 'pinned';
  const dirs = String(env.PATH || '')
    .split(path.delimiter)
    .filter(Boolean);
  if (dirs.some((dir) => path.dirname(binary) === path.resolve(dir.replace(/^"|"$/g, '')))) {
    return 'path';
  }
  return 'fallback';
}

function deriveStatus(cliInstalled, pluginMounted, appInstalled, configOnly) {
  if (cliInstalled && pluginMounted) return 'ready';
  if (pluginMounted) return 'plugin_only';
  if (cliInstalled || appInstalled) return 'needs_install';
  if (configOnly) return 'app_only';
  return 'unavailable';
}

function deriveActions(status) {
  const actions = ['copy-command'];
  if (status === 'ready' || status === 'plugin_only') actions.push('dispatch');
  if (status !== 'ready') actions.push('install');
  return actions;
}

function buildDescriptor(id, context) {
  const { binaries, versions, pinned, specs, env, repoVersion, includeContracts } = context;
  const spec = specs[id];
  const binary = binaries[id] || null;
  const contract = includeContracts && binary ? checkTargetCliContract(id, binary) : null;
  const appPaths = existingPaths([...spec.appPaths, ...spec.configPaths]);
  const realAppPaths = existingPaths(spec.appPaths);
  const appInstalled = realAppPaths.length > 0;
  const configOnly = appPaths.length > 0 && !appInstalled;
  const plugin = scanPluginMounts(spec);
  const drift = !plugin.version ? 'unknown' : plugin.version === repoVersion ? null : 'outdated';
  const status = deriveStatus(Boolean(binary), plugin.roots.length > 0, appInstalled, configOnly);
  return {
    id,
    label: HOST_LABELS[id],
    command: HOST_COMMAND[id],
    cli: {
      installed: Boolean(binary),
      binary,
      version: versions[id] || null,
      source: inferBinarySource(id, binary, pinned[id], env),
      contract_ok: contract ? contract.ok : null,
    },
    app: { installed: appInstalled, paths: appPaths },
    config: { detected: configOnly, paths: existingPaths(spec.configPaths) },
    plugin: {
      mounted: plugin.roots.length > 0,
      roots: plugin.roots,
      manifests: plugin.manifests,
      version: plugin.version,
      drift,
    },
    pinned: pinned[id] || null,
    status,
    actions: deriveActions(status),
  };
}

// The swarm host has no peer CLI, app bundle or plugin mount: its runtime ships
// with this repo, so it is always selectable and reports the repo version.
function buildSwarmDescriptor(context) {
  return {
    id: 'swarm',
    label: HOST_LABELS.swarm,
    command: HOST_COMMAND.swarm,
    cli: {
      installed: false,
      binary: null,
      version: null,
      source: null,
      contract_ok: null,
    },
    app: { installed: false, paths: [] },
    config: { detected: false, paths: [] },
    plugin: {
      mounted: false,
      roots: [],
      manifests: [],
      version: context.repoVersion,
      drift: null,
    },
    pinned: null,
    status: 'ready',
    actions: deriveActions('ready'),
  };
}

export async function scanHosts({
  home,
  homeCandidates,
  userHome,
  env = process.env,
  force = false,
  includeContracts = false,
  now = Date.now(),
} = {}) {
  const resolvedHome = resolvePanelHome(home);
  if (!force && cache && cache.home === resolvedHome && now - cache.at < CACHE_TTL_MS) {
    return { ...cache.value, scan_meta: { ...cache.value.scan_meta, cached: true } };
  }
  const started = Date.now();
  const { specs, homeCandidates: candidates } = buildHostPathSpecs({
    home: resolvedHome,
    homeCandidates,
    userHome,
    env,
  });
  const { binaries, versions } = await probeCliLayer();
  const pinned = loadPinnedTargets();
  const repoVersion = readRepoVersion();
  const context = { binaries, versions, pinned, specs, env, repoVersion, includeContracts };
  const hosts = PANEL_HOST_IDS.map((id) =>
    id === 'swarm' ? buildSwarmDescriptor(context) : buildDescriptor(id, context)
  );
  const value = {
    hosts,
    scan_meta: {
      home: resolvedHome,
      home_candidates: candidates,
      acw_home: acwHomeDir(),
      repo_version: repoVersion,
      elapsed_ms: Date.now() - started,
      cached: false,
      contracts_checked: includeContracts,
      generated_at: new Date().toISOString(),
    },
  };
  cache = { home: resolvedHome, at: now, value };
  return value;
}
