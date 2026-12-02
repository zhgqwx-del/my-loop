'use strict';

const demo = window.myLoopDemo;
const workflowUi = window.myLoopWorkflow;
const teamUi = window.myLoopTeamUi;
const systemUi = window.myLoopSystemUi;
const root = document.querySelector('#app');
const dialog = document.querySelector('#modal');
const storageKey = 'myloop-design-preview-v1';
const projects = {
  activity: {
    name: '活动平台', sample: '#128', sampleRepo: 'event-web-sample', workflowLabel: '三仓功能交付',
    repos: demo.repos, agents: demo.agents, tasks: demo.tasks, rules: demo.rules, channels: { 飞书: '试点模拟' },
  },
  reporting: { ...demo.reporting },
  internal: { ...demo.internal },
};
for (const project of Object.values(projects)) {
  project.repos = project.repos.map(repo => ({ provider: 'GitHub', host: 'github.example', path: 'myloop-demo/' + repo.name, ...repo }));
}

const paths = {
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  inbox: '<path d="M4 5h16l2 10v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4L4 5Z"/><path d="M3 15h5l1.5 2h5l1.5-2h5"/>',
  loop: '<path d="M20 7H7a4 4 0 0 0 0 8h1m7-13 5 5-5 5M4 17h13a4 4 0 0 0 0-8h-1m-7 13-5-5 5-5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  phone: '<rect x="7" y="2.5" width="10" height="19" rx="2"/><path d="M11 18.5h2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.8" cy="10.8" r="5.8"/><path d="m15 15 4 4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  shield: '<path d="M12 3 4 6v5c0 5 3 8 8 10 5-2 8-5 8-10V6l-8-3Z"/><path d="m8.5 12 2.5 2.5 4.5-5"/>',
  branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="6" r="2"/><path d="M6 7v10m12-9v1a5 5 0 0 1-5 5H6"/>',
  stack: '<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  activity: '<path d="M2 12h5l2-6 4 12 2-6h7"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3h.01"/>',
  box: '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8m-4-3v3M7 8h10"/>',
  settings: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="currentColor"/><circle cx="15" cy="12" r="2" fill="currentColor"/><circle cx="11" cy="18" r="2" fill="currentColor"/>',
  team: '<circle cx="9" cy="7" r="3"/><path d="M3 19v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2M16 4a3 3 0 0 1 0 6m1 3a4 4 0 0 1 4 4v2"/>',
  graph: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4H6v4m6-4h6v4"/>',
  x: '<path d="m6 6 12 12M18 6 6 18"/>',
};

function icon(name) {
  return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || paths.grid) + '</svg>';
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, symbol => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[symbol]));
}

function initialState(projectId) {
  const project = projects[projectId];
  const agents = structuredClone(project.agents);
  return {
    page: 'workbench', tab: 'overview', selectedId: project.tasks[0].id, role: 'qa', filter: 'all', search: '',
    rules: Object.fromEntries(project.rules.map(rule => [rule.id, true])), automationEvent: '',
    mobileTab: 'chat', notifiedVersion: 'R3', phoneFeedback: '',
    agents, workflow: projectId === 'activity' ? workflowUi.initial(agents) : null, agentRuns: [], runView: null, nodeView: null,
    sessions: {}, connectionCheck: '', connectionMode: 'normal', connectionResult: null,
    tasks: project.tasks.map(task => ({
      ...task,
      history: task.id === 'FEAT-301' ? [
        { actor: '联合验收', text: 'R3 的 7 项 HTTP 与 1 项界面验收通过', time: '10:24' },
        { actor: '研发', text: '提交三仓候选组合 R3，并关联各仓草稿 PR', time: '10:11' },
        { actor: '产品', text: '确认可报名规则、过滤分页顺序及兼容范围', time: '09:42' },
      ] : [{ actor: task.source, text: '记录来源并创建任务', time: task.age }],
    })),
  };
}

function loadWorkspace() {
  const states = Object.fromEntries(Object.keys(projects).map(id => [id, initialState(id)]));
  let activeProject = 'activity';
  try {
    const saved = JSON.parse(sessionStorage.getItem(storageKey));
    if (Object.hasOwn(projects, saved?.activeProject)) activeProject = saved.activeProject;
    for (const id of Object.keys(projects)) {
      const existing = saved?.states?.[id] || (id === 'activity' && !saved?.states ? saved : null);
      if (existing?.tasks?.length && Object.hasOwn(pageLabels, existing.page)) states[id] = { ...states[id], ...existing };
    }
    const existingFeature = states.activity.tasks.find(task => task.id === 'FEAT-301');
    if (existingFeature && !existingFeature.sourceRepo) existingFeature.sourceRepo = 'event-web-sample';
  } catch {
    // The prototype can also run with browser storage disabled.
  }
  return { activeProject, states };
}

const pageLabels = { workbench: '工作台', approvals: '审批收件箱', team: 'Agent 团队', workflow: '流程模板', automation: '自动化', project: '项目设置', connections: '连接与集成', mobile: '手机预览' };
const workspace = loadWorkspace();
const currentProject = () => projects[workspace.activeProject];
let state = workspace.states[workspace.activeProject];
let toastTimer;
let previousFocus;

function saveState() {
  try {
    sessionStorage.setItem(storageKey, JSON.stringify(workspace));
  } catch {
    // Keep the currently open preview usable.
  }
}

const selected = () => state.tasks.find(task => task.id === state.selectedId) || state.tasks[0];
const feature = () => state.tasks.find(task => task.id === 'FEAT-301');
const version = task => 'R' + (task.rev || 1);
const isReview = task => ['qa', 'ops'].includes(task.stage);
const hasCurrentEvidence = task => task.evidence === task.rev;
const canApprove = task => isReview(task) && task.stage === state.role && hasCurrentEvidence(task) && (task.stage !== 'ops' || task.qaVersion === task.rev);
const canEditTeam = () => state.role === 'owner';
const canRunAgents = () => ['owner', 'developer'].includes(state.role);
const currentAgentRun = () => state.agentRuns[0];
const activeAgentRun = () => currentAgentRun() && currentAgentRun().phase !== 'complete' ? currentAgentRun() : null;
const viewedAgentRun = () => state.agentRuns.find(run => run.id === state.runView) || currentAgentRun();
const primaryRepo = () => currentProject().repos.find(repo => repo.name === currentProject().sampleRepo);
const repoIdentity = repo => repo.host + '/' + repo.path;
const taskRepo = task => currentProject().repos.find(repo => task.repoKey
  ? repoIdentity(repo) === task.repoKey : repo.name === (task.sourceRepo || task.repo)) || primaryRepo();
const draftLabel = task => taskRepo(task).provider === 'GitLab' ? '草稿 MR' : '草稿 PR';
const currentNode = () => state.page === 'workbench' && selected().id === 'FEAT-301' && state.tab === 'collaboration'
  ? workflowUi.implementations.find(node => node.id === state.nodeView) : undefined;
const nodeAttempts = (run, node) => run?.nodeAttempts?.[node.id] || [];
const taskAttempts = task => {
  const attempts = state.sessions[task.id];
  // Older previews stored only the latest session for each task.
  return Array.isArray(attempts) ? attempts : attempts ? [attempts] : [];
};
const currentSession = () => {
  const node = currentNode();
  return node ? nodeAttempts(viewedAgentRun(), node)[0] : taskAttempts(selected())[0];
};
const connectionProblem = repo => state.connectionResult?.host === repo.host && state.connectionResult.mode !== 'normal' ? state.connectionResult.mode : null;

function switchProject(id, page = state.page) {
  if (!Object.hasOwn(projects, id) || id === workspace.activeProject) return;
  workspace.activeProject = id;
  state = workspace.states[id];
  state.page = page;
  clearTimeout(toastTimer);
  document.querySelector('#toast').hidden = true;
  document.querySelector('#announcement').textContent = '';
}

function note(task, actor, text) {
  task.history.unshift({ actor, text, time: '刚刚' });
}

function notice(message) {
  const toast = document.querySelector('#toast');
  toast.innerHTML = icon('check') + '<span>' + escapeHtml(message) + '</span>';
  toast.hidden = false;
  document.querySelector('#announcement').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 3500);
}

function badge(stage, task) {
  const [baseLabel, color] = demo.status[stage] || demo.status.queued;
  const label = stage === 'draft' && task ? draftLabel(task) : baseLabel;
  return '<span class="badge badge-' + color + '"><span aria-hidden="true"></span>' + label + '</span>';
}

function button(label, action, options = {}) {
  const { kind = 'secondary', value, glyph, disabled = false } = options;
  return '<button type="button" class="btn btn-' + kind + '" data-action="' + action + '"' +
    (value !== undefined ? ' data-value="' + escapeHtml(value) + '"' : '') +
    (disabled ? ' disabled' : '') + '>' + (glyph ? icon(glyph) : '') + escapeHtml(label) + '</button>';
}

function tileIcon(name, tone = 'green') {
  return '<span class="tile-icon tile-' + tone + '">' + icon(name) + '</span>';
}

function renderSidebar() {
  const count = state.tasks.filter(isReview).length;
  const nav = [
    ['workbench', 'grid'], ['approvals', 'inbox'],
    ['team', 'team'], ['workflow', 'graph'], ['automation', 'loop'], ['project', 'settings'],
  ];
  return '<aside class="sidebar"><div class="wordmark"><span class="brand-icon">' + icon('loop') +
    '</span><strong>MyLoop</strong></div><div class="workspace-switch">' +
    '<span class="workspace-avatar">M</span><div><b>示例工作区</b><small>团队工作区</small></div></div>' +
    '<nav aria-label="主要导航" class="nav">' +
    nav.map(([key, glyph]) => '<button class="nav-link' + (state.page === key ? ' active' : '') + '" data-action="go" data-value="' + key + '" aria-label="' + pageLabels[key] + '"' +
      (state.page === key ? ' aria-current="page"' : '') + '>' + icon(glyph) + '<span>' + pageLabels[key] + '</span>' +
      (key === 'approvals' && count ? '<span class="nav-count">' + count + '</span>' : '') + '</button>').join('') +
    '</nav><div class="sidebar-footer"><div class="prototype-label"><span></span>交互原型</div>' +
    '<button type="button" class="reset-link" aria-label="重置演练" data-action="reset">' + icon('loop') + '<span>重置演练</span></button></div></aside>';
}

