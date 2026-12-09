import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildSpawnCommand } from './targets.mjs';

/**
 * Dispatch-time snapshot of the model a delegation actually runs with.
 *
 * `model: null` means acw omitted `--model` so the host CLI picks its own
 * default. Recording only that null makes the task sidebar show "inherit" (and
 * used to show "default"), which cannot answer "which model did this job use?".
 * At dispatch time we therefore probe the host's configured default and store
 * an `effective_model` snapshot alongside the request. Historical jobs keep
 * working: a missing field simply falls back to the old "inherit" rendering.
 *
 * Probe rules:
 *  - Only read config files / call non-interactive, zero-token `--list-models`
 *    style commands. Never open an interactive CLI (e.g. `claude config get
 *    model` hangs waiting for a TTY and would stall every delegation).
 *  - Every child process is hard-capped; any failure, timeout or unparseable
 *    output degrades to the next probe and finally to `null`. Probing must
 *    never block or fail a dispatch.
 *  - Explicit models short-circuit entirely: no spawn, no config read.
 */

const PROBE_TIMEOUT_MS = 4000;
const PROBE_CACHE_TTL_MS = 30_000;
const MAX_MODEL_ID_LENGTH = 160;
const SENTINELS = new Set(['inherit', 'auto', 'default', 'none', 'null', 'undefined', 'unknown']);

const probeCache = new Map();

export function clearEffectiveModelProbeCache() {
  probeCache.clear();
}

