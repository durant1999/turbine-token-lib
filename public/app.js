const routeMeta = {
  dashboard: ["工程知识工作区", "工程知识工作台"],
  documents: ["高质量数据集", "论文资料"],
  terms: ["术语词元体系", "术语词元"],
  cases: ["结构化案例语义", "设计案例"],
  review: ["证据治理闭环", "证据审核"],
  guide: ["项目执行方案", "项目说明"],
  schema: ["数据规范中心", "数据规范与质量门"]
};

const statusLabels = {
  approved: "已通过",
  published: "已发布",
  in_review: "审核中",
  reviewing: "审核中",
  needs_resolution: "待裁决",
  candidate: "候选",
  queued: "待解析",
  parsing: "解析中",
  parsed: "待审核",
  rejected: "已拒绝"
};

const categoryLabels = {
  component: "部件/对象",
  surface_region: "表面/区域",
  geometry_parameter: "几何参数",
  physical_quantity: "物理量",
  operating_condition: "工况",
  boundary_condition: "边界条件",
  performance_metric: "性能指标",
  physical_phenomenon: "物理现象",
  method_model: "方法/模型",
  material_process: "材料/工艺",
  symbol_unit: "符号/单位",
  constraint_action: "约束/动作"
};

const caseTypeLabels = { simulation: "仿真", experiment: "试验", hybrid: "混合", reported_design: "报道设计" };
const caseRoleLabels = { baseline: "基准", optimized: "优化", variant: "变体", reference: "参考", unknown: "未判定" };
const actionLabels = { accept: "接受", edit: "编辑", reject: "拒绝", raise_conflict: "提出冲突", defer: "暂缓" };

let database = null;
let activeRoute = location.hash.slice(1) || "dashboard";
let selectedTermId = null;
let selectedCaseId = null;
let selectedEvidenceId = null;
let termFilters = { query: "", category: "all", status: "all" };
let documentFilter = "all";

const workspace = document.querySelector("#workspace");
const modalLayer = document.querySelector("#modal-layer");
const toastRegion = document.querySelector("#toast-region");
const sidebar = document.querySelector(".sidebar");

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function statusBadge(status) {
  return `<span class="badge ${escapeHtml(status)}">${escapeHtml(statusLabels[status] || status)}</span>`;
}

function generatedBadge(item, label = "自动生成") {
  return item?.generatedBy ? `<span class="badge generated">${escapeHtml(label)}</span>` : "";
}

function formatDate(value, withTime = false) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.valueOf())) return escapeHtml(value);
  return new Intl.DateTimeFormat("zh-CN", withTime
    ? { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }
    : { year: "numeric", month: "2-digit", day: "2-digit" }
  ).format(date);
}

function relativeTime(value) {
  const delta = Date.now() - new Date(value).valueOf();
  if (!Number.isFinite(delta)) return "刚刚";
  const minutes = Math.max(1, Math.floor(delta / 60_000));
  if (minutes < 60) return `${minutes}分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}小时前`;
  return `${Math.floor(hours / 24)}天前`;
}

function getDocument(id) {
  return database.documents.find((item) => item.id === id);
}

function getTerm(id) {
  return database.terms.find((item) => item.id === id);
}

function getCase(id) {
  return database.cases.find((item) => item.id === id);
}

function getTargetLabel(evidence) {
  if (evidence.targetType === "term_token") {
    const term = getTerm(evidence.targetId);
    return term ? `${term.canonicalNameZh} · ${term.canonicalNameEn}` : evidence.targetId;
  }
  const bladeCase = getCase(evidence.targetId);
  return bladeCase?.name || evidence.targetId;
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "content-type": "application/json", ...(options.headers || {}) }
  });
  const payload = await response.json().catch(() => ({ ok: false, error: "服务返回格式异常" }));
  if (!response.ok || payload.ok === false) {
    const error = new Error(payload.error || `请求失败（${response.status}）`);
    error.details = payload.details;
    throw error;
  }
  return payload.data ?? payload;
}

async function loadData({ silent = false } = {}) {
  if (!silent) workspace.innerHTML = `<div class="loading-screen" role="status"><div class="loading-mark"><span></span><span></span><span></span></div><p>正在装载数据底座…</p></div>`;
  database = await api("/api/state");
  selectedTermId ||= database.terms[0]?.id;
  selectedCaseId ||= database.cases[0]?.id;
  selectedEvidenceId ||= database.evidence.find((item) => item.reviewStatus !== "approved")?.id || database.evidence[0]?.id;
  updateShellStats();
}

function updateShellStats() {
  const completedDocs = database.documents.filter((item) => ["approved", "reviewing", "parsed"].includes(item.status)).length;
  const progress = Math.round(completedDocs / Math.max(database.documents.length, 1) * 100);
  document.querySelector("#nav-doc-count").textContent = database.documents.length;
  document.querySelector("#nav-review-count").textContent = database.evidence.filter((item) => item.reviewStatus !== "approved").length;
  document.querySelector("#sidebar-progress").textContent = `${progress}%`;
  document.querySelector("#sidebar-progress-bar").style.width = `${progress}%`;
  document.querySelector("#reviewer-chip strong").textContent = database.meta.activeReviewer;
  document.querySelector("#reviewer-chip > span:first-child").textContent = database.meta.activeReviewer.slice(0, 1);
}

function navigate(route) {
  if (!routeMeta[route]) route = "dashboard";
  activeRoute = route;
  if (location.hash !== `#${route}`) history.replaceState(null, "", `#${route}`);
  const [eyebrow, title] = routeMeta[route];
  document.querySelector("#page-eyebrow").textContent = eyebrow;
  document.querySelector("#page-title").textContent = title;
  document.querySelectorAll(".nav-item").forEach((item) => item.classList.toggle("is-active", item.dataset.route === route));
  document.body.className = `route-${route}`;
  sidebar.classList.remove("is-open");
  document.querySelector(".mobile-overlay")?.remove();
  renderRoute();
}

function renderRoute() {
  if (!database) return;
  const renderers = {
    dashboard: renderDashboard,
    documents: renderDocuments,
    terms: renderTerms,
    cases: renderCases,
    review: renderReview,
    guide: renderProjectGuide,
    schema: renderSchema
  };
  renderers[activeRoute]();
  workspace.focus({ preventScroll: true });
}

function metricCard(label, value, unit, foot, tint = "var(--cyan-100)") {
  return `<article class="metric-card" style="--metric-tint:${tint}">
    <div class="metric-top"><span>${escapeHtml(label)}</span><span>↗</span></div>
    <div class="metric-value">${escapeHtml(value)}${unit ? `<small>${escapeHtml(unit)}</small>` : ""}</div>
    <div class="metric-foot">${foot}</div>
  </article>`;
}

