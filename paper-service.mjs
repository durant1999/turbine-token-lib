import { createReadStream } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFile as execFileCallback } from "node:child_process";
import { basename, extname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCallback);

const DOMAIN_TERMS = [
  { canonicalNameZh: "气膜冷却", canonicalNameEn: "film cooling", phrases: ["film cooling", "film-cooling", "气膜冷却"], category: "physical_phenomenon", definition: "通过冷却孔在受热表面形成低温保护膜，以降低高温主流对部件的热负荷。", definitionScope: "燃气轮机及其他高温部件表面冷却语境" },
  { canonicalNameZh: "气膜冷却效率", canonicalNameEn: "film cooling effectiveness", phrases: ["film cooling effectiveness", "adiabatic effectiveness", "气膜冷却效率", "气膜效率"], category: "performance_metric", definition: "用于量化气膜对受热表面温度保护效果的无量纲指标，具体定义与温度基准需由来源限定。", definitionScope: "气膜冷却实验、数值模拟与预测模型", unit: "1", quantityKind: "dimensionless_ratio" },
  { canonicalNameZh: "表面热流", canonicalNameEn: "surface heat flux", phrases: ["surface heat flux", "heat flux", "表面热流", "热流密度"], category: "physical_quantity", definition: "单位面积表面上的传热速率，方向和正负号约定需由来源限定。", definitionScope: "传热、热边界与逆热传导问题", unit: "W/m²", quantityKind: "heat_flux" },
  { canonicalNameZh: "表面温度", canonicalNameEn: "surface temperature", phrases: ["surface temperature", "wall temperature", "表面温度", "壁面温度"], category: "physical_quantity", definition: "固体或流体边界表面处的温度状态量。", definitionScope: "热边界、热测量与传热反演问题", unit: "K", quantityKind: "thermodynamic_temperature" },
  { canonicalNameZh: "逆热传导", canonicalNameEn: "inverse heat conduction", phrases: ["inverse heat conduction", "逆热传导"], category: "method_model", definition: "依据内部或边界温度等观测反演未知热边界条件或热物性参数的方法。", definitionScope: "逆热传导问题及其数值反演方法" },
  { canonicalNameZh: "传热系数", canonicalNameEn: "heat transfer coefficient", phrases: ["heat transfer coefficient", "heat-transfer coefficient", "传热系数"], category: "physical_quantity", definition: "表征流体与壁面之间对流换热强度的比例系数。", definitionScope: "对流换热与气膜冷却语境", unit: "W/(m²·K)", quantityKind: "heat_transfer_coefficient" },
  { canonicalNameZh: "涡轮叶片", canonicalNameEn: "turbine blade", phrases: ["turbine blade", "gas turbine blade", "涡轮叶片"], category: "component", definition: "涡轮级中从高温高压工质获取功或引导流动的叶片部件。", definitionScope: "燃气轮机与航空发动机涡轮部件" },
  { canonicalNameZh: "机器学习", canonicalNameEn: "machine learning", phrases: ["machine learning", "机器学习"], category: "method_model", definition: "从数据中学习映射关系或结构规律，并用于预测、分类、生成或决策的方法体系。", definitionScope: "工程数据建模与设计辅助" },
  { canonicalNameZh: "深度学习", canonicalNameEn: "deep learning", phrases: ["deep learning", "deep neural network", "深度学习"], category: "method_model", definition: "利用多层神经网络学习数据表征与复杂映射关系的机器学习方法。", definitionScope: "工程代理模型、场预测与参数反演" },
  { canonicalNameZh: "物理信息神经网络", canonicalNameEn: "physics-informed neural network", phrases: ["physics-informed neural network", "physics informed neural network", "pinn", "物理信息神经网络"], category: "method_model", definition: "将控制方程、边界条件等物理约束纳入神经网络训练目标的建模方法。", definitionScope: "偏微分方程求解与工程场重建" },
  { canonicalNameZh: "长短期记忆网络", canonicalNameEn: "long short-term memory", phrases: ["long-short-term-memory", "long short-term memory", "lstm", "长短期记忆"], category: "method_model", definition: "通过门控状态机制建模序列长期依赖关系的循环神经网络。", definitionScope: "序列预测与时空工程数据建模" },
  { canonicalNameZh: "偏微分方程", canonicalNameEn: "partial differential equation", phrases: ["partial differential equation", "pde", "偏微分方程"], category: "method_model", definition: "包含多变量函数及其偏导数的方程，用于描述连续介质中的空间—时间演化规律。", definitionScope: "流体、传热与其他连续介质问题" },
  { canonicalNameZh: "边界元法", canonicalNameEn: "boundary element method", phrases: ["boundary element method", "bem", "边界元法"], category: "method_model", definition: "通过边界积分方程将域内问题转化为边界离散求解的数值方法。", definitionScope: "势问题、传热与相关边值问题" },
  { canonicalNameZh: "对比表示蒸馏", canonicalNameEn: "contrastive representation distillation", phrases: ["contrastive representation distillation"], category: "method_model", definition: "通过对比学习目标将教师模型的表征结构迁移到学生模型的知识蒸馏方法。", definitionScope: "表征学习与模型压缩" }
];