function renderTopbar() {
  const projectChoices = Object.entries(projects).map(([id, project]) => '<option value="' + id + '"' +
    (id === workspace.activeProject ? ' selected' : '') + '>' + project.name + '</option>').join('');
  return '<header class="topbar"><div class="breadcrumb"><label class="project-picker">' + icon('folder') +
    '<select aria-label="当前项目" data-role="project-select">' + projectChoices + '</select></label>' +
    '<span class="breadcrumb-divider">/</span><strong>' + pageLabels[state.page] +
    '</strong></div><div class="topbar-actions">' +
    button(state.page === 'mobile' ? '返回工作台' : '手机预览', 'go', { value: state.page === 'mobile' ? 'workbench' : 'mobile', glyph: state.page === 'mobile' ? 'grid' : 'phone' }) +
    '<label class="role-picker"><span class="role-avatar">' + demo.roles[state.role].slice(0, 1) + '</span><span class="role-prefix">当前角色</span>' +
    '<select aria-label="当前角色" data-role="role-select">' + Object.entries(demo.roles).map(([key, label]) =>
      '<option value="' + key + '"' + (key === state.role ? ' selected' : '') + '>' + label + '</option>').join('') +
    '</select></label></div></header>';
}

function pageHeading(title, description, action = '') {
  return '<header class="page-heading"><div><h1>' + title + '</h1><p>' + description + '</p></div>' + action + '</header>';
}

function renderWorkbench() {
  const approvals = state.tasks.filter(isReview);
  const triage = state.tasks.filter(task => task.stage === 'triage').length;
  const stale = state.tasks.filter(task => task.stage === 'stale').length;
  const stats = [
    ['inbox', '待我审批', approvals.filter(task => task.stage === state.role).length, '按当前角色', 'green', 'my'],
    ['activity', '正在推进', state.tasks.filter(task => ['queued', 'running', 'rerun', 'accepted'].includes(task.stage)).length, '排队或执行中', 'blue', 'active'],
    ['alert', '需要关注', triage + stale + state.tasks.filter(task => ['offline', 'returned'].includes(task.stage)).length, '分诊、过期与阻塞', 'amber', 'attention'],
  ];
  return pageHeading('交付工作台', '跟进需求、运行证据和待处理事项。', button('导入工单', 'import', { kind: 'primary', glyph: 'plus' })) +
    '<section class="stats" aria-label="任务概况">' + stats.map(([glyph, label, amount, detail, tone, filter]) =>
      '<button class="stat card" data-action="filter" data-value="' + filter + '">' + tileIcon(glyph, tone) +
      '<span class="stat-content"><span>' + label + '</span><strong>' + amount + '</strong><small>' + detail + '</small></span></button>').join('') +
    '</section><div class="workbench-grid">' + renderQueue() + renderTask(selected()) + '</div>';
}

function matchesFilter(task) {
  if (state.filter === 'my') return task.stage === state.role;
  if (state.filter === 'active') return ['queued', 'running', 'rerun', 'accepted'].includes(task.stage);
  if (state.filter === 'attention') return ['triage', 'stale', 'offline', 'returned'].includes(task.stage);
  if (state.filter === 'delivered') return ['draft', 'done'].includes(task.stage);
  return true;
}

function renderQueue() {
  const filters = { all: '全部', my: '待我审批', active: '推进中', attention: '关注', delivered: '已交付' };
  return '<section class="card queue" aria-label="任务列表"><div class="queue-heading"><div><h2>任务队列</h2><span class="soft-count">' + state.tasks.length + '</span></div>' +
    '<label class="queue-search">' + icon('search') + '<input type="search" aria-label="搜索任务" data-role="task-search" placeholder="搜索任务" value="' + escapeHtml(state.search) + '"></label></div>' +
    '<div class="queue-filters" aria-label="筛选任务">' + Object.entries(filters).map(([key, label]) =>
      '<button type="button" data-action="filter" data-value="' + key + '" aria-pressed="' + (state.filter === key) + '">' + label + '</button>').join('') +
    '</div><div class="queue-list" id="queue-list">' + renderQueueRows() + '</div></section>';
}

function renderQueueRows() {
  const search = state.search.trim().toLowerCase();
  const tasks = state.tasks.filter(task => matchesFilter(task) && [task.id, task.title, task.repo].join(' ').toLowerCase().includes(search));
  if (!tasks.length) return '<div class="empty small">' + icon('search') + '<p>当前条件下没有任务</p>' + button('清除筛选', 'clear-filter', { kind: 'text' }) + '</div>';
  return tasks.map(task => '<button class="queue-row' + (task.id === state.selectedId ? ' selected' : '') + '" data-action="select-task" data-value="' + escapeHtml(task.id) +
    '" aria-pressed="' + (task.id === state.selectedId) + '"><span class="queue-row-meta"><code>' + escapeHtml(task.id) + '</code><span>' + escapeHtml(task.category) +
    '</span></span><strong>' + escapeHtml(task.title) + '</strong><span class="queue-row-footer">' + badge(task.stage, task) +
    '<small>' + escapeHtml(task.age) + '</small></span></button>').join('');
}

function approvalTitle(task) {
  if (task.stage === 'ops') return '这组候选可以进入测试环境吗？';
  return '本轮联合验收结果可以接受吗？';
}

function renderTask(task) {
  const stageTabs = {
    overview: '概览', requirement: '需求', flow: '流程',
    ...(task.id === 'FEAT-301' ? { collaboration: 'Agent 协作' } : { session: 'Agent 运行' }),
    evidence: '验收证据', history: '历史',
  };
  const sections = {
    overview: () => renderOverview(task),
    requirement: () => renderRequirement(task),
    flow: () => renderFlow(task),
    evidence: () => renderEvidence(task),
    history: () => renderHistory(task),
    session: () => {
      const [session, ...history] = taskAttempts(task);
      return systemUi.renderSession({ task, session, history, canOperate: canRunAgents(), button, icon, escapeHtml, badge });
    },
    collaboration: () => {
      const run = viewedAgentRun();
      const node = currentNode();
      if (node && currentSession()) {
        return systemUi.renderSession({
          task, session: currentSession(), canOperate: canRunAgents() && isActiveImplementation(run, node), button, icon, escapeHtml,
          nodeContext: {
            label: node.label, role: run.template.profiles[node.id].name, runId: run.id,
            canContinue: isActiveImplementation(run, node) && workflowUi.isAvailable(run.template.profiles[node.id], state.agents),
            history: nodeAttempts(run, node).slice(1),
          },
        });
      }
      return workflowUi.renderRun({ run, runs: state.agentRuns, workflow: state.workflow, agents: state.agents,
        task, button, canRun: canRunAgents(), escapeHtml, badge });
    },
  };
  return '<article id="task-detail" class="card task-panel" aria-label="任务详情" tabindex="-1"><header class="task-header"><button class="task-list-back" data-action="task-list">回到任务队列</button><div class="task-crumb"><code>' + escapeHtml(task.id) + '</code><span>' +
    escapeHtml(task.category) + '</span>' + badge(task.stage, task) + '</div><h2>' + escapeHtml(task.title) +
    '</h2><div class="task-meta"><span>' + icon('folder') + escapeHtml(task.repo) + '</span><span>' + icon('branch') + escapeHtml(task.source + ' ' + task.ref) +
    '</span>' + (task.rev ? '<span>' + icon('stack') + '候选 ' + version(task) + '</span>' : '') + '</div></header>' +
    '<div class="detail-tabs" aria-label="任务详情视图">' +
    Object.entries(stageTabs).map(([id, label]) => '<button data-action="tab" data-value="' + id + '" aria-pressed="' + (id === state.tab) + '">' + label + '</button>').join('') +
    '</div><div class="task-body">' + (sections[state.tab] || sections.overview)() + '</div></article>';
}

function callout(glyph, tone, title, text, actions = '') {
  return '<section class="callout callout-' + tone + '">' + tileIcon(glyph, tone) +
    '<div><h3>' + title + '</h3><p>' + text + '</p>' +
    (actions ? '<div class="button-group">' + actions + '</div>' : '') + '</div></section>';
}

function renderOverview(task) {
  if (task.id === 'FEAT-301') return renderFeatureOverview(task);
  const draft = draftLabel(task);
  const stageContent = {
    queued: ['clock', 'blue', '已进入队列', '工单范围已确认，可在指定执行机复现并修复。', button('开始模拟执行', 'start-task', { kind: 'primary' }) +
      (task.requirement ? button('查看验收条件', 'tab', { value: 'requirement' }) : '')],
    running: ['activity', 'blue', '执行器正在验证修复', '可查看 Agent 事件，或等待实现后的回归结果。', button('查看 Agent 运行', 'tab', { value: 'session' }) + button('完成模拟执行', 'finish-task', { kind: 'primary' }) + button('模拟检查失败', 'fail-task') + button('暂停', 'pause-task')],
    paused: ['clock', 'amber', '任务已暂停', '当前步骤和过程记录仍可查看。', button('继续执行', 'start-task', { kind: 'primary' })],
    draft: ['check', 'green', draft + ' 已准备', '已附复现和测试回执。代码评审与合并由 ' + taskRepo(task).provider + ' 承接。', button('查看' + draft, 'view-pr', { kind: 'primary' }) + button('查看证据', 'tab', { value: 'evidence' })],
    triage: ['alert', 'amber', '待确认是否受理', task.id === 'REG-017' ? '请确认影响范围，并对照已有缺陷 BUG-128。' : '请确认范围、验收条件和负责人。', button('受理候选', 'accept-triage', { kind: 'primary' }) + (task.id === 'REG-017' ? button('归并至 BUG-128', 'merge-triage') : '')],
    accepted: ['inbox', 'blue', '候选已受理', '可以分派执行或先补充验收规则。', button('开始模拟执行', 'start-task', { kind: 'primary' })],
    duplicate: ['check', 'green', '已归并至 BUG-128', '夜间回归线索仍保留，可从主任务继续跟踪。', button('打开 BUG-128', 'select-task', { value: 'BUG-128' })],
    offline: ['box', 'amber', '等待执行机上线', '团队执行机离线。任务保留在队列，最近一次状态为今天 09:20。', button('模拟执行机恢复', 'runner-online', { kind: 'primary' })],
    returned: ['alert', 'amber', '需要处理失败检查', '失败记录已保留。负责人可以接手或从失败节点重试。', button('从失败节点重试', 'start-task', { kind: 'primary' })],
  };
  const source = {
    'BUG-128': ['第 3 页切换筛选后应回到第 1 页。先保存空页故障的复现记录，再跑分页回归。', '试点标签 myloop-ready · 目标仓 event-web-sample'],
    'REG-017': ['夜间 Chromium 回归观察到筛选后列表为空，演示检查 #17 已保留运行结果。', '候选可能与 BUG-128 重复，分诊后再安排变更。'],
    'DOC-054': ['更新活动聚合接口、依赖检查和异常处理说明，交由项目负责人复核。', '团队执行机恢复后可重新分派。'],
    'REPORT-214': [task.requirement, '手动导入 · 目标仓 report-sample'],
    'TOOL-57': [task.requirement, '手动导入 · GitLab · demo/console-sample'],
  };
  const context = source[task.id] || ['从示例 GitHub 链接导入。请补充验收条件，确认受理后再执行。', '原型会保留导入动作，不访问 GitHub。'];
  return callout(...(stageContent[task.stage] || stageContent.queued)) +
    '<section class="task-section"><div class="section-title"><h3>任务背景</h3></div><p>' + context[0] +
    '</p><p class="muted">' + context[1] + '</p></section>' +
    '<section class="task-section"><div class="section-title"><h3>最近活动</h3></div>' + renderHistory(task, 2) + '</section>';
}

