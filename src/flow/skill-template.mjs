import { BUILTIN_CONFIG } from '../config.mjs';
import { cliCommandPrefix, ACW_BIN_PATH } from '../installer-templates.mjs';

// The shipped flow examples delegate to Cursor Agent CLI (`cursor`), which has no model
// aliases or `--effort` flag and simply inherits the account's default model.
const CODEX_SOL_MODEL = BUILTIN_CONFIG.mappings.codex.sol || BUILTIN_CONFIG.defaults.codex.model;
const CLAUDE_SONNET_MODEL = BUILTIN_CONFIG.mappings.claude.sonnet || 'sonnet';
const GROK_BUILD_MODEL = BUILTIN_CONFIG.mappings.grok?.build || 'grok-4.7';

const FLOW_EXAMPLE_SNIPPET = [
  '```js',
  "import { agent, refine } from 'acw/flow';",
  "import devPrompt from './dev.md'; // colocated .md/.txt prompts import directly as strings",
  '',
  '// Prefer globally unique `<harness>/<exact-model-id>` identifiers for version determinism:',
  '// `cursor` has no model aliases or `--effort` flag; it inherits the account default.',
  "const coderAgent = agent('cursor', {",
  "  instructions: 'Follow AGENTS.md and run targeted checks before finishing.',",
  '});',
  `const codeReviewer = agent('codex/${CODEX_SOL_MODEL}', { effort: 'high', readonly: true });`,
  "const diffSimplifier = agent('cursor', { readonly: true });",
  '',
  'export default async ({ prompt: issuePrompt, cwd, trace }) => {',
  '  let coderSession = await coderAgent.run(`${devPrompt}\\n\\n${issuePrompt}`, {',
  "    stage: 'dev',",
  '  });',
  '  const unresolvedReviewNotes = [];',
  '',
  '  coderSession = await refine(coderSession, {',
  '    evaluator: codeReviewer,',
  "    criteria: 'Follow REVIEW.md.',",
  '    maxRounds: 2,',
  "    stage: 'review',",
  '  });',
  '  if (coderSession.blocked) return coderSession; // halt only on true P0 blockers',
  '  if (!coderSession.passed) {',
  '    unresolvedReviewNotes.push(',
  '      `Review note: ${coderSession.feedback || coderSession.summary}`',
  '    );',
  '  }',
  '',
  '  coderSession = await refine(coderSession, {',
  '    evaluator: diffSimplifier,',
  "    criteria: 'Follow SIMPLIFY.md.',",
  '    maxRounds: 1,',
  "    stage: 'simplify',",
  '  });',
  '  if (coderSession.blocked) return coderSession;',
  '  if (!coderSession.passed) {',
  '    unresolvedReviewNotes.push(',
  '      `Simplification note: ${coderSession.feedback || coderSession.summary}`',
  '    );',
  '  }',
  '',
  '  const notesSuffix = unresolvedReviewNotes.length',
  "    ? `\\n\\n## Residual Notes\\n- ${unresolvedReviewNotes.join('\\n- ')}`",
  "    : '';",
  '  const openPrPrompt = `Run verification checks and open the PR.${notesSuffix}`;',
  "  const publishedSession = await coderSession.continue(openPrPrompt, { stage: 'pr' });",
  '  // Best-effort post-step: attach trace.upsertIn(prBody) via JS/gh after `pr` finishes',
  '  return publishedSession;',
  '};',
  '```',
].join('\n');

