import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { listActiveTargetIds } from '../../src/drivers/index.mjs';
import { workspaceStateDir } from '../../src/job-store.mjs';
import { runFlowMcpTool } from '../../src/mcp/flow-tool.mjs';
import { callTool } from '../../src/mcp/tools.mjs';
import {
  DIRECTIVE_ALIASES,
  DIRECTIVE_TARGETS,
  buildDirectiveChainLabel,
  createDirectiveRunner,
  isDirectiveAlias,
  looksLikeDirective,
  parseDirective,
  resolveDirectiveInput,
} from '../../src/flow/directive.mjs';
import {
  renderAgyFlowSkill,
  renderCodexFlowSkill,
  renderCursorFlowSkill,
} from '../../src/flow/skill-template.mjs';
import { resolveJobAttribution } from '../../src/worker-shared.mjs';
import { BIN, FAKE_FLOW_CLI, makeTempGitRepo, rmFlowDir, runFlowAcw } from '../helpers/flow.mjs';

const CHAIN = '使用 /acw-codex审查代码  /acw-cursor复查代码  /acw-claude给出总结';

test('DIRECTIVE_TARGETS mirrors listActiveTargetIds() exactly', () => {
  assert.deepEqual([...DIRECTIVE_TARGETS], listActiveTargetIds());
  assert.ok(DIRECTIVE_TARGETS.includes('cursor'));
  assert.ok(DIRECTIVE_TARGETS.includes('codex'));
  assert.ok(Object.isFrozen(DIRECTIVE_TARGETS));
});

test('directive aliases are reserved, case-insensitive, and do not swallow named flows', () => {
  assert.deepEqual([...DIRECTIVE_ALIASES], ['directive', 'inline', 'auto', 'chain', 'pipeline']);
  for (const alias of DIRECTIVE_ALIASES) assert.equal(isDirectiveAlias(alias), true);
  assert.equal(isDirectiveAlias(' AUTO '), true);
  assert.equal(isDirectiveAlias('review'), false);
  assert.equal(isDirectiveAlias(''), false);
  assert.equal(isDirectiveAlias(null), false);
});

test('parseDirective splits CJK tasks glued onto /acw-* tokens in order', () => {
  const plan = parseDirective(CHAIN);
  assert.equal(plan.chain, 'codex → cursor → claude');
  assert.deepEqual(
    plan.steps.map((step) => step.target),
    ['codex', 'cursor', 'claude']
  );
  assert.deepEqual(
    plan.steps.map((step) => step.task),
    ['审查代码', '复查代码', '给出总结']
  );
  assert.deepEqual(
    plan.steps.map((step) => step.token),
    ['/acw-codex', '/acw-cursor', '/acw-claude']
  );
  assert.deepEqual(
    plan.steps.map((step) => step.readonly),
    [false, false, false]
  );
  assert.equal(plan.readonly, false);
  assert.equal(plan.preamble, '');
  assert.match(plan.label, /^directive: /);
  assert.equal(plan.raw, CHAIN);
});

test('parseDirective strips the /acw-swarm marker and accepts every token spelling', () => {
  const plan = parseDirective(
    '/acw-swarm 请先用 $acw:codex 审查，/acw:cursor 复查，acw-claude 给出总结'
  );
  assert.deepEqual(
    plan.steps.map((step) => step.target),
    ['codex', 'cursor', 'claude']
  );
  assert.deepEqual(
    plan.steps.map((step) => step.task),
    ['审查', '复查', '给出总结']
  );
  assert.equal(plan.preamble, '');
});

test('parseDirective extracts per-step model and effort without leaking flags into tasks', () => {
  const plan = parseDirective(
    '/acw-agy --model claude-fable-5-1 --effort high 并行审查三个文件 ' +
      '/acw-kiro 的grok-4.7模型并行审查结果 ' +
      '/acw-cursor/auto 最后总结'
  );

  assert.deepEqual(
    plan.steps.map((step) => step.model),
    ['claude-fable-5-1', 'grok-4.7', 'auto']
  );
  assert.deepEqual(
    plan.steps.map((step) => step.effort),
    ['high', null, null]
  );
  assert.deepEqual(
    plan.steps.map((step) => step.task),
    ['并行审查三个文件', '并行审查结果', '总结']
  );
  for (const task of plan.steps.map((step) => step.task)) {
    assert.doesNotMatch(task, /--model|--effort|模型/u);
  }
});