function renderFeatureOverview(task) {
  const actions = button('查看验收证据', 'tab', { value: 'evidence' });
  const stageContent = {
    qa: ['shield', 'green', '等待测试确认', '8 项验收结果均已绑定 ' + version(task) + '。确认后，交给运维决定是否进入测试环境。', button('查看待审材料', 'review', { kind: 'primary' }) + actions],
    ops: ['shield', 'green', '等待运维审批', '测试已接受 ' + version(task) + ' 的结果。需要运维确认目标环境、上线顺序和恢复安排。', button('查看待审材料', 'review', { kind: 'primary' }) + actions],
    stale: ['alert', 'red', '候选已更新，原证据过期', '活动服务已有新版本。旧证据与签核保留在历史，审批需要基于新候选重新进行。', button('重新验收', 'rerun', { kind: 'primary' }) + actions],
    rerun: ['activity', 'blue', '正在重新验收', '当前候选的联合测试正在运行。完成后将重新提交给测试。', button('完成模拟复验', 'finish-rerun', { kind: 'primary' })],
    done: ['check', 'green', '已批准进入测试环境', version(task) + ' 的测试确认与运维决定均已记录。交付仍由现有发布流程接管。', button('查看审批记录', 'review', { kind: 'primary' })],
    returned: ['alert', 'red', '已退回补充材料', '退回原因已记录。重新运行验收后可再次提审。', button('重新验收', 'rerun', { kind: 'primary' }) + button('查看退回原因', 'tab', { value: 'history' })],
    spec: ['inbox', 'amber', '等待产品确认规则', '请确认可报名定义、过滤顺序和旧调用兼容。', button('查看需求规格', 'tab', { value: 'requirement', kind: 'primary' })],
  };
  return callout(...stageContent[task.stage]) + renderFlow(task, true) +
    '<section class="task-section"><div class="section-title"><h3>本次候选</h3><span class="subtle-label">' + version(task) + '  ·  三仓组合</span></div>' + renderRepositories(task) + '</section>' +
    '<section class="task-section demo-actions"><span>原型演练</span>' + button('模拟候选更新', 'update-candidate', { disabled: task.stage === 'rerun' || Boolean(activeAgentRun()) }) +
    button('从规格确认开始', 'start-spec', { disabled: Boolean(activeAgentRun()) }) + '</section>';
}

function renderRequirement(task) {
  if (task.id !== 'FEAT-301') {
    const scenario = task.requirement || (task.id === 'BUG-128' ? '在第 3 页应用新筛选，返回第 1 页并按新条件更新计数。翻页继续沿用已提交条件。' : '确认任务范围、复现条件及交付材料后进入执行。');
    return callout('inbox', 'blue', '受理范围', scenario) + '<section class="task-section"><h3>来源</h3><p>' + escapeHtml(task.source + ' ' + task.ref) + '</p></section>';
  }
  return callout('inbox', task.stage === 'spec' ? 'amber' : 'green', '活动运营能找到还有名额的活动',
    '列表显示剩余名额，运营可筛选仍可报名的活动。改动保留旧客户端行为。', task.stage === 'spec' ?
      button('确认规格', 'confirm-spec', { kind: 'primary', disabled: state.role !== 'product' }) : '') +
    '<section class="task-section"><h3>共同规则</h3><ul class="rule-points"><li>仅进行中且剩余名额大于 0 的活动可报名。超额预订时剩余名额显示为 0。</li>' +
    '<li>先按租户、关键词、状态、可报名条件过滤，然后计算总数并分页。</li><li>旧查询保留原字段。名额服务异常时，新查询返回受控 503，旧查询继续可用。</li>' +
    '<li>点击查询才提交筛选条件，翻页沿用上一次已提交条件。</li></ul>' +
    (task.stage === 'spec' && state.role !== 'product' ? '<p>该决定由产品角色处理。</p>' : '') + '</section>';
}

function renderRepositories(task) {
  return '<div class="repo-grid">' + demo.repos.map(repo => {
    const sha = repo.name === 'events-sample' && task.rev > 3 ? 'demo-' + String(task.rev).padStart(2, '0') : repo.sha;
    return '<div class="repo-item">' + icon('branch') + '<div><strong>' + repo.name + '</strong><small>' + repo.description + '</small></div><code>' + sha + '</code></div>';
  }).join('') + '</div>';
}

function renderFlow(task, compact = false) {
  const featureTask = task.id === 'FEAT-301';
  const stages = featureTask ? [
    ['需求确认', 'spec'], ['三仓准备', 'candidate'], ['联合验收', 'rerun'], ['测试确认', 'qa'],
    ['环境审批', 'ops'], ['交接', 'done'],
  ] : [['获取任务', 'triage'], ['准备执行', 'queued'], ['执行和检查', 'running'], ['交接', 'draft']];
  const mappedStage = { stale: 'rerun', returned: featureTask ? 'rerun' : 'running', offline: 'queued', paused: 'running', accepted: 'queued', duplicate: 'draft' }[task.stage] || task.stage;
  const current = stages.findIndex(([, key]) => key === mappedStage);
  const isDone = ['done', 'draft', 'duplicate'].includes(task.stage);
  return '<section class="task-section flow-section"><div class="section-title"><h3>交付进度</h3>' +
    (compact ? button('查看流程', 'tab', { value: 'flow', kind: 'text' }) : '<span class="subtle-label">' + escapeHtml(task.agent) + '</span>') +
    '</div><ol class="steps">' + stages.map(([name], index) => {
      const completed = index < current || isDone;
      const active = !isDone && index === current;
      return '<li class="' + (completed ? 'complete' : active ? 'current' : '') + '"' + (active ? ' aria-current="step"' : '') +
        '><span class="step-dot">' + (completed ? icon('check') : active ? '<i></i>' : '') + '</span><span>' + name + '</span></li>';
    }).join('') + '</ol></section>' + (compact ? '' : renderFlowDetails(task));
}

function renderFlowDetails(task) {
  const repos = task.id === 'FEAT-301'
    ? '<section class="task-section"><div class="section-title"><h3>三仓执行图</h3><span class="subtle-label">候选 ' + version(task) + '</span></div>' +
      '<div class="graph"><div class="graph-endpoint">已确认的接口与验收条件</div><div class="graph-connector" aria-hidden="true"></div>' +
      '<div class="graph-split">' + demo.repos.map(repo => '<button class="graph-node" data-action="workflow-node" data-value="' + repo.name + '">' +
        icon('branch') + '<strong>' + repo.description + '</strong><code>' + repo.name + '</code></button>').join('') +
      '</div><div class="graph-connector" aria-hidden="true"></div><div class="graph-endpoint">三仓候选齐备后运行联合验收</div></div>' +
      '<p>各仓按共同契约准备变更。联合验收固定本次组合。进入测试环境时按名额服务、活动服务、前端顺序验证。</p></section>'
    : '<section class="task-section"><h3>本次执行</h3><p>准备工作区后复现问题、执行修改和验收，再生成可审查的' + draftLabel(task) + '。</p></section>';
  return repos + '<div class="button-group">' + button('查看当前处理动作', 'tab', { value: 'overview' }) +
    (task.id === 'FEAT-301' ? button('查看 Agent 协作', 'tab', { value: 'collaboration' }) : '') + '</div>';
}

function renderEvidence(task) {
  if (task.id !== 'FEAT-301') {
    const summary = task.stage === 'draft'
      ? task.proof || (task.id === 'BUG-128' ? '修复前，第 3 页切换筛选返回空白。修复后回到第 1 页，两条浏览器回归通过。' : '本轮模拟检查通过，证据已随' + draftLabel(task) + '记录。')
      : task.id === 'REG-017' ? '演示检查 #17，筛选后分页未归零。可与 BUG-128 的复现记录比对。' : '本轮执行结束后将在此显示复现记录、检查结果和候选。';
    return '<div class="section-title"><h3>检查与回执</h3></div>' + callout('activity', 'blue', '验收证据', summary, task.stage === 'draft' ? button('查看' + draftLabel(task), 'view-pr') : '');
  }
  const current = hasCurrentEvidence(task);
  return (!current ? callout('alert', 'red', '下方为保留的历史证据', '受测 R' + task.evidence + '，当前候选 ' + version(task) + '。这些记录无法用于当前审批。') : '') +
    '<div class="section-title"><h3>联合验收</h3><span class="subtle-label">R' + task.evidence + ' · 7 项 HTTP + 1 项 Chromium</span></div>' +
    '<div class="evidence-list">' + demo.evidence.map(item => '<button class="evidence-row" data-action="evidence" data-value="' + item.id + '">' +
      '<code>' + item.id + '</code><span><strong>' + item.name + '</strong><small>' + item.type + '</small></span>' +
      '<span class="evidence-state ' + (current ? 'pass' : 'old') + '">' + icon(current ? 'check' : 'clock') + (current ? '通过' : '已过期') + '</span></button>').join('') +
    '</div><p class="muted evidence-note">所有候选和检查结果均为演示数据。</p>';
}

