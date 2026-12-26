import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { buildSpawnCommand, discoverAllTargets } from '../targets.mjs';
import { BUILTIN_CONFIG, TARGET_MODEL_SHORTCUTS, loadEffectiveConfig } from '../config.mjs';
import { resolvePanelHomeCandidates } from './host-paths.mjs';

// Host model catalogue for the PANEL dispatch form. Listings are best-effort:
// a missing CLI, an expired login or an unparseable response must never block
// dispatching. Real CLI answers come first; host config files and acw's own
// aliases fill the gaps so the dropdown still offers usable ids offline.

const CACHE_TTL_MS = 30_000;
const MAX_ID_LENGTH = 160;
const SENTINELS = new Set(['inherit', 'auto', 'default', 'none', 'null', 'undefined', 'unknown']);
const KNOWN_HOSTS = Object.keys(BUILTIN_CONFIG.defaults);
const cache = new Map();

export function clearModelCatalogCache() {
  cache.clear();
}

function cleanModelId(value) {
  if (typeof value !== 'string') return null;
  const id = value
    .trim()
    .replace(/^['"`]+|['"`]+$/gu, '')
    .trim();
  if (!id || id.length > MAX_ID_LENGTH || /\s/u.test(id)) return null;
  if (SENTINELS.has(id.toLowerCase())) return null;
  return id;
}

function parseAgy(text) {
  const models = [];
  for (const line of String(text || '').split(/\r?\n/u)) {
    const raw = line.trim();
    if (!raw) continue;
    const columns = raw.split(/\s+/u);
    // agy prints "<model-id>\t<model-id>". Ignore progress lines such as
    // "Fetching available models..." and any single-word status output.
    const repeatedId = columns.length > 1 && columns[0] === columns[1];
    const singleId = columns.length === 1 && /^[a-z][a-z0-9._:/+\-[\]]*$/iu.test(raw);
    if (!raw.includes('\t') && !repeatedId && !singleId) continue;
    const id = cleanModelId(columns[0]);
    if (id) models.push(id);
  }
  return { models: [...new Set(models)], default: null };
}

function parseGrok(text) {
  const models = [];
  let defaultModel = null;
  for (const line of String(text || '').split(/\r?\n/u)) {
    const header = /^\s*Default model:\s*(\S+)/iu.exec(line);
    if (header) defaultModel = cleanModelId(header[1]);
    const entry = /^\s*[-*]\s+(\S+)/u.exec(line);
    if (entry) {
      const id = cleanModelId(entry[1]);
      if (id) models.push(id);
    }
  }
  return { models, default: defaultModel };
}

// `cursor --list-models` prints CLI display names with reasoning-effort and
// speed suffixes (e.g. `grok-4.7-low`, `grok-4.7-xhigh-fast`,
// `cursor-grok-4.6-medium`). Those are not catalog IDs accepted by `--model`:
// on fixed-settings plans such as Plus, passing one fails with
// `ActionRequiredError: Model unavailable on Plus ... with fixed settings`.
// Normalize to the base catalog ID (`composer-2.5`, `grok-4.7`, `grok-4.6`, ...)
// so the dropdown only offers IDs the account can actually run.
const CURSOR_EFFORT_SUFFIX_RE = /-(?:low|medium|high|xhigh|max|minimal|extra-high)(?:-fast)?$/iu;

function normalizeCursorModelId(value) {
  const id = cleanModelId(value);
  if (!id) return null;
  const bare = id.replace(/^cursor-/iu, '');
  const base = bare.replace(CURSOR_EFFORT_SUFFIX_RE, '');
  return cleanModelId(base || bare);
}

function parseCursor(text) {
  const models = [];
  for (const line of String(text || '').split(/\r?\n/u)) {
    const entry = /^(\S+)\s+-\s+/u.exec(line.trim());
    if (!entry) continue;
    const id = normalizeCursorModelId(entry[1]);
    if (id && !models.includes(id)) models.push(id);
  }
  return { models, default: null };
}

function parseKiro(text) {
  const models = [];
  let defaultModel = null;
  for (const line of String(text || '').split(/\r?\n/u)) {
    const raw = line.trim();
    if (!raw.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(raw);
      for (const entry of parsed?.models || []) {
        const id = cleanModelId(entry?.model_id || entry?.model_name);
        if (id) models.push(id);
      }
      defaultModel = cleanModelId(parsed?.default_model) || defaultModel;
    } catch {
      /* ignore partial JSON lines */
    }
  }
  return { models, default: defaultModel };
}

// Only commands that are non-interactive and safe to run repeatedly.
const CLI_PROBES = {
  agy: { args: ['models'], timeoutMs: 8000, parse: parseAgy },
  grok: { args: ['models'], timeoutMs: 6000, parse: parseGrok },
  cursor: { args: ['--list-models'], timeoutMs: 6000, parse: parseCursor },
  kiro: {
    args: ['chat', '--list-models', '--format', 'json'],
    timeoutMs: 8000,
    parse: parseKiro,
  },
};

function readJson(homes, relative) {
  for (const home of homes) {
    try {
      const text = fs.readFileSync(path.join(home, relative), 'utf8');
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      /* try next home */
    }
  }
  return null;
}

function readText(homes, relative) {
  for (const home of homes) {
    try {
      return fs.readFileSync(path.join(home, relative), 'utf8');
    } catch {
      /* try next home */
    }
  }
  return null;
}

function addClaudeConfig(add, homes, env) {
  for (const relative of ['.claude/settings.local.json', '.claude/settings.json']) {
    const data = readJson(homes, relative);
    add(data?.model);
    add(data?.env?.ANTHROPIC_MODEL);
    add(data?.env?.ANTHROPIC_DEFAULT_SONNET_MODEL);
    add(data?.env?.ANTHROPIC_DEFAULT_OPUS_MODEL);
    add(data?.env?.ANTHROPIC_DEFAULT_HAIKU_MODEL);
  }
  add(env.ANTHROPIC_MODEL);
}

function loadCodexModel(homes, env) {
  const codexHome = env.CODEX_HOME || path.join(homes[0] || os.homedir(), '.codex');
  const text = readText([codexHome], 'config.toml');
  const match = /^\s*model\s*=\s*(["'])(.*?)\1\s*(?:#.*)?$/mu.exec(text || '');
  return match && match[2];
}

function addCodexConfig(add, homes, env) {
  add(loadCodexModel(homes, env));
}

function addGrokConfig(add, homes, env) {
  const cache = readJson(homes, '.grok/agent-host/models_cache.json');
  for (const entry of Object.values(cache?.models || {})) {
    add(entry?.serverModelName || entry?.name);
  }
  add(readJson(homes, '.grok/config.json')?.model);
  add(env.GROK_MODEL);
}

function loadDshModel(homes) {
  for (const name of ['headless', 'desktop', 'web']) {
    const text = readText(homes, path.join('.dsh', 'profiles', name, 'cordis.patch.yml'));
    const match = /^\s*model:\s*["']?([^\s#"']+)["']?\s*(?:#.*)?$/mu.exec(text || '');
    if (match && match[1]) return match[1];
  }
  return null;
}

function addDshConfig(add, homes, env) {
  for (const name of ['headless', 'desktop', 'web']) {
    const text = readText(homes, path.join('.dsh', 'profiles', name, 'cordis.patch.yml'));
    const match = /^\s*model:\s*["']?([^\s#"']+)["']?\s*(?:#.*)?$/mu.exec(text || '');
    add(match && match[1]);
  }
  add(env.DSH_MODEL);
}

const HOST_CONFIG_READERS = {
  claude: addClaudeConfig,
  codex: addCodexConfig,
  grok: addGrokConfig,
  dsh: addDshConfig,
  cursor: (add, homes) => {
    const data = readJson(homes, '.cursor/cli-config.json');
    add(normalizeCursorModelId(data?.selectedModel?.modelId || data?.model?.modelId));
  },
  kiro: (add, homes) => {
    const data = readJson(homes, '.kiro/settings/cli.json');
    add(data?.['chat.defaultModel'] || data?.chat?.defaultModel);
  },
  agy: (add, homes, env) => {
    const gemini = readJson(homes, '.gemini/config/config.json');
    for (const entry of gemini?.models?.list || []) add(entry?.modelId);
    add(gemini?.models?.defaultModelId);
    add(readJson(homes, '.agy/config.json')?.model);
    add(env.AGY_MODEL);
  },
};

const HOST_DEFAULT_READERS = {
  claude: (homes, env) => {
    const local = readJson(homes, '.claude/settings.local.json');
    const global = readJson(homes, '.claude/settings.json');
    return (
      env.ANTHROPIC_MODEL ||
      local?.model ||
      local?.env?.ANTHROPIC_MODEL ||
      local?.env?.ANTHROPIC_DEFAULT_SONNET_MODEL ||
      global?.model ||
      global?.env?.ANTHROPIC_MODEL ||
      global?.env?.ANTHROPIC_DEFAULT_SONNET_MODEL
    );
  },
  codex: (homes, env) => loadCodexModel(homes, env),
  cursor: (homes) => {
    const data = readJson(homes, '.cursor/cli-config.json');
    return normalizeCursorModelId(data?.selectedModel?.modelId || data?.model?.modelId);
  },
  kiro: (homes) => {
    const data = readJson(homes, '.kiro/settings/cli.json');
    return data?.['chat.defaultModel'] || data?.chat?.defaultModel;
  },
  grok: (homes, env) => env.GROK_MODEL || readJson(homes, '.grok/config.json')?.model,
  dsh: (homes, env) => env.DSH_MODEL || loadDshModel(homes),
  agy: (homes, env) => {
    const gemini = readJson(homes, '.gemini/config/config.json');
    return (
      gemini?.models?.defaultModelId || env.AGY_MODEL || readJson(homes, '.agy/config.json')?.model
    );
  },
};

function hostConfigDefault(id, homes, env) {
  const reader = HOST_DEFAULT_READERS[id];
  return reader ? cleanModelId(reader(homes, env)) : null;
}

function hostConfigModels(id, homes, env) {
  const reader = HOST_CONFIG_READERS[id];
  if (!reader) return [];
  const out = [];
  const add = (value) => {
    const model = cleanModelId(value);
    if (model) out.push(model);
  };
  reader(add, homes, env);
  return out;
}

function acwConfigModels(id, config) {
  const out = [];
  const add = (value) => {
    const model = cleanModelId(value);
    if (model) out.push(model);
  };
  add(config?.defaults?.[id]?.model);
  add(config?.defaults?.[id]?.askModel);
  add(config?.defaults?.[id]?.effectiveModel);
  for (const alias of TARGET_MODEL_SHORTCUTS[id] || []) add(alias);
  for (const mapped of Object.values(config?.mappings?.[id] || {})) add(mapped);
  return out;
}

function probeCliModels(id, binary, spawnSyncFn, now) {
  const probe = CLI_PROBES[id];
  if (!probe || !binary) return { models: [], default: null, source: null };
  const key = `${id}|${binary}`;
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return { ...hit.value, source: 'cli' };

  let result = { models: [], default: null };
  try {
    const spawnCmd = buildSpawnCommand(binary, probe.args);
    const response = spawnSyncFn(spawnCmd.cmd, spawnCmd.args, {
      encoding: 'utf8',
      timeout: probe.timeoutMs,
      killSignal: 'SIGKILL',
      windowsHide: true,
      windowsVerbatimArguments: Boolean(spawnCmd.windowsVerbatimArguments),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (response && !response.error && response.status === 0) {
      result = probe.parse(`${response.stdout || ''}\n${response.stderr || ''}`);
    }
  } catch {
    /* degraded to config / acw aliases */
  }
  const value = {
    models: result.models.slice(0, 200),
    default: cleanModelId(result.default),
  };
  cache.set(key, { at: now, value });
  return { ...value, source: value.models.length ? 'cli' : null };
}

/**
 * List models currently usable for one PANEL host.
 *
 * @returns {{ok: boolean, host: string, models: Array<{id: string, source: string}>,
 *            default_model: string|null, sources: string[], count: number}}
 */
function aggregateModelCatalog(shared) {
  const seen = new Set();
  const models = [];
  const sources = new Set();
  for (const targetId of KNOWN_HOSTS) {
    const result = listHostModels(targetId, shared);
    for (const entry of result.models || []) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      models.push(entry);
    }
    for (const source of result.sources || []) sources.add(source);
  }
  sources.add('aggregate');
  return {
    ok: true,
    host: 'swarm',
    models,
    default_model: null,
    sources: [...sources],
    count: models.length,
  };
}

function collectHostModels(id, shared) {
  const env = shared.env || {};
  const homes =
    Array.isArray(shared.homeCandidates) && shared.homeCandidates.length
      ? shared.homeCandidates.map((value) => path.resolve(value))
      : resolvePanelHomeCandidates(shared.home, env);
  const config =
    shared.config || loadEffectiveConfig({ workspaceRoot: shared.workspaceRoot }).config;
  const targets = shared.targets || discoverAllTargets();

  const seen = new Set();
  const models = [];
  const sources = new Set();
  const add = (value, source) => {
    const modelId = id === 'cursor' ? normalizeCursorModelId(value) : cleanModelId(value);
    if (!modelId || seen.has(modelId)) return;
    seen.add(modelId);
    models.push({ id: modelId, source });
    sources.add(source);
  };

  const cli = probeCliModels(id, targets[id]?.binary, shared.spawnSyncFn, shared.now);
  const configured = hostConfigModels(id, homes, env);
  const aliases = acwConfigModels(id, config);

  // Source precedence is deliberately exclusive: a real CLI listing is the
  // authority on what the host can run today; its host config is next. acw
  // aliases are only a last-resort offline hint. Mixing them produced entries
  // such as "Fetching" and models that agy does not expose at all.
  let candidates;
  let source;
  if (cli.models.length) {
    candidates = cli.models;
    source = 'cli';
  } else if (configured.length) {
    candidates = configured;
    source = 'host_config';
  } else {
    candidates = aliases;
    source = 'acw_config';
  }
  for (const modelId of candidates) add(modelId, source);

  const rawDefault =
    cli.default || hostConfigDefault(id, homes, env) || cleanModelId(config?.defaults?.[id]?.model);
  const defaultCandidate =
    id === 'cursor' ? normalizeCursorModelId(rawDefault) : cleanModelId(rawDefault);
  const defaultModel = models.some((entry) => entry.id === defaultCandidate)
    ? defaultCandidate
    : null;

  return {
    ok: true,
    host: id,
    models,
    default_model: defaultModel,
    sources: [...sources],
    count: models.length,
  };
}

export function listHostModels(host, options = {}) {
  const id = String(host || '').toLowerCase();
  if (!KNOWN_HOSTS.includes(id) && id !== 'swarm') {
    return { ok: false, host: id, models: [], default_model: null, sources: [], count: 0 };
  }

  const shared = {
    home: options.home,
    homeCandidates: options.homeCandidates,
    env: options.env || process.env,
    workspaceRoot: options.workspaceRoot || process.cwd(),
    config: options.config,
    spawnSyncFn: options.spawnSyncFn || spawnSync,
    targets: options.targets,
    now: options.now || Date.now(),
  };

  return id === 'swarm' ? aggregateModelCatalog(shared) : collectHostModels(id, shared);
}
