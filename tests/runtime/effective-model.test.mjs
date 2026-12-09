import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  clearEffectiveModelProbeCache,
  parseTopLevelTomlString,
  parseYamlModelScalar,
  resolveEffectiveModel,
} from '../../src/effective-model.mjs';

function withTempHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-effective-model-'));
  clearEffectiveModelProbeCache();
  try {
    fn(home);
  } finally {
    clearEffectiveModelProbeCache();
    try {
      fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {}
  }
}

function writeHomeFile(home, relative, content) {
  const file = path.join(home, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function fakeSpawn(responses = {}) {
  const calls = [];
  const fn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    const key = args.join(' ');
    const entry = responses[key];
    if (entry === undefined) return { status: 1, stdout: '', stderr: 'no fake response' };
    if (entry instanceof Error) throw entry;
    if (typeof entry === 'function') return entry(args);
    return entry;
  };
  return { fn, calls };
}

const ok = (stdout) => ({ status: 0, stdout, stderr: '' });

test('top-level TOML/YAML scalar parsers ignore nested sections and sentinels', () => {
  assert.equal(
    parseTopLevelTomlString('model_provider = "custom"\nmodel = "gpt-6-astra"\n', 'model'),
    'gpt-6-astra'
  );
  assert.equal(
    parseTopLevelTomlString('[model_providers.custom]\nmodel = "nested-must-not-win"\n', 'model'),
    null
  );
  assert.equal(parseTopLevelTomlString('model = inherit # comment\n', 'model'), null);
  assert.equal(parseYamlModelScalar('- insert:\n    model: deepseek-v4-pro\n'), 'deepseek-v4-pro');
  assert.equal(parseYamlModelScalar('model: "deepseek-v4-pro"\n'), 'deepseek-v4-pro');
  assert.equal(parseYamlModelScalar('# model: commented-out\n'), null);
});

test('explicit models short-circuit: no probe, no config read, no spawn', () => {
  const spawn = fakeSpawn();
  const result = resolveEffectiveModel({
    targetId: 'codex',
    requestedModel: 'gpt-6.2-sol',
    homeDir: '/nonexistent-acw-home',
    spawnSyncFn: () => {
      throw new Error('must not spawn for an explicit model');
    },
  });
  assert.deepEqual(result, {
    effective_model: 'gpt-6.2-sol',
    effective_model_source: 'explicit',
  });
  assert.equal(spawn.calls.length, 0);
});

test('env and config overrides win over host probing', () => {
  withTempHome((home) => {
    const spawn = fakeSpawn({
      'chat --list-models --format json': ok('{"default_model":"from-cli"}\n'),
    });
    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'kiro',
        binary: '/tmp/kiro-cli',
        homeDir: home,
        env: { ACW_EFFECTIVE_MODEL_KIRO: 'pinned-3.2' },
        spawnSyncFn: spawn.fn,
      }),
      { effective_model: 'pinned-3.2', effective_model_source: 'override' }
    );
    assert.equal(spawn.calls.length, 0, 'override must not spawn the CLI probe');

    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'kiro',
        binary: '/tmp/kiro-cli',
        homeDir: home,
        config: { defaults: { kiro: { effectiveModel: 'from-config' } } },
        spawnSyncFn: spawn.fn,
      }),
      { effective_model: 'from-config', effective_model_source: 'override' }
    );
    assert.equal(spawn.calls.length, 0);
  });
});

test('claude resolves top-level model, settings env aliases, and process env', () => {
  withTempHome((home) => {
    writeHomeFile(
      home,
      '.claude/settings.json',
      JSON.stringify({
        env: {
          ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5[1m]',
          ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5[1m]',
        },
      })
    );
    assert.deepEqual(resolveEffectiveModel({ targetId: 'claude', homeDir: home, env: {} }), {
      effective_model: 'claude-sonnet-5[1m]',
      effective_model_source: 'host_config',
    });

    writeHomeFile(home, '.claude/settings.local.json', JSON.stringify({ model: 'claude-opus-5' }));
    assert.equal(
      resolveEffectiveModel({ targetId: 'claude', homeDir: home, env: {} }).effective_model,
      'claude-opus-5',
      'settings.local.json takes precedence over settings.json'
    );

    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'claude',
        homeDir: home,
        env: { ANTHROPIC_MODEL: 'anthropic-env-model' },
      }),
      { effective_model: 'anthropic-env-model', effective_model_source: 'env' }
    );
  });
});

test('codex reads ~/.codex/config.toml and honours CODEX_HOME', () => {
  withTempHome((home) => {
    writeHomeFile(
      home,
      '.codex/config.toml',
      'model_provider = "custom"\nmodel = "gpt-6-astra"\n\n[mcp_servers]\nmodel = "nested"\n'
    );
    assert.deepEqual(resolveEffectiveModel({ targetId: 'codex', homeDir: home, env: {} }), {
      effective_model: 'gpt-6-astra',
      effective_model_source: 'host_config',
    });

    const altHome = path.join(home, 'alt-codex-home');
    writeHomeFile(home, 'alt-codex-home/config.toml', 'model = "gpt-6-luna"\n');
    assert.equal(
      resolveEffectiveModel({
        targetId: 'codex',
        homeDir: home,
        env: { CODEX_HOME: altHome },
      }).effective_model,
      'gpt-6-luna'
    );
  });
});

