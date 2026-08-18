import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DataService } from "../data-service.mjs";
import { PaperIngestionService } from "../paper-service.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");

function option(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] ? resolve(args[index + 1]) : fallback;
}

const paperDir = option("--paper-dir", resolve(root, "..", "paper"));
const dataFile = option("--data-file", join(root, "data", "store.json"));
const papers = new PaperIngestionService(paperDir);
const scan = await papers.scan();

console.log(`论文目录：${paperDir}`);
console.log(`扫描结果：${scan.parsedCount}/${scan.fileCount} 篇解析成功，共 ${scan.totalPages} 页，提取 ${scan.totalExtractedCharacters} 个字符`);
for (const document of scan.documents) {
  console.log(`- ${document.fileName} | ${document.pages} 页 | ${document.extractedCharacters} 字符 | ${document.termCandidates.length} 个术语候选`);
}
for (const error of scan.errors) console.error(`- 解析失败：${error.fileName} | ${error.error}`);

if (scan.failedCount) process.exitCode = 1;
if (!dryRun && scan.documents.length) {
  const service = new DataService(dataFile);
  const result = await service.importPaperDocuments(scan.documents);
  console.log(`写入结果：新增 ${result.created}，更新 ${result.updated}，跳过 ${result.skipped}`);
  console.log(`自动转化：新增词元 ${result.conversion.termsCreated}，新增案例 ${result.conversion.casesCreated}，更新案例 ${result.conversion.casesUpdated}，新增证据 ${result.conversion.evidenceCreated}`);
} else if (dryRun) {
  console.log("当前为验证模式，未修改数据文件。");
}
