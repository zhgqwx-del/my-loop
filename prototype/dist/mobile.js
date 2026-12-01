(function mobilePrototype() {
  window.renderMyLoopMobile = function renderMyLoopMobile(model) {
    const { escaped, stage, version, notifiedVersion, selectedId, role, mobileTab, phoneFeedback } = model;
    const currentVersion = escaped(version || "R3");
    const inviteVersion = escaped(notifiedVersion || version || "R3");
    const isReview = mobileTab === "review";
    const isBug = selectedId === "BUG-128";
    const inviteExpired = !isBug && Boolean(notifiedVersion && version && notifiedVersion !== version);
    const stale = !isBug && (inviteExpired || stage === "stale" || stage === "rerun");
    const issueId = isBug ? "BUG-128" : "FEAT-301";
    const issueTitle = isBug ? "切换筛选后分页空白" : "活动列表显示剩余名额";
    const canDecide = !isBug && !stale && (stage === "qa" || stage === "ops") && role === stage;
    const approver = stage === "ops" ? "运维" : "测试";
    const roleName = { qa: "测试", ops: "运维", product: "产品", developer: "研发", owner: "项目负责人", viewer: "观察者" }[role] || "观察者";
    const decisionStage = stage === "qa" || stage === "ops";
    const state = {
      qa: "等待测试确认", ops: "等待运维审批", stale: "候选已更新", rerun: "联合验收复跑中",
      done: "已批准验证", returned: "已打回", spec: "等待需求确认", running: "执行中",
      draft: "需求草稿", triage: "待分流", offline: "运行环境离线"
    }[stage] || "待处理";
    const outcome = stage === "ops" ? "批准进入测试环境验证" : "将候选和测试回执交给运维审批";
    const noticeTitle = inviteExpired ? "待测试确认 · " + inviteVersion : (isBug ? "已有任务" : state + " · " + currentVersion);
    const noticeText = isBug ? "GitHub Issue #128 已关联同一条任务。" : "三仓候选、联合验收回执和下一步决策已汇总。";
    const checkChips = stale
      ? '<span class="ml-mobile-pill is-alert">需复跑</span>'
      : '<span class="ml-mobile-pill is-green">证据齐全</span>';

    let reviewAlert = "";
    if (inviteExpired) {
      reviewAlert = `<div class="ml-mobile-alert is-alert"><strong>此邀请对应 ${inviteVersion}，当前候选为 ${currentVersion}</strong><p>旧证据已失效。打开当前候选，查看需要复跑的验收项。</p><button type="button" class="ml-mobile-inline" data-action="mobile-refresh">查看当前候选</button></div>`;
    } else if (!isBug && stage === "stale") {
      reviewAlert = `<div class="ml-mobile-alert is-alert"><strong>${currentVersion} 等待联合验收</strong><p>候选已更新。接口回归与浏览器证据需要重新生成。</p></div>`;
    } else if (!isBug && stage === "rerun") {
      reviewAlert = '<div class="ml-mobile-alert is-alert"><strong>正在生成当前候选的证据</strong><p>联合验收复跑结束后会发出新的审批邀请。</p></div>';
    } else if (decisionStage && !canDecide && !isBug) {
      reviewAlert = `<div class="ml-mobile-alert is-muted"><strong>需要${approver}角色</strong><p>当前身份为${roleName}，可查看进度和证据。</p></div>`;
    } else if (stage === "done") {
      reviewAlert = '<div class="ml-mobile-alert is-green"><strong>已记录审批</strong><p>本候选已获准进入测试环境验证。</p></div>';
    } else if (stage === "returned") {
      reviewAlert = '<div class="ml-mobile-alert is-alert"><strong>已打回</strong><p>任务已交回处理人，等待新的候选和复核。</p></div>';
    }

    const context = `<aside class="ml-mobile-context">
      <div class="ml-mobile-kicker"><span class="ml-mobile-dot"></span> H5 协作预览</div>
      <h2>群聊与移动审批</h2>
      <p>群消息提供入口，授权审阅者查看当前候选和证据后，在审批页作出决定。</p>
      <div class="ml-mobile-context-flow">
        <div><span class="ml-mobile-flow-icon">＠</span><span><strong>飞书群</strong><small>触发任务、查询和接收提醒</small></span></div>
        <div><span class="ml-mobile-flow-icon">↗</span><span><strong>当前候选</strong><small>每次审批对应具体候选版本</small></span></div>
        <div><span class="ml-mobile-flow-icon">✓</span><span><strong>审批结果</strong><small>同步到桌面任务与交付记录</small></span></div>
      </div>
      <button type="button" class="ml-mobile-context-back" data-action="return-desktop">返回桌面工作区</button>
    </aside>`;

    const chat = `<div class="ml-mobile-chat" aria-label="飞书群消息">
      <div class="ml-mobile-chat-date">今天</div>
      <div class="ml-mobile-message is-self">
        <span class="ml-mobile-avatar is-person">产</span>
        <div><div class="ml-mobile-sender">示例产品成员</div><div class="ml-mobile-bubble"><b>@MyLoop</b> 查看 ${issueId}</div></div>
      </div>
      <div class="ml-mobile-message">
        <span class="ml-mobile-avatar">M</span>
        <div class="ml-mobile-message-body"><div class="ml-mobile-sender">MyLoop <span>机器人</span></div>
          <article class="ml-mobile-notice">
            <div class="ml-mobile-notice-top"><span class="ml-mobile-dot"></span><span>${noticeTitle}</span></div>
            <h3>${issueTitle}</h3>
            <p>${noticeText}</p>
            <button type="button" class="ml-mobile-card-link" data-action="mobile-tab" data-value="review">${!isBug && (decisionStage || stale) ? "打开审批页" : "查看交付状态"}</button>
          </article>
        </div>
      </div>
      ${phoneFeedback ? `<div class="ml-mobile-message"><span class="ml-mobile-avatar">M</span><div class="ml-mobile-message-body"><div class="ml-mobile-sender">MyLoop <span>机器人</span></div><div class="ml-mobile-bubble" role="status">${escaped(phoneFeedback)}</div></div></div>` : ""}
    </div>
    <div class="ml-mobile-compose">
      <div class="ml-mobile-samples" aria-label="示例任务">
        <button type="button" data-action="mobile-issue" data-value="FEAT-301" aria-pressed="${!isBug}">查看 FEAT-301</button>
        <button type="button" data-action="mobile-issue" data-value="BUG-128" aria-pressed="${isBug}">处理 Issue #128</button>
      </div>
      <div class="ml-mobile-compose-row"><input type="text" data-role="mobile-input" aria-label="飞书群消息" placeholder="@MyLoop 查看 FEAT-301"><button type="button" data-action="mobile-command" aria-label="发送消息">↑</button></div>
    </div>`;

    const evidence = isBug
      ? '<div class="ml-mobile-check-row"><span class="ml-mobile-check-mark">↳</span><span><strong>GitHub Issue #128</strong><small>已关联到同一条任务</small></span></div>'
      : `<div class="ml-mobile-check-row"><span class="ml-mobile-check-mark">↳</span><span><strong>三仓候选</strong><small>quota-sample · events-sample · event-web-sample</small></span></div>
         <div class="ml-mobile-check-row"><span class="ml-mobile-check-mark ${stale ? "is-alert" : ""}">${stale ? "!" : "✓"}</span><span><strong>联合验收</strong><small>${stale ? "接口与浏览器证据待更新" : "8 项判据 · HTTP 与浏览器回执已归档"}</small></span></div>
         <details class="ml-mobile-check-details"><summary>展开验收摘要</summary><p>${stale ? "活动服务候选变化，需复核活动聚合、旧调用兼容和浏览器交付。" : "接口回执覆盖名额下限、可报名状态和旧接口。浏览器验证了名额列、筛选、空态和翻页。"}</p></details>`;

    const review = `<div class="ml-mobile-review">
      <button type="button" class="ml-mobile-inline ml-mobile-review-back" data-action="mobile-tab" data-value="chat">回到群聊</button>
      <div class="ml-mobile-review-id">${issueId}<span></span>${isBug ? "GitHub Issue" : "候选 " + (inviteExpired ? inviteVersion : currentVersion)}</div>
      <h3>${issueTitle}</h3>
      <p class="ml-mobile-review-sub">${isBug ? "缺陷交付状态" : state}</p>
      ${reviewAlert}
      <section class="ml-mobile-evidence" aria-label="审批证据">
        <div class="ml-mobile-evidence-heading"><strong>${isBug ? "来源" : "验收证据"}</strong>${isBug ? "" : checkChips}</div>
        ${evidence}
      </section>
      ${decisionStage && !isBug ? `<div class="ml-mobile-outcome"><span>确认后</span><strong>${outcome}</strong></div>` : ""}
    </div>
    ${(!isBug && (decisionStage || stale)) ? `<footer class="ml-mobile-decision">
      <button type="button" class="mobile-btn ml-mobile-btn-secondary" data-action="reject" ${canDecide ? "" : "disabled"}>打回</button>
      <button type="button" class="mobile-btn ml-mobile-btn-primary" data-action="approve" ${canDecide ? "" : "disabled"}>确认并推进</button>
    </footer>` : ""}`;

    return `<section class="ml-mobile" aria-label="MyLoop 移动协作预览">
      ${context}
      <div class="ml-mobile-device">
        <div class="ml-mobile-screen">
          <div class="ml-mobile-status" aria-hidden="true"><strong>9:41</strong><span></span><i></i></div>
          <header class="ml-mobile-topbar">
            <button type="button" class="ml-mobile-icon-btn" data-action="${isReview ? "mobile-tab" : "return-desktop"}" ${isReview ? 'data-value="chat"' : ""} aria-label="${isReview ? "返回群聊" : "返回桌面"}">‹</button>
            <div><strong>${isReview ? "交付审批" : "示例工作区"}</strong><small>${isReview ? "MyLoop · " + roleName : "飞书群聊 · 原型预览"}</small></div>
            <span class="ml-mobile-avatar ml-mobile-top-avatar" aria-hidden="true">M</span>
          </header>
          <nav class="ml-mobile-tabs" aria-label="移动预览页面">
            <button type="button" data-action="mobile-tab" data-value="chat" aria-current="${!isReview ? "page" : "false"}">群聊</button>
            <button type="button" data-action="mobile-tab" data-value="review" aria-current="${isReview ? "page" : "false"}">审批页</button>
          </nav>
          ${isReview ? review : chat}
        </div>
      </div>
    </section>`;
  };
})();