test('spoken counts expand one token into parallel steps with per-file focus', () => {
  const plan = parseDirective(
    '使用并行三个/acw-agy的claude-fable-5-1模型分别进行对' +
      '/src/batch-wait.mjs、/src/cli-args.mjs、/src/cli.mjs三个文件进行review，' +
      '然后将review的结果交给并行两个 /acw-kiro进行分别review结果审查，' +
      '最后交给一个/acw-cursor进行最后总结'
  );

  assert.equal(plan.steps.length, 6);
  assert.deepEqual(
    plan.steps.map((step) => step.target),
    ['agy', 'agy', 'agy', 'kiro', 'kiro', 'cursor']
  );
  assert.deepEqual(
    plan.steps.map((step) => step.model),
    ['claude-fable-5-1', 'claude-fable-5-1', 'claude-fable-5-1', null, null, null]
  );
  assert.deepEqual(
    plan.steps.slice(0, 3).map((step) => step.focus),
    ['/src/batch-wait.mjs', '/src/cli-args.mjs', '/src/cli.mjs']
  );
  for (const step of plan.steps) {
    assert.doesNotMatch(step.task, /交给|传给|并行第/u);
  }
  assert.deepEqual(
    plan.stages.map((stage) => ({ kind: stage.kind, targets: stage.steps.map((s) => s.target) })),
    [
      { kind: 'parallel', targets: ['agy', 'agy', 'agy'] },
      { kind: 'parallel', targets: ['kiro', 'kiro'] },
      { kind: 'serial', targets: ['cursor'] },
    ]
  );
  assert.equal(
    plan.stages[0].steps.every((step) => step.parallel),
    true
  );
  assert.equal(
    plan.stages[1].steps.every((step) => step.parallel),
    true
  );
  assert.match(plan.preamble, /并行三个/u);
});

test('spoken counts alone do not expand a plain single-token chain', () => {
  const plan = parseDirective('先用一个/acw-codex审查 /acw-cursor总结');
  assert.deepEqual(
    plan.steps.map((step) => step.target),
    ['codex', 'cursor']
  );
  assert.equal(plan.steps[0].focus, undefined);
});

test('createDirectiveRunner forwards step model and effort to the invocation', async () => {
  const plan = parseDirective(
    '/acw-agy --model claude-fable-5-1 并行审查 /acw-kiro --model grok-4.7 汇总'
  );
  const seen = [];
  const runner = createDirectiveRunner(plan, {
    runStep: async (step) => {
      seen.push({ model: step.model, effort: step.effort });
      return `OUT-${step.target}`;
    },
  });
  await runner({ prompt: 'review' });

  assert.deepEqual(seen, [
    { model: 'claude-fable-5-1', effort: null },
    { model: 'grok-4.7', effort: null },
  ]);
});

test('readonly is global from the preamble and local to a single step otherwise', () => {
  const local = parseDirective(
    '使用 /acw-codex审查代码 /acw-cursor只读复查代码 /acw-claude给出总结'
  );
  assert.deepEqual(
    local.steps.map((step) => step.readonly),
    [false, true, false]
  );
  assert.equal(local.readonly, false);

  const global = parseDirective('只读模式：/acw-codex审查代码 /acw-cursor复查代码');
  assert.deepEqual(
    global.steps.map((step) => step.readonly),
    [true, true]
  );
  assert.equal(global.readonly, true);
  assert.equal(global.preamble, '只读模式');

  const readOnlyEnglish = parseDirective('read-only: /acw-kiro review the diff');
  assert.equal(readOnlyEnglish.steps[0].readonly, true);
});

