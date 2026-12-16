// Lightweight directive-chain parser for the `acw_swarm` MCP tool.
//
// This module lives in `src/mcp/` on purpose. The marketplace/plugin installers
// (`copyMarketplaceMcpFiles()` in installer.mjs) flat-copy only `src/mcp/*.mjs`
// into `<plugin>/mcp/`, so anything the stdio MCP server imports must resolve to
// a sibling file. Importing `../flow/directive.mjs` here makes the plugin's MCP
// server die at startup with ERR_MODULE_NOT_FOUND — which surfaces to hosts as an
// `initialize` timeout and takes every acw_* tool offline.
//
// Keep this file dependency-free and side-effect free: no drivers, no flow runtime,
// no stdin listeners. `src/flow/directive.mjs` re-exports these helpers and adds the
// runner (which lazily imports the flow runtime inside the detached worker only).

export const DIRECTIVE_TARGETS = Object.freeze([
  'agy',
  'codex',
  'claude',
  'dsh',
  'grok',
  'cursor',
  'kiro',
]);

// Reserved `flow` specifiers that mean "build the workflow from the /acw-* directives in
// the prompt" instead of resolving a `.mjs` file.
export const DIRECTIVE_ALIASES = Object.freeze([
  'directive',
  'inline',
  'auto',
  'chain',
  'pipeline',
]);

const IGNORED_TOKENS = new Set(['swarm', 'flow', 'jobs']);
const LEAD_NOISE_RE =
  /^(?:使用|用|请|帮我|依次|按顺序|按|走|再|然后|接着|并(?!行|且)|以及|最后|先|接下来|之后|随后|finally|then|next|and)\s*/iu;
const TAIL_NOISE_RE =
  /(?:然后|接着|再|并|以及|最后|接下来|之后|随后|finally|then|next|and)\s*[,，;；、]?\s*$/iu;
const EDGE_PUNCT_RE = /^[\s,，;；、:：。.!！\-—>》]+|[\s,，;；、:：。.!！\-—>》]+$/gu;
const READONLY_RE = /(?:只读|仅读|不要修改|不修改|仅分析|read-?only|review only)/iu;
const PARALLEL_RE = /(?:并行|同时|并发|一起|parallel|concurrent(?:ly)?)/iu;
const SERIAL_RE =
  /(?:串行|依次|顺序|然后|接着|随后|最后|之后|serial|sequential(?:ly)?|then|next|finally)/iu;
const SYNTHESIS_RE =
  /(?:^汇总|^综合|^总结|^合并|^归纳|^整理|^给出最终|^得出|synthesi[sz]e|summari[sz]e|consolidat)/iu;
const DEFAULT_STEP_TASK = '承接前序步骤的结果继续执行本阶段工作，并给出清晰的结论。';

export function isDirectiveAlias(specifier) {
  return DIRECTIVE_ALIASES.includes(
    String(specifier || '')
      .trim()
      .toLowerCase()
  );
}

function tokenRegex() {
  // `/acw-codex`, `/acw:codex`, `$acw:codex`, `acw-codex`. The leading lookbehind is
  // zero-width so two adjacent directives never swallow each other's boundary, and the
  // captured target is ASCII-only so a CJK task glued onto the token (e.g.
  // `/acw-codex审查代码`) stays intact.
  return /(?<![a-zA-Z0-9_-])(?:\/acw[-:]|\$acw:|acw[-:])([a-z][a-z0-9_-]*)/giu;
}

function cleanTask(raw) {
  let text = String(raw || '').replace(EDGE_PUNCT_RE, '');
  for (let i = 0; i < 3; i += 1) {
    const next = text.replace(LEAD_NOISE_RE, '').replace(TAIL_NOISE_RE, '');
    if (next === text) break;
    text = next.replace(EDGE_PUNCT_RE, '');
  }
  return text.trim();
}

function cleanPreamble(raw) {
  // Some hosts forward the whole slash invocation (e.g. `/acw-swarm 使用 /acw-codex...`)
  // instead of just `$ARGUMENTS`; strip the command marker so it never becomes task text.
  return cleanTask(String(raw || '').replace(/(?:\/acw[-:]|\$acw:|acw[-:])(?:swarm|flow)/giu, ''));
}

/** Lightweight check used by the MCP layer before delegating to the CLI. */
export function looksLikeDirective(text, validTargets = DIRECTIVE_TARGETS) {
  const source = String(text || '');
  if (!source.trim()) return false;
  const valid = new Set(validTargets);
  for (const match of source.matchAll(tokenRegex())) {
    const target = match[1].toLowerCase();
    if (valid.has(target) && !IGNORED_TOKENS.has(target)) return true;
  }
  return false;
}