function renderHistory(task, limit = task.history.length) {
  return '<ol class="history-list">' + task.history.slice(0, limit).map(event =>
    '<li><span class="history-dot"></span><div><strong>' + escapeHtml(event.text) + '</strong><small>' + escapeHtml(event.actor) +
    ' · ' + escapeHtml(event.time) + '</small></div></li>').join('') + '</ol>';
}

function renderApprovals() {
  const task = feature();
  if (!task) return pageHeading('审批收件箱', currentProject().name + '的人工交接。') +
    '<section class="card empty"><h2>本项目暂无待审</h2><p>单仓流程交付带证据的草稿，后续评审在对应仓库平台进行。</p>' +
    button('返回工作台', 'go', { value: 'workbench' }) + '</section>';
  const current = hasCurrentEvidence(task);
  const ready = isReview(task);
  const decisionHint = ready
    ? (canApprove(task) ? '你可以对本候选作出决定。' : '当前由' + demo.roles[task.stage] + '处理。切换演练角色可体验其视图。')
    : current ? '当前状态下没有待处理的审批。' : '候选发生变化，待复验后重新提审。';
  return pageHeading('审批收件箱', '决定、证据与候选版本保持关联。') +
    '<div class="approval-grid"><section class="card approval-queue"><div class="section-title"><h2>活动平台</h2><span class="soft-count">' + Number(ready) + '</span></div>' +
    '<button class="approval-row" data-action="review"><code>FEAT-301</code><strong>' + task.title + '</strong>' + badge(task.stage) + '</button></section>' +
    '<article class="card approval-detail"><div class="task-crumb"><code>' + task.id + '</code>' + badge(task.stage) + '</div><h2>' +
    (ready ? approvalTitle(task) : 'FEAT-301 审批记录') + '</h2><p class="muted">' + decisionHint + '</p>' +
    renderRepositories(task) + '<div class="approval-check"><span>' + icon(current ? 'check' : 'alert') + (current ? '8 项验收通过' : '历史验收证据已过期') +
    '</span>' + button('查看证据', 'jump-evidence', { kind: 'text' }) + '</div>' +
    (task.stage === 'ops' || task.stage === 'done' ? '<div class="approval-environment"><strong>目标环境 · 活动平台集成验证</strong><p>名额服务 → 活动服务 → 运营前端。恢复时先停止前端新调用，再按服务依赖回退。</p></div>' : '') +
    '<div class="button-group">' + (ready ? button('确认并推进', 'approve', { kind: 'primary', disabled: !canApprove(task) }) + button('退回并说明', 'reject', { disabled: !canApprove(task) })
      : button('返回任务', 'select-task', { value: task.id, kind: 'primary' })) + '</div>' +
    '<section class="task-section"><div class="section-title"><h3>决定与记录</h3></div>' + renderHistory(task, 5) + '</section></article></div>';
}

function renderAutomation() {
  const rules = currentProject().rules;
  if (!rules.length) return pageHeading('自动化', currentProject().name + '的工作来源。') +
    '<section class="card empty"><h2>本项目暂无自动化规则</h2><p>使用「导入工单」发起单仓交付。</p>' +
    button('导入工单', 'import', { kind: 'primary', glyph: 'plus' }) + '</section>';
  return pageHeading('自动化', '管理工作来源、周期检查和运行边界。') +
    '<div class="page-stack">' + callout('box', 'green', '团队执行机 · 演练状态', '定时任务由常驻执行环境承接。界面关闭与执行机离线是两个状态。') +
    '<section class="card padded"><div class="section-title"><h2>任务来源</h2><span class="subtle-label">本地模拟</span></div><div class="rule-list">' +
    rules.map(rule => '<article class="rule-row">' + tileIcon(rule.id === 'im' ? 'inbox' : rule.id === 'issues' ? 'branch' : 'clock', 'blue') +
      '<div class="rule-main"><h3>' + rule.title + '</h3><p>' + rule.detail + '</p><small>' + rule.cadence + ' · ' + rule.last + '</small></div>' +
      '<div class="rule-actions"><button class="toggle' + (state.rules[rule.id] ? ' on' : '') + '" role="switch" aria-label="' + rule.title + '" aria-checked="' +
      state.rules[rule.id] + '" data-action="toggle-rule" data-value="' + rule.id + '"><span></span></button>' +
      button('模拟触发', 'trigger-rule', { value: rule.id, disabled: !state.rules[rule.id] }) + '</div></article>').join('') +
    '</div>' + (state.automationEvent ? '<div class="inline-result" role="status">' + escapeHtml(state.automationEvent) + '</div>' : '') + '</section>' +
    '<section class="card padded"><div class="section-title"><h2>运行边界</h2></div><div class="key-values"><div><strong>并发任务</strong><span>2 项</span></div>' +
    '<div><strong>单次运行上限</strong><span>30 分钟</span></div><div><strong>自动复试</strong><span>2 次</span></div><div><strong>自动交付终点</strong><span>草稿 PR</span></div>' +
    '</div></section></div>';
}

function renderProject() {
  const project = currentProject();
  const repoRows = project.repos.map(repo => '<div><strong>' + repo.path + '</strong><span>' + repo.provider + ' · ' + repo.host + ' · ' + repo.description + '</span></div>').join('');
  const sources = [...new Set(project.repos.map(repo => repo.provider + ' Issue'))].join(' · ');
  const executors = [...new Set(state.agents.map(agent => agent.executor))].join(' · ');
  const projectInfo = workspace.activeProject === 'activity'
    ? '<div><strong>消息入口</strong><span>飞书 · 示例工作区</span></div><div><strong>验收规范</strong><span>示例验收规则</span></div>'
    : '<div><strong>验收规范</strong><span>Issue 验收条件 · 项目检查</span></div>';
  return pageHeading('项目设置', project.name + '的仓库、职责与交付范围。') +
    '<div class="page-stack"><section class="card padded"><div class="section-title"><h2>已绑定仓库</h2><span class="subtle-label">' + project.repos.length + ' 个仓库</span></div>' +
    '<div class="key-values">' + repoRows + '</div></section><section class="card padded"><div class="section-title"><h2>交付设置</h2><span class="subtle-label">' + project.workflowLabel + '</span></div>' +
    '<div class="key-values"><div><strong>工作源</strong><span>' + sources + '</span></div>' +
    '<div><strong>执行器</strong><span>' + escapeHtml(executors) + '</span></div>' + projectInfo + '</div><div class="button-group">' +
    button('连接与集成', 'go', { value: 'connections', kind: 'primary' }) + button('管理 Agent 团队', 'go', { value: 'team' }) +
    button('查看流程模板', 'go', { value: 'workflow' }) + '</div></section>' +
    '<section class="card padded"><div class="section-title"><h2>角色与决定</h2></div><div class="key-values"><div><strong>产品</strong><span>确认需求规则和验收口径</span></div>' +
    '<div><strong>研发</strong><span>接手执行、复跑和提交候选草稿</span></div><div><strong>测试</strong><span>接受联合证据或退回</span></div>' +
    '<div><strong>运维</strong><span>独立批准指定候选进入测试环境</span></div><div><strong>项目负责人</strong><span>配置 Agent 和发布流程模板</span></div>' +
    '<div><strong>观察者</strong><span>查看可见状态</span></div></div></section></div>';
}

function renderMobile() {
  const task = feature();
  if (!task) return pageHeading('手机预览', currentProject().name + '的任务状态。') +
    '<section class="card padded"><div class="section-title"><h2>' + escapeHtml(selected().title) + '</h2>' + badge(selected().stage, selected()) +
    '</div><p class="muted">' + escapeHtml(selected().id) + ' · ' + escapeHtml(selected().repo) + '</p></section>';
  const renderer = window.renderMyLoopMobile;
  return renderer ? renderer({
    stage: task.stage, version: version(task), notifiedVersion: state.notifiedVersion,
    selectedId: state.selectedId, role: state.role, mobileTab: state.mobileTab,
    phoneFeedback: state.phoneFeedback, escaped: escapeHtml,
  }) : '<div class="empty"><p>手机预览暂未载入。</p></div>';
}

function renderProjectWorkflow() {
  if (state.workflow) return workflowUi.renderTemplate({ workflow: state.workflow, agents: state.agents, canEdit: canEditTeam(), button, escapeHtml, pageHeading });
  const project = currentProject();
  const task = project.tasks[0];
  return pageHeading('流程模板', project.name + ' · 单仓交付。') +
    '<section class="card padded"><div class="section-title"><h2>单仓交付</h2><span class="subtle-label">' + task.repo + '</span></div>' +
    '<div class="workflow-diagram"><div class="workflow-step">手动导入 Issue</div><div class="workflow-step">确认验收条件</div>' +
    '<div class="workflow-step">Agent 实现</div><div class="workflow-step">项目检查</div><div class="workflow-step">' + draftLabel(task) + '交给' + taskRepo(task).provider + '评审</div></div>' +
    '<div class="button-group workflow-actions">' + button('查看 ' + task.id, 'select-task', { value: task.id }) + '</div></section>';
}

function renderConnections() {
  const project = currentProject();
  const connections = [];
  for (const repo of project.repos) {
    let connection = connections.find(item => item.host === repo.host && item.provider === repo.provider);
    if (!connection) {
      const problem = connectionProblem(repo);
      const status = problem === 'readonly' ? '仅可读取' : problem === 'unreachable' ? '实例不可达' : '';
      connection = { provider: repo.provider, host: repo.host, repos: [], status };
      connections.push(connection);
    }
    connection.repos.push(repo.path);
  }
  const channels = [
    ['飞书', '演练群聊触发、状态通知，审批在登录后的手机页面完成。'],
    ['钉钉', '按租户验证群内触发、通知和跳转；卡片审批作为单独能力检查。'],
    ['企微', '先验证通知和个人身份关联；可交互渠道再验证群触发和审批入口。'],
  ];
  return systemUi.renderConnections({
    projectName: project.name, connections, agents: state.agents.map(agent => agent.executor),
    imChannels: channels.map(([name, detail]) => ({ name, detail, status: project.channels?.[name] || '未配置' })),
    checkResult: state.connectionCheck, checkMode: state.connectionMode, canCheck: canEditTeam(), button, icon, escapeHtml, pageHeading,
  });
}