function renderDashboard() {
  const approvedTerms = database.terms.filter((item) => item.reviewStatus === "approved").length;
  const caseC2 = database.cases.filter((item) => Number(item.completeness.slice(1)) >= 2).length;
  const approvedEvidence = database.evidence.filter((item) => item.reviewStatus === "approved").length;
  const latestEvents = database.reviewEvents.slice(0, 4);
  const parsedDocs = database.documents.filter((item) => item.parseProgress === 100).length;
  const openReviews = database.evidence.filter((item) => item.reviewStatus !== "approved").length;

  workspace.innerHTML = `<div class="workbench">
    <section class="workspace-hero">
      <div class="portal-rays" aria-hidden="true">
        <span></span><span></span><span></span><span></span><span></span><span></span><span></span><span></span>
      </div>
      <div class="workspace-hero-content">
        <h2>探索工程知识</h2>
        <p>先构建能被机器稳定理解的数据底座：术语词元解决“是否听得懂”，结构化案例解决“是否理解完整设计”。</p>

        <form class="command-composer" id="command-form">
          <div class="composer-context"><span><i></i> 工程知识助手</span><button type="button" data-workspace-route="schema">数据规范 v${escapeHtml(database.meta.schemaVersion)}</button></div>
          <div class="composer-input-row">
            <textarea id="workspace-command" rows="1" aria-label="输入工程知识任务" placeholder="输入任务，例如：查找攻角词元、查看待裁决证据、打开优化叶型案例…"></textarea>
            <button class="composer-submit" type="submit" aria-label="执行任务">→</button>
          </div>
          <div class="command-suggestions" aria-label="快捷任务">
            <button type="button" data-command="查找攻角词元">查一个术语</button>
            <button type="button" data-command="查看待裁决证据">处理证据冲突</button>
            <button type="button" data-command="打开优化叶型设计案例">浏览设计案例</button>
          </div>
        </form>

        <div class="foundation-chain" aria-label="数据底座层级">
          <span><b>01</b> 论文资料</span><i>→</i><span><b>02</b> 术语词元</span><i>→</i><span><b>03</b> 设计案例</span><i>→</i><span><b>04</b> 证据审核</span>
        </div>
      </div>
    </section>

    <section class="workspace-actions" aria-label="核心工作入口">
      <button class="workspace-action tone-source" type="button" data-workspace-route="documents">
        <span class="action-index">01</span><span class="action-copy"><small>高质量数据集</small><strong>论文资料</strong><em>${parsedDocs}/${database.documents.length} 篇已完成解析</em></span><span class="action-arrow">↗</span>
      </button>
      <button class="workspace-action tone-term" type="button" data-workspace-route="terms">
        <span class="action-index">02</span><span class="action-copy"><small>术语词元体系</small><strong>术语词元</strong><em>${approvedTerms}/${database.terms.length} 条已通过审核</em></span><span class="action-arrow">↗</span>
      </button>
      <button class="workspace-action tone-case" type="button" data-workspace-route="cases">
        <span class="action-index">03</span><span class="action-copy"><small>结构化案例语义</small><strong>设计案例</strong><em>${caseC2}/${database.cases.length} 例达到 C2+</em></span><span class="action-arrow">↗</span>
      </button>
      <button class="workspace-action tone-review" type="button" data-workspace-route="review">
        <span class="action-index">04</span><span class="action-copy"><small>证据治理闭环</small><strong>证据审核</strong><em>${openReviews} 个锚点等待处理</em></span><span class="action-arrow">↗</span>
      </button>
    </section>

    <section class="workbench-lower">
      <article class="panel workspace-panel">
        <div class="panel-head"><div><h3>数据生产线</h3><p>用质量门控制从论文到可训练数据的每一步</p></div><button class="button small ghost" type="button" data-workspace-route="schema">查看质量门 →</button></div>
        <div class="pipeline">
          ${[
            ["G0", "来源准入", `${database.documents.length}/${database.documents.length} 篇`, "done"], ["G1", "解析质量", `${parsedDocs}/${database.documents.length} 篇`, "done"], ["G2", "对象身份", `${database.cases.length} 个案例`, "active"],
            ["G3", "字段审核", `${approvedTerms} 条词元`, ""], ["G4", "专家复核", `${openReviews} 项待审`, ""], ["G5", "发布冻结", "版本 0.1", ""]
          ].map(([index, label, count, state]) => `<div class="pipeline-stage ${state}"><div class="pipeline-node">${index}</div><strong>${label}</strong><small>${count}</small></div>`).join("")}
        </div>
      </article>
      <article class="panel workspace-panel">
        <div class="panel-head"><div><h3>最近审核活动</h3><p>人工操作持续写入事件链</p></div><button class="button small ghost" type="button" data-workspace-route="review">全部活动 →</button></div>
        <div class="panel-body activity-list">
          ${latestEvents.map((event) => `<div class="activity-item"><span class="activity-icon">${event.action === "accept" ? "✓" : event.action === "raise_conflict" ? "!" : "✎"}</span><p><strong>${escapeHtml(event.reviewer)}</strong> ${escapeHtml(actionLabels[event.action] || event.action)}<br>${escapeHtml(event.comment)}</p><time>${relativeTime(event.timestamp)}</time></div>`).join("")}
        </div>
      </article>
    </section>
  </div>`;

  const commandForm = workspace.querySelector("#command-form");
  const commandInput = workspace.querySelector("#workspace-command");
  commandForm.addEventListener("submit", (event) => {
    event.preventDefault();
    executeWorkspaceCommand(commandInput.value);
  });
  commandInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      commandForm.requestSubmit();
    }
  });
  workspace.querySelectorAll("[data-command]").forEach((button) => button.addEventListener("click", () => {
    commandInput.value = button.dataset.command;
    executeWorkspaceCommand(button.dataset.command);
  }));
  workspace.querySelectorAll("[data-workspace-route]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.workspaceRoute)));
}

function renderDocuments() {
  const visible = database.documents.filter((item) => documentFilter === "all" || item.status === documentFilter);
  const realDocuments = database.documents.filter((item) => item.sourceType === "pdf");
  const generatedTerms = database.terms.filter((item) => item.generatedBy).length;
  const generatedCases = database.cases.filter((item) => item.generatedBy).length;
  const generatedEvidence = database.evidence.filter((item) => item.generatedBy).length;
  workspace.innerHTML = `<div class="page-stack">
    <div class="section-heading">
      <div><h2>论文资料与解析队列</h2><p>原始论文是唯一事实源；每个词元、数值和案例都必须能回到具体页码与对象。</p></div>
      <div class="section-heading-actions"><button class="button" type="button" id="sync-papers">同步并自动转化</button><button class="button" type="button" id="document-checklist">准入检查清单</button><button class="button primary" type="button" id="add-document">＋ 登记论文</button></div>
    </div>
    <section class="conversion-summary" aria-label="真实论文自动转化结果">
      <div><span class="conversion-kicker">真实论文流水线</span><strong>${realDocuments.length} 篇 PDF 已接入</strong><small>扫描、正文抽取、词元发现、案例重建与证据定位</small></div>
      <div class="conversion-metrics"><span><strong>${generatedTerms}</strong><small>候选词元</small></span><span><strong>${generatedCases}</strong><small>候选案例</small></span><span><strong>${generatedEvidence}</strong><small>证据锚点</small></span></div>
    </section>
    <div class="toolbar">
      <div class="toolbar-group">
        <select class="select" id="document-status-filter" aria-label="按解析状态筛选">
          <option value="all">全部状态</option>
          <option value="queued">待解析</option><option value="parsing">解析中</option><option value="parsed">待审核</option><option value="reviewing">审核中</option><option value="approved">已通过</option><option value="needs_resolution">待裁决</option>
        </select>
      </div>
      <span class="badge parsed">${visible.length} 篇论文</span>
    </div>
    <section class="document-grid">
      ${visible.map((doc) => `<article class="document-card" role="button" tabindex="0" data-document-card="${escapeHtml(doc.id)}" aria-label="查看论文详情：${escapeHtml(doc.title)}">
        <div class="document-card-top"><div><span class="document-id">${doc.year} 年 · ${doc.sourceType === "pdf" ? "真实 PDF" : "Demo 示例"}</span><h3>${escapeHtml(doc.title)}</h3><p>${escapeHtml(doc.citation)}</p></div><div class="card-badges">${doc.sourceType === "pdf" ? `<span class="badge generated">已自动转化</span>` : ""}${statusBadge(doc.status)}</div></div>
        <div class="document-stats"><div class="document-stat"><strong>${doc.pages || "—"}</strong><small>页数</small></div><div class="document-stat"><strong>${doc.termCount || 0}</strong><small>候选词元</small></div><div class="document-stat"><strong>${doc.anchorCount || 0}</strong><small>证据锚点</small></div><div class="document-stat"><strong>${doc.caseCount || 0}</strong><small>设计案例</small></div></div>
        <div class="document-progress"><div class="document-progress-head"><span>${escapeHtml(doc.fileName)}</span><strong>${doc.parseProgress}%</strong></div><div class="progress-track"><i style="width:${Math.min(doc.parseProgress, 100)}%"></i></div></div>
        <div class="document-card-action"><span>查看论文详情</span><strong>→</strong></div>
      </article>`).join("") || `<div class="empty-detail"><span class="empty-symbol">▤</span><strong>当前筛选下没有论文</strong><p>切换状态筛选，或登记新的论文资料。</p></div>`}
    </section>
  </div>`;

  const filter = workspace.querySelector("#document-status-filter");
  filter.value = documentFilter;
  filter.addEventListener("change", () => { documentFilter = filter.value; renderDocuments(); });
  workspace.querySelector("#sync-papers").addEventListener("click", syncPaperDirectory);
  workspace.querySelector("#add-document").addEventListener("click", openDocumentModal);
  workspace.querySelector("#document-checklist").addEventListener("click", openDocumentChecklist);
  workspace.querySelectorAll("[data-document-card]").forEach((card) => {
    const open = () => openDocumentDetail(getDocument(card.dataset.documentCard));
    card.addEventListener("click", open);
    card.addEventListener("keydown", (event) => {
      if (event.key === "Enter" || event.key === " ") { event.preventDefault(); open(); }
    });
  });
}

async function syncPaperDirectory(event) {
  const button = event.currentTarget;
  button.disabled = true;
  button.textContent = "正在解析并转化…";
  try {
    const result = await api("/api/papers/import", { method: "POST", body: "{}" });
    await loadData({ silent: true });
    documentFilter = "all";
    renderDocuments();
    const conversion = result.imported.conversion;
    toast("论文已同步并自动转化", `解析 ${result.scan.parsedCount}/${result.scan.fileCount} 篇；新增词元 ${conversion.termsCreated}、案例 ${conversion.casesCreated}、证据 ${conversion.evidenceCreated}${conversion.casesUpdated ? `，更新案例 ${conversion.casesUpdated}` : ""}。`);
  } catch (error) {
    button.disabled = false;
    button.textContent = "同步并自动转化";
    toast("论文同步失败", error.message, "error");
  }
}

