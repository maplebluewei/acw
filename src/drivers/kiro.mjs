import { createActivityTracker, excerpt } from '../observation.mjs';
import { BUILTIN_CONFIG, loadEffectiveConfig } from '../targets.mjs';

// Kiro CLI 3.x headless contract (https://kiro.dev/docs/cli/headless):
//   kiro-cli chat --v3 --no-interactive --output-format=stream-json --wrap=never [flags]
// The prompt travels over stdin; stdout carries `{type, data}` JSON Lines that
// wrap ACP session/update events:
//   runStarted | sessionUpdate | runFinished | runInterrupted | runError
// `--resume-id` resumes an explicit session (unlike `--resume`, which picks the
// newest one). `--trust-workspace` is required because a non-interactive V3 run
// otherwise stops at the "Trust this workspace?" prompt.
const INHERIT_MODEL_INPUTS = new Set(['inherit', 'auto', 'default']);
const VALID_EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const INHERIT_EFFORT_INPUTS = new Set(['', 'inherit', 'auto', 'default']);

// Kiro has no `--mode ask`-style read-only switch. The closest boundary is
// `--trust-tools` with only read/introspection tools: any other tool call is
// denied in non-interactive mode instead of waiting for approval.
const READONLY_TOOLS = 'fs_read,grep,glob,code,introspect';
const STRICT_READONLY_TOOLS = 'fs_read';
const RESTRICTED_WRITE_TOOLS = 'fs_read,fs_write';

const TERMINAL_EVENT_TYPES = new Set(['runFinished', 'runInterrupted', 'runError']);

function normalizeKiroEffort(effort) {
  if (effort == null) return null;
  const value = String(effort).trim().toLowerCase();
  if (INHERIT_EFFORT_INPUTS.has(value)) return null;
  if (VALID_EFFORTS.has(value)) return value;
  throw new Error(
    `invalid --effort "${effort}" for kiro (expected low|medium|high|xhigh|max or inherit)`
  );
}

function pickKiroDefaults(defaults, kind) {
  const sendModel = defaults.model || defaults.sendModel || 'inherit';
  const sendEffort = defaults.effort || defaults.sendEffort || 'inherit';
  if (kind === 'ask') {
    return {
      model: defaults.askModel || sendModel,
      effort: defaults.askEffort || sendEffort,
    };
  }
  return { model: sendModel, effort: sendEffort };
}

function resolveKiroModel(rawModel, mappings) {
  if (INHERIT_MODEL_INPUTS.has(String(rawModel).toLowerCase())) return null;
  return Object.hasOwn(mappings, rawModel) ? mappings[rawModel] : rawModel;
}

export function resolveKiroModelAndEffort({ kind = 'send', model, effort, config } = {}) {
  const effective = config || loadEffectiveConfig().config;
  const defaults = { ...BUILTIN_CONFIG.defaults.kiro, ...(effective?.defaults?.kiro || {}) };
  const mappings = { ...BUILTIN_CONFIG.mappings.kiro, ...(effective?.mappings?.kiro || {}) };
  const base = pickKiroDefaults(defaults, kind);
  return {
    model: resolveKiroModel(model || base.model, mappings),
    effort: normalizeKiroEffort(effort || base.effort),
  };
}

function buildKiroPermissionFlags({ readonly, permissions }) {
  const restricted = permissions === 'restricted';
  if (readonly) {
    return [`--trust-tools=${restricted ? STRICT_READONLY_TOOLS : READONLY_TOOLS}`];
  }
  // Kiro 3.9 has no OS-sandbox flag on `chat`; `restricted` degrades to a
  // narrower tool-trust set instead of `--trust-all-tools`.
  if (restricted) return [`--trust-tools=${RESTRICTED_WRITE_TOOLS}`];
  return ['--trust-all-tools'];
}

function parseKiroJsonLines(stdout) {
  const events = [];
  for (const line of String(stdout || '').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === 'object') events.push(parsed);
    } catch {}
  }
  return events;
}

function asObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function extractAcpText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map(extractAcpText).join('');
  const obj = asObject(content);
  if (typeof obj.text === 'string') return obj.text;
  return '';
}

function kiroErrorText(data, fallback = 'Kiro CLI run failed.') {
  const obj = asObject(data);
  const parts = [];
  if (typeof obj.message === 'string' && obj.message.trim()) parts.push(obj.message.trim());
  if (typeof obj.stage === 'string' && obj.stage.trim()) parts.push(`stage=${obj.stage.trim()}`);
  if (typeof obj.errorType === 'string' && obj.errorType) {
    parts.push(`errorType=${obj.errorType}`);
  }
  return parts.join(' · ') || fallback;
}

function findKiroSessionId(events) {
  for (const event of [...events].reverse()) {
    const data = asObject(event?.data);
    if (typeof data.sessionId === 'string' && data.sessionId) return data.sessionId;
  }
  return null;
}

