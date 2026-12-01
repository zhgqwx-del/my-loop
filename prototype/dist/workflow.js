(function workflowPreview() {
  const nodes = [
    { id: 'capacity', label: '名额服务实现', repo: 'quota-sample', kind: 'implementation' },
    { id: 'campaign', label: '活动服务实现', repo: 'events-sample', kind: 'implementation' },
    { id: 'frontend', label: '运营前端实现', repo: 'event-web-sample', kind: 'implementation' },
    { id: 'review', label: '独立代码评审', repo: '', kind: 'review' },
  ];
  const implementations = nodes.filter(node => node.kind === 'implementation');
  const labels = { implementation: '实现', review: '独立评审' };
  const stages = { implementation: '并行实现', review: '独立评审', verify: '联合验收', handoff: '等待研发接手', complete: '已交给 QA' };

  function makeTemplate(version, binding, agents) {
    const profiles = Object.fromEntries(nodes.map(node => {
      const agent = agents.find(item => item.id === binding[node.id]);
      const { available, ...profile } = agent;
      return [node.id, { ...profile, repos: [...profile.repos] }];
    }));
    return { version, binding: { ...binding }, profiles };
  }

  function initial(agents) {
    const binding = { capacity: 'capacity-agent', campaign: 'campaign-agent', frontend: 'frontend-agent', review: 'review-agent' };
    return { live: makeTemplate(1, binding, agents), draft: null, errors: [] };
  }

  function validate(binding, agents) {
    const errors = [];
    for (const node of nodes) {
      const agent = agents.find(item => item.id === binding[node.id]);
      if (!agent) {
        errors.push(node.label + '需要绑定一个 Agent 角色。');
        continue;
      }
      if (node.kind === 'review' && implementations.some(step => binding[step.id] === agent.id)) {
        errors.push('独立代码评审需要由本流程中未承担实现的 Agent 负责。');
        continue;
      }
      if (agent.kind !== node.kind) {
        errors.push(node.label + '需要「' + labels[node.kind] + '」类型的 Agent。');
        continue;
      }
      const needed = node.repo ? [node.repo] : implementations.map(step => step.repo);
      const missing = needed.filter(repo => !agent.repos.includes(repo));
      if (missing.length) errors.push(node.label + '的 Agent 缺少仓库范围 ' + missing.join('、') + '。');
    }
    return errors;
  }

  function templateSettings(model) {
    const { workflow, agents, canEdit, button, escapeHtml } = model;
    const { live, draft, errors } = workflow;
    const editing = canEdit && draft !== null;
    const rows = nodes.map(node => {
      const bound = live.profiles[node.id];
      const selected = draft?.[node.id] || bound.id;
      const options = agents.map(agent => '<option value="' + escapeHtml(agent.id) + '"' + (agent.id === selected ? ' selected' : '') + '>' +
        escapeHtml(agent.name + ' · ' + agent.executor + ' · ' + labels[agent.kind]) + '</option>').join('');
      return '<div class="workflow-binding"><div><strong>' + node.label + '</strong><small>' + (node.repo || '三仓差异 · 只读') + '</small></div>' +
        (editing ? '<select data-role="workflow-node-agent" data-node="' + node.id + '" aria-label="' + node.label + '的 Agent">' + options + '</select>' :
          '<span>' + escapeHtml(bound.name + ' · ' + bound.executor) + '</span>') + '</div>';
    }).join('');
    return '<section class="card padded"><div class="section-title"><h2>角色绑定</h2><span class="workflow-chip">' +
      (editing ? '草稿 v' + (live.version + 1) : draft ? '已发布 v' + live.version + ' · 有草稿' : '已发布 v' + live.version) +
      '</span></div><div class="workflow-bindings">' + rows + '</div>' +
      (errors.length && editing ? '<ul class="workflow-errors" role="alert">' + errors.map(error => '<li>' + escapeHtml(error) + '</li>').join('') + '</ul>' : '') +
      '<div class="button-group workflow-actions">' + (editing ?
        button('发布 v' + (live.version + 1), 'workflow-publish', { kind: 'primary' }) + button('放弃草稿', 'workflow-cancel') :
        button(draft ? '继续编辑' : '编辑节点绑定', 'workflow-edit', { kind: 'primary', disabled: !canEdit })) +
      button('查看 FEAT-301 协作', 'open-collaboration') + '</div>' +
      '<p class="muted workflow-note">' + (canEdit ? '发布后的版本用于新运行，已启动的运行继续使用其模板和角色配置快照。' :
        '项目负责人可以编辑和发布模板版本。当前可查看已发布的节点绑定。') + '</p></section>';
  }

  function workflowDiagram() {
    return '<section class="card padded"><div class="section-title"><h2>三仓功能交付</h2><span class="subtle-label">FEAT-301</span></div>' +
      '<div class="workflow-diagram"><div class="workflow-step">产品确认共享规格</div>' +
      '<div class="workflow-branched">' + implementations.map(node => '<div class="workflow-step">' + node.label + '</div>').join('') + '</div>' +
      '<div class="workflow-step">独立代码评审</div><div class="workflow-step">联合验收脚本</div>' +
      '<div class="workflow-step">QA 确认证据</div><div class="workflow-step">运维授权验证环境</div></div></section>';
  }

  function renderTemplate(model) {
    return model.pageHeading('流程模板', '配置各步骤的执行角色，发布后按版本启动。') +
      '<div class="workflow-grid">' + workflowDiagram() + templateSettings(model) + '</div>';
  }

  function createRun(template, index) {
    return {
      id: 'RUN-' + String(index).padStart(2, '0'),
      template: structuredClone(template),
      phase: 'implementation',
      done: [],
      loops: 0,
      events: [{ actor: 'MyLoop', text: '按模板 v' + template.version + ' 启动，三个实现节点均可开始' }],
    };
  }

  function record(run, actor, text) {
    run.events.unshift({ actor, text });
  }

  function isAvailable(profile, agents) {
    return agents.some(agent => agent.id === profile.id && agent.available);
  }

  function runNode(model, node) {
    const { run, agents, button, canRun, escapeHtml } = model;
    const profile = run.template.profiles[node.id];
    const done = run.done.includes(node.id) || node.id === 'review' && ['verify', 'complete'].includes(run.phase);
    const current = !done && node.kind === run.phase;
    const available = isAvailable(profile, agents);
    const session = run.nodeAttempts?.[node.id]?.[0];
    const waiting = session?.pending || session?.toolBlocked || session?.guidance.some(item => item.status === 'pending' || item.status === 'queued');
    const sessionBlocked = session?.status === 'paused' || session?.connection === 'offline' || waiting;
    const status = done ? '已完成' : !current ? '等待依赖' : session?.status === 'paused' ? '已停止 · 待继续' :
      !available ? '等待 Agent 恢复' : session?.connection === 'offline' ? '连接待同步' :
        session?.pending === 'question' ? '等待答复' : session?.pending === 'tool' ? '等待工具许可' :
          waiting ? '有待处理指令或检查' : '处理中';
    const showSession = node.kind === 'implementation' && (session || (current && available && canRun));
    let actions = showSession ? button('打开节点会话', 'node-session-open', { value: node.id }) : '';
    if (current && !available) actions += button('查看 Agent', 'go', { value: 'team' });
    if (current && available && node.kind === 'review') {
      actions += button('评审通过', 'run-review-pass', { kind: 'primary', disabled: !canRun }) +
        button('退回活动服务', 'run-review-return', { disabled: !canRun || run.loops >= 2 });
    }
    if (current && available && node.kind === 'implementation') {
      actions += button('完成实现', 'run-finish-node', { value: node.id, disabled: !canRun || Boolean(sessionBlocked) });
    }
    return '<article class="workflow-run-node"><div><strong>' + node.label + '</strong><span class="workflow-chip' +
      (done ? ' tone-done' : current && (!available || sessionBlocked) ? ' tone-blocked' : '') + '">' + status + '</span></div>' +
      '<p>' + escapeHtml(profile.name + ' · ' + profile.executor) + '</p><small>' + (node.repo || '只读评审 · 三仓候选') + '</small>' +
      '<details class="workflow-profile"><summary>本次配置</summary><p>' + escapeHtml((profile.model || '项目默认模型') + ' · ' + (profile.skill || '无指定 Skill')) +
      '</p><p>' + escapeHtml(profile.instructions) + '</p></details>' +
      (actions ? '<div class="button-group">' + actions + '</div>' : '') + '</article>';
  }

  function renderRun(model) {
    const { run, runs, workflow, task, button, canRun, escapeHtml, badge } = model;
    const active = runs[0] && runs[0].phase !== 'complete';
    const eligible = canRun && !active && !['spec', 'rerun'].includes(task.stage);
    const help = !canRun ? '项目负责人或研发可以启动和推进演练。' :
      active ? '先完成当前运行。发布模板后的新版本将在下一次启动时使用。' :
        task.stage === 'spec' || task.stage === 'rerun' ? '先完成当前任务的规格确认或复验。' : '启动后固定本次使用的模板和 Agent 配置。';
    const controls = '<div class="section-title"><h3>多 Agent 协作</h3><span class="workflow-chip">已发布模板 v' + workflow.live.version + '</span></div>' +
      '<div class="button-group">' + button('启动多 Agent 演练', 'run-start', { kind: 'primary', disabled: !eligible }) +
      button('查看流程模板', 'go', { value: 'workflow' }) + '</div><p class="muted workflow-note">' + help + '</p>';
    if (!run) return controls;

    const picker = runs.length > 1 ? '<label class="workflow-run-picker">查看运行<select data-role="workflow-run-select">' +
      runs.map(item => '<option value="' + item.id + '"' + (item.id === run.id ? ' selected' : '') + '>' + item.id + ' · v' +
        item.template.version + ' · ' + stages[item.phase] + '</option>').join('') + '</select></label>' : '';
    const verify = '<div class="workflow-binding"><div><strong>联合验收脚本</strong><small>7 项 HTTP · 1 项 Chromium</small></div>' +
      (run.phase === 'verify' ? '<div class="button-group">' + button('完成模拟联合验收', 'run-verify', { kind: 'primary', disabled: !canRun }) +
        button('模拟验收失败', 'run-verify-fail', { disabled: !canRun }) + '</div>' :
        '<span>' + ({ complete: '已通过', handoff: '验收失败 · 等待接手' }[run.phase] || '等待独立代码评审') + '</span>') + '</div>';
    const notes = run.events.map(event => '<li><span class="history-dot"></span><div><strong>' + escapeHtml(event.text) +
      '</strong><small>' + escapeHtml(event.actor) + '</small></div></li>').join('');
    return controls + '<section class="task-section">' + picker + '<div class="section-title"><h3>' + run.id + ' · ' + stages[run.phase] +
      '</h3><span class="workflow-chip">本次模板 v' + run.template.version + '</span></div>' +
      ((run.phase === 'review' && run.loops >= 2 || run.phase === 'handoff') ? '<div class="workflow-block"><p>已达自动返工上限。记录已保留，由有权限的研发接手。</p>' +
        button('由研发接手', 'run-human-takeover', { disabled: !canRun }) + '</div>' : '') +
      '<div class="workflow-run-grid">' + implementations.map(node => runNode(model, node)).join('') + '</div>' +
      runNode(model, nodes[3]) + verify +
      (run.phase === 'complete' ? '<div class="inline-result">' + escapeHtml(run.candidate) + ' 已提交联合证据。当前任务 ' +
        badge(task.stage) + ' ' + button('回到任务概览', 'tab', { value: 'overview', kind: 'text' }) + '</div>' : '') +
      '</section><section class="task-section"><div class="section-title"><h3>本次运行记录</h3></div><ol class="history-list">' + notes + '</ol></section>';
  }

  window.myLoopWorkflow = { nodes, implementations, initial, validate, makeTemplate, createRun, record, isAvailable, renderTemplate, renderRun };
})();
