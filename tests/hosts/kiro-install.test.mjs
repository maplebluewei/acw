import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { installForKiroHost } from '../../src/installer.mjs';
import { renderKiroAgentConfig } from '../../src/kiro-agent-template.mjs';
import { FAKE_FILES } from '../helpers/paths.mjs';

const mkTarget = (id, binary, version) => ({
  id,
  installed: true,
  binary,
  version,
  phase: 1,
  driverReady: true,
});

const missingTarget = (id) => ({
  id,
  installed: false,
  binary: null,
  version: null,
  phase: 1,
  driverReady: false,
});

function makeDiscovered() {
  return {
    agy: missingTarget('agy'),
    codex: mkTarget('codex', FAKE_FILES.codex, '0.167.2-fake'),
    claude: mkTarget('claude', FAKE_FILES.claude, '2.1.322-fake'),
    dsh: mkTarget('dsh', FAKE_FILES.dsh, '0.2.2-rc.1-fake'),
    grok: missingTarget('grok'),
    cursor: mkTarget('cursor', FAKE_FILES.cursor, '2026.12.04-fake'),
    kiro: mkTarget('kiro', FAKE_FILES.kiro, '3.9.0-fake'),
  };
}

function makeRoots() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-kiro-'));
  return {
    root,
    skillsRoot: path.join(root, 'skills'),
    agentsRoot: path.join(root, 'agents'),
    mcpConfigPath: path.join(root, 'settings', 'mcp.json'),
  };
}

function readAgent(agentsRoot) {
  return JSON.parse(fs.readFileSync(path.join(agentsRoot, 'acw.json'), 'utf8'));
}

function frontmatter(file) {
  const text = fs.readFileSync(file, 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, `missing frontmatter in ${file}`);
  return m[1];
}

test('kiro host: skills are written for installed targets only', () => {
  const roots = makeRoots();
  const res = installForKiroHost({
    discovered: makeDiscovered(),
    ...roots,
    nodePath: '/usr/bin/node',
  });

  assert.equal(res.host, 'kiro');
  for (const id of ['codex', 'claude', 'dsh', 'cursor', 'kiro', 'swarm', 'jobs']) {
    assert.ok(fs.existsSync(path.join(roots.skillsRoot, `acw-${id}`, 'SKILL.md')), `acw-${id}`);
  }
  // agy / grok are not installed, so they must not be mounted without --force.
  assert.ok(!fs.existsSync(path.join(roots.skillsRoot, 'acw-agy')));
  assert.ok(!fs.existsSync(path.join(roots.skillsRoot, 'acw-grok')));
});

test('kiro host: --force mounts skills for undetected targets', () => {
  const roots = makeRoots();
  const res = installForKiroHost({
    discovered: makeDiscovered(),
    force: true,
    ...roots,
    nodePath: '/usr/bin/node',
  });
  assert.ok(fs.existsSync(path.join(roots.skillsRoot, 'acw-agy', 'SKILL.md')));
  assert.ok(res.skills.includes('/acw-agy'));
});

test('kiro host: SKILL.md frontmatter is Agent Skills compliant', () => {
  const roots = makeRoots();
  installForKiroHost({ discovered: makeDiscovered(), ...roots, nodePath: '/usr/bin/node' });

  for (const dir of fs.readdirSync(roots.skillsRoot)) {
    const fm = frontmatter(path.join(roots.skillsRoot, dir, 'SKILL.md'));
    const name = /^name:\s*(.+)$/m.exec(fm)?.[1].trim();
    const desc = /^description:\s*(.+)$/m.exec(fm)?.[1].trim();
    assert.equal(name, dir, 'name must match the skill folder');
    assert.ok(desc && desc.length <= 1024, `description length for ${dir}`);
  }
});

test('kiro host: agent config declares tools, permissions and skill resources', () => {
  const roots = makeRoots();
  installForKiroHost({ discovered: makeDiscovered(), ...roots, nodePath: '/usr/bin/node' });
  const agent = readAgent(roots.agentsRoot);

  assert.equal(agent.name, 'acw');
  assert.deepEqual(agent.tools, ['read', 'grep', 'glob', 'todo', '@acw']);
  assert.equal(agent.includeMcpJson, true);
  assert.match(agent.prompt, /acw_send/);
  assert.match(agent.prompt, /acw_wait/);

  const rules = agent.permissions.rules;
  const mcpRule = rules.find((r) => r.capability === 'mcp');
  assert.deepEqual(mcpRule, { capability: 'mcp', match: ['acw/*'], effect: 'allow' });
  assert.ok(rules.some((r) => r.capability === 'skill' && r.effect === 'allow'));
  // Shell stays gated: delegation should not silently grant workspace writes.
  assert.ok(!rules.some((r) => r.capability === 'shell'));

  assert.equal(agent.resources.length, 1);
  assert.match(agent.resources[0], /\/acw-\*\/SKILL\.md$/);
});

test('kiro host: mcp.json is merged, not overwritten', () => {
  const roots = makeRoots();
  fs.mkdirSync(path.dirname(roots.mcpConfigPath), { recursive: true });
  fs.writeFileSync(
    roots.mcpConfigPath,
    JSON.stringify(
      {
        mcpServers: { other: { command: '/bin/sh', args: ['x'] } },
        powers: { mcpServers: { keep: {} } },
      },
      null,
      2
    )
  );

  installForKiroHost({ discovered: makeDiscovered(), ...roots, nodePath: '/usr/bin/node' });
  const cfg = JSON.parse(fs.readFileSync(roots.mcpConfigPath, 'utf8'));

  assert.ok(cfg.mcpServers.other, 'pre-existing server must survive');
  assert.equal(cfg.mcpServers.acw.command, '/usr/bin/node');
  assert.equal(cfg.mcpServers.acw.timeout, 30000);
  assert.match(cfg.mcpServers.acw.args[0], /src[\\/]mcp[\\/]acw-mcp\.mjs$/);
  assert.deepEqual(cfg.powers, { mcpServers: { keep: {} } });
});

test('kiro host: ACW_NODE_BIN overrides the node written into mcp.json', () => {
  const roots = makeRoots();
  const prev = process.env.ACW_NODE_BIN;
  process.env.ACW_NODE_BIN = process.execPath;
  try {
    installForKiroHost({ discovered: makeDiscovered(), ...roots });
    const cfg = JSON.parse(fs.readFileSync(roots.mcpConfigPath, 'utf8'));
    assert.equal(cfg.mcpServers.acw.command, process.execPath);
  } finally {
    if (prev === undefined) delete process.env.ACW_NODE_BIN;
    else process.env.ACW_NODE_BIN = prev;
  }
});

test('kiro host: reinstalling keeps a single acw entry and refreshes skills', () => {
  const roots = makeRoots();
  installForKiroHost({ discovered: makeDiscovered(), ...roots, nodePath: '/usr/bin/node' });
  installForKiroHost({ discovered: makeDiscovered(), ...roots, nodePath: '/usr/bin/node' });

  const cfg = JSON.parse(fs.readFileSync(roots.mcpConfigPath, 'utf8'));
  assert.deepEqual(Object.keys(cfg.mcpServers), ['acw']);
  assert.equal(fs.readdirSync(roots.skillsRoot).filter((d) => d === 'acw-codex').length, 1);
});

test('renderKiroAgentConfig: no resources when nothing is mounted', () => {
  const agent = renderKiroAgentConfig({ mountedTargets: [], acwBin: '/tmp/acw/bin/acw.mjs' });
  assert.deepEqual(agent.resources, []);
  assert.match(agent.prompt, /No per-target skills were installed/);
});
