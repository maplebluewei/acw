import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installForWorkbuddyHost, PACKAGE_ROOT } from '../../src/installer.mjs';

const TARGETS = ['agy', 'codex', 'claude', 'dsh', 'grok', 'cursor', 'kiro'];
const TEMPLATE_DIR = path.join(PACKAGE_ROOT, 'assets', 'workbuddy', 'acw-panel');

function makeDiscovered({ all = false } = {}) {
  return Object.fromEntries(
    TARGETS.map((id) => {
      const installed = all || (id !== 'agy' && id !== 'grok');
      return [id, { id, installed, binary: installed ? `/fake/${id}` : null, version: '1.0-fake' }];
    })
  );
}

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'acw-workbuddy-install-'));
}

function withRoot(fn) {
  const root = makeRoot();
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

function frontmatter(file) {
  const text = fs.readFileSync(file, 'utf8');
  const match = /^---\n([\s\S]*?)\n---\n/u.exec(text);
  assert.ok(match, `missing frontmatter in ${file}`);
  return match[1];
}

function assertWorkbuddySkill(file, name) {
  const fm = frontmatter(file);
  assert.match(fm, new RegExp(`^name: ${name}$`, 'm'));
  assert.match(fm, /^description: .+/m);
  assert.match(fm, /^agent_created: true$/m);
  assert.doesNotMatch(fm, /user-invocable:/);
}

test('workbuddy host: installs user-level skills and merges the MCP config', () => {
  withRoot((root) => {
    // Pre-existing user content must survive an install.
    fs.mkdirSync(path.join(root, 'skills', 'my-note'), { recursive: true });
    fs.writeFileSync(path.join(root, 'skills', 'my-note', 'SKILL.md'), '---\nname: my-note\n---\n');
    fs.mkdirSync(path.join(root, 'skills', 'acw-panel', '.runtime'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'skills', 'acw-panel', '.runtime', 'panel.json'),
      '{"url":"keep-me"}\n'
    );
    fs.writeFileSync(
      path.join(root, 'mcp.json'),
      `${JSON.stringify({ mcpServers: { other: { command: 'other' } } }, null, 2)}\n`
    );

    const res = installForWorkbuddyHost({
      discovered: makeDiscovered({ all: true }),
      force: true,
      workbuddyRoot: root,
      nodeBin: '/opt/homebrew/bin/node',
    });
    assert.equal(res.host, 'workbuddy');
    assert.equal(res.workbuddyRoot, root);
    assert.equal(res.skillsRoot, path.join(root, 'skills'));
    assert.deepEqual(res.skills, [
      'acw-panel',
      ...TARGETS.map((id) => `acw-${id}`),
      'acw-swarm',
      'acw-jobs',
    ]);
    assert.equal(res.mcp.created, false);
    assert.equal(res.mcp.replaced, false);

    for (const id of TARGETS) {
      assertWorkbuddySkill(path.join(root, 'skills', `acw-${id}`, 'SKILL.md'), `acw-${id}`);
    }
    assert.ok(fs.existsSync(path.join(root, 'skills', 'acw-codex', 'references', 'draw.md')));
    assert.ok(fs.existsSync(path.join(root, 'skills', 'acw-grok', 'references', 'live-search.md')));
    assertWorkbuddySkill(path.join(root, 'skills', 'acw-swarm', 'SKILL.md'), 'acw-swarm');
    assertWorkbuddySkill(path.join(root, 'skills', 'acw-jobs', 'SKILL.md'), 'acw-jobs');

    // The one-line panel skill ships both files but keeps its runtime state.
    assert.equal(
      fs.readFileSync(path.join(root, 'skills', 'acw-panel', 'SKILL.md'), 'utf8'),
      fs.readFileSync(path.join(TEMPLATE_DIR, 'SKILL.md'), 'utf8')
    );
    assert.equal(
      fs.readFileSync(path.join(root, 'skills', 'acw-panel', 'scripts', 'open-panel.mjs'), 'utf8'),
      fs.readFileSync(path.join(TEMPLATE_DIR, 'scripts', 'open-panel.mjs'), 'utf8')
    );
    assert.equal(
      JSON.parse(
        fs.readFileSync(path.join(root, 'skills', 'acw-panel', '.runtime', 'panel.json'), 'utf8')
      ).url,
      'keep-me'
    );
    assert.ok(fs.existsSync(path.join(root, 'skills', 'my-note', 'SKILL.md')));

    const mcp = JSON.parse(fs.readFileSync(res.mcpConfigPath, 'utf8'));
    assert.deepEqual(mcp.mcpServers.other, { command: 'other' });
    assert.equal(mcp.mcpServers.acw.type, 'stdio');
    assert.equal(mcp.mcpServers.acw.command, '/opt/homebrew/bin/node');
    assert.equal(mcp.mcpServers.acw.cwd, PACKAGE_ROOT);
    assert.deepEqual(mcp.mcpServers.acw.args, ['src/mcp/acw-mcp.mjs']);
    assert.ok(fs.existsSync(path.join(mcp.mcpServers.acw.cwd, mcp.mcpServers.acw.args[0])));

    const again = installForWorkbuddyHost({
      discovered: makeDiscovered({ all: true }),
      force: true,
      workbuddyRoot: root,
      nodeBin: '/opt/homebrew/bin/node',
    });
    assert.equal(again.mcp.replaced, true, 'reinstall replaces only the acw MCP entry');
    assert.equal(
      Object.keys(JSON.parse(fs.readFileSync(again.mcpConfigPath, 'utf8')).mcpServers).length,
      2
    );
  });
});

test('workbuddy host: only discovered targets mount unless force is set', () => {
  withRoot((root) => {
    const res = installForWorkbuddyHost({
      discovered: makeDiscovered(),
      workbuddyRoot: root,
      nodeBin: 'node',
    });
    assert.ok(res.skills.includes('acw-codex'));
    assert.ok(!res.skills.includes('acw-agy'));
    assert.ok(!res.skills.includes('acw-grok'));
    assert.equal(fs.existsSync(path.join(root, 'skills', 'acw-agy')), false);
    assert.equal(res.mcp.created, true);
  });
});

test('workbuddy host: CLI accepts --host workbuddy and runInstall dispatches it', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
  const admin = fs.readFileSync(path.join(root, 'src', 'commands', 'admin.mjs'), 'utf8');
  const cliArgs = fs.readFileSync(path.join(root, 'src', 'cli-args.mjs'), 'utf8');
  const installer = fs.readFileSync(path.join(root, 'src', 'installer.mjs'), 'utf8');
  assert.match(admin, /'workbuddy'\]\.includes\(host\)/);
  assert.match(admin, /expected all\|agy\|codex\|cursor\|kiro\|grok\|workbuddy/);
  assert.match(cliArgs, /--host all\|agy\|codex\|cursor\|kiro\|grok\|workbuddy/);
  assert.match(installer, /host === 'all' \|\| host === 'workbuddy'/);
  assert.match(installer, /export \{ installForWorkbuddyHost \}/);
  assert.ok(
    installer.includes('\\.workbuddy(?:-\\d+)?'),
    'stable-node detection must cover .workbuddy-N sandbox profiles'
  );
});
