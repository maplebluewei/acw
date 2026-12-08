#!/usr/bin/env node
import { randomUUID } from 'node:crypto';

// Mirrors the Kiro CLI 3.9 headless contract:
//   kiro-cli chat --v3 --no-interactive --output-format=stream-json --wrap=never
//   stdout: {type, data} JSON Lines (ACP events), prompt on stdin.
// Event shapes follow the live `runError` probe on kiro-cli 3.9.0 and the
// documented runStarted / sessionUpdate / runFinished / runInterrupted set.
const HELP_TEXT = [
  'Usage: kiro-cli chat [OPTIONS] [INPUT]',
  '  --no-interactive            Whether the command should run without expecting user input',
  '  --output-format <OUTPUT_FORMAT>  Response stream format: text (default), or stream-json',
  '  --v3                        Launch the next generation Kiro agent',
  '  --v2                        Use the V2 agent engine',
  '  --agent-engine <ENGINE>     Agent engine to use: "v1", "v2", or "v3"',
  '  --model <MODEL>             Current model to use',
  '  --effort <EFFORT>           Initial effort level (e.g. low, medium, high, xhigh, max)',
  '  -a, --trust-all-tools       Allows the model to use any tool without asking',
  '  --trust-tools <TOOL_NAMES>  Trust only this set of tools',
  '  --trust-workspace           Skip the "Trust this workspace?" prompt for this launch',
  '  --resume-id <SESSION_ID>    Resume a specific conversation by session ID',
  '  -r, --resume                Resume the most recent conversation from this directory',
  '  --mode <MODE>               Mode to use with the V3 agent: "default" or "spec"',
  '  -w, --wrap <WRAP>           Control line wrapping behavior',
  '  -l, --list-sessions         List all saved chat sessions for the current directory',
  '  --list-models               List available models',
].join('\n');

const argv = process.argv.slice(2);
const out = (text) => process.stdout.write(text);
const line = (obj) => out(`${JSON.stringify(obj)}\n`);
const fail = (text, code = 1) => {
  process.stderr.write(`${text}\n`);
  process.exit(code);
};
const flagValue = (name) => {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit === undefined ? undefined : hit.slice(prefix.length);
};

if (argv.includes('--version') || argv.includes('-V')) {
  out('kiro-cli 3.9.0\n');
  process.exit(0);
}
if (argv.includes('--help') || argv.includes('-h')) {
  out(`${HELP_TEXT}\n`);
  process.exit(0);
}
if (argv[0] === 'whoami') {
  if (process.env.FAKE_KIRO_AUTH === '1') fail('Not logged in');
  out('{"accountType":"BuilderId","email":"dev@example.com"}\n');
  process.exit(0);
}
if (argv[0] !== 'chat') {
  fail(`fake-kiro: unsupported argv ${JSON.stringify(argv)}`, 2);
}
if (argv.includes('--list-models')) {
  out('{"models":[{"id":"auto"},{"id":"claude-sonnet-5.5"}]}\n');
  process.exit(0);
}

// ---- headless run -----------------------------------------------------------
for (const required of ['--v3', '--no-interactive', '--output-format=stream-json']) {
  if (!argv.includes(required)) fail(`fake-kiro: headless run missing ${required}`, 2);
}
const known =
  /^--(v3|v2|no-interactive|output-format=(stream-json|text)|wrap=(never|auto|always)|trust-workspace|trust-all-tools|trust-tools=.*|model=.+|effort=.+|resume-id=.+|mode=(default|spec)|agent=.+|sandbox|require-mcp-startup)$/;
for (const arg of argv.slice(1)) {
  if (!known.test(arg)) {
    fail(`error: unexpected argument '${arg}' found`, 2);
  }
}

let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;
const trimmed = prompt.trim();
const sessionId = flagValue('resume-id') || `sess_${randomUUID().slice(0, 8)}`;
const delayMs = Number(process.env.FAKE_KIRO_DELAY_MS || 0);
if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));

if (process.env.FAKE_KIRO_AUTH === '1') {
  line({
    type: 'runError',
    data: {
      sessionId: null,
      stage: 'auth',
      message:
        'Not logged in. Set the KIRO_API_KEY environment variable or run `kiro-cli login` first.',
    },
  });
  fail(
    'Not logged in. Set the KIRO_API_KEY environment variable or run `kiro-cli login` first.',
    1
  );
}

const model = flagValue('model') || 'auto';
const effort = flagValue('effort') || 'inherit';
const trust = argv.includes('--trust-all-tools') ? 'all' : (flagValue('trust-tools') ?? 'none');
const summary =
  `Status: DONE\nkiro_session=${sessionId} model=${model} effort=${effort} ` +
  `trust=${trust} v3=${argv.includes('--v3')} resume=${Boolean(flagValue('resume-id'))}\n` +
  `prompt_echo=${trimmed}`;

line({ type: 'runStarted', data: { payloadSchema: 'acp', acpProtocolVersion: 1, engine: 'v3' } });
const update = (u) => line({ type: 'sessionUpdate', data: { sessionId, update: u } });

update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Status: DONE\n' } });
update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: summary } });

if (process.env.FAKE_KIRO_TOOL === '1') {
  update({
    sessionUpdate: 'tool_call',
    toolCallId: 'call_1',
    title: 'fs_read',
    kind: 'read',
    status: 'in_progress',
    rawInput: { path: 'README.md' },
  });
  update({
    sessionUpdate: 'tool_call_update',
    toolCallId: 'call_1',
    status: 'completed',
    rawOutput: { ok: true },
  });
}

update({
  sessionUpdate: 'session_info_update',
  _meta: {
    kiro: {
      kind: 'turn_completion',
      promptTurnSummaries: [{ unit: 'credit', unitPlural: 'credits', usage: 0.05, usedTools: [] }],
      elapsedTime: 120,
      status: 'success',
    },
  },
});

if (process.env.FAKE_KIRO_FAIL === '1') {
  line({
    type: 'runError',
    data: {
      sessionId,
      stage: 'prompt',
      message: 'Simulated kiro failure',
      errorType: 'InvalidState',
      retryErrorType: 'NONE',
    },
  });
  fail('Simulated kiro failure', Number(process.env.FAKE_KIRO_EXIT_CODE || 1));
}
if (process.env.FAKE_KIRO_INTERRUPT === '1') {
  line({
    type: 'runInterrupted',
    data: { sessionId, status: 'interrupted', stopReason: 'cancelled', finalText: '' },
  });
  fail('interrupted', 130);
}

line({
  type: 'runFinished',
  data: {
    sessionId,
    status: 'success',
    stopReason: 'end_turn',
    finalText: summary,
    finalTextTruncated: false,
  },
});
process.exit(Number(process.env.FAKE_KIRO_EXIT_CODE || 0));
