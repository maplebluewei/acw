import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { clearModelCatalogCache, listHostModels } from '../../src/panel/model-catalog.mjs';

const AGY_MODELS = [
  'claude-fable-5-1',
  'claude-fable-5-1-thinking',
  'claude-fable-5-2',
  'claude-fable-5-2-thinking',
  'claude-fable-5-thinking',
];

function tempHome(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('agy CLI listing is authoritative and excludes status lines and acw aliases', () => {
  clearModelCatalogCache();
  const home = tempHome('acw-model-agy-');
  fs.mkdirSync(path.join(home, '.gemini', 'config'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.gemini', 'config', 'config.json'),
    JSON.stringify({
      models: {
        defaultModelId: AGY_MODELS[0],
        list: AGY_MODELS.map((modelId) => ({ modelId })),
      },
    })
  );
  const stdout = [
    'Fetching available models...',
    ...AGY_MODELS.map((modelId) => `${modelId}\t${modelId}`),
  ].join('\n');

  const result = listHostModels('agy', {
    home,
    homeCandidates: [home],
    env: { HOME: home },
    config: {
      defaults: { agy: { model: 'gemini-4-hydrogen-medium' } },
      mappings: { agy: { neon: 'gemini-4-neon-medium' } },
    },
    targets: { agy: { binary: '/fake/agy' } },
    spawnSyncFn: () => ({ status: 0, stdout, stderr: '', error: null }),
    now: Date.now(),
  });

  assert.deepEqual(
    result.models.map((entry) => entry.id),
    AGY_MODELS
  );
  assert.equal(result.default_model, AGY_MODELS[0]);
  assert.deepEqual(result.sources, ['cli']);
  assert.equal(
    result.models.some((entry) => /Fetching|gemini|sonnet|opus|neon/u.test(entry.id)),
    false
  );
});

test('host config takes precedence over built-in aliases when no CLI listing exists', () => {
  clearModelCatalogCache();
  const home = tempHome('acw-model-claude-');
  fs.mkdirSync(path.join(home, '.claude'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.claude', 'settings.json'),
    JSON.stringify({
      env: {
        ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-sonnet-5[1m]',
        ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-opus-5[1m]',
        ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-haiku-5-5',
      },
    })
  );

  const result = listHostModels('claude', {
    home,
    homeCandidates: [home],
    env: { HOME: home },
    config: { defaults: { claude: { model: 'sonnet' } }, mappings: {} },
    targets: {},
    spawnSyncFn: () => ({ status: 1, stdout: '', stderr: '', error: null }),
    now: Date.now(),
  });

  assert.deepEqual(
    result.models.map((entry) => entry.id),
    ['claude-sonnet-5[1m]', 'claude-opus-5[1m]', 'claude-haiku-5-5']
  );
  assert.equal(result.default_model, 'claude-sonnet-5[1m]');
  assert.deepEqual(result.sources, ['host_config']);
});

test('cursor CLI effort variants normalize to base catalog model IDs', () => {
  clearModelCatalogCache();
  const home = tempHome('acw-model-cursor-');
  fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
  fs.writeFileSync(
    path.join(home, '.cursor', 'cli-config.json'),
    JSON.stringify({
      model: { modelId: 'grok-4.7-low' },
      selectedModel: { modelId: 'composer-2.5' },
    })
  );
  const stdout = [
    'composer-2.5 - Composer 2.5',
    'grok-4.7-low - Grok 4.7 Low',
    'grok-4.7-low-fast - Grok 4.7 Low (fast)',
    'grok-4.7-medium - Grok 4.7 Medium',
    'grok-4.7-xhigh-fast - Grok 4.7 Extra High (fast)',
    'cursor-grok-4.6-medium - Grok 4.6 Medium',
    'cursor-grok-4.5-medium - Grok 4.5 Medium',
  ].join('\n');

  const result = listHostModels('cursor', {
    home,
    homeCandidates: [home],
    env: { HOME: home },
    config: { defaults: { cursor: { model: 'inherit' } }, mappings: { cursor: {} } },
    targets: { cursor: { binary: '/fake/cursor' } },
    spawnSyncFn: () => ({ status: 0, stdout, stderr: '', error: null }),
    now: Date.now(),
  });

  assert.deepEqual(
    result.models.map((entry) => entry.id),
    ['composer-2.5', 'grok-4.7', 'grok-4.6', 'grok-4.5']
  );
  assert.equal(result.default_model, 'composer-2.5');
  assert.deepEqual(result.sources, ['cli']);
});
