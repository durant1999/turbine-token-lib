import assert from "node:assert/strict";
import { mkdtemp, copyFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { DataService } from "../data-service.mjs";
import { handleApi } from "../server.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

async function createTestService() {
  const temp = await mkdtemp(join(tmpdir(), "token-system-test-"));
  const dataFile = join(temp, "store.json");
  await copyFile(join(root, "data/store.json"), dataFile);
  return { temp, dataFile, service: new DataService(dataFile) };
}

function request(method, body = undefined) {
  const payload = body === undefined ? [] : [Buffer.from(JSON.stringify(body))];
  return {
    method,
    async *[Symbol.asyncIterator]() {
      for (const chunk of payload) yield chunk;
    }
  };
}

function responseRecorder() {
  return {
    statusCode: 0,
    headers: {},
    body: "",
    writeHead(statusCode, headers) { this.statusCode = statusCode; this.headers = headers; },
    end(body = "") { this.body += body; }
  };
}

test("product interface contains every core workflow", async () => {
  const [html, css, app] = await Promise.all([
    readFile(join(root, "public/index.html"), "utf8"),
    readFile(join(root, "public/styles.css"), "utf8"),
    readFile(join(root, "public/app.js"), "utf8")
  ]);
  assert.match(html, /涡轮叶片词元库/);
  assert.match(html, /论文资料/);
  assert.match(html, /术语词元/);
  assert.match(html, /设计案例/);
  assert.match(html, /证据审核/);
  assert.match(html, /工程知识工作台/);
  assert.match(html, /项目说明/);
  assert.doesNotMatch(html + css, /tech-path-bar/);
  assert.doesNotMatch(app, /数据优先 · 可追溯工程知识/);
  assert.doesNotMatch(html + app, /TURBINE TOKEN STUDIO|KNOWLEDGE WORKSPACE|SOURCE INGESTION|TERMINOLOGY LAYER|CASE SEMANTICS|EVIDENCE GOVERNANCE|TermToken Schema|BladeCase Schema|Evidence & Review/);
  assert.match(app, /renderDocuments/);
  assert.match(app, /openDocumentDetail/);
  assert.match(app, /data-document-card/);
  assert.match(app, /打开原始 PDF/);
  assert.match(app, /renderTerms/);
  assert.match(app, /renderCases/);
  assert.match(app, /renderReview/);
  assert.match(app, /renderProjectGuide/);
  assert.match(app, /项目技术路径/);
  assert.match(app, /高质量数据集/);
  assert.match(app, /结构化案例语义/);
  assert.match(app, /设计辅助模型/);
  assert.doesNotMatch(app, /case-card-top"><small>\$\{escapeHtml\(bladeCase\.id\)\}/);
  assert.doesNotMatch(app, /detail-kicker">\$\{escapeHtml\(bladeCase\.id\)\}/);
  assert.doesNotMatch(app, /detail-kicker">\$\{escapeHtml\(term\.id\)\}/);
  assert.match(css, /\.nav-item \{ font-size: 13px; \}/);
  assert.match(app, /submitReview/);
  assert.match(app, /executeWorkspaceCommand/);
  assert.match(app, /id="command-form"/);
  assert.match(app, /data-workspace-route="terms"/);
  assert.match(css, /\.workspace-hero/);
  assert.match(css, /\.portal-rays/);
  assert.match(css, /\.command-composer/);
  assert.match(css, /\.workspace-actions/);
  assert.match(css, /\.guide-page/);
  assert.match(css, /\.guide-path-grid/);
  assert.match(css, /One visual language for numbered frames/);
  assert.match(css, /Comfortable, consistent interface typography/);
  assert.match(css, /@media \(max-width: 760px\)/);
  assert.match(css, /:focus-visible/);
});

test("data service creates records, rejects duplicates and persists review history", async () => {
  const instance = await createTestService();
  try {
    const initial = await instance.service.read();
    assert.ok(initial.documents.length >= 10);
    assert.ok(initial.terms.length >= 10);
    assert.ok(initial.cases.length >= 4);

    const created = await instance.service.createTerm({
      canonicalNameZh: "测试物理量",
      canonicalNameEn: "test quantity",
      category: "physical_quantity",
      definition: "用于验证词元数据服务的持久化。"
    });
    assert.match(created.id, /^TT-PHYSICAL-QUANTITY-/);
    await assert.rejects(
      instance.service.createTerm({ canonicalNameZh: "测试物理量", canonicalNameEn: "another name", category: "physical_quantity", definition: "重复记录" }),
      /重复/
    );

    const target = initial.evidence[0];
    const result = await instance.service.reviewEvidence({ evidenceId: target.id, action: "accept", reviewer: "测试审核员", reasonCode: "verified", comment: "自动化测试确认" });
    assert.equal(result.evidence.reviewStatus, "approved");
    assert.equal(result.event.reviewer, "测试审核员");

    const persisted = JSON.parse(await readFile(instance.dataFile, "utf8"));
    assert.ok(persisted.terms.some((item) => item.id === created.id));
    assert.ok(persisted.reviewEvents.some((item) => item.reviewer === "测试审核员"));
    assert.equal(persisted.evidence.find((item) => item.id === target.id).reviewStatus, "approved");
  } finally {
    await rm(instance.temp, { recursive: true, force: true });
  }
});

test("case creation preserves the minimum identity chain", async () => {
  const instance = await createTestService();
  try {
    const bladeCase = await instance.service.createCase({ name: "测试案例 · 设计点", documentId: "DOC-DEMO-01", caseType: "simulation", caseRole: "variant", designObject: "涡轮静叶" });
    assert.match(bladeCase.id, /^BC-TURB-/);
    assert.equal(bladeCase.completeness, "C1");
    assert.equal(bladeCase.documentRefs[0], "DOC-DEMO-01");
    assert.match(bladeCase.designObject.id, /^OBJ-DEMO-/);
    assert.match(bladeCase.geometry.id, /^GEO-DEMO-/);
    assert.match(bladeCase.condition.id, /^COND-DEMO-/);
  } finally {
    await rm(instance.temp, { recursive: true, force: true });
  }
});

test("HTTP API handler returns state and records review actions without opening a network port", async () => {
  const instance = await createTestService();
  try {
    const stateResponse = responseRecorder();
    await handleApi(request("GET"), stateResponse, new URL("http://local.test/api/state"), instance.service);
    assert.equal(stateResponse.statusCode, 200);
    const state = JSON.parse(stateResponse.body);
    assert.equal(state.ok, true);
    assert.ok(state.data.documents.length >= 10);

    const reviewResponse = responseRecorder();
    await handleApi(
      request("POST", { evidenceId: state.data.evidence[0].id, action: "raise_conflict", reviewer: "接口审核员", reasonCode: "ambiguous", comment: "图例归属不明确" }),
      reviewResponse,
      new URL("http://local.test/api/reviews"),
      instance.service
    );
    assert.equal(reviewResponse.statusCode, 201);
    const review = JSON.parse(reviewResponse.body);
    assert.equal(review.data.evidence.reviewStatus, "needs_resolution");
    assert.equal(review.data.event.reviewer, "接口审核员");
  } finally {
    await rm(instance.temp, { recursive: true, force: true });
  }
});
