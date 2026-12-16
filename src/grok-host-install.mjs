import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderCodexDrawReference } from './codex-draw-reference.mjs';
import { renderCursorFlowSkill } from './flow/skill-template.mjs';
import {
  MOUNTABLE_TARGET_IDS,
  PACKAGE_ROOT,
  renderCursorHostJobsSkill,
  renderCursorHostTargetSkill,
  renderGrokSearchReference,
} from './installer-templates.mjs';
import { PACKAGE_VERSION } from './update-check.mjs';

const AGENT_PLUGIN_MANIFEST_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const PLUGIN_KEYWORDS = (
  'acw acw-swarm workflows orchestration multi-agent coding-agent subagents code-review ' +
  'mcp agent-skills agent-plugins agy antigravity codex claude-code deepseek-harness ' +
  'dsh grok cursor kiro multi-harness delegation'
).split(' ');

function writeCleanDirFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

function writeTargetReferences(skillDir, targetId, hostMode, acwBin, platform) {
  if (targetId === 'codex') {
    writeCleanDirFile(
      path.join(skillDir, 'references', 'draw.md'),
      renderCodexDrawReference({ hostMode, acwBin, platform })
    );
  } else if (targetId === 'grok') {
    writeCleanDirFile(
      path.join(skillDir, 'references', 'live-search.md'),
      renderGrokSearchReference()
    );
  }
}

/**
 * Generate a self-contained Grok Build plugin whose slash commands are
 * `/acw-*` instead of the checkout root's bare `/kiro`, `/cursor`, ...
 *
 * Grok registers every enabled plugin skill under its frontmatter `name` and
 * only adds a `plugin-name:` qualifier when that name collides with another
 * skill or a built-in. The checkout root ships `skills/<target>/SKILL.md` with
 * bare names for Codex (`$acw:*`), so installing the repo itself as a
 * marketplace plugin exposes bare names. This installer writes `skills/acw-*`
 * plus `commands/acw-*.md` into a dedicated plugin dir that the user installs
 * from a local path; the root `skills/` stay untouched for Codex/Claude/Kiro.
 */
export function installForGrokHost({
  discovered,
  force = false,
  packageRoot = PACKAGE_ROOT,
  pluginRoot = process.env.ACW_GROK_PLUGIN_DIR || path.join(os.homedir(), '.acw', 'grok-plugin'),
} = {}) {
  fs.rmSync(pluginRoot, { recursive: true, force: true });
  fs.mkdirSync(pluginRoot, { recursive: true });

  // Grok copies the plugin dir into ~/.grok/installed-plugins, so the bundle
  // must not depend on the original checkout staying where it is.
  for (const dir of ['bin', 'src']) {
    const src = path.join(packageRoot, dir);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(pluginRoot, dir), { recursive: true });
  }
  for (const file of ['package.json', 'LICENSE']) {
    const src = path.join(packageRoot, file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(pluginRoot, file));
  }

  const acwBin = '<skill-dir>/../../bin/acw.mjs';
  const mountedTargets = [];
  for (const targetId of MOUNTABLE_TARGET_IDS) {
    if (!force && !discovered[targetId]?.installed) continue;
    mountedTargets.push(targetId);
    const skillText = renderCursorHostTargetSkill({
      targetId,
      acwBin,
      hostLabel: 'Grok Build',
    });
    const skillDir = path.join(pluginRoot, 'skills', `acw-${targetId}`);
    writeCleanDirFile(path.join(skillDir, 'SKILL.md'), skillText);
    writeTargetReferences(skillDir, targetId, 'mcp', acwBin);
    // Grok names commands/*.md after the filename (or a valid frontmatter
    // name). Identical content means either discovery path yields the same
    // /acw-<target> instruction set; skills/ wins on same-name collisions.
    writeCleanDirFile(path.join(pluginRoot, 'commands', `acw-${targetId}.md`), skillText);
  }
  const flowText = renderCursorFlowSkill({ acwBin });
  writeCleanDirFile(path.join(pluginRoot, 'skills', 'acw-swarm', 'SKILL.md'), flowText);
  writeCleanDirFile(path.join(pluginRoot, 'commands', 'acw-swarm.md'), flowText);
  writeCleanDirFile(
    path.join(pluginRoot, 'skills', 'acw-jobs', 'SKILL.md'),
    renderCursorHostJobsSkill({ hostLabel: 'Grok Build' })
  );

  const manifest = {
    $schema: AGENT_PLUGIN_MANIFEST_SCHEMA,
    name: 'acw',
    version: PACKAGE_VERSION,
    description:
      'Persona-free cross-harness delegation & programmable workflows for Grok Build ' +
      '(/acw-agy, /acw-codex, /acw-claude, /acw-dsh, /acw-grok, /acw-cursor, ' +
      '/acw-kiro, /acw-swarm + acw MCP).',
    author: { name: 'maplebluewei', url: 'https://github.com/maplebluewei' },
    homepage: 'https://github.com/maplebluewei/acw',
    repository: 'https://github.com/maplebluewei/acw',
    license: 'MIT',
    keywords: PLUGIN_KEYWORDS,
  };
  writeCleanDirFile(path.join(pluginRoot, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');

  // Grok expands CLAUDE_PLUGIN_ROOT for MCP args; GROK_PLUGIN_ROOT is hooks-only
  // and a literal one makes node fail to spawn. Both the standard .mcp.json and
  // the .grok-plugin/plugin.json compat manifest carry the same entry.
  const mcpServers = {
    acw: {
      type: 'stdio',
      command: 'node',
      cwd: './',
      args: ['${CLAUDE_PLUGIN_ROOT}/src/mcp/acw-mcp.mjs'],
    },
  };
  writeCleanDirFile(
    path.join(pluginRoot, '.mcp.json'),
    JSON.stringify({ mcpServers }, null, 2) + '\n'
  );
  writeCleanDirFile(
    path.join(pluginRoot, '.grok-plugin', 'plugin.json'),
    JSON.stringify(
      { name: 'acw', version: PACKAGE_VERSION, description: manifest.description, mcpServers },
      null,
      2
    ) + '\n'
  );

  writeCleanDirFile(
    path.join(pluginRoot, 'README.md'),
    `# AxisCrossWeave (Grok Build plugin)\n\n` +
      `Generated by \`acw install --host grok\`. Install from this directory:\n` +
      `\`\`\`bash\n` +
      `grok plugin uninstall acw\n` +
      `grok plugin install ${pluginRoot} --trust\n` +
      `\`\`\`\n\n` +
      `- Skills: ${[...mountedTargets.map((t) => `/acw-${t}`), '/acw-swarm'].join(', ')}\n` +
      `- Commands: the same /acw-* names from commands/*.md\n` +
      `- MCP server: \`acw\` (acw_send, acw_wait, acw_swarm, ...)\n` +
      `- Bundled bin/ + src/ make the CLI self-contained.\n`
  );

  return {
    host: 'grok',
    pluginDir: pluginRoot,
    mcpConfigPath: path.join(pluginRoot, '.mcp.json'),
    skills: [...mountedTargets.map((t) => `/acw-${t}`), '/acw-swarm', 'acw-jobs'],
    commands: [...mountedTargets.map((t) => `/acw-${t}`), '/acw-swarm'],
  };
}
