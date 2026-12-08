import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { checkTargetCliContract } from '../../src/contract-check.mjs';
import { kiroDriver, resolveKiroModelAndEffort } from '../../src/drivers/kiro.mjs';
import { ACW_BIN, FAKE_FILES } from '../helpers/paths.mjs';
import { rmTree } from '../helpers/windows.mjs';

const { kiro: FAKE_KIRO } = FAKE_FILES;

function makeTempGitRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'acw-kiro-'));
  spawnSync('git', ['init', '-q'], { cwd: dir });
  spawnSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
  spawnSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'README.md'), '# temp repo\n');
  spawnSync('git', ['add', 'README.md'], { cwd: dir });
  spawnSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
  return dir;
}

function runAcw(args, { cwd, env = {} } = {}) {
  const cfgDir = `${cwd}-kiro-cfg`;
  const r = spawnSync(process.execPath, [ACW_BIN, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      KIRO_BIN: FAKE_KIRO,
      ACW_CONFIG_DIR: cfgDir,
      ...env,
    },
  });
  return { code: r.status ?? -1, stdout: r.stdout || '', stderr: r.stderr || '' };
}

const ndjson = (...events) => events.map((e) => JSON.stringify(e)).join('\n') + '\n';

test('kiro model/effort resolution inherits defaults and validates effort', () => {
  const emptyCfg = { defaults: {}, mappings: {} };
  assert.deepEqual(resolveKiroModelAndEffort({ kind: 'send', config: emptyCfg }), {
    model: null,
    effort: null,
  });
  assert.deepEqual(resolveKiroModelAndEffort({ kind: 'ask', config: emptyCfg }), {
    model: null,
    effort: null,
  });
  assert.deepEqual(
    resolveKiroModelAndEffort({ kind: 'send', model: 'auto', effort: 'inherit', config: emptyCfg }),
    { model: null, effort: null }
  );
  assert.deepEqual(
    resolveKiroModelAndEffort({
      kind: 'send',
      model: 'claude-sonnet-5.5',
      effort: 'high',
      config: emptyCfg,
    }),
    { model: 'claude-sonnet-5.5', effort: 'high' }
  );
  const custom = {
    defaults: {},
    mappings: { kiro: { fast: 'claude-haiku-4.5' } },
  };
  assert.deepEqual(resolveKiroModelAndEffort({ kind: 'send', model: 'fast', config: custom }), {
    model: 'claude-haiku-4.5',
    effort: null,
  });
  assert.throws(
    () => resolveKiroModelAndEffort({ kind: 'send', effort: 'ultra', config: emptyCfg }),
    /invalid --effort "ultra" for kiro/
  );
});

test('kiro buildInvocation covers permission quadrants, ask, and resume', () => {
  const base = {
    kind: 'send',
    prompt: 'review auth',
    model: 'claude-sonnet-5.5',
    effort: 'high',
    workspace: '/repo',
  };
  const rw = kiroDriver.buildInvocation({ ...base, readonly: false });
  assert.equal(rw.args[0], 'chat');
  assert.ok(rw.args.includes('--v3'));
  assert.ok(rw.args.includes('--no-interactive'));
  assert.ok(rw.args.includes('--output-format=stream-json'));
  assert.ok(rw.args.includes('--wrap=never'));
  assert.ok(rw.args.includes('--trust-workspace'));
  assert.ok(rw.args.includes('--trust-all-tools'));
  assert.ok(rw.args.includes('--model=claude-sonnet-5.5'));
  assert.ok(rw.args.includes('--effort=high'));
  assert.equal(rw.stdinText, 'review auth');
  assert.equal(rw.cwd, '/repo');

  const ro = kiroDriver.buildInvocation({ ...base, readonly: true });
  assert.ok(ro.args.includes('--trust-tools=fs_read,grep,glob,code,introspect'));
  assert.ok(!ro.args.includes('--trust-all-tools'));

  const rest = kiroDriver.buildInvocation({ ...base, readonly: false, permissions: 'restricted' });
  assert.ok(rest.args.includes('--trust-tools=fs_read,fs_write'));
  assert.ok(!rest.args.includes('--trust-all-tools'));

  const roRest = kiroDriver.buildInvocation({ ...base, readonly: true, permissions: 'restricted' });
  assert.ok(roRest.args.includes('--trust-tools=fs_read'));

  const ask = kiroDriver.buildInvocation({ ...base, kind: 'ask' });
  assert.ok(ask.args.includes('--output-format=stream-json'));
  assert.ok(ask.args.includes('--trust-tools=fs_read,grep,glob,code,introspect'));
  assert.ok(!ask.args.includes('--trust-all-tools'));

  const resumed = kiroDriver.buildInvocation({ ...base, conversationId: 'sess_abc' });
  assert.ok(resumed.args.includes('--resume-id=sess_abc'));
  const askResumed = kiroDriver.buildInvocation({
    ...base,
    kind: 'ask',
    conversationId: 'sess_abc',
  });
  assert.ok(!askResumed.args.some((a) => a.startsWith('--resume-id=')));

  const bare = kiroDriver.buildInvocation({ ...base, model: null, effort: null });
  assert.ok(!bare.args.some((a) => a.startsWith('--model=')));
  assert.ok(!bare.args.some((a) => a.startsWith('--effort=')));

  assert.equal(kiroDriver.humanResumeCommand('sess_abc'), 'kiro-cli chat --resume-id sess_abc');
  assert.equal(kiroDriver.humanResumeCommand(null), null);
});

