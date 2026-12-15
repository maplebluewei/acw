import path from 'node:path';
import { spawn } from 'node:child_process';
import { resolvePanelHome } from './host-paths.mjs';
import { startPanelServer } from './server.mjs';

function openBrowser(url) {
  const command =
    process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url.replace(/&/g, '^&')] : [url];
  try {
    const child = spawn(command, args, { stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
  } catch {
    /* browser launch is best effort */
  }
}

function normalizeHomeEnv(rawHome) {
  const home = resolvePanelHome(rawHome);
  if (!process.env.ACW_HOME && !process.env.ACW_CONFIG_DIR) {
    process.env.ACW_HOME = path.join(home, '.acw');
  }
  return home;
}

export async function cmdPanel(opts = {}) {
  const home = normalizeHomeEnv(opts.home);
  const workspace = path.resolve(String(opts.cwd || process.cwd()));
  const started = await startPanelServer({
    port: opts.port === undefined ? 0 : Number(opts.port),
    token: process.env.ACW_PANEL_TOKEN,
    home,
    workspace,
    sessionId: process.env.ACW_PANEL_SESSION_ID,
    quiet: Boolean(opts.json),
  });
  const url = started.token ? `${started.url}?token=${started.token}` : started.url;
  if (opts.json) {
    const payload = {
      ok: true,
      url,
      token: started.token,
      session_id: started.sessionId,
      home,
      workspace,
    };
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
  } else {
    process.stdout.write(`acw panel ready: ${url}\n  home: ${home}\n  workspace: ${workspace}\n`);
  }
  if (!opts.noOpen && !opts.json) openBrowser(url);
  const shutdown = () => {
    void started.close().then(() => {
      process.exitCode = 0;
    });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  return started;
}