function termDetail(term) {
  if (!term) return `<aside class="detail-panel"><div class="empty-detail"><span class="empty-symbol">词</span><strong>选择一个术语词元</strong><p>查看定义、单位、关系、证据和审核状态。</p></div></aside>`;
  return `<aside class="detail-panel" aria-label="术语详情">
    <div class="detail-head"><h3>${escapeHtml(term.canonicalNameZh)}</h3><p class="english">${escapeHtml(term.canonicalNameEn)}</p><div class="detail-meta">${statusBadge(term.reviewStatus)}${generatedBadge(term, "论文自动生成")}<span class="tag">${escapeHtml(categoryLabels[term.category] || term.category)}</span>${term.symbol ? `<span class="tag">符号 ${escapeHtml(term.symbol)}</span>` : ""}</div></div>
    <div class="detail-body">
      <section class="detail-section"><h4>规范定义</h4><div class="definition-box"><p>${escapeHtml(term.definition)}</p></div></section>
      <section class="detail-section"><h4>适用范围</h4><p>${escapeHtml(term.definitionScope)}</p></section>
      <section class="detail-section"><h4>别名与检索形式</h4><div class="tag-list">${term.aliases.map((item) => `<span class="tag">${escapeHtml(item)}</span>`).join("") || `<span class="tag">暂无别名</span>`}</div></section>
      <section class="detail-section"><h4>量纲与治理</h4><div class="field-grid"><div class="field-card"><small>规范单位</small><strong>${escapeHtml(term.unit || "不适用")}</strong></div><div class="field-card"><small>量纲类型</small><strong>${escapeHtml(term.quantityKind || "非物理量")}</strong></div><div class="field-card"><small>置信度</small><strong>${Math.round(term.confidence * 100)}%</strong></div><div class="field-card"><small>语料出现</small><strong>${term.occurrences} 次</strong></div></div></section>
      <section class="detail-section"><h4>概念关系</h4>${term.relations.length ? term.relations.map((relation) => `<div class="field-card"><small>${escapeHtml(relation.type)}</small><strong>${escapeHtml(relation.label)} → ${escapeHtml(relation.target)}</strong></div>`).join("") : `<p>尚未建立概念关系。</p>`}</section>
      <section class="detail-section"><h4>证据引用</h4><div class="tag-list">${term.evidenceRefs.map((id) => `<button class="tag table-link" type="button" data-evidence-link="${escapeHtml(id)}">${escapeHtml(id)}</button>`).join("") || `<span class="tag">缺少证据</span>`}</div></section>
      ${term.generatedBy ? `<section class="detail-section"><h4>自动转化来源</h4><p>由 ${term.sourceDocumentIds?.length || 0} 篇真实论文发现，当前为候选词元，需通过证据审核后发布。</p></section>` : ""}
    </div>
    <div class="detail-actions"><button class="button" type="button" data-term-edit="${escapeHtml(term.id)}">编辑</button><button class="button primary" type="button" data-term-review="${escapeHtml(term.id)}">查看证据</button></div>
  </aside>`;
}

function renderTerms() {
  const query = termFilters.query.toLowerCase();
  const terms = database.terms.filter((term) => {
    const text = [term.id, term.canonicalNameZh, term.canonicalNameEn, term.symbol, ...(term.aliases || [])].join(" ").toLowerCase();
    return (!query || text.includes(query)) && (termFilters.category === "all" || term.category === termFilters.category) && (termFilters.status === "all" || term.reviewStatus === termFilters.status);
  });
  const selected = getTerm(selectedTermId) || terms[0];
  if (selected && !selectedTermId) selectedTermId = selected.id;

  workspace.innerHTML = `<div class="page-stack">
    <div class="section-heading"><div><h2>术语词元库</h2><p>一个工程概念对应一个稳定词元；别名、符号、单位、范围和证据在同一记录内治理。</p></div><div class="section-heading-actions"><button class="button" type="button" id="term-export">导出当前视图</button><button class="button primary" type="button" id="add-term">＋ 新建词元</button></div></div>
    <div class="toolbar">
      <div class="toolbar-group"><label class="search-field"><span>⌕</span><input id="term-search" type="search" value="${escapeHtml(termFilters.query)}" placeholder="搜索规范名、别名、符号或 ID" /></label>
        <select class="select" id="term-category" aria-label="按分类筛选"><option value="all">全部分类</option>${Object.entries(categoryLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select>
        <select class="select" id="term-status" aria-label="按审核状态筛选"><option value="all">全部状态</option><option value="candidate">候选</option><option value="in_review">审核中</option><option value="approved">已通过</option><option value="needs_resolution">待裁决</option></select>
      </div><span class="badge parsed">${terms.length} / ${database.terms.length} 条</span>
    </div>
    <section class="data-layout">
      <div class="data-table-wrap"><table class="data-table"><thead><tr><th>规范词元</th><th>分类</th><th>符号/单位</th><th>置信度</th><th>审核状态</th><th>更新</th></tr></thead><tbody>
        ${terms.map((term) => `<tr class="${term.id === selected?.id ? "is-selected" : ""}" data-term-row="${escapeHtml(term.id)}"><td><div class="table-primary"><span class="table-primary-icon">词</span><div><button class="table-link" type="button">${escapeHtml(term.canonicalNameZh)}</button><small>${escapeHtml(term.canonicalNameEn)}${term.generatedBy ? " · 论文自动生成" : ""}</small></div></div></td><td>${escapeHtml(categoryLabels[term.category] || term.category)}</td><td>${escapeHtml([term.symbol, term.unit].filter(Boolean).join(" · ") || "—")}</td><td><div class="confidence"><div class="confidence-track"><i style="width:${Math.round(term.confidence * 100)}%"></i></div><span>${Math.round(term.confidence * 100)}%</span></div></td><td>${statusBadge(term.reviewStatus)}</td><td>${formatDate(term.updatedAt)}</td></tr>`).join("") || `<tr><td colspan="6"><div class="empty-detail"><span class="empty-symbol">⌕</span><strong>未找到匹配词元</strong><p>尝试调整关键词或筛选条件。</p></div></td></tr>`}
      </tbody></table></div>
      ${termDetail(selected)}
    </section>
  </div>`;

  const category = workspace.querySelector("#term-category"); category.value = termFilters.category;
  const status = workspace.querySelector("#term-status"); status.value = termFilters.status;
  workspace.querySelector("#term-search").addEventListener("keydown", (event) => { if (event.key === "Enter") { termFilters.query = event.currentTarget.value.trim(); renderTerms(); } });
  category.addEventListener("change", () => { termFilters.category = category.value; renderTerms(); });
  status.addEventListener("change", () => { termFilters.status = status.value; renderTerms(); });
  workspace.querySelectorAll("[data-term-row]").forEach((row) => row.addEventListener("click", () => { selectedTermId = row.dataset.termRow; renderTerms(); }));
  workspace.querySelector("#add-term").addEventListener("click", openTermModal);
  workspace.querySelector("#term-export").addEventListener("click", exportTerms);
  workspace.querySelector("[data-term-edit]")?.addEventListener("click", (event) => openTermModal(getTerm(event.currentTarget.dataset.termEdit)));
  workspace.querySelector("[data-term-review]")?.addEventListener("click", (event) => {
    const evidence = database.evidence.find((item) => item.targetId === event.currentTarget.dataset.termReview);
    if (evidence) { selectedEvidenceId = evidence.id; navigate("review"); } else toast("尚无待审证据", "该词元目前没有已登记的证据锚点。", "error");
  });
  workspace.querySelectorAll("[data-evidence-link]").forEach((button) => button.addEventListener("click", () => { selectedEvidenceId = button.dataset.evidenceLink; navigate("review"); }));
}

function caseScore(bladeCase) {
  const level = Number(bladeCase.completeness.slice(1)) || 0;
  return Math.round(level / 4 * 100);
}

