import { createServer } from "node:http";
import { stat } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { DataService } from "./data-service.mjs";
import { PaperIngestionService } from "./paper-service.mjs";

const root = dirname(fileURLToPath(import.meta.url));
const publicRoot = join(root, "public");
const dataFile = resolve(process.env.DATA_FILE || join(root, "data", "store.json"));
const paperRoot = resolve(process.env.PAPER_DIR || join(root, "..", "paper"));
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";
const MAX_BODY_BYTES = 1_000_000;
const dataService = new DataService(dataFile);
const paperService = new PaperIngestionService(paperRoot);

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon"
};

function json(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(body);
}

function fail(res, statusCode, message, details = undefined) {
  json(res, statusCode, { ok: false, error: message, details });
}

async function parseBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > MAX_BODY_BYTES) {
      const error = new Error("请求内容超过 1 MB 限制");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("请求内容不是有效 JSON");
    error.statusCode = 400;
    throw error;
  }
}

export async function handleApi(req, res, url, service = dataService, papers = paperService) {
  if (req.method === "GET" && url.pathname === "/api/health") {
    return json(res, 200, { ok: true, service: "turbine-token-foundation", version: "0.3.0", paperPipeline: "automatic_conversion" });
  }

  if (req.method === "GET" && url.pathname === "/api/state") {
    const store = await service.read();
    return json(res, 200, { ok: true, data: store });
  }

  if (req.method === "POST" && url.pathname === "/api/documents") {
    const body = await parseBody(req);
    const document = await service.createDocument(body);
    return json(res, 201, { ok: true, data: document });
  }

  if (req.method === "GET" && url.pathname === "/api/papers/scan") {
    const scan = await papers.scan();
    return json(res, 200, { ok: true, data: scan });
  }

  if (req.method === "POST" && url.pathname === "/api/papers/import") {
    const body = await parseBody(req);
    const scan = await papers.scan({ fileNames: body.fileNames });
    const imported = await service.importPaperDocuments(scan.documents);
    return json(res, 201, { ok: true, data: { scan, imported } });
  }

  const paperFileMatch = url.pathname.match(/^\/api\/papers\/file\/([^/]+)$/);
  if ((req.method === "GET" || req.method === "HEAD") && paperFileMatch) {
    const store = await service.read();
    const documentId = decodeURIComponent(paperFileMatch[1]);
    const document = store.documents.find((item) => item.id === documentId);
    if (!document || document.sourceType !== "pdf" || !document.sourcePath) return fail(res, 404, "未找到原始 PDF 文件");
    const filePath = papers.resolveFile(document.sourcePath);
    const info = await stat(filePath);
    if (!info.isFile() || extname(filePath).toLowerCase() !== ".pdf") return fail(res, 404, "原始文件不是有效 PDF");

    const headers = {
      "content-type": "application/pdf",
      "content-disposition": `inline; filename*=UTF-8''${encodeURIComponent(document.fileName)}`,
      "accept-ranges": "bytes",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    };
    const rangeMatch = String(req.headers?.range || "").match(/^bytes=(\d*)-(\d*)$/);
    if (rangeMatch) {
      const start = rangeMatch[1] ? Number(rangeMatch[1]) : 0;
      const end = rangeMatch[2] ? Math.min(Number(rangeMatch[2]), info.size - 1) : info.size - 1;
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || start >= info.size) {
        res.writeHead(416, { "content-range": `bytes */${info.size}` });
        return res.end();
      }
      res.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${info.size}`, "content-length": end - start + 1 });
      if (req.method === "HEAD") return res.end();
      return await pipeline(createReadStream(filePath, { start, end }), res);
    }

    res.writeHead(200, { ...headers, "content-length": info.size });
    if (req.method === "HEAD") return res.end();
    return await pipeline(createReadStream(filePath), res);
  }

  if (req.method === "POST" && url.pathname === "/api/terms") {
    const body = await parseBody(req);
    const term = await service.createTerm(body);
    return json(res, 201, { ok: true, data: term });
  }

  const termMatch = url.pathname.match(/^\/api\/terms\/([^/]+)$/);
  if (req.method === "PATCH" && termMatch) {
    const body = await parseBody(req);
    const term = await service.patchTerm(decodeURIComponent(termMatch[1]), body);
    return json(res, 200, { ok: true, data: term });
  }

  if (req.method === "POST" && url.pathname === "/api/cases") {
    const body = await parseBody(req);
    const bladeCase = await service.createCase(body);
    return json(res, 201, { ok: true, data: bladeCase });
  }

  const caseMatch = url.pathname.match(/^\/api\/cases\/([^/]+)$/);
  if (req.method === "PATCH" && caseMatch) {
    const body = await parseBody(req);
    const bladeCase = await service.patchCase(decodeURIComponent(caseMatch[1]), body);
    return json(res, 200, { ok: true, data: bladeCase });
  }

  if (req.method === "POST" && url.pathname === "/api/reviews") {
    const body = await parseBody(req);
    const result = await service.reviewEvidence(body);
    return json(res, 201, { ok: true, data: result });
  }

  return fail(res, 404, "接口不存在");
}

async function serveStatic(req, res, url) {
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const normalized = normalize(decodeURIComponent(requested)).replace(/^([.][.][/\\])+/, "");
  let filePath = resolve(publicRoot, `.${normalized}`);
  if (!filePath.startsWith(publicRoot)) return fail(res, 403, "禁止访问该路径");

  try {
    const info = await stat(filePath);
    if (info.isDirectory()) filePath = join(filePath, "index.html");
  } catch {
    if (!extname(filePath)) filePath = join(publicRoot, "index.html");
  }

  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("not a file");
    res.writeHead(200, {
      "content-type": mimeTypes[extname(filePath).toLowerCase()] || "application/octet-stream",
      "content-length": info.size,
      "cache-control": extname(filePath) === ".html" ? "no-cache" : "public, max-age=300",
      "x-content-type-options": "nosniff",
      "referrer-policy": "same-origin",
      "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'"
    });
    if (req.method === "HEAD") return res.end();
    createReadStream(filePath).pipe(res);
  } catch {
    fail(res, 404, "页面不存在");
  }
}

export function startServer() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || `${host}:${port}`}`);
      if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
      if (req.method !== "GET" && req.method !== "HEAD") return fail(res, 405, "不支持的请求方法");
      return await serveStatic(req, res, url);
    } catch (error) {
      console.error(error);
      fail(res, error.statusCode || 500, error.message || "系统发生未知错误", error.details);
    }
  });

  server.listen(port, host, () => {
    console.log(`涡轮叶片词元库系统已启动： http://${host}:${port}`);
    console.log(`数据文件：${dataFile}`);
    console.log(`论文目录：${paperRoot}`);
  });

  function shutdown() {
    server.close(() => process.exit(0));
  }

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  return server;
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : "";
if (import.meta.url === invokedPath) startServer();