const CORE_FLOW_PRINCIPLES =
  `## Core Flow Principles\n\n` +
  `1. **Keep \`.mjs\` pure orchestration**: Do not bury giant multi-line prompt string ` +
  `arrays inside \`.mjs\`. Reference repo-native docs via path pointers ` +
  `(\`Follow REVIEW.md\`, \`Follow .agents/skills/...\`) or package flow-specific prompts ` +
  `alongside \`flow.mjs\` in \`.acw/flows/<name>/\` and import them via ` +
  `\`import devPrompt from './dev.md'\` (\`.md\` and \`.txt\` imports resolve to UTF-8 ` +
  `strings natively).\n` +
  `2. **Progressive disclosure over prompt stuffing**: Pass compact L0 pointers/manifests ` +
  `(issue ID, \`baseHead\`, changed/untracked file list, \`diff --stat\`) and let agents ` +
  `fetch diffs and files via commands on demand instead of pasting raw diffs or full ` +
  `manuals.\n` +
  `3. **Closed session pipelines**: Chain \`let coderSession = await coderAgent.run(...); ` +
  `coderSession = await refine(coderSession, ...); ` +
  `return await coderSession.continue(...)\` directly with zero wrapper unwrapping.\n` +
  `4. **Occam's Razor on primitives**: Use plain JS \`await\` / \`if\` / \`Promise.all\` ` +
  `for simple chaining, branching, and fan-out; reach for \`synthesize\`, \`orchestrate\`, ` +
  `or \`refine\` only when blind deliberation, dynamic fan-out, or stateful ` +
  `evaluation-optimization loops add real value.\n` +
  `5. **Progress-first resilience (halt only on true P0 \`blocked\`)**: A workflow ` +
  `should finish and deliver an artifact (PR, branch, report) instead of aborting after ` +
  `hours over minor residual feedback. Reserve early exits strictly for \`session.blocked\` ` +
  `(true P0 blockers: broken invariant, security/data-loss risk, or missing human ` +
  `decision); when \`refine()\` exhausts \`maxRounds\` with non-blocking \`revise\` ` +
  `notes, keep the pipeline moving and surface \`session.feedback || session.summary\` ` +
  `transparently in the final deliverable/PR.\n` +
  `6. **Parallelize orthogonal work and read-only evaluators**: Fan out independent ` +
  `read-only review or verification lenses together (via \`Promise.all\` or \`synthesize\`) ` +
  `and consolidate their findings into a single fix pass rather than chaining separate ` +
  `review-fix loops back to back. Partition parallel writers by core conflict domain ` +
  `rather than strict zero-file overlap—assign a single owner or final merge step for ` +
  `shared hotspot files (locales, registries, route tables, shared headers) instead of ` +
  `serializing otherwise independent work.\n` +
  `7. **Verify locally before external side effects**: Run fast targeted checks during ` +
  `iteration, then complete full gates and isolated interactive/smoke verification ` +
  `*before* preview deployments, PR publication, or external notifications so defects ` +
  `are caught before triggering repeated build-and-deploy cycles.\n` +
  `8. **Keep machine facts out of LLM copy-paste**: Prefer deterministic tool/JS ground ` +
  `truth over asking LLMs to transcribe structured payloads or regex-parsing their ` +
  `prose—\`refine()\` builds L0 git manifests automatically, and post-step telemetry ` +
  `(such as attaching \`trace.toMarkdown()\` / \`trace.upsertIn(body)\` to a PR/MR via ` +
  `\`gh pr edit\`) should run in best-effort JS (\`try/catch\`) *after* the publishing ` +
  `turn finishes so the timeline is complete, verbatim, and never fails delivery.\n` +
  `9. **Self-evident, unabbreviated names in \`.mjs\`**: Since \`.mjs\` has no static type ` +
  `annotations, avoid abbreviations or vague names (\`work\`, \`task\`, \`note\`, \`res\`) ` +
  `in the core loop—name agents by role (\`coderAgent\`, \`codeReviewer\`, ` +
  `\`diffSimplifier\`), resumable handles \`...Session\` (\`coderSession\`), model inputs ` +
  `\`...Prompt\` / \`...Instructions\` (\`issuePrompt\`, \`openPrPrompt\`), and intermediate ` +
  `data by full domain nouns (\`unresolvedReviewNotes\`).\n\n`;