function caseSection(title, count, rows) {
  return `<section class="case-section"><div class="case-section-head"><h3>${escapeHtml(title)}</h3><span>${escapeHtml(count)}</span></div><div class="kv-list">${rows.length ? rows.map(([label, value]) => `<div class="kv-row"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join("") : `<div class="kv-row"><span>尚未报告</span><strong>—</strong></div>`}</div></section>`;
}

function caseCanvas(bladeCase) {
  if (!bladeCase) return `<div class="case-canvas"><div class="empty-detail"><span class="empty-symbol">◇</span><strong>选择一个设计案例</strong><p>查看完整的对象—几何—工况—Run—结果链。</p></div></div>`;
  const document = getDocument(bladeCase.documentRefs[0]);
  const score = caseScore(bladeCase);
  const geometryRows = (bladeCase.geometry.parameters || []).map((item) => [getTerm(item.termId)?.canonicalNameZh || item.label || item.termId, `${item.value ?? "—"} ${item.unit || ""}`]);
  const conditionRows = (bladeCase.condition.values || []).map((item) => [item.label || getTerm(item.termId)?.canonicalNameZh || item.termId, `${item.value ?? "—"} ${item.unit || ""}`]);
  const runRows = (bladeCase.runs || []).map((item) => [item.id, [item.type, item.model, item.mesh].filter(Boolean).join(" · ")]);
  const resultRows = (bladeCase.results || []).map((item) => [item.metric, `${item.value ?? "缺失"} ${item.unit || ""}${item.comparison ? ` · ${item.comparison}` : ""}`]);
  return `<article class="case-canvas">
    <div class="case-hero"><div><h2>${escapeHtml(bladeCase.name)}</h2><p>${escapeHtml(document?.title || "来源待确认")} · 更新于 ${formatDate(bladeCase.updatedAt)}</p><div class="detail-meta">${statusBadge(bladeCase.reviewStatus)}${generatedBadge(bladeCase, "论文自动生成")}<span class="tag">${escapeHtml(caseTypeLabels[bladeCase.caseType] || bladeCase.caseType)}</span><span class="tag">${escapeHtml(caseRoleLabels[bladeCase.caseRole] || bladeCase.caseRole)}</span></div></div><div class="case-score"><strong>${score}%</strong><small>${escapeHtml(bladeCase.completeness)} 完整度</small></div></div>
    <div class="case-chain"><div class="case-chain-item"><small>设计对象</small><strong>${escapeHtml(bladeCase.designObject.component)}</strong></div><div class="case-chain-item"><small>几何构型</small><strong>${escapeHtml(bladeCase.geometry.id)}</strong></div><div class="case-chain-item"><small>工况条件</small><strong>${escapeHtml(bladeCase.condition.id)}</strong></div><div class="case-chain-item"><small>计算批次</small><strong>${bladeCase.runs.length} 个批次</strong></div><div class="case-chain-item"><small>结果数据</small><strong>${bladeCase.results.length} 项结果</strong></div></div>
    <div class="case-sections">
      ${caseSection("几何参数", `${geometryRows.length} 项`, geometryRows)}
      ${caseSection("工况与边界", `${conditionRows.length} 项`, conditionRows)}
      ${caseSection("方法 Run", `${runRows.length} 个`, runRows)}
      ${caseSection("性能结果", `${resultRows.length} 项`, resultRows)}
      ${caseSection("设计约束", `${bladeCase.constraints.length} 项`, bladeCase.constraints.map((value, index) => [`约束 ${index + 1}`, value]))}
      ${caseSection("字段级证据", `${bladeCase.evidenceRefs.length} 条`, bladeCase.evidenceRefs.map((value, index) => [`证据 ${index + 1}`, value]))}
    </div>
    <div class="detail-actions"><button class="button" type="button" data-case-edit="${escapeHtml(bladeCase.id)}">编辑案例</button><button class="button primary" type="button" data-case-evidence="${escapeHtml(bladeCase.id)}">进入证据审核</button></div>
  </article>`;
}

function renderCases() {
  const selected = getCase(selectedCaseId) || database.cases[0];
  if (selected) selectedCaseId = selected.id;
  workspace.innerHTML = `<div class="page-stack">
    <div class="section-heading"><div><h2>设计案例库</h2><p>不是论文摘要，而是可比较的完整设计单元：对象明确、条件清楚、结果归属清晰。</p></div><div class="section-heading-actions"><button class="button" type="button" id="case-rules">身份判定规则</button><button class="button primary" type="button" id="add-case">＋ 新建案例</button></div></div>
    <section class="case-layout">
      <div class="case-list">${database.cases.map((bladeCase) => `<button class="case-card ${bladeCase.id === selected?.id ? "is-selected" : ""}" type="button" data-case-row="${escapeHtml(bladeCase.id)}"><div class="case-card-top">${generatedBadge(bladeCase, "自动")}${statusBadge(bladeCase.reviewStatus)}</div><h3>${escapeHtml(bladeCase.name)}</h3><small>${escapeHtml(getDocument(bladeCase.documentRefs[0])?.title || "来源待确认")}</small><div class="case-card-meta"><span class="completeness">${escapeHtml(bladeCase.completeness)}</span><span class="tag">${escapeHtml(caseTypeLabels[bladeCase.caseType] || bladeCase.caseType)}</span><span class="tag">${bladeCase.evidenceRefs.length}条证据</span></div></button>`).join("")}</div>
      ${caseCanvas(selected)}
    </section>
  </div>`;

  workspace.querySelectorAll("[data-case-row]").forEach((button) => button.addEventListener("click", () => { selectedCaseId = button.dataset.caseRow; renderCases(); }));
  workspace.querySelector("#add-case").addEventListener("click", openCaseModal);
  workspace.querySelector("#case-rules").addEventListener("click", openCaseRules);
  workspace.querySelector("[data-case-edit]")?.addEventListener("click", (event) => openCaseEditModal(getCase(event.currentTarget.dataset.caseEdit)));
  workspace.querySelector("[data-case-evidence]")?.addEventListener("click", (event) => {
    const evidence = database.evidence.find((item) => item.targetId === event.currentTarget.dataset.caseEvidence);
    if (evidence) { selectedEvidenceId = evidence.id; navigate("review"); } else toast("尚无证据锚点", "请先在案例字段上登记来源证据。", "error");
  });
}

function evidenceTypeLabel(type) {
  return { curve_series: "曲线", table_cell: "表格", equation: "公式", text_span: "正文", figure_region: "图像" }[type] || type;
}

function renderReview() {
  const evidence = database.evidence.find((item) => item.id === selectedEvidenceId) || database.evidence[0];
  if (evidence) selectedEvidenceId = evidence.id;
  const doc = evidence ? getDocument(evidence.documentId) : null;
  const bladeCase = evidence?.targetType === "blade_case" ? getCase(evidence.targetId) : null;
  const currentValue = evidence?.fieldPath === "/results/0/value" ? bladeCase?.results?.[0]?.value : "";

  workspace.innerHTML = `<div class="page-stack">
    <div class="section-heading"><div><h2>证据审核工作台</h2><p>左侧选择任务，中间回看原文，右侧核对字段；任何接受、编辑、拒绝或冲突都会生成审核事件。</p></div><div class="section-heading-actions"><span class="badge needs_resolution">${database.evidence.filter((item) => item.reviewStatus === "needs_resolution").length} 个阻断项</span></div></div>
    <section class="review-layout">
      <aside class="review-queue"><div class="review-pane-head"><div><h3>待审核队列</h3><small>${database.evidence.length} 个证据锚点</small></div><span class="badge in_review">人工</span></div><div class="review-list">
        ${database.evidence.map((item) => `<button class="review-item ${item.id === evidence?.id ? "is-selected" : ""}" type="button" data-evidence-row="${escapeHtml(item.id)}"><span class="review-type">${escapeHtml(evidenceTypeLabel(item.type).slice(0, 2))}</span><span><strong>${escapeHtml(getTargetLabel(item))}</strong><small>第 ${item.page} 页 · ${escapeHtml(evidenceTypeLabel(item.type))}证据</small><span style="display:block;margin-top:6px">${statusBadge(item.reviewStatus)}</span></span></button>`).join("")}
      </div></aside>
      <section class="source-viewer"><div class="source-toolbar"><div><strong>${escapeHtml(doc?.fileName || "未选择证据")}</strong><br><span>${escapeHtml(evidence?.locator || "")}</span></div><span>第 ${evidence?.page || "—"} / ${doc?.pages || "—"} 页</span></div>
        ${evidence ? `<div class="paper-stage"><article class="paper-page"><div class="paper-running-head"><span>${escapeHtml(doc?.citation)}</span><span>第 ${evidence.page} 页</span></div><h2>${escapeHtml(doc?.title)}</h2><p class="authors">原文作者信息</p><h3>第三节　结果与讨论</h3><p>${escapeHtml(evidence.contextBefore)}</p><p class="evidence-highlight">${escapeHtml(evidence.quote)}</p><p>${escapeHtml(evidence.contextAfter)}</p>${evidence.type === "curve_series" ? `<div class="mock-figure" aria-label="曲线图示意"></div><p class="figure-caption">图 ${evidence.page + 1}　基准与优化方案的气动性能对比</p>` : ""}<p>此处为受控审核预览。正式系统将呈现原始论文页面及精确的规范化框选区域。</p></article></div>` : `<div class="empty-detail">未选择证据</div>`}
      </section>
      <aside class="review-form"><div class="review-pane-head"><div><h3>字段核验</h3><small>${escapeHtml(evidence?.assignee || "未分配")}</small></div>${evidence ? statusBadge(evidence.reviewStatus) : ""}</div>
        ${evidence ? `<div class="review-form-body">
          <div class="review-target"><small>目标记录</small><strong>${escapeHtml(getTargetLabel(evidence))}</strong></div>
          <div class="inline-fields"><div class="field-card"><small>字段路径</small><strong>${escapeHtml(evidence.fieldPath)}</strong></div><div class="field-card"><small>证据角色</small><strong>${escapeHtml(evidence.supportRole)}</strong></div></div>
          <div class="form-section"><label>原文证据</label><div class="evidence-quote">“${escapeHtml(evidence.quote)}”</div></div>
          <div class="form-section"><label for="review-value">规范化字段值</label><input class="form-control" id="review-value" value="${escapeHtml(currentValue ?? "")}" placeholder="确认或修正字段值" ${evidence.fieldPath !== "/results/0/value" ? "disabled" : ""} /></div>
          <div class="inline-fields"><div class="form-section"><label for="review-reason">审核原因</label><select class="form-control" id="review-reason"><option value="verified">已核实</option><option value="wrong_identity">对象身份错误</option><option value="wrong_value">数值错误</option><option value="wrong_unit">单位错误</option><option value="wrong_definition">定义错误</option><option value="insufficient_evidence">证据不足</option><option value="ambiguous">存在歧义</option></select></div><div class="form-section"><label>定位置信度</label><div class="confidence" style="min-height:38px"><div class="confidence-track" style="width:100%"><i style="width:${Math.round(evidence.confidence * 100)}%"></i></div><span>${Math.round(evidence.confidence * 100)}%</span></div></div></div>
          <div class="form-section"><label for="review-comment">审核说明</label><textarea class="form-control" id="review-comment" placeholder="说明判断依据、修改内容或冲突点"></textarea></div>
          <div class="form-section"><label>来源版本</label><span class="evidence-id">${escapeHtml(evidence.sourceVersion)} · ${escapeHtml(evidence.locator)}</span></div>
        </div>
        <div class="review-actions"><button class="review-action accept" type="button" data-review-action="accept">✓ 接受</button><button class="review-action" type="button" data-review-action="edit">✎ 修改</button><button class="review-action conflict" type="button" data-review-action="raise_conflict">! 冲突</button><button class="review-action reject" type="button" data-review-action="reject">× 拒绝</button></div>` : `<div class="empty-detail">请选择审核任务</div>`}
      </aside>
    </section>
  </div>`;

  workspace.querySelectorAll("[data-evidence-row]").forEach((button) => button.addEventListener("click", () => { selectedEvidenceId = button.dataset.evidenceRow; renderReview(); }));
  workspace.querySelectorAll("[data-review-action]").forEach((button) => button.addEventListener("click", () => submitReview(button.dataset.reviewAction)));
}

function renderProjectGuide() {
  const parsedDocs = database.documents.filter((item) => item.parseProgress === 100).length;
  const approvedTerms = database.terms.filter((item) => item.reviewStatus === "approved").length;
  const comparableCases = database.cases.filter((item) => Number(item.completeness.slice(1)) >= 2).length;
  const approvedEvidence = database.evidence.filter((item) => item.reviewStatus === "approved").length;

  workspace.innerHTML = `<div class="page-stack guide-page">
    <section class="guide-hero">
      <div class="guide-hero-copy">
        <span class="guide-label">项目说明</span>
        <h2>从论文资料到设计辅助模型，<br>先把工程知识构造成可信数据。</h2>
        <p>本项目不从“大模型功能”起步，而是先完成术语词元、结构化设计案例和字段级证据三层数据底座。只有通过人工审核和质量门的数据，才进入后续检索、推理与设计辅助应用。</p>
      </div>
      <div class="guide-version"><small>当前建设版本</small><strong>v${escapeHtml(database.meta.schemaVersion)}</strong><span>${database.documents.length} 篇论文示例</span></div>
    </section>

    <section class="guide-section">
      <div class="section-heading"><div><h2>项目技术路径</h2><p>五个阶段依次推进，前一阶段的质量结果是后一阶段的输入条件。</p></div></div>
      <div class="guide-path-grid">
        ${[
          ["01", "高质量数据集", "统一登记论文版本、许可、页码与解析对象，保留唯一事实源。", "documents", `${parsedDocs}/${database.documents.length} 篇完成解析`],
          ["02", "术语词元体系", "统一规范名、别名、符号、单位、定义范围与概念关系。", "terms", `${approvedTerms}/${database.terms.length} 条通过审核`],
          ["03", "结构化案例语义", "重建对象、几何、工况、方法、计算批次与结果的身份链。", "cases", `${comparableCases}/${database.cases.length} 例达到可比较级`],
          ["04", "证据审核闭环", "把字段绑定到原文页码和位置，记录接受、修改与冲突事件。", "review", `${approvedEvidence}/${database.evidence.length} 个锚点通过审核`],
          ["05", "设计辅助模型", "在可信数据资产之上提供知识检索、案例比较与设计决策支持。", "dashboard", "由发布数据资产驱动"]
        ].map(([index, title, text, route, state]) => `<button class="guide-path-card" type="button" data-guide-route="${route}"><span>${index}</span><div><h3>${title}</h3><p>${text}</p><small>${state}</small></div><b>→</b></button>`).join("")}
      </div>
    </section>

    <section class="guide-columns">
      <article class="guide-panel">
        <div class="guide-panel-head"><span>构建方法</span><h3>如何执行本项目</h3></div>
        <ol class="guide-build-list">
          <li><b>01</b><div><strong>确定示例论文范围</strong><p>先选取 10 篇具有代表性的涡轮叶片论文，登记版本与来源。</p></div></li>
          <li><b>02</b><div><strong>建立术语词元表</strong><p>抽取高频工程概念，完成同义归并、歧义拆分和单位规范。</p></div></li>
          <li><b>03</b><div><strong>重建设计案例</strong><p>按对象身份和工况边界组织案例，禁止跨对象误拼结果。</p></div></li>
          <li><b>04</b><div><strong>绑定字段级证据</strong><p>每个关键定义、数值和关系都回到原文页码与定位区域。</p></div></li>
          <li><b>05</b><div><strong>通过质量门后发布</strong><p>解决阻断冲突，冻结版本和发布清单，形成可回滚数据资产。</p></div></li>
        </ol>
      </article>

      <article class="guide-panel">
        <div class="guide-panel-head"><span>建设原则</span><h3>哪些事情不能省略</h3></div>
        <div class="guide-rule-list">
          <div><b>一</b><p><strong>原始论文是唯一事实源</strong><span>解析文本不能替代原始页面，所有结果必须可回看。</span></p></div>
          <div><b>二</b><p><strong>一个概念对应一个稳定词元</strong><span>同形异义必须拆分，别名与规范名不能混作多个概念。</span></p></div>
          <div><b>三</b><p><strong>案例必须保持身份一致</strong><span>几何、工况和计算批次边界清楚后，结果才可比较。</span></p></div>
          <div><b>四</b><p><strong>模型抽取只作为候选</strong><span>关键字段经人工审核并保留事件历史后才能发布。</span></p></div>
        </div>
      </article>
    </section>

    <section class="guide-output">
      <div><span>阶段性交付</span><h3>当前示例库应形成四类可检查成果</h3></div>
      <div class="guide-output-items"><span>论文来源与解析清单</span><span>术语词元及定义关系</span><span>结构化设计案例集</span><span>证据与审核事件链</span></div>
    </section>
  </div>`;

  workspace.querySelectorAll("[data-guide-route]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.guideRoute)));
}

function renderSchema() {
  const termFieldCount = 18;
  const caseEntityCount = 10;
  const evidenceRuleCount = 10;
  workspace.innerHTML = `<div class="page-stack">
    <div class="section-heading"><div><h2>数据规范与质量门中心</h2><p>三份规范共同定义数据对象、约束、状态和发布条件；“字段存在”不等于“数据可信”。</p></div><div class="section-heading-actions"><span class="badge approved">数据规范 v0.1.0 已装载</span></div></div>
    <section class="schema-grid">
      <article class="schema-card" data-layer="词"><div class="schema-icon">词</div><h3>术语词元规范</h3><p>定义工程概念的规范名、别名、符号、量纲、单位、适用范围及概念关系。</p><div class="schema-stats"><div><strong>${termFieldCount}</strong><small>核心字段</small></div><div><strong>${Object.keys(categoryLabels).length}</strong><small>受控分类</small></div><div><strong>7</strong><small>生命周期状态</small></div></div><div class="schema-checks"><span class="schema-check">一概念一词元</span><span class="schema-check">同形异义必须拆分</span><span class="schema-check">定义与关系均需证据</span></div></article>
      <article class="schema-card" data-layer="例"><div class="schema-icon">例</div><h3>设计案例规范</h3><p>把离散论文信息重建为对象、目标、几何、工况、约束、计算批次、观察与结果的完整案例。</p><div class="schema-stats"><div><strong>${caseEntityCount}</strong><small>核心实体</small></div><div><strong>5</strong><small>完整度等级</small></div><div><strong>${database.cases.length}</strong><small>当前案例</small></div></div><div class="schema-checks"><span class="schema-check">对象身份不可偷换</span><span class="schema-check">结果必须归属具体计算批次</span><span class="schema-check">缺失可以，假完整禁止</span></div></article>
      <article class="schema-card" data-layer="证"><div class="schema-icon">证</div><h3>证据与审核规范</h3><p>定义页码、块、框选区域、字段路径、审核事件、冲突记录和端到端发布质量门。</p><div class="schema-stats"><div><strong>${evidenceRuleCount}</strong><small>阻断规则</small></div><div><strong>6</strong><small>审核角色</small></div><div><strong>${database.reviewEvents.length}</strong><small>审核事件</small></div></div><div class="schema-checks"><span class="schema-check">字段级证据绑定</span><span class="schema-check">人工修改不可覆盖历史</span><span class="schema-check">冲突未解决不得发布</span></div></article>
    </section>
    <section><div class="section-heading" style="margin-bottom:12px"><div><h2 style="font-size:16px">发布质量门</h2><p>从来源准入到资产冻结，每一关都有可验证的通过条件。</p></div></div><div class="quality-gates">
      ${[
        ["G0", "来源准入", "版本、许可、哈希", "approved"], ["G1", "解析质量", "页码与坐标可回溯", "approved"], ["G2", "对象身份", "案例边界不误拼", "in_review"],
        ["G3", "字段审核", "关键字段已核对", "in_review"], ["G4", "专家复核", "阻断冲突已裁决", "needs_resolution"], ["G5", "发布冻结", "版本与清单可回滚", "queued"]
      ].map(([id, title, text, status]) => `<article class="gate"><small>${id}</small><strong>${title}</strong><p>${text}</p><div class="gate-status">${statusBadge(status)}</div></article>`).join("")}
    </div></section>
    <section class="panel"><div class="panel-head"><div><h3>跨规范强制关系</h3><p>数据资产必须同时满足概念、案例和证据三层约束</p></div></div><div class="panel-body"><div class="hero-flow" style="margin:0"><span class="flow-node" style="color:var(--ink-700);border-color:var(--line);background:var(--surface-soft)"><strong style="color:var(--navy-900)">术语词元</strong> 定义“是什么”</span><span class="flow-arrow">→</span><span class="flow-node" style="color:var(--ink-700);border-color:var(--line);background:var(--surface-soft)"><strong style="color:var(--navy-900)">设计案例</strong> 定义“属于哪个案例”</span><span class="flow-arrow">→</span><span class="flow-node" style="color:var(--ink-700);border-color:var(--line);background:var(--surface-soft)"><strong style="color:var(--navy-900)">证据锚点</strong> 证明“为什么可信”</span><span class="flow-arrow">→</span><span class="flow-node" style="color:var(--ink-700);border-color:var(--line);background:var(--surface-soft)"><strong style="color:var(--navy-900)">发布数据资产</strong> 才能进入模型应用</span></div></div></section>
  </div>`;
}

function openModal({ title, subtitle = "", body, submitLabel = "保存", cancelLabel = "取消", onSubmit, wide = false }) {
  modalLayer.hidden = false;
  modalLayer.innerHTML = `<section class="modal ${wide ? "modal-wide" : ""}" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">${escapeHtml(title)}</h2><p>${escapeHtml(subtitle)}</p></div><button class="modal-close" type="button" aria-label="关闭">×</button></div><form id="modal-form"><div class="modal-body">${body}</div><div class="modal-footer"><button class="button" type="button" data-modal-cancel>${escapeHtml(cancelLabel)}</button>${onSubmit ? `<button class="button primary" type="submit">${escapeHtml(submitLabel)}</button>` : ""}</div></form></section>`;
  const close = () => { modalLayer.hidden = true; modalLayer.innerHTML = ""; };
  modalLayer.querySelector(".modal-close").addEventListener("click", close);
  modalLayer.querySelector("[data-modal-cancel]").addEventListener("click", close);
  modalLayer.addEventListener("click", (event) => { if (event.target === modalLayer) close(); }, { once: true });
  modalLayer.querySelector("#modal-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!onSubmit) return close();
    const submit = event.currentTarget.querySelector("[type=submit]");
    submit.disabled = true;
    submit.textContent = "正在保存…";
    try { await onSubmit(new FormData(event.currentTarget)); close(); } catch (error) { toast("保存失败", error.message, "error"); submit.disabled = false; submit.textContent = submitLabel; }
  });
  modalLayer.querySelector("input, select, textarea")?.focus();
  return close;
}