test('looksLikeDirective ignores prose, flow/jobs markers, and unknown targets', () => {
  assert.equal(looksLikeDirective('no directive here, just a normal prompt'), false);
  assert.equal(looksLikeDirective(''), false);
  assert.equal(looksLikeDirective(null), false);
  assert.equal(looksLikeDirective('/acw-swarm list saved flows'), false);
  assert.equal(looksLikeDirective('/acw-jobs inspect'), false);
  assert.equal(looksLikeDirective('/acw-unknown do something'), false);
  assert.equal(looksLikeDirective('使用 /acw-codex审查代码'), true);
  assert.equal(looksLikeDirective('$acw:kiro 跑一遍'), true);
  assert.equal(looksLikeDirective('acw-grok 复核一下'), true);
  assert.equal(parseDirective('just prose'), null);
});

test('resolveDirectiveInput only hijacks empty/alias/chain flow slots', () => {
  assert.deepEqual(resolveDirectiveInput('', CHAIN), { text: CHAIN, source: 'prompt' });
  assert.deepEqual(resolveDirectiveInput('auto', CHAIN), { text: CHAIN, source: 'prompt' });
  assert.equal(resolveDirectiveInput('review', CHAIN), null);
  assert.equal(resolveDirectiveInput('review', '请让 /acw-codex 帮忙看看'), null);
  assert.deepEqual(resolveDirectiveInput(CHAIN, ''), { text: CHAIN, source: 'flow' });
  assert.deepEqual(resolveDirectiveInput('/acw-codex审查代码', '/acw-cursor复查代码'), {
    text: '/acw-codex审查代码 /acw-cursor复查代码',
    source: 'flow',
  });
  assert.equal(resolveDirectiveInput('auto', 'plain prompt'), null);
});

test('buildDirectiveChainLabel falls back safely', () => {
  assert.equal(buildDirectiveChainLabel(parseDirective('/acw-codex做检查')), 'directive: codex');
  assert.equal(buildDirectiveChainLabel(null), 'directive');
});

test('createDirectiveRunner runs steps in order and feeds prior outputs forward', async () => {
  const plan = parseDirective(CHAIN);
  const seen = [];
  const runner = createDirectiveRunner(plan, {
    runStep: async (step, stepPrompt, callOpts) => {
      seen.push({ target: step.target, task: step.task, stepPrompt, stage: callOpts.stage });
      return { text: `OUT-${step.target}`, jobId: `job-${step.target}` };
    },
  });
  const report = await runner({ prompt: '整体目标：发布前检查', cwd: '/tmp/ws' });

  assert.deepEqual(
    seen.map((item) => item.target),
    ['codex', 'cursor', 'claude']
  );
  assert.deepEqual(
    seen.map((item) => item.stage),
    ['directive-1-codex', 'directive-2-cursor', 'directive-3-claude']
  );
  assert.match(seen[0].stepPrompt, /整体目标：发布前检查/);
  assert.doesNotMatch(seen[0].stepPrompt, /OUT-/);
  assert.match(seen[1].stepPrompt, /前序步骤结果/);
  assert.match(seen[1].stepPrompt, /OUT-codex/);
  assert.doesNotMatch(seen[1].stepPrompt, /OUT-cursor/);
  assert.match(seen[2].stepPrompt, /OUT-codex/);
  assert.match(seen[2].stepPrompt, /OUT-cursor/);
  assert.match(seen[2].stepPrompt, /## 本步骤任务[\s\S]*给出总结/);

  assert.match(report, /指令式工作流执行报告/);
  assert.match(report, /第 1 步 · \/acw-codex · 审查代码/);
  assert.match(report, /OUT-codex/);
  assert.match(report, /OUT-claude/);
  assert.match(report, /job-cursor/);
});

test('parallel keywords group same-target steps and close on synthesis', () => {
  const plan = parseDirective(
    '只读，使用 /acw-cursor 并行以 REVIEW.md 视角审查 flow.mjs ' +
      '/acw-cursor 并行以 SIMPLIFY.md 视角审查 flow.mjs ' +
      '/acw-kiro 汇总两份结果'
  );
  assert.equal(plan.parallel, true);
  assert.deepEqual(
    plan.stages.map((stage) => stage.kind),
    ['parallel', 'serial']
  );
  assert.deepEqual(
    plan.stages[0].steps.map((step) => step.target),
    ['cursor', 'cursor']
  );
  assert.deepEqual(
    plan.stages[1].steps.map((step) => step.target),
    ['kiro']
  );
  assert.equal(plan.stages[0].groupId, 'directive-stage-1');

  const serial = parseDirective(CHAIN);
  assert.equal(serial.parallel, false);
  assert.deepEqual(
    serial.stages.map((stage) => stage.kind),
    ['serial', 'serial', 'serial']
  );
});

test('createDirectiveRunner runs a parallel stage concurrently with shared prior', async () => {
  const plan = parseDirective(
    '/acw-codex审查代码 /acw-cursor并行复查 /acw-cursor并行再查 /acw-kiro汇总结果'
  );
  let inFlight = 0;
  let peak = 0;
  const seen = [];
  const runner = createDirectiveRunner(plan, {
    runStep: async (step, stepPrompt, callOpts) => {
      if (callOpts.parallel) {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 15));
        inFlight -= 1;
      }
      seen.push({
        target: step.target,
        stage: callOpts.stage,
        groupId: callOpts.groupId,
        parallel: callOpts.parallel,
        hasPrior: stepPrompt.includes('前序步骤结果'),
        hasCodex: stepPrompt.includes('OUT-codex'),
        hasCursor: stepPrompt.includes('OUT-cursor'),
      });
      return { text: `OUT-${step.target}`, jobId: `job-${step.target}` };
    },
  });
  await runner({ prompt: '整体目标', cwd: '/tmp/ws' });

  assert.equal(peak, 2, 'two parallel steps must overlap');
  assert.deepEqual(
    seen.map((item) => item.target),
    ['codex', 'cursor', 'cursor', 'kiro']
  );
  assert.deepEqual(
    seen.slice(1, 3).map((item) => item.parallel),
    [true, true]
  );
  assert.equal(seen[1].groupId, 'directive-stage-2');
  assert.equal(seen[2].groupId, 'directive-stage-2');
  assert.equal(seen[0].groupId, null);
  assert.equal(seen[3].groupId, null);
  for (const item of seen.slice(1, 3)) {
    assert.equal(item.hasPrior, true);
    assert.equal(item.hasCodex, true, 'parallel steps see prior stages');
    assert.equal(item.hasCursor, false, 'parallel steps never see sibling output');
  }
  assert.equal(seen[3].hasCursor, true, 'later stages see all parallel outputs');
});