function renderPrimitivesBody() {
  return (
    `## Four Orthogonal Primitives ` +
    `(\`import { agent, synthesize, orchestrate, refine } from 'acw/flow'\`)\n\n` +
    `Mapped directly to Anthropic's effective agent workflow patterns:\n\n` +
    `1. **\`agent('<harness>/<model-id>', options)\` (Chaining / Routing / Parallelism)**: ` +
    `Stateless preset using globally unique \`<harness>/<exact-model-id>\` (e.g. ` +
    `\`codex/${CODEX_SOL_MODEL}\`, \`cursor\`, ` +
    `\`claude/${CLAUDE_SONNET_MODEL}\`, ` +
    `\`dsh/<provider>/<model>\`, \`grok/${GROK_BUILD_MODEL}\`), with optional \`{ effort, ` +
    `readonly, timeout, cwd, ` +
    `instructions, description, schema, role }\`. Compose with plain JS \`await\`, \`if\`, ` +
    `\`Promise.all\`, and \`session.touches(globs)\`. Calling \`await coderAgent.run(prompt, ` +
    `turnOpts?)\` (optionally passing \`{ cwd }\` for worktree-isolated parallelism) returns a ` +
    `resumable \`Session\` (\`{ text, data, resumable, cwd, baseHead, touchedFiles, ` +
    `touches(globs), diff, turnDiff, continue(nextPrompt, turnOpts?) }\`).\n` +
    `2. **\`synthesize(prompt, { agents, synthesizer, stage? })\` ` +
    `(Blind Parallel Analysis & Synthesis)**: Runs \`agents\` independently in parallel under ` +
    `\`readonly: true\`, then synthesizes consensus and trade-offs via \`synthesizer\`.\n` +
    `3. **\`orchestrate(prompt, { lead, workers, isolation?, stage? })\` ` +
    `(Dynamic Orchestrator-Workers)**: Pass \`workers: { explorer: explorerAgent, ` +
    `coder: coderAgent }\` (or \`{ agent, description }\` entries to populate the lead's ` +
    `Worker Selection Table); \`lead\` dynamically spawns \`0..N\` parallel workers via ` +
    `\`acw flow spawn\` and collects batches via \`acw wait <id1> <id2> ...\`, ` +
    `returning \`lead\`'s resumable \`Session\` (\`leadSession\`) so subsequent \`refine()\` ` +
    `or \`.continue()\` talks directly to \`lead\` while retaining access to the worker ` +
    `roster. \`isolation\` (\`"auto"\` default | \`"shared"\` | \`"worktree"\`) is a ` +
    `prompt-level coordination suggestion injected into \`lead\` (not runtime-enforced).\n` +
    `4. **\`refine(session, { evaluator, criteria?, maxRounds = 2, stage? })\` ` +
    `(General \`Session -> Session\` Evaluator-Optimizer)**: Accepts any \`Session\` handle ` +
    `(\`agent.run\`, \`orchestrate\`, or prior \`refine\`) and returns a chainable \`Session\` ` +
    `with \`.passed\`, \`.blocked\`, \`.verdict\` (\`'pass' | 'revise' | 'blocked'\`), ` +
    `\`.rounds\` (fix cycles executed, \`0..=maxRounds\`), \`.summary\`, \`.feedback\`, and ` +
    `\`.evaluations\`. \`evaluator\` accepts an \`agent(...)\` preset (\`readonly: true\`, ` +
    `L0 git workspace pointer with \`baseHead\` and evaluator session reuse via \`.continue()\`) ` +
    `or a JS function \`(session, { round, stage, criteria }) => { pass, summary?, feedback? }\` ` +
    `(e.g. shell checks or \`synthesize()\` panels). Set \`maxRounds: 0\` for one-shot ` +
    `evaluation without rework.\n\n` +
    CORE_FLOW_PRINCIPLES +
    `## Chainable Example (\`.acw/flows/dev/flow.mjs\` + colocated \`./dev.md\`)\n\n` +
    `${FLOW_EXAMPLE_SNIPPET}\n`
  );
}

