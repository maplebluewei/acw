import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  buildSpawnCommand,
  acwHomeDir,
  discoverAllTargets,
  ensureDefaultGlobalConfig,
  savePinnedTargets,
} from './targets.mjs';
import { renderCodexDrawReference } from './codex-draw-reference.mjs';
import {
  renderAgyFlowSkill,
  renderCodexFlowSkill,
  renderCursorFlowSkill,
} from './flow/skill-template.mjs';
import {
  ACW_BIN_PATH,
  MOUNTABLE_TARGET_IDS,
  PACKAGE_ROOT,
  renderAgyHostJobsSkill,
  renderAgyHostTargetSkill,
  renderAgySidecarManifest,
  renderCodexHostJobsSkill,
  renderCodexHostTargetSkill,
  renderCursorHostJobsSkill,
  renderCursorHostTargetSkill,
  renderGrokSearchReference,
} from './installer-templates.mjs';
import { installForGrokHost } from './grok-host-install.mjs';
import { installForWorkbuddyHost } from './workbuddy-host-install.mjs';
import { renderKiroAgentConfig } from './kiro-agent-template.mjs';
import { syncDshClient } from './ui/sync-dsh-client.mjs';
import { PACKAGE_VERSION } from './update-check.mjs';

export { ACW_BIN_PATH, PACKAGE_ROOT } from './installer-templates.mjs';
export { installForGrokHost } from './grok-host-install.mjs';
export { installForWorkbuddyHost } from './workbuddy-host-install.mjs';

