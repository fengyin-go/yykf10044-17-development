import { listRows, saveRows } from '../data/local-store'
import type { EntryRow } from '../data/types'
import type { BagReceiptState, CountRecord } from './types'

/**
 * 把分袋收种的文件点收结果 / 复点任务同步成通用「供苗记录」模块里的待办行。
 * 按「登记编号」幂等 upsert：
 * - 新待办写入 supplier 模块（localStorage 键 nursery-marker:entries），
 *   立刻能在 /supplier 工作台与运营概览看到；
 * - 已存在的行只刷新业务字段，保留用户在通用工作台里做过的状态流转；
 * - 任何同步都不回写分袋领域的数量证据 / 入位事实。
 */

const SUPPLIER_FIELDS = ['供应商名称', '供苗批次', '供苗数量', '到货日期', '登记编号', '负责人', '附注'] as const

function dateOf(iso: string): string {
  return iso.slice(0, 10)
}

function sourceBrief(record: CountRecord): string {
  const kind = record.kind === 'file-manifest' ? '清册' : record.kind === 'manual-count' ? '手录' : '复点'
  return `${record.qty}粒(${kind}·${record.actor})`
}

interface TodoDraft {
  code: string
  values: Record<string, string>
  pending: boolean
  abnormal: boolean
}

export function buildSupplierTodos(state: BagReceiptState): TodoDraft[] {
  const drafts: TodoDraft[] = []

  for (const receipt of [...state.receipts].reverse()) {
    const batches = [...new Set(receipt.lines.map((line) => line.batchNo))].join('、')
    const total = receipt.lines.reduce((sum, line) => sum + line.forecastQty, 0)
    const bagSummary = receipt.lines
      .map((line) => {
        const extra = line.disputed ? `，差额${line.variants.join('/')}待复点` : line.status === '已入位核销' ? '，已入位核销' : '，待入位核销'
        return `${line.bagNo} ${line.filePointQty}粒${extra}`
      })
      .join('；')
    const disputed = receipt.lines.some((line) => line.disputed && line.status !== '已复点')
    drafts.push({
      code: `BAG-TODO-${receipt.receiptId}`,
      pending: true,
      abnormal: disputed,
      values: {
        供应商名称: `分袋收种·文件点收（${receipt.receiver}）`,
        供苗批次: `${batches} 分袋清册 / 回执 ${receipt.receiptId}`,
        供苗数量: `文件点收合计 ${total} 粒：${bagSummary}`,
        到货日期: dateOf(receipt.issuedAt),
        登记编号: `BAG-TODO-${receipt.receiptId}`,
        负责人: receipt.receiver,
        附注:
          '手机文件点收待办：收苗员凭入圃点收回执，把已在库位实际入位并核销的袋转入可发库存；有差额的袋先领复点。清册数量只证明预报与点收，不等于到货可用量。',
      },
    })
  }

  for (const task of [...state.recountTasks].reverse()) {
    const sources = task.countRecordIds
      .map((id) => state.countRecords.find((record) => record.recordId === id))
      .filter((record): record is CountRecord => Boolean(record))
    const done = task.status === '已复点'
    drafts.push({
      code: `BAG-RECOUNT-${task.taskId}`,
      pending: !done,
      abnormal: !done,
      values: {
        供应商名称: `分袋收种·${task.bagNo} 差额复点（${task.claimant ? `${task.claimant}已领取` : '待领取'}）`,
        供苗批次: `${task.batchNo}/${task.bagNo} 复点任务 ${task.taskId}`,
        供苗数量: task.reason,
        到货日期: dateOf(task.createdAt),
        登记编号: `BAG-RECOUNT-${task.taskId}`,
        负责人: task.claimant ?? '收苗员（供苗）',
        附注: `原两笔原样保留：${sources.map(sourceBrief).join('；')}。复点完成前不得当成两份可发库存，争议数量不得充当已到货可用量；复点后仍需独立入位核销才能发料。`,
      },
    })
  }

  return drafts
}

export interface SyncResult {
  created: number
  updated: number
}

/** 把领域待办同步进通用 supplier 模块；供 Vue 动作层在每次领域变更后调用 */
export function syncSupplierTodos(state: BagReceiptState): SyncResult {
  const drafts = buildSupplierTodos(state)
  const rows = listRows('supplier')
  let created = 0
  let updated = 0
  let nextId = Math.max(0, ...rows.map((row) => Number(row.id) || 0))

  for (const draft of drafts) {
    const index = rows.findIndex((row) => String(row['登记编号'] ?? '') === draft.code)
    if (index >= 0) {
      const existing = rows[index]
      rows[index] = {
        ...existing,
        ...Object.fromEntries(SUPPLIER_FIELDS.map((field) => [field, draft.values[field] ?? ''])),
        // 保留通用工作台里可能发生过的状态流转；待办语义仅在仍未完结时更新 pending
        pending: existing.pending ?? draft.pending,
        abnormal: draft.abnormal || Boolean(existing.abnormal),
      }
      updated += 1
    } else {
      nextId += 1
      const row: EntryRow = {
        id: nextId,
        ...Object.fromEntries(SUPPLIER_FIELDS.map((field) => [field, draft.values[field] ?? ''])),
        status: '待确认',
        pending: draft.pending,
        abnormal: draft.abnormal,
      }
      rows.push(row)
      created += 1
    }
  }

  saveRows('supplier', rows)
  return { created, updated }
}