function render() {
  saveState();
  const pages = {
    workbench: renderWorkbench, approvals: renderApprovals, automation: renderAutomation, project: renderProject, mobile: renderMobile,
    team: () => teamUi.render({ agents: state.agents, canEdit: canEditTeam(), escapeHtml, icon, button, pageHeading }),
    workflow: renderProjectWorkflow, connections: renderConnections,
  };
  root.innerHTML = '<a class="skip-link" href="#main">跳到主内容</a><div class="app-shell">' + renderSidebar() +
    '<div class="app-content">' + renderTopbar() + '<main id="main" tabindex="-1" class="main main-' + state.page + '">' + pages[state.page]() + '</main></div></div>';
}

function openModal(title, body) {
  previousFocus = document.activeElement;
  dialog.innerHTML = '<div class="modal-heading"><h2 id="modal-title">' + title + '</h2><button class="icon-button" aria-label="关闭" data-action="close-modal">' +
    icon('x') + '</button></div>' + body;
  if (!dialog.open) dialog.showModal();
}

function closeModal() {
  if (dialog.open) dialog.close();
}

function selectTask(id, tab = 'overview', preserveQueue = false) {
  if (!state.tasks.some(task => task.id === id)) return;
  state.selectedId = id;
  state.page = 'workbench';
  state.tab = tab;
  if (!preserveQueue) {
    state.filter = 'all';
    state.search = '';
  }
}

function checkDecision(task, notified) {
  if (!canApprove(task) || notified && notified !== version(task)) {
    notice('当前角色、阶段或候选版本未满足审批条件。');
    return false;
  }
  return true;
}

function prepareDecision(action) {
  const task = feature();
  const notified = state.page === 'mobile' ? state.notifiedVersion : '';
  if (!checkDecision(task, notified)) return;
  const reject = action === 'reject';
  const next = task.stage === 'qa' ? '提交运维审批' : '批准进入活动平台集成验证环境';
  openModal(reject ? '退回并说明' : '确认当前候选', '<form data-form="decision" data-kind="' + action + '" data-rev="' + task.rev +
    '" data-stage="' + task.stage + '"><p>' + (reject ? '退回 ' + version(task) + '，请说明需要补充的内容。' : '对 ' + version(task) + ' 执行「' + next + '」。') +
    '</p>' + renderRepositories(task) +
    (reject ? '<label class="form-label">退回原因<textarea name="reason" required rows="3" maxlength="200" placeholder="例如 AC03 需要补充边界场景"></textarea></label>' : '') +
    '<div class="modal-actions">' + button('取消', 'close-modal') + '<button class="btn btn-primary" type="submit">' + (reject ? '确认退回' : '确认') + '</button></div></form>');
}

function submitDecision(form) {
  const task = feature();
  const notified = state.page === 'mobile' ? state.notifiedVersion : '';
  if (Number(form.dataset.rev) !== task.rev || form.dataset.stage !== task.stage || !checkDecision(task, notified)) {
    closeModal();
    notice('候选或审批阶段已变化，请查看当前状态。');
    return;
  }
  if (form.dataset.kind === 'reject') {
    const reason = String(new FormData(form).get('reason') || '').trim();
    if (!reason) return;
    note(task, demo.roles[state.role], '退回 ' + version(task) + '。' + reason);
    task.qaVersion = null;
    task.stage = 'returned';
    state.phoneFeedback = '退回已记录，任务等待补充材料。';
  } else if (task.stage === 'qa') {
    task.qaVersion = task.rev;
    task.stage = 'ops';
    note(task, '测试', '接受 ' + version(task) + ' 联合验收，提交运维审批');
    state.phoneFeedback = '测试确认已记录，等待运维审批。';
  } else {
    task.stage = 'done';
    note(task, '运维', '批准 ' + version(task) + ' 进入活动平台集成验证环境');
    state.phoneFeedback = '该候选已获测试环境验证批准。';
  }
  closeModal();
  render();
  notice(state.phoneFeedback);
}

function sampleIssue() {
  const repo = primaryRepo();
  return 'https://' + repo.host + '/' + repo.path + (repo.provider === 'GitLab' ? '/-/issues/' : '/issues/') + currentProject().sample.slice(1);
}

function openImport(prefill = '') {
  openModal('导入工单', '<form data-form="import"><p>导入到「' + currentProject().name + '」的已绑定仓库。可使用 GitHub 或 GitLab Issue 链接。</p><label class="form-label">Issue 链接' +
    '<input name="issue" type="url" required value="' + escapeHtml(prefill) + '" placeholder="' + sampleIssue() + '"></label>' +
    '<div class="form-error" role="alert"></div><div class="modal-actions">' + button('使用 ' + currentProject().sample + ' 示例', 'fill-issue') +
    '<button class="btn btn-primary" type="submit">导入</button></div></form>');
}

function submitImport(form) {
  const source = new URL(new FormData(form).get('issue'));
  const gitlabRoute = source.pathname.match(/^\/((?:[^/]+\/)+[^/]+)\/-\/issues\/(\d+)\/?$/);
  const route = gitlabRoute || source.pathname.match(/^\/([^/]+\/[^/]+)\/issues\/(\d+)\/?$/);
  const feedback = form.querySelector('.form-error');
  if (source.protocol !== 'https:' || source.username || source.password || !route) {
    feedback.textContent = '请输入有效的 GitHub 或 GitLab Issue 链接。';
    return;
  }
  const [, path, number] = route;
  const provider = gitlabRoute ? 'GitLab' : 'GitHub';
  const isBoundRepo = repo => repo.provider === provider && repo.host === source.host && repo.path.toLowerCase() === path.toLowerCase();
  const match = Object.entries(projects).find(([, project]) => project.repos.some(isBoundRepo));
  if (!match) {
    feedback.textContent = '该仓库未登记到试点。可以使用当前项目的示例工单。';
    return;
  }
  const [projectId, project] = match;
  if (projectId !== workspace.activeProject) {
    feedback.innerHTML = '<p>该仓库属于「' + project.name + '」。切换项目后可继续确认导入。</p>' +
      button('切换到' + project.name, 'switch-import-project', { value: projectId });
    return;
  }
  const repo = project.repos.find(isBoundRepo);
  const sourceName = provider + ' Issue';
  const existing = state.tasks.find(task => task.source === sourceName && task.ref === '#' + number && isBoundRepo(taskRepo(task)));
  if (existing) {
    selectTask(existing.id);
  } else {
    const newId = 'ISSUE-' + number + '-' + repo.name + '-' + (state.tasks.length + 1);
    state.tasks.push({
      id: newId, title: sourceName + ' #' + number, category: '待确认需求', source: sourceName,
      ref: '#' + number, repo: repo.name, repoKey: repoIdentity(repo), stage: 'triage', agent: '待分派', age: '刚刚',
      history: [{ actor: '桌面导入', text: '从示例链接记录任务，待确认验收条件', time: '刚刚' }],
    });
    selectTask(newId);
  }
  closeModal();
  render();
  notice(existing ? '已定位现有任务 ' + existing.id : '模拟导入完成，等待分诊。');
}

function updateCandidate() {
  if (activeAgentRun()) return;
  const task = feature();
  const old = version(task);
  task.rev += 1;
  task.qaVersion = null;
  task.stage = 'stale';
  note(task, '研发', '活动服务更新为 ' + version(task) + '。' + old + ' 证据与审批已失效');
  state.phoneFeedback = '活动服务候选已更新至 ' + version(task) + '，' + old + ' 的审批已停止。';
  notice('旧审批链接将显示证据已过期。');
}

function openEvidence(id) {
  const item = demo.evidence.find(entry => entry.id === id);
  if (!item) return;
  const task = feature();
  openModal(item.id + ' · ' + item.name, '<div class="evidence-detail"><span class="subtle-label">' + item.type + ' · 受测 R' + task.evidence +
    '</span><h3>预期结果</h3><p>' + item.expect + '</p><h3>实际结果</h3><p>' + item.actual + '</p>' +
    (hasCurrentEvidence(task) ? '' : '<p class="form-error">当前候选版本已更新。该回执仅供历史查看。</p>') +
    '<div class="modal-actions">' + button('关闭', 'close-modal') + '</div></div>');
}

function openPr() {
  const task = selected();
  const repo = taskRepo(task);
  const defect = task.id === 'BUG-128';
  const summary = task.requirement || (defect ? '应用新的筛选条件时重置页码，并补充筛选与翻页组合回归。' : '已汇总本轮改动和交付证据，可由项目负责人继续复核。');
  openModal(draftLabel(task) + ' · ' + escapeHtml(task.title), '<p>模拟交付 · ' + repo.provider + ' · ' + repo.host + '/' + repo.path + '</p><div class="pr-preview"><code>' + escapeHtml(task.repo) +
    ' · 草稿' + (task.rev ? ' · 候选 ' + version(task) : '') + '</code><h3>变更摘要</h3><p>' + escapeHtml(summary) +
    '</p>' + (defect ? '<h3>差异预览</h3><pre class="preview-diff"><span>event-web-sample · 活动列表</span>\n' +
      '<span class="diff-remove">− 应用筛选，保留当前页码</span>\n<span class="diff-add">+ 应用筛选，将当前页码重置为 1</span>\n' +
      '<span class="diff-add">+ 新增第 3 页切换筛选的浏览器回归</span></pre>' : '') +
    '<h3>验证</h3><p>' + escapeHtml(task.proof || (defect ? '故障回归从失败变为通过。打开任务验收证据可核对结论。' : '本轮模拟检查通过。')) +
    '</p></div><div class="modal-actions">' + button('关闭', 'close-modal') + '</div>');
}

function changeTask(stage, text) {
  const task = selected();
  task.stage = stage;
  note(task, '原型演练', text);
}

