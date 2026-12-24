const MAX_STAGES = 20;
const MAX_STAGE_TASKS = 12;

export function normalizeOrchestrateStages(stages) {
  if (stages === undefined || stages === null) return [];
  if (!Array.isArray(stages)) {
    throw new Error('orchestrate() `stages` must be an array.');
  }
  if (stages.length > MAX_STAGES) {
    throw new Error(`orchestrate() \`stages\` cannot exceed ${MAX_STAGES} stages.`);
  }
  return stages.map((stage, index) => {
    if (!stage || typeof stage !== 'object' || Array.isArray(stage)) {
      throw new Error(`orchestrate() stage #${index + 1} must be an object.`);
    }
    const title = String(stage.title || '').trim();
    const acceptance = String(stage.acceptance || '').trim();
    if (!title || !acceptance) {
      throw new Error(`orchestrate() stage #${index + 1} requires title and acceptance.`);
    }
    const tasks = Array.isArray(stage.tasks) ? stage.tasks : [];
    if (tasks.length > MAX_STAGE_TASKS) {
      throw new Error(`orchestrate() stage #${index + 1} tasks cannot exceed ${MAX_STAGE_TASKS}.`);
    }
    return {
      id: `s${index + 1}`,
      title: title.slice(0, 80),
      acceptance: acceptance.slice(0, 1000),
      tasks: tasks
        .map((t) => String(t).trim())
        .filter(Boolean)
        .slice(0, MAX_STAGE_TASKS),
      status: index === 0 ? 'active' : 'pending',
      evidence: null,
    };
  });
}

export function buildStageGateSection(stages) {
  if (!stages.length) return '';
  const rows = stages.map(
    (s) => `| \`${s.id}\` | ${s.title} | ${s.acceptance} | ${s.tasks.join(', ') || '-'} |`
  );
  return (
    `## Stage Gate\n` +
    `| Stage | Title | Acceptance (done when) | Tasks |\n` +
    `| --- | --- | --- | --- |\n` +
    `${rows.join('\n')}\n` +
    `- Dispatch workers only for the current active stage.\n` +
    `- Before advancing, verify the acceptance evidence (files / commands / test output).\n` +
    `- If evidence is missing, rework the active stage; never skip ahead.\n\n`
  );
}
