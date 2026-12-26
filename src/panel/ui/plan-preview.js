/* global window, document */
// Smart delegation plan preview: renders the planned execution flow as hive
// hexagons grouped by parallel batch, supports drag-and-drop batch changes,
// click-to-edit host/model/task, and gates execution behind explicit confirm.
(function () {
  'use strict';

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function ordinal(stageIndex, batchSize, position) {
    return batchSize > 1 ? `${stageIndex}.${position + 1}` : `${stageIndex}`;
  }

  // Cursor CLI display names carry effort/speed suffixes that are rejected by
  // fixed-settings plans; keep only base catalog IDs in the editor dropdown.
  const CURSOR_MODEL_SUFFIX_RE =
    /(?:-(?:low|medium|high|xhigh|max|minimal|extra-high)(?:-fast)?|-fast)$/iu;

  function normalizeModelId(host, value) {
    const id = String(value || '').trim();
    if (host !== 'cursor' || !id) return id;
    const bare = id.replace(/^cursor-/iu, '');
    return bare.replace(CURSOR_MODEL_SUFFIX_RE, '') || bare;
  }

  function create(options) {
    const api = options.api;
    const showNotice = options.showNotice || function () {};
    const onConfirmed = options.onConfirmed || function () {};
    const onCancelled = options.onCancelled || function () {};
    const hosts = options.hosts || [];
    const root = el('div', 'panel-plan-preview');
    root.hidden = true;
    let currentPlan = null;
    let modelCache = new Map();

    async function loadModels(host) {
      if (modelCache.has(host)) return modelCache.get(host);
      try {
        const data = await api(`api/models?host=${encodeURIComponent(host)}`);
        const list = [];
        const seen = new Set();
        for (const item of data.models || []) {
          const id = normalizeModelId(host, item.id);
          if (id && !seen.has(id)) {
            seen.add(id);
            list.push(id);
          }
        }
        modelCache.set(host, list);
        return list;
      } catch {
        return [];
      }
    }

    function openEditor(step, batchCount) {
      const dialog = el('div', 'panel-plan-editor');
      const title = el('div', 'panel-plan-editor-title', `编辑步骤 ${step.id}`);
      const targetSelect = el('select');
      const hostList = typeof hosts === 'function' ? hosts() : hosts;
      const usableHosts = (hostList || []).filter(
        (host) => host.actions && host.actions.includes('dispatch')
      );
      for (const host of usableHosts) {
        const opt = el('option', '', host.id === 'swarm' ? 'swarm (面板专用)' : host.id);
        opt.value = host.id;
        if (host.id === 'swarm') opt.disabled = true;
        targetSelect.appendChild(opt);
      }
      targetSelect.value = step.target || usableHosts[0]?.id || '';
      const modelSelect = el('select');
      const batchSelect = el('select');
      for (let i = 1; i <= batchCount; i += 1) {
        const opt = el('option', '', `第 ${i} 批`);
        opt.value = String(i);
        batchSelect.appendChild(opt);
      }
      batchSelect.value = String(step._batch || 1);
      const taskInput = el('textarea');
      taskInput.value = step.task || '';
      const currentBatch = step._batch || 1;

      const refreshModels = async (selectedModel) => {
        const list = await loadModels(targetSelect.value);
        modelSelect.textContent = '';
        const inherit = el('option', '', '继承宿主默认');
        inherit.value = '';
        modelSelect.appendChild(inherit);
        for (const id of list) {
          const opt = el('option', '', id);
          opt.value = id;
          modelSelect.appendChild(opt);
        }
        modelSelect.value = list.includes(selectedModel) ? selectedModel : '';
      };

      const feedback = el('div', 'panel-plan-editor-feedback');
      const close = () => dialog.remove();
      const save = el('button', 'panel-btn panel-btn-primary', '保存修改');
      save.type = 'button';
      save.addEventListener('click', async () => {
        const payload = {
          plan_id: currentPlan.plan_id,
          revision: currentPlan.revision,
          step_id: step.id,
          target: targetSelect.value,
          model: modelSelect.value || null,
          task: taskInput.value.trim(),
        };
        if (Number(batchSelect.value) !== currentBatch) payload.batch = Number(batchSelect.value);
        try {
          const res = await api('api/plan/edit', {
            method: 'POST',
            body: JSON.stringify(payload),
          });
          setPlan(res.plan);
          close();
          showNotice('计划已更新', 'ok');
        } catch (err) {
          feedback.textContent = err.message;
        }
      });
      const cancel = el('button', 'panel-btn', '取消');
      cancel.type = 'button';
      cancel.addEventListener('click', close);
      targetSelect.addEventListener('change', () => void refreshModels(''));

      const grid = el('div', 'panel-plan-editor-grid');
      const hostField = el('label', 'panel-field');
      hostField.append(el('span', '', '宿主'), targetSelect);
      const modelField = el('label', 'panel-field');
      modelField.append(el('span', '', '模型'), modelSelect);
      const batchField = el('label', 'panel-field');
      batchField.append(el('span', '', '并行批次'), batchSelect);
      const taskField = el('label', 'panel-field panel-field-wide');
      taskField.append(el('span', '', '任务描述'), taskInput);
      grid.append(hostField, modelField, batchField, taskField);
      const actions = el('div', 'panel-plan-editor-actions');
      actions.append(cancel, save);
      dialog.append(title, grid, feedback, actions);
      root.appendChild(dialog);
      void refreshModels(step.model);
    }

    function createHex(step, stageIndex, position, batchSize) {
      const node = el('button', 'panel-flow-hex panel-plan-hex');
      node.type = 'button';
      node.draggable = true;
      node.dataset.status = 'queued';
      node.dataset.stepId = step.id;
      node.style.setProperty('--hex-accent', '#6b8cff');
      node.title = `${step.id} · ${step.task}\n${step.reason || ''}`;
      const icon = el('span', 'panel-hex-icon');
      const img = el('img');
      img.src = `/icons/${step.target || 'swarm'}.svg`;
      img.alt = '';
      img.addEventListener('error', () => {
        icon.textContent = '◆';
      });
      icon.appendChild(img);
      node.append(
        el('span', 'panel-hex-rim'),
        el('span', 'panel-hex-face'),
        icon,
        el('span', 'panel-hex-title', `${ordinal(stageIndex, batchSize, position)} · ${step.id}`),
        el('span', 'panel-hex-desc', step.task),
        el(
          'span',
          'panel-hex-model panel-mono',
          `${step.target || '?'}/${step.model || 'default'}`
        ),
        el('span', 'panel-hex-state', `${step.id} · 可拖拽`)
      );
      node.addEventListener('click', () => openEditor(step, currentPlan.stages.length));
      node.addEventListener('dragstart', (event) => {
        event.dataTransfer.setData('text/plain', step.id);
        event.dataTransfer.effectAllowed = 'move';
        node.classList.add('is-dragging');
      });
      node.addEventListener('dragend', () => node.classList.remove('is-dragging'));
      return node;
    }

    async function moveStep(stepId, batch) {
      if (!currentPlan) return;
      try {
        const res = await api('api/plan/edit', {
          method: 'POST',
          body: JSON.stringify({
            plan_id: currentPlan.plan_id,
            revision: currentPlan.revision,
            step_id: stepId,
            batch,
          }),
        });
        setPlan(res.plan);
      } catch (err) {
        showNotice(`调整批次失败：${err.message}`, 'error');
      }
    }

    function createBatchRow(stage, stageIndex) {
      const row = el('div', 'panel-plan-batch');
      row.dataset.batch = String(stageIndex);
      const label = el(
        'span',
        'panel-plan-batch-label',
        `第 ${stageIndex} 批 · ${stage.steps.length > 1 ? `并行 ${stage.steps.length} 项` : '串行'}`
      );
      const cells = el('div', 'panel-plan-batch-cells');
      stage.steps.forEach((item, position) => {
        const step = { ...item, _batch: stageIndex };
        cells.appendChild(createHex(step, stageIndex, position, stage.steps.length));
      });
      row.append(label, cells);
      row.addEventListener('dragover', (event) => {
        event.preventDefault();
        row.classList.add('is-drop-target');
      });
      row.addEventListener('dragleave', () => row.classList.remove('is-drop-target'));
      row.addEventListener('drop', (event) => {
        event.preventDefault();
        row.classList.remove('is-drop-target');
        const stepId = event.dataTransfer.getData('text/plain');
        if (stepId) void moveStep(stepId, stageIndex);
      });
      return row;
    }

    function createActions(plan) {
      const actions = el('div', 'panel-plan-actions');
      const confirm = el('button', 'panel-btn panel-btn-primary', '确认并执行 →');
      confirm.type = 'button';
      confirm.addEventListener('click', async () => {
        confirm.disabled = true;
        try {
          const res = await api('api/plan/confirm', {
            method: 'POST',
            body: JSON.stringify({ plan_id: plan.plan_id, revision: plan.revision }),
          });
          setPlan(null);
          showNotice(`已确认执行计划 ${plan.plan_id}（任务 ${res.job_id}）`, 'ok');
          onConfirmed(res);
        } catch (err) {
          showNotice(`确认失败：${err.message}`, 'error');
          confirm.disabled = false;
        }
      });
      const reject = el('button', 'panel-btn', '取消计划');
      reject.type = 'button';
      reject.addEventListener('click', async () => {
        try {
          await api('api/plan/reject', {
            method: 'POST',
            body: JSON.stringify({ plan_id: plan.plan_id, revision: plan.revision }),
          });
          setPlan(null);
          showNotice('计划已取消', 'info');
          onCancelled();
        } catch (err) {
          showNotice(`取消失败：${err.message}`, 'error');
        }
      });
      actions.append(confirm, reject);
      return actions;
    }

    function setPlan(plan) {
      currentPlan = plan && plan.status === 'planned' ? plan : null;
      root.textContent = '';
      if (!currentPlan) {
        root.hidden = true;
        return;
      }
      root.hidden = false;
      const planner = currentPlan.planner || {};
      const head = el('div', 'panel-plan-head');
      head.append(
        el('span', 'panel-plan-title', '执行流程图预览'),
        el(
          'span',
          'panel-plan-meta',
          `规划模型 ${planner.target || '-'}/${planner.model || '-'} · ` +
            `${currentPlan.stages.length} 批 · 拖拽节点调整并行批次，点击节点改宿主/模型`
        )
      );
      root.appendChild(head);
      const graph = el('div', 'panel-plan-graph');
      currentPlan.stages.forEach((stage, index) => {
        if (index > 0) graph.appendChild(el('div', 'panel-plan-link', '↓'));
        graph.appendChild(createBatchRow(stage, stage.index || index + 1));
      });
      root.appendChild(graph);
      root.appendChild(createActions(currentPlan));
    }

    return { element: root, setPlan, getPlan: () => currentPlan };
  }

  window.AcwPlanPreview = { create };
})();
