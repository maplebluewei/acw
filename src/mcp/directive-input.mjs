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

// A count spoken immediately before a token (`并行三个/acw-agy`, `两个 /acw-kiro`,
// `一个 /acw-cursor`) expands that single token into that many parallel steps.
// This lets users say "use three agy in parallel over three files" without repeating
// the slash token three times.
const COUNT_WORD_MAP = Object.freeze({
  一: 1,
  二: 2,
  两: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
});
const COUNT_BEFORE_TOKEN_RE =
  /(?:并行|同时|并发|一起|parallel|concurrent(?:ly)?)?\s*([一二两三四五六七八九十]|\d{1,2})\s*个?\s*$/iu;
const HANDOFF_RE =
  /[,，。;；]?\s*(?:然后|接着|随后|接下来|之后|最后|再)\s*(?:将|把)?[^,，。;；]{0,60}?(?:交给|传给|交由|转给)\s*(?:并行|同时|并发)?\s*[一二两三四五六七八九十\d]*\s*个?\s*$/iu;
const LIST_ITEM_RE =
  /(?:\/[\w./-]+\.[\w]+|[\w.-]+\.[\w]{1,6})(?:\s*[,，、]\s*(?:\/[\w./-]+\.[\w]+|[\w.-]+\.[\w]{1,6}))+/u;

function parseCountWord(raw) {
  const token = String(raw || '').trim();
  if (/^\d{1,2}$/u.test(token)) {
    const n = Number.parseInt(token, 10);
    return n >= 1 && n <= 20 ? n : 1;
  }
  if (COUNT_WORD_MAP[token]) return COUNT_WORD_MAP[token];
  const teen = /^十([一二三四五六七八九])$/u.exec(token);
  if (teen) return 10 + COUNT_WORD_MAP[teen[1]];
  const decade = /^([二两三四五六七八九])十(?:([一二三四五六七八九]))?$/u.exec(token);
  if (decade) return COUNT_WORD_MAP[decade[1]] * 10 + (decade[2] ? COUNT_WORD_MAP[decade[2]] : 0);
  return 1;
}

function countBeforeToken(raw, index) {
  const before = raw.slice(Math.max(0, index - 32), index);
  const match = COUNT_BEFORE_TOKEN_RE.exec(before);
  return match ? parseCountWord(match[1]) : 1;
}

function stripHandoffTail(text) {
  const source = String(text || '');
  const match = HANDOFF_RE.exec(source);
  if (!match) return source;
  return source.slice(0, match.index);
}

function extractListItems(text) {
  const match = LIST_ITEM_RE.exec(String(text || ''));
  if (!match) return [];
  return match[0]
    .split(/\s*[,，、]\s*/u)
    .map((item) => item.trim())
    .filter(Boolean);
}

function expandCountedSteps(steps, raw, matches) {
  const expanded = [];
  steps.forEach((step, index) => {
    const count = countBeforeToken(raw, matches[index].index);
    if (count <= 1) {
      expanded.push(step);
      return;
    }
    const items = extractListItems(step.task);
    for (let ordinal = 0; ordinal < count; ordinal += 1) {
      const focus = items.length === count ? items[ordinal] : null;
      // Only file focus belongs in the task text. Parallel execution is already
      // announced by the runner from `step.parallel`; repeating it here would
      // pollute the agent-facing prompt with bookkeeping metadata.
      const suffix = focus
        ? `\n本步骤具体目标：仅处理 \`${focus}\`，不要处理列表里的其他文件。`
        : '';
      expanded.push({
        ...step,
        task: `${step.task}${suffix}`,
        focus,
        ordinal: ordinal + 1,
        count,
        parallel: true,
      });
    }
  });
  return expanded;
}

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

const MODEL_FLAG_RE = /(?:^|\s)--model(?:\s+|=)("[^"]+"|'[^']+'|[^\s]+)/iu;
const EFFORT_FLAG_RE = /(?:^|\s)--effort(?:\s+|=)("[^"]+"|'[^']+'|[^\s]+)/iu;
const MODEL_SPEC_RE = /^\s*[/:]([A-Za-z0-9][A-Za-z0-9._:/+\-[\]]*)/u;
// No `g` flag: exec() must always start at 0, otherwise a prior parse leaves
// lastIndex behind and a later step's model is sliced from the middle.
const MODEL_PHRASE_RE = /(?:使用|用|的)?\s*([A-Za-z0-9][A-Za-z0-9._:/+\-[\]]*)\s*模型/iu;

