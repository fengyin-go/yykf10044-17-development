import type { BagKey, ManifestLine, ParseResult } from './types'

/**
 * 分袋清册文件解析。
 * 支持：
 * - CSV（首行表头，列名兼容 批次/批次号、袋号/分袋号/包号、粒数/数量/种子数）；
 * - 无表头 CSV / 空白分隔的三列：批次,袋号,粒数；
 * - JSON：[{ "batchNo": "M22", "bagNo": "B12", "qty": 32 }] 或 { "lines": [...] }。
 * 解析是纯函数：预览与导入走同一条管线，保证「预览所见即导入所存」。
 */

const BATCH_HEADERS = ['批次', '批次号', '批号', '采集批次', 'batch', 'batchno', 'batch_no']
const BAG_HEADERS = ['袋号', '分袋号', '袋编号', '包号', '种子袋', 'bag', 'bagno', 'bag_no']
const QTY_HEADERS = ['粒数', '数量', '种子数', '粒', '实收粒数', 'qty', 'count', 'quantity', 'seeds']

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_\-（）()]/g, '')
}

function matchColumn(headers: string[], candidates: string[]): number {
  const normalized = headers.map(normalizeHeader)
  for (const candidate of candidates) {
    const key = normalizeHeader(candidate)
    const exact = normalized.findIndex((header) => header === key)
    if (exact >= 0) return exact
  }
  // 宽松包含匹配（如「批次编号」「袋号(标签)」）
  for (const candidate of candidates) {
    const key = normalizeHeader(candidate)
    const hit = normalized.findIndex((header) => header && (header.includes(key) || key.includes(header)))
    if (hit >= 0) return hit
  }
  return -1
}

function splitCsvLine(line: string): string[] {
  // 支持引号包裹的单元格
  const cells: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  cells.push(current)
  return cells.map((cell) => cell.trim())
}

function parseQty(raw: string, lineNo: number): number {
  const cleaned = String(raw ?? '').replace(/[粒颗\s]/g, '')
  if (!/^\d+$/.test(cleaned)) {
    throw new Error(`第 ${lineNo} 行粒数「${raw}」不是正整数`)
  }
  const qty = Number(cleaned)
  if (qty <= 0) throw new Error(`第 ${lineNo} 行粒数必须大于 0`)
  if (qty > 1_000_000) throw new Error(`第 ${lineNo} 行粒数 ${qty} 超出合理范围`)
  return qty
}

function normalizeBagCode(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '')
}

function parseJson(text: string): ManifestLine[] {
  const data = JSON.parse(text) as unknown
  const list = Array.isArray(data)
    ? data
    : (data as { lines?: unknown[]; items?: unknown[]; rows?: unknown[] })?.lines
      ?? (data as { items?: unknown[] })?.items
      ?? (data as { rows?: unknown[] })?.rows
  if (!Array.isArray(list)) {
    throw new Error('JSON 清册需要是数组，或包含 lines / items / rows 数组')
  }
  return list.map((item, index) => {
    const row = item as Record<string, unknown>
    const batchNo = String(row.batchNo ?? row['批次'] ?? row['批次号'] ?? '').trim()
    const bagNo = normalizeBagCode(String(row.bagNo ?? row['袋号'] ?? row['分袋号'] ?? ''))
    const qtyRaw = row.qty ?? row['粒数'] ?? row['数量'] ?? row['种子数']
    if (!batchNo || !bagNo || qtyRaw === undefined) {
      throw new Error(`JSON 第 ${index + 1} 行缺少批次 / 袋号 / 粒数字段`)
    }
    return {
      batchNo: batchNo.toUpperCase(),
      bagNo,
      qty: parseQty(String(qtyRaw), index + 1),
      lineNo: index + 1,
      raw: JSON.stringify(item),
    }
  })
}

