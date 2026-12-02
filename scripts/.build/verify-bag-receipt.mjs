// scripts/verify-bag-receipt.ts
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// frontend/src/bag-receipt/parser.ts
var BATCH_HEADERS = ["\u6279\u6B21", "\u6279\u6B21\u53F7", "\u6279\u53F7", "\u91C7\u96C6\u6279\u6B21", "batch", "batchno", "batch_no"];
var BAG_HEADERS = ["\u888B\u53F7", "\u5206\u888B\u53F7", "\u888B\u7F16\u53F7", "\u5305\u53F7", "\u79CD\u5B50\u888B", "bag", "bagno", "bag_no"];
var QTY_HEADERS = ["\u7C92\u6570", "\u6570\u91CF", "\u79CD\u5B50\u6570", "\u7C92", "\u5B9E\u6536\u7C92\u6570", "qty", "count", "quantity", "seeds"];
function normalizeHeader(value) {
  return value.trim().toLowerCase().replace(/[\s_\-（）()]/g, "");
}
function matchColumn(headers, candidates) {
  const normalized = headers.map(normalizeHeader);
  for (const candidate of candidates) {
    const key = normalizeHeader(candidate);
    const exact = normalized.findIndex((header) => header === key);
    if (exact >= 0) return exact;
  }
  for (const candidate of candidates) {
    const key = normalizeHeader(candidate);
    const hit = normalized.findIndex((header) => header && (header.includes(key) || key.includes(header)));
    if (hit >= 0) return hit;
  }
  return -1;
}
function splitCsvLine(line) {
  const cells = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  return cells.map((cell) => cell.trim());
}
function parseQty(raw, lineNo) {
  const cleaned = String(raw ?? "").replace(/[粒颗\s]/g, "");
  if (!/^\d+$/.test(cleaned)) {
    throw new Error(`\u7B2C ${lineNo} \u884C\u7C92\u6570\u300C${raw}\u300D\u4E0D\u662F\u6B63\u6574\u6570`);
  }
  const qty = Number(cleaned);
  if (qty <= 0) throw new Error(`\u7B2C ${lineNo} \u884C\u7C92\u6570\u5FC5\u987B\u5927\u4E8E 0`);
  if (qty > 1e6) throw new Error(`\u7B2C ${lineNo} \u884C\u7C92\u6570 ${qty} \u8D85\u51FA\u5408\u7406\u8303\u56F4`);
  return qty;
}
function normalizeBagCode(raw) {
  return raw.trim().toUpperCase().replace(/\s+/g, "");
}
function parseJson(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : data?.lines ?? data?.items ?? data?.rows;
  if (!Array.isArray(list)) {
    throw new Error("JSON \u6E05\u518C\u9700\u8981\u662F\u6570\u7EC4\uFF0C\u6216\u5305\u542B lines / items / rows \u6570\u7EC4");
  }
  return list.map((item, index) => {
    const row = item;
    const batchNo = String(row.batchNo ?? row["\u6279\u6B21"] ?? row["\u6279\u6B21\u53F7"] ?? "").trim();
    const bagNo = normalizeBagCode(String(row.bagNo ?? row["\u888B\u53F7"] ?? row["\u5206\u888B\u53F7"] ?? ""));
    const qtyRaw = row.qty ?? row["\u7C92\u6570"] ?? row["\u6570\u91CF"] ?? row["\u79CD\u5B50\u6570"];
    if (!batchNo || !bagNo || qtyRaw === void 0) {
      throw new Error(`JSON \u7B2C ${index + 1} \u884C\u7F3A\u5C11\u6279\u6B21 / \u888B\u53F7 / \u7C92\u6570\u5B57\u6BB5`);
    }
    return {
      batchNo: batchNo.toUpperCase(),
      bagNo,
      qty: parseQty(String(qtyRaw), index + 1),
      lineNo: index + 1,
      raw: JSON.stringify(item)
    };
  });
}
function parseDelimited(text) {
  const rawLines = text.replace(/^﻿/, "").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (rawLines.length === 0) throw new Error("\u6E05\u518C\u6587\u4EF6\u662F\u7A7A\u7684");
  const firstCells = splitCsvLine(rawLines[0]);
  const looksLikeHeader = firstCells.some(
    (cell) => ["\u6279\u6B21", "\u888B\u53F7", "\u7C92\u6570", "\u6570\u91CF", "batch", "bag", "qty"].some(
      (key) => normalizeHeader(cell).includes(normalizeHeader(key))
    )
  );
  let batchCol = 0;
  let bagCol = 1;
  let qtyCol = 2;
  let dataStart = 0;
  const warnings = [];
  if (looksLikeHeader) {
    batchCol = matchColumn(firstCells, BATCH_HEADERS);
    bagCol = matchColumn(firstCells, BAG_HEADERS);
    qtyCol = matchColumn(firstCells, QTY_HEADERS);
    if (batchCol < 0 || bagCol < 0 || qtyCol < 0) {
      throw new Error(
        `\u8868\u5934\u7F3A\u5C11\u5FC5\u8981\u5217\uFF08\u9700\u8981 \u6279\u6B21\u3001\u888B\u53F7\u3001\u7C92\u6570\uFF09\uFF1B\u8BC6\u522B\u5230\u8868\u5934\uFF1A${firstCells.join(" / ")}`
      );
    }
    dataStart = 1;
  } else if (firstCells.length >= 3) {
    warnings.push("\u6587\u4EF6\u6CA1\u6709\u8868\u5934\uFF0C\u5DF2\u6309\u300C\u6279\u6B21,\u888B\u53F7,\u7C92\u6570\u300D\u987A\u5E8F\u89E3\u6790");
  } else {
    const spaced = rawLines[0].split(/\s+/);
    if (spaced.length >= 3) {
      return rawLines.map((line, index) => {
        const cells = line.split(/\s+/);
        if (cells.length < 3) throw new Error(`\u7B2C ${index + 1} \u884C\u65E0\u6CD5\u8BC6\u522B\uFF1A${line}`);
        return {
          batchNo: cells[0].toUpperCase(),
          bagNo: normalizeBagCode(cells[1]),
          qty: parseQty(cells[2], index + 1),
          lineNo: index + 1,
          raw: line
        };
      });
    }
    throw new Error("\u65E0\u6CD5\u8BC6\u522B\u6E05\u518C\u683C\u5F0F\uFF1A\u9700\u8981\u8868\u5934\uFF08\u6279\u6B21,\u888B\u53F7,\u7C92\u6570\uFF09\u6216\u81F3\u5C11\u4E09\u5217\u6570\u636E");
  }
  const lines = [];
  for (let i = dataStart; i < rawLines.length; i += 1) {
    const cells = splitCsvLine(rawLines[i]);
    if (cells.length <= Math.max(batchCol, bagCol, qtyCol)) {
      throw new Error(`\u7B2C ${i + 1} \u884C\u5217\u6570\u4E0D\u8DB3\uFF1A${rawLines[i]}`);
    }
    const batchNo = cells[batchCol].trim().toUpperCase();
    const bagNo = normalizeBagCode(cells[bagCol]);
    if (!batchNo || !bagNo) throw new Error(`\u7B2C ${i + 1} \u884C\u6279\u6B21\u6216\u888B\u53F7\u4E3A\u7A7A`);
    lines.push({
      batchNo,
      bagNo,
      qty: parseQty(cells[qtyCol], i + 1),
      lineNo: i + 1,
      raw: rawLines[i]
    });
  }
  return lines;
}
function parseManifestText(text, fileName) {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("\u6587\u4EF6\u5185\u5BB9\u4E3A\u7A7A");
  const isJson = /\.json$/i.test(fileName) || trimmed.startsWith("[") || trimmed.startsWith("{");
  const lines = isJson ? parseJson(trimmed) : parseDelimited(trimmed);
  if (lines.length === 0) throw new Error("\u6E05\u518C\u4E2D\u6CA1\u6709\u4EFB\u4F55\u888B\u884C");
  const seen = /* @__PURE__ */ new Map();
  const warnings = [];
  for (const line of lines) {
    const key = `${line.batchNo}::${line.bagNo}`;
    const prev = seen.get(key);
    if (prev !== void 0) {
      warnings.push(`${key} \u5728\u7B2C ${prev} \u884C\u4E0E\u7B2C ${line.lineNo} \u884C\u91CD\u590D\u51FA\u73B0`);
    } else {
      seen.set(key, line.lineNo);
    }
  }
  return { fileName, lines, warnings };
}
function manifestContentHash(lines) {
  const canonical = lines.map((line) => `${line.batchNo}|${line.bagNo}|${line.qty}`).sort().join("\n");
  let hash = 2166136261;
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, "0")}`;
}
function bagKeyOf(batchNo, bagNo) {
  return `${batchNo.trim().toUpperCase()}::${normalizeBagCode(bagNo)}`;
}

// frontend/src/bag-receipt/engine.ts
var BAG_STORAGE_KEY = "nursery-marker:bag-receipt:v1";
function pad(value, length = 3) {
  return String(value).padStart(length, "0");
}
function dateStamp(date) {
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1, 2);
  const d = pad(date.getDate(), 2);
  return `${y}${m}${d}`;
}
function newEmptyState() {
  return {
    version: 1,
    manifests: [],
    receipts: [],
    countRecords: [],
    recountTasks: [],
    placements: [],
    writeoffs: [],
    stockMovements: [],
    audit: [],
    supplierTodos: [],
    seq: { manifest: 0, receipt: 0, count: 0, task: 0, placement: 0, writeoff: 0, movement: 0, audit: 0, todo: 0 }
  };
}
var BagReceiptService = class {
  constructor(storage, clock2 = () => /* @__PURE__ */ new Date()) {
    this.storage = storage;
    this.clock = clock2;
  }
  // ---------- 持久化 ----------
  readState() {
    const raw = this.storage.getItem(BAG_STORAGE_KEY);
    if (!raw) return newEmptyState();
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.manifests)) {
        return newEmptyState();
      }
      return { ...newEmptyState(), ...parsed, seq: { ...newEmptyState().seq, ...parsed.seq ?? {} } };
    } catch {
      return newEmptyState();
    }
  }
  writeState(state2) {
    this.storage.setItem(BAG_STORAGE_KEY, JSON.stringify(state2));
  }
  resetAll() {
    const state2 = newEmptyState();
    this.writeState(state2);
    return state2;
  }
  nowIso() {
    return this.clock().toISOString();
  }
  nextId(state2, kind, prefix) {
    state2.seq[kind] += 1;
    return `${prefix}-${dateStamp(this.clock())}-${pad(state2.seq[kind])}`;
  }
  audit(state2, type, detail, extra = {}) {
    const event = {
      eventId: this.nextId(state2, "audit", "EV"),
      at: this.nowIso(),
      type,
      detail,
      ...extra
    };
    state2.audit.unshift(event);
    return event;
  }
  // ---------- 查询 / 选择器 ----------
  snapshot() {
    return this.readState();
  }
  findReceiptLine(state2, bagKey, receiptId2) {
    const receipts = receiptId2 ? state2.receipts.filter((r) => r.receiptId === receiptId2) : [...state2.receipts].reverse();
    for (const receipt of receipts) {
      const line = receipt.lines.find((item) => item.bagKey === bagKey);
      if (line) return { receipt, line };
    }
    return void 0;
  }
  countRecordsForBag(state2, bagKey) {
    return state2.countRecords.filter((record) => record.bagKey === bagKey);
  }
  stockByBag(state2) {
    const map = /* @__PURE__ */ new Map();
    for (const movement of state2.stockMovements) {
      map.set(movement.bagKey, (map.get(movement.bagKey) ?? 0) + movement.qty);
    }
    return map;
  }
  /** 供苗库存看板：每一个回执袋一行，含可发量与依据链 */
  stockBoard() {
    const state2 = this.readState();
    const stock = this.stockByBag(state2);
    const rows = [];
    const seen = /* @__PURE__ */ new Set();
    for (const receipt of [...state2.receipts].reverse()) {
      for (const line of receipt.lines) {
        if (seen.has(line.bagKey)) continue;
        seen.add(line.bagKey);
        const placement2 = state2.placements.find((p) => p.placementId === line.placementId);
        const writeoff = state2.writeoffs.find((w) => w.writeoffId === line.writeoffId && w.outcome === "confirmed");
        rows.push({
          bagKey: line.bagKey,
          batchNo: line.batchNo,
          bagNo: line.bagNo,
          receiptId: receipt.receiptId,
          lineStatus: line.status,
          disputed: line.disputed,
          variants: line.variants,
          availableQty: stock.get(line.bagKey) ?? 0,
          placement: placement2,
          writeoff
        });
      }
    }
    return rows;
  }
  /** 某设备上已保存、尚未交接的入位事实（退出页面 / 系统回收会话后仍在） */
  devicePlacements(deviceId) {
    const state2 = this.readState();
    return state2.placements.filter((p) => p.status === "device-saved" && (!deviceId || p.deviceId === deviceId)).sort((a, b) => a.savedAt < b.savedAt ? 1 : -1);
  }
  /** 发料依据核查：清册 → 回执点收 → 设备入位事实 → 入位核销入账，逐层判定 */
  checkIssuance(batchNoRaw, bagNoRaw) {
    const state2 = this.readState();
    const batchNo = batchNoRaw.trim().toUpperCase();
    const bagNo = bagNoRaw.trim().toUpperCase().replace(/\s+/g, "");
    const bagKey = bagKeyOf(batchNo, bagNo);
    const located = this.findReceiptLine(state2, bagKey);
    const line = located?.line;
    const receipt = located?.receipt;
    const manifest = receipt ? state2.manifests.find((m) => m.manifestId === receipt.manifestId) : void 0;
    const sources = line ? line.countRecordIds.map((id) => state2.countRecords.find((c) => c.recordId === id)).filter((c) => Boolean(c)) : [];
    const placement2 = state2.placements.filter((p) => p.bagKey === bagKey).sort((a, b) => a.occurredAt < b.occurredAt ? 1 : -1)[0];
    const writeoff = placement2?.writeoffId ? state2.writeoffs.find((w) => w.writeoffId === placement2.writeoffId && w.outcome === "confirmed") : state2.writeoffs.filter((w) => w.bagKey === bagKey && w.outcome === "confirmed").sort((a, b) => a.submittedAt < b.submittedAt ? 1 : -1)[0];
    const availableQty = this.stockByBag(state2).get(bagKey) ?? 0;
    const missing = [];
    if (!manifest) missing.push("\u5C1A\u65E0\u8BE5\u888B\u7684\u5206\u888B\u6E05\u518C\u5BFC\u5165\uFF08\u53EA\u5728\u9884\u89C8\u91CC\u770B\u5230\u6587\u4EF6\u4E0D\u7B97\u5BFC\u5165\uFF09");
    if (!receipt || !line) missing.push("\u5C1A\u65E0\u5165\u5703\u70B9\u6536\u56DE\u6267\uFF08\u6587\u4EF6\u70B9\u6536\u672A\u5B8C\u6210\uFF09");
    if (line?.disputed && (line.status === "\u6709\u5DEE\u989D\u5F85\u590D\u70B9" || line.status === "\u590D\u70B9\u4E2D")) {
      missing.push(`\u70B9\u6536\u6570\u91CF\u5B58\u5728\u5DEE\u989D\uFF08${line.variants.join(" / ")} \u7C92\uFF09\u4E14\u590D\u70B9\u672A\u5B8C\u6210\uFF0C\u4E89\u8BAE\u6570\u91CF\u4E0D\u80FD\u5145\u5F53\u5230\u8D27\u53EF\u7528\u91CF`);
    }
    if (!placement2) missing.push("\u7F3A\u5C11\u72EC\u7ACB\u7684\u5B9E\u9645\u5165\u4F4D\u4E8B\u5B9E\uFF08\u6536\u82D7\u5458\u672A\u5728\u5E93\u4F4D\u626B\u63CF\u888B\u53F7\u4E0E\u5E93\u4F4D\u6807\u8BC6\uFF09");
    else if (placement2.status === "device-saved") {
      missing.push(`\u5165\u4F4D\u4E8B\u5B9E ${placement2.placementId} \u5DF2\u4FDD\u5B58\u5728\u8BBE\u5907\uFF08\u5E93\u4F4D ${placement2.locationCode}\uFF09\uFF0C\u4F46\u5C1A\u672A\u63D0\u4EA4\u5165\u4F4D\u6838\u9500 / \u4EA4\u63A5\u4F9B\u82D7\u5E93\u5B58`);
    }
    if (!writeoff) missing.push("\u7F3A\u5C11\u5165\u4F4D\u6838\u9500\uFF08\u53EF\u4ECE\u5165\u5703\u70B9\u6536\u56DE\u6267\u3001\u95E8\u5C97\u6216\u4F9B\u82D7\u5E93\u5B58\u4EFB\u4E00\u6E20\u9053\u63A5\u7EED\u63D0\u4EA4\uFF09");
    if (availableQty <= 0) missing.push("\u53EF\u53D1\u5E93\u5B58\u5C1A\u672A\u5165\u8D26");
    let nextAction = "\u53EF\u4EE5\u53D1\u6599\uFF1A\u53EF\u53D1\u5E93\u5B58\u5DF2\u6309\u6838\u9500\u5165\u8D26";
    if (!manifest || !receipt || !line) nextAction = "\u5148\u5728\u300C\u6587\u4EF6\u70B9\u6536\u300D\u5BFC\u5165\u5206\u888B\u6E05\u518C\u5E76\u51FA\u5177\u5165\u5703\u70B9\u6536\u56DE\u6267";
    else if (line.disputed && line.status !== "\u5DF2\u590D\u70B9") nextAction = "\u5148\u5728\u300C\u4F9B\u82D7\u5E93\u5B58\u300D\u9886\u53D6 B \u888B\u590D\u70B9\u4EFB\u52A1\u5E76\u6838\u5BF9\u539F\u4E24\u7B14\u6570\u91CF\u4E0E\u6765\u6E90";
    else if (!placement2) nextAction = "\u6536\u82D7\u5458\u5230\u5E93\u4F4D\u626B\u63CF\u888B\u53F7\u4E0E\u5E93\u4F4D\u6807\u8BC6\uFF0C\u4FDD\u5B58\u72EC\u7ACB\u5165\u4F4D\u4E8B\u5B9E";
    else if (placement2.status === "device-saved" || !writeoff) nextAction = "\u4ECE\u5165\u5703\u70B9\u6536\u56DE\u6267 / \u95E8\u5C97 / \u4F9B\u82D7\u5E93\u5B58\u63A5\u7EED\u8BE5\u6B21\u5165\u4F4D\u5E76\u63D0\u4EA4\u5165\u4F4D\u6838\u9500";
    return {
      bagKey,
      batchNo,
      bagNo,
      manifest: {
        present: Boolean(manifest),
        manifestId: manifest?.manifestId,
        fileName: manifest?.fileName,
        qty: manifest?.lines.find((l) => bagKeyOf(l.batchNo, l.bagNo) === bagKey)?.qty
      },
      receipt: {
        present: Boolean(receipt && line),
        receiptId: receipt?.receiptId,
        filePointQty: line?.filePointQty,
        status: line?.status,
        disputed: Boolean(line?.disputed),
        sources,
        variants: line?.variants ?? []
      },
      placement: placement2 ? {
        present: true,
        placementId: placement2.placementId,
        locationCode: placement2.locationCode,
        handler: placement2.handler,
        occurredAt: placement2.occurredAt,
        status: placement2.status
      } : { present: false },
      writeoff: writeoff ? { present: true, writeoffId: writeoff.writeoffId, channel: writeoff.channel, actor: writeoff.actor, at: writeoff.submittedAt } : { present: false },
      availableQty,
      canIssue: availableQty > 0 && missing.length === 0,
      missing,
      nextAction
    };
  }
  // ---------- 1. 文件导入清册（文件点收 → 入圃点收回执） ----------
  preview(text, fileName) {
    const parsed = parseManifestText(text, fileName);
    return { ...parsed, contentHash: manifestContentHash(parsed.lines) };
  }
  importManifest(input) {
    const importer = input.importer?.trim() || "\u70B9\u6536\u4EBA";
    let parsed;
    try {
      parsed = parseManifestText(input.text, input.fileName);
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : "\u6E05\u518C\u89E3\u6790\u5931\u8D25" };
    }
    const contentHash = manifestContentHash(parsed.lines);
    const state2 = this.readState();
    const existing = state2.manifests.find((m) => m.contentHash === contentHash);
    if (existing) {
      existing.reimports.push({ at: this.nowIso(), operator: importer, page: input.page ?? "\u6587\u4EF6\u70B9\u6536", note: "\u540C\u4E00\u6E05\u518C\u518D\u6B21\u5BFC\u5165\uFF0C\u590D\u7528\u539F\u56DE\u6267" });
      const receipt2 = state2.receipts.find((r) => r.manifestId === existing.manifestId);
      this.audit(state2, "manifest-reimported", `\u540C\u4E00\u6E05\u518C\u300A${existing.fileName}\u300B\u88AB ${importer} \u5728\u300C${input.page ?? "\u6587\u4EF6\u70B9\u6536"}\u300D\u91CD\u65B0\u5BFC\u5165\uFF1B\u590D\u7528\u56DE\u6267 ${receipt2?.receiptId ?? "\u2014"}\uFF0C\u672A\u91CD\u590D\u751F\u6210\u70B9\u6536\u6765\u6E90\uFF0C\u4E0D\u8865\u9020\u5165\u4F4D\u4F9D\u636E`, {
        actor: importer
      });
      this.writeState(state2);
      return {
        ok: true,
        duplicated: true,
        message: `\u540C\u4E00\u6E05\u518C\u5DF2\u5BFC\u5165\u8FC7\uFF1A\u6CBF\u7528\u539F\u5165\u5703\u70B9\u6536\u56DE\u6267 ${receipt2?.receiptId ?? ""}\uFF0C\u672C\u6B21\u91CD\u5BFC\u53EA\u7559\u75D5\uFF0C\u6CA1\u6709\u91CD\u590D\u70B9\u6536\u3001\u4E5F\u6CA1\u6709\u4EA7\u751F\u4EFB\u4F55\u5165\u4F4D\u4F9D\u636E`.replace("  ", " "),
        data: { manifestId: existing.manifestId, receiptId: receipt2?.receiptId, reused: true, lines: parsed.lines }
      };
    }
    const manifestId = this.nextId(state2, "manifest", "MAN");
    const receiptId2 = this.nextId(state2, "receipt", "RP");
    const manifest = {
      manifestId,
      fileName: parsed.fileName,
      contentHash,
      importer,
      importedAt: this.nowIso(),
      lines: parsed.lines,
      reimports: []
    };
    const receipt = {
      receiptId: receiptId2,
      manifestId,
      fileName: parsed.fileName,
      receiver: importer,
      issuedAt: this.nowIso(),
      lines: []
    };
    for (const line of parsed.lines) {
      const bagKey = bagKeyOf(line.batchNo, line.bagNo);
      const countRecordId = this.nextId(state2, "count", "CNT");
      const countRecord = {
        recordId: countRecordId,
        bagKey,
        batchNo: line.batchNo,
        bagNo: line.bagNo,
        qty: line.qty,
        kind: "file-manifest",
        sourceLabel: `\u5206\u888B\u6E05\u518C\u6587\u4EF6\u300A${parsed.fileName}\u300B\uFF08\u5BFC\u5165\u7ECF\u624B\u4EBA\uFF1A${importer}\uFF1B\u6587\u4EF6\u7B2C ${line.lineNo} \u884C\uFF09`,
        actor: importer,
        occurredAt: manifest.importedAt,
        fileName: parsed.fileName,
        manifestId,
        receiptId: receiptId2
      };
      state2.countRecords.push(countRecord);
      receipt.lines.push({
        bagKey,
        batchNo: line.batchNo,
        bagNo: line.bagNo,
        forecastQty: line.qty,
        filePointQty: line.qty,
        countRecordIds: [countRecordId],
        disputed: false,
        variants: [line.qty],
        status: "\u70B9\u6536\u4E00\u81F4",
        stockedQty: 0
      });
    }
    state2.manifests.push(manifest);
    state2.receipts.push(receipt);
    const todo = {
      code: `BAG-TODO-${receiptId2}`,
      kind: "receipt",
      title: `\u5206\u888B\u6587\u4EF6\u70B9\u6536\u5F85\u529E ${receiptId2}`,
      updatedAt: this.nowIso()
    };
    state2.supplierTodos.push(todo);
    this.audit(
      state2,
      "manifest-imported",
      `\u5BFC\u5165\u7ECF\u624B\u4EBA ${importer} \u5BFC\u5165\u6E05\u518C\u300A${parsed.fileName}\u300B\u5171 ${parsed.lines.length} \u888B\u3001${parsed.lines.reduce((sum, l) => sum + l.qty, 0)} \u7C92\uFF0C\u51FA\u5177\u5165\u5703\u70B9\u6536\u56DE\u6267 ${receiptId2}`,
      { actor: importer }
    );
    this.writeState(state2);
    return {
      ok: true,
      message: `\u6E05\u518C\u5DF2\u5BFC\u5165\u5E76\u51FA\u5177\u5165\u5703\u70B9\u6536\u56DE\u6267 ${receiptId2}\uFF1A${parsed.lines.length} \u888B\u7684\u70B9\u6536\u6570\u91CF\u4E0E\u7ECF\u624B\u6765\u6E90\u5DF2\u843D\u8D26\uFF0C\u7ED3\u679C\u5DF2\u5199\u5165\u4F9B\u82D7\u8BB0\u5F55\u5F85\u529E`,
      data: { manifestId, receiptId: receiptId2, reused: false, lines: parsed.lines }
    };
  }
  // ---------- 2. 另一人手录同一实物袋的数量（B12 = 30） ----------
  recordManualCount(input) {
    const actor = input.actor?.trim();
    if (!actor) return { ok: false, message: "\u8BF7\u586B\u5199\u624B\u5F55\u7ECF\u624B\u4EBA\uFF08\u53E6\u4E00\u4EBA\uFF09" };
    const qty = Number(input.qty);
    if (!Number.isInteger(qty) || qty <= 0) return { ok: false, message: "\u624B\u5F55\u5B9E\u70B9\u7C92\u6570\u5FC5\u987B\u662F\u6B63\u6574\u6570" };
    const bagKey = input.bagKey ?? (input.batchNo && input.bagNo ? bagKeyOf(input.batchNo, input.bagNo) : void 0);
    if (!bagKey) return { ok: false, message: "\u7F3A\u5C11\u888B\u53F7" };
    const state2 = this.readState();
    const located = this.findReceiptLine(state2, bagKey, input.receiptId);
    if (!located) {
      return { ok: false, message: `\u888B ${bagKey} \u4E0D\u5728\u4EFB\u4F55\u5165\u5703\u70B9\u6536\u56DE\u6267\u4E2D\uFF1A\u624B\u5F55\u6570\u91CF\u5FC5\u987B\u5BF9\u5E94\u5DF2\u6587\u4EF6\u70B9\u6536\u7684\u540C\u4E00\u5B9E\u7269\u888B` };
    }
    const { receipt, line } = located;
    const manifest = state2.manifests.find((m) => m.manifestId === receipt.manifestId);
    const recordId = this.nextId(state2, "count", "CNT");
    const record = {
      recordId,
      bagKey,
      batchNo: line.batchNo,
      bagNo: line.bagNo,
      qty,
      kind: "manual-count",
      sourceLabel: `\u53E6\u4E00\u4EBA\u624B\u5F55\u540C\u4E00\u5B9E\u7269\u888B\uFF08\u7ECF\u624B\u4EBA ${actor} \u5F53\u573A\u5B9E\u70B9\uFF09${input.note ? `\uFF1B\u5907\u6CE8\uFF1A${input.note}` : ""}`,
      actor,
      occurredAt: this.nowIso(),
      receiptId: receipt.receiptId,
      manifestId: receipt.manifestId,
      note: input.note
    };
    state2.countRecords.push(record);
    line.countRecordIds.push(recordId);
    const sourceRecords = line.countRecordIds.map((id) => state2.countRecords.find((c) => c.recordId === id)).filter((c) => Boolean(c));
    line.variants = [...new Set(sourceRecords.map((c) => c.qty))];
    line.disputed = line.variants.length > 1;
    let task;
    if (line.disputed) {
      const existingTask = state2.recountTasks.find((t) => t.bagKey === bagKey && t.status !== "\u5DF2\u590D\u70B9");
      const min = Math.min(...line.variants);
      const max = Math.max(...line.variants);
      const reason = `${line.bagNo} \u539F\u6570\u91CF\u5E76\u5B58\uFF1A${sourceRecords.map((c) => `${c.qty} \u7C92\uFF08${c.kind === "file-manifest" ? "\u6E05\u518C" : c.kind === "manual-count" ? "\u624B\u5F55" : "\u590D\u70B9"}\xB7${c.actor}\uFF09`).join("\u3001")}\uFF0C\u76F8\u5DEE ${max - min} \u7C92`;
      if (existingTask) {
        existingTask.countRecordIds = [...line.countRecordIds];
        existingTask.reason = reason;
        existingTask.gap = max - min;
        task = existingTask;
      } else {
        const taskId2 = this.nextId(state2, "task", "RC");
        task = {
          taskId: taskId2,
          bagKey,
          batchNo: line.batchNo,
          bagNo: line.bagNo,
          receiptId: receipt.receiptId,
          countRecordIds: [...line.countRecordIds],
          reason,
          gap: max - min,
          status: "\u5F85\u9886\u53D6",
          createdAt: this.nowIso()
        };
        state2.recountTasks.push(task);
        line.recountTaskId = taskId2;
        state2.supplierTodos.push({ code: `BAG-RECOUNT-${taskId2}`, kind: "recount", title: `\u5DEE\u989D\u590D\u70B9\u4EFB\u52A1 ${taskId2}`, bagKey, updatedAt: this.nowIso() });
      }
      if (line.status !== "\u5DF2\u590D\u70B9") line.status = "\u6709\u5DEE\u989D\u5F85\u590D\u70B9";
    }
    this.audit(state2, "manual-count", `\u53E6\u4E00\u4EBA ${actor} \u624B\u5F55 ${bagKey} \u5B9E\u70B9 ${qty} \u7C92\uFF0C\u4E0E\u6E05\u518C ${line.forecastQty} \u7C92\u5E76\u5217\u4FDD\u7559\uFF1B${line.disputed ? `\u5DF2\u751F\u6210 / \u66F4\u65B0\u590D\u70B9\u4EFB\u52A1 ${task?.taskId ?? ""}` : "\u6570\u91CF\u4E00\u81F4"}`, {
      actor,
      bagKey
    });
    this.writeState(state2);
    return {
      ok: true,
      message: line.disputed ? `\u5DF2\u4FDD\u7559\u624B\u5F55 ${qty} \u7C92\u8FD9\u7B14\u539F\u6570\u91CF\u4E0E\u7ECF\u624B\u6765\u6E90\uFF1B${line.bagNo} \u51FA\u73B0 ${line.variants.join(" / ")} \u7C92\u5DEE\u989D\uFF0C\u5DF2\u751F\u6210\u590D\u70B9\u4EFB\u52A1\uFF0C\u590D\u70B9\u524D\u4E0D\u4F1A\u8BA1\u5165\u53EF\u53D1\u5E93\u5B58` : `\u624B\u5F55 ${qty} \u7C92\u4E0E\u6E05\u518C\u4E00\u81F4`,
      data: { countRecord: record, task, line }
    };
  }
  // ---------- 3. 供苗领取复点 + 查原两笔 ----------
  claimRecount(taskId2, claimant) {
    const who = claimant?.trim() || "\u4F9B\u82D7\u5458";
    const state2 = this.readState();
    const task = state2.recountTasks.find((t) => t.taskId === taskId2);
    if (!task) return { ok: false, message: `\u6CA1\u6709\u627E\u5230\u590D\u70B9\u4EFB\u52A1 ${taskId2}` };
    if (task.status === "\u5DF2\u590D\u70B9") return { ok: false, message: `\u590D\u70B9\u4EFB\u52A1 ${taskId2} \u5DF2\u5B8C\u6210\uFF0C\u539F\u6570\u91CF\u4E0E\u6765\u6E90\u4FDD\u6301\u4E0D\u53D8` };
    if (task.status === "\u590D\u70B9\u4E2D" && task.claimant && task.claimant !== who) {
      return { ok: false, message: `\u8BE5\u590D\u70B9\u4EFB\u52A1\u5DF2\u7531 ${task.claimant} \u9886\u53D6\uFF0C\u4E0D\u80FD\u91CD\u590D\u9886\u53D6` };
    }
    const firstClaim = task.status === "\u5F85\u9886\u53D6";
    task.status = "\u590D\u70B9\u4E2D";
    task.claimant = who;
    task.claimedAt = this.nowIso();
    const receipt = state2.receipts.find((r) => r.receiptId === task.receiptId);
    const line = receipt?.lines.find((l) => l.bagKey === task.bagKey);
    if (line && line.status === "\u6709\u5DEE\u989D\u5F85\u590D\u70B9") line.status = "\u590D\u70B9\u4E2D";
    const sources = task.countRecordIds.map((id) => state2.countRecords.find((c) => c.recordId === id)).filter((c) => Boolean(c));
    this.audit(state2, "recount-claimed", `\u4F9B\u82D7 ${who} \u9886\u53D6 ${task.batchNo}/${task.bagNo} \u590D\u70B9\u4EFB\u52A1 ${taskId2}\uFF1A\u6838\u5BF9\u539F ${sources.length} \u7B14\u6570\u91CF\uFF08${sources.map((c) => `${c.qty}@${c.actor}`).join("\uFF0C")}\uFF09`, {
      actor: who,
      bagKey: task.bagKey
    });
    this.writeState(state2);
    return {
      ok: true,
      duplicated: !firstClaim,
      message: firstClaim ? `\u5DF2\u9886\u53D6 ${task.bagNo} \u5DEE\u989D\u590D\u70B9\u4EFB\u52A1\uFF0C\u8BF7\u6838\u5BF9\u539F\u4E24\u7B14\u6570\u91CF\u4E0E\u7ECF\u624B\u6765\u6E90\u540E\u590D\u70B9` : `${who} \u5DF2\u9886\u53D6\u8FC7\u8BE5\u4EFB\u52A1\uFF0C\u7EE7\u7EED\u590D\u70B9\u5373\u53EF`,
      data: { task, sources }
    };
  }
  submitRecount(input) {
    const actor = input.actor?.trim() || "\u590D\u70B9\u5458";
    const qty = Number(input.qty);
    if (!Number.isInteger(qty) || qty <= 0) return { ok: false, message: "\u590D\u70B9\u7C92\u6570\u5FC5\u987B\u662F\u6B63\u6574\u6570" };
    const state2 = this.readState();
    const task = state2.recountTasks.find((t) => t.taskId === input.taskId);
    if (!task) return { ok: false, message: `\u6CA1\u6709\u627E\u5230\u590D\u70B9\u4EFB\u52A1 ${input.taskId}` };
    if (task.status === "\u5F85\u9886\u53D6") return { ok: false, message: "\u8BF7\u5148\u5728\u4F9B\u82D7\u9875\u9762\u9886\u53D6\u8BE5\u590D\u70B9\u4EFB\u52A1\uFF0C\u518D\u63D0\u4EA4\u590D\u70B9\u7ED3\u679C" };
    if (task.status === "\u5DF2\u590D\u70B9") return { ok: false, message: "\u590D\u70B9\u7ED3\u679C\u5DF2\u63D0\u4EA4\uFF0C\u539F\u4E24\u7B14\u8BB0\u5F55\u4E0D\u53EF\u6539\u5199" };
    const recordId = this.nextId(state2, "count", "CNT");
    const record = {
      recordId,
      bagKey: task.bagKey,
      batchNo: task.batchNo,
      bagNo: task.bagNo,
      qty,
      kind: "recount",
      sourceLabel: `\u590D\u70B9\u7ED3\u679C\uFF08${actor} \u91CD\u6570\uFF09${input.note ? `\uFF1B${input.note}` : ""}`,
      actor,
      occurredAt: this.nowIso(),
      receiptId: task.receiptId,
      recountTaskId: task.taskId,
      note: input.note
    };
    state2.countRecords.push(record);
    task.recountRecordId = recordId;
    task.recountQty = qty;
    task.recountActor = actor;
    task.resolvedAt = this.nowIso();
    task.status = "\u5DF2\u590D\u70B9";
    const located = this.findReceiptLine(state2, task.bagKey, task.receiptId);
    if (located) {
      const line = located.line;
      line.countRecordIds.push(recordId);
      line.variants = [...new Set(line.countRecordIds.map((id) => state2.countRecords.find((c) => c.recordId === id)?.qty).filter((v) => typeof v === "number"))];
      line.status = "\u5DF2\u590D\u70B9";
      line.recountQty = qty;
      line.recountActor = actor;
      line.recountAt = task.resolvedAt;
    }
    this.audit(state2, "recount-submitted", `${actor} \u5B8C\u6210 ${task.bagNo} \u590D\u70B9\uFF0C\u590D\u70B9\u7ED3\u679C ${qty} \u7C92\u5DF2\u8FFD\u52A0\uFF1B\u539F ${task.countRecordIds.length} \u7B14\u6570\u91CF\u4E0E\u6765\u6E90\u539F\u6837\u4FDD\u7559`, {
      actor,
      bagKey: task.bagKey
    });
    this.writeState(state2);
    return { ok: true, message: `${task.bagNo} \u590D\u70B9\u5B8C\u6210\uFF1A\u590D\u70B9 ${qty} \u7C92\u5DF2\u4F5C\u4E3A\u65B0\u8BC1\u636E\u8FFD\u52A0\uFF0C\u539F 32 / 30 \u4E24\u7B14\u4E0D\u88AB\u6539\u5199\uFF1B\u4ECD\u9700\u72EC\u7ACB\u5165\u4F4D\u6838\u9500\u624D\u80FD\u8F6C\u53EF\u53D1\u5E93\u5B58`, data: { task, record } };
  }
  // ---------- 4. 库位实物扫描：独立入位事实保存在设备 ----------
  savePlacementScan(input) {
    const handler = input.handler?.trim();
    const locationCode = input.locationCode?.trim().toUpperCase();
    if (!handler) return { ok: false, message: "\u8BF7\u586B\u5199\u626B\u63CF\u7ECF\u624B\u4EBA\uFF08\u6536\u82D7\u5458\uFF09" };
    if (!locationCode) return { ok: false, message: "\u8BF7\u626B\u63CF / \u586B\u5199\u5E93\u4F4D\u6807\u8BC6" };
    const bagKey = bagKeyOf(input.batchNo, input.bagNo);
    const scanned = (input.scannedBagCode ?? input.bagNo).trim().toUpperCase().replace(/\s+/g, "");
    const bagNoNorm = input.bagNo.trim().toUpperCase().replace(/\s+/g, "");
    if (scanned && scanned !== bagNoNorm && !scanned.includes(bagNoNorm) && !bagNoNorm.includes(scanned)) {
      return { ok: false, message: `\u626B\u63CF\u888B\u53F7\u300C${input.scannedBagCode}\u300D\u4E0E\u6E05\u518C\u888B\u53F7\u300C${input.bagNo}\u300D\u4E0D\u4E00\u81F4\uFF0C\u4E0D\u80FD\u767B\u8BB0\u5165\u4F4D` };
    }
    const state2 = this.readState();
    const located = this.findReceiptLine(state2, bagKey, input.receiptId);
    if (!located) {
      return { ok: false, message: `\u888B ${bagKey} \u6CA1\u6709\u5165\u5703\u70B9\u6536\u56DE\u6267\uFF0C\u4E0D\u80FD\u51ED\u7A7A\u767B\u8BB0\u5165\u4F4D\uFF08\u6E05\u518C\u5BFC\u5165\u4E0E\u56DE\u6267\u662F\u5165\u4F4D\u7684\u524D\u7F6E\u6838\u5BF9\u4F9D\u636E\uFF09` };
    }
    const existing = state2.placements.filter((p) => p.bagKey === bagKey).sort((a, b) => a.savedAt < b.savedAt ? 1 : -1)[0];
    if (existing && existing.status === "confirmed") {
      return { ok: false, message: `\u8BE5\u888B\u5DF2\u6838\u9500\u5165\u5E93\u5B58\uFF08${existing.writeoffId}\uFF09\uFF1B\u539F\u5E93\u4F4D ${existing.locationCode}\u3001\u7ECF\u624B\u4EBA ${existing.handler}\u3001\u53D1\u751F\u65F6\u95F4 ${existing.occurredAt} \u4E0D\u53EF\u6539\u5199` };
    }
    if (existing && existing.status === "device-saved") {
      this.audit(state2, "placement-scanned", `\u91CD\u590D\u626B\u63CF ${bagKey} \u547D\u4E2D\u8BBE\u5907\u4E0A\u5DF2\u4FDD\u5B58\u7684\u5165\u4F4D\u4E8B\u5B9E ${existing.placementId}\uFF08\u5E93\u4F4D ${existing.locationCode}\uFF09\uFF0C\u672A\u91CD\u590D\u767B\u8BB0\u3001\u672A\u6539\u5199\u539F\u4E8B\u5B9E`, {
        actor: handler,
        bagKey
      });
      this.writeState(state2);
      return {
        ok: true,
        duplicated: true,
        message: `\u8BE5\u888B\u7684\u5B9E\u9645\u5165\u4F4D\u5DF2\u4FDD\u5B58\u5728\u8BBE\u5907\u4E0A\uFF08${existing.placementId}\uFF0C\u5E93\u4F4D ${existing.locationCode}\uFF09\uFF0C\u65E0\u9700\u4ECE\u67B6\u4E0A\u53D6\u4E0B\u91CD\u626B\uFF1B\u53EF\u76F4\u63A5\u4ECE\u56DE\u6267 / \u95E8\u5C97 / \u5E93\u4F4D\u63A5\u7EED\u6838\u9500`,
        data: { placement: existing, reused: true }
      };
    }
    const placementId = this.nextId(state2, "placement", "PL");
    const placement2 = {
      placementId,
      bagKey,
      batchNo: located.line.batchNo,
      bagNo: located.line.bagNo,
      scannedBagCode: scanned,
      locationCode,
      locationLabel: input.locationLabel?.trim() || void 0,
      handler,
      occurredAt: input.occurredAt ?? this.nowIso(),
      savedAt: this.nowIso(),
      deviceId: input.deviceId?.trim() || "\u672C\u8BBE\u5907",
      status: "device-saved",
      receiptId: located.receipt.receiptId
    };
    state2.placements.push(placement2);
    located.line.placementId = placementId;
    this.audit(
      state2,
      "placement-scanned",
      `\u6536\u82D7\u5458 ${handler} \u5728\u5E93\u4F4D ${locationCode}${placement2.locationLabel ? `\uFF08${placement2.locationLabel}\uFF09` : ""} \u626B\u63CF ${bagKey} \u888B\u53F7 ${scanned}\uFF0C\u5B9E\u9645\u5165\u4F4D\u4E8B\u5B9E ${placementId} \u5DF2\u4FDD\u5B58\u5728\u8BBE\u5907\uFF08\u53D1\u751F\u65F6\u95F4 ${placement2.occurredAt}\uFF09\uFF0C\u5C1A\u672A\u4EA4\u63A5\u4F9B\u82D7\u5E93\u5B58`,
      { actor: handler, bagKey }
    );
    this.writeState(state2);
    return {
      ok: true,
      message: `\u8FD9\u6B21\u5B9E\u9645\u5165\u4F4D\u5DF2\u7ECF\u4FDD\u5B58\u5728\u8BBE\u5907\u4E0A\uFF1A${bagKey} \u2192 \u5E93\u4F4D ${locationCode}\uFF0C\u7ECF\u624B\u4EBA ${handler}\uFF1B\u5728\u5165\u4F4D\u6838\u9500\u4EA4\u63A5\u7ED9\u4F9B\u82D7\u5E93\u5B58\u524D\uFF0C\u4E0D\u4F1A\u4EA7\u751F\u53EF\u53D1\u5E93\u5B58`,
      data: { placement: placement2 }
    };
  }
  /** 页面退出 / 系统回收扫描会话：只留痕，绝不删除已保存的入位事实 */
  markScanSessionReclaimed(input = {}) {
    const state2 = this.readState();
    this.audit(state2, "scan-session-reclaimed", `\u626B\u63CF\u9875\u9762\u4F1A\u8BDD\u88AB\u9000\u51FA / \u7CFB\u7EDF\u56DE\u6536\uFF08${input.page ?? "\u5E93\u4F4D\u626B\u63CF"}${input.deviceId ? `\uFF0C\u8BBE\u5907 ${input.deviceId}` : ""}\uFF09\uFF1B\u8BBE\u5907\u4E0A\u5DF2\u4FDD\u5B58\u7684\u5165\u4F4D\u4E8B\u5B9E\u7EE7\u7EED\u4FDD\u7559\uFF0C\u53EF\u4ECE\u95E8\u5C97 / \u5E93\u4F4D / \u56DE\u6267\u63A5\u7EED`, {});
    this.writeState(state2);
  }
  // ---------- 5. 入位核销（回执 / 门岗 / 供苗库存三渠道，幂等，一袋只入账一次） ----------
  submitWriteoff(input) {
    const actor = input.actor?.trim() || { receipt: "\u56DE\u6267\u63A5\u7EED\u4EBA", gate: "\u95E8\u5C97", supply: "\u4F9B\u82D7\u5458", location: "\u6536\u82D7\u5458\uFF08\u5E93\u4F4D\u63A5\u7EED\uFF09" }[input.channel];
    const bagKey = input.bagKey ?? (input.batchNo && input.bagNo ? bagKeyOf(input.batchNo, input.bagNo) : void 0);
    const state2 = this.readState();
    const placement2 = input.placementId ? state2.placements.find((p) => p.placementId === input.placementId) : bagKey ? state2.placements.filter((p) => p.bagKey === bagKey).sort((a, b) => a.savedAt < b.savedAt ? 1 : -1)[0] : void 0;
    if (!placement2) {
      return { ok: false, message: "\u7F3A\u5C11\u72EC\u7ACB\u7684\u5B9E\u9645\u5165\u4F4D\u4E8B\u5B9E\uFF0C\u4E0D\u80FD\u6838\u9500\uFF1A\u8BF7\u5148\u5728\u5E93\u4F4D\u626B\u63CF\u888B\u53F7\u4E0E\u5E93\u4F4D\u6807\u8BC6\u3002\u6E05\u518C 18 \u7C92\u53EA\u8BC1\u660E\u9884\u62A5\u4E0E\u70B9\u6536\u6570\u91CF\uFF0C\u4E0D\u80FD\u4EE3\u66FF\u5165\u4F4D\u4F9D\u636E" };
    }
    const located = this.findReceiptLine(state2, placement2.bagKey, placement2.receiptId);
    const line = located?.line;
    if (line?.disputed && (line.status === "\u6709\u5DEE\u989D\u5F85\u590D\u70B9" || line.status === "\u590D\u70B9\u4E2D")) {
      return { ok: false, message: `${placement2.bagNo} \u5C1A\u6709 ${line.variants.join(" / ")} \u7C92\u5DEE\u989D\u672A\u5B8C\u6210\u590D\u70B9\uFF0C\u4E89\u8BAE\u6570\u91CF\u4E0D\u80FD\u6838\u9500\u4E3A\u53EF\u7528\u91CF` };
    }
    if (placement2.status === "confirmed" || placement2.writeoffId) {
      const existing = state2.writeoffs.find((w) => w.writeoffId === placement2.writeoffId && w.outcome === "confirmed");
      const attemptId = this.nextId(state2, "writeoff", "WO");
      const attempt = {
        writeoffId: attemptId,
        placementId: placement2.placementId,
        bagKey: placement2.bagKey,
        batchNo: placement2.batchNo,
        bagNo: placement2.bagNo,
        channel: input.channel,
        actor,
        submittedAt: this.nowIso(),
        outcome: "duplicate",
        existingWriteoffId: existing?.writeoffId,
        message: `\u91CD\u590D\u6838\u9500\u63D0\u4EA4\uFF08${input.channel} / ${actor}\uFF09\u88AB\u62D2\u7EDD\uFF1A\u8BE5\u888B\u5DF2\u4E8E ${existing?.submittedAt ?? ""} \u7ECF ${existing?.channel ?? ""} \u6838\u9500`
      };
      state2.writeoffs.push(attempt);
      this.audit(
        state2,
        "writeoff-duplicate",
        `${input.channel} \u6E20\u9053 ${actor} \u5BF9 ${placement2.bagKey} \u63D0\u4EA4\u5165\u4F4D\u6838\u9500\uFF08${attemptId}\uFF09\u547D\u4E2D\u5DF2\u751F\u6548\u6838\u9500 ${existing?.writeoffId ?? placement2.writeoffId}\uFF1B\u672A\u91CD\u590D\u8F6C\u79FB\u5E93\u5B58\uFF0C\u539F\u5E93\u4F4D ${placement2.locationCode} / \u7ECF\u624B\u4EBA ${placement2.handler} / \u53D1\u751F\u65F6\u95F4 ${placement2.occurredAt} \u672A\u6539\u5199`,
        { actor, channel: input.channel, bagKey: placement2.bagKey }
      );
      this.writeState(state2);
      const availableQty2 = this.stockByBag(state2).get(placement2.bagKey) ?? 0;
      return {
        ok: false,
        duplicated: true,
        message: `${placement2.bagNo} \u7684\u5165\u4F4D\u5DF2\u6838\u9500\uFF1A${line?.stockedQty ?? ""} \u7C92\u5DF2\u53EA\u8F6C\u5165\u4E00\u6B21\u53EF\u53D1\u5E93\u5B58\uFF08\u6838\u9500\u5355 ${existing?.writeoffId ?? placement2.writeoffId}\uFF09\u3002\u672C\u6B21\u4ECE${channelLabel(input.channel)}\u7684\u91CD\u590D\u63D0\u4EA4\u4E0D\u518D\u5165\u8D26\uFF0C\u539F\u5E93\u4F4D\u4E0E\u70B9\u6536\u6765\u6E90\u4FDD\u6301\u4E0D\u53D8`,
        data: { writeoff: attempt, placement: placement2, availableQty: availableQty2 }
      };
    }
    const alreadyMoved = state2.stockMovements.find((m) => m.idempotencyKey === placement2.placementId);
    if (alreadyMoved) {
      placement2.status = "confirmed";
      placement2.writeoffId = alreadyMoved.writeoffId;
      this.writeState(state2);
      return this.submitWriteoff({ placementId: placement2.placementId, channel: input.channel, actor });
    }
    const qty = line?.status === "\u5DF2\u590D\u70B9" && line.recountQty ? line.recountQty : line?.filePointQty ?? 0;
    if (qty <= 0) return { ok: false, message: "\u56DE\u6267\u884C\u7F3A\u5C11\u53EF\u5165\u8D26\u7684\u70B9\u6536\u6570\u91CF\uFF0C\u4E0D\u80FD\u6838\u9500" };
    const writeoffId = this.nextId(state2, "writeoff", "WO");
    const movementId = this.nextId(state2, "movement", "MV");
    const writeoff = {
      writeoffId,
      placementId: placement2.placementId,
      bagKey: placement2.bagKey,
      batchNo: placement2.batchNo,
      bagNo: placement2.bagNo,
      channel: input.channel,
      actor,
      submittedAt: this.nowIso(),
      outcome: "confirmed",
      message: `\u5165\u4F4D\u6838\u9500\u5B8C\u6210\uFF1A${placement2.bagNo} ${qty} \u7C92\u8F6C\u5165\u53EF\u53D1\u5E93\u5B58`
    };
    const movement = {
      movementId,
      bagKey: placement2.bagKey,
      batchNo: placement2.batchNo,
      bagNo: placement2.bagNo,
      qty,
      kind: "\u5165\u4F4D\u6838\u9500\u5165\u8D26",
      placementId: placement2.placementId,
      writeoffId,
      channel: input.channel,
      actor,
      at: writeoff.submittedAt,
      idempotencyKey: placement2.placementId
    };
    placement2.status = "confirmed";
    placement2.writeoffId = writeoffId;
    state2.writeoffs.push(writeoff);
    state2.stockMovements.push(movement);
    if (line) {
      line.status = "\u5DF2\u5165\u4F4D\u6838\u9500";
      line.writeoffId = writeoffId;
      line.stockedQty = qty;
    }
    this.audit(
      state2,
      "writeoff-confirmed",
      `${channelLabel(input.channel)}\u6E20\u9053 ${actor} \u5BF9 ${placement2.bagKey} \u63D0\u4EA4\u5165\u4F4D\u6838\u9500 ${writeoffId}\uFF1A\u51ED\u5165\u4F4D\u4E8B\u5B9E ${placement2.placementId}\uFF08\u539F\u5E93\u4F4D ${placement2.locationCode}\u3001\u7ECF\u624B\u4EBA ${placement2.handler}\u3001\u53D1\u751F\u65F6\u95F4 ${placement2.occurredAt}\uFF09\u5C06 ${qty} \u7C92\u8F6C\u5165\u53EF\u53D1\u5E93\u5B58\uFF08\u6D41\u6C34 ${movementId}\uFF0C\u5E42\u7B49\u952E ${placement2.placementId}\uFF09`,
      { actor, channel: input.channel, bagKey: placement2.bagKey }
    );
    this.writeState(state2);
    const availableQty = this.stockByBag(state2).get(placement2.bagKey) ?? qty;
    return {
      ok: true,
      message: `${placement2.bagNo} \u7684 ${qty} \u7C92\u5DF2\u51ED\u72EC\u7ACB\u5165\u4F4D\u4E8B\u5B9E\u6838\u9500\u5E76\u8F6C\u5165\u53EF\u53D1\u5E93\u5B58\uFF0C\u5168\u6D41\u7A0B\u53EA\u5165\u8D26\u4E00\u6B21\uFF1B\u539F\u5E93\u4F4D\u3001\u7ECF\u624B\u4EBA\u3001\u53D1\u751F\u65F6\u95F4\u4E0E\u70B9\u6536\u6765\u6E90\u5747\u5DF2\u9501\u5B9A`,
      data: { writeoff, movement, placement: placement2, availableQty }
    };
  }
};
function channelLabel(channel) {
  return channel === "receipt" ? "\u5165\u5703\u70B9\u6536\u56DE\u6267" : channel === "gate" ? "\u95E8\u5C97" : channel === "location" ? "\u5E93\u4F4D\u63A5\u7EED" : "\u4F9B\u82D7\u5E93\u5B58";
}

// frontend/src/data/seed.ts
var SEED_ROWS = {
  "plot": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u6837\u5730\u7F16\u53F7": "PLOT-0001",
      "\u5730\u7406\u4F4D\u7F6E": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B1",
      "\u9762\u79EF\u4EA9\u6570": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B1",
      "\u571F\u58E4\u7C7B\u578B": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "PLOT-0001",
      "\u8D1F\u8D23\u4EBA": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B1",
      "\u9644\u6CE8": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u6837\u5730\u7F16\u53F7": "PLOT-0002",
      "\u5730\u7406\u4F4D\u7F6E": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B2",
      "\u9762\u79EF\u4EA9\u6570": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B2",
      "\u571F\u58E4\u7C7B\u578B": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "PLOT-0002",
      "\u8D1F\u8D23\u4EBA": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B2",
      "\u9644\u6CE8": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u6837\u5730\u7F16\u53F7": "PLOT-0003",
      "\u5730\u7406\u4F4D\u7F6E": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B3",
      "\u9762\u79EF\u4EA9\u6570": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B3",
      "\u571F\u58E4\u7C7B\u578B": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "PLOT-0003",
      "\u8D1F\u8D23\u4EBA": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B3",
      "\u9644\u6CE8": "\u6837\u5730\u767B\u8BB0\u6837\u4F8B3"
    }
  ],
  "seedling": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u82D7\u6728\u7F16\u53F7": "SEED-0001",
      "\u6811\u79CD\u540D\u79F0": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B1",
      "\u79CD\u690D\u65E5\u671F": "2026-09-01",
      "\u682A\u9AD8\u5398\u7C73": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "SEED-0001",
      "\u8D1F\u8D23\u4EBA": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B1",
      "\u9644\u6CE8": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u82D7\u6728\u7F16\u53F7": "SEED-0002",
      "\u6811\u79CD\u540D\u79F0": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B2",
      "\u79CD\u690D\u65E5\u671F": "2026-09-02",
      "\u682A\u9AD8\u5398\u7C73": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "SEED-0002",
      "\u8D1F\u8D23\u4EBA": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B2",
      "\u9644\u6CE8": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u82D7\u6728\u7F16\u53F7": "SEED-0003",
      "\u6811\u79CD\u540D\u79F0": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B3",
      "\u79CD\u690D\u65E5\u671F": "2026-09-03",
      "\u682A\u9AD8\u5398\u7C73": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "SEED-0003",
      "\u8D1F\u8D23\u4EBA": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B3",
      "\u9644\u6CE8": "\u82D7\u6728\u6807\u8BB0\u6837\u4F8B3"
    }
  ],
  "growth": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u8BB0\u5F55\u65E5\u671F": "2026-09-01",
      "\u682A\u9AD8\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B1",
      "\u80F8\u5F84\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B1",
      "\u51A0\u5E45\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "GROW-0001",
      "\u8D1F\u8D23\u4EBA": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u8BB0\u5F55\u65E5\u671F": "2026-09-02",
      "\u682A\u9AD8\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B2",
      "\u80F8\u5F84\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B2",
      "\u51A0\u5E45\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "GROW-0002",
      "\u8D1F\u8D23\u4EBA": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u8BB0\u5F55\u65E5\u671F": "2026-09-03",
      "\u682A\u9AD8\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B3",
      "\u80F8\u5F84\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B3",
      "\u51A0\u5E45\u53D8\u5316": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "GROW-0003",
      "\u8D1F\u8D23\u4EBA": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u751F\u957F\u8BB0\u5F55\u6837\u4F8B3"
    }
  ],
  "pest": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u89C2\u6D4B\u65E5\u671F": "2026-09-01",
      "\u866B\u5BB3\u79CD\u7C7B": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B1",
      "\u5371\u5BB3\u7B49\u7EA7": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B1",
      "\u53D7\u5BB3\u90E8\u4F4D": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "PEST-0001",
      "\u8D1F\u8D23\u4EBA": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B1",
      "\u9644\u6CE8": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u89C2\u6D4B\u65E5\u671F": "2026-09-02",
      "\u866B\u5BB3\u79CD\u7C7B": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B2",
      "\u5371\u5BB3\u7B49\u7EA7": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B2",
      "\u53D7\u5BB3\u90E8\u4F4D": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "PEST-0002",
      "\u8D1F\u8D23\u4EBA": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B2",
      "\u9644\u6CE8": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u89C2\u6D4B\u65E5\u671F": "2026-09-03",
      "\u866B\u5BB3\u79CD\u7C7B": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B3",
      "\u5371\u5BB3\u7B49\u7EA7": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B3",
      "\u53D7\u5BB3\u90E8\u4F4D": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "PEST-0003",
      "\u8D1F\u8D23\u4EBA": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B3",
      "\u9644\u6CE8": "\u866B\u5BB3\u89C2\u6D4B\u6837\u4F8B3"
    }
  ],
  "soil": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u91C7\u6837\u65E5\u671F": "2026-09-01",
      "\u91C7\u6837\u6DF1\u5EA6": "\u571F\u58E4\u6837\u672C\u6837\u4F8B1",
      "\u9178\u78B1\u5EA6pH": "\u571F\u58E4\u6837\u672C\u6837\u4F8B1",
      "\u6709\u673A\u8D28\u542B\u91CF": "\u571F\u58E4\u6837\u672C\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "SOIL-0001",
      "\u8D1F\u8D23\u4EBA": "\u571F\u58E4\u6837\u672C\u6837\u4F8B1",
      "\u9644\u6CE8": "\u571F\u58E4\u6837\u672C\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u91C7\u6837\u65E5\u671F": "2026-09-02",
      "\u91C7\u6837\u6DF1\u5EA6": "\u571F\u58E4\u6837\u672C\u6837\u4F8B2",
      "\u9178\u78B1\u5EA6pH": "\u571F\u58E4\u6837\u672C\u6837\u4F8B2",
      "\u6709\u673A\u8D28\u542B\u91CF": "\u571F\u58E4\u6837\u672C\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "SOIL-0002",
      "\u8D1F\u8D23\u4EBA": "\u571F\u58E4\u6837\u672C\u6837\u4F8B2",
      "\u9644\u6CE8": "\u571F\u58E4\u6837\u672C\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u91C7\u6837\u65E5\u671F": "2026-09-03",
      "\u91C7\u6837\u6DF1\u5EA6": "\u571F\u58E4\u6837\u672C\u6837\u4F8B3",
      "\u9178\u78B1\u5EA6pH": "\u571F\u58E4\u6837\u672C\u6837\u4F8B3",
      "\u6709\u673A\u8D28\u542B\u91CF": "\u571F\u58E4\u6837\u672C\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "SOIL-0003",
      "\u8D1F\u8D23\u4EBA": "\u571F\u58E4\u6837\u672C\u6837\u4F8B3",
      "\u9644\u6CE8": "\u571F\u58E4\u6837\u672C\u6837\u4F8B3"
    }
  ],
  "photo": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u62CD\u6444\u65E5\u671F": "2026-09-01",
      "\u62CD\u6444\u5BF9\u8C61": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B1",
      "\u7167\u7247\u63CF\u8FF0": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B1",
      "\u5B58\u50A8\u4F4D\u7F6E": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "PHOT-0001",
      "\u8D1F\u8D23\u4EBA": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B1",
      "\u9644\u6CE8": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u62CD\u6444\u65E5\u671F": "2026-09-02",
      "\u62CD\u6444\u5BF9\u8C61": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B2",
      "\u7167\u7247\u63CF\u8FF0": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B2",
      "\u5B58\u50A8\u4F4D\u7F6E": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "PHOT-0002",
      "\u8D1F\u8D23\u4EBA": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B2",
      "\u9644\u6CE8": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u62CD\u6444\u65E5\u671F": "2026-09-03",
      "\u62CD\u6444\u5BF9\u8C61": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B3",
      "\u7167\u7247\u63CF\u8FF0": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B3",
      "\u5B58\u50A8\u4F4D\u7F6E": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "PHOT-0003",
      "\u8D1F\u8D23\u4EBA": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B3",
      "\u9644\u6CE8": "\u73B0\u573A\u62CD\u7167\u6837\u4F8B3"
    }
  ],
  "water": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u6D47\u6C34\u65E5\u671F": "2026-09-01",
      "\u6D47\u6C34\u91CF\u5347": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B1",
      "\u6D47\u6C34\u65B9\u5F0F": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B1",
      "\u6C34\u6E90\u7C7B\u578B": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "WATE-0001",
      "\u8D1F\u8D23\u4EBA": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B1",
      "\u9644\u6CE8": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u6D47\u6C34\u65E5\u671F": "2026-09-02",
      "\u6D47\u6C34\u91CF\u5347": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B2",
      "\u6D47\u6C34\u65B9\u5F0F": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B2",
      "\u6C34\u6E90\u7C7B\u578B": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "WATE-0002",
      "\u8D1F\u8D23\u4EBA": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B2",
      "\u9644\u6CE8": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u6D47\u6C34\u65E5\u671F": "2026-09-03",
      "\u6D47\u6C34\u91CF\u5347": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B3",
      "\u6D47\u6C34\u65B9\u5F0F": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B3",
      "\u6C34\u6E90\u7C7B\u578B": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "WATE-0003",
      "\u8D1F\u8D23\u4EBA": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B3",
      "\u9644\u6CE8": "\u6D47\u6C34\u65E5\u5FD7\u6837\u4F8B3"
    }
  ],
  "fertilizer": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u65BD\u80A5\u65E5\u671F": "2026-09-01",
      "\u80A5\u6599\u79CD\u7C7B": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B1",
      "\u65BD\u7528\u91CF\u514B": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B1",
      "\u65BD\u7528\u65B9\u5F0F": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "FERT-0001",
      "\u8D1F\u8D23\u4EBA": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u65BD\u80A5\u65E5\u671F": "2026-09-02",
      "\u80A5\u6599\u79CD\u7C7B": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B2",
      "\u65BD\u7528\u91CF\u514B": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B2",
      "\u65BD\u7528\u65B9\u5F0F": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "FERT-0002",
      "\u8D1F\u8D23\u4EBA": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u65BD\u80A5\u65E5\u671F": "2026-09-03",
      "\u80A5\u6599\u79CD\u7C7B": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B3",
      "\u65BD\u7528\u91CF\u514B": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B3",
      "\u65BD\u7528\u65B9\u5F0F": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "FERT-0003",
      "\u8D1F\u8D23\u4EBA": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u65BD\u80A5\u8BB0\u5F55\u6837\u4F8B3"
    }
  ],
  "transplant": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u79FB\u683D\u65E5\u671F": "2026-09-01",
      "\u79FB\u51FA\u6837\u5730": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B1",
      "\u79FB\u5165\u6837\u5730": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B1",
      "\u79FB\u683D\u539F\u56E0": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "TRAN-0001",
      "\u8D1F\u8D23\u4EBA": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u79FB\u683D\u65E5\u671F": "2026-09-02",
      "\u79FB\u51FA\u6837\u5730": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B2",
      "\u79FB\u5165\u6837\u5730": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B2",
      "\u79FB\u683D\u539F\u56E0": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "TRAN-0002",
      "\u8D1F\u8D23\u4EBA": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u79FB\u683D\u65E5\u671F": "2026-09-03",
      "\u79FB\u51FA\u6837\u5730": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B3",
      "\u79FB\u5165\u6837\u5730": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B3",
      "\u79FB\u683D\u539F\u56E0": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "TRAN-0003",
      "\u8D1F\u8D23\u4EBA": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u79FB\u683D\u8BB0\u5F55\u6837\u4F8B3"
    }
  ],
  "death": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u6B7B\u4EA1\u65E5\u671F": "2026-09-01",
      "\u6B7B\u4EA1\u539F\u56E0": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B1",
      "\u5904\u7F6E\u65B9\u5F0F": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B1",
      "\u8865\u79CD\u8BA1\u5212": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "DEAT-0001",
      "\u8D1F\u8D23\u4EBA": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B1",
      "\u9644\u6CE8": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u6B7B\u4EA1\u65E5\u671F": "2026-09-02",
      "\u6B7B\u4EA1\u539F\u56E0": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B2",
      "\u5904\u7F6E\u65B9\u5F0F": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B2",
      "\u8865\u79CD\u8BA1\u5212": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "DEAT-0002",
      "\u8D1F\u8D23\u4EBA": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B2",
      "\u9644\u6CE8": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u6B7B\u4EA1\u65E5\u671F": "2026-09-03",
      "\u6B7B\u4EA1\u539F\u56E0": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B3",
      "\u5904\u7F6E\u65B9\u5F0F": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B3",
      "\u8865\u79CD\u8BA1\u5212": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "DEAT-0003",
      "\u8D1F\u8D23\u4EBA": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B3",
      "\u9644\u6CE8": "\u6B7B\u4EA1\u62A5\u544A\u6837\u4F8B3"
    }
  ],
  "species": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u6811\u79CD\u540D\u79F0": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B1",
      "\u79D1\u5C5E\u5206\u7C7B": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B1",
      "\u9002\u5B9C\u571F\u58E4": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B1",
      "\u751F\u957F\u5468\u671F": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "SPEC-0001",
      "\u8D1F\u8D23\u4EBA": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u6811\u79CD\u540D\u79F0": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B2",
      "\u79D1\u5C5E\u5206\u7C7B": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B2",
      "\u9002\u5B9C\u571F\u58E4": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B2",
      "\u751F\u957F\u5468\u671F": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "SPEC-0002",
      "\u8D1F\u8D23\u4EBA": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u6811\u79CD\u540D\u79F0": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B3",
      "\u79D1\u5C5E\u5206\u7C7B": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B3",
      "\u9002\u5B9C\u571F\u58E4": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B3",
      "\u751F\u957F\u5468\u671F": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "SPEC-0003",
      "\u8D1F\u8D23\u4EBA": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u6811\u79CD\u76EE\u5F55\u6837\u4F8B3"
    }
  ],
  "supplier": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u4F9B\u5E94\u5546\u540D\u79F0": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B1",
      "\u4F9B\u82D7\u6279\u6B21": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B1",
      "\u4F9B\u82D7\u6570\u91CF": 10,
      "\u5230\u8D27\u65E5\u671F": "2026-09-01",
      "\u767B\u8BB0\u7F16\u53F7": "SUPP-0001",
      "\u8D1F\u8D23\u4EBA": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u4F9B\u5E94\u5546\u540D\u79F0": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B2",
      "\u4F9B\u82D7\u6279\u6B21": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B2",
      "\u4F9B\u82D7\u6570\u91CF": 20,
      "\u5230\u8D27\u65E5\u671F": "2026-09-02",
      "\u767B\u8BB0\u7F16\u53F7": "SUPP-0002",
      "\u8D1F\u8D23\u4EBA": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u4F9B\u5E94\u5546\u540D\u79F0": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B3",
      "\u4F9B\u82D7\u6279\u6B21": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B3",
      "\u4F9B\u82D7\u6570\u91CF": 30,
      "\u5230\u8D27\u65E5\u671F": "2026-09-03",
      "\u767B\u8BB0\u7F16\u53F7": "SUPP-0003",
      "\u8D1F\u8D23\u4EBA": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u4F9B\u82D7\u8BB0\u5F55\u6837\u4F8B3"
    }
  ],
  "zone": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u5206\u533A\u7F16\u53F7": "ZONE-0001",
      "\u5206\u533A\u9762\u79EF": "\u82D7\u5703\u5206\u533A\u6837\u4F8B1",
      "\u704C\u6E89\u65B9\u5F0F": "\u82D7\u5703\u5206\u533A\u6837\u4F8B1",
      "\u906E\u9634\u7C7B\u578B": "\u82D7\u5703\u5206\u533A\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "ZONE-0001",
      "\u8D1F\u8D23\u4EBA": "\u82D7\u5703\u5206\u533A\u6837\u4F8B1",
      "\u9644\u6CE8": "\u82D7\u5703\u5206\u533A\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u5206\u533A\u7F16\u53F7": "ZONE-0002",
      "\u5206\u533A\u9762\u79EF": "\u82D7\u5703\u5206\u533A\u6837\u4F8B2",
      "\u704C\u6E89\u65B9\u5F0F": "\u82D7\u5703\u5206\u533A\u6837\u4F8B2",
      "\u906E\u9634\u7C7B\u578B": "\u82D7\u5703\u5206\u533A\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "ZONE-0002",
      "\u8D1F\u8D23\u4EBA": "\u82D7\u5703\u5206\u533A\u6837\u4F8B2",
      "\u9644\u6CE8": "\u82D7\u5703\u5206\u533A\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u5206\u533A\u7F16\u53F7": "ZONE-0003",
      "\u5206\u533A\u9762\u79EF": "\u82D7\u5703\u5206\u533A\u6837\u4F8B3",
      "\u704C\u6E89\u65B9\u5F0F": "\u82D7\u5703\u5206\u533A\u6837\u4F8B3",
      "\u906E\u9634\u7C7B\u578B": "\u82D7\u5703\u5206\u533A\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "ZONE-0003",
      "\u8D1F\u8D23\u4EBA": "\u82D7\u5703\u5206\u533A\u6837\u4F8B3",
      "\u9644\u6CE8": "\u82D7\u5703\u5206\u533A\u6837\u4F8B3"
    }
  ],
  "climate": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u8BB0\u5F55\u65E5\u671F": "2026-09-01",
      "\u6700\u9AD8\u6E29\u5EA6": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B1",
      "\u6700\u4F4E\u6E29\u5EA6": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B1",
      "\u964D\u96E8\u91CF\u6BEB\u7C73": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "CLIM-0001",
      "\u8D1F\u8D23\u4EBA": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u8BB0\u5F55\u65E5\u671F": "2026-09-02",
      "\u6700\u9AD8\u6E29\u5EA6": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B2",
      "\u6700\u4F4E\u6E29\u5EA6": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B2",
      "\u964D\u96E8\u91CF\u6BEB\u7C73": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "CLIM-0002",
      "\u8D1F\u8D23\u4EBA": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u8BB0\u5F55\u65E5\u671F": "2026-09-03",
      "\u6700\u9AD8\u6E29\u5EA6": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B3",
      "\u6700\u4F4E\u6E29\u5EA6": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B3",
      "\u964D\u96E8\u91CF\u6BEB\u7C73": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "CLIM-0003",
      "\u8D1F\u8D23\u4EBA": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u6C14\u5019\u8BB0\u5F55\u6837\u4F8B3"
    }
  ],
  "pruning": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u4FEE\u526A\u65E5\u671F": "2026-09-01",
      "\u4FEE\u526A\u7C7B\u578B": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B1",
      "\u4FEE\u526A\u5F3A\u5EA6": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B1",
      "\u64CD\u4F5C\u4EBA\u5458": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "PRUN-0001",
      "\u8D1F\u8D23\u4EBA": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u4FEE\u526A\u65E5\u671F": "2026-09-02",
      "\u4FEE\u526A\u7C7B\u578B": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B2",
      "\u4FEE\u526A\u5F3A\u5EA6": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B2",
      "\u64CD\u4F5C\u4EBA\u5458": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "PRUN-0002",
      "\u8D1F\u8D23\u4EBA": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u4FEE\u526A\u65E5\u671F": "2026-09-03",
      "\u4FEE\u526A\u7C7B\u578B": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B3",
      "\u4FEE\u526A\u5F3A\u5EA6": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B3",
      "\u64CD\u4F5C\u4EBA\u5458": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "PRUN-0003",
      "\u8D1F\u8D23\u4EBA": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u4FEE\u526A\u8BB0\u5F55\u6837\u4F8B3"
    }
  ],
  "stake": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u6869\u4F53\u7F16\u53F7": "STAK-0001",
      "\u5B89\u88C5\u65E5\u671F": "2026-09-01",
      "\u6869\u4F53\u6750\u8D28": "\u652F\u6491\u6869\u6837\u4F8B1",
      "\u662F\u5426\u9700\u8981\u66F4\u6362": "\u652F\u6491\u6869\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "STAK-0001",
      "\u8D1F\u8D23\u4EBA": "\u652F\u6491\u6869\u6837\u4F8B1",
      "\u9644\u6CE8": "\u652F\u6491\u6869\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u6869\u4F53\u7F16\u53F7": "STAK-0002",
      "\u5B89\u88C5\u65E5\u671F": "2026-09-02",
      "\u6869\u4F53\u6750\u8D28": "\u652F\u6491\u6869\u6837\u4F8B2",
      "\u662F\u5426\u9700\u8981\u66F4\u6362": "\u652F\u6491\u6869\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "STAK-0002",
      "\u8D1F\u8D23\u4EBA": "\u652F\u6491\u6869\u6837\u4F8B2",
      "\u9644\u6CE8": "\u652F\u6491\u6869\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u6869\u4F53\u7F16\u53F7": "STAK-0003",
      "\u5B89\u88C5\u65E5\u671F": "2026-09-03",
      "\u6869\u4F53\u6750\u8D28": "\u652F\u6491\u6869\u6837\u4F8B3",
      "\u662F\u5426\u9700\u8981\u66F4\u6362": "\u652F\u6491\u6869\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "STAK-0003",
      "\u8D1F\u8D23\u4EBA": "\u652F\u6491\u6869\u6837\u4F8B3",
      "\u9644\u6CE8": "\u652F\u6491\u6869\u6837\u4F8B3"
    }
  ],
  "mulch": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u8986\u6839\u65E5\u671F": "2026-09-01",
      "\u8986\u76D6\u6750\u6599": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B1",
      "\u8986\u76D6\u539A\u5EA6": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B1",
      "\u8986\u76D6\u9762\u79EF": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "MULC-0001",
      "\u8D1F\u8D23\u4EBA": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u8986\u6839\u65E5\u671F": "2026-09-02",
      "\u8986\u76D6\u6750\u6599": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B2",
      "\u8986\u76D6\u539A\u5EA6": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B2",
      "\u8986\u76D6\u9762\u79EF": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "MULC-0002",
      "\u8D1F\u8D23\u4EBA": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u8986\u6839\u65E5\u671F": "2026-09-03",
      "\u8986\u76D6\u6750\u6599": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B3",
      "\u8986\u76D6\u539A\u5EA6": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B3",
      "\u8986\u76D6\u9762\u79EF": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "MULC-0003",
      "\u8D1F\u8D23\u4EBA": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u8986\u6839\u8BB0\u5F55\u6837\u4F8B3"
    }
  ],
  "root": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u68C0\u67E5\u65E5\u671F": "2026-09-01",
      "\u6839\u7CFB\u6DF1\u5EA6": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B1",
      "\u987B\u6839\u5BC6\u5EA6": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B1",
      "\u75C5\u5BB3\u8FF9\u8C61": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "ROOT-0001",
      "\u8D1F\u8D23\u4EBA": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B1",
      "\u9644\u6CE8": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u68C0\u67E5\u65E5\u671F": "2026-09-02",
      "\u6839\u7CFB\u6DF1\u5EA6": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B2",
      "\u987B\u6839\u5BC6\u5EA6": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B2",
      "\u75C5\u5BB3\u8FF9\u8C61": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "ROOT-0002",
      "\u8D1F\u8D23\u4EBA": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B2",
      "\u9644\u6CE8": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u68C0\u67E5\u65E5\u671F": "2026-09-03",
      "\u6839\u7CFB\u6DF1\u5EA6": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B3",
      "\u987B\u6839\u5BC6\u5EA6": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B3",
      "\u75C5\u5BB3\u8FF9\u8C61": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "ROOT-0003",
      "\u8D1F\u8D23\u4EBA": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B3",
      "\u9644\u6CE8": "\u6839\u7CFB\u68C0\u67E5\u6837\u4F8B3"
    }
  ],
  "canopy": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u6D4B\u91CF\u65E5\u671F": "2026-09-01",
      "\u4E1C\u897F\u51A0\u5E45": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B1",
      "\u5357\u5317\u51A0\u5E45": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B1",
      "\u53F6\u9762\u79EF\u6307\u6570": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "CANO-0001",
      "\u8D1F\u8D23\u4EBA": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B1",
      "\u9644\u6CE8": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u6D4B\u91CF\u65E5\u671F": "2026-09-02",
      "\u4E1C\u897F\u51A0\u5E45": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B2",
      "\u5357\u5317\u51A0\u5E45": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B2",
      "\u53F6\u9762\u79EF\u6307\u6570": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "CANO-0002",
      "\u8D1F\u8D23\u4EBA": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B2",
      "\u9644\u6CE8": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u6D4B\u91CF\u65E5\u671F": "2026-09-03",
      "\u4E1C\u897F\u51A0\u5E45": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B3",
      "\u5357\u5317\u51A0\u5E45": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B3",
      "\u53F6\u9762\u79EF\u6307\u6570": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "CANO-0003",
      "\u8D1F\u8D23\u4EBA": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B3",
      "\u9644\u6CE8": "\u51A0\u5E45\u6D4B\u91CF\u6837\u4F8B3"
    }
  ],
  "seed": [
    {
      "id": 1,
      "status": "\u8349\u7A3F",
      "pending": true,
      "abnormal": false,
      "\u91C7\u96C6\u65E5\u671F": "2026-09-01",
      "\u6BCD\u6811\u7F16\u53F7": "SEED-0001",
      "\u79CD\u5B50\u6570\u91CF": 10,
      "\u79CD\u5B50\u8D28\u91CF": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B1",
      "\u767B\u8BB0\u7F16\u53F7": "SEED-0001",
      "\u8D1F\u8D23\u4EBA": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B1",
      "\u9644\u6CE8": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B1"
    },
    {
      "id": 2,
      "status": "\u5F85\u786E\u8BA4",
      "pending": true,
      "abnormal": true,
      "\u91C7\u96C6\u65E5\u671F": "2026-09-02",
      "\u6BCD\u6811\u7F16\u53F7": "SEED-0002",
      "\u79CD\u5B50\u6570\u91CF": 20,
      "\u79CD\u5B50\u8D28\u91CF": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B2",
      "\u767B\u8BB0\u7F16\u53F7": "SEED-0002",
      "\u8D1F\u8D23\u4EBA": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B2",
      "\u9644\u6CE8": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B2"
    },
    {
      "id": 3,
      "status": "\u5DF2\u786E\u8BA4",
      "pending": false,
      "abnormal": false,
      "\u91C7\u96C6\u65E5\u671F": "2026-09-03",
      "\u6BCD\u6811\u7F16\u53F7": "SEED-0003",
      "\u79CD\u5B50\u6570\u91CF": 30,
      "\u79CD\u5B50\u8D28\u91CF": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B3",
      "\u767B\u8BB0\u7F16\u53F7": "SEED-0003",
      "\u8D1F\u8D23\u4EBA": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B3",
      "\u9644\u6CE8": "\u91C7\u79CD\u8BB0\u5F55\u6837\u4F8B3"
    }
  ]
};

// frontend/src/data/local-store.ts
var STORAGE_KEY = "nursery-marker:entries";
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}
function readStorage() {
  const fallback = clone(SEED_ROWS);
  if (typeof window === "undefined" || !window.localStorage) {
    return fallback;
  }
  const raw = window.localStorage.getItem(STORAGE_KEY);
  if (!raw) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback));
    return fallback;
  }
  try {
    const parsed = JSON.parse(raw);
    return { ...fallback, ...parsed };
  } catch {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(fallback));
    return fallback;
  }
}
var cache = null;
function allRows() {
  if (cache === null) {
    cache = readStorage();
  }
  return cache;
}
function listRows(key) {
  return allRows()[key] ?? [];
}
function saveRows(key, rows) {
  const next = { ...allRows(), [key]: rows };
  cache = next;
  if (typeof window !== "undefined" && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }
}

// frontend/src/bag-receipt/supplier-sync.ts
var SUPPLIER_FIELDS = ["\u4F9B\u5E94\u5546\u540D\u79F0", "\u4F9B\u82D7\u6279\u6B21", "\u4F9B\u82D7\u6570\u91CF", "\u5230\u8D27\u65E5\u671F", "\u767B\u8BB0\u7F16\u53F7", "\u8D1F\u8D23\u4EBA", "\u9644\u6CE8"];
function dateOf(iso) {
  return iso.slice(0, 10);
}
function sourceBrief(record) {
  const kind = record.kind === "file-manifest" ? "\u6E05\u518C" : record.kind === "manual-count" ? "\u624B\u5F55" : "\u590D\u70B9";
  return `${record.qty}\u7C92(${kind}\xB7${record.actor})`;
}
function buildSupplierTodos(state2) {
  const drafts = [];
  for (const receipt of [...state2.receipts].reverse()) {
    const batches = [...new Set(receipt.lines.map((line) => line.batchNo))].join("\u3001");
    const total = receipt.lines.reduce((sum, line) => sum + line.forecastQty, 0);
    const bagSummary = receipt.lines.map((line) => {
      const extra = line.disputed ? `\uFF0C\u5DEE\u989D${line.variants.join("/")}\u5F85\u590D\u70B9` : line.status === "\u5DF2\u5165\u4F4D\u6838\u9500" ? "\uFF0C\u5DF2\u5165\u4F4D\u6838\u9500" : "\uFF0C\u5F85\u5165\u4F4D\u6838\u9500";
      return `${line.bagNo} ${line.filePointQty}\u7C92${extra}`;
    }).join("\uFF1B");
    const disputed = receipt.lines.some((line) => line.disputed && line.status !== "\u5DF2\u590D\u70B9");
    drafts.push({
      code: `BAG-TODO-${receipt.receiptId}`,
      pending: true,
      abnormal: disputed,
      values: {
        \u4F9B\u5E94\u5546\u540D\u79F0: `\u5206\u888B\u6536\u79CD\xB7\u6587\u4EF6\u70B9\u6536\uFF08${receipt.receiver}\uFF09`,
        \u4F9B\u82D7\u6279\u6B21: `${batches} \u5206\u888B\u6E05\u518C / \u56DE\u6267 ${receipt.receiptId}`,
        \u4F9B\u82D7\u6570\u91CF: `\u6587\u4EF6\u70B9\u6536\u5408\u8BA1 ${total} \u7C92\uFF1A${bagSummary}`,
        \u5230\u8D27\u65E5\u671F: dateOf(receipt.issuedAt),
        \u767B\u8BB0\u7F16\u53F7: `BAG-TODO-${receipt.receiptId}`,
        \u8D1F\u8D23\u4EBA: receipt.receiver,
        \u9644\u6CE8: "\u624B\u673A\u6587\u4EF6\u70B9\u6536\u5F85\u529E\uFF1A\u6536\u82D7\u5458\u51ED\u5165\u5703\u70B9\u6536\u56DE\u6267\uFF0C\u628A\u5DF2\u5728\u5E93\u4F4D\u5B9E\u9645\u5165\u4F4D\u5E76\u6838\u9500\u7684\u888B\u8F6C\u5165\u53EF\u53D1\u5E93\u5B58\uFF1B\u6709\u5DEE\u989D\u7684\u888B\u5148\u9886\u590D\u70B9\u3002\u6E05\u518C\u6570\u91CF\u53EA\u8BC1\u660E\u9884\u62A5\u4E0E\u70B9\u6536\uFF0C\u4E0D\u7B49\u4E8E\u5230\u8D27\u53EF\u7528\u91CF\u3002"
      }
    });
  }
  for (const task of [...state2.recountTasks].reverse()) {
    const sources = task.countRecordIds.map((id) => state2.countRecords.find((record) => record.recordId === id)).filter((record) => Boolean(record));
    const done = task.status === "\u5DF2\u590D\u70B9";
    drafts.push({
      code: `BAG-RECOUNT-${task.taskId}`,
      pending: !done,
      abnormal: !done,
      values: {
        \u4F9B\u5E94\u5546\u540D\u79F0: `\u5206\u888B\u6536\u79CD\xB7${task.bagNo} \u5DEE\u989D\u590D\u70B9\uFF08${task.claimant ? `${task.claimant}\u5DF2\u9886\u53D6` : "\u5F85\u9886\u53D6"}\uFF09`,
        \u4F9B\u82D7\u6279\u6B21: `${task.batchNo}/${task.bagNo} \u590D\u70B9\u4EFB\u52A1 ${task.taskId}`,
        \u4F9B\u82D7\u6570\u91CF: task.reason,
        \u5230\u8D27\u65E5\u671F: dateOf(task.createdAt),
        \u767B\u8BB0\u7F16\u53F7: `BAG-RECOUNT-${task.taskId}`,
        \u8D1F\u8D23\u4EBA: task.claimant ?? "\u6536\u82D7\u5458\uFF08\u4F9B\u82D7\uFF09",
        \u9644\u6CE8: `\u539F\u4E24\u7B14\u539F\u6837\u4FDD\u7559\uFF1A${sources.map(sourceBrief).join("\uFF1B")}\u3002\u590D\u70B9\u5B8C\u6210\u524D\u4E0D\u5F97\u5F53\u6210\u4E24\u4EFD\u53EF\u53D1\u5E93\u5B58\uFF0C\u4E89\u8BAE\u6570\u91CF\u4E0D\u5F97\u5145\u5F53\u5DF2\u5230\u8D27\u53EF\u7528\u91CF\uFF1B\u590D\u70B9\u540E\u4ECD\u9700\u72EC\u7ACB\u5165\u4F4D\u6838\u9500\u624D\u80FD\u53D1\u6599\u3002`
      }
    });
  }
  return drafts;
}
function syncSupplierTodos(state2) {
  const drafts = buildSupplierTodos(state2);
  const rows = listRows("supplier");
  let created = 0;
  let updated = 0;
  let nextId = Math.max(0, ...rows.map((row) => Number(row.id) || 0));
  for (const draft of drafts) {
    const index = rows.findIndex((row) => String(row["\u767B\u8BB0\u7F16\u53F7"] ?? "") === draft.code);
    if (index >= 0) {
      const existing = rows[index];
      rows[index] = {
        ...existing,
        ...Object.fromEntries(SUPPLIER_FIELDS.map((field) => [field, draft.values[field] ?? ""])),
        // 保留通用工作台里可能发生过的状态流转；待办语义仅在仍未完结时更新 pending
        pending: existing.pending ?? draft.pending,
        abnormal: draft.abnormal || Boolean(existing.abnormal)
      };
      updated += 1;
    } else {
      nextId += 1;
      const row = {
        id: nextId,
        ...Object.fromEntries(SUPPLIER_FIELDS.map((field) => [field, draft.values[field] ?? ""])),
        status: "\u5F85\u786E\u8BA4",
        pending: draft.pending,
        abnormal: draft.abnormal
      };
      rows.push(row);
      created += 1;
    }
  }
  saveRows("supplier", rows);
  return { created, updated };
}

// scripts/verify-bag-receipt.ts
var here = path.dirname(fileURLToPath(import.meta.url));
var fixturesDir = path.resolve(here, "../../frontend/public/fixtures");
var passed = 0;
function check(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  \u2705 ${name}`);
  } catch (error) {
    console.error(`  \u274C ${name}`);
    console.error(`     ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
var MemoryStorage = class {
  map = /* @__PURE__ */ new Map();
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, value);
  }
  dump() {
    return Object.fromEntries(this.map);
  }
};
function makeClock(start = "2026-12-02T08:00:00.000Z") {
  let current = new Date(start).getTime();
  return () => new Date(current += 47e3);
}
var M22_CSV = `\u6279\u6B21,\u888B\u53F7,\u7C92\u6570,\u5907\u6CE8
M22,B12,32,\u5206\u888B\u6E05\u518C
M22,B13,18,\u5206\u888B\u6E05\u518C
`;
var B14_CSV = `\u6279\u6B21,\u888B\u53F7,\u7C92\u6570,\u5907\u6CE8
M22,B14,12,\u53EA\u9884\u89C8
`;
console.log("\n[0] \u4ED3\u5E93\u81EA\u5E26\u6E05\u518C\u6587\u4EF6\u53EF\u88AB\u540C\u4E00\u89E3\u6790\u7BA1\u7EBF\u8BFB\u53D6");
var diskCsv = fs.readFileSync(path.join(fixturesDir, "m22-\u5206\u888B\u6E05\u518C.csv"), "utf8");
var b14Disk = fs.readFileSync(path.join(fixturesDir, "m22-b14-\u4EC5\u9884\u89C8.csv"), "utf8");
var kv = new MemoryStorage();
var clock = makeClock();
var svc = new BagReceiptService(kv, clock);
check("\u78C1\u76D8 fixture m22-\u5206\u888B\u6E05\u518C.csv \u542B B12=32\u3001B13=18", () => {
  const parsed = svc.preview(diskCsv, "m22-\u5206\u888B\u6E05\u518C.csv");
  const b12 = parsed.lines.find((l) => l.bagNo === "B12");
  const b13 = parsed.lines.find((l) => l.bagNo === "B13");
  assert.equal(b12?.qty, 32);
  assert.equal(b13?.qty, 18);
});
check("\u78C1\u76D8 B14 \u4EC5\u9884\u89C8 fixture \u53EF\u89E3\u6790\u4E3A B14=12", () => {
  const parsed = svc.preview(b14Disk, "m22-b14-\u4EC5\u9884\u89C8.csv");
  assert.equal(parsed.lines[0]?.bagNo, "B14");
  assert.equal(parsed.lines[0]?.qty, 12);
});
console.log("\n[1] \u5148\u4ECE\u6587\u4EF6\u5BFC\u5165 M22 \u5206\u888B\u6E05\u518C \u2192 \u5165\u5703\u70B9\u6536\u56DE\u6267");
var imported = svc.importManifest({ text: M22_CSV, fileName: "m22-\u5206\u888B\u6E05\u518C.csv", importer: "\u70B9\u6536\u4EBA\xB7\u963F\u9752", page: "\u624B\u673A\u6587\u4EF6\u70B9\u6536" });
check("\u5BFC\u5165\u6210\u529F\u5E76\u8FD4\u56DE\u56DE\u6267\u53F7", () => {
  assert.equal(imported.ok, true, imported.message);
  assert.match(String(imported.data?.receiptId), /^RP-20261202-\d{3}$/);
});
var receiptId = imported.data.receiptId;
var state = svc.snapshot();
check("\u56DE\u6267\u542B B12 32\u3001B13 18 \u4E24\u6761\u70B9\u6536\u884C\u4E14\u65E0\u5DEE\u989D", () => {
  const receipt = state.receipts.find((r) => r.receiptId === receiptId);
  assert.ok(receipt);
  const b12 = receipt.lines.find((l) => l.bagNo === "B12");
  const b13 = receipt.lines.find((l) => l.bagNo === "B13");
  assert.equal(b12.filePointQty, 32);
  assert.equal(b13.filePointQty, 18);
  assert.equal(b12.disputed, false);
  assert.deepEqual(b12.variants, [32]);
  assert.equal(b13.status, "\u70B9\u6536\u4E00\u81F4");
});
check("\u6BCF\u888B\u90FD\u6709\u5E26\u6587\u4EF6\u540D\u4E0E\u5BFC\u5165\u4EBA\u7684\u6E05\u518C\u6765\u6E90\u8BB0\u5F55", () => {
  const b12Src = state.countRecords.find((r) => r.bagKey === "M22::B12" && r.kind === "file-manifest");
  const b13Src = state.countRecords.find((r) => r.bagKey === "M22::B13" && r.kind === "file-manifest");
  assert.equal(b12Src.qty, 32);
  assert.equal(b13Src.qty, 18);
  assert.ok(b12Src.sourceLabel.includes("m22-\u5206\u888B\u6E05\u518C.csv"));
  assert.ok(b12Src.sourceLabel.includes("\u70B9\u6536\u4EBA\xB7\u963F\u9752"));
  assert.equal(b12Src.actor, "\u70B9\u6536\u4EBA\xB7\u963F\u9752");
  assert.ok(b12Src.occurredAt);
});
check("\u5BFC\u5165\u540E\u4EFB\u4F55\u888B\u90FD\u8FD8\u6CA1\u6709\u53EF\u53D1\u5E93\u5B58", () => {
  const basis12 = svc.checkIssuance("M22", "B12");
  const basis13 = svc.checkIssuance("M22", "B13");
  assert.equal(basis12.availableQty, 0);
  assert.equal(basis13.availableQty, 0);
  assert.equal(basis13.canIssue, false);
});
console.log("\n[2] \u53E6\u4E00\u4EBA\u624B\u5F55\u540C\u4E00\u5B9E\u7269 B12 \u888B\u5B9E\u70B9 30 \u7C92");
var manual = svc.recordManualCount({ receiptId, bagKey: "M22::B12", qty: 30, actor: "\u624B\u5F55\u4EBA\xB7\u963F\u5C9A", note: "\u8D27\u67B6\u524D\u5F53\u573A\u590D\u70B9" });
check("\u624B\u5F55 30 \u6210\u529F\u5E76\u751F\u6210 B12 \u5DEE\u989D\u590D\u70B9\u4EFB\u52A1", () => {
  assert.equal(manual.ok, true, manual.message);
  assert.equal(manual.data?.task?.status, "\u5F85\u9886\u53D6");
  assert.equal(manual.data?.task?.gap, 2);
});
state = svc.snapshot();
var b12Line = state.receipts.find((r) => r.receiptId === receiptId).lines.find((l) => l.bagNo === "B12");
var taskId = b12Line.recountTaskId;
check("B12 \u539F 32 \u4E0E\u65B0 30 \u4E24\u7B14\u539F\u6570\u91CF\u3001\u7ECF\u624B\u6765\u6E90\u540C\u65F6\u4FDD\u7559", () => {
  assert.deepEqual(b12Line.variants.sort((a, b) => a - b), [30, 32]);
  assert.equal(b12Line.disputed, true);
  const records = state.countRecords.filter((r) => r.bagKey === "M22::B12");
  assert.equal(records.length, 2);
  const file32 = records.find((r) => r.kind === "file-manifest");
  const manual30 = records.find((r) => r.kind === "manual-count");
  assert.equal(file32?.qty, 32);
  assert.equal(manual30?.qty, 30);
  assert.equal(file32?.actor, "\u70B9\u6536\u4EBA\xB7\u963F\u9752");
  assert.equal(manual30?.actor, "\u624B\u5F55\u4EBA\xB7\u963F\u5C9A");
  assert.ok(manual30.sourceLabel.includes("\u53E6\u4E00\u4EBA"));
});
check("\u4E89\u8BAE\u72B6\u6001\u4E0B B12 \u4E0D\u80FD\u53D1\u6599\uFF0C\u4E14\u4E0D\u5B58\u5728\u4E24\u4EFD\u5E93\u5B58", () => {
  const basis = svc.checkIssuance("M22", "B12");
  assert.equal(basis.canIssue, false);
  assert.equal(basis.availableQty, 0);
  assert.ok(basis.missing.some((m) => m.includes("\u5DEE\u989D")));
});
console.log("\n[3] \u4ECE\u4F9B\u82D7\u7ED9 B12 \u9886\u590D\u70B9\u5E76\u67E5\u539F\u4E24\u7B14");
var claim = svc.claimRecount(taskId, "\u4F9B\u82D7\u5458\xB7\u963F\u82D7");
check("\u9886\u53D6\u6210\u529F\uFF0C\u4EFB\u52A1\u8FDB\u5165\u590D\u70B9\u4E2D\u5E76\u5E26\u9886\u53D6\u4EBA/\u65F6\u95F4", () => {
  assert.equal(claim.ok, true, claim.message);
  assert.equal(claim.data?.task?.status, "\u590D\u70B9\u4E2D");
  assert.equal(claim.data?.task?.claimant, "\u4F9B\u82D7\u5458\xB7\u963F\u82D7");
  assert.ok(claim.data?.task?.claimedAt);
  assert.equal(claim.data?.sources?.length, 2);
  const qtys = claim.data.sources.map((s) => s.qty).sort((a, b) => a - b);
  assert.deepEqual(qtys, [30, 32]);
});
var claimAgain = svc.claimRecount(taskId, "\u4F9B\u82D7\u5458\xB7\u963F\u82D7");
check("\u540C\u4E00\u4EBA\u91CD\u590D\u9886\u53D6\u5E42\u7B49\uFF0C\u4E0D\u62A5\u9519", () => {
  assert.equal(claimAgain.ok, true);
  assert.equal(claimAgain.duplicated, true);
});
var claimOther = svc.claimRecount(taskId, "\u53E6\u4E00\u4E2A\u4F9B\u82D7\u5458");
check("\u4ED6\u4EBA\u4E0D\u80FD\u91CD\u590D\u9886\u53D6\u5DF2\u88AB\u9886\u53D6\u7684\u4EFB\u52A1", () => {
  assert.equal(claimOther.ok, false);
  assert.match(claimOther.message, /已由 供苗员·阿苗 领取/);
});
console.log("\n[4] B13 \u5E93\u4F4D\u626B\u63CF\u888B\u53F7 + \u5E93\u4F4D\u6807\u8BC6\uFF0C\u5B9E\u9645\u5165\u4F4D\u4FDD\u5B58\u5728\u8BBE\u5907");
var scan = svc.savePlacementScan({
  receiptId,
  batchNo: "M22",
  bagNo: "B13",
  scannedBagCode: "B13",
  locationCode: "K-M22-A03-02",
  locationLabel: "A \u533A 03 \u67B6 02 \u4F4D",
  handler: "\u6536\u82D7\u5458\xB7\u963F\u5CAD",
  deviceId: "\u6536\u82D7\u5458\u624B\u673A-01"
});
check("\u626B\u63CF\u4FDD\u5B58\u6210\u529F\uFF0C\u63D0\u793A\u5DF2\u4FDD\u5B58\u5728\u8BBE\u5907", () => {
  assert.equal(scan.ok, true, scan.message);
  assert.match(scan.message, /已经保存在设备上/);
  assert.ok(scan.data?.placement?.placementId);
});
state = svc.snapshot();
var placement = state.placements.find((p) => p.bagKey === "M22::B13");
var originalPlacement = JSON.parse(JSON.stringify(placement));
check("\u5165\u4F4D\u4E8B\u5B9E\u5E26\u539F\u5E93\u4F4D\u3001\u7ECF\u624B\u4EBA\u3001\u53D1\u751F\u65F6\u95F4\u3001\u8BBE\u5907\u4E0E\u56DE\u6267\u5173\u8054", () => {
  assert.equal(placement.locationCode, "K-M22-A03-02");
  assert.equal(placement.handler, "\u6536\u82D7\u5458\xB7\u963F\u5CAD");
  assert.ok(placement.occurredAt);
  assert.equal(placement.status, "device-saved");
  assert.equal(placement.receiptId, receiptId);
});
check("\u626B\u63CF\u540E\u3001\u6838\u9500\u524D B13 \u4ECD\u4E0D\u80FD\u53D1\u6599\uFF0C\u7F3A\u5165\u4F4D\u6838\u9500\u4F9D\u636E", () => {
  const basis = svc.checkIssuance("M22", "B13");
  assert.equal(basis.canIssue, false);
  assert.equal(basis.availableQty, 0);
  assert.equal(basis.placement.present, true);
  assert.equal(basis.placement.status, "device-saved");
  assert.ok(basis.missing.some((m) => m.includes("\u5165\u4F4D\u6838\u9500")));
});
svc.markScanSessionReclaimed({ page: "\u5E93\u4F4D\u626B\u63CF", deviceId: "\u6536\u82D7\u5458\u624B\u673A-01" });
check("\u4F1A\u8BDD\u56DE\u6536\u540E\u5165\u4F4D\u4E8B\u5B9E\u4ECD\u5728\u8BBE\u5907\u5B58\u50A8\u4E2D", () => {
  const again = svc.snapshot().placements.find((p) => p.placementId === originalPlacement.placementId);
  assert.ok(again);
  assert.equal(again?.status, "device-saved");
  assert.equal(again?.locationCode, originalPlacement.locationCode);
});
console.log("\n[5] \u53E6\u4E00\u9875\uFF08\u65B0\u670D\u52A1\u5B9E\u4F8B\u5171\u4EAB\u540C\u4E00\u8BBE\u5907\u5B58\u50A8\uFF09\u91CD\u65B0\u5BFC\u5165\u540C\u4E00\u6E05\u518C");
var svcOtherPage = new BagReceiptService(kv, makeClock("2026-12-02T09:00:00.000Z"));
var reimport = svcOtherPage.importManifest({ text: M22_CSV, fileName: "m22-\u5206\u888B\u6E05\u518C.csv", importer: "\u70B9\u6536\u4EBA\xB7\u963F\u9752", page: "\u53E6\u4E00\u9875\xB7\u6587\u4EF6\u70B9\u6536" });
check("\u91CD\u5BFC\u88AB\u5E42\u7B49\u8BC6\u522B\u5E76\u590D\u7528\u539F\u56DE\u6267", () => {
  assert.equal(reimport.ok, true);
  assert.equal(reimport.duplicated, true);
  assert.equal(reimport.data?.reused, true);
  assert.equal(reimport.data?.receiptId, receiptId);
});
state = svcOtherPage.snapshot();
check("\u91CD\u5BFC\u6CA1\u6709\u91CD\u590D\u751F\u6210\u6E05\u518C\u6765\u6E90 / \u56DE\u6267 / \u5165\u4F4D\u4F9D\u636E", () => {
  assert.equal(state.receipts.length, 1);
  assert.equal(state.manifests.length, 1);
  const fileRecords = state.countRecords.filter((r) => r.kind === "file-manifest");
  assert.equal(fileRecords.length, 2);
  assert.equal(state.placements.length, 1);
  assert.equal(state.manifests[0].reimports.length, 1);
});
var basisBeforeWriteoff = svcOtherPage.checkIssuance("M22", "B13");
check("\u91CD\u5BFC\u540E\u6B64\u523B B13 \u4ECD\u4E0D\u80FD\u53D1\u6599\uFF0C\u5E76\u660E\u786E\u5C1A\u7F3A\u6838\u9500\u4EA4\u63A5", () => {
  assert.equal(basisBeforeWriteoff.canIssue, false);
  assert.equal(basisBeforeWriteoff.availableQty, 0);
  assert.ok(basisBeforeWriteoff.missing.length >= 1);
  assert.ok(basisBeforeWriteoff.nextAction.includes("\u6838\u9500"));
});
check("\u95E8\u5C97\u51ED\u539F\u56DE\u6267\u4E5F\u80FD\u6838\u5BF9\u5230 B13 \u7684 18 \u7C92\u4E0E\u5165\u4F4D\u4E8B\u5B9E", () => {
  const gateBasis = svcOtherPage.checkIssuance("M22", "B13");
  assert.equal(gateBasis.receipt.filePointQty, 18);
  assert.equal(gateBasis.receipt.sources[0]?.qty, 18);
  assert.equal(gateBasis.placement.locationCode, "K-M22-A03-02");
  assert.equal(gateBasis.placement.handler, "\u6536\u82D7\u5458\xB7\u963F\u5CAD");
});
console.log("\n[6] \u4ECE\u5165\u5703\u70B9\u6536\u56DE\u6267\u63A5\u7EED B13 \u8BE5\u6B21\u5165\u4F4D\u5E76\u6838\u9500");
var writeoffReceipt = svcOtherPage.submitWriteoff({ placementId: originalPlacement.placementId, channel: "receipt", actor: "\u6536\u82D7\u5458\xB7\u963F\u5CAD\uFF08\u56DE\u6267\u63A5\u7EED\uFF09" });
check("\u56DE\u6267\u6E20\u9053\u6838\u9500\u6210\u529F\uFF0CB13 18 \u7C92\u8F6C\u5165\u53EF\u53D1\u5E93\u5B58", () => {
  assert.equal(writeoffReceipt.ok, true, writeoffReceipt.message);
  assert.equal(writeoffReceipt.data?.availableQty, 18);
  assert.equal(writeoffReceipt.data?.movement?.qty, 18);
  assert.equal(writeoffReceipt.data?.movement?.idempotencyKey, originalPlacement.placementId);
});
state = svcOtherPage.snapshot();
check("\u53EF\u53D1\u5E93\u5B58\u6309\u888B\u5408\u8BA1\u6070\u597D +18\uFF0C\u6D41\u6C34\u53EA\u6709\u4E00\u6761 B13", () => {
  const b13Movements = state.stockMovements.filter((m) => m.bagKey === "M22::B13");
  assert.equal(b13Movements.length, 1);
  assert.equal(b13Movements[0].qty, 18);
  const basis = svcOtherPage.checkIssuance("M22", "B13");
  assert.equal(basis.canIssue, true);
  assert.equal(basis.availableQty, 18);
  assert.equal(basis.missing.length, 0);
});
check("\u6838\u9500\u540E\u539F\u5E93\u4F4D / \u7ECF\u624B\u4EBA / \u53D1\u751F\u65F6\u95F4\u539F\u6837\u672A\u6539\u5199", () => {
  const after = state.placements.find((p) => p.placementId === originalPlacement.placementId);
  assert.equal(after.locationCode, originalPlacement.locationCode);
  assert.equal(after.handler, originalPlacement.handler);
  assert.equal(after.occurredAt, originalPlacement.occurredAt);
  assert.equal(after.scannedBagCode, originalPlacement.scannedBagCode);
  assert.equal(after.status, "confirmed");
  assert.ok(after.writeoffId);
});
check("B12 \u4E89\u8BAE\u888B\u4ECD\u4E3A 0 \u53EF\u53D1\uFF0C\u672A\u88AB\u8FDE\u5E26\u5165\u8D26", () => {
  const basis12 = svcOtherPage.checkIssuance("M22", "B12");
  assert.equal(basis12.availableQty, 0);
  assert.equal(basis12.canIssue, false);
});
console.log("\n[7] \u95E8\u5C97\u4E0E\u4F9B\u82D7\u5E93\u5B58\u4E24\u4E2A\u9875\u9762\u63D0\u4EA4\u540C\u4E00\u888B\u6838\u9500\uFF08\u91CD\u590D + \u5E76\u53D1\u9996\u63D0\uFF09");
var gateDup = svcOtherPage.submitWriteoff({ bagKey: "M22::B13", channel: "gate", actor: "\u95E8\u5C97\xB7\u8001\u5468" });
var supplyDup = svcOtherPage.submitWriteoff({ bagKey: "M22::B13", channel: "supply", actor: "\u4F9B\u82D7\u5458\xB7\u963F\u82D7" });
check("\u95E8\u5C97\u3001\u4F9B\u82D7\u7684\u91CD\u590D\u6838\u9500\u90FD\u88AB\u5E42\u7B49\u62E6\u622A", () => {
  assert.equal(gateDup.ok, false);
  assert.equal(gateDup.duplicated, true);
  assert.equal(supplyDup.ok, false);
  assert.equal(supplyDup.duplicated, true);
  assert.match(gateDup.message, /只转入一次|已只转入一次|不再/);
});
state = svcOtherPage.snapshot();
check("\u91CD\u590D\u63D0\u4EA4\u53EA\u7559\u75D5\uFF0C\u5E93\u5B58\u4ECD\u53EA\u6709\u4E00\u6761 +18 \u6D41\u6C34", () => {
  const b13Movements = state.stockMovements.filter((m) => m.bagKey === "M22::B13");
  assert.equal(b13Movements.length, 1);
  assert.equal(b13Movements[0].qty, 18);
  const attempts = state.writeoffs.filter((w) => w.bagKey === "M22::B13");
  const confirmed = attempts.filter((w) => w.outcome === "confirmed");
  const duplicates = attempts.filter((w) => w.outcome === "duplicate");
  assert.equal(confirmed.length, 1);
  assert.equal(duplicates.length, 2);
  assert.deepEqual(duplicates.map((w) => w.channel).sort(), ["gate", "supply"]);
});
check("\u590D\u70B9\u9886\u53D6 / \u91CD\u5BFC / \u91CD\u590D\u6838\u9500\u540E B12 \u4E24\u7B14\u6765\u6E90\u4E0E B13 \u539F\u4E8B\u5B9E\u4ECD\u4E0D\u53EF\u6539\u5199", () => {
  const b12Records = state.countRecords.filter((r) => r.bagKey === "M22::B12" && r.kind !== "recount");
  const qtyByActor = Object.fromEntries(b12Records.map((r) => [`${r.kind}:${r.actor}`, r.qty]));
  assert.equal(qtyByActor["file-manifest:\u70B9\u6536\u4EBA\xB7\u963F\u9752"], 32);
  assert.equal(qtyByActor["manual-count:\u624B\u5F55\u4EBA\xB7\u963F\u5C9A"], 30);
  const p = state.placements.find((x) => x.placementId === originalPlacement.placementId);
  assert.equal(p.locationCode, "K-M22-A03-02");
  assert.equal(p.handler, "\u6536\u82D7\u5458\xB7\u963F\u5CAD");
  assert.equal(p.occurredAt, originalPlacement.occurredAt);
});
console.log("\n[7b] \u4E24\u4E2A\u9875\u9762\u300C\u540C\u65F6\u300D\u9996\u6B21\u63D0\u4EA4\u540C\u4E00\u888B\u6838\u9500\u7684\u7ADE\u4E89\u5B89\u5168");
{
  const raceKv = new MemoryStorage();
  const raceSvc = new BagReceiptService(raceKv, makeClock("2026-12-02T10:00:00.000Z"));
  raceSvc.importManifest({ text: M22_CSV, fileName: "m22-\u5206\u888B\u6E05\u518C.csv", importer: "\u70B9\u6536\u4EBA\xB7\u963F\u9752" });
  const raceScan = raceSvc.savePlacementScan({ batchNo: "M22", bagNo: "B13", locationCode: "K-RACE-01", handler: "\u6536\u82D7\u5458\xB7\u963F\u5CAD" });
  const racePlacementId = raceScan.data.placement.placementId;
  const [gateRace, supplyRace] = await Promise.all([
    Promise.resolve().then(() => raceSvc.submitWriteoff({ placementId: racePlacementId, channel: "gate", actor: "\u95E8\u5C97\xB7\u8001\u5468" })),
    Promise.resolve().then(() => raceSvc.submitWriteoff({ placementId: racePlacementId, channel: "supply", actor: "\u4F9B\u82D7\u5458\xB7\u963F\u82D7" }))
  ]);
  const outcomes = [gateRace, supplyRace].map((r) => r.ok ? "confirmed" : r.duplicated ? "duplicate" : "error");
  check("\u5E76\u53D1\u63D0\u4EA4\u6070\u597D\u4E00\u4E2A\u751F\u6548\u3001\u4E00\u4E2A\u5E42\u7B49\u62D2\u7EDD", () => {
    assert.deepEqual(outcomes.sort(), ["confirmed", "duplicate"]);
    const s = raceSvc.snapshot();
    assert.equal(s.stockMovements.filter((m) => m.bagKey === "M22::B13").length, 1);
    assert.equal(s.stockMovements[0].qty, 18);
    assert.equal(s.placements[0].locationCode, "K-RACE-01");
  });
}
console.log("\n[8] \u53EA\u9884\u89C8\u6E05\u518C\u3001\u6CA1\u505A\u5165\u4F4D\u7684 B14 \u4ECD\u4E0D\u80FD\u53D1\u6599");
var previewOnly = svcOtherPage.preview(B14_CSV, "m22-b14-\u4EC5\u9884\u89C8.csv");
check("B14 \u4EC5\u89E3\u6790\u9884\u89C8\uFF0812 \u7C92\uFF09\uFF0C\u4E0D\u5199\u5165\u4EFB\u4F55\u6301\u4E45\u72B6\u6001", () => {
  assert.equal(previewOnly.lines[0].bagNo, "B14");
  const s = svcOtherPage.snapshot();
  assert.equal(s.manifests.some((m) => m.lines.some((l) => l.bagNo === "B14")), false);
  assert.equal(s.receipts.some((r) => r.lines.some((l) => l.bagNo === "B14")), false);
});
var b14Basis = svcOtherPage.checkIssuance("M22", "B14");
check("M22/B14 \u56DB\u5C42\u4F9D\u636E\u5168\u7F3A\uFF0CcanIssue=false \u4E14\u53EF\u53D1\u4E3A 0", () => {
  assert.equal(b14Basis.canIssue, false);
  assert.equal(b14Basis.availableQty, 0);
  assert.equal(b14Basis.manifest.present, false);
  assert.equal(b14Basis.receipt.present, false);
  assert.equal(b14Basis.placement.present, false);
  assert.equal(b14Basis.writeoff.present, false);
  assert.ok(b14Basis.missing.length >= 3);
});
console.log("\n[9] \u6587\u4EF6\u70B9\u6536\u7ED3\u679C\u5199\u5165\u901A\u7528\u300C\u4F9B\u82D7\u8BB0\u5F55\u300D\u6A21\u5757\u5F85\u529E\uFF08localStorage \u6570\u636E\u5C42\uFF09");
{
  const entriesStore = /* @__PURE__ */ new Map();
  globalThis.window = {
    localStorage: {
      getItem: (key) => entriesStore.has(key) ? entriesStore.get(key) : null,
      setItem: (key, value) => void entriesStore.set(key, value),
      removeItem: (key) => void entriesStore.delete(key)
    }
  };
  const finalState = svcOtherPage.snapshot();
  const sync1 = syncSupplierTodos(finalState);
  const rowsAfterFirst = listRows("supplier");
  const receiptTodo = rowsAfterFirst.find((r) => r["\u767B\u8BB0\u7F16\u53F7"] === `BAG-TODO-${receiptId}`);
  const recountTodo = rowsAfterFirst.find((r) => r["\u767B\u8BB0\u7F16\u53F7"] === `BAG-RECOUNT-${taskId}`);
  check("\u56DE\u6267\u5F85\u529E\u884C\u5199\u5165 supplier \u6A21\u5757\uFF0C\u542B\u6279\u6B21/\u6570\u91CF/\u8D1F\u8D23\u4EBA\u4E0E\u64CD\u4F5C\u6307\u5F15", () => {
    assert.ok(receiptTodo, `\u7F3A\u5C11 BAG-TODO-${receiptId}`);
    assert.equal(receiptTodo?.status, "\u5F85\u786E\u8BA4");
    assert.equal(receiptTodo?.pending, true);
    assert.ok(String(receiptTodo?.["\u4F9B\u82D7\u6279\u6B21"]).includes(receiptId));
    assert.ok(String(receiptTodo?.["\u4F9B\u82D7\u6570\u91CF"]).includes("50"));
    assert.ok(String(receiptTodo?.["\u9644\u6CE8"]).includes("\u5165\u5703\u70B9\u6536\u56DE\u6267"));
  });
  check("B12 \u590D\u70B9\u5F85\u529E\u884C\u5199\u5165 supplier \u6A21\u5757\uFF0C\u4FDD\u7559 32/30 \u6765\u6E90\u63CF\u8FF0", () => {
    assert.ok(recountTodo, `\u7F3A\u5C11 BAG-RECOUNT-${taskId}`);
    assert.equal(recountTodo?.status, "\u5F85\u786E\u8BA4");
    assert.equal(recountTodo?.pending, true);
    assert.equal(recountTodo?.abnormal, true);
    const qtyText = String(recountTodo?.["\u4F9B\u82D7\u6570\u91CF"]);
    assert.ok(qtyText.includes("32"));
    assert.ok(qtyText.includes("30"));
    assert.ok(String(recountTodo?.["\u9644\u6CE8"]).includes("\u624B\u5F55\u4EBA\xB7\u963F\u5C9A"));
  });
  const sync2 = syncSupplierTodos(svcOtherPage.snapshot());
  const rowsAfterSecond = listRows("supplier");
  check("\u5F85\u529E\u540C\u6B65\u5E42\u7B49\uFF1A\u91CD\u590D\u540C\u6B65\u4E0D\u4EA7\u751F\u91CD\u590D\u884C", () => {
    const codeCount = rowsAfterSecond.filter((r) => String(r["\u767B\u8BB0\u7F16\u53F7"]) === `BAG-TODO-${receiptId}`).length;
    const taskCodeCount = rowsAfterSecond.filter((r) => String(r["\u767B\u8BB0\u7F16\u53F7"]) === `BAG-RECOUNT-${taskId}`).length;
    assert.equal(codeCount, 1);
    assert.equal(taskCodeCount, 1);
    assert.equal(sync1.created + sync1.updated, rowsAfterFirst.length - 3);
    assert.equal(sync2.created, 0);
  });
}
console.log("\n[10] \u63D0\u4EA4 B12 \u590D\u70B9\u7ED3\u679C\uFF0831\uFF09\uFF1A\u590D\u70B9\u53EA\u8FFD\u52A0\u8BC1\u636E\uFF0C\u4E0D\u4EA7\u751F\u5E93\u5B58\u3001\u4E0D\u6539\u539F\u4E24\u7B14");
var recountDone = svcOtherPage.submitRecount({ taskId, qty: 31, actor: "\u590D\u70B9\u5458\xB7\u8001\u590D" });
check("B12 \u590D\u70B9\u7ED3\u679C 31 \u4F5C\u4E3A\u65B0\u8BC1\u636E\u8FFD\u52A0\uFF0C\u539F 32/30 \u4FDD\u7559\uFF0CB12 \u53EF\u53D1\u4ECD\u4E3A 0", () => {
  assert.equal(recountDone.ok, true, recountDone.message);
  const s = svcOtherPage.snapshot();
  const b12 = s.receipts[0].lines.find((l) => l.bagNo === "B12");
  assert.equal(b12.status, "\u5DF2\u590D\u70B9");
  assert.equal(b12.recountQty, 31);
  assert.equal(b12.recountActor, "\u590D\u70B9\u5458\xB7\u8001\u590D");
  const originalTwo = s.countRecords.filter((r) => r.bagKey === "M22::B12" && r.kind !== "recount");
  assert.deepEqual(originalTwo.map((r) => r.qty).sort((a, b) => a - b), [30, 32]);
  assert.equal(svcOtherPage.checkIssuance("M22", "B12").availableQty, 0);
  const sync3 = syncSupplierTodos(s);
  assert.equal(sync3.created, 0);
  assert.equal(listRows("supplier").filter((r) => String(r["\u767B\u8BB0\u7F16\u53F7"]) === `BAG-RECOUNT-${taskId}`).length, 1);
});
console.log(`
${process.exitCode ? "\u274C \u9A8C\u6536\u5B58\u5728\u5931\u8D25\u9879" : `\u{1F389} \u5168\u90E8 ${passed} \u9879\u65AD\u8A00\u901A\u8FC7\uFF1A\u5206\u888B\u6536\u79CD\u573A\u666F invariants \u6210\u7ACB`}
`);