function cleanOption(value) {
  return String(value || '')
    .trim()
    .replace(/^["']|["']$/gu, '')
    .trim();
}

function extractStepOptions(raw) {
  let text = String(raw || '');
  const options = { model: null, effort: null };

  const take = (regex, key) => {
    const match = regex.exec(text);
    if (!match) return;
    const value = cleanOption(match[1]);
    if (value) options[key] = value;
    text = `${text.slice(0, match.index)} ${text.slice(match.index + match[0].length)}`;
  };

  take(MODEL_FLAG_RE, 'model');
  take(EFFORT_FLAG_RE, 'effort');
  if (!options.model) {
    const spec = MODEL_SPEC_RE.exec(text);
    if (spec) {
      options.model = cleanOption(spec[1]);
      text = text.slice(spec[0].length);
    }
  }
  if (!options.model) {
    const phrase = MODEL_PHRASE_RE.exec(text);
    if (phrase) {
      options.model = cleanOption(phrase[1]);
      text = text.replace(phrase[0], ' ');
    }
  }
  return { text, ...options };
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
function stepStageFlags(step, batch, mode) {
  const task = String(step?.task || '');
  // Explicit `parallel` from count expansion wins over a stray serial word that
  // may still live in a copied handoff sentence.
  const parallel = step.parallel === true || PARALLEL_RE.test(task);
  const serial = step.serial === true || (!step.parallel && SERIAL_RE.test(task));
  const synthesis = SYNTHESIS_RE.test(task);
  const targetChanged = mode === 'parallel' && batch.length && batch[0].target !== step.target;
  // Count-expanded siblings carry `parallel: true` and must stay in ONE stage even
  // when the first sibling arrived through a serial-looking transition.
  const expandedSibling =
    parallel && batch.length && batch[0].parallel === true && batch[0].target === step.target;
  return { parallel, serial, synthesis, targetChanged, expandedSibling };
}

export function buildDirectiveStages(steps) {
  const input = Array.isArray(steps) ? steps : [];
  const stages = [];
  let batch = [];
  let mode = 'serial';
  let index = 0;

  const flush = () => {
    if (!batch.length) return;
    const isParallel = mode === 'parallel' && batch.length > 1;
    stages.push({
      index: index + 1,
      kind: isParallel ? 'parallel' : 'serial',
      groupId: isParallel ? `directive-stage-${index + 1}` : null,
      steps: batch.map((step, stepIndex) => ({ ...step, order: stepIndex + 1 })),
    });
    index += 1;
    batch = [];
  };

  const closeAndStart = (step, nextMode) => {
    flush();
    mode = nextMode;
    batch = [step];
  };

  for (const step of input) {
    const flags = stepStageFlags(step, batch, mode);
    if ((flags.serial || flags.synthesis || flags.targetChanged) && !flags.expandedSibling) {
      closeAndStart(step, 'serial');
    } else if (flags.parallel) {
      if (flags.expandedSibling || (mode === 'parallel' && batch.length)) {
        batch.push(step);
        mode = 'parallel';
      } else {
        closeAndStart(step, 'parallel');
      }
    } else if (batch.length && mode === 'parallel') {
      batch.push(step);
    } else {
      closeAndStart(step, 'serial');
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
    // A sentence like "…然后把结果交给并行两个 /acw-kiro" belongs to the NEXT
    // step's coordination, not to this step's task. Strip it so it neither
    // pollutes the prompt nor makes the stage look serial.
    const ownText = stripHandoffTail(slice);
    const parsedOptions = extractStepOptions(ownText);
    const task = cleanTask(parsedOptions.text) || DEFAULT_STEP_TASK;
    const target = match[1].toLowerCase();
    return {
      target,
      task,
      token: `/acw-${target}`,
      readonly: allReadonly || READONLY_RE.test(ownText),
      model: parsedOptions.model,
      effort: parsedOptions.effort,
    };
  });

  const expanded = expandCountedSteps(steps, raw, matches);
  const stages = buildDirectiveStages(expanded);
  return {
    raw,
    preamble,
    readonly: expanded.every((step) => step.readonly),
    steps: expanded,
    stages,
    parallel: stages.some((stage) => stage.kind === 'parallel'),
    chain: expanded.map((step) => step.target).join(' → '),
    label: `directive: ${expanded.map((step) => step.target).join('→')}`,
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