test('createDirectiveRunner wraps step failures with step context', async () => {
  const plan = parseDirective('/acw-codex审查 /acw-cursor复查');
  let attempts = 0;
  const runner = createDirectiveRunner(plan, {
    runStep: async (step) => {
      attempts += 1;
      if (step.target === 'cursor') throw new Error('cursor unavailable');
      return 'first ok';
    },
  });
  await assert.rejects(
    () => runner({}),
    (err) =>
      /directive step 2 \(\/acw-cursor/.test(err.message) &&
      /cursor unavailable/.test(err.message) &&
      err.cause instanceof Error
  );
  assert.equal(attempts, 2);
  assert.throws(() => createDirectiveRunner({ steps: [] }), /no steps/);
});

test('generated flow skills use cursor and teach directive chains', () => {
  for (const text of [renderAgyFlowSkill(), renderCodexFlowSkill(), renderCursorFlowSkill()]) {
    assert.match(text, /agent\('cursor'/);
    assert.doesNotMatch(text, /agent\('agy\//);
    assert.doesNotMatch(text, /AGY_NEON_MODEL/);
    assert.match(text, /`cursor` has no model aliases/);
    assert.match(text, /`cursor`, `/);
    assert.match(text, /## Directive Workflows \(no `.mjs` needed\)/);
    assert.match(text, /flow: "directive"/);
    assert.match(text, /\/acw-codex审查代码/);
  }
});

test('acw_swarm MCP maps a directive chain to `flow run --stdin --json -- directive`', async () => {
  const calls = [];
  const fakeRun = async (bin, cliArgs, opts) => {
    calls.push({ bin, cliArgs, opts });
    return {
      exitCode: 0,
      stdout: JSON.stringify({ job_id: 'flow-1234', flow_id: 'flow-1234' }),
      stderr: '',
    };
  };
  const fakeFmt = (r, isError) => ({ isError, content: [{ type: 'text', text: r.stdout }] });
  const res = await runFlowMcpTool(
    fakeRun,
    fakeFmt,
    BIN,
    { cwd: '/tmp/ws', flow: 'directive', prompt: CHAIN },
    '/tmp/ws',
    null
  );

  assert.equal(res.isError, false);
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].cliArgs.slice(0, 4), ['flow', 'run', '--stdin', '--json']);
  assert.equal(calls[0].cliArgs.at(-1), 'directive');
  assert.equal(calls[0].opts.stdinText, CHAIN);
  assert.equal(calls[0].opts.cwd, '/tmp/ws');
});

test('acw_swarm MCP accepts chain in flow slot, omitted flow, spares named flows', async () => {
  const calls = [];
  const fakeRun = async (bin, cliArgs, opts) => {
    calls.push({ cliArgs, stdinText: opts.stdinText });
    return {
      exitCode: 0,
      stdout: JSON.stringify({ job_id: 'flow-abcd', flow_id: 'flow-abcd' }),
      stderr: '',
    };
  };
  const fakeFmt = (r, isError) => ({ isError, content: [{ type: 'text', text: r.stdout }] });

  await runFlowMcpTool(fakeRun, fakeFmt, BIN, { cwd: '/tmp/ws', prompt: CHAIN }, '/tmp/ws', null);
  await runFlowMcpTool(fakeRun, fakeFmt, BIN, { cwd: '/tmp/ws', flow: CHAIN }, '/tmp/ws', null);
  await runFlowMcpTool(
    fakeRun,
    fakeFmt,
    BIN,
    { cwd: '/tmp/ws', flow: 'review', prompt: '请让 /acw-codex 帮忙看看' },
    '/tmp/ws',
    null
  );

  assert.equal(calls.length, 3);
  assert.equal(calls[0].cliArgs.at(-1), 'directive');
  assert.equal(calls[0].stdinText, CHAIN);
  assert.equal(calls[1].cliArgs.at(-1), 'directive');
  assert.equal(calls[1].stdinText, CHAIN);
  assert.equal(calls[2].cliArgs.at(-1), 'review');
  assert.equal(calls[2].stdinText, '请让 /acw-codex 帮忙看看');
});

test('acw_swarm MCP rejects a prompt with neither a flow nor a directive chain', async () => {
  let called = false;
  const fakeRun = async () => {
    called = true;
    return { exitCode: 0, stdout: '{}', stderr: '' };
  };
  const fakeFmt = (r, isError) => ({ isError, content: [{ type: 'text', text: r.stdout }] });
  const res = await runFlowMcpTool(
    fakeRun,
    fakeFmt,
    BIN,
    { cwd: '/tmp/ws', prompt: 'ordinary task' },
    '/tmp/ws',
    null
  );
  assert.equal(res.isError, true);
  assert.equal(called, false);
  assert.match(res.content[0].text, /no `\/acw-<target>` directive chain/);
});

test('acw flow list advertises the builtin directive workflow', () => {
  const repo = makeTempGitRepo('acw-directive-list-');
  const cfgDir = `${repo}-acw-cfg`;
  try {
    const json = runFlowAcw(['flow', 'list', '--json'], { cwd: repo });
    assert.equal(json.code, 0, json.stderr);
    const parsed = JSON.parse(json.stdout);
    assert.equal(parsed.builtins[0].name, 'directive');
    assert.deepEqual(parsed.builtins[0].aliases, ['inline', 'auto', 'chain', 'pipeline']);

    const plain = runFlowAcw(['flow', 'list'], { cwd: repo });
    assert.equal(plain.code, 0, plain.stderr);
    assert.match(plain.stdout, /inline \/acw-<target> chain/);
  } finally {
    rmFlowDir(repo);
    rmFlowDir(cfgDir);
  }
});

function findSpecFile(dir, jobId) {
  const target = `${jobId}.spec.json`;
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    if (!fs.existsSync(cur)) continue;
    for (const entry of fs.readdirSync(cur, { withFileTypes: true })) {
      const full = path.join(cur, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name === target) return full;
    }
  }
  return null;
}

test('acw flow directive launches the inline runner through the standard flow worker', async () => {
  const repo = makeTempGitRepo('acw-directive-e2e-');
  const cfgDir = `${repo}-acw-cfg`;
  const env = {
    AGY_BIN: FAKE_FLOW_CLI,
    CODEX_BIN: FAKE_FLOW_CLI,
    ACW_HOME: cfgDir,
    ACW_CONFIG_DIR: cfgDir,
  };
  try {
    // Both steps use `codex` because the shared fake CLI speaks the codex protocol;
    // the point is that no `.mjs` file exists and the worker still runs the chain.
    const chain = '使用 /acw-codex审查代码 /acw-codex给出总结';
    const start = await callTool(
      BIN,
      'acw_swarm',
      { cwd: repo, flow: 'directive', prompt: chain },
      { env }
    );
    assert.equal(start.isError, false, JSON.stringify(start.content));
    const { flow_id: flowId } = JSON.parse(start.content[0].text);
    assert.match(flowId, /^flow-/);

    const specFile = findSpecFile(workspaceStateDir(repo), flowId) || findSpecFile(cfgDir, flowId);
    assert.ok(specFile, `missing spec file for ${flowId}`);
    const spec = JSON.parse(fs.readFileSync(specFile, 'utf8'));
    assert.equal(spec.target, 'flow');
    assert.equal(spec.flow_name, 'directive');
    assert.equal(spec.flow_file, null);
    assert.equal(spec.flow_scope, 'builtin');
    assert.equal(spec.flow_chain, 'codex → codex');
    assert.equal(spec.flow_directive.chain, 'codex → codex');
    assert.equal(spec.flow_directive.steps.length, 2);

    const wait = await callTool(
      BIN,
      'acw_wait',
      { cwd: repo, id: flowId, timeout: '60s' },
      { env }
    );
    assert.equal(wait.isError, false, wait.content?.[0]?.text);
    assert.match(wait.content[0].text, /指令式工作流执行报告/);
    assert.match(wait.content[0].text, /\/acw-codex/);
  } finally {
    rmFlowDir(repo);
    rmFlowDir(cfgDir);
  }
});

test('flow/directive.mjs re-exports the exact parser used by the MCP tool', async () => {
  const flow = await import('../../src/flow/directive.mjs');
  const mcp = await import('../../src/mcp/directive-input.mjs');
  assert.equal(flow.parseDirective, mcp.parseDirective);
  assert.equal(flow.resolveDirectiveInput, mcp.resolveDirectiveInput);
  assert.equal(flow.looksLikeDirective, mcp.looksLikeDirective);
  assert.equal(flow.isDirectiveAlias, mcp.isDirectiveAlias);
  assert.deepEqual([...flow.DIRECTIVE_TARGETS], [...mcp.DIRECTIVE_TARGETS]);
  assert.equal(typeof flow.createDirectiveRunner, 'function');
});

test('src/mcp/*.mjs stay flat-copy safe (no parent-directory imports)', () => {
  const mcpDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/mcp');
  const crossLayer = /(?:from\s*|import\s*\(\s*)['"]\.\.\//u;
  const files = fs.readdirSync(mcpDir).filter((name) => name.endsWith('.mjs'));
  assert.ok(files.includes('directive-input.mjs'));
  for (const name of files) {
    const source = fs.readFileSync(path.join(mcpDir, name), 'utf8');
    assert.doesNotMatch(
      source,
      crossLayer,
      `${name} must not import '../...': marketplace installers flat-copy src/mcp only`
    );
  }
});

test('parallel groupId reaches detached job attribution as flow_group', () => {
  const runtimePath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../src/flow/runtime.mjs'
  );
  const runtime = fs.readFileSync(runtimePath, 'utf8');
  assert.match(
    runtime,
    /groupId:\s*resolved\.groupId/u,
    'execOpts must carry resolved.groupId or detached jobs lose their parallel group'
  );
  assert.match(runtime, /flowGroup:\s*groupId\s*\|\|\s*null/u);
  const attr = resolveJobAttribution('dsh', 'session-1', {
    flowId: 'flow-1',
    parentJobId: 'flow-1',
    flowStage: 'directive-1-cursor',
    flowRole: 'directive-1-cursor',
    flowGroup: 'directive-stage-1',
  });
  assert.equal(attr.flow_group, 'directive-stage-1');
});