function sessionEvent(session, title, detail) {
  const time = session.turn ? new Date().toLocaleTimeString('zh-CN', { hour12: false }) : '刚刚';
  if (session.connection === 'online') session.lastSeen = time;
  session.events.unshift({ title, detail, time });
}

function isActiveImplementation(run, node) {
  return run === activeAgentRun() && run?.phase === 'implementation' && !run.done.includes(node.id);
}

function startNodeSession(run, node, reason = '') {
  run.nodeAttempts ||= {};
  const attempts = run.nodeAttempts[node.id] ||= [];
  const previous = attempts[0];
  const attempt = (previous?.attempt || 0) + 1;
  const profile = run.template.profiles[node.id];
  const repo = currentProject().repos.find(item => item.name === node.repo);
  const session = {
    id: run.id + ' · ' + node.repo + ' · 尝试 ' + attempt, repo: repoIdentity(repo), attempt,
    tool: profile.executor, turn: 1, connection: 'online', status: 'running', pending: null, prompt: '', guidance: [], events: [],
  };
  if (previous?.status === 'paused') {
    session.guidance = previous.guidance.filter(item => ['queued', 'pending'].includes(item.status)).map(item => {
      item.status = 'superseded';
      return { text: item.text, by: item.by, mode: 'next', status: 'queued' };
    });
  }
  attempts.unshift(session);
  sessionEvent(session, '运行已开始', reason || '正在准备候选和回归检查。');
  return session;
}

function finishImplementation(id) {
  const run = viewedAgentRun();
  const node = workflowUi.implementations.find(item => item.id === id);
  if (!node || !canRunAgents() || !isActiveImplementation(run, node)) return;
  const profile = run.template.profiles[id];
  if (!workflowUi.isAvailable(profile, state.agents)) return;
  let session = nodeAttempts(run, node)[0];
  if (!session || session.status === 'completed') session = startNodeSession(run, node);
  if (!canInteract(session) || session.pending || session.toolBlocked ||
      session.guidance.some(item => ['pending', 'queued'].includes(item.status))) {
    notice('请先在节点会话处理待办并确认最新状态。');
    return;
  }
  session.status = 'completed';
  sessionEvent(session, '实现已完成', '模拟候选与差异已交给独立评审。');
  run.done.push(id);
  workflowUi.record(run, profile.name + ' · ' + profile.executor, node.label + '已提交模拟候选及差异');
  if (run.done.length === workflowUi.implementations.length) run.phase = 'review';
}

function startTask() {
  const task = selected();
  if (!['queued', 'returned', 'accepted', 'paused'].includes(task.stage)) return;
  const repo = taskRepo(task);
  if (connectionProblem(repo) === 'unreachable') return notice('当前实例不可达。恢复连接后可以重新开始。');
  const attempts = taskAttempts(task);
  const previous = attempts[0];
  const attempt = (previous?.attempt || 0) + 1;
  const started = {
    id: task.id + ' · Run ' + attempt,
    attempt,
    tool: task.agent === '待分派' ? state.agents.find(agent => agent.repos.includes(repo.name))?.executor || '演练执行器' : task.agent,
    connection: 'online',
    status: 'running',
    pending: null,
    prompt: '',
    lastSeen: '刚刚',
    events: [],
  };
  state.sessions[task.id] = [started, ...attempts];
  sessionEvent(started, '运行已开始', '目标 ' + repoIdentity(repo) + '。准备复现并执行检查。');
  changeTask('running', '进入执行，准备复现与检查');
}

function canInteract(session, connection = 'online') {
  const node = currentNode();
  return canRunAgents() && session?.status === 'running' && session.connection === connection &&
    (!node || isActiveImplementation(viewedAgentRun(), node));
}

function canAdvanceSession(session) {
  const node = currentNode();
  return canInteract(session) && (!node || workflowUi.isAvailable(viewedAgentRun().template.profiles[node.id], state.agents));
}

function updateToolDecision(allowed) {
  const session = currentSession();
  if (!canAdvanceSession(session) || session.pending !== 'tool') return;
  session.pending = null;
  session.toolBlocked = !allowed;
  sessionEvent(session, allowed ? '已允许工具调用' : '工具调用已拒绝',
    allowed ? '仅许可本次项目检查。交付仍须等待实际检查结果。' : '本次工具请求结束，由执行者确认替代检查。');
}

function endTaskRun(status, title, detail) {
  const session = currentSession();
  if (!session) return;
  session.status = status;
  session.pending = null;
  sessionEvent(session, title, detail);
}

function phoneCommand() {
  const field = root.querySelector('[data-role="mobile-input"]');
  const raw = field?.value.trim();
  if (!raw) return;
  if (!state.rules.im) {
    state.phoneFeedback = '当前群聊自动化已暂停，恢复后可接收新的请求。';
    return;
  }
  const taskId = /128/.test(raw) ? 'BUG-128' : /301/.test(raw) ? 'FEAT-301' : '';
  if (!taskId) {
    state.phoneFeedback = '请带上工单编号。你可以试试「@MyLoop 查看 FEAT-301」。';
    return;
  }
  state.selectedId = taskId;
  const task = selected();
  if (state.role === 'viewer' && /处理|发起|开始/.test(raw)) {
    state.phoneFeedback = '当前角色可查询任务。发起需要项目权限。';
    return;
  }
  if (/处理|发起|开始/.test(raw)) note(task, '飞书', '收到群聊发起请求，关联已有任务');
  state.phoneFeedback = '已找到 ' + taskId + '「' + task.title + '」，当前' + demo.status[task.stage][0] + '。';
}

function openTeamForm(id) {
  if (!canEditTeam()) return;
  const agent = id ? state.agents.find(item => item.id === id) : {
    id: '', name: '', kind: 'implementation', executor: 'Codex', model: '', skill: '', repos: [], instructions: '', available: true,
  };
  if (!agent) return;
  openModal(id ? '编辑 Agent 角色' : '新建 Agent 角色', teamUi.form({ agent, repos: currentProject().repos.map(repo => repo.name), escapeHtml, button }));
}

function submitTeamForm(form) {
  if (!canEditTeam()) return;
  const input = new FormData(form);
  const fields = ['name', 'kind', 'executor', 'model', 'skill', 'instructions'];
  const profile = Object.fromEntries(fields.map(field => [field, String(input.get(field) || '').trim()]));
  profile.repos = input.getAll('repos').filter(name => currentProject().repos.some(repo => repo.name === name));
  const current = state.agents.find(agent => agent.id === form.dataset.id);
  let error = '';
  if (!profile.name || !profile.instructions || !profile.repos.length) error = '请填写角色名称、职责说明，并至少选择一个仓库。';
  else if (state.agents.some(agent => agent.name.toLowerCase() === profile.name.toLowerCase() && agent.id !== current?.id)) error = '已有同名角色，请修改名称。';
  else if (!['implementation', 'review'].includes(profile.kind) || !['Codex', 'OpenCode'].includes(profile.executor)) error = '请选择有效的职责和执行器。';
  if (error) {
    form.querySelector('.form-error').textContent = error;
    return;
  }
  if (current) Object.assign(current, profile);
  else state.agents.push({ ...profile, id: 'agent-' + (state.agents.length + 1), available: true });
  closeModal();
  render();
  notice('Agent 角色已保存。发布模板后，新运行会采用更新的配置。');
}

function reviewerCanAct(run) {
  return canRunAgents() && run?.phase === 'review' && workflowUi.isAvailable(run.template.profiles.review, state.agents);
}

function returnToCampaign(run, actor, message) {
  run.phase = 'implementation';
  run.done = run.done.filter(id => id !== 'campaign');
  const node = workflowUi.implementations.find(item => item.id === 'campaign');
  if (workflowUi.isAvailable(run.template.profiles[node.id], state.agents)) startNodeSession(run, node, message);
  workflowUi.record(run, actor, message + '。名额服务和前端的完成记录保留。');
}