function cleanModelId(value) {
  if (typeof value !== 'string') return null;
  const trimmed = value
    .trim()
    .replace(/^['"`]+|['"`]+$/g, '')
    .trim();
  if (!trimmed || trimmed.length > MAX_MODEL_ID_LENGTH) return null;
  // Model ids never contain whitespace; this also filters out help prose that
  // happens to contain the word "model".
  if (/\s/u.test(trimmed)) return null;
  if (SENTINELS.has(trimmed.toLowerCase())) return null;
  return trimmed;
}

function readText(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return null;
  }
}

function readJson(filePath) {
  const text = readText(filePath);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function firstJsonModel(ctx, relativePaths, pick) {
  for (const rel of relativePaths) {
    const data = readJson(path.join(ctx.homeDir, rel));
    if (!data || typeof data !== 'object') continue;
    const model = cleanModelId(pick(data));
    if (model) return model;
  }
  return null;
}

/** Parse a top-level TOML string key without pulling in a TOML dependency. */
export function parseTopLevelTomlString(text, key) {
  if (typeof text !== 'string') return null;
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const quoted = new RegExp(`^\\s*${escaped}\\s*=\\s*(["'])(.*?)\\1\\s*(?:#.*)?$`, 'u');
  const bare = new RegExp(`^\\s*${escaped}\\s*=\\s*([^#\\s]+)\\s*(?:#.*)?$`, 'u');
  for (const line of text.split(/\r?\n/u)) {
    // The first table header ends the top-level block (e.g. codex's
    // `[model_providers.custom]` must not leak a nested `model` key).
    if (/^\s*\[/u.test(line)) break;
    const m = quoted.exec(line) || bare.exec(line);
    if (m) return cleanModelId(m[2] || m[1]);
  }
  return null;
}

/** Best-effort `model: <id>` scalar in a dsh profile patch (YAML, no parser). */
export function parseYamlModelScalar(text) {
  if (typeof text !== 'string') return null;
  const m = /^\s*model:\s*["']?([^\s#"']+)["']?\s*(?:#.*)?$/mu.exec(text);
  return m ? cleanModelId(m[1]) : null;
}

function cliModelProbe(args, parse, timeoutMs = PROBE_TIMEOUT_MS) {
  return (ctx) => {
    if (!ctx.binary) return null;
    // Only CLI probes are cached: starting a harness is expensive (kiro-cli
    // takes >5s cold), while config-file reads are ~free and must reflect edits
    // immediately. Cache failures too, so a broken CLI is not retried on every
    // dispatch.
    const key = `cli|${ctx.targetId}|${ctx.binary}|${args.join(' ')}`;
    const cached = probeCache.get(key);
    if (cached && ctx.now - cached.at < PROBE_CACHE_TTL_MS) return cached.model;

    const spawnCmd = buildSpawnCommand(ctx.binary, args);
    let model = null;
    try {
      const result = ctx.spawnSyncFn(spawnCmd.cmd, spawnCmd.args, {
        encoding: 'utf8',
        timeout: timeoutMs,
        killSignal: 'SIGKILL',
        windowsHide: true,
        windowsVerbatimArguments: Boolean(spawnCmd.windowsVerbatimArguments),
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      if (result && !result.error && result.status === 0) {
        model = cleanModelId(parse(`${result.stdout || ''}\n${result.stderr || ''}`));
      }
    } catch {
      model = null;
    }
    probeCache.set(key, { at: ctx.now, model });
    return model;
  };
}

function parseKiroJsonModels(text) {
  for (const line of text.split(/\r?\n/u)) {
    const raw = line.trim();
    if (!raw.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.default_model === 'string') return parsed.default_model;
    } catch {}
  }
  return null;
}

function parseCursorModels(text) {
  // `composer-2.5 - Composer 2.5 (current, default)`
  for (const line of text.split(/\r?\n/u)) {
    if (!/\bdefault\b/iu.test(line)) continue;
    const m = /^\s*(\S+)\s+-\s+/u.exec(line);
    if (m) return m[1];
  }
  return null;
}

function pickKiroConfigModel(data) {
  const explicit = cleanModelId(data?.['chat.defaultModel'] || data?.chat?.defaultModel);
  if (explicit) return explicit;
  // `chat.modelPicker.lastUsed` is the model the CLI currently has selected;
  // prefer the most recent timestamp. It costs nothing to read, unlike starting
  // `kiro-cli chat --list-models` (measured >5s on 3.9.0), so it runs first.
  const map = data?.['chat.modelPicker.lastUsed'] || data?.chat?.modelPicker?.lastUsed || null;
  if (!map || typeof map !== 'object') return null;
  const entries = Object.entries(map).filter(([, ts]) => typeof ts === 'number');
  entries.sort((a, b) => b[1] - a[1]);
  return entries.length ? cleanModelId(entries[0][0]) : null;
}

function pickCursorConfigModel(data) {
  return data?.selectedModel?.modelId || data?.model?.modelId || null;
}

function pickClaudeConfigModel(data) {
  // A top-level `model` wins. Otherwise resolve the alias Claude Code uses by
  // default (sonnet) through the ANTHROPIC_DEFAULT_* overrides proxies set in
  // settings.json env. Opus/Haiku are fallbacks for unusual defaults.
  return (
    data?.model ||
    data?.env?.ANTHROPIC_MODEL ||
    data?.env?.ANTHROPIC_DEFAULT_SONNET_MODEL ||
    data?.env?.ANTHROPIC_DEFAULT_OPUS_MODEL ||
    data?.env?.ANTHROPIC_DEFAULT_HAIKU_MODEL ||
    null
  );
}

function pickGrokModelsCache(data) {
  // The agent-host daemon caches the account's model list here; the entry the
  // CLI actually runs when `--model` is omitted is flagged `defaultOn: true`.
  const models = data?.models;
  if (!models || typeof models !== 'object') return null;
  for (const entry of Object.values(models)) {
    if (entry && entry.defaultOn === true) return entry.serverModelName || entry.name || null;
  }
  return null;
}

function parseGrokModelsCli(text) {
  // `grok models` prints "Default model: grok-4.7" and marks the list entry
  // with "* grok-4.7 (default)". Prefer the explicit header; both forms are
  // plain text (there is no --format json on grok 2.0.x).
  const lines = String(text || '').split(/\r?\n/u);
  for (const line of lines) {
    const m = /^\s*Default model:\s*(\S+)\s*$/iu.exec(line);
    if (m) return m[1];
  }
  for (const line of lines) {
    const m = /^\s*\*\s+(\S+)\s+\(default\)/iu.exec(line);
    if (m) return m[1];
  }
  return null;
}

function dshProfilePaths(ctx) {
  // `profile headless` is what acw launches, but the default model is often
  // only written in the desktop profile patch (`agent-default-model`). Probe
  // headless first, then fall back through the other profiles' patch/base.
  const dshHome = ctx.env.DSH_HOME || path.join(ctx.homeDir, '.dsh');
  const profiles = path.join(dshHome, 'profiles');
  const files = [];
  for (const name of ['headless', 'desktop', 'web']) {
    files.push(path.join(profiles, name, 'cordis.patch.yml'));
    files.push(path.join(profiles, name, 'cordis.yml'));
  }
  return files;
}

/**
 * Ordered probe chains, most authoritative first. `source` is stored on the
 * job so diagnostics can explain where the snapshot came from.
 */
const HOST_PROBES = {
  claude: [
    { source: 'env', run: (ctx) => cleanModelId(ctx.env.ANTHROPIC_MODEL) },
    {
      source: 'host_config',
      run: (ctx) =>
        firstJsonModel(
          ctx,
          ['.claude/settings.local.json', '.claude/settings.json'],
          pickClaudeConfigModel
        ),
    },
  ],
  codex: [
    {
      source: 'host_config',
      run: (ctx) => {
        const codexHome = ctx.env.CODEX_HOME || path.join(ctx.homeDir, '.codex');
        return parseTopLevelTomlString(readText(path.join(codexHome, 'config.toml')), 'model');
      },
    },
  ],
  cursor: [
    {
      // `selectedModel.modelId` is exactly what the CLI runs when --model is
      // omitted, and reading it is free; `agent --list-models` needs a cold
      // 2-4s process start, so it is only a fallback.
      source: 'host_config',
      run: (ctx) => firstJsonModel(ctx, ['.cursor/cli-config.json'], pickCursorConfigModel),
    },
    {
      source: 'host_cli',
      run: cliModelProbe(['--list-models'], parseCursorModels, 6000),
    },
  ],
  kiro: [
    {
      source: 'host_config',
      run: (ctx) => firstJsonModel(ctx, ['.kiro/settings/cli.json'], pickKiroConfigModel),
    },
    {
      // Authoritative `default_model`, but a cold `kiro-cli chat` start takes
      // ~5.5s, so it only runs when the settings file has no usable record.
      source: 'host_cli',
      run: cliModelProbe(['chat', '--list-models', '--format', 'json'], parseKiroJsonModels, 8000),
    },
  ],
  // dsh / grok / agy have no single canonical config file, so each has a small
  // ordered chain. grok's agent-host cache is authoritative and free; `grok
  // models` (~1.3s cold start) is only a fallback. dsh keeps its default in a
  // profile patch. agy has no installable query, so acw's own configured
  // default is the last resort. Any of them can still be pinned with
  // ACW_EFFECTIVE_MODEL_<TARGET> or defaults.<target>.effectiveModel.
  dsh: [
    { source: 'env', run: (ctx) => cleanModelId(ctx.env.DSH_MODEL) },
    {
      source: 'host_config',
      run: (ctx) => {
        for (const file of dshProfilePaths(ctx)) {
          const model = parseYamlModelScalar(readText(file));
          if (model) return model;
        }
        return null;
      },
    },
  ],
  grok: [
    { source: 'env', run: (ctx) => cleanModelId(ctx.env.GROK_MODEL) },
    {
      source: 'host_config',
      run: (ctx) =>
        firstJsonModel(ctx, ['.grok/agent-host/models_cache.json'], pickGrokModelsCache),
    },
    {
      source: 'host_config',
      run: (ctx) => firstJsonModel(ctx, ['.grok/config.json'], (data) => data?.model),
    },
    {
      source: 'host_cli',
      run: cliModelProbe(['models'], parseGrokModelsCli, 6000),
    },
  ],
  agy: [
    { source: 'env', run: (ctx) => cleanModelId(ctx.env.AGY_MODEL) },
    {
      source: 'host_config',
      run: (ctx) => firstJsonModel(ctx, ['.agy/config.json'], (data) => data?.model),
    },
    {
      // Normally agy short-circuits as `explicit` (its driver always resolves
      // a concrete model). When a caller forces `inherit`, fall back to acw's
      // configured default rather than an unanswerable `inherit`.
      source: 'acw_default',
      run: (ctx) => cleanModelId(ctx.config?.defaults?.agy?.model),
    },
  ],
};

function readOverride(ctx) {
  const fromEnv = cleanModelId(ctx.env[`ACW_EFFECTIVE_MODEL_${ctx.targetId.toUpperCase()}`]);
  if (fromEnv) return fromEnv;
  const fromConfig = cleanModelId(ctx.config?.defaults?.[ctx.targetId]?.effectiveModel);
  return fromConfig || null;
}

function runHostProbes(ctx) {
  for (const probe of HOST_PROBES[ctx.targetId] || []) {
    let model;
    try {
      model = cleanModelId(probe.run(ctx));
    } catch {
      model = null;
    }
    if (model) {
      return { effective_model: model, effective_model_source: probe.source };
    }
  }
  return { effective_model: null, effective_model_source: 'unresolved' };
}

/**
 * Resolve the model snapshot for one dispatch.
 *
 * @returns {{effective_model: string|null, effective_model_source: string}}
 */
export function resolveEffectiveModel({
  targetId,
  requestedModel = null,
  binary = null,
  config = null,
  env = process.env,
  homeDir = os.homedir(),
  spawnSyncFn = spawnSync,
  now = Date.now(),
} = {}) {
  const explicit = cleanModelId(requestedModel);
  if (explicit) {
    return { effective_model: explicit, effective_model_source: 'explicit' };
  }

  const ctx = {
    targetId: String(targetId || '').toLowerCase(),
    binary,
    config,
    env: env || {},
    homeDir,
    spawnSyncFn,
    now,
  };

  const override = readOverride(ctx);
  if (override) {
    return { effective_model: override, effective_model_source: 'override' };
  }

  if (!(HOST_PROBES[ctx.targetId] || []).length) {
    return { effective_model: null, effective_model_source: 'unresolved' };
  }

  return runHostProbes(ctx);
}