function openDocumentDetail(documentRecord) {
  if (!documentRecord) return;
  const terms = database.terms.filter((term) => term.sourceDocumentIds?.includes(documentRecord.id));
  const cases = database.cases.filter((bladeCase) => bladeCase.documentRefs?.includes(documentRecord.id));
  const evidence = database.evidence.filter((item) => item.documentId === documentRecord.id);
  const preview = documentRecord.abstractPreview || documentRecord.textPreview || "当前记录尚未保存可展示的正文摘要。";
  const citation = documentRecord.citation || "来源待补充";
  const subtitle = String(citation).includes(String(documentRecord.year)) ? citation : `${documentRecord.year || "年份待核"} · ${citation}`;
  const sourceLink = documentRecord.sourceType === "pdf"
    ? `<a class="button primary" href="/api/papers/file/${encodeURIComponent(documentRecord.id)}" target="_blank" rel="noopener">打开原始 PDF ↗</a>`
    : `<span class="document-detail-note">Demo 记录没有对应的本地原始 PDF</span>`;
  const close = openModal({
    title: documentRecord.title,
    subtitle,
    cancelLabel: "关闭",
    wide: true,
    body: `<div class="document-detail-hero">
      <div><div class="detail-meta">${documentRecord.sourceType === "pdf" ? `<span class="badge generated">真实 PDF</span>` : `<span class="badge">Demo 示例</span>`}${statusBadge(documentRecord.status)}</div><p>${escapeHtml(documentRecord.fileName)}</p></div>
      ${sourceLink}
    </div>
    <div class="document-detail-metrics"><span><strong>${documentRecord.pages || "—"}</strong><small>页数</small></span><span><strong>${terms.length}</strong><small>关联词元</small></span><span><strong>${evidence.length}</strong><small>证据锚点</small></span><span><strong>${cases.length}</strong><small>设计案例</small></span></div>
    <section class="document-detail-section"><h3>解析内容预览</h3><p class="document-preview">${escapeHtml(preview)}</p></section>
    <section class="document-detail-section"><div class="document-detail-section-head"><h3>由本文生成的候选词元</h3><span>${terms.length} 条</span></div><div class="document-link-grid">${terms.map((term) => `<button type="button" data-document-term="${escapeHtml(term.id)}"><strong>${escapeHtml(term.canonicalNameZh)}</strong><small>${escapeHtml(term.canonicalNameEn)} · ${statusLabels[term.reviewStatus] || term.reviewStatus}</small></button>`).join("") || `<p class="document-detail-empty">尚未生成候选词元。</p>`}</div></section>
    <section class="document-detail-section"><div class="document-detail-section-head"><h3>由本文生成的设计案例</h3><span>${cases.length} 个</span></div><div class="document-link-grid">${cases.map((bladeCase) => `<button type="button" data-document-case="${escapeHtml(bladeCase.id)}"><strong>${escapeHtml(bladeCase.name)}</strong><small>${escapeHtml(bladeCase.completeness)} · ${escapeHtml(caseTypeLabels[bladeCase.caseType] || bladeCase.caseType)} · ${statusLabels[bladeCase.reviewStatus] || bladeCase.reviewStatus}</small></button>`).join("") || `<p class="document-detail-empty">本文未识别出可独立重建的设计案例。</p>`}</div></section>
    <section class="document-detail-section"><div class="document-detail-section-head"><h3>原文证据</h3><span>${evidence.length} 条</span></div><div class="document-evidence-list">${evidence.map((item) => `<button type="button" data-document-evidence="${escapeHtml(item.id)}"><span>第 ${item.page} 页</span><strong>${escapeHtml(getTargetLabel(item))}</strong><small>${escapeHtml(item.quote)}</small></button>`).join("") || `<p class="document-detail-empty">尚未建立字段级证据。</p>`}</div></section>
    <section class="document-detail-section document-detail-meta"><span><small>来源版本</small><strong>${escapeHtml(documentRecord.sourceVersion || "待登记")}</strong></span><span><small>使用范围</small><strong>${escapeHtml(documentRecord.license || "待确认")}</strong></span><span><small>解析字符</small><strong>${Number(documentRecord.extractedCharacters || 0).toLocaleString("zh-CN")}</strong></span></section>`
  });

  modalLayer.querySelectorAll("[data-document-term]").forEach((button) => button.addEventListener("click", () => {
    selectedTermId = button.dataset.documentTerm;
    termFilters.query = "";
    close();
    navigate("terms");
  }));
  modalLayer.querySelectorAll("[data-document-case]").forEach((button) => button.addEventListener("click", () => {
    selectedCaseId = button.dataset.documentCase;
    close();
    navigate("cases");
  }));
  modalLayer.querySelectorAll("[data-document-evidence]").forEach((button) => button.addEventListener("click", () => {
    selectedEvidenceId = button.dataset.documentEvidence;
    close();
    navigate("review");
  }));
}