const FLOW_STORAGE_NOTE =
  'Run saved flows — folder-packaged (`<workspace>/.acw/flows/<name>/flow.mjs` or ' +
  '`~/.acw/flows/<name>/flow.mjs` with colocated `.md` prompts) or single-file ' +
  '(`<name>.mjs`) — or pass an explicit `.mjs` file / flow directory path';

/** Shared docs for inline `/acw-*` chains so generated skills can teach them too. */
function renderDirectiveChainSection(cmd) {
  const chain = '使用 /acw-codex审查代码 /acw-cursor复查代码 /acw-claude给出总结';
  return (
    `## Directive Workflows (no \`.mjs\` needed)\n\n` +
    `Write an ordered chain of \`/acw-<target>\` tokens straight into the request; ` +
    `\`acw_swarm\` builds a pipeline at runtime. Each token starts one step, the text up ` +
    `to the next token is that step's task, every step receives all previous steps' ` +
    `outputs as context, and \`acw_wait\` returns a Markdown report of the whole chain.\n\n` +
    `- **MCP**: \`acw_swarm({ cwd, flow: "directive", prompt: "${chain}" })\` -> ` +
    `\`acw_wait({ cwd, id: "<flow-id>" })\`\n` +
    `- **CLI**: \`${cmd} flow directive --stdin --json\` (full chain on stdin)\n` +
    `- **One-shot CLI**: \`${cmd} flow "使用 /acw-codex审查代码 /acw-cursor复查代码" --json\`\n\n` +
    `\`flow\` can be omitted when the chain is in \`prompt\`, or set to a reserved alias ` +
    `(\`directive\` / \`inline\` / \`auto\` / \`chain\` / \`pipeline\`). Accepted token forms: ` +
    `\`/acw-codex\`, \`/acw:codex\`, \`$acw:codex\`, \`acw-codex\`; Chinese task text may ` +
    `be glued onto a token (\`/acw-codex审查代码\`). Per-step model and effort can be ` +
    `set with \`--model <id>\` / \`--effort <level>\` (also \`/acw-agy/<id>\` or ` +
    `\`<id>模型\`); the flags are removed from the task text and passed to that host's CLI. ` +
    `A \`只读\` / \`read-only\` qualifier in ` +
    `the leading text applies to every step; inside one step's text it scopes to that ` +
    `step only. To run steps concurrently, add \`并行\` / \`同时\` / \`parallel\` to each ` +
    `step in the same batch (e.g. \`/acw-cursor 并行审查A /acw-cursor 并行审查B ` +
    `/acw-kiro 汇总两份结果\`): same-target marked steps form a parallel stage, they ` +
    `share only prior-stage outputs (never each other's), and a \`汇总\` / \`总结\` / ` +
    `\`串行\` keyword or a different target closes the batch. ` +
    `You can also speak a count before ONE token instead of repeating it: ` +
    `\`并行三个/acw-agy 分别review A、B、C\` expands to three parallel agy steps; ` +
    `a comma/顿号-separated file list is assigned one file per step, and the runner ` +
    `tells each expanded step that it runs in parallel. \`两个 /acw-kiro\` / \`一个 /acw-cursor\` ` +
    `(Arabic digits work too) expand the same way, and a \`然后把结果交给…\` handoff ` +
    `is stripped from the previous step's task. Named \`.mjs\` flows ` +
    `are never hijacked, even if their prompt mentions ` +
    `\`/acw-codex\` in prose. Discover it with \`${cmd} flow list --json\` ` +
    `(\`builtins: [{ name: "directive" }]\`).\n\n`
  );
}

