import { readFile, writeFile, rename, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { randomBytes } from "node:crypto";

function stableId(prefix, category = "") {
  const suffix = randomBytes(5).toString("hex").toUpperCase();
  return [prefix, category, suffix].filter(Boolean).join("-");
}

function requireFields(body, fields) {
  const missing = fields.filter((field) => body[field] === undefined || body[field] === null || body[field] === "");
  if (missing.length) {
    const error = new Error(`缺少必填字段：${missing.join("、")}`);
    error.statusCode = 422;
    error.details = { missing };
    throw error;
  }
}

function actionStatus(action) {
  return { accept: "approved", edit: "in_review", reject: "rejected", raise_conflict: "needs_resolution", defer: "in_review" }[action];
}

function sameName(left, right) {
  return String(left || "").trim().toLowerCase() === String(right || "").trim().toLowerCase();
}

function addUnique(list, value) {
  const target = Array.isArray(list) ? list : [];
  if (!target.includes(value)) target.push(value);
  return target;
}

function createTextEvidence(store, { autoKey, document, targetType, targetId, fieldPath, candidate, confidence }) {
  const existing = store.evidence.find((item) => item.autoKey === autoKey);
  if (existing) return { evidence: existing, created: false };
  const evidence = {
    id: stableId("EVD", "AUTO"),
    autoKey,
    type: "text_span",
    documentId: document.id,
    page: Number(candidate.page) || 1,
    locator: String(candidate.locator || `第 ${candidate.page || 1} 页 · 正文词项`),
    quote: String(candidate.quote || candidate.canonicalNameEn || document.title).slice(0, 900),
    contextBefore: String(candidate.contextBefore || "").slice(0, 500),
    contextAfter: String(candidate.contextAfter || "").slice(0, 500),
    targetType,
    targetId,
    fieldPath,
    supportRole: "mention",
    confidence: Number(confidence || candidate.confidence) || 0.7,
    reviewStatus: "candidate",
    assignee: "待分配",
    sourceVersion: document.sourceVersion,
    generatedBy: "paper-rule-v1",
    generatedAt: new Date().toISOString()
  };
  store.evidence.unshift(evidence);
  return { evidence, created: true };
}

function convertPaperRecord(store, record, document, conversion) {
  let changed = false;
  const linkedTermIds = [];
  for (const candidate of record.termCandidates || []) {
    let term = store.terms.find((item) => sameName(item.canonicalNameZh, candidate.canonicalNameZh) || sameName(item.canonicalNameEn, candidate.canonicalNameEn));
    if (!term) {
      term = {
        id: stableId("TT", String(candidate.category || "METHOD_MODEL").toUpperCase().replaceAll("_", "-")),
        canonicalNameZh: String(candidate.canonicalNameZh),
        canonicalNameEn: String(candidate.canonicalNameEn),
        category: String(candidate.category || "method_model"),
        symbol: candidate.symbol || null,
        aliases: Array.isArray(candidate.aliases) ? candidate.aliases : [],
        definition: String(candidate.definition || "由论文语料自动发现的候选工程概念，定义待人工审核。"),
        definitionScope: String(candidate.definitionScope || "由来源论文限定，待人工审核"),
        unit: candidate.unit || null,
        quantityKind: candidate.quantityKind || null,
        relations: [],
        evidenceRefs: [],
        confidence: Number(candidate.confidence) || 0.72,
        reviewStatus: "candidate",
        occurrences: 0,
        sourceDocumentIds: [],
        sourceOccurrences: {},
        generatedBy: "paper-rule-v1",
        generatedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString()
      };
      store.terms.unshift(term);
      conversion.termsCreated += 1;
      changed = true;
    }
    let termChanged = false;
    const sourceDocumentIds = Array.isArray(term.sourceDocumentIds) ? term.sourceDocumentIds : [];
    if (!sourceDocumentIds.includes(document.id)) {
      sourceDocumentIds.push(document.id);
      term.sourceDocumentIds = sourceDocumentIds;
      conversion.termLinks += 1;
      termChanged = true;
    }
    const nextOccurrence = Number(candidate.occurrences) || 1;
    if (Number(term.sourceOccurrences?.[document.id]) !== nextOccurrence) {
      term.sourceOccurrences = { ...(term.sourceOccurrences || {}), [document.id]: nextOccurrence };
      termChanged = true;
    }
    const corpusOccurrences = Object.values(term.sourceOccurrences || {}).reduce((sum, count) => sum + Number(count || 0), 0);
    const nextOccurrences = Math.max(Number(term.occurrences) || 0, corpusOccurrences);
    if (term.occurrences !== nextOccurrences) {
      term.occurrences = nextOccurrences;
      termChanged = true;
    }
    linkedTermIds.push(term.id);

    const evidenceResult = createTextEvidence(store, {
      autoKey: `paper:${document.sourceHash}:term:${term.id}`,
      document,
      targetType: "term_token",
      targetId: term.id,
      fieldPath: "/canonicalNameEn",
      candidate
    });
    const evidenceRefs = Array.isArray(term.evidenceRefs) ? term.evidenceRefs : [];
    if (!evidenceRefs.includes(evidenceResult.evidence.id)) {
      evidenceRefs.push(evidenceResult.evidence.id);
      term.evidenceRefs = evidenceRefs;
      termChanged = true;
    }
    if (evidenceResult.created) {
      conversion.evidenceCreated += 1;
      termChanged = true;
    }
    else conversion.evidenceSkipped += 1;
    if (termChanged) {
      term.updatedAt = new Date().toISOString();
      changed = true;
    }
  }

  const candidate = record.caseCandidate;
  if (!candidate) return changed;
  const caseAutoKey = `paper:${document.sourceHash}:case:primary`;
  let bladeCase = store.cases.find((item) => item.autoKey === caseAutoKey);
  if (!bladeCase) {
    bladeCase = {
      id: stableId("BC", "TURB"),
      autoKey: caseAutoKey,
      name: String(candidate.name),
      caseType: String(candidate.caseType || "reported_design"),
      caseRole: String(candidate.caseRole || "reference"),
      completeness: "C1",
      documentRefs: [document.id],
      designObject: { id: stableId("OBJ", "AUTO"), component: String(candidate.component || "工程对象（待审核）"), stage: String(candidate.caseRole || "reference") },
      targets: linkedTermIds.slice(0, 4).map((termId) => ({ termId, sourceValue: "论文正文命中", role: "reported_concept", reviewStatus: "candidate" })),
      geometry: { id: stableId("GEO", "AUTO"), representation: "unresolved", parameters: [] },
      condition: { id: stableId("COND", "AUTO"), values: [] },
      constraints: [],
      runs: candidate.methods?.length ? [{ id: stableId("RUN", "AUTO"), type: "literature_method", model: candidate.methods.join("、"), mesh: null }] : [],
      results: [],
      evidenceRefs: [],
      reviewStatus: "candidate",
      generatedBy: "paper-rule-v1",
      generatedAt: new Date().toISOString(),
      sourceConfidence: Number(candidate.confidence) || 0.7,
      updatedAt: new Date().toISOString()
    };
    store.cases.unshift(bladeCase);
    conversion.casesCreated += 1;
    changed = true;
  } else {
    const nextModel = candidate.methods?.join("、") || "";
    const nextRuns = nextModel ? [{ id: bladeCase.runs?.[0]?.id || stableId("RUN", "AUTO"), type: "literature_method", model: nextModel, mesh: null }] : [];
    const needsUpdate = bladeCase.generatedBy && (
      bladeCase.name !== String(candidate.name) || bladeCase.caseType !== String(candidate.caseType || "reported_design") ||
      bladeCase.caseRole !== String(candidate.caseRole || "reference") || bladeCase.designObject?.component !== String(candidate.component || "工程对象（待审核）") ||
      (bladeCase.runs?.[0]?.model || "") !== nextModel
    );
    if (needsUpdate) {
      Object.assign(bladeCase, {
        name: String(candidate.name),
        caseType: String(candidate.caseType || "reported_design"),
        caseRole: String(candidate.caseRole || "reference"),
        runs: nextRuns,
        sourceConfidence: Number(candidate.confidence) || 0.7,
        updatedAt: new Date().toISOString()
      });
      bladeCase.designObject = { ...bladeCase.designObject, component: String(candidate.component || "工程对象（待审核）"), stage: String(candidate.caseRole || "reference") };
      conversion.casesUpdated += 1;
      changed = true;
    } else conversion.casesSkipped += 1;
  }

  const evidenceResult = createTextEvidence(store, {
    autoKey: `paper:${document.sourceHash}:case:${bladeCase.id}:object`,
    document,
    targetType: "blade_case",
    targetId: bladeCase.id,
    fieldPath: "/designObject/component",
    candidate,
    confidence: candidate.confidence
  });
  const caseEvidenceRefs = Array.isArray(bladeCase.evidenceRefs) ? bladeCase.evidenceRefs : [];
  if (!caseEvidenceRefs.includes(evidenceResult.evidence.id)) {
    caseEvidenceRefs.push(evidenceResult.evidence.id);
    bladeCase.evidenceRefs = caseEvidenceRefs;
    changed = true;
  }
  if (evidenceResult.created) {
    conversion.evidenceCreated += 1;
    changed = true;
  }
  else conversion.evidenceSkipped += 1;
  return changed;
}

export class DataService {
  #file;
  #writeQueue = Promise.resolve();

  constructor(file) {
    this.#file = resolve(file);
  }

  async read() {
    return JSON.parse(await readFile(this.#file, "utf8"));
  }

  async save(store) {
    store.meta.updatedAt = new Date().toISOString();
    this.#writeQueue = this.#writeQueue.then(async () => {
      await mkdir(dirname(this.#file), { recursive: true });
      const temp = `${this.#file}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(temp, `${JSON.stringify(store, null, 2)}\n`, "utf8");
      await rename(temp, this.#file);
    });
    await this.#writeQueue;
  }

  async createDocument(body) {
    requireFields(body, ["title", "fileName"]);
    const store = await this.read();
    const document = {
      id: stableId("DOC", "DEMO"),
      title: String(body.title).trim(),
      citation: String(body.citation || "待补充来源信息").trim(),
      year: Number(body.year) || new Date().getFullYear(),
      fileName: String(body.fileName).trim(),
      status: "queued",
      parseProgress: 0,
      pages: Number(body.pages) || 0,
      anchorCount: 0,
      caseCount: 0,
      termCount: 0,
      license: String(body.license || "项目内部评审"),
      sourceVersion: `registered:${Date.now()}`
    };
    store.documents.unshift(document);
    await this.save(store);
    return document;
  }

  async importPaperDocuments(records) {
    if (!Array.isArray(records)) {
      const error = new Error("论文导入记录必须是数组");
      error.statusCode = 422;
      throw error;
    }
    const store = await this.read();
    const result = {
      created: 0, updated: 0, skipped: 0, documents: [],
      conversion: { termsCreated: 0, termLinks: 0, casesCreated: 0, casesUpdated: 0, casesSkipped: 0, evidenceCreated: 0, evidenceSkipped: 0 }
    };
    let storeChanged = false;

    for (const record of records) {
      requireFields(record, ["title", "fileName", "sha256"]);
      const sourceHash = String(record.sha256).toLowerCase();
      let document = store.documents.find((item) => item.sourceHash === sourceHash);
      if (!document) document = store.documents.find((item) => item.fileName === record.fileName && item.sourceType === "pdf");

      const imported = {
        title: String(record.title).trim(),
        citation: String(record.authors || `${record.year || "年份待核"} · PDF 论文`).trim(),
        year: Number(record.year) || new Date().getFullYear(),
        fileName: String(record.fileName).trim(),
        sourcePath: String(record.relativePath || record.fileName),
        sourceType: "pdf",
        sourceHash,
        status: record.parseStatus === "parsed" ? "parsed" : "needs_resolution",
        parseProgress: record.parseStatus === "parsed" ? 100 : 0,
        pages: Number(record.pages) || 0,
        bytes: Number(record.bytes) || 0,
        extractedCharacters: Number(record.extractedCharacters) || 0,
        abstractPreview: String(record.abstract || "").slice(0, 1800),
        textPreview: String(record.textPreview || "").slice(0, 1200),
        termCandidates: Array.isArray(record.termCandidates) ? record.termCandidates : [],
        termCount: Array.isArray(record.termCandidates) ? record.termCandidates.length : 0,
        anchorCount: document?.anchorCount || 0,
        caseCount: document?.caseCount || 0,
        license: document?.license || "项目内部研究与验证",
        sourceVersion: `sha256:${sourceHash.slice(0, 16)}`,
        pipelineVersion: "paper-rule-v2",
        importedAt: new Date().toISOString()
      };

      if (document) {
        const unchanged = document.sourceHash === imported.sourceHash &&
          document.pages === imported.pages &&
          document.extractedCharacters === imported.extractedCharacters &&
          document.title === imported.title &&
          document.pipelineVersion === imported.pipelineVersion;
        if (unchanged) result.skipped += 1;
        else {
          Object.assign(document, imported);
          result.updated += 1;
          storeChanged = true;
        }
      } else {
        document = { id: stableId("DOC", "PAPER"), ...imported };
        store.documents.unshift(document);
        result.created += 1;
        storeChanged = true;
      }
      result.documents.push(document);
      if (convertPaperRecord(store, record, document, result.conversion)) storeChanged = true;
    }

    for (const document of result.documents) {
      const anchorCount = store.evidence.filter((item) => item.documentId === document.id).length;
      const caseCount = store.cases.filter((item) => item.documentRefs?.includes(document.id)).length;
      const termCount = store.terms.filter((item) => item.sourceDocumentIds?.includes(document.id)).length;
      const conversionStatus = anchorCount || caseCount || termCount ? "generated" : "no_candidates";
      if (document.anchorCount !== anchorCount || document.caseCount !== caseCount || document.termCount !== termCount || document.conversionStatus !== conversionStatus) storeChanged = true;
      Object.assign(document, { anchorCount, caseCount, termCount, conversionStatus });
    }

    if (storeChanged) {
      store.meta.paperImport = {
        importedAt: new Date().toISOString(),
        created: result.created,
        updated: result.updated,
        skipped: result.skipped,
        conversion: result.conversion
      };
      await this.save(store);
    }
    return result;
  }

  async createTerm(body) {
    requireFields(body, ["canonicalNameZh", "canonicalNameEn", "category", "definition"]);
    const store = await this.read();
    const duplicate = store.terms.find((item) =>
      item.canonicalNameZh.trim().toLowerCase() === String(body.canonicalNameZh).trim().toLowerCase() ||
      item.canonicalNameEn.trim().toLowerCase() === String(body.canonicalNameEn).trim().toLowerCase()
    );
    if (duplicate) {
      const error = new Error("检测到可能重复的词元");
      error.statusCode = 409;
      error.details = { duplicateId: duplicate.id };
      throw error;
    }
    const term = {
      id: stableId("TT", String(body.category).toUpperCase().replaceAll("_", "-")),
      canonicalNameZh: String(body.canonicalNameZh).trim(),
      canonicalNameEn: String(body.canonicalNameEn).trim(),
      category: String(body.category),
      symbol: body.symbol ? String(body.symbol).trim() : null,
      aliases: Array.isArray(body.aliases) ? body.aliases : String(body.aliases || "").split(/[，,]/).map((item) => item.trim()).filter(Boolean),
      definition: String(body.definition).trim(),
      definitionScope: String(body.definitionScope || "待审核后限定"),
      unit: body.unit ? String(body.unit).trim() : null,
      quantityKind: body.quantityKind || null,
      relations: [],
      evidenceRefs: Array.isArray(body.evidenceRefs) ? body.evidenceRefs : [],
      confidence: Number(body.confidence) || 0.5,
      reviewStatus: "candidate",
      occurrences: 0,
      updatedAt: new Date().toISOString()
    };
    store.terms.unshift(term);
    await this.save(store);
    return term;
  }

  async patchTerm(id, body) {
    const store = await this.read();
    const term = store.terms.find((item) => item.id === id);
    if (!term) {
      const error = new Error("未找到该术语词元");
      error.statusCode = 404;
      throw error;
    }
    const allowed = ["canonicalNameZh", "canonicalNameEn", "category", "symbol", "aliases", "definition", "definitionScope", "unit", "quantityKind", "relations", "evidenceRefs", "confidence", "reviewStatus"];
    for (const key of allowed) if (key in body) term[key] = body[key];
    term.updatedAt = new Date().toISOString();
    await this.save(store);
    return term;
  }

  async createCase(body) {
    requireFields(body, ["name", "documentId", "caseType", "designObject"]);
    const store = await this.read();
    if (!store.documents.some((item) => item.id === body.documentId)) {
      const error = new Error("来源论文不存在");
      error.statusCode = 422;
      throw error;
    }
    const bladeCase = {
      id: stableId("BC", "TURB"),
      name: String(body.name).trim(),
      caseType: body.caseType,
      caseRole: body.caseRole || "unknown",
      completeness: "C1",
      documentRefs: [body.documentId],
      designObject: { id: stableId("OBJ", "DEMO"), component: body.designObject, stage: body.caseRole || "unknown" },
      targets: [],
      geometry: { id: stableId("GEO", "DEMO"), representation: "unresolved", parameters: [] },
      condition: { id: stableId("COND", "DEMO"), values: [] },
      constraints: [], runs: [], results: [], evidenceRefs: [],
      reviewStatus: "candidate",
      updatedAt: new Date().toISOString()
    };
    store.cases.unshift(bladeCase);
    await this.save(store);
    return bladeCase;
  }

  async patchCase(id, body) {
    const store = await this.read();
    const bladeCase = store.cases.find((item) => item.id === id);
    if (!bladeCase) {
      const error = new Error("未找到该设计案例");
      error.statusCode = 404;
      throw error;
    }
    const allowed = ["name", "caseType", "caseRole", "completeness", "designObject", "targets", "geometry", "condition", "constraints", "runs", "results", "evidenceRefs", "reviewStatus"];
    for (const key of allowed) if (key in body) bladeCase[key] = body[key];
    bladeCase.updatedAt = new Date().toISOString();
    await this.save(store);
    return bladeCase;
  }

  async reviewEvidence(body) {
    requireFields(body, ["evidenceId", "action", "reviewer"]);
    const nextStatus = actionStatus(body.action);
    if (!nextStatus) {
      const error = new Error("不支持的审核动作");
      error.statusCode = 422;
      throw error;
    }
    const store = await this.read();
    const evidence = store.evidence.find((item) => item.id === body.evidenceId);
    if (!evidence) {
      const error = new Error("未找到该证据锚点");
      error.statusCode = 404;
      throw error;
    }
    const previousStatus = evidence.reviewStatus;
    evidence.reviewStatus = nextStatus;
    evidence.assignee = String(body.reviewer);
    if (body.fieldValue !== undefined && evidence.targetType === "blade_case") {
      const bladeCase = store.cases.find((item) => item.id === evidence.targetId);
      if (bladeCase && evidence.fieldPath === "/results/0/value" && bladeCase.results[0]) {
        bladeCase.results[0].value = body.fieldValue === "" ? null : Number(body.fieldValue);
        bladeCase.updatedAt = new Date().toISOString();
      }
    }
    const event = {
      id: stableId("REV", "DEMO"),
      targetType: "evidence", targetId: evidence.id, fieldPath: evidence.fieldPath,
      action: body.action, before: previousStatus, after: nextStatus,
      reasonCode: body.reasonCode || (body.action === "accept" ? "verified" : "manual_review"),
      comment: String(body.comment || "人工审核操作"),
      reviewer: String(body.reviewer), role: body.role || "reviewer", timestamp: new Date().toISOString()
    };
    store.reviewEvents.unshift(event);
    await this.save(store);
    return { evidence, event };
  }
}
