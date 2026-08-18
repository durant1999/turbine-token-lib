import assert from "node:assert/strict";
import { access, readFile, stat } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const requiredFiles = [
  ["public/index.html", 2_000],
  ["public/styles.css", 15_000],
  ["public/app.js", 20_000],
  ["server.mjs", 5_000],
  ["data-service.mjs", 5_000],
  ["paper-service.mjs", 5_000],
  ["data/store.json", 10_000],
  ["启动词元库.command", 150]
];

for (const [relative, minimumBytes] of requiredFiles) {
  const info = await stat(join(root, relative));
  assert.ok(info.isFile(), `${relative} 不是文件`);
  assert.ok(info.size >= minimumBytes, `${relative} 内容不完整`);
}

for (const relative of ["public/app.js", "server.mjs", "data-service.mjs", "paper-service.mjs", "scripts/import-papers.mjs"]) {
  const result = spawnSync(process.execPath, ["--check", join(root, relative)], { encoding: "utf8" });
  assert.equal(result.status, 0, `${relative} 语法检查失败：${result.stderr}`);
}

const [html, css, appSource, storeSource] = await Promise.all([
  readFile(join(root, "public/index.html"), "utf8"),
  readFile(join(root, "public/styles.css"), "utf8"),
  readFile(join(root, "public/app.js"), "utf8"),
  readFile(join(root, "data/store.json"), "utf8")
]);

const launcher = await stat(join(root, "启动词元库.command"));
assert.ok((launcher.mode & 0o111) !== 0, "启动脚本没有执行权限");
await assert.rejects(access(join(root, "app", "_sites-preview", "SkeletonPreview.tsx")));

assert.match(html, /<title>涡轮叶片词元库/);
assert.match(html, /id="workspace"/);
assert.match(html, /术语词元/);
assert.match(html, /设计案例/);
assert.match(html, /证据审核/);
assert.doesNotMatch(html + appSource, /Your site is taking shape|codex-preview|SkeletonPreview/);
assert.match(css, /@media \(max-width: 760px\)/);
assert.match(css, /prefers-reduced-motion/);

const store = JSON.parse(storeSource);
for (const key of ["documents", "terms", "cases", "evidence", "reviewEvents"]) assert.ok(Array.isArray(store[key]), `${key} 必须是数组`);
assert.ok(store.documents.length >= 10, "至少必须包含 10 篇论文");
assert.ok(store.terms.length >= 10, "术语词元示例不足");
assert.ok(store.cases.length >= 4, "案例示例不足");
assert.ok(store.evidence.length >= 5, "证据示例不足");

for (const collection of [store.documents, store.terms, store.cases, store.evidence, store.reviewEvents]) {
  const ids = collection.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length, "同一集合内存在重复 ID");
}

const documentIds = new Set(store.documents.map((item) => item.id));
const termIds = new Set(store.terms.map((item) => item.id));
const caseIds = new Set(store.cases.map((item) => item.id));
for (const bladeCase of store.cases) {
  for (const id of bladeCase.documentRefs) assert.ok(documentIds.has(id), `案例来源不存在：${id}`);
  assert.ok(/^C[0-4]$/.test(bladeCase.completeness), `案例完整度非法：${bladeCase.id}`);
}
for (const evidence of store.evidence) {
  assert.ok(documentIds.has(evidence.documentId), `证据论文不存在：${evidence.id}`);
  if (evidence.targetType === "term_token") assert.ok(termIds.has(evidence.targetId), `证据词元目标不存在：${evidence.id}`);
  if (evidence.targetType === "blade_case") assert.ok(caseIds.has(evidence.targetId), `证据案例目标不存在：${evidence.id}`);
  assert.ok(evidence.fieldPath.startsWith("/"), `证据字段路径非法：${evidence.id}`);
}

console.log("BUILD VERIFIED");
console.log(`${store.documents.length} 篇论文 · ${store.terms.length} 条词元 · ${store.cases.length} 个案例 · ${store.evidence.length} 个证据锚点`);