function parsePdfInfo(output) {
  const info = {};
  for (const line of output.split(/\r?\n/)) {
    const separator = line.indexOf(":");
    if (separator < 0) continue;
    info[line.slice(0, separator).trim().toLowerCase()] = line.slice(separator + 1).trim();
  }
  return info;
}

function cleanText(value) {
  return String(value || "")
    .replaceAll("\uFB00", "ff")
    .replaceAll("\uFB01", "fi")
    .replaceAll("\uFB02", "fl")
    .replaceAll("\u00A0", " ")
    .replace(/([A-Za-z])-\s*\n\s*([A-Za-z])/g, "$1$2")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function filenameTitle(fileName) {
  return basename(fileName, extname(fileName)).replaceAll("_", " ").replace(/\s+/g, " ").trim();
}

function validMetadataTitle(value) {
  const title = cleanText(value);
  return title.length >= 12 && title.length <= 320 && !/^(untitled|microsoft word|article|unknown)$/i.test(title) ? title : "";
}

function inferYear(info, text) {
  const candidates = [info.creationdate, info.moddate, text.slice(0, 6000)];
  for (const candidate of candidates) {
    const matches = String(candidate || "").match(/\b(19|20)\d{2}\b/g);
    if (matches?.length) {
      const year = Number(matches.find((item) => Number(item) >= 1950 && Number(item) <= new Date().getFullYear() + 1));
      if (year) return year;
    }
  }
  return new Date().getFullYear();
}

function extractAbstract(text) {
  const match = text.match(/(?:^|\n)\s*(?:a\s*b\s*s\s*t\s*r\s*a\s*c\s*t|abstract|摘要)\s*[:：]?\s*\n?([\s\S]{80,5000}?)(?=\n\s*(?:keywords?|index terms|1\.?\s+introduction|i\.?\s+introduction|引言|关键词)\b)/i);
  if (!match) return "";
  return cleanText(match[1]).replace(/\s*\n\s*/g, " ").slice(0, 1800);
}

function countOccurrences(text, phrase) {
  const normalized = text.toLowerCase();
  const needle = phrase.toLowerCase();
  let count = 0;
  let offset = 0;
  while ((offset = normalized.indexOf(needle, offset)) >= 0) {
    count += 1;
    offset += Math.max(needle.length, 1);
  }
  return count;
}

function cleanInline(value) {
  return cleanText(value).replace(/\s*\n\s*/g, " ").trim();
}

function evidenceWindow(pageText, phrases) {
  const lower = pageText.toLowerCase();
  const matches = phrases.map((phrase) => ({ phrase, index: lower.indexOf(phrase.toLowerCase()) }))
    .filter((item) => item.index >= 0)
    .sort((a, b) => a.index - b.index || b.phrase.length - a.phrase.length);
  if (!matches.length) return null;
  const { index, phrase } = matches[0];
  const sentenceStart = Math.max(
    pageText.lastIndexOf(".", index - 1), pageText.lastIndexOf("。", index - 1),
    pageText.lastIndexOf("\n", index - 1), index - 180
  ) + 1;
  const candidates = [pageText.indexOf(".", index + phrase.length), pageText.indexOf("。", index + phrase.length), pageText.indexOf("\n", index + phrase.length)]
    .filter((value) => value >= 0 && value <= index + 420);
  const sentenceEnd = candidates.length ? Math.min(...candidates) + 1 : Math.min(pageText.length, index + phrase.length + 220);
  const quote = cleanInline(pageText.slice(Math.max(0, sentenceStart), sentenceEnd));
  return {
    quote: quote || cleanInline(pageText.slice(Math.max(0, index - 80), Math.min(pageText.length, index + phrase.length + 160))),
    contextBefore: cleanInline(pageText.slice(Math.max(0, sentenceStart - 180), Math.max(0, sentenceStart))),
    contextAfter: cleanInline(pageText.slice(sentenceEnd, Math.min(pageText.length, sentenceEnd + 180)))
  };
}

function detectTerms(pageTexts) {
  return DOMAIN_TERMS.map((definition) => {
    const occurrences = Math.max(...definition.phrases.map((phrase) => pageTexts.reduce((sum, page) => sum + countOccurrences(page, phrase), 0)));
    if (!occurrences) return null;
    for (let index = 0; index < pageTexts.length; index += 1) {
      const evidence = evidenceWindow(pageTexts[index], definition.phrases);
      if (evidence) return { ...definition, occurrences, page: index + 1, locator: `第 ${index + 1} 页 · 正文词项`, ...evidence, confidence: 0.82 };
    }
    return { ...definition, occurrences, page: 1, locator: "首页正文", quote: definition.canonicalNameEn, contextBefore: "", contextAfter: "", confidence: 0.65 };
  }).filter(Boolean).sort((a, b) => b.occurrences - a.occurrences);
}

function buildCaseCandidate(title, abstract, pageTexts, termCandidates) {
  const domainNames = new Set(termCandidates.map((item) => item.canonicalNameEn));
  const isEngineeringCase = ["film cooling", "turbine blade", "inverse heat conduction", "surface heat flux", "heat transfer coefficient"]
    .some((name) => domainNames.has(name));
  if (!isEngineeringCase) return null;
  const text = `${title}\n${abstract || pageTexts[0]?.slice(0, 1600) || ""}`.toLowerCase();
  const caseType = /\breview\b|综述/.test(text) ? "reported_design"
    : /machine learning|deep learning|neural network|\bpinn\b|\blstm\b|predict|model/.test(text) ? "hybrid"
      : /experiment|experimental|\btest\b|measurement|试验|实验|测量/.test(text) ? "experiment"
        : /simulation|numerical|computational|\bcfd\b|finite element|boundary element/.test(text) ? "simulation" : "reported_design";
  const caseRole = /optim|genetic algorithm|优化/.test(text) ? "optimized" : /baseline|reference|基准/.test(text) ? "baseline" : "reference";
  const component = domainNames.has("turbine blade") ? "涡轮叶片" : domainNames.has("film cooling") ? "气膜冷却系统" : "受热试件";
  const methodTerms = termCandidates.filter((item) => item.category === "method_model").map((item) => item.canonicalNameZh);
  const firstEvidence = termCandidates.find((item) => ["turbine blade", "film cooling", "inverse heat conduction"].includes(item.canonicalNameEn)) || termCandidates[0];
  const shortTitle = title.length > 58 ? `${title.slice(0, 58)}…` : title;
  return {
    name: `${shortTitle} · 自动抽取案例`,
    caseType,
    caseRole,
    component,
    methods: methodTerms,
    page: firstEvidence?.page || 1,
    locator: firstEvidence?.locator || "首页正文",
    quote: firstEvidence?.quote || abstract || cleanInline(pageTexts[0]).slice(0, 320),
    contextBefore: firstEvidence?.contextBefore || "",
    contextAfter: firstEvidence?.contextAfter || "",
    confidence: 0.72
  };
}

async function sha256(filePath) {
  const hash = createHash("sha256");
  await new Promise((resolvePromise, rejectPromise) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", rejectPromise);
    stream.on("end", resolvePromise);
  });
  return hash.digest("hex");
}

