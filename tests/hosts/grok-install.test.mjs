import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installForGrokHost } from '../../src/installer.mjs';
import { FAKE_FILES } from '../helpers/paths.mjs';

const TARGETS = ['agy', 'codex', 'claude', 'dsh', 'grok', 'cursor', 'kiro'];

function makeDiscovered({ all = false } = {}) {
  return Object.fromEntries(
    TARGETS.map((id) => {
      const installed = all || (id !== 'agy' && id !== 'grok');
      return [
        id,
        {
          id,
          installed,
          binary: installed ? FAKE_FILES[id] : null,
          version: '1.0-fake',
          phase: 1,
          driverReady: installed,
        },
      ];
    })
  );
}

function makeRoot() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'acw-grok-install-'));
}

function frontmatter(file) {
  const text = fs.readFileSync(file, 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, `missing frontmatter in ${file}`);
  return m[1];
}

function withRoot(fn) {
  const root = makeRoot();
  try {
    fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

test('grok host: skills and commands are /acw-* instead of bare target names', () => {
  withRoot((root) => {
    const res = installForGrokHost({
      discovered: makeDiscovered({ all: true }),
      force: true,
      pluginRoot: root,
    });
    assert.equal(res.host, 'grok');
    assert.equal(res.pluginDir, root);
    assert.deepEqual(res.skills, [...TARGETS.map((t) => `/acw-${t}`), '/acw-swarm', 'acw-jobs']);
    assert.deepEqual(res.commands, [...TARGETS.map((t) => `/acw-${t}`), '/acw-swarm']);

    for (const targetId of TARGETS) {
      const skill = path.join(root, 'skills', `acw-${targetId}`, 'SKILL.md');
      const command = path.join(root, 'commands', `acw-${targetId}.md`);
      assert.ok(fs.existsSync(skill), `missing ${skill}`);
      assert.ok(fs.existsSync(command), `missing ${command}`);
      assert.match(frontmatter(skill), new RegExp(`^name: acw-${targetId}$`, 'm'));
      assert.match(frontmatter(command), new RegExp(`^name: acw-${targetId}$`, 'm'));
      assert.equal(
        fs.readFileSync(command, 'utf8'),
        fs.readFileSync(skill, 'utf8'),
        'commands/ must carry the same instructions as the skill'
      );
    }

    // The checkout root's bare names must not leak into the grok plugin dir.
    for (const bare of ['skills/kiro', 'skills/cursor', 'commands/kiro.md', 'commands/cursor.md']) {
      assert.equal(fs.existsSync(path.join(root, bare)), false, `${bare} must not exist`);
    }
    assert.match(
      frontmatter(path.join(root, 'skills', 'acw-jobs', 'SKILL.md')),
      /user-invocable: false/
    );
    assert.equal(fs.existsSync(path.join(root, 'commands', 'acw-jobs.md')), false);
    assert.match(
      frontmatter(path.join(root, 'skills', 'acw-swarm', 'SKILL.md')),
      /^name: acw-swarm$/m
    );
  });
});

test('grok host: MCP manifests use CLAUDE_PLUGIN_ROOT and a bundled entry', () => {
  withRoot((root) => {
    installForGrokHost({
      discovered: makeDiscovered({ all: true }),
      force: true,
      pluginRoot: root,
    });
    const mcp = JSON.parse(fs.readFileSync(path.join(root, '.mcp.json'), 'utf8'));
    const compat = JSON.parse(
      fs.readFileSync(path.join(root, '.grok-plugin', 'plugin.json'), 'utf8')
    );
    for (const manifest of [mcp, compat]) {
      assert.equal(manifest.mcpServers.acw.command, 'node');
      assert.deepEqual(manifest.mcpServers.acw.args, ['${CLAUDE_PLUGIN_ROOT}/src/mcp/acw-mcp.mjs']);
      assert.doesNotMatch(JSON.stringify(manifest), /\$\{GROK_PLUGIN_ROOT\}/);
    }
    assert.ok(fs.existsSync(path.join(root, 'src', 'mcp', 'acw-mcp.mjs')));
    assert.ok(fs.existsSync(path.join(root, 'bin', 'acw.mjs')));
    assert.ok(fs.existsSync(path.join(root, 'package.json')));
    assert.ok(fs.existsSync(path.join(root, 'LICENSE')));
  });
});

test('grok host: plugin.json stays inside the strict Agent Plugins whitelist', () => {
  withRoot((root) => {
    installForGrokHost({ discovered: makeDiscovered(), pluginRoot: root });
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'plugin.json'), 'utf8'));
    const allowed = new Set(
      '$schema name version description author homepage repository license keywords'.split(' ')
    );
    for (const key of Object.keys(manifest)) {
      assert.ok(allowed.has(key), `unexpected key in grok plugin.json: ${key}`);
    }
    assert.equal(manifest.name, 'acw');
    assert.match(manifest.description, /\/acw-grok/);
  });
});

test('grok host: only discovered targets mount unless force is set', () => {
  withRoot((root) => {
    const res = installForGrokHost({ discovered: makeDiscovered(), pluginRoot: root });
    assert.ok(res.skills.includes('/acw-codex'));
    assert.ok(!res.skills.includes('/acw-agy'));
    assert.ok(!res.skills.includes('/acw-grok'));
    assert.equal(fs.existsSync(path.join(root, 'skills', 'acw-agy')), false);
    assert.equal(fs.existsSync(path.join(root, 'commands', 'acw-agy.md')), false);
  });
});

test('grok host: reinstalling is idempotent and never leaves bare names behind', () => {
  withRoot((root) => {
    installForGrokHost({
      discovered: makeDiscovered({ all: true }),
      force: true,
      pluginRoot: root,
    });
    // Simulate an older generated dir that carried the bare-name layout.
    fs.mkdirSync(path.join(root, 'skills', 'kiro'), { recursive: true });
    fs.writeFileSync(path.join(root, 'skills', 'kiro', 'SKILL.md'), '---\nname: kiro\n---\n');
    installForGrokHost({
      discovered: makeDiscovered({ all: true }),
      force: true,
      pluginRoot: root,
    });
    assert.equal(fs.existsSync(path.join(root, 'skills', 'kiro')), false);
    assert.equal(
      fs.readdirSync(path.join(root, 'skills')).filter((d) => d === 'acw-codex').length,
      1
    );
  });
});

test('grok host: CLI accepts --host grok and runInstall dispatches it', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
  const admin = fs.readFileSync(path.join(root, 'src', 'commands', 'admin.mjs'), 'utf8');
  const cliArgs = fs.readFileSync(path.join(root, 'src', 'cli-args.mjs'), 'utf8');
  const installer = fs.readFileSync(path.join(root, 'src', 'installer.mjs'), 'utf8');
  assert.match(admin, /'workbuddy'\]\.includes\(host\)/);
  assert.match(cliArgs, /--host all\|agy\|codex\|cursor\|kiro\|grok\|workbuddy/);
  assert.match(installer, /host === 'all' \|\| host === 'grok'/);
});
