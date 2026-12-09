import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadState } from '../../src/job-store.mjs';
import { listWorkspaceBoard } from '../../src/sidebar-state.mjs';
import { runAcwInHome, withTempWorkspace } from '../helpers/sidebar.mjs';

function sendAndWait(repo, home, args, env = {}) {
  const send = runAcwInHome(['send', ...args, '--json'], { cwd: repo, home, env });
  assert.equal(send.code, 0, send.stderr);
  const payload = JSON.parse(send.stdout);
  const wait = runAcwInHome(['wait', payload.job_id, '--timeout', '15s'], { cwd: repo, home });
  assert.equal(wait.code, 0, wait.stderr);
  return payload;
}

test('dispatch records an explicit model without probing the host', async () => {
  await withTempWorkspace(async ({ repo, home }) => {
    const payload = sendAndWait(
      repo,
      home,
      ['--to', 'codex', '--model', 'gpt-6.1-terra', '--prompt', 'explicit model'],
      { ACW_EFFECTIVE_MODEL_CODEX: 'must-not-win' }
    );
    assert.equal(payload.model, 'gpt-6.1-terra');
    assert.equal(payload.effective_model, 'gpt-6.1-terra');
    assert.equal(payload.effective_model_source, 'explicit');

    const job = loadState(repo).jobs.find((j) => j.id === payload.job_id);
    assert.equal(job.effective_model, 'gpt-6.1-terra');
    assert.equal(job.model_inherit, false);
  });
});

test('inherited dispatch snapshots an override into state, spec and board', async () => {
  await withTempWorkspace(async ({ repo, home }) => {
    const payload = sendAndWait(
      repo,
      home,
      ['--to', 'codex', '--model', 'inherit', '--prompt', 'probe override'],
      { ACW_EFFECTIVE_MODEL_CODEX: 'gpt-6-astra' }
    );
    assert.equal(payload.model, null);
    assert.equal(payload.effective_model, 'gpt-6-astra');
    assert.equal(payload.effective_model_source, 'override');

    const job = loadState(repo).jobs.find((j) => j.id === payload.job_id);
    assert.equal(job.model, null);
    assert.equal(job.model_inherit, true);
    assert.equal(job.effective_model, 'gpt-6-astra');
    assert.equal(job.effective_model_source, 'override');

    const spec = JSON.parse(fs.readFileSync(job.spec_file, 'utf8'));
    assert.equal(spec.effective_model, 'gpt-6-astra');
    assert.equal(spec.effective_model_source, 'override');

    const item = listWorkspaceBoard(pathToFileURL(repo).href).jobs.find(
      (j) => j.id === payload.job_id
    );
    assert.equal(item.model, null);
    assert.equal(item.model_inherit, true);
    assert.equal(item.effective_model, 'gpt-6-astra');
    assert.equal(item.effective_model_source, 'override');
  });
});

test('inherited model dispatch really probes the host config when no override is set', async () => {
  await withTempWorkspace(async ({ repo, home }) => {
    const codexHome = path.join(home, '.codex');
    fs.mkdirSync(codexHome, { recursive: true });
    fs.writeFileSync(
      path.join(codexHome, 'config.toml'),
      'model_provider = "custom"\nmodel = "gpt-6-astra"\n\n[mcp_servers]\nmodel = "nested"\n'
    );
    const payload = sendAndWait(
      repo,
      home,
      ['--to', 'codex', '--model', 'inherit', '--prompt', 'probe host config'],
      { HOME: home, ACW_EFFECTIVE_MODEL_CODEX: '' }
    );
    assert.equal(payload.model, null);
    assert.equal(payload.effective_model, 'gpt-6-astra');
    assert.equal(payload.effective_model_source, 'host_config');
  });
});