/**
 * Parse a directive string into an ordered pipeline plan, or return `null` when the
 * text contains no usable `/acw-<target>` token (so named flows keep working).
 */
/**
 * Group parsed steps into execution stages. A step carrying a parallel keyword
 * (`并行`/`同时`/`parallel`) joins neighbours with the same target until a serial
 * keyword (`串行`/`然后`/`then`...) or a different target closes the batch. A
 * batch with one step is just a serial stage, so old chains behave unchanged.
 */
export function buildDirectiveStages(steps) {
  const input = Array.isArray(steps) ? steps : [];
  const stages = [];
  let batch = [];
  let mode = 'serial';
  let index = 0;

  const flush = () => {
    if (!batch.length) return;
    stages.push({
      index: index + 1,
      kind: mode === 'parallel' && batch.length > 1 ? 'parallel' : 'serial',
      groupId: mode === 'parallel' && batch.length > 1 ? `directive-stage-${index + 1}` : null,
      steps: batch.map((step, stepIndex) => ({ ...step, order: stepIndex + 1 })),
    });
    index += 1;
    batch = [];
  };

  for (const step of input) {
    const task = String(step?.task || '');
    const parallel = PARALLEL_RE.test(task);
    const serial = SERIAL_RE.test(task);
    const synthesis = SYNTHESIS_RE.test(task);
    const targetChanged = mode === 'parallel' && batch.length && batch[0].target !== step.target;
    if (serial || synthesis || targetChanged) {
      flush();
      mode = 'serial';
      batch = [step];
    } else if (parallel) {
      if (mode === 'parallel' && batch.length) {
        batch.push(step);
      } else {
        flush();
        mode = 'parallel';
        batch = [step];
      }
    } else if (batch.length && mode === 'parallel') {
      batch.push(step);
    } else {
      if (batch.length) flush();
      mode = 'serial';
      batch = [step];
    }
  }
  flush();
  return stages;
}

export function parseDirective(text, validTargets = DIRECTIVE_TARGETS) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const valid = new Set(validTargets);
  const matches = [...raw.matchAll(tokenRegex())].filter((match) => {
    const target = match[1].toLowerCase();
    return valid.has(target) && !IGNORED_TOKENS.has(target);
  });
  if (matches.length === 0) return null;

  const preambleRaw = raw.slice(0, matches[0].index);
  const preamble = cleanPreamble(preambleRaw);
  // A read-only qualifier in the preamble applies to the whole pipeline; one inside a
  // step's own text scopes to that step only (e.g. `/acw-cursor 只读复查`).
  const allReadonly = READONLY_RE.test(preambleRaw);
  const steps = matches.map((match, index) => {
    const tokenEnd = match.index + match[0].length;
    const nextStart = index + 1 < matches.length ? matches[index + 1].index : raw.length;
    const slice = raw.slice(tokenEnd, nextStart);
    const task = cleanTask(slice) || DEFAULT_STEP_TASK;
    const target = match[1].toLowerCase();
    return {
      target,
      task,
      token: `/acw-${target}`,
      readonly: allReadonly || READONLY_RE.test(slice),
    };
  });

  const stages = buildDirectiveStages(steps);
  return {
    raw,
    preamble,
    readonly: steps.every((step) => step.readonly),
    steps,
    stages,
    parallel: stages.some((stage) => stage.kind === 'parallel'),
    chain: steps.map((step) => step.target).join(' → '),
    label: `directive: ${steps.map((step) => step.target).join('→')}`,
  };
}

/**
 * Decide whether an `acw_swarm`/`acw flow` request is a directive workflow.
 *
 * - `flow` omitted or a reserved alias (`directive`/`auto`/`inline`/`chain`/`pipeline`)
 *   -> parse the prompt.
 * - `flow` itself carries `/acw-*` tokens -> parse flow (+ prompt as trailing context).
 * - Any other `flow` value is a named `.mjs` flow and is never hijacked, even if the
 *   prompt happens to mention `/acw-codex` in prose.
 */
export function resolveDirectiveInput(flowSpecifier, promptText) {
  const flow = String(flowSpecifier || '').trim();
  const prompt = String(promptText || '').trim();
  if (!flow || isDirectiveAlias(flow)) {
    return looksLikeDirective(prompt) ? { text: prompt, source: 'prompt' } : null;
  }
  if (looksLikeDirective(flow)) {
    return { text: prompt ? `${flow} ${prompt}` : flow, source: 'flow' };
  }
  return null;
}

export function buildDirectiveChainLabel(plan) {
  return plan?.label || 'directive';
}
