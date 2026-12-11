import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  renderCodexHostTargetSkill,
  renderCursorHostTargetSkill,
} from '../../src/installer-templates.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPO_ACW_BIN = '<skill-dir>/../../bin/acw.mjs';

const REPO_SKILLS = ['cursor', 'kiro', 'claude', 'dsh'];

test('repo skills/ target SKILL.md are byte-identical to the generator', () => {
  for (const id of REPO_SKILLS) {
    const generated = renderCodexHostTargetSkill({ targetId: id, acwBin: REPO_ACW_BIN });
    const onDisk = fs.readFileSync(path.join(ROOT, 'skills', id, 'SKILL.md'), 'utf8');
    assert.equal(onDisk, generated, `skills/${id}/SKILL.md drifted from generator`);
  }
});

test('cursor refinement: workspace-trust gate note survives generation', () => {
  for (const text of [
    renderCodexHostTargetSkill({ targetId: 'cursor', acwBin: REPO_ACW_BIN }),
    renderCursorHostTargetSkill({ targetId: 'cursor', acwBin: REPO_ACW_BIN }),
  ]) {
    assert.match(text, /Every invocation carries `--trust`/);
    assert.match(text, /workspace-trust gate/);
    assert.match(text, /Workspace Trust Required/);
  }
});

test('kiro refinement: V3 harness, resume-id and boundaries survive generation', () => {
  for (const text of [
    renderCodexHostTargetSkill({ targetId: 'kiro', acwBin: REPO_ACW_BIN }),
    renderCursorHostTargetSkill({ targetId: 'kiro', acwBin: REPO_ACW_BIN }),
  ]) {
    assert.match(text, /V3 agent harness/);
    assert.match(text, /--trust-workspace/);
    assert.match(text, /acw resumes through `--resume-id`/);
    assert.match(text, /\*\*Kiro-Specific Boundaries:\*\*/);
    assert.match(text, /--trust-tools=fs_read,grep,glob,code,introspect/);
    assert.match(text, /chat --resume-id <sessionId>/);
    assert.doesNotMatch(text, /same kiro session/);
  }
});

test('unaffected targets keep the generic result-handling section', () => {
  for (const id of ['claude', 'dsh']) {
    const text = renderCodexHostTargetSkill({ targetId: id, acwBin: REPO_ACW_BIN });
    assert.match(text, /\*\*Result Handling & Evidence Boundaries:\*\*/);
    assert.doesNotMatch(text, /Kiro-Specific Boundaries/);
  }
});