function parseDelimited(text: string): ManifestLine[] {
  const rawLines = text.replace(/^﻿/, '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  if (rawLines.length === 0) throw new Error('清册文件是空的')

  const firstCells = splitCsvLine(rawLines[0])
  const looksLikeHeader = firstCells.some((cell) =>
    ['批次', '袋号', '粒数', '数量', 'batch', 'bag', 'qty'].some((key) =>
      normalizeHeader(cell).includes(normalizeHeader(key)),
    ),
  )

  let batchCol = 0
  let bagCol = 1
  let qtyCol = 2
  let dataStart = 0
  const warnings: string[] = []

  if (looksLikeHeader) {
    batchCol = matchColumn(firstCells, BATCH_HEADERS)
    bagCol = matchColumn(firstCells, BAG_HEADERS)
    qtyCol = matchColumn(firstCells, QTY_HEADERS)
    if (batchCol < 0 || bagCol < 0 || qtyCol < 0) {
      throw new Error(
        `表头缺少必要列（需要 批次、袋号、粒数）；识别到表头：${firstCells.join(' / ')}`,
      )
    }
    dataStart = 1
  } else if (firstCells.length >= 3) {
    // 无表头：按 批次,袋号,粒数 顺序
    warnings.push('文件没有表头，已按「批次,袋号,粒数」顺序解析')
  } else {
    // 尝试空白分隔的三列
    const spaced = rawLines[0].split(/\s+/)
    if (spaced.length >= 3) {
      return rawLines.map((line, index) => {
        const cells = line.split(/\s+/)
        if (cells.length < 3) throw new Error(`第 ${index + 1} 行无法识别：${line}`)
        return {
          batchNo: cells[0].toUpperCase(),
          bagNo: normalizeBagCode(cells[1]),
          qty: parseQty(cells[2], index + 1),
          lineNo: index + 1,
          raw: line,
        }
      })
    }
    throw new Error('无法识别清册格式：需要表头（批次,袋号,粒数）或至少三列数据')
  }

  const lines: ManifestLine[] = []
  for (let i = dataStart; i < rawLines.length; i += 1) {
    const cells = splitCsvLine(rawLines[i])
    if (cells.length <= Math.max(batchCol, bagCol, qtyCol)) {
      throw new Error(`第 ${i + 1} 行列数不足：${rawLines[i]}`)
    }
    const batchNo = cells[batchCol].trim().toUpperCase()
    const bagNo = normalizeBagCode(cells[bagCol])
    if (!batchNo || !bagNo) throw new Error(`第 ${i + 1} 行批次或袋号为空`)
    lines.push({
      batchNo,
      bagNo,
      qty: parseQty(cells[qtyCol], i + 1),
      lineNo: i + 1,
      raw: rawLines[i],
    })
  }
  return lines
}

export function parseManifestText(text: string, fileName: string): ParseResult {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('文件内容为空')
  const isJson = /\.json$/i.test(fileName) || trimmed.startsWith('[') || trimmed.startsWith('{')
  const lines = isJson ? parseJson(trimmed) : parseDelimited(trimmed)
  if (lines.length === 0) throw new Error('清册中没有任何袋行')

  // 同一文件内重复袋行：保留并给出警告（导入引擎会按袋合并证据时再决定）
  const seen = new Map<string, number>()
  const warnings: string[] = []
  for (const line of lines) {
    const key = `${line.batchNo}::${line.bagNo}`
    const prev = seen.get(key)
    if (prev !== undefined) {
      warnings.push(`${key} 在第 ${prev} 行与第 ${line.lineNo} 行重复出现`)
    } else {
      seen.set(key, line.lineNo)
    }
  }
  return { fileName, lines, warnings }
}

/** 规范化内容哈希：只取有序的 批次/袋号/粒数，使同一清册换文件名也能幂等识别 */
export function manifestContentHash(lines: ManifestLine[]): string {
  const canonical = lines
    .map((line) => `${line.batchNo}|${line.bagNo}|${line.qty}`)
    .sort()
    .join('\n')
  let hash = 0x811c9dc5
  for (let i = 0; i < canonical.length; i += 1) {
    hash ^= canonical.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return `fnv1a-${(hash >>> 0).toString(16).padStart(8, '0')}`
}

export function bagKeyOf(batchNo: string, bagNo: string): BagKey {
  return `${batchNo.trim().toUpperCase()}::${normalizeBagCode(bagNo)}`
}
