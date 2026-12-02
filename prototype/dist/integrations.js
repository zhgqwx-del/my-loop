(function systemPrototype() {
  "use strict";

  function statusLabel(label, tone) {
    return `<span class="badge badge-${tone}"><span aria-hidden="true"></span>${label}</span>`;
  }

  const sessionStatuses = {
    running: ["运行中", "blue"],
    cancelled: ["已取消", "neutral"],
    completed: ["已结束", "green"],
    failed: ["检查失败", "danger"],
    paused: ["已暂停", "warning"]
  };

  const guidanceStatuses = {
    pending: ["待 Agent 接收", "warning"],
    queued: ["已排队", "blue"],
    received: ["Agent 已接收", "green"],
    superseded: ["已转到新尝试", "neutral"]
  };

  function renderConnections({ projectName, connections, agents, imChannels, checkResult, checkMode, canCheck, button, icon, escapeHtml, pageHeading }) {
    const instances = connections.length ? `<div class="ml-sys-instances">${connections.map(({ provider, host, repos, status }) => `<section class="ml-sys-instance">
      <h3>${escapeHtml(provider)}</h3><p><code>${escapeHtml(host)}</code></p>
      ${status ? statusLabel(escapeHtml(status), "warning") : ""}
      <div class="ml-sys-repo-block"><h4>本项目绑定的仓库</h4>${repos.length
        ? `<ul class="ml-sys-repos">${repos.map(repo => `<li><code>${escapeHtml(repo)}</code></li>`).join("")}</ul>`
        : '<p class="ml-sys-note">尚未绑定仓库。</p>'}</div>
    </section>`).join("")}</div>` : '<p class="ml-sys-note">当前项目尚未绑定代码托管连接。</p>';
    const tools = ["Codex", "OpenCode"].map(name => {
      const configured = agents.includes(name);
      return `<li class="ml-sys-line"><strong>${name}</strong>${statusLabel(configured ? "已配置" : "未配置", configured ? "green" : "neutral")}</li>`;
    }).join("");
    const channels = imChannels.length
      ? `<ul class="ml-sys-lines">${imChannels.map(channel => `<li class="ml-sys-line ml-sys-channel">
        <div><strong>${escapeHtml(channel.name)}</strong><p>${escapeHtml(channel.detail)}</p></div>
        <span class="badge badge-neutral">${escapeHtml(channel.status)}</span>
      </li>`).join("")}</ul>`
      : '<p class="ml-sys-note">当前项目暂无消息渠道。</p>';
    const modes = [["normal", "连接正常"], ["readonly", "缺少写入权限"], ["unreachable", "实例不可达"]];
    const checkButton = canCheck ? `<div class="button-group ml-sys-check-actions">
      <select data-role="connection-mode" aria-label="模拟连接条件">${modes.map(([value,label]) => `<option value="${value}"${value === checkMode ? " selected" : ""}>${label}</option>`).join("")}</select>
      ${button("模拟连接检查", "connection-check", { kind: "secondary", glyph: "activity" })}</div>` : "";
    const checkFeedback = checkResult
      ? `<p class="ml-sys-check-feedback" role="status">${escapeHtml(checkResult)}</p>`
      : canCheck ? "" : '<p class="ml-sys-note">连接检查由项目负责人操作。</p>';

    return `${pageHeading("连接与集成", "管理代码托管、开发工具与消息渠道。", checkButton)}
      <div class="ml-sys-stack">
        <section class="card ml-sys-card ml-sys-card-wide" aria-label="代码托管">
          <header class="ml-sys-card-head"><span class="tile-icon tile-green">${icon("branch")}</span><div><h2>代码托管</h2><p>组织连接提供站点与身份，项目绑定具体仓库。</p></div></header>
          <p class="ml-sys-project"><span>当前项目</span><strong>${escapeHtml(projectName)}</strong></p>
          ${instances}
          ${checkFeedback}
        </section>
        <section class="card ml-sys-card" aria-label="开发工具">
          <header class="ml-sys-card-head"><span class="tile-icon tile-green">${icon("box")}</span><div><h2>开发工具</h2><p>按项目设备与 Agent 配置展示执行工具。</p></div></header>
          <ul class="ml-sys-lines">${tools}</ul>
        </section>
        <section class="card ml-sys-card" aria-label="消息渠道">
          <header class="ml-sys-card-head"><span class="tile-icon tile-blue">${icon("inbox")}</span><div><h2>消息渠道</h2><p>查看各渠道可验证的触发、通知和交接方式。</p></div></header>
          ${channels}
        </section>
        <section class="card ml-sys-card ml-sys-extension ml-sys-card-wide" aria-label="扩展接入">
          <header class="ml-sys-card-head"><span class="tile-icon tile-blue">${icon("stack")}</span><div><h2>扩展接入</h2><p>查看扩展申请的能力、作用范围与项目授权。</p></div></header>
          ${button("查看权限示例", "open-extension", { kind: "secondary", glyph: "shield" })}
        </section>
      </div>`;
  }

  function renderSessionEvents(session, escapeHtml) {
    return session.events?.length
      ? `<ol class="ml-sys-event-list">${session.events.map(event => `<li>
          <div class="ml-sys-event-title"><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(event.time)}</small></div>
          <p>${escapeHtml(event.detail)}</p>
        </li>`).join("")}</ol>`
      : '<p class="ml-sys-note">会话事件将在这里显示。</p>';
  }

  function renderGuidanceLog(guidance, escapeHtml) {
    if (!guidance?.length) return '<p class="ml-sys-note">暂无补充指令。</p>';
    return `<ol class="ml-sys-event-list ml-sys-guidance-list">${guidance.map(item => {
      const [label, tone] = guidanceStatuses[item.status] || ["等待状态", "neutral"];
      const target = item.mode === "current" ? "当前轮" : "下一轮";
      const turn = item.turn ? ` · 第 ${escapeHtml(item.turn)} 轮` : "";
      return `<li>
        <div class="ml-sys-event-title">
          <small>${escapeHtml(item.by)} · ${target}${turn}</small>${statusLabel(label, tone)}
        </div>
        <p>${escapeHtml(item.text)}</p>
      </li>`;
    }).join("")}</ol>`;
  }

  function renderSessionHistory(history, escapeHtml, nodeContext) {
    if (!history?.length) return "";
    return `<section class="ml-sys-session-history" aria-label="历史尝试"><h3>历史尝试</h3>
      ${history.map(attempt => {
        const [label, tone] = nodeContext && attempt.status === "paused" ? ["已停止", "warning"] : sessionStatuses[attempt.status] || ["等待状态", "neutral"];
        return `<details class="ml-sys-attempt">
          <summary><span>第 ${escapeHtml(attempt.attempt || 1)} 次尝试</span>
            <code>${escapeHtml(attempt.id)}</code>${statusLabel(label, tone)}
          </summary>
          <div class="ml-sys-attempt-body">
            <p class="ml-sys-note">${nodeContext ? `第 ${escapeHtml(attempt.turn || 1)} 轮 · ` : "执行工具："}${escapeHtml(attempt.tool || "")}</p>
            ${nodeContext ? `<h4>补充指令</h4>${renderGuidanceLog(attempt.guidance, escapeHtml)}` : ""}
            <h4>会话事件</h4>${renderSessionEvents(attempt, escapeHtml)}
          </div>
        </details>`;
      }).join("")}
    </section>`;
  }

  function renderSession({ task, session, nodeContext, history = nodeContext?.history, canOperate, button, icon, escapeHtml }) {
    const running = session?.status === "running";
    const online = session?.connection === "online";
    const canStart = !nodeContext && ["queued", "accepted", "paused", "returned"].includes(task.stage) && !running;
    const canInteract = canOperate && online && (!nodeContext || nodeContext.canContinue);
    const canStop = canOperate && online;
    const title = nodeContext ? "节点会话" : "Agent 会话";
    const start = canStart
      ? button("模拟启动执行", "start-task", { kind: "primary", glyph: "activity", disabled: !canOperate })
      : "";
    const back = nodeContext ? `<div class="ml-sys-session-back">${button("返回 Agent 协作", "node-session-back", { kind: "text" })}</div>` : "";
    const caption = nodeContext
      ? `<code>${escapeHtml(task.id)}</code><span> · </span>${escapeHtml(nodeContext.label)}`
      : `<code>${escapeHtml(task.id)}</code><span> · </span>${escapeHtml(task.title)}`;
    const intro = `${back}<header class="ml-sys-session-head">
      <span class="tile-icon tile-green">${icon("activity")}</span>
      <div><h2 tabindex="-1">${title}</h2><p>${caption}</p></div>
      ${start}
    </header>`;
    if (!session) {
      const empty = canStart ? "启动演练后可查看事件、连接状态和 Agent 提问。" : "该任务暂无可查看的会话记录。";
      return `<section class="ml-sys-session" aria-label="${title}">${intro}<div class="ml-sys-session-empty"><h3>尚无会话</h3><p>${empty}</p></div>${renderSessionHistory(history, escapeHtml, nodeContext)}</section>`;
    }

    const [reported, tone] = nodeContext && session.status === "paused" ? ["已停止 · 待继续", "warning"] : sessionStatuses[session.status] || ["等待状态", "neutral"];
    const nodeSummary = nodeContext ? `<dl class="ml-sys-metadata ml-sys-metadata-session ml-sys-node-metadata">
      <div><dt>运行</dt><dd><code>${escapeHtml(nodeContext.runId)}</code></dd></div>
      <div><dt>Agent 角色</dt><dd>${escapeHtml(nodeContext.role)}</dd></div>
      <div><dt>尝试</dt><dd>第 ${escapeHtml(session.attempt || 1)} 次</dd></div>
      <div><dt>轮次</dt><dd>第 ${escapeHtml(session.turn || 1)} 轮</dd></div>
    </dl>` : "";
    const sessionSummary = `<dl class="ml-sys-metadata ml-sys-metadata-session">
      <div><dt>执行工具</dt><dd>${escapeHtml(session.tool || task.agent)}</dd></div>
      <div><dt>最近运行状态</dt><dd>${statusLabel(reported, tone)}</dd></div>
      <div><dt>实时连接</dt><dd>${statusLabel(online ? "在线" : "已断开", online ? "green" : "warning")}</dd></div>
      <div><dt>最后同步</dt><dd>${escapeHtml(session.lastSeen || "待同步")}</dd></div>
    </dl>
    <div class="ml-sys-session-id"><code>${escapeHtml(session.id)}</code><span>${escapeHtml(nodeContext ? session.repo || task.repo : task.repo)}</span></div>`;

    const pending = running ? session.pending : null;
    let interaction = "";
    if (pending === "question") {
      interaction = `<section class="ml-sys-interaction">
        <h3>Agent 等待回答</h3><p>${escapeHtml(session.prompt)}</p>
        <label class="form-label">回复<input type="text" data-role="session-reply" placeholder="输入本次任务的补充说明" ${canInteract ? "" : "disabled"}></label>
        <div class="button-group">${button("发送回复", "session-send", { kind: "primary", disabled: !canInteract })}</div>
      </section>`;
    } else if (pending === "tool") {
      interaction = `<section class="ml-sys-interaction ml-sys-interaction-tool">
        <h3>工具调用待确认</h3><p>${escapeHtml(session.prompt)}</p><p class="ml-sys-note">决定只作用于本次会话的工具请求。交付审批由项目指定人员处理。</p>
        <div class="button-group">
          ${button("允许本次工具调用", "session-tool-approve", { kind: "primary", disabled: !canInteract })}
          ${button("拒绝调用", "session-tool-deny", { disabled: !canInteract })}
        </div>
      </section>`;
    } else if (running && session.toolBlocked) {
      interaction = '<div class="ml-sys-interaction ml-sys-interaction-tool"><h3>本次检查未获许可</h3><p>可发起新的检查请求，或由研发接手。</p></div>';
    }

    const disconnected = !online
      ? `<div class="ml-sys-offline"><span>${icon("alert")}<span>连接已断开，保留最后一次同步的执行状态。</span></span>
        ${running ? button("模拟重连", "session-reconnect", { glyph: "loop", disabled: !canOperate }) : ""}
      </div>`
      : "";
    const events = `<section class="ml-sys-events" aria-label="会话事件"><h3>会话事件</h3>${renderSessionEvents(session, escapeHtml)}</section>`;

    if (nodeContext) {
      const guidance = session.guidance || [];
      const awaitingReceipt = guidance.some(item => item.status === "pending");
      const queuedGuide = guidance.some(item => item.status === "queued");
      const canReceive = canInteract && !pending && !session.toolBlocked;
      const canAdvance = canReceive && !awaitingReceipt;
      const supportsCurrent = String(session.tool).trim().toLowerCase() === "codex";
      const guidanceHint = supportsCurrent
        ? "本演练配置可将补充交给当前轮，也可排到下一轮。"
        : "本演练配置会在下一轮接收补充。";
      const guidanceEntry = running ? `<div class="ml-sys-guidance-entry">
        <p class="ml-sys-note">${canOperate && !nodeContext.canContinue ? "当前节点暂不能继续，可查看已记录的指令。" : guidanceHint}</p>
        <label class="form-label">补充内容
          <textarea data-role="session-guidance" rows="2" maxlength="500" placeholder="补充约束、举例或调整方向" ${canInteract ? "" : "disabled"}>${escapeHtml(session.guidanceDraft || "")}</textarea>
        </label>
        <div class="button-group">
          ${supportsCurrent ? button("加入当前运行", "session-guide", { value: "current", kind: "primary", disabled: !canInteract }) : ""}
          ${button("排到下一轮", "session-guide", { value: "next", kind: supportsCurrent ? "secondary" : "primary", disabled: !canInteract })}
        </div>
      </div>` : "";
      const guidancePanel = running || guidance.length ? `<section class="ml-sys-interaction ml-sys-guidance" aria-label="补充指令">
        <h3>补充指令</h3>${guidanceEntry}${renderGuidanceLog(guidance, escapeHtml)}
      </section>` : "";
      const demoControls = running && online ? `<div class="ml-sys-demo-actions"><span>原型演练</span><div class="button-group">
        ${awaitingReceipt ? button("模拟 Agent 接收", "session-receive", { kind: "primary", disabled: !canReceive }) : ""}
        ${queuedGuide ? button("模拟进入下一轮", "session-next-turn", { disabled: !canAdvance }) : ""}
        ${!pending && !session.toolBlocked && !awaitingReceipt && !queuedGuide ? button("完成模拟执行", "session-finish-node", { kind: "primary", disabled: !canAdvance }) : ""}
        ${pending ? "" : button("模拟 Agent 提问", "session-question", { disabled: !canInteract }) + button("模拟工具请求", "session-tool", { disabled: !canInteract })}
        ${button("模拟断开", "session-disconnect", { disabled: !canStop })}
      </div></div>` : "";
      const handoff = running
        ? `<div class="ml-sys-node-handoff">${button("停止并接手", "session-takeover", { disabled: !canStop })}</div>`
        : session.status === "paused"
          ? `<div class="ml-sys-node-handoff">${button("带上下文开始新尝试", "session-restart", { kind: "primary", disabled: !canOperate || !nodeContext.canContinue })}</div>`
          : "";

      return `<section class="ml-sys-session" aria-label="${title}">
        ${intro}${nodeSummary}${sessionSummary}${disconnected}${interaction}
        ${guidancePanel}${demoControls}${handoff}${events}${renderSessionHistory(history, escapeHtml, nodeContext)}
      </section>`;
    }

    const controls = running && online
      ? `<div class="ml-sys-demo-actions"><span>原型演练</span><div class="button-group">
          ${pending ? "" : button("完成模拟执行", "finish-task", { kind: "primary", disabled: !canOperate || session.toolBlocked }) + button("模拟 Agent 提问", "session-question", { disabled: !canOperate }) + button("模拟工具请求", "session-tool", { disabled: !canOperate })}
          ${button("模拟断开", "session-disconnect", { disabled: !canOperate })}
          ${button("取消会话", "session-cancel", { kind: "text", disabled: !canOperate })}
        </div></div>`
      : "";

    return `<section class="ml-sys-session" aria-label="Agent 会话">
      ${intro}${sessionSummary}${disconnected}${interaction}
      ${events}
      ${controls}${renderSessionHistory(history, escapeHtml)}
    </section>`;
  }

  window.myLoopSystemUi = { renderConnections, renderSession };
})();