export function renderAgyFlowSkill({ acwBin = ACW_BIN_PATH, platform = process.platform } = {}) {
  const cmd = cliCommandPrefix(acwBin);
  const useInlineWait = platform === 'win32';
  const desc =
    'Programmable cross-harness workflows (`acw-swarm`). ' +
    'Orchestrate `agy`, `codex`, `claude`, `dsh`, `grok`, `cursor`, and `kiro` with `agent`, ' +
    '`synthesize`, ' +
    '`orchestrate`, and `refine` primitives out-of-process without bloating host context.';
  const launchSection = useInlineWait
    ? `## Launch & Collect (Windows Single-Command, Zero Polling)\n\n` +
      `- List presets: \`${cmd} flow list\`\n` +
      `- Start & collect in one command (\`WaitMsBeforeAsync: 500\`, then end turn): ` +
      `\`${cmd} flow <name-or-path> --wait --prompt "<prompt>"\` (keeps the flow worker alive ` +
      `inside Antigravity's Windows Job Object and exits with the report + bottleneck footer; ` +
      `never split \`flow\` and \`wait\` across separate \`run_command\` calls on Windows)\n` +
      `- Peek or cancel tree: \`${cmd} observe <flow-id>\` / \`${cmd} cancel <flow-id>\`\n` +
      `- Stage profile & PR diagram: \`${cmd} flow trace [<flow-id>] [--markdown|--json]\`\n\n`
    : `## Launch & Collect (Detached, Zero Polling)\n\n` +
      `- List presets: \`${cmd} flow list\`\n` +
      `- Start detached flow: \`${cmd} flow <name-or-path> --prompt "<prompt>"\` ` +
      `(prints \`Flow flow-xxxx started\`)\n` +
      `- Collect using background \`wait\` (\`WaitMsBeforeAsync: 500\`), then end turn: ` +
      `\`${cmd} wait <flow-id> --timeout 60m\` (or pass \`--wait\` on \`flow\` to submit and ` +
      `wait in one command)\n` +
      `- Peek or cancel tree: \`${cmd} observe <flow-id>\` / ` +
      `\`${cmd} cancel <flow-id>\`\n` +
      `- Stage profile & PR diagram: \`${cmd} flow trace [<flow-id>] [--markdown|--json]\` ` +
      `(every completed flow also appends a bottleneck profile footer automatically)\n\n`;
  return (
    `---\nname: acw-swarm\ndescription: ${desc}\n---\n\n` +
    `# acw-swarm — Cross-Harness Programmable Workflows\n\n` +
    `${FLOW_STORAGE_NOTE} for multi-step orchestration.\n\n` +
    launchSection +
    renderDirectiveChainSection(cmd) +
    renderPrimitivesBody()
  );
}

export function renderCodexFlowSkill({
  acwBin = ACW_BIN_PATH,
  name = 'swarm',
  invocation = '$acw:swarm',
} = {}) {
  const cmd = cliCommandPrefix(acwBin);
  const desc =
    'Programmable cross-harness workflows via AxisCrossWeave (`acw_swarm` MCP ' +
    'or `acw flow` CLI) using `agent`, `synthesize`, `orchestrate`, and `refine` primitives.';
  return (
    `---\nname: ${name}\ndescription: ${desc}\n---\n\n` +
    `# ${invocation} — Cross-Harness Programmable Workflows\n\n` +
    `${FLOW_STORAGE_NOTE} via \`acw_swarm\` (preferred) or CLI:\n\n` +
    `- **MCP**: \`acw_swarm({ cwd, flow: "<name-or-path>", prompt: "<prompt>" })\` -> ` +
    `\`acw_wait({ cwd, id: "<flow-id>", timeout: "30m" })\`\n` +
    `- **CLI fallback**: \`${cmd} flow <name-or-path> --prompt "<prompt>"\` -> ` +
    `\`${cmd} wait <flow-id> --timeout 30m\` (profile: \`${cmd} flow trace [<flow-id>] ` +
    `[--markdown|--json]\`)\n\n` +
    renderDirectiveChainSection(cmd) +
    renderPrimitivesBody()
  );
}

/** Cursor Agent Plugin variant: `/acw-swarm` instead of Codex's `$acw:swarm`. */
export function renderCursorFlowSkill(options = {}) {
  return renderCodexFlowSkill({ ...options, name: 'acw-swarm', invocation: '/acw-swarm' });
}