async function listPdfs(root) {
  const files = [];
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(directory, entry.name);
      if (entry.isDirectory()) await walk(fullPath);
      else if (entry.isFile() && extname(entry.name).toLowerCase() === ".pdf") files.push(fullPath);
    }
  }
  await walk(root);
  return files.sort((a, b) => a.localeCompare(b, "zh-CN"));
}

export class PaperIngestionService {
  #root;
  #pdfinfo;
  #pdftotext;

  constructor(paperRoot, options = {}) {
    this.#root = resolve(paperRoot);
    this.#pdfinfo = options.pdfinfo || "pdfinfo";
    this.#pdftotext = options.pdftotext || "pdftotext";
  }

  get root() {
    return this.#root;
  }

  resolveFile(relativePathValue) {
    const requested = String(relativePathValue || "").trim();
    const absolute = resolve(this.#root, requested);
    const relativePath = relative(this.#root, absolute);
    if (!requested || relativePath.startsWith("..") || relativePath === "") {
      const error = new Error("论文文件不在允许的 paper 目录内");
      error.statusCode = 403;
      throw error;
    }
    return absolute;
  }

  async inspect(filePath) {
    const absolute = resolve(filePath);
    const relativePath = relative(this.#root, absolute);
    if (relativePath.startsWith("..") || relativePath === "") throw new Error("论文文件不在允许的 paper 目录内");
    const fileInfo = await stat(absolute);
    if (!fileInfo.isFile() || extname(absolute).toLowerCase() !== ".pdf") throw new Error("目标不是 PDF 文件");

    const [{ stdout: infoOutput }, { stdout: rawText }, hash] = await Promise.all([
      execFile(this.#pdfinfo, [absolute], { encoding: "utf8", timeout: 20_000, maxBuffer: 1_000_000 }),
      execFile(this.#pdftotext, ["-f", "1", "-l", "3", "-layout", absolute, "-"], { encoding: "utf8", timeout: 40_000, maxBuffer: 8_000_000 }),
      sha256(absolute)
    ]);
    const info = parsePdfInfo(infoOutput);
    const pageTexts = rawText.split("\f").map(cleanText).filter(Boolean);
    const text = cleanText(rawText);
    const title = validMetadataTitle(info.title) || filenameTitle(absolute);
    const abstract = extractAbstract(text);
    const termCandidates = detectTerms(pageTexts);
    const caseCandidate = buildCaseCandidate(title, abstract, pageTexts, termCandidates);

    return {
      fileName: basename(absolute),
      relativePath,
      title,
      authors: cleanText(info.author),
      year: inferYear(info, text),
      pages: Number(info.pages) || 0,
      bytes: fileInfo.size,
      sha256: hash,
      abstract,
      textPreview: text.slice(0, 1200),
      extractedCharacters: text.length,
      termCandidates,
      caseCandidate,
      parseStatus: text.length >= 100 ? "parsed" : "needs_resolution"
    };
  }

  async scan({ fileNames } = {}) {
    const allowed = Array.isArray(fileNames) && fileNames.length ? new Set(fileNames.map((item) => String(item))) : null;
    const paths = (await listPdfs(this.#root)).filter((filePath) => !allowed || allowed.has(basename(filePath)));
    const documents = [];
    const errors = [];
    for (const filePath of paths) {
      try {
        documents.push(await this.inspect(filePath));
      } catch (error) {
        errors.push({ fileName: basename(filePath), error: error.message });
      }
    }
    return {
      paperRoot: this.#root,
      scannedAt: new Date().toISOString(),
      fileCount: paths.length,
      parsedCount: documents.filter((item) => item.parseStatus === "parsed").length,
      failedCount: errors.length,
      totalPages: documents.reduce((sum, item) => sum + item.pages, 0),
      totalExtractedCharacters: documents.reduce((sum, item) => sum + item.extractedCharacters, 0),
      documents,
      errors
    };
  }
}
