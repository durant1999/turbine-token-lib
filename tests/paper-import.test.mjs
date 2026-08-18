import assert from "node:assert/strict";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { DataService } from "../data-service.mjs";
import { PaperIngestionService } from "../paper-service.mjs";
import { handleApi } from "../server.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const paperRoot = resolve(root, "..", "paper");
const papers = new PaperIngestionService(paperRoot);
let scanPromise;

function scanPapers() {
  scanPromise ||= papers.scan();
  return scanPromise;
}

async function createTestService() {
  const temp = await mkdtemp(join(tmpdir(), "paper-import-test-"));
  const dataFile = join(temp, "store.json");
  await copyFile(join(root, "data/store.json"), dataFile);
  const store = JSON.parse(await readFile(dataFile, "utf8"));
  store.documents = store.documents.filter((item) => item.sourceType !== "pdf");
  store.terms = store.terms.filter((item) => !item.generatedBy);
  store.cases = store.cases.filter((item) => !item.generatedBy);
  store.evidence = store.evidence.filter((item) => !item.generatedBy);
  await writeFile(dataFile, `${JSON.stringify(store, null, 2)}\n`, "utf8");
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

class StreamResponseRecorder extends Writable {
  constructor() {
    super();
    this.statusCode = 0;
    this.headers = {};
    this.chunks = [];
  }

  writeHead(statusCode, headers) {
    this.statusCode = statusCode;
    this.headers = headers;
  }

  _write(chunk, _encoding, callback) {
    this.chunks.push(Buffer.from(chunk));
    callback();
  }
}

test("paper directory PDFs are readable and yield real extracted content", async () => {
  const scan = await scanPapers();
  assert.ok(scan.fileCount >= 10, "paper 目录中的 PDF 数量不足");
  assert.equal(scan.parsedCount, scan.fileCount);
  assert.equal(scan.failedCount, 0);
  assert.ok(scan.totalPages >= 190);
  assert.ok(scan.totalExtractedCharacters > 100_000);
  for (const document of scan.documents) {
    assert.ok(document.pages > 0, `${document.fileName} 未读取到页数`);
    assert.ok(document.extractedCharacters > 100, `${document.fileName} 未提取到有效文本`);
    assert.match(document.sha256, /^[a-f0-9]{64}$/);
    assert.equal(document.parseStatus, "parsed");
  }
  assert.ok(scan.documents.some((item) => item.termCandidates.some((term) => term.canonicalNameEn === "film cooling")));
});

test("paper import API persists real PDFs and remains idempotent", async () => {
  const scan = await scanPapers();
  const instance = await createTestService();
  const injectedPapers = { scan: async () => scan };
  try {
    const firstResponse = responseRecorder();
    await handleApi(request("POST", {}), firstResponse, new URL("http://local.test/api/papers/import"), instance.service, injectedPapers);
    assert.equal(firstResponse.statusCode, 201);
    const first = JSON.parse(firstResponse.body);
    assert.equal(first.ok, true);
    assert.equal(first.data.imported.created, scan.documents.length);
    assert.equal(first.data.imported.updated, 0);

    const persisted = JSON.parse(await readFile(instance.dataFile, "utf8"));
    const realDocuments = persisted.documents.filter((item) => item.sourceType === "pdf");
    assert.equal(realDocuments.length, scan.documents.length);
    assert.ok(realDocuments.every((item) => item.status === "parsed" && item.parseProgress === 100));
    assert.ok(realDocuments.every((item) => /^[a-f0-9]{64}$/.test(item.sourceHash)));
    const generatedTerms = persisted.terms.filter((item) => item.generatedBy === "paper-rule-v1");
    const generatedCases = persisted.cases.filter((item) => item.generatedBy === "paper-rule-v1");
    const generatedEvidence = persisted.evidence.filter((item) => item.generatedBy === "paper-rule-v1");
    assert.ok(generatedTerms.length >= 10, "未从真实论文生成候选词元");
    assert.ok(generatedCases.length >= 4, "未从真实论文生成候选案例");
    assert.ok(generatedEvidence.length >= generatedTerms.length, "自动证据锚点数量不足");
    assert.ok(generatedTerms.every((item) => item.reviewStatus === "candidate" && item.evidenceRefs.length));
    assert.ok(generatedCases.every((item) => item.reviewStatus === "candidate" && item.evidenceRefs.length));
    assert.ok(realDocuments.some((item) => item.termCount > 0 && item.anchorCount > 0));
    assert.ok(first.data.imported.conversion.termsCreated >= 10);
    assert.ok(first.data.imported.conversion.casesCreated >= 4);
    assert.ok(first.data.imported.conversion.evidenceCreated > 0);

    const secondResponse = responseRecorder();
    await handleApi(request("POST", {}), secondResponse, new URL("http://local.test/api/papers/import"), instance.service, injectedPapers);
    assert.equal(secondResponse.statusCode, 201);
    const second = JSON.parse(secondResponse.body);
    assert.equal(second.data.imported.created, 0);
    assert.equal(second.data.imported.updated, 0);
    assert.equal(second.data.imported.skipped, scan.documents.length);
    assert.equal(second.data.imported.conversion.termsCreated, 0);
    assert.equal(second.data.imported.conversion.casesCreated, 0);
    assert.equal(second.data.imported.conversion.evidenceCreated, 0);
  } finally {
    await rm(instance.temp, { recursive: true, force: true });
  }
});

test("paper scan API reports the actual directory summary", async () => {
  const scan = await scanPapers();
  const response = responseRecorder();
  await handleApi(request("GET"), response, new URL("http://local.test/api/papers/scan"), undefined, { scan: async () => scan });
  assert.equal(response.statusCode, 200);
  const payload = JSON.parse(response.body);
  assert.equal(payload.data.fileCount, scan.fileCount);
  assert.equal(payload.data.totalPages, scan.totalPages);
  assert.equal(payload.data.failedCount, 0);
});

test("paper file API streams the original PDF and rejects path traversal", async () => {
  const scan = await scanPapers();
  const instance = await createTestService();
  try {
    await instance.service.importPaperDocuments(scan.documents);
    const store = await instance.service.read();
    const document = store.documents.find((item) => item.sourceType === "pdf");
    const response = new StreamResponseRecorder();
    await handleApi(request("GET"), response, new URL(`http://local.test/api/papers/file/${encodeURIComponent(document.id)}`), instance.service, papers);
    assert.equal(response.statusCode, 200);
    assert.equal(response.headers["content-type"], "application/pdf");
    assert.equal(Buffer.concat(response.chunks).subarray(0, 4).toString("ascii"), "%PDF");
    assert.throws(() => papers.resolveFile("../data/store.json"), /paper 目录/);
  } finally {
    await rm(instance.temp, { recursive: true, force: true });
  }
});