const actions = {
  go(value) { if (value in pageLabels) state.page = value; },
  'return-desktop'() { state.page = 'workbench'; },
  'select-task'(value, control) { selectTask(value, 'overview', control.classList.contains('queue-row')); },
  'task-list'() {
    const search = root.querySelector('[data-role="task-search"]');
    search?.focus();
    return false;
  },
  'clear-filter'() { state.search = ''; state.filter = 'all'; },
  filter(value) { state.filter = state.filter === value ? 'all' : value; },
  tab(value) { state.tab = value; },
  review() { state.page = 'approvals'; },
  'jump-evidence'() { selectTask('FEAT-301', 'evidence'); },
  'switch-role'(value) { if (value in demo.roles) state.role = value; },
  import() { openImport(); return false; },
  'fill-issue'() {
    dialog.querySelector('input[name="issue"]').value = sampleIssue();
    dialog.querySelector('.form-error').textContent = '';
    return false;
  },
  'switch-import-project'(id) {
    const link = dialog.querySelector('input[name="issue"]').value;
    switchProject(id, 'workbench');
    render();
    openImport(link);
    return false;
  },
  'close-modal'() { closeModal(); return false; },
  approve() { prepareDecision('approve'); return false; },
  reject() { prepareDecision('reject'); return false; },
  evidence(value) { openEvidence(value); return false; },
  'workflow-node'(value) {
    const repo = demo.repos.find(project => project.name === value);
    if (!repo) return false;
    const description = {
      'quota-sample': '交付批量名额接口与零下限规则。联合验收检查 AC01 和服务异常行为。',
      'events-sample': '按共同契约聚合名额，先筛选，再计数和分页。联合验收检查 AC02–AC07。',
      'event-web-sample': '展示名额并保留筛选条件。AC08 用浏览器验证列表、分页及空态。',
    };
    openModal(repo.description + ' · ' + repo.name, '<p>' + description[value] + '</p><div class="modal-actions">' + button('关闭', 'close-modal') + '</div>');
    return false;
  },
  'view-pr'() { openPr(); return false; },
  'update-candidate': updateCandidate,
  rerun() {
    const task = feature();
    if (!['stale', 'returned'].includes(task.stage)) return;
    task.stage = 'rerun';
    note(task, '联合验收', '准备在 ' + version(task) + ' 复跑验收');
  },
  'finish-rerun'() {
    const task = feature();
    if (task.stage !== 'rerun') return;
    task.evidence = task.rev;
    task.stage = 'qa';
    note(task, '联合验收', version(task) + ' 的 8 项模拟复验通过，等待测试确认');
    notice('新候选已重新提审。旧通知仍可查看。');
  },
  'start-spec'() {
    if (activeAgentRun()) return;
    const task = feature();
    task.qaVersion = null;
    task.stage = 'spec';
    note(task, '原型演练', '将任务退回到规格确认阶段');
  },
  'confirm-spec'() {
    if (state.role !== 'product' || feature().stage !== 'spec') return;
    feature().stage = 'rerun';
    note(feature(), '产品', '确认报名规则、兼容条件及分页顺序');
  },
  'start-task': startTask,
  'finish-task'() {
    const task = selected();
    if (task.stage !== 'running') return;
    const problem = connectionProblem(taskRepo(task));
    if (problem) {
      notice(problem === 'readonly' ? '当前连接只读，补足权限后再提交草稿。' : '当前实例不可达。请先恢复连接。');
      return;
    }
    const session = currentSession();
    if (session?.pending || session?.toolBlocked || session?.connection === 'offline') {
      notice('请先恢复连接并处理待办，再完成本次检查。');
      return;
    }
    if (task.proof) {
      task.rev = (task.rev || 0) + 1;
      task.evidence = task.rev;
    }
    const draft = draftLabel(task);
    endTaskRun('completed', '模拟检查完成', '回执已随' + draft + '交给评审。');
    changeTask('draft', '模拟回归通过，' + draft + '已就绪');
    notice(draft + '已准备，可查看交付证据。');
  },
  'fail-task'() {
    if (currentSession()?.connection === 'offline') return notice('连接中断，等待同步检查结果。');
    endTaskRun('failed', '功能回归未通过', '保留失败回执，等待负责人复跑。');
    changeTask('returned', '功能回归检查失败，等待负责人复跑');
  },
  'pause-task'() {
    if (currentSession()?.connection === 'offline') return notice('连接中断，暂无法确认已暂停。');
    endTaskRun('paused', '本次执行已暂停', '保留已有的检查记录。');
    changeTask('paused', '已暂停本次执行，保留检查上下文');
  },
  'accept-triage'() { changeTask('accepted', '确认候选范围，进入待分派队列'); },
  'merge-triage'() {
    changeTask('duplicate', '确认重复线索，归并至 BUG-128');
    note(state.tasks.find(task => task.id === 'BUG-128'), '回归分诊', '关联 REG-017 夜间回归线索');
    notice('已归并至 BUG-128。');
  },
  'runner-online'() { changeTask('queued', '执行机已恢复，等待分派'); },
  'toggle-rule'(value) {
    state.rules[value] = !state.rules[value];
    state.automationEvent = state.rules[value] ? '规则已开启。' : '规则已暂停。';
  },
  'trigger-rule'(value) {
    const id = currentProject().rules.find(rule => rule.id === value)?.target;
    const task = state.tasks.find(item => item.id === id);
    if (!state.rules[value] || !task) return;
    note(task, '自动化演练', '收到重复触发，关联已有任务');
    state.automationEvent = '已找到 ' + id + '，触发记录已关联，无重复建单。';
  },
  'mobile-tab'(value) { state.mobileTab = value; },
  'mobile-issue'(value) {
    if (!state.rules.im) {
      state.phoneFeedback = '当前群聊自动化已暂停。';
      return;
    }
    if (!state.tasks.some(task => task.id === value)) return;
    if (value === 'BUG-128' && state.role === 'viewer') {
      state.phoneFeedback = '当前角色可查询任务。发起需要项目权限。';
      return;
    }
    state.selectedId = value;
    const task = selected();
    state.phoneFeedback = '已找到 ' + value + '，当前' + demo.status[task.stage][0] + '。';
  },
  'mobile-command': phoneCommand,
  'mobile-refresh'() {
    state.notifiedVersion = version(feature());
    state.phoneFeedback = '已打开当前候选 ' + state.notifiedVersion + '。';
    state.mobileTab = 'review';
  },
  'team-new'() { openTeamForm(); return false; },
  'team-edit'(id) { openTeamForm(id); return false; },
  'team-toggle'(id) {
    const agent = state.agents.find(item => item.id === id);
    if (!agent || !canEditTeam()) return;
    agent.available = !agent.available;
    notice(agent.name + (agent.available ? '已恢复分派。' : '已暂停分派。'));
  },
  'workflow-edit'() {
    if (canEditTeam()) state.workflow.draft ||= { ...state.workflow.live.binding };
  },
  'workflow-cancel'() {
    if (!canEditTeam()) return;
    state.workflow.draft = null;
    state.workflow.errors = [];
  },
  'workflow-publish'() {
    const { draft, live } = state.workflow;
    if (!canEditTeam() || !draft) return;
    state.workflow.errors = workflowUi.validate(draft, state.agents);
    if (state.workflow.errors.length) return;
    state.workflow.live = workflowUi.makeTemplate(live.version + 1, draft, state.agents);
    state.workflow.draft = null;
    notice('模板 v' + state.workflow.live.version + ' 已发布。新运行使用此版本。');
  },
  'connection-check'() {
    if (!canEditTeam()) return;
    const repos = currentProject().repos;
    const repo = primaryRepo();
    const mode = state.connectionMode;
    state.connectionResult = { mode, host: repo.host };
    const feedback = {
      normal: '识别 ' + new Set(repos.map(item => item.host)).size + ' 个实例和 ' + repos.length + ' 个已绑定仓库。',
      readonly: repo.host + ' 可读取工单，创建草稿需要补足写入权限。',
      unreachable: repo.host + ' 模拟不可达。保留已有工单与证据，暂停该实例的新动作。',
    };
    state.connectionCheck = '模拟检查结果。' + feedback[mode];
  },
  'open-extension'() {
    const repo = primaryRepo();
    openModal('外部 Agent 权限示例', '<p>扩展接入评审 · ' + escapeHtml(currentProject().name + ' · ' + repoIdentity(repo)) + '</p>' +
      '<div class="key-values"><div><strong>主体</strong><span>独立服务身份，由管理员授予项目范围</span></div>' +
      '<div><strong>可申请</strong><span>发起任务、查询状态、附加产物</span></div>' +
      '<div><strong>人工决定</strong><span>交付审批和合并由对应负责人决定</span></div>' +
      '<div><strong>生命周期</strong><span>验证权限、锁定版本、查看记录、撤销授权</span></div></div>' +
      '<div class="modal-actions">' + button('关闭', 'close-modal') + '</div>');
    return false;
  },
  'session-question'() {
    const session = currentSession();
    if (!canAdvanceSession(session) || session.pending) return;
    session.pending = 'question';
    const node = currentNode();
    session.prompt = node ? {
      frontend: '旧版活动列表没有「可报名」筛选时，需要保留原来的查询参数和默认顺序吗？',
      capacity: '旧版单活动名额接口应保留原字段吗？',
      campaign: '没有传入可报名筛选时，列表的计数是否保持兼容？',
    }[node.id] : selected().id === 'REPORT-214' ? '导出文件名的日期应使用团队所在时区还是 UTC？' : '这次改动是否需要保留已有筛选条件及默认顺序？';
    sessionEvent(session, '需要澄清', session.prompt);
  },
  'session-tool'() {
    const session = currentSession();
    if (!canAdvanceSession(session) || session.pending) return;
    session.pending = 'tool';
    session.toolBlocked = true;
    session.prompt = 'Agent 请求执行本仓已登记的项目检查命令。本次许可仅覆盖该命令。';
    sessionEvent(session, '工具请求待确认', '等待本次工具动作的许可。');
  },
  'session-send'() {
    const session = currentSession();
    if (!canAdvanceSession(session) || session.pending !== 'question') return;
    const reply = root.querySelector('[data-role="session-reply"]')?.value.trim().slice(0, 500);
    if (!reply) {
      notice('请先填写回复。');
      return false;
    }
    session.pending = null;
    sessionEvent(session, demo.roles[state.role] + '已回复', reply);
  },
  'session-tool-approve'() { updateToolDecision(true); },
  'session-tool-deny'() { updateToolDecision(false); },
  'session-disconnect'() {
    const session = currentSession();
    if (!canInteract(session)) return;
    session.connection = 'offline';
    if (!currentNode()) session.lastSeen = '本次断开前';
    sessionEvent(session, '连接断开', '保留已知运行状态和待办，等待重连同步。');
  },
  'session-reconnect'() {
    const session = currentSession();
    if (!canInteract(session, 'offline')) return;
    session.connection = 'online';
    sessionEvent(session, '连接已恢复', '已同步本次运行状态与待办，沿用原会话。');
  },
  'session-cancel'() {
    if (currentNode() || !canInteract(currentSession())) return;
    endTaskRun('cancelled', '取消已确认', '任务等待重新开始，已保留本轮记录。');
    changeTask('paused', '本次执行已取消，任务等待重新开始');
  },
  'node-session-open'(id) {
    const run = viewedAgentRun();
    const node = workflowUi.implementations.find(item => item.id === id);
    if (!node || !run || selected().id !== 'FEAT-301' || state.tab !== 'collaboration') return;
    const session = nodeAttempts(run, node)[0];
    if ((!session || session.status === 'completed') && canRunAgents() &&
        isActiveImplementation(run, node) && workflowUi.isAvailable(run.template.profiles[id], state.agents)) {
      startNodeSession(run, node);
    } else if (!session) return;
    state.nodeView = id;
  },
  'node-session-back'() { state.nodeView = null; },
  'session-guide'(mode) {
    const session = currentSession();
    if (!currentNode() || !canAdvanceSession(session) || !['current', 'next'].includes(mode) ||
        (mode === 'current' && session.tool !== 'Codex')) return;
    const text = root.querySelector('[data-role="session-guidance"]')?.value.trim().slice(0, 500);
    if (!text) {
      notice('请先填写补充指令。');
      root.querySelector('[data-role="session-guidance"]')?.focus();
      return false;
    }
    const by = demo.roles[state.role];
    const current = mode === 'current';
    session.guidance.push({ text, by, mode, status: current ? 'pending' : 'queued', ...(current ? { turn: session.turn } : {}) });
    session.guidanceDraft = '';
    sessionEvent(session, current ? '已提交当前运行，待 Agent 接收' : '补充指令已排到下一轮', by + ' · ' + text);
  },
  'session-receive'() {
    const session = currentSession();
    if (!currentNode() || !canAdvanceSession(session) || session.pending || session.toolBlocked) return;
    const messages = session.guidance.filter(item => item.status === 'pending');
    if (!messages.length) return;
    for (const item of messages) item.status = 'received';
    sessionEvent(session, '当前运行已接收', session.tool + ' 在第 ' + session.turn + ' 轮接收 ' + messages.length + ' 条指令。');
  },
  'session-next-turn'() {
    const session = currentSession();
    if (!currentNode() || !canAdvanceSession(session) || session.pending || session.toolBlocked ||
        session.guidance.some(item => item.status === 'pending')) return;
    const messages = session.guidance.filter(item => item.status === 'queued');
    if (!messages.length) return;
    session.turn += 1;
    for (const item of messages) {
      item.status = 'received';
      item.turn = session.turn;
    }
    sessionEvent(session, '下一轮已开始', session.tool + ' 在第 ' + session.turn + ' 轮接收 ' + messages.length + ' 条排队指令。');
  },
  'session-takeover'() {
    const session = currentSession();
    if (!currentNode() || !canInteract(session)) return;
    openModal('停止并接手', '<p>将停止 <strong>' + escapeHtml(session.id) + '</strong>。会话记录和工作区线索供接手时查看，其他开发节点可以继续。</p>' +
      '<div class="modal-actions">' + button('取消', 'close-modal') +
      button('确认停止并接手', 'session-confirm-takeover', { kind: 'primary', value: session.id }) + '</div>');
    return false;
  },
  'session-confirm-takeover'(id) {
    const session = currentSession();
    if (!currentNode() || !canInteract(session) || session.id !== id) {
      closeModal();
      return;
    }
    session.status = 'paused';
    session.pending = null;
    sessionEvent(session, '运行已停止，由' + demo.roles[state.role] + '接手', '保留本次尝试记录。可以带上下文开始新尝试。');
    closeModal();
  },
  'session-restart'() {
    const node = currentNode();
    const run = viewedAgentRun();
    const previous = currentSession();
    if (!node || !canRunAgents() || !isActiveImplementation(run, node) || previous?.status !== 'paused' ||
        !workflowUi.isAvailable(run.template.profiles[node.id], state.agents)) return;
    const session = startNodeSession(run, node, '已接入尝试 ' + previous.attempt + ' 的工作区与会话记录。');
    session.guidanceDraft = previous.guidanceDraft;
    if (session.guidance.length) sessionEvent(session, '已带入未处理指令', '未确认接收的指令已排队，等待下一轮接收。');
  },
  'session-finish-node'() {
    const node = currentNode();
    if (node) finishImplementation(node.id);
  },
  'open-collaboration'() {
    state.nodeView = null;
    selectTask('FEAT-301', 'collaboration');
  },
  'run-start'() {
    const task = feature();
    if (!canRunAgents() || activeAgentRun() || ['spec', 'rerun'].includes(task.stage)) return;
    const run = workflowUi.createRun(state.workflow.live, state.agentRuns.length + 1);
    state.agentRuns.unshift(run);
    state.runView = run.id;
    state.nodeView = null;
    for (const node of workflowUi.implementations) {
      if (workflowUi.isAvailable(run.template.profiles[node.id], state.agents)) startNodeSession(run, node);
    }
    note(task, 'Agent 协作', run.id + ' 已按模板 v' + run.template.version + ' 启动');
  },
  'run-finish-node': finishImplementation,
  'run-review-return'() {
    const run = activeAgentRun();
    if (!reviewerCanAct(run) || run.loops >= 2) return;
    run.loops += 1;
    returnToCampaign(run, run.template.profiles.review.name, '分页证据不足，退回活动服务实现');
  },
  'run-human-takeover'() {
    const run = activeAgentRun();
    if (!canRunAgents() || !run || !['review', 'handoff'].includes(run.phase) || run.loops < 2) return;
    returnToCampaign(run, demo.roles[state.role], '达到返工上限，已接手活动服务');
  },
  'run-review-pass'() {
    const run = activeAgentRun();
    if (!reviewerCanAct(run)) return;
    run.phase = 'verify';
    workflowUi.record(run, run.template.profiles.review.name, '三仓差异通过独立评审，交给联合验收脚本');
  },
  'run-verify'() {
    const run = activeAgentRun();
    if (!canRunAgents() || run?.phase !== 'verify') return;
    const task = feature();
    const previous = version(task);
    task.rev += 1;
    task.evidence = task.rev;
    task.qaVersion = null;
    task.stage = 'qa';
    run.phase = 'complete';
    run.candidate = version(task);
    workflowUi.record(run, '联合验收脚本', '8 项模拟检查通过，' + run.candidate + ' 交给 QA');
    note(task, 'Agent 协作', run.id + ' 提交 ' + run.candidate + ' 联合证据，' + previous + ' 的审批已失效');
    state.phoneFeedback = run.candidate + ' 已具备模拟联合证据，等待 QA。' + previous + ' 的审批已停止。';
    notice('新候选 ' + run.candidate + ' 已交给 QA。');
  },
  'run-verify-fail'() {
    const run = activeAgentRun();
    if (!canRunAgents() || run?.phase !== 'verify') return;
    if (run.loops >= 2) {
      run.phase = 'handoff';
      workflowUi.record(run, '联合验收脚本', 'AC03 仍失败，已达自动返工上限，等待研发接手');
      return;
    }
    run.loops += 1;
    returnToCampaign(run, '联合验收脚本', 'AC03 未通过，退回活动服务修正筛选与分页');
  },
  reset() {
    openModal('重置演练', '<p>将「' + currentProject().name + '」的任务、配置和演练角色还原到初始状态。</p><div class="modal-actions">' +
      button('取消', 'close-modal') + button('确认重置', 'confirm-reset', { kind: 'primary' }) + '</div>');
    return false;
  },
  'confirm-reset'() {
    state = initialState(workspace.activeProject);
    workspace.states[workspace.activeProject] = state;
    closeModal();
    notice('已还原「' + currentProject().name + '」的初始演练状态。');
  },
};