test('cursor reads cli-config first and uses the slower CLI list as a fallback', () => {
  withTempHome((home) => {
    // 1. No config file: parse the `(current, default)` marker from the CLI.
    const listOutput =
      'Available models\n\n' +
      'composer-2.5 - Composer 2.5 (current, default)\n' +
      'grok-4.7-low - Grok 4.7 Low\n';
    const spawn = fakeSpawn({ '--list-models': ok(listOutput) });
    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'cursor',
        binary: '/tmp/agent',
        homeDir: home,
        env: {},
        spawnSyncFn: spawn.fn,
      }),
      { effective_model: 'composer-2.5', effective_model_source: 'host_cli' }
    );
    assert.equal(spawn.calls.length, 1);
    assert.equal(spawn.calls[0].opts.timeout, 6000);

    // 2. A config record wins and never starts the CLI.
    clearEffectiveModelProbeCache();
    writeHomeFile(
      home,
      '.cursor/cli-config.json',
      JSON.stringify({ selectedModel: { modelId: 'composer-2.5' }, model: { modelId: 'old' } })
    );
    const failing = fakeSpawn({ '--list-models': { status: 1, stdout: '', stderr: 'boom' } });
    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'cursor',
        binary: '/tmp/agent',
        homeDir: home,
        env: {},
        spawnSyncFn: failing.fn,
      }),
      { effective_model: 'composer-2.5', effective_model_source: 'host_config' }
    );
    assert.equal(failing.calls.length, 0);
  });
});

test('kiro reads settings first and uses the slower CLI list only as a fallback', () => {
  withTempHome((home) => {
    // 1. No settings file: the authoritative `default_model` comes from the CLI.
    const json = '{"models":[],"default_model":"grok-4.7"}\n';
    const spawn = fakeSpawn({ 'chat --list-models --format json': ok(json) });
    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'kiro',
        binary: '/tmp/kiro-cli',
        homeDir: home,
        env: {},
        spawnSyncFn: spawn.fn,
      }),
      { effective_model: 'grok-4.7', effective_model_source: 'host_cli' }
    );
    assert.equal(spawn.calls[0].opts.timeout, 8000, 'cold kiro-cli start gets a longer budget');

    // 2. A settings record wins and never starts the CLI.
    clearEffectiveModelProbeCache();
    writeHomeFile(
      home,
      '.kiro/settings/cli.json',
      JSON.stringify({
        'chat.modelPicker.lastUsed': { 'deepseek-3.2': 100, 'grok-4.7': 900 },
      })
    );
    const configFirst = fakeSpawn({ 'chat --list-models --format json': ok(json) });
    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'kiro',
        binary: '/tmp/kiro-cli',
        homeDir: home,
        env: {},
        spawnSyncFn: configFirst.fn,
      }),
      { effective_model: 'grok-4.7', effective_model_source: 'host_config' }
    );
    assert.equal(configFirst.calls.length, 0);

    // 3. An explicit `chat.defaultModel` beats the last-used timestamp.
    clearEffectiveModelProbeCache();
    writeHomeFile(
      home,
      '.kiro/settings/cli.json',
      JSON.stringify({
        'chat.defaultModel': 'minimax-m2.5',
        'chat.modelPicker.lastUsed': { 'grok-4.7': 900 },
      })
    );
    assert.equal(
      resolveEffectiveModel({
        targetId: 'kiro',
        binary: '/tmp/kiro-cli',
        homeDir: home,
        env: {},
        spawnSyncFn: configFirst.fn,
      }).effective_model,
      'minimax-m2.5'
    );
  });
});

test('failed, throwing and unparseable probes degrade to unresolved without throwing', () => {
  withTempHome((home) => {
    const broken = fakeSpawn({
      '--list-models': new Error('spawn exploded'),
    });
    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'cursor',
        binary: '/tmp/agent',
        homeDir: home,
        env: {},
        spawnSyncFn: broken.fn,
      }),
      { effective_model: null, effective_model_source: 'unresolved' }
    );

    clearEffectiveModelProbeCache();
    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'no-such-target',
        binary: '/tmp/bin',
        homeDir: home,
        env: {},
        spawnSyncFn: broken.fn,
      }),
      { effective_model: null, effective_model_source: 'unresolved' }
    );
    assert.deepEqual(
      resolveEffectiveModel({
        targetId: 'dsh',
        homeDir: home,
        env: {},
        spawnSyncFn: broken.fn,
      }),
      { effective_model: null, effective_model_source: 'unresolved' }
    );
    assert.equal(broken.calls.length, 1, 'only the cursor probe spawns');
  });
});

test('probe results are cached within the TTL and expire afterwards', () => {
  withTempHome((home) => {
    const spawn = fakeSpawn({ '--list-models': ok('composer-2.5 - Composer 2.5 (default)\n') });
    const base = {
      targetId: 'cursor',
      binary: '/tmp/agent',
      homeDir: home,
      env: {},
      spawnSyncFn: spawn.fn,
    };
    resolveEffectiveModel({ ...base, now: 1000 });
    resolveEffectiveModel({ ...base, now: 1000 + 1000 });
    assert.equal(spawn.calls.length, 1, 'second dispatch reuses the snapshot');

    resolveEffectiveModel({ ...base, now: 1000 + 30_001 });
    assert.equal(spawn.calls.length, 2, 'stale cache entry is refreshed');
  });
});