test('kiro parseForegroundOutput handles success, runError, interrupts, and garbage', () => {
  const ok = kiroDriver.parseForegroundOutput({
    stdout: ndjson(
      { type: 'runStarted', data: { engine: 'v3' } },
      {
        type: 'sessionUpdate',
        data: {
          sessionId: 'sess_1',
          update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hel' } },
        },
      },
      {
        type: 'runFinished',
        data: {
          sessionId: 'sess_1',
          status: 'success',
          stopReason: 'end_turn',
          finalText: 'Hello there',
        },
      }
    ),
    stderr: '',
    exitCode: 0,
  });
  assert.equal(ok.response, 'Hello there');
  assert.equal(ok.conversationId, 'sess_1');
  assert.equal(ok.native.target, 'kiro');
  assert.equal(ok.native.status, 'success');
  assert.equal(ok.native.stop_reason, 'end_turn');

  assert.throws(
    () =>
      kiroDriver.parseForegroundOutput({
        stdout: ndjson({
          type: 'runError',
          data: { sessionId: 'sess_1', stage: 'prompt', message: 'Simulated kiro failure' },
        }),
        stderr: '',
        exitCode: 1,
      }),
    /Simulated kiro failure/
  );
  assert.throws(
    () =>
      kiroDriver.parseForegroundOutput({
        stdout: ndjson({
          type: 'runInterrupted',
          data: { sessionId: 'sess_1', status: 'interrupted', stopReason: 'cancelled' },
        }),
        stderr: '',
        exitCode: 130,
      }),
    /interrupted|cancelled/
  );
  assert.throws(
    () => kiroDriver.parseForegroundOutput({ stdout: 'not json', stderr: '', exitCode: 0 }),
    /did not return parseable JSON Lines/
  );
  assert.throws(
    () =>
      kiroDriver.parseForegroundOutput({
        stdout: '',
        stderr: 'Not logged in',
        exitCode: 1,
      }),
    /did not return parseable JSON Lines/
  );
});

test('kiro stream session projects text, tool calls, and terminal state', () => {
  let seenSession = null;
  const session = kiroDriver.createStreamSession({
    onConversation: (id) => {
      seenSession = id;
    },
  });

  assert.equal(session.acceptEvent({ type: 'runStarted', data: { engine: 'v3' } }), false);
  session.acceptEvent({
    type: 'sessionUpdate',
    data: {
      sessionId: 'sess_1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Part 1 ' } },
    },
  });
  assert.equal(seenSession, 'sess_1');
  session.acceptEvent({
    type: 'sessionUpdate',
    data: {
      sessionId: 'sess_1',
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Part 2' } },
    },
  });
  assert.match(session.snapshot().latest_text.text, /Part 1 Part 2/);

  session.acceptEvent({
    type: 'sessionUpdate',
    data: {
      sessionId: 'sess_1',
      update: {
        sessionUpdate: 'tool_call',
        toolCallId: 'call_1',
        title: 'fs_read',
        status: 'in_progress',
        rawInput: { path: 'README.md' },
      },
    },
  });
  session.acceptEvent({
    type: 'sessionUpdate',
    data: {
      sessionId: 'sess_1',
      update: { sessionUpdate: 'tool_call_update', toolCallId: 'call_1', status: 'completed' },
    },
  });
  assert.ok(session.snapshot().recent_activities.length >= 1);

  const terminal = session.acceptEvent({
    type: 'runFinished',
    data: {
      sessionId: 'sess_1',
      status: 'success',
      stopReason: 'end_turn',
      finalText: 'Final answer',
    },
  });
  assert.equal(terminal, true);

  const fin = session.finalize(0);
  assert.equal(fin.streamFailure, null);
  assert.equal(fin.payload.response, 'Final answer');
  assert.equal(fin.payload.conversation_id, 'sess_1');
  assert.equal(fin.native.status, 'success');
});

test('kiro stream session surfaces runError and non-zero exits', () => {
  const errSession = kiroDriver.createStreamSession();
  errSession.acceptEvent({
    type: 'runError',
    data: { sessionId: 'sess_2', stage: 'auth', message: 'Not logged in' },
  });
  assert.match(errSession.finalize(1).streamFailure, /Not logged in/);

  const crashSession = kiroDriver.createStreamSession();
  crashSession.writeStderr('Not logged in. Run `kiro-cli login`.');
  const crashed = crashSession.finalize(1);
  assert.match(crashed.streamFailure, /Not logged in/);
  assert.equal(crashed.payload, null);
});

test('kiro zero-token CLI contract checker validates the fake harness', () => {
  const res = checkTargetCliContract('kiro', FAKE_KIRO);
  assert.equal(res.ok, true, JSON.stringify(res));
  assert.ok(res.verified_flags >= 14);
});

test('kiro end-to-end ask and detached send/wait through fake CLI', () => {
  const repo = makeTempGitRepo();
  try {
    const ask = runAcw(['ask', '--to', 'kiro', '--prompt', 'hello kiro'], { cwd: repo });
    assert.equal(ask.code, 0, `ask stderr=${ask.stderr}\nstdout=${ask.stdout}`);
    assert.match(ask.stdout, /kiro_session=sess_/);
    assert.match(ask.stdout, /model=auto/);
    assert.match(ask.stdout, /trust=fs_read/);
    assert.match(ask.stdout, /hello kiro/);

    const send = runAcw(
      ['send', '--to', 'kiro', '--prompt', 'do work', '--wait', '--timeout', '30s'],
      { cwd: repo }
    );
    assert.equal(send.code, 0, `send stderr=${send.stderr}\nstdout=${send.stdout}`);
    assert.match(send.stderr, /\[acw\] job kiro-/);
    assert.match(send.stdout, /status=done/);
    assert.match(send.stdout, /do work/);
  } finally {
    rmTree(repo);
    rmTree(`${repo}-kiro-cfg`);
  }
});