document.addEventListener('click', event => {
  const control = event.target.closest('[data-action]');
  if (!control || control.disabled) return;
  const action = actions[control.dataset.action];
  if (!action) return;
  const page = state.page;
  const previousNode = state.nodeView;
  const result = action(control.dataset.value, control);
  if (result === false) return;
  render();
  if (page !== state.page) window.scrollTo(0, 0);
  if (control.classList.contains('queue-row') && window.matchMedia('(max-width: 650px)').matches) {
    root.querySelector('#task-detail')?.focus();
    return;
  }
  if (control.dataset.action === 'node-session-open') {
    root.querySelector('.ml-sys-session h2')?.focus();
    return;
  }
  if (control.dataset.action === 'node-session-back') {
    [...root.querySelectorAll('[data-action="node-session-open"]')].find(button => button.dataset.value === previousNode)?.focus();
    return;
  }
  const matching = [...root.querySelectorAll('[data-action]')].find(element =>
    element.dataset.action === control.dataset.action && element.dataset.value === control.dataset.value &&
    !element.disabled && element.getBoundingClientRect().width > 0);
  matching?.focus({ preventScroll: true });
});

document.addEventListener('submit', event => {
  const form = event.target;
  if (form.dataset.form === 'decision') {
    event.preventDefault();
    submitDecision(form);
  }
  if (form.dataset.form === 'import') {
    event.preventDefault();
    submitImport(form);
  }
  if (form.dataset.form === 'agent') {
    event.preventDefault();
    submitTeamForm(form);
  }
});

root.addEventListener('change', event => {
  if (event.target.dataset.role === 'connection-mode') {
    if (canEditTeam() && ['normal', 'readonly', 'unreachable'].includes(event.target.value)) {
      state.connectionMode = event.target.value;
      saveState();
    }
    return;
  }
  if (event.target.dataset.role === 'project-select') {
    switchProject(event.target.value);
    render();
    window.scrollTo(0, 0);
    root.querySelector('[data-role="project-select"]')?.focus({ preventScroll: true });
    return;
  }
  if (event.target.dataset.role === 'workflow-node-agent') {
    if (state.workflow.draft && canEditTeam()) {
      state.workflow.draft[event.target.dataset.node] = event.target.value;
      state.workflow.errors = [];
      root.querySelector('.workflow-errors')?.remove();
      saveState();
    }
    return;
  }
  if (event.target.dataset.role === 'workflow-run-select') {
    state.runView = event.target.value;
    state.nodeView = null;
    render();
    root.querySelector('[data-role="workflow-run-select"]')?.focus({ preventScroll: true });
    return;
  }
  if (event.target.dataset.role !== 'role-select') return;
  state.role = event.target.value;
  render();
  root.querySelector('[data-role="role-select"]')?.focus({ preventScroll: true });
});

root.addEventListener('input', event => {
  if (event.target.dataset.role === 'session-guidance') {
    const session = currentSession();
    if (!currentNode() || !canAdvanceSession(session)) return;
    session.guidanceDraft = event.target.value.slice(0, 500);
    saveState();
    return;
  }
  if (event.target.dataset.role !== 'task-search') return;
  state.search = event.target.value;
  document.querySelector('#queue-list').innerHTML = renderQueueRows();
  saveState();
});

dialog.addEventListener('input', event => {
  if (event.target.name === 'issue') dialog.querySelector('.form-error').textContent = '';
});

root.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.isComposing) return;
  if (event.target.dataset.role === 'session-reply') {
    event.preventDefault();
    if (actions['session-send']() !== false) render();
    return;
  }
  if (event.target.dataset.role !== 'mobile-input') return;
  event.preventDefault();
  phoneCommand();
  render();
  root.querySelector('[data-role="mobile-input"]')?.focus({ preventScroll: true });
});

dialog.addEventListener('close', () => {
  const target = previousFocus?.isConnected ? previousFocus : root.querySelector('#main');
  target?.focus({ preventScroll: true });
});

render();