function collectKiroFinalText(events) {
  let text = '';
  for (const event of events) {
    if (event?.type !== 'sessionUpdate') continue;
    const update = asObject(asObject(event.data).update);
    if (update.sessionUpdate === 'agent_message_chunk') text += extractAcpText(update.content);
  }
  return text;
}

function formatKiroNative(terminal, exitCode, extra = {}) {
  const data = asObject(asObject(terminal).data);
  return {
    target: 'kiro',
    exit_code: exitCode,
    engine: 'v3',
    ...(typeof data.status === 'string' ? { status: excerpt(data.status, 128).text } : {}),
    ...(typeof data.stopReason === 'string'
      ? { stop_reason: excerpt(data.stopReason, 128).text }
      : {}),
    ...(typeof data.stage === 'string' ? { stage: excerpt(data.stage, 128).text } : {}),
    ...extra,
  };
}

function projectKiroUpdate(update, state) {
  const obj = asObject(update);
  const kind = obj.sessionUpdate;
  if (kind === 'agent_message_chunk') {
    const text = extractAcpText(obj.content);
    if (!text) return;
    state.accumulatedText += text;
    state.tracker.updateText({
      key: `${state.sessionId || 'kiro'}:text`,
      text,
      delta: true,
    });
    return;
  }
  if (kind === 'tool_call' || kind === 'tool_call_update') {
    const rawStatus = String(obj.status || '').toLowerCase();
    const status = ['completed', 'success', 'done'].includes(rawStatus)
      ? 'done'
      : ['failed', 'error', 'cancelled', 'denied'].includes(rawStatus)
        ? 'error'
        : 'running';
    state.tracker.upsertActivity({
      key: obj.toolCallId || `kiro-tool-${++state.toolSeq}`,
      tool: obj.title || obj.kind || 'tool',
      status,
      input: obj.rawInput,
      output: obj.rawOutput,
    });
    return;
  }
  if (kind === 'session_info_update') {
    const kiro = asObject(asObject(obj._meta).kiro);
    if (kiro.kind !== 'turn_completion') return;
    if (typeof kiro.elapsedTime === 'number') state.elapsedMs = kiro.elapsedTime;
    if (Array.isArray(kiro.promptTurnSummaries)) {
      state.usage = { credits: kiro.promptTurnSummaries };
    }
  }
}

function finalizeKiroStream(state, exitCode) {
  const terminal = state.terminal;
  const data = asObject(asObject(terminal).data);
  const native = formatKiroNative(terminal, exitCode, {
    ...(typeof state.elapsedMs === 'number' ? { elapsed_ms: state.elapsedMs } : {}),
    ...(state.streamError ? { stream_error: excerpt(state.streamError, 512).text } : {}),
  });
  if (state.streamError) return { payload: null, streamFailure: state.streamError, native };
  const nonZero = exitCode !== null && exitCode !== undefined && exitCode !== 0;
  const stderrDetail = state.stderr.trim();
  if (!terminal) {
    if (!nonZero) return { payload: null, streamFailure: null, native };
    const msg = stderrDetail
      ? `Kiro CLI exited with code ${exitCode}: ${excerpt(stderrDetail, 512).text}`
      : `Kiro CLI exited with code ${exitCode} before emitting a terminal event.`;
    return {
      payload: null,
      streamFailure: msg,
      native: formatKiroNative(null, exitCode, { stream_error: excerpt(msg, 512).text }),
    };
  }
  if (nonZero) {
    const detail = kiroErrorText(data, '');
    const msg =
      detail || stderrDetail
        ? `Kiro CLI exited with code ${exitCode}: ${excerpt(detail || stderrDetail, 512).text}`
        : `Kiro CLI exited with code ${exitCode} after a terminal event.`;
    return {
      payload: null,
      streamFailure: msg,
      native: formatKiroNative(terminal, exitCode, { stream_error: excerpt(msg, 512).text }),
    };
  }
  return {
    payload: {
      response: state.finalResponse ?? state.accumulatedText,
      conversation_id: state.sessionId,
      usage: state.usage || null,
    },
    streamFailure: null,
    native,
  };
}

function kiroFailure(message, terminal, exitCode) {
  throw Object.assign(new Error(message), {
    native: formatKiroNative(terminal, exitCode, {
      stream_error: excerpt(message, 512).text,
    }),
  });
}

/** Throws on runError, interrupts, non-success status, or a non-zero exit. */
function assertKiroRunOk({ terminal, data, exitCode, stderr }) {
  if (terminal?.type === 'runError') {
    kiroFailure(
      kiroErrorText(data, (stderr || '').trim() || 'Kiro CLI run failed.'),
      terminal,
      exitCode
    );
  }
  const interrupted =
    terminal?.type === 'runInterrupted' ||
    (terminal?.type === 'runFinished' && data.status && data.status !== 'success');
  if (interrupted) {
    const status = data.status || 'interrupted';
    const suffix = data.stopReason ? ` (stopReason ${data.stopReason})` : '';
    kiroFailure(
      kiroErrorText(data, `Kiro CLI run ended with status ${status}${suffix}.`),
      terminal,
      exitCode
    );
  }
  if (exitCode !== 0) {
    kiroFailure(
      (stderr || '').trim() || `Kiro CLI exited with code ${exitCode} without a terminal event.`,
      terminal || null,
      exitCode
    );
  }
}

