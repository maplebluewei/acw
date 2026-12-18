import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const TEMPLATE_DIR = path.join(ROOT, 'assets', 'workbuddy', 'acw-panel');
const SCRIPT = fs.readFileSync(path.join(TEMPLATE_DIR, 'scripts', 'open-panel.mjs'), 'utf8');
const SKILL = fs.readFileSync(path.join(TEMPLATE_DIR, 'SKILL.md'), 'utf8');

test('acw-panel skill verifies the static UI before returning a URL', () => {
  assert.match(SCRIPT, /async function staticHealthy\(url\)/u);
  assert.match(SCRIPT, /fetchTextOk\(url, '\/'\)/u, 'index page probed');
  assert.match(SCRIPT, /fetchTextOk\(url, '\/board\.js'\)/u, 'board bundle probed');
  assert.match(SCRIPT, /return staticHealthy\(url\)/u, 'reuse path also checks the UI');
  assert.match(SCRIPT, /if \(!ready\)/u, 'startup has a readiness gate');
  assert.match(SCRIPT, /process\.kill\(child\.pid\)/u, 'broken instance is killed');
  assert.match(SCRIPT, /Fallback:/u, 'error carries a concrete fallback');
  assert.match(SCRIPT, /--record <url>/u);
  assert.match(SCRIPT, /No new URL was recorded/u);
  assert.ok(
    SCRIPT.indexOf('writeRuntime(info);') > SCRIPT.indexOf('if (!ready)'),
    'runtime is written only after the UI check passed'
  );
});

test('acw-panel skill documents the 500 fallback', () => {
  assert.match(SKILL, /^name: acw-panel$/mu);
  assert.match(SKILL, /启动后首页校验/u);
  assert.match(SKILL, /启动失败 \/ 500 回退/u);
  assert.match(SKILL, /--record <url>/u);
  assert.match(SKILL, /node bin\/acw\.mjs panel --json --no-open/u);
});
