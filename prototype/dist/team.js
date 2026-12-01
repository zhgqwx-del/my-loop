(function teamPrototype() {
  "use strict";

  const kinds = {
    implementation: { name: "实现 Agent", permission: "仅可修改所选仓库", icon: "branch", tone: "green" },
    review: { name: "评审 Agent", permission: "对所选仓库只读", icon: "shield", tone: "blue" }
  };

  function render({ agents, canEdit, escapeHtml, icon, button, pageHeading }) {
    const create = canEdit ? button("新建 Agent", "team-new", { kind: "primary", glyph: "plus" }) : "";
    const heading = pageHeading("Agent 团队", "查看任务执行者、模型和仓库权限。", create);
    if (!agents.length) {
      const body = canEdit ? "新建一个实现或评审 Agent 开始配置。" : "项目管理员配置角色后会显示在这里。";
      return `${heading}<section class="card ml-team-empty"><h2>暂无 Agent</h2><p>${body}</p></section>`;
    }

    const cards = agents.map(agent => {
      const kind = kinds[agent.kind];
      const details = [
        ["执行工具", agent.executor],
        ["模型", agent.model || "工具默认"],
        ["Skill", agent.skill || "未配置"]
      ].map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
      const repos = agent.repos.length
        ? agent.repos.map(repo => `<li><code>${escapeHtml(repo)}</code></li>`).join("")
        : '<li class="ml-team-repos-empty">尚未选择仓库</li>';
      const availability = agent.available
        ? '<span class="badge badge-green"><span aria-hidden="true"></span>可分派</span>'
        : '<span class="badge badge-neutral"><span aria-hidden="true"></span>已暂停</span>';
      const actions = canEdit
        ? `<footer class="ml-team-card-actions">${button("编辑配置", "team-edit", { value: agent.id })}${button(agent.available ? "暂停分派" : "恢复分派", "team-toggle", { kind: "text", value: agent.id })}</footer>`
        : "";
      return `<article class="card ml-team-card">
        <header class="ml-team-card-header">
          <span class="tile-icon tile-${kind.tone}" aria-hidden="true">${icon(kind.icon)}</span>
          <div class="ml-team-card-title"><h2>${escapeHtml(agent.name)}</h2><p>${kind.name}</p></div>
          ${availability}
        </header>
        <dl class="ml-team-details">${details}</dl>
        <section class="ml-team-scope" aria-label="仓库范围">
          <div class="ml-team-scope-heading"><h3>仓库范围</h3><small>${kind.permission}</small></div>
          <ul>${repos}</ul>
        </section>
        ${agent.instructions ? `<details class="ml-team-instructions"><summary>查看角色指令</summary><p>${escapeHtml(agent.instructions)}</p></details>` : ""}
        ${actions}
      </article>`;
    });
    return `${heading}<section class="ml-team-grid" aria-label="项目 Agent">${cards.join("")}</section>`;
  }

  function form({ agent, repos, escapeHtml, button }) {
    const options = (items, selected) => items.map(([value, label]) =>
      `<option value="${escapeHtml(value)}"${value === selected ? " selected" : ""}>${escapeHtml(label)}</option>`).join("");
    const scope = repos.map(repo => `<label class="ml-team-repo-option">
      <input type="checkbox" name="repos" value="${escapeHtml(repo)}"${agent.repos.includes(repo) ? " checked" : ""}>
      <code>${escapeHtml(repo)}</code>
    </label>`).join("");
    return `<form class="ml-team-form" data-form="agent" data-id="${escapeHtml(agent.id)}">
      <div class="ml-team-form-grid">
        <label class="form-label ml-team-form-full">角色名称
          <input name="name" value="${escapeHtml(agent.name)}" placeholder="例如 活动平台实现 Agent" required>
        </label>
        <label class="form-label">职责
          <select name="kind">${options(Object.entries(kinds).map(([key, kind]) => [key, kind.name]), agent.kind)}</select>
        </label>
        <label class="form-label">执行工具
          <select name="executor">${options([["Codex", "Codex"], ["OpenCode", "OpenCode"]], agent.executor)}</select>
        </label>
        <label class="form-label">模型 <span class="ml-team-form-optional">选填</span>
          <input name="model" value="${escapeHtml(agent.model)}" placeholder="跟随工具默认配置">
        </label>
        <label class="form-label">Skill <span class="ml-team-form-optional">选填</span>
          <input name="skill" value="${escapeHtml(agent.skill)}" placeholder="例如 sample-review">
        </label>
      </div>
      <fieldset class="ml-team-repo-field">
        <legend>仓库范围</legend>
        <p>实现 Agent 仅可修改所选仓库。评审 Agent 对所选仓库只读。</p>
        <div class="ml-team-repo-options">${scope || "<span>当前项目没有可选仓库。</span>"}</div>
      </fieldset>
      <label class="form-label">角色指令
        <textarea name="instructions" rows="3" required placeholder="说明职责、交付内容和遇到阻塞时的处理方式。">${escapeHtml(agent.instructions)}</textarea>
      </label>
      <div class="form-error" role="alert"></div>
      <div class="modal-actions">${button("取消", "close-modal")}<button class="btn btn-primary" type="submit">保存角色</button></div>
    </form>`;
  }

  window.myLoopTeamUi = { render, form };
})();