function openDocumentModal() {
  openModal({
    title: "登记论文资料",
    subtitle: "首版先登记来源与文件身份，原始文件导入将在下一阶段接入对象存储。",
    submitLabel: "进入解析队列",
    body: `<div class="form-grid"><div class="form-section full"><label class="required" for="doc-title">论文题名</label><input class="form-control" id="doc-title" name="title" required placeholder="输入论文中文或英文题名" /></div><div class="form-section"><label class="required" for="doc-file">文件名</label><input class="form-control" id="doc-file" name="fileName" required placeholder="paper-11.pdf" /></div><div class="form-section"><label for="doc-year">年份</label><input class="form-control" id="doc-year" name="year" type="number" min="1900" max="2100" value="2026" /></div><div class="form-section full"><label for="doc-citation">来源/引文</label><input class="form-control" id="doc-citation" name="citation" placeholder="期刊、会议或项目来源" /></div><div class="form-section"><label for="doc-pages">页数</label><input class="form-control" id="doc-pages" name="pages" type="number" min="0" /></div><div class="form-section"><label for="doc-license">使用范围</label><select class="form-control" id="doc-license" name="license"><option>项目内部评审</option><option>公开许可</option><option>待确认</option></select></div></div>`,
    onSubmit: async (form) => {
      const document = await api("/api/documents", { method: "POST", body: JSON.stringify(Object.fromEntries(form)) });
      await loadData({ silent: true });
      documentFilter = "all";
      renderDocuments();
      toast("论文已登记", `${document.id} 已进入解析队列。`);
    }
  });
}

