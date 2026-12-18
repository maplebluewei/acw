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

const PANEL_SKILL_TEMPLATE_DIR = path.join(PACKAGE_ROOT, 'assets', 'workbuddy', 'acw-panel');

function writeCleanDirFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

/** WorkBuddy skills only need name/description; mark them agent-created. */
function adaptSkill(text) {
  return text.replace(/^---\n([\s\S]*?)\n---\n/u, (_match, frontmatter) => {
    const lines = frontmatter
      .split('\n')
      .filter((line) => !/^user-invocable:/u.test(line))
      .join('\n');
    return `---\n${lines}\nagent_created: true\n---\n`;
  });
}

function writeTargetReferences(skillDir, targetId, acwBin, platform) {
  if (targetId === 'codex') {
    writeCleanDirFile(
      path.join(skillDir, 'references', 'draw.md'),
      renderCodexDrawReference({ hostMode: 'mcp', acwBin, platform })
    );
  } else if (targetId === 'grok') {
    writeCleanDirFile(
      path.join(skillDir, 'references', 'live-search.md'),
      renderGrokSearchReference()
    );
  }
}

function mergeMcpServers(configPath, server) {
  let data = {};
  let existed = false;
  try {
    data = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    existed = true;
  } catch {
    /* missing or malformed config: start from an empty one */
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
  const servers =
    data.mcpServers && typeof data.mcpServers === 'object' && !Array.isArray(data.mcpServers)
      ? data.mcpServers
      : {};
  const replaced = Object.prototype.hasOwnProperty.call(servers, 'acw');
  servers.acw = server;
  data.mcpServers = servers;
  writeCleanDirFile(configPath, `${JSON.stringify(data, null, 2)}\n`);
  return { created: !existed, replaced };
}

/**
 * Install acw into a WorkBuddy profile as user-level skills plus a stdio MCP
 * connector. WorkBuddy has no custom sidebar webview, so the integration is:
 *   - `~/.workbuddy/skills/acw-*` (delegation, swarm, jobs)
 *   - `~/.workbuddy/skills/acw-panel/` (one-line "open the acw board" skill)
 *   - `~/.workbuddy/mcp.json` -> mcpServers.acw
 *
 * Only the `acw-*` skill directories managed by this installer are replaced;
 * other user skills and the acw-panel runtime state are left untouched.
 */
export function installForWorkbuddyHost({
  discovered,
  force = false,
  packageRoot = PACKAGE_ROOT,
  workbuddyRoot = process.env.ACW_WORKBUDDY_HOME || path.join(os.homedir(), '.workbuddy'),
  nodeBin = process.execPath,
  platform = process.platform,
} = {}) {
  const skillsRoot = path.join(workbuddyRoot, 'skills');
  fs.mkdirSync(skillsRoot, { recursive: true });
  const acwBin = path.join(packageRoot, 'bin', 'acw.mjs');

  const mountedTargets = [];
  for (const targetId of MOUNTABLE_TARGET_IDS) {
    if (!force && !discovered?.[targetId]?.installed) continue;
    mountedTargets.push(targetId);
    const skillDir = path.join(skillsRoot, `acw-${targetId}`);
    fs.rmSync(skillDir, { recursive: true, force: true });
    writeCleanDirFile(
      path.join(skillDir, 'SKILL.md'),
      adaptSkill(renderCursorHostTargetSkill({ targetId, acwBin, hostLabel: 'WorkBuddy' }))
    );
    writeTargetReferences(skillDir, targetId, acwBin, platform);
  }

  const swarmDir = path.join(skillsRoot, 'acw-swarm');
  fs.rmSync(swarmDir, { recursive: true, force: true });
  writeCleanDirFile(path.join(swarmDir, 'SKILL.md'), adaptSkill(renderCursorFlowSkill({ acwBin })));

  const jobsDir = path.join(skillsRoot, 'acw-jobs');
  fs.rmSync(jobsDir, { recursive: true, force: true });
  writeCleanDirFile(
    path.join(jobsDir, 'SKILL.md'),
    adaptSkill(renderCursorHostJobsSkill({ hostLabel: 'WorkBuddy' }))
  );

  // The panel skill carries a runtime state dir (.runtime/) with the live
  // server URL; overwrite only the shipped files so a reinstall never drops it.
  const panelSkillDir = path.join(skillsRoot, 'acw-panel');
  for (const rel of ['SKILL.md', path.join('scripts', 'open-panel.mjs')]) {
    const src = path.join(PANEL_SKILL_TEMPLATE_DIR, rel);
    if (!fs.existsSync(src)) throw new Error(`Missing WorkBuddy skill template: ${src}`);
    writeCleanDirFile(path.join(panelSkillDir, rel), fs.readFileSync(src, 'utf8'));
  }

  const mcpConfigPath = path.join(workbuddyRoot, 'mcp.json');
  const mcp = mergeMcpServers(mcpConfigPath, {
    type: 'stdio',
    command: nodeBin,
    cwd: packageRoot,
    args: ['src/mcp/acw-mcp.mjs'],
  });

  return {
    host: 'workbuddy',
    workbuddyRoot,
    skillsRoot,
    panelSkillDir,
    mcpConfigPath,
    packageRoot,
    nodeBin,
    mcp,
    skills: ['acw-panel', ...mountedTargets.map((id) => `acw-${id}`), 'acw-swarm', 'acw-jobs'],
  };
}