function writeCleanDirFile(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

/**
 * Pick a node binary that survives host-app upgrades. WorkBuddy and Codex ship
 * their own node under app-managed directories that vanish on upgrade, so a host
 * config written from inside those apps must not point at them.
 */
function resolveStableNodePath() {
  const override = process.env.ACW_NODE_BIN;
  if (override && fs.existsSync(override)) return override;
  const execPath = process.execPath;
  // WorkBuddy sandbox profiles are `.workbuddy-1`, `.workbuddy-2`, ... and ship
  // their own node under `<profile>/binaries/node/...`; match the numeric suffix
  // so a host config never points at an app-managed binary that disappears on
  // upgrade.
  if (!/[\\/](?:\.workbuddy(?:-\d+)?|\.codex|Codex\.app|WorkBuddy\.app)[\\/]/u.test(execPath)) {
    return execPath;
  }
  for (const candidate of ['/usr/local/bin/node', '/opt/homebrew/bin/node']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return execPath;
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
 * Install the Antigravity (`agy`) plugin bundle into `~/.gemini/config/plugins/acw/`.
 */
export function installForAgyHost({
  discovered,
  force = false,
  acwBin = ACW_BIN_PATH,
  platform = process.platform,
  pluginsRoot = process.env.ACW_AGY_PLUGINS_DIR ||
    path.join(os.homedir(), '.gemini', 'config', 'plugins'),
}) {
  const pluginDir = path.join(pluginsRoot, 'acw');
  const skillsRoot = path.join(pluginDir, 'skills');
  fs.rmSync(skillsRoot, { recursive: true, force: true });
  fs.mkdirSync(skillsRoot, { recursive: true });

  const mountedTargets = [];
  for (const targetId of MOUNTABLE_TARGET_IDS) {
    if (force || discovered[targetId]?.installed) {
      mountedTargets.push(targetId);
      const skillDir = path.join(skillsRoot, `acw-${targetId}`);
      writeCleanDirFile(
        path.join(skillDir, 'SKILL.md'),
        renderAgyHostTargetSkill({ targetId, acwBin, platform })
      );
      writeTargetReferences(skillDir, targetId, 'agy', acwBin, platform);
    }
  }

  writeCleanDirFile(
    path.join(skillsRoot, 'acw-swarm', 'SKILL.md'),
    renderAgyFlowSkill({ acwBin, platform })
  );
  writeCleanDirFile(
    path.join(skillsRoot, 'acw-jobs', 'SKILL.md'),
    renderAgyHostJobsSkill({ acwBin, platform })
  );

  const sidecarsRoot = path.join(pluginDir, 'sidecars');
  fs.rmSync(sidecarsRoot, { recursive: true, force: true });
  const sidecarPath = path.join(sidecarsRoot, 'acw_board', 'sidecar.json');
  writeCleanDirFile(sidecarPath, JSON.stringify(renderAgySidecarManifest(), null, 2) + '\n');

  const srcIconSvg = path.join(PACKAGE_ROOT, 'assets', 'icon.svg');
  const hasIconSvg = fs.existsSync(srcIconSvg);
  if (hasIconSvg) {
    fs.mkdirSync(path.join(pluginDir, 'assets'), { recursive: true });
    fs.copyFileSync(srcIconSvg, path.join(pluginDir, 'assets', 'icon.svg'));
  }

  const manifest = {
    name: 'acw',
    displayName: 'AxisCrossWeave',
    version: PACKAGE_VERSION,
    description:
      'Unified orchestration across coding agents — connect Antigravity (agy), OpenAI Codex, ' +
      'Claude Code, DeepSeek Harness (dsh), Grok Build (grok), Cursor Agent CLI (cursor), ' +
      'and Kiro CLI (kiro) via async delegation and programmable cross-harness workflows ' +
      '(acw-swarm).',
    ...(hasIconSvg ? { logo: 'assets/icon.svg' } : {}),
    author: 'maplebluewei',
    repository: 'https://github.com/maplebluewei/acw',
    suggestedPrompts: [
      'Use acw-codex in --readonly mode to review our current git diff',
      'Use acw-agy with --model hydrogen --effort xhigh to review this design',
      'Use acw-swarm to list or run saved cross-harness workflows in this workspace',
    ],
  };
  writeCleanDirFile(path.join(pluginDir, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');
  writeCleanDirFile(
    path.join(pluginDir, 'README.md'),
    `# AxisCrossWeave (Antigravity Host Bundle)\n\nGenerated by \`acw install\`. Provides:\n` +
      mountedTargets.map((t) => `- \`acw-${t}\`\n`).join('') +
      `- \`acw-swarm\`\n- \`acw-jobs\` (internal)\n`
  );

  return {
    host: 'agy',
    pluginDir,
    sidecar: sidecarPath,
    skills: [...mountedTargets.map((t) => `acw-${t}`), 'acw-swarm', 'acw-jobs'],
  };
}

function copyPluginAssets(destRoot) {
  const srcAssetsDir = path.join(PACKAGE_ROOT, 'assets');
  const destAssetsDir = path.join(destRoot, 'assets');
  const copied = { svg: false, png128: false };
  for (const [key, filename] of [
    ['svg', 'icon.svg'],
    ['png128', 'icon-128.png'],
  ]) {
    const src = path.resolve(srcAssetsDir, filename);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(destAssetsDir, { recursive: true });
    const dst = path.resolve(destAssetsDir, filename);
    if (src !== dst) fs.copyFileSync(src, dst);
    copied[key] = true;
  }
  return copied;
}

function writeCodexBundleAtRoot({
  bundleRoot,
  discovered,
  force,
  acwBin,
  mcpCommand = 'node',
  mcpArgs = ['src/mcp/acw-mcp.mjs'],
}) {
  const skillsRoot = path.join(bundleRoot, 'skills');
  fs.rmSync(skillsRoot, { recursive: true, force: true });
  fs.mkdirSync(skillsRoot, { recursive: true });

  const mountedTargets = [];
  for (const targetId of MOUNTABLE_TARGET_IDS) {
    if (force || discovered[targetId]?.installed) {
      mountedTargets.push(targetId);
      const skillDir = path.join(skillsRoot, targetId);
      writeCleanDirFile(
        path.join(skillDir, 'SKILL.md'),
        renderCodexHostTargetSkill({ targetId, acwBin })
      );
      writeTargetReferences(skillDir, targetId, 'mcp', acwBin);
    }
  }
  writeCleanDirFile(path.join(skillsRoot, 'swarm', 'SKILL.md'), renderCodexFlowSkill({ acwBin }));
  writeCleanDirFile(path.join(skillsRoot, 'jobs', 'SKILL.md'), renderCodexHostJobsSkill());

  const assets = copyPluginAssets(bundleRoot);

  const codexManifest = {
    name: 'acw',
    version: PACKAGE_VERSION,
    description:
      'Persona-free cross-harness delegation & programmable workflows for Codex ' +
      '($acw:agy, $acw:codex, $acw:claude, $acw:dsh, $acw:grok, ' +
      '$acw:cursor, $acw:kiro, $acw:swarm + acw MCP).',
    keywords: (
      'acw acw-swarm workflows orchestration multi-agent coding-agent subagents code-review ' +
      'mcp agent-skills agy antigravity codex claude-code deepseek-harness dsh grok cursor ' +
      'kiro multi-harness delegation'
    ).split(' '),
    skills: './skills/',
    mcpServers: './.mcp.json',
    interface: {
      displayName: 'AxisCrossWeave',
      shortDescription:
        'Delegate tasks or run programmable cross-harness workflows across ' +
        'Antigravity, Codex, Claude Code, DeepSeek Harness, Grok Build, Cursor Agent CLI, ' +
        'and Kiro CLI.',
      developerName: 'maplebluewei',
      category: 'Developer Tools',
      capabilities: ['Skills', 'MCP'],
      ...(assets.svg ? { composerIcon: './assets/icon.svg' } : {}),
      ...(assets.png128 ? { logo: './assets/icon-128.png' } : {}),
      defaultPrompt: [
        'Use $acw:agy in readonly mode to analyze this module',
        'Use $acw:codex with explicit model/effort for a detached review',
        'Use $acw:swarm to list or run saved cross-harness workflows',
      ],
    },
  };
  writeCleanDirFile(
    path.join(bundleRoot, '.codex-plugin', 'plugin.json'),
    JSON.stringify(codexManifest, null, 2) + '\n'
  );

  const mcpJson = {
    $schema: 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json',
    mcpServers: {
      acw: {
        type: 'stdio',
        command: mcpCommand,
        cwd: './',
        ...(mcpArgs.length ? { args: mcpArgs } : {}),
      },
    },
  };
  writeCleanDirFile(path.join(bundleRoot, '.mcp.json'), JSON.stringify(mcpJson, null, 2) + '\n');
  return mountedTargets;
}

function copyMarketplaceMcpFiles({ packageRoot, marketPluginRoot, acwBin, useLauncher }) {
  const pkgMcpDir = path.join(packageRoot, 'src', 'mcp');
  const fallbackMcpDir = path.join(PACKAGE_ROOT, 'src', 'mcp');
  const names = new Set([
    ...(fs.existsSync(fallbackMcpDir)
      ? fs.readdirSync(fallbackMcpDir).filter((f) => f.endsWith('.mjs'))
      : []),
    ...(fs.existsSync(pkgMcpDir)
      ? fs.readdirSync(pkgMcpDir).filter((f) => f.endsWith('.mjs'))
      : []),
  ]);
  for (const name of names) {
    const primary = path.join(pkgMcpDir, name);
    const srcPath = fs.existsSync(primary) ? primary : path.join(fallbackMcpDir, name);
    writeCleanDirFile(path.join(marketPluginRoot, 'mcp', name), fs.readFileSync(srcPath, 'utf8'));
  }
  writeCleanDirFile(
    path.join(marketPluginRoot, 'mcp', 'acw-runtime.json'),
    JSON.stringify({ acwBin }, null, 2) + '\n'
  );
  if (useLauncher) {
    const launcherPath = path.join(marketPluginRoot, 'mcp', 'run-mcp.sh');
    writeCleanDirFile(
      launcherPath,
      `#!/bin/sh\nexec "${process.execPath}" "$(dirname "$0")/acw-mcp.mjs"\n`
    );
    fs.chmodSync(launcherPath, 0o755);
  }
}

function runCodexPluginCmd(codexBin, subArgs, timeout) {
  const spawnCmd = buildSpawnCommand(codexBin, subArgs);
  return spawnSync(spawnCmd.cmd, spawnCmd.args, {
    encoding: 'utf8',
    timeout,
    windowsHide: true,
    windowsVerbatimArguments: Boolean(spawnCmd.windowsVerbatimArguments),
  });
}

function registerCodexLocalMarketplace(codexBin, marketplaceRoot) {
  const registration = { attempted: true, ok: false, details: [] };
  runCodexPluginCmd(codexBin, ['--enable', 'plugins', 'plugin', 'remove', 'acw@acw-local'], 10000);
  runCodexPluginCmd(
    codexBin,
    ['--enable', 'plugins', 'plugin', 'marketplace', 'remove', 'acw-local'],
    10000
  );
  const mAdd = runCodexPluginCmd(
    codexBin,
    ['--enable', 'plugins', 'plugin', 'marketplace', 'add', marketplaceRoot],
    15000
  );
  registration.details.push({
    step: 'marketplace_add',
    status: mAdd.status,
    stdout: (mAdd.stdout || '').trim(),
    stderr: (mAdd.stderr || '').trim(),
  });
  const pAdd = runCodexPluginCmd(
    codexBin,
    ['--enable', 'plugins', 'plugin', 'add', 'acw@acw-local'],
    15000
  );
  registration.details.push({
    step: 'plugin_add',
    status: pAdd.status,
    stdout: (pAdd.stdout || '').trim(),
    stderr: (pAdd.stderr || '').trim(),
  });
  registration.ok = mAdd.status === 0 && pAdd.status === 0;
  return registration;
}

/**
 * Generate the Codex plugin bundle in `packageRoot` and local marketplace
 * (`~/.acw/codex-marketplace`).
 */
export function installForCodexHost({
  discovered,
  force = false,
  acwBin = ACW_BIN_PATH,
  registerWithCodexCli = true,
  packageRoot = PACKAGE_ROOT,
  marketplaceRoot = process.env.ACW_CODEX_MARKETPLACE_DIR ||
    path.join(acwHomeDir(), 'codex-marketplace'),
}) {
  const mountedTargets = writeCodexBundleAtRoot({
    bundleRoot: packageRoot,
    discovered,
    force,
    acwBin: '<skill-dir>/../../bin/acw.mjs',
  });

  const marketPluginRoot = path.join(marketplaceRoot, 'plugins', 'acw');
  fs.rmSync(marketPluginRoot, { recursive: true, force: true });
  fs.mkdirSync(marketPluginRoot, { recursive: true });
  const useLauncher = process.platform !== 'win32';
  writeCodexBundleAtRoot({
    bundleRoot: marketPluginRoot,
    discovered,
    force,
    acwBin,
    mcpCommand: useLauncher ? './mcp/run-mcp.sh' : 'node',
    mcpArgs: useLauncher ? [] : ['mcp/acw-mcp.mjs'],
  });
  copyMarketplaceMcpFiles({ packageRoot, marketPluginRoot, acwBin, useLauncher });

  const marketplaceManifest = {
    name: 'acw-local',
    plugins: [{ name: 'acw', source: { source: 'local', path: './plugins/acw' } }],
  };
  writeCleanDirFile(
    path.join(marketplaceRoot, '.agents', 'plugins', 'marketplace.json'),
    JSON.stringify(marketplaceManifest, null, 2) + '\n'
  );

  const codexBin = discovered.codex?.binary;
  const registration =
    registerWithCodexCli && codexBin
      ? registerCodexLocalMarketplace(codexBin, marketplaceRoot)
      : { attempted: false, ok: false, details: [] };

  return {
    host: 'codex',
    packageRoot,
    marketplaceRoot,
    skills: [...mountedTargets.map((t) => `$acw:${t}`), '$acw:swarm', 'acw:jobs'],
    registration,
  };
}

const AGENT_PLUGIN_MANIFEST_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json';
const AGENT_PLUGIN_MCP_SCHEMA = 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json';
const CURSOR_PLUGIN_KEYWORDS = (
  'acw acw-swarm workflows orchestration multi-agent coding-agent subagents code-review ' +
  'mcp agent-skills agent-plugins agy antigravity codex claude-code deepseek-harness ' +
  'dsh grok cursor kiro multi-harness delegation'
).split(' ');

function writeCursorAgentPluginBundle({
  bundleRoot,
  discovered,
  force,
  acwBin,
  mcpCommand,
  mcpArgs,
}) {
  const skillsRoot = path.join(bundleRoot, 'skills');
  fs.rmSync(skillsRoot, { recursive: true, force: true });
  fs.mkdirSync(skillsRoot, { recursive: true });

  const mountedTargets = [];
  for (const targetId of MOUNTABLE_TARGET_IDS) {
    if (force || discovered[targetId]?.installed) {
      mountedTargets.push(targetId);
      const skillDir = path.join(skillsRoot, `acw-${targetId}`);
      writeCleanDirFile(
        path.join(skillDir, 'SKILL.md'),
        renderCursorHostTargetSkill({ targetId, acwBin })
      );
      writeTargetReferences(skillDir, targetId, 'mcp', acwBin);
    }
  }
  writeCleanDirFile(
    path.join(skillsRoot, 'acw-swarm', 'SKILL.md'),
    renderCursorFlowSkill({ acwBin })
  );
  writeCleanDirFile(path.join(skillsRoot, 'acw-jobs', 'SKILL.md'), renderCursorHostJobsSkill());

  copyPluginAssets(bundleRoot);

  // Agent Plugins 1.0.0 has a strict manifest whitelist; skills/ and mcp.json
  // are discovered from their fixed locations instead of manifest fields.
  const manifest = {
    $schema: AGENT_PLUGIN_MANIFEST_SCHEMA,
    name: 'acw',
    version: PACKAGE_VERSION,
    description:
      'Persona-free cross-harness delegation & programmable workflows for Cursor ' +
      '(/acw-agy, /acw-codex, /acw-claude, /acw-dsh, /acw-grok, /acw-cursor, ' +
      '/acw-kiro, /acw-swarm + acw MCP).',
    author: { name: 'maplebluewei', url: 'https://github.com/maplebluewei' },
    homepage: 'https://github.com/maplebluewei/acw',
    repository: 'https://github.com/maplebluewei/acw',
    license: 'MIT',
    keywords: CURSOR_PLUGIN_KEYWORDS,
  };
  writeCleanDirFile(path.join(bundleRoot, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n');

  const mcpJson = {
    $schema: AGENT_PLUGIN_MCP_SCHEMA,
    mcpServers: {
      acw: {
        type: 'stdio',
        command: mcpCommand,
        cwd: './',
        ...(mcpArgs.length ? { args: mcpArgs } : {}),
      },
    },
  };
  writeCleanDirFile(path.join(bundleRoot, 'mcp.json'), JSON.stringify(mcpJson, null, 2) + '\n');
  return mountedTargets;
}

/**
 * Generate a self-contained Agent Plugins 1.0.0 bundle for Cursor at
 * `~/.cursor/plugins/local/acw/` (Cursor's official local-plugin root).
 */
export function installForCursorHost({
  discovered,
  force = false,
  packageRoot = PACKAGE_ROOT,
  pluginsRoot = process.env.ACW_CURSOR_PLUGINS_DIR ||
    path.join(os.homedir(), '.cursor', 'plugins', 'local'),
}) {
  const bundleRoot = path.join(pluginsRoot, 'acw');
  fs.rmSync(bundleRoot, { recursive: true, force: true });
  fs.mkdirSync(bundleRoot, { recursive: true });

  // Bundle the zero-dependency CLI so the plugin keeps working when the
  // original checkout is moved or upgraded.
  for (const dir of ['bin', 'src']) {
    const src = path.join(packageRoot, dir);
    if (fs.existsSync(src)) fs.cpSync(src, path.join(bundleRoot, dir), { recursive: true });
  }
  for (const file of ['package.json', 'LICENSE']) {
    const src = path.join(packageRoot, file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(bundleRoot, file));
  }

  const useLauncher = process.platform !== 'win32';
  const mountedTargets = writeCursorAgentPluginBundle({
    bundleRoot,
    discovered,
    force,
    acwBin: '<skill-dir>/../../bin/acw.mjs',
    mcpCommand: useLauncher ? './mcp/run-mcp.sh' : 'node',
    mcpArgs: useLauncher ? [] : ['mcp/acw-mcp.mjs'],
  });
  copyMarketplaceMcpFiles({
    packageRoot,
    marketPluginRoot: bundleRoot,
    acwBin: path.join(bundleRoot, 'bin', 'acw.mjs'),
    useLauncher,
  });
  if (useLauncher) {
    const launcherPath = path.join(bundleRoot, 'mcp', 'run-mcp.sh');
    writeCleanDirFile(
      launcherPath,
      '#!/bin/sh\n' +
        'ROOT="$(cd "$(dirname "$0")/.." && pwd)"\n' +
        'export ACW_BIN="$ROOT/bin/acw.mjs"\n' +
        `exec "${process.execPath}" "$ROOT/mcp/acw-mcp.mjs"\n`
    );
    fs.chmodSync(launcherPath, 0o755);
  }

  writeCleanDirFile(
    path.join(bundleRoot, 'README.md'),
    `# AxisCrossWeave (Cursor Agent Plugin)\n\n` +
      `Generated by \`acw install --host cursor\`. Agent Plugins 1.0.0 bundle:\n` +
      `- \`plugin.json\`, \`mcp.json\`, and \`skills/\` live at the plugin root.\n` +
      `- Skills: ${[...mountedTargets.map((t) => `/acw-${t}`), '/acw-swarm'].join(', ')}\n` +
      `- MCP server: \`acw\` (\`acw_send\`, \`acw_wait\`, \`acw_swarm\`, ...).\n` +
      `- Bundled \`bin/\` + \`src/\` make the CLI self-contained.\n`
  );

  return {
    host: 'cursor',
    pluginDir: bundleRoot,
    skills: [...mountedTargets.map((t) => `/acw-${t}`), '/acw-swarm', 'acw-jobs'],
  };
}

/**
 * Install into Kiro CLI: global Agent Skills (`~/.kiro/skills/`), a global custom
 * agent (`~/.kiro/agents/acw.json`), and the MCP entry in
 * `~/.kiro/settings/mcp.json`.
 *
 * Kiro consumes the open Agent Skills standard, so each `SKILL.md` is the same
 * document the Cursor bundle ships — it just lands in Kiro's global skills root
 * where `/acw-<target>` slash commands pick it up. The custom agent supplies the
 * standing instructions and gates the MCP toolset, mirroring how the codex/claude
 * host manifests describe capabilities.
 */
export function installForKiroHost({
  discovered,
  force = false,
  packageRoot = PACKAGE_ROOT,
  skillsRoot = process.env.ACW_KIRO_SKILLS_DIR || path.join(os.homedir(), '.kiro', 'skills'),
  agentsRoot = process.env.ACW_KIRO_AGENTS_DIR || path.join(os.homedir(), '.kiro', 'agents'),
  mcpConfigPath = process.env.ACW_KIRO_MCP_CONFIG ||
    path.join(os.homedir(), '.kiro', 'settings', 'mcp.json'),
  nodePath = resolveStableNodePath(),
} = {}) {
  const acwBin = path.join(packageRoot, 'bin', 'acw.mjs');
  const mcpEntry = path.join(packageRoot, 'src', 'mcp', 'acw-mcp.mjs');

  const mountedTargets = [];
  for (const targetId of MOUNTABLE_TARGET_IDS) {
    if (!force && !discovered[targetId]?.installed) continue;
    mountedTargets.push(targetId);
    const skillDir = path.join(skillsRoot, `acw-${targetId}`);
    writeCleanDirFile(
      path.join(skillDir, 'SKILL.md'),
      renderCursorHostTargetSkill({ targetId, acwBin, hostLabel: 'Kiro' })
    );
    writeTargetReferences(skillDir, targetId, 'mcp', acwBin);
  }
  writeCleanDirFile(
    path.join(skillsRoot, 'acw-swarm', 'SKILL.md'),
    renderCursorFlowSkill({ acwBin })
  );
  writeCleanDirFile(
    path.join(skillsRoot, 'acw-jobs', 'SKILL.md'),
    renderCursorHostJobsSkill({ hostLabel: 'Kiro' })
  );

  // Merge rather than overwrite: `~/.kiro/settings/mcp.json` also carries a
  // `powers` block that Kiro manages itself and any user-defined servers.
  let mcpConfig = {};
  if (fs.existsSync(mcpConfigPath)) {
    try {
      mcpConfig = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf8')) || {};
    } catch {
      mcpConfig = {};
    }
  }
  mcpConfig.mcpServers = { ...(mcpConfig.mcpServers || {}) };
  mcpConfig.mcpServers.acw = {
    command: nodePath,
    args: [mcpEntry],
    env: {},
    timeout: 30000,
  };
  writeCleanDirFile(mcpConfigPath, JSON.stringify(mcpConfig, null, 2) + '\n');

  const agentPath = path.join(agentsRoot, 'acw.json');
  const home = os.homedir();
  const skillsUriPattern = skillsRoot.startsWith(home)
    ? `skill://~${skillsRoot.slice(home.length)}/acw-*/SKILL.md`
    : `skill://${skillsRoot}/acw-*/SKILL.md`;
  writeCleanDirFile(
    agentPath,
    JSON.stringify(renderKiroAgentConfig({ mountedTargets, acwBin, skillsUriPattern }), null, 2) +
      '\n'
  );

  return {
    host: 'kiro',
    agentPath,
    skillsRoot,
    mcpConfigPath,
    skills: [...mountedTargets.map((t) => `/acw-${t}`), '/acw-swarm', 'acw-jobs'],
  };
}

function dispatchHostInstallers(host, { discovered, force, registerWithCodexCli }) {
  const results = [];
  if (host === 'all' || host === 'agy') {
    results.push(installForAgyHost({ discovered, force }));
  }
  if (host === 'all' || host === 'codex') {
    results.push(installForCodexHost({ discovered, force, registerWithCodexCli }));
  }
  if (host === 'all' || host === 'cursor') {
    results.push(installForCursorHost({ discovered, force }));
  }
  if (host === 'all' || host === 'kiro') {
    results.push(installForKiroHost({ discovered, force }));
  }
  if (host === 'all' || host === 'grok') {
    results.push(installForGrokHost({ discovered, force }));
  }
  if (host === 'all' || host === 'workbuddy') {
    results.push(installForWorkbuddyHost({ discovered, force, nodeBin: resolveStableNodePath() }));
  }
  return results;
}

export function runInstall({ host = 'all', force = false, registerWithCodexCli = true } = {}) {
  try {
    syncDshClient();
  } catch {}
  const configFile = ensureDefaultGlobalConfig();
  const discovered = discoverAllTargets();
  const pinned = {};
  for (const [id, info] of Object.entries(discovered)) {
    if (info.installed && info.binary) {
      pinned[id] = { binary: info.binary, version: info.version, phase: info.phase };
    }
  }
  const targetsPath = savePinnedTargets(pinned);

  const results = dispatchHostInstallers(host, { discovered, force, registerWithCodexCli });
  return { configFile, targetsPath, discovered, results };
}