function openDocumentChecklist() {
  openModal({ title: "来源准入检查清单", subtitle: "G0 通过后，论文才能进入解析队列。", submitLabel: "", body: `<div class="schema-checks" style="gap:12px"><span class="schema-check">文件可正常打开，页数与正文连续</span><span class="schema-check">保存原始文件哈希与来源版本</span><span class="schema-check">题名、作者、年份和出版信息可识别</span><span class="schema-check">许可范围与内部访问级别已记录</span><span class="schema-check">补充材料与主文档的关系已标识</span><span class="schema-check">不得用 OCR 文本替代原始 PDF 作为事实源</span></div>` });
}

function openTermModal(term = null) {
  openModal({
    title: term ? "编辑术语词元" : "新建术语词元",
    subtitle: term ? "修改后保留版本时间与审核记录。" : "候选词元经人工审核后才能发布。",
    submitLabel: term ? "保存修订" : "创建候选词元",
    body: `<div class="form-grid"><div class="form-section"><label class="required" for="term-zh">中文规范名</label><input class="form-control" id="term-zh" name="canonicalNameZh" required value="${escapeHtml(term?.canonicalNameZh || "")}" /></div><div class="form-section"><label class="required" for="term-en">英文规范名</label><input class="form-control" id="term-en" name="canonicalNameEn" required value="${escapeHtml(term?.canonicalNameEn || "")}" /></div><div class="form-section"><label class="required" for="term-category-form">主分类</label><select class="form-control" id="term-category-form" name="category" required>${Object.entries(categoryLabels).map(([value, label]) => `<option value="${value}" ${term?.category === value ? "selected" : ""}>${label}</option>`).join("")}</select></div><div class="form-section"><label for="term-symbol">符号</label><input class="form-control" id="term-symbol" name="symbol" value="${escapeHtml(term?.symbol || "")}" /></div><div class="form-section full"><label for="term-aliases">别名</label><input class="form-control" id="term-aliases" name="aliases" value="${escapeHtml(term?.aliases?.join("，") || "")}" placeholder="用中文逗号分隔" /></div><div class="form-section full"><label class="required" for="term-definition">规范定义</label><textarea class="form-control" id="term-definition" name="definition" required>${escapeHtml(term?.definition || "")}</textarea></div><div class="form-section full"><label for="term-scope">适用范围</label><textarea class="form-control" id="term-scope" name="definitionScope">${escapeHtml(term?.definitionScope || "")}</textarea></div><div class="form-section"><label for="term-unit">规范单位</label><input class="form-control" id="term-unit" name="unit" value="${escapeHtml(term?.unit || "")}" /></div><div class="form-section"><label for="term-confidence">置信度</label><input class="form-control" id="term-confidence" name="confidence" type="number" min="0" max="1" step="0.01" value="${term?.confidence ?? 0.5}" /></div></div>`,
    onSubmit: async (form) => {
      const payload = Object.fromEntries(form);
      payload.confidence = Number(payload.confidence);
      payload.aliases = payload.aliases.split(/[，,]/).map((item) => item.trim()).filter(Boolean);
      const saved = term
        ? await api(`/api/terms/${encodeURIComponent(term.id)}`, { method: "PATCH", body: JSON.stringify(payload) })
        : await api("/api/terms", { method: "POST", body: JSON.stringify(payload) });
      selectedTermId = saved.id;
      await loadData({ silent: true });
      renderTerms();
      toast(term ? "词元已修订" : "候选词元已创建", `${saved.canonicalNameZh} 已保存并保留版本时间。`);
    }
  });
}