export const kiroDriver = {
  id: 'kiro',
  displayName: 'Kiro CLI',
  installHint:
    'Kiro CLI (`kiro-cli`) was not found. Install with ' +
    '`curl -fsSL https://cli.kiro.dev/install | bash` (or `brew install kiro-cli`), ' +
    'then run `kiro-cli login` and verify with `kiro-cli --version`.',

  humanResumeCommand(conversationId) {
    return conversationId ? `kiro-cli chat --resume-id ${conversationId}` : null;
  },

  resolveConfig({ kind = 'send', model, effort, config } = {}) {
    return resolveKiroModelAndEffort({ kind, model, effort, config });
  },

  buildInvocation({
    kind = 'send',
    prompt,
    model,
    effort = null,
    workspace,
    readonly = false,
    permissions = 'unrestricted',
    conversationId = null,
  }) {
    const effectiveReadonly = kind === 'ask' || Boolean(readonly);
    const permFlags = buildKiroPermissionFlags({
      readonly: effectiveReadonly,
      permissions,
    });
    const modelFlags = model ? [`--model=${model}`] : [];
    const effortFlags = effort ? [`--effort=${effort}`] : [];
    const resumeFlags = kind !== 'ask' && conversationId ? [`--resume-id=${conversationId}`] : [];
    const args = [
      'chat',
      '--v3',
      '--no-interactive',
      '--output-format=stream-json',
      '--wrap=never',
      '--trust-workspace',
      ...permFlags,
      ...modelFlags,
      ...effortFlags,
      ...resumeFlags,
    ];
    return { args, stdinText: prompt, cwd: workspace };
  },

  parseForegroundOutput({ stdout, stderr, exitCode }) {
    const events = parseKiroJsonLines(stdout);
    if (!events.length) {
      const detail = (stderr || stdout || '').trim();
      throw Object.assign(
        new Error(`kiro ask did not return parseable JSON Lines (exit ${exitCode}): ${detail}`),
        { native: formatKiroNative(null, exitCode, null) }
      );
    }
    const terminal = [...events].reverse().find((e) => TERMINAL_EVENT_TYPES.has(e?.type));
    const data = asObject(asObject(terminal).data);
    const sessionId = findKiroSessionId(events);
    const native = formatKiroNative(terminal || null, exitCode, null);
    assertKiroRunOk({ terminal, data, exitCode, stderr });
    const response =
      typeof data.finalText === 'string' && data.finalText
        ? data.finalText
        : collectKiroFinalText(events);
    return {
      response,
      conversationId: sessionId,
      usage: null,
      native,
    };
  },

  createStreamSession({ onConversation = () => {} } = {}) {
    const tracker = createActivityTracker();
    const state = {
      tracker,
      toolSeq: 0,
      sessionId: null,
      accumulatedText: '',
      finalResponse: null,
      terminal: null,
      streamError: null,
      stderr: '',
      usage: null,
      elapsedMs: null,
    };

    const captureSession = (candidate) => {
      if (
        typeof candidate === 'string' &&
        candidate &&
        candidate.length <= 256 &&
        candidate !== state.sessionId
      ) {
        state.sessionId = candidate;
        onConversation(candidate);
      }
    };

    return {
      warn: tracker.warn,
      snapshot: tracker.snapshot,
      writeStderr(chunk) {
        const text = Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk || '');
        state.stderr = excerpt(state.stderr + text, 4096, true).text;
      },
      acceptEvent(event) {
        tracker.touch();
        const type = event?.type;
        const data = asObject(event?.data);
        captureSession(data.sessionId);
        if (type === 'sessionUpdate') {
          projectKiroUpdate(data.update || data, state);
          return false;
        }
        if (type === 'runStarted') return false;
        if (TERMINAL_EVENT_TYPES.has(type)) {
          state.terminal = event;
          if (type === 'runError') {
            state.streamError = kiroErrorText(data);
          } else if (type === 'runInterrupted') {
            state.streamError = kiroErrorText(
              data,
              `Kiro CLI run interrupted (status ${data.status || 'unknown'}).`
            );
          } else if (data.status && data.status !== 'success') {
            state.streamError = kiroErrorText(
              data,
              `Kiro CLI run ended with status ${data.status}.`
            );
          } else if (typeof data.finalText === 'string' && data.finalText) {
            state.finalResponse = data.finalText;
            tracker.updateText({
              key: `${state.sessionId || 'kiro'}:final`,
              text: data.finalText,
              status: 'done',
            });
          }
          return true;
        }
        return false;
      },
      finalize(exitCode) {
        return finalizeKiroStream(state, exitCode);
      },
    };
  },
};