function exportTerms() {
  const query = termFilters.query.toLowerCase();
  const rows = database.terms.filter((term) => (!query || JSON.stringify(term).toLowerCase().includes(query)) && (termFilters.category === "all" || term.category === termFilters.category) && (termFilters.status === "all" || term.reviewStatus === termFilters.status));
  const blob = new Blob([JSON.stringify({ schemaVersion: database.meta.schemaVersion, exportedAt: new Date().toISOString(), terms: rows }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `term-token-export-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(link.href);
  toast("导出已生成", `当前视图共 ${rows.length} 条术语词元。`);
}

function openCaseModal() {
  openModal({
    title: "新建设计案例",
    subtitle: "先建立最小身份链；几何、工况、Run 与结果随后在案例中补充。",
    submitLabel: "创建案例",
    body: `<div class="form-grid"><div class="form-section full"><label class="required" for="case-name">案例名称</label><input class="form-control" id="case-name" name="name" required placeholder="论文简称 · 叶型角色 · 工况标签" /></div><div class="form-section"><label class="required" for="case-document">来源论文</label><select class="form-control" id="case-document" name="documentId" required>${database.documents.map((doc) => `<option value="${escapeHtml(doc.id)}">${escapeHtml(doc.title)}</option>`).join("")}</select></div><div class="form-section"><label class="required" for="case-type">案例类型</label><select class="form-control" id="case-type" name="caseType" required>${Object.entries(caseTypeLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></div><div class="form-section"><label for="case-role">案例角色</label><select class="form-control" id="case-role" name="caseRole">${Object.entries(caseRoleLabels).map(([value, label]) => `<option value="${value}">${label}</option>`).join("")}</select></div><div class="form-section"><label class="required" for="case-object">设计对象</label><input class="form-control" id="case-object" name="designObject" required placeholder="如：涡轮静叶、线性叶栅" /></div></div><p class="form-hint">新案例创建为 C1；只有对象身份和来源关系通过审核后才能提升完整度。</p>`,
    onSubmit: async (form) => {
      const saved = await api("/api/cases", { method: "POST", body: JSON.stringify(Object.fromEntries(form)) });
      selectedCaseId = saved.id;
      await loadData({ silent: true });
      renderCases();
      toast("案例已创建", `${saved.id} 已建立最小身份链。`);
    }
  });
}

function openCaseEditModal(bladeCase) {
  openModal({
    title: "更新案例状态",
    subtitle: bladeCase.name,
    submitLabel: "保存状态",
    body: `<div class="form-grid"><div class="form-section full"><label for="case-edit-name">案例名称</label><input class="form-control" id="case-edit-name" name="name" value="${escapeHtml(bladeCase.name)}" /></div><div class="form-section"><label for="case-completeness">完整度</label><select class="form-control" id="case-completeness" name="completeness">${["C0","C1","C2","C3","C4"].map((value) => `<option ${bladeCase.completeness === value ? "selected" : ""}>${value}</option>`).join("")}</select></div><div class="form-section"><label for="case-review-status">审核状态</label><select class="form-control" id="case-review-status" name="reviewStatus">${["candidate","in_review","approved","needs_resolution","rejected"].map((value) => `<option value="${value}" ${bladeCase.reviewStatus === value ? "selected" : ""}>${statusLabels[value]}</option>`).join("")}</select></div></div><p class="form-hint">C3/C4 表示可用于模型与复现任务，不代表论文质量等级；完整度提升仍需对应证据。</p>`,
    onSubmit: async (form) => {
      await api(`/api/cases/${encodeURIComponent(bladeCase.id)}`, { method: "PATCH", body: JSON.stringify(Object.fromEntries(form)) });
      await loadData({ silent: true });
      renderCases();
      toast("案例已更新", "完整度与审核状态已保存。 ");
    }
  });
}

function openCaseRules() {
  openModal({ title: "案例身份判定规则", subtitle: "决定“新建案例”还是“同一案例的新 Run”。", body: `<div class="schema-checks" style="gap:12px"><span class="schema-check">几何发生实质变化：新建 geometry_id，通常新建 case_id</span><span class="schema-check">主要工况变化：新建 condition_id 和 case_id</span><span class="schema-check">仅网格、湍流模型或方法配置变化：保留 case_id，新建 run_id</span><span class="schema-check">同一论文的 Baseline 与 Optimized：不得直接合并</span><span class="schema-check">无法确认归属的数值：进入 unassigned_fragment，不强行拼接</span><span class="schema-check">跨论文可复用 geometry_id，但工况与 Run 仍保持独立</span></div>` });
}

async function submitReview(action) {
  const evidence = database.evidence.find((item) => item.id === selectedEvidenceId);
  if (!evidence) return;
  const comment = workspace.querySelector("#review-comment")?.value.trim() || "人工审核确认";
  const reasonCode = workspace.querySelector("#review-reason")?.value || "manual_review";
  const valueInput = workspace.querySelector("#review-value");
  try {
    await api("/api/reviews", { method: "POST", body: JSON.stringify({ evidenceId: evidence.id, action, reviewer: database.meta.activeReviewer, role: "reviewer", reasonCode, comment, fieldValue: valueInput && !valueInput.disabled ? valueInput.value : undefined }) });
    await loadData({ silent: true });
    renderReview();
    toast("审核事件已记录", `${actionLabels[action]} · ${evidence.id}`);
  } catch (error) {
    toast("审核未保存", error.message, "error");
  }
}

function openReviewerModal() {
  const reviewers = ["李工", "王老师", "赵工", "周工"];
  openModal({
    title: "切换当前审核人",
    subtitle: "首版以项目角色演示；正式系统将接入身份与权限。",
    submitLabel: "切换",
    body: `<div class="form-section"><label for="reviewer-select">审核人</label><select class="form-control" id="reviewer-select" name="reviewer">${reviewers.map((name) => `<option ${database.meta.activeReviewer === name ? "selected" : ""}>${name}</option>`).join("")}</select></div>`,
    onSubmit: async (form) => {
      database.meta.activeReviewer = form.get("reviewer");
      updateShellStats();
      renderRoute();
      toast("审核人已切换", `当前操作人：${database.meta.activeReviewer}`);
    }
  });
}

function toast(title, message, type = "success") {
  const node = document.createElement("div");
  node.className = `toast ${type}`;
  node.innerHTML = `<span class="toast-icon">${type === "error" ? "!" : "✓"}</span><span><strong>${escapeHtml(title)}</strong><small>${escapeHtml(message)}</small></span>`;
  toastRegion.append(node);
  setTimeout(() => node.remove(), 4300);
}

function openMobileNav() {
  sidebar.classList.add("is-open");
  const overlay = document.createElement("button");
  overlay.type = "button";
  overlay.className = "mobile-overlay";
  overlay.setAttribute("aria-label", "关闭导航");
  overlay.addEventListener("click", () => { sidebar.classList.remove("is-open"); overlay.remove(); });
  document.body.append(overlay);
}

function executeWorkspaceCommand(query) {
  const normalized = query.trim();
  if (!normalized) {
    workspace.querySelector("#workspace-command")?.focus();
    return;
  }

  const lowered = normalized.toLowerCase();
  const term = database.terms.find((item) => [item.id, item.canonicalNameZh, item.canonicalNameEn, ...(item.aliases || [])]
    .some((value) => value && lowered.includes(String(value).toLowerCase())));
  if (term) {
    termFilters.query = term.canonicalNameZh;
    selectedTermId = term.id;
    navigate("terms");
    return;
  }

  const bladeCase = database.cases.find((item) => [item.id, item.name]
    .some((value) => value && lowered.includes(String(value).toLowerCase().replace(/^demopaper\d+\s*·\s*/i, ""))));
  if (bladeCase) {
    selectedCaseId = bladeCase.id;
    navigate("cases");
    return;
  }

  const evidence = database.evidence.find((item) => [item.id, item.targetId]
    .some((value) => value && lowered.includes(String(value).toLowerCase())));
  if (evidence) {
    selectedEvidenceId = evidence.id;
    navigate("review");
    return;
  }

  if (/审核|证据|冲突|裁决|复核/.test(normalized)) {
    const unresolved = database.evidence.find((item) => item.reviewStatus === "needs_resolution") || database.evidence.find((item) => item.reviewStatus !== "approved");
    if (unresolved) selectedEvidenceId = unresolved.id;
    navigate("review");
    return;
  }
  if (/案例|工况|叶型|几何|仿真|试验/.test(normalized)) {
    navigate("cases");
    if (/新建|创建|登记/.test(normalized)) openCaseModal();
    return;
  }
  if (/论文|文献|资料|导入|解析|pdf/i.test(normalized)) {
    navigate("documents");
    if (/新建|创建|登记|导入/.test(normalized)) openDocumentModal();
    return;
  }
  if (/项目说明|执行方案|技术路径|如何构建|怎么构建/.test(normalized)) {
    navigate("guide");
    return;
  }
  if (/schema|字段|结构|质量门|数据模型/i.test(normalized)) {
    navigate("schema");
    return;
  }

  termFilters.query = normalized.replace(/查找|搜索|查询|打开|术语|词元|看看|帮我/g, "").trim() || normalized;
  navigate("terms");
}

function openGlobalSearch(query) {
  const normalized = query.trim();
  if (!normalized) return;
  const term = database.terms.find((item) => [item.id, item.canonicalNameZh, item.canonicalNameEn, ...(item.aliases || [])].join(" ").toLowerCase().includes(normalized.toLowerCase()));
  if (term) {
    termFilters.query = normalized;
    selectedTermId = term.id;
    navigate("terms");
    return;
  }
  const bladeCase = database.cases.find((item) => [item.id, item.name].join(" ").toLowerCase().includes(normalized.toLowerCase()));
  if (bladeCase) { selectedCaseId = bladeCase.id; navigate("cases"); return; }
  const evidence = database.evidence.find((item) => [item.id, item.quote, item.targetId].join(" ").toLowerCase().includes(normalized.toLowerCase()));
  if (evidence) { selectedEvidenceId = evidence.id; navigate("review"); return; }
  toast("未找到匹配记录", "可尝试输入中文术语、英文术语、案例名或稳定 ID。", "error");
}

document.querySelectorAll(".nav-item").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.route)));
document.querySelector(".brand").addEventListener("click", () => navigate("dashboard"));
document.querySelector("#mobile-menu").addEventListener("click", openMobileNav);
document.querySelector("#reviewer-chip").addEventListener("click", openReviewerModal);
document.querySelector("#refresh-button").addEventListener("click", async () => {
  try { await loadData({ silent: true }); renderRoute(); toast("数据已刷新", `更新时间：${formatDate(database.meta.updatedAt, true)}`); }
  catch (error) { toast("刷新失败", error.message, "error"); }
});
document.querySelector("#global-search").addEventListener("keydown", (event) => { if (event.key === "Enter") openGlobalSearch(event.currentTarget.value); });
document.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); document.querySelector("#global-search").focus(); }
  if (event.key === "Escape" && !modalLayer.hidden) { modalLayer.hidden = true; modalLayer.innerHTML = ""; }
});
window.addEventListener("hashchange", () => navigate(location.hash.slice(1)));

try {
  await loadData();
  navigate(activeRoute);
} catch (error) {
  workspace.innerHTML = `<div class="empty-detail"><span class="empty-symbol">!</span><strong>数据服务未能启动</strong><p>${escapeHtml(error.message)}。请确认本地服务正在运行后刷新页面。</p><button class="button primary" type="button" onclick="location.reload()">重新加载</button></div>`;
}
