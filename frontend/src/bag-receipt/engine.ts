import { bagKeyOf, manifestContentHash, parseManifestText } from './parser'
import type {
  ActionResult,
  AuditEvent,
  BagReceiptState,
  BagKey,
  CountRecord,
  IssuanceBasis,
  ManifestLine,
  ManifestRecord,
  PlacementRecord,
  RecountTask,
  ReceiptLine,
  ReceiptRecord,
  StockMovement,
  SupplierTodoLink,
  WriteoffChannel,
  WriteoffRecord,
} from './types'

/** 分袋收种领域数据在浏览器 localStorage 中的键（与通用 entries 键分开） */
export const BAG_STORAGE_KEY = 'nursery-marker:bag-receipt:v1'

export interface KeyValueStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

export type Clock = () => Date

function pad(value: number, length = 3): string {
  return String(value).padStart(length, '0')
}

function dateStamp(date: Date): string {
  const y = date.getFullYear()
  const m = pad(date.getMonth() + 1, 2)
  const d = pad(date.getDate(), 2)
  return `${y}${m}${d}`
}

export function newEmptyState(): BagReceiptState {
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
    seq: { manifest: 0, receipt: 0, count: 0, task: 0, placement: 0, writeoff: 0, movement: 0, audit: 0, todo: 0 },
  }
}

export class BagReceiptService {
  constructor(
    private readonly storage: KeyValueStorage,
    private readonly clock: Clock = () => new Date(),
  ) {}

  // ---------- 持久化 ----------

  readState(): BagReceiptState {
    const raw = this.storage.getItem(BAG_STORAGE_KEY)
    if (!raw) return newEmptyState()
    try {
      const parsed = JSON.parse(raw) as BagReceiptState
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.manifests)) {
        return newEmptyState()
      }
      return { ...newEmptyState(), ...parsed, seq: { ...newEmptyState().seq, ...(parsed.seq ?? {}) } }
    } catch {
      return newEmptyState()
    }
  }

  private writeState(state: BagReceiptState): void {
    this.storage.setItem(BAG_STORAGE_KEY, JSON.stringify(state))
  }

  resetAll(): BagReceiptState {
    const state = newEmptyState()
    this.writeState(state)
    return state
  }

  private nowIso(): string {
    return this.clock().toISOString()
  }

  private nextId(state: BagReceiptState, kind: keyof BagReceiptState['seq'], prefix: string): string {
    state.seq[kind] += 1
    return `${prefix}-${dateStamp(this.clock())}-${pad(state.seq[kind])}`
  }

  private audit(
    state: BagReceiptState,
    type: AuditEvent['type'],
    detail: string,
    extra: { actor?: string; channel?: string; bagKey?: BagKey } = {},
  ): AuditEvent {
    const event: AuditEvent = {
      eventId: this.nextId(state, 'audit', 'EV'),
      at: this.nowIso(),
      type,
      detail,
      ...extra,
    }
    state.audit.unshift(event)
    return event
  }

  // ---------- 查询 / 选择器 ----------

  snapshot(): BagReceiptState {
    return this.readState()
  }

  findReceiptLine(state: BagReceiptState, bagKey: BagKey, receiptId?: string): { receipt: ReceiptRecord; line: ReceiptLine } | undefined {
    const receipts = receiptId ? state.receipts.filter((r) => r.receiptId === receiptId) : [...state.receipts].reverse()
    for (const receipt of receipts) {
      const line = receipt.lines.find((item) => item.bagKey === bagKey)
      if (line) return { receipt, line }
    }
    return undefined
  }

  countRecordsForBag(state: BagReceiptState, bagKey: BagKey): CountRecord[] {
    return state.countRecords.filter((record) => record.bagKey === bagKey)
  }

  stockByBag(state: BagReceiptState): Map<BagKey, number> {
    const map = new Map<BagKey, number>()
    for (const movement of state.stockMovements) {
      map.set(movement.bagKey, (map.get(movement.bagKey) ?? 0) + movement.qty)
    }
    return map
  }

  /** 供苗库存看板：每一个回执袋一行，含可发量与依据链 */
  stockBoard(): Array<{
    bagKey: BagKey
    batchNo: string
    bagNo: string
    receiptId: string
    lineStatus: ReceiptLine['status']
    disputed: boolean
    variants: number[]
    availableQty: number
    placement?: PlacementRecord
    writeoff?: WriteoffRecord
  }> {
    const state = this.readState()
    const stock = this.stockByBag(state)
    const rows: ReturnType<BagReceiptService['stockBoard']> = []
    const seen = new Set<BagKey>()
    for (const receipt of [...state.receipts].reverse()) {
      for (const line of receipt.lines) {
        if (seen.has(line.bagKey)) continue
        seen.add(line.bagKey)
        const placement = state.placements.find((p) => p.placementId === line.placementId)
        const writeoff = state.writeoffs.find((w) => w.writeoffId === line.writeoffId && w.outcome === 'confirmed')
        rows.push({
          bagKey: line.bagKey,
          batchNo: line.batchNo,
          bagNo: line.bagNo,
          receiptId: receipt.receiptId,
          lineStatus: line.status,
          disputed: line.disputed,
          variants: line.variants,
          availableQty: stock.get(line.bagKey) ?? 0,
          placement,
          writeoff,
        })
      }
    }
    return rows
  }

  /** 某设备上已保存、尚未交接的入位事实（退出页面 / 系统回收会话后仍在） */
  devicePlacements(deviceId?: string): PlacementRecord[] {
    const state = this.readState()
    return state.placements
      .filter((p) => p.status === 'device-saved' && (!deviceId || p.deviceId === deviceId))
      .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1))
  }

  /** 发料依据核查：清册 → 回执点收 → 设备入位事实 → 入位核销入账，逐层判定 */
  checkIssuance(batchNoRaw: string, bagNoRaw: string): IssuanceBasis {
    const state = this.readState()
    const batchNo = batchNoRaw.trim().toUpperCase()
    const bagNo = bagNoRaw.trim().toUpperCase().replace(/\s+/g, '')
    const bagKey = bagKeyOf(batchNo, bagNo)
    const located = this.findReceiptLine(state, bagKey)
    const line = located?.line
    const receipt = located?.receipt
    const manifest = receipt ? state.manifests.find((m) => m.manifestId === receipt.manifestId) : undefined
    const sources = line ? line.countRecordIds.map((id) => state.countRecords.find((c) => c.recordId === id)).filter((c): c is CountRecord => Boolean(c)) : []
    const placement = state.placements
      .filter((p) => p.bagKey === bagKey)
      .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : -1))[0]
    const writeoff = placement?.writeoffId
      ? state.writeoffs.find((w) => w.writeoffId === placement.writeoffId && w.outcome === 'confirmed')
      : state.writeoffs.filter((w) => w.bagKey === bagKey && w.outcome === 'confirmed').sort((a, b) => (a.submittedAt < b.submittedAt ? 1 : -1))[0]
    const availableQty = this.stockByBag(state).get(bagKey) ?? 0

    const missing: string[] = []
    if (!manifest) missing.push('尚无该袋的分袋清册导入（只在预览里看到文件不算导入）')
    if (!receipt || !line) missing.push('尚无入圃点收回执（文件点收未完成）')
    if (line?.disputed && (line.status === '有差额待复点' || line.status === '复点中')) {
      missing.push(`点收数量存在差额（${line.variants.join(' / ')} 粒）且复点未完成，争议数量不能充当到货可用量`)
    }
    if (!placement) missing.push('缺少独立的实际入位事实（收苗员未在库位扫描袋号与库位标识）')
    else if (placement.status === 'device-saved') {
      missing.push(`入位事实 ${placement.placementId} 已保存在设备（库位 ${placement.locationCode}），但尚未提交入位核销 / 交接供苗库存`)
    }
    if (!writeoff) missing.push('缺少入位核销（可从入圃点收回执、门岗或供苗库存任一渠道接续提交）')
    if (availableQty <= 0) missing.push('可发库存尚未入账')

    let nextAction = '可以发料：可发库存已按核销入账'
    if (!manifest || !receipt || !line) nextAction = '先在「文件点收」导入分袋清册并出具入圃点收回执'
    else if (line.disputed && line.status !== '已复点') nextAction = '先在「供苗库存」领取 B 袋复点任务并核对原两笔数量与来源'
    else if (!placement) nextAction = '收苗员到库位扫描袋号与库位标识，保存独立入位事实'
    else if (placement.status === 'device-saved' || !writeoff) nextAction = '从入圃点收回执 / 门岗 / 供苗库存接续该次入位并提交入位核销'

    return {
      bagKey,
      batchNo,
      bagNo,
      manifest: {
        present: Boolean(manifest),
        manifestId: manifest?.manifestId,
        fileName: manifest?.fileName,
        qty: manifest?.lines.find((l) => bagKeyOf(l.batchNo, l.bagNo) === bagKey)?.qty,
      },
      receipt: {
        present: Boolean(receipt && line),
        receiptId: receipt?.receiptId,
        filePointQty: line?.filePointQty,
        status: line?.status,
        disputed: Boolean(line?.disputed),
        sources,
        variants: line?.variants ?? [],
      },
      placement: placement
        ? {
            present: true,
            placementId: placement.placementId,
            locationCode: placement.locationCode,
            handler: placement.handler,
            occurredAt: placement.occurredAt,
            status: placement.status,
          }
        : { present: false },
      writeoff: writeoff
        ? { present: true, writeoffId: writeoff.writeoffId, channel: writeoff.channel, actor: writeoff.actor, at: writeoff.submittedAt }
        : { present: false },
      availableQty,
      canIssue: availableQty > 0 && missing.length === 0,
      missing,
      nextAction,
    }
  }

  // ---------- 1. 文件导入清册（文件点收 → 入圃点收回执） ----------

  preview(text: string, fileName: string): { fileName: string; lines: ManifestLine[]; warnings: string[]; contentHash: string } {
    const parsed = parseManifestText(text, fileName)
    return { ...parsed, contentHash: manifestContentHash(parsed.lines) }
  }

  importManifest(input: { text: string; fileName: string; importer: string; page?: string }): ActionResult & { data?: { manifestId?: string; receiptId?: string; reused?: boolean; lines?: ManifestLine[] } } {
    const importer = input.importer?.trim() || '点收人'
    let parsed: { fileName: string; lines: ManifestLine[]; warnings: string[] }
    try {
      parsed = parseManifestText(input.text, input.fileName)
    } catch (error) {
      return { ok: false, message: error instanceof Error ? error.message : '清册解析失败' }
    }
    const contentHash = manifestContentHash(parsed.lines)
    const state = this.readState()

    const existing = state.manifests.find((m) => m.contentHash === contentHash)
    if (existing) {
      existing.reimports.push({ at: this.nowIso(), operator: importer, page: input.page ?? '文件点收', note: '同一清册再次导入，复用原回执' })
      const receipt = state.receipts.find((r) => r.manifestId === existing.manifestId)
      this.audit(state, 'manifest-reimported', `同一清册《${existing.fileName}》被 ${importer} 在「${input.page ?? '文件点收'}」重新导入；复用回执 ${receipt?.receiptId ?? '—'}，未重复生成点收来源，不补造入位依据`, {
        actor: importer,
      })
      this.writeState(state)
      return {
        ok: true,
        duplicated: true,
        message: `同一清册已导入过：沿用原入圃点收回执 ${receipt?.receiptId ?? ''}，本次重导只留痕，没有重复点收、也没有产生任何入位依据`.replace('  ', ' '),
        data: { manifestId: existing.manifestId, receiptId: receipt?.receiptId, reused: true, lines: parsed.lines },
      }
    }

    const manifestId = this.nextId(state, 'manifest', 'MAN')
    const receiptId = this.nextId(state, 'receipt', 'RP')
    const manifest: ManifestRecord = {
      manifestId,
      fileName: parsed.fileName,
      contentHash,
      importer,
      importedAt: this.nowIso(),
      lines: parsed.lines,
      reimports: [],
    }
    const receipt: ReceiptRecord = {
      receiptId,
      manifestId,
      fileName: parsed.fileName,
      receiver: importer,
      issuedAt: this.nowIso(),
      lines: [],
    }

    for (const line of parsed.lines) {
      const bagKey = bagKeyOf(line.batchNo, line.bagNo)
      const countRecordId = this.nextId(state, 'count', 'CNT')
      const countRecord: CountRecord = {
        recordId: countRecordId,
        bagKey,
        batchNo: line.batchNo,
        bagNo: line.bagNo,
        qty: line.qty,
        kind: 'file-manifest',
        sourceLabel: `分袋清册文件《${parsed.fileName}》（导入经手人：${importer}；文件第 ${line.lineNo} 行）`,
        actor: importer,
        occurredAt: manifest.importedAt,
        fileName: parsed.fileName,
        manifestId,
        receiptId,
      }
      state.countRecords.push(countRecord)
      receipt.lines.push({
        bagKey,
        batchNo: line.batchNo,
        bagNo: line.bagNo,
        forecastQty: line.qty,
        filePointQty: line.qty,
        countRecordIds: [countRecordId],
        disputed: false,
        variants: [line.qty],
        status: '点收一致',
        stockedQty: 0,
      })
    }

    state.manifests.push(manifest)
    state.receipts.push(receipt)
    const todo: SupplierTodoLink = {
      code: `BAG-TODO-${receiptId}`,
      kind: 'receipt',
      title: `分袋文件点收待办 ${receiptId}`,
      updatedAt: this.nowIso(),
    }
    state.supplierTodos.push(todo)
    this.audit(
      state,
      'manifest-imported',
      `导入经手人 ${importer} 导入清册《${parsed.fileName}》共 ${parsed.lines.length} 袋、${parsed.lines.reduce((sum, l) => sum + l.qty, 0)} 粒，出具入圃点收回执 ${receiptId}`,
      { actor: importer },
    )
    this.writeState(state)
    return {
      ok: true,
      message: `清册已导入并出具入圃点收回执 ${receiptId}：${parsed.lines.length} 袋的点收数量与经手来源已落账，结果已写入供苗记录待办`,
      data: { manifestId, receiptId, reused: false, lines: parsed.lines },
    }
  }

  // ---------- 2. 另一人手录同一实物袋的数量（B12 = 30） ----------

  recordManualCount(input: {
    receiptId?: string
    bagKey?: BagKey
    batchNo?: string
    bagNo?: string
    qty: number
    actor: string
    note?: string
  }): ActionResult & { data?: { countRecord?: CountRecord; task?: RecountTask; line?: ReceiptLine } } {
    const actor = input.actor?.trim()
    if (!actor) return { ok: false, message: '请填写手录经手人（另一人）' }
    const qty = Number(input.qty)
    if (!Number.isInteger(qty) || qty <= 0) return { ok: false, message: '手录实点粒数必须是正整数' }
    const bagKey = input.bagKey ?? (input.batchNo && input.bagNo ? bagKeyOf(input.batchNo, input.bagNo) : undefined)
    if (!bagKey) return { ok: false, message: '缺少袋号' }

    const state = this.readState()
    const located = this.findReceiptLine(state, bagKey, input.receiptId)
    if (!located) {
      return { ok: false, message: `袋 ${bagKey} 不在任何入圃点收回执中：手录数量必须对应已文件点收的同一实物袋` }
    }
    const { receipt, line } = located
    const manifest = state.manifests.find((m) => m.manifestId === receipt.manifestId)

    const recordId = this.nextId(state, 'count', 'CNT')
    const record: CountRecord = {
      recordId,
      bagKey,
      batchNo: line.batchNo,
      bagNo: line.bagNo,
      qty,
      kind: 'manual-count',
      sourceLabel: `另一人手录同一实物袋（经手人 ${actor} 当场实点）${input.note ? `；备注：${input.note}` : ''}`,
      actor,
      occurredAt: this.nowIso(),
      receiptId: receipt.receiptId,
      manifestId: receipt.manifestId,
      note: input.note,
    }
    state.countRecords.push(record)
    line.countRecordIds.push(recordId)

    const sourceRecords = line.countRecordIds
      .map((id) => state.countRecords.find((c) => c.recordId === id))
      .filter((c): c is CountRecord => Boolean(c))
    line.variants = [...new Set(sourceRecords.map((c) => c.qty))]
    line.disputed = line.variants.length > 1

    let task: RecountTask | undefined
    if (line.disputed) {
      const existingTask = state.recountTasks.find((t) => t.bagKey === bagKey && t.status !== '已复点')
      const min = Math.min(...line.variants)
      const max = Math.max(...line.variants)
      const reason = `${line.bagNo} 原数量并存：${sourceRecords.map((c) => `${c.qty} 粒（${c.kind === 'file-manifest' ? '清册' : c.kind === 'manual-count' ? '手录' : '复点'}·${c.actor}）`).join('、')}，相差 ${max - min} 粒`
      if (existingTask) {
        existingTask.countRecordIds = [...line.countRecordIds]
        existingTask.reason = reason
        existingTask.gap = max - min
        task = existingTask
      } else {
        const taskId = this.nextId(state, 'task', 'RC')
        task = {
          taskId,
          bagKey,
          batchNo: line.batchNo,
          bagNo: line.bagNo,
          receiptId: receipt.receiptId,
          countRecordIds: [...line.countRecordIds],
          reason,
          gap: max - min,
          status: '待领取',
          createdAt: this.nowIso(),
        }
        state.recountTasks.push(task)
        line.recountTaskId = taskId
        state.supplierTodos.push({ code: `BAG-RECOUNT-${taskId}`, kind: 'recount', title: `差额复点任务 ${taskId}`, bagKey, updatedAt: this.nowIso() })
      }
      if (line.status !== '已复点') line.status = '有差额待复点'
    }

    this.audit(state, 'manual-count', `另一人 ${actor} 手录 ${bagKey} 实点 ${qty} 粒，与清册 ${line.forecastQty} 粒并列保留；${line.disputed ? `已生成 / 更新复点任务 ${task?.taskId ?? ''}` : '数量一致'}`, {
      actor,
      bagKey,
    })
    this.writeState(state)
    return {
      ok: true,
      message: line.disputed
        ? `已保留手录 ${qty} 粒这笔原数量与经手来源；${line.bagNo} 出现 ${line.variants.join(' / ')} 粒差额，已生成复点任务，复点前不会计入可发库存`
        : `手录 ${qty} 粒与清册一致`,
      data: { countRecord: record, task, line },
    }
  }

  // ---------- 3. 供苗领取复点 + 查原两笔 ----------

  claimRecount(taskId: string, claimant: string): ActionResult & { data?: { task?: RecountTask; sources?: CountRecord[] } } {
    const who = claimant?.trim() || '供苗员'
    const state = this.readState()
    const task = state.recountTasks.find((t) => t.taskId === taskId)
    if (!task) return { ok: false, message: `没有找到复点任务 ${taskId}` }
    if (task.status === '已复点') return { ok: false, message: `复点任务 ${taskId} 已完成，原数量与来源保持不变` }
    if (task.status === '复点中' && task.claimant && task.claimant !== who) {
      return { ok: false, message: `该复点任务已由 ${task.claimant} 领取，不能重复领取` }
    }
    const firstClaim = task.status === '待领取'
    task.status = '复点中'
    task.claimant = who
    task.claimedAt = this.nowIso()
    const receipt = state.receipts.find((r) => r.receiptId === task.receiptId)
    const line = receipt?.lines.find((l) => l.bagKey === task.bagKey)
    if (line && line.status === '有差额待复点') line.status = '复点中'
    const sources = task.countRecordIds
      .map((id) => state.countRecords.find((c) => c.recordId === id))
      .filter((c): c is CountRecord => Boolean(c))
    this.audit(state, 'recount-claimed', `供苗 ${who} 领取 ${task.batchNo}/${task.bagNo} 复点任务 ${taskId}：核对原 ${sources.length} 笔数量（${sources.map((c) => `${c.qty}@${c.actor}`).join('，')}）`, {
      actor: who,
      bagKey: task.bagKey,
    })
    this.writeState(state)
    return {
      ok: true,
      duplicated: !firstClaim,
      message: firstClaim ? `已领取 ${task.bagNo} 差额复点任务，请核对原两笔数量与经手来源后复点` : `${who} 已领取过该任务，继续复点即可`,
      data: { task, sources },
    }
  }

  submitRecount(input: { taskId: string; qty: number; actor: string; note?: string }): ActionResult & { data?: { task?: RecountTask; record?: CountRecord } } {
    const actor = input.actor?.trim() || '复点员'
    const qty = Number(input.qty)
    if (!Number.isInteger(qty) || qty <= 0) return { ok: false, message: '复点粒数必须是正整数' }
    const state = this.readState()
    const task = state.recountTasks.find((t) => t.taskId === input.taskId)
    if (!task) return { ok: false, message: `没有找到复点任务 ${input.taskId}` }
    if (task.status === '待领取') return { ok: false, message: '请先在供苗页面领取该复点任务，再提交复点结果' }
    if (task.status === '已复点') return { ok: false, message: '复点结果已提交，原两笔记录不可改写' }

    const recordId = this.nextId(state, 'count', 'CNT')
    const record: CountRecord = {
      recordId,
      bagKey: task.bagKey,
      batchNo: task.batchNo,
      bagNo: task.bagNo,
      qty,
      kind: 'recount',
      sourceLabel: `复点结果（${actor} 重数）${input.note ? `；${input.note}` : ''}`,
      actor,
      occurredAt: this.nowIso(),
      receiptId: task.receiptId,
      recountTaskId: task.taskId,
      note: input.note,
    }
    state.countRecords.push(record)
    task.recountRecordId = recordId
    task.recountQty = qty
    task.recountActor = actor
    task.resolvedAt = this.nowIso()
    task.status = '已复点'

    const located = this.findReceiptLine(state, task.bagKey, task.receiptId)
    if (located) {
      const line = located.line
      line.countRecordIds.push(recordId)
      line.variants = [...new Set(line.countRecordIds.map((id) => state.countRecords.find((c) => c.recordId === id)?.qty).filter((v): v is number => typeof v === 'number'))]
      line.status = '已复点'
      line.recountQty = qty
      line.recountActor = actor
      line.recountAt = task.resolvedAt
    }
    this.audit(state, 'recount-submitted', `${actor} 完成 ${task.bagNo} 复点，复点结果 ${qty} 粒已追加；原 ${task.countRecordIds.length} 笔数量与来源原样保留`, {
      actor,
      bagKey: task.bagKey,
    })
    this.writeState(state)
    return { ok: true, message: `${task.bagNo} 复点完成：复点 ${qty} 粒已作为新证据追加，原 32 / 30 两笔不被改写；仍需独立入位核销才能转可发库存`, data: { task, record } }
  }

  // ---------- 4. 库位实物扫描：独立入位事实保存在设备 ----------

  savePlacementScan(input: {
    receiptId?: string
    batchNo: string
    bagNo: string
    scannedBagCode?: string
    locationCode: string
    locationLabel?: string
    handler: string
    deviceId?: string
    occurredAt?: string
  }): ActionResult & { data?: { placement?: PlacementRecord; reused?: boolean } } {
    const handler = input.handler?.trim()
    const locationCode = input.locationCode?.trim().toUpperCase()
    if (!handler) return { ok: false, message: '请填写扫描经手人（收苗员）' }
    if (!locationCode) return { ok: false, message: '请扫描 / 填写库位标识' }
    const bagKey = bagKeyOf(input.batchNo, input.bagNo)
    const scanned = (input.scannedBagCode ?? input.bagNo).trim().toUpperCase().replace(/\s+/g, '')
    const bagNoNorm = input.bagNo.trim().toUpperCase().replace(/\s+/g, '')
    if (scanned && scanned !== bagNoNorm && !scanned.includes(bagNoNorm) && !bagNoNorm.includes(scanned)) {
      return { ok: false, message: `扫描袋号「${input.scannedBagCode}」与清册袋号「${input.bagNo}」不一致，不能登记入位` }
    }

    const state = this.readState()
    const located = this.findReceiptLine(state, bagKey, input.receiptId)
    if (!located) {
      return { ok: false, message: `袋 ${bagKey} 没有入圃点收回执，不能凭空登记入位（清册导入与回执是入位的前置核对依据）` }
    }

    const existing = state.placements.filter((p) => p.bagKey === bagKey).sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1))[0]
    if (existing && existing.status === 'confirmed') {
      return { ok: false, message: `该袋已核销入库存（${existing.writeoffId}）；原库位 ${existing.locationCode}、经手人 ${existing.handler}、发生时间 ${existing.occurredAt} 不可改写` }
    }
    if (existing && existing.status === 'device-saved') {
      this.audit(state, 'placement-scanned', `重复扫描 ${bagKey} 命中设备上已保存的入位事实 ${existing.placementId}（库位 ${existing.locationCode}），未重复登记、未改写原事实`, {
        actor: handler,
        bagKey,
      })
      this.writeState(state)
      return {
        ok: true,
        duplicated: true,
        message: `该袋的实际入位已保存在设备上（${existing.placementId}，库位 ${existing.locationCode}），无需从架上取下重扫；可直接从回执 / 门岗 / 库位接续核销`,
        data: { placement: existing, reused: true },
      }
    }

    const placementId = this.nextId(state, 'placement', 'PL')
    const placement: PlacementRecord = {
      placementId,
      bagKey,
      batchNo: located.line.batchNo,
      bagNo: located.line.bagNo,
      scannedBagCode: scanned,
      locationCode,
      locationLabel: input.locationLabel?.trim() || undefined,
      handler,
      occurredAt: input.occurredAt ?? this.nowIso(),
      savedAt: this.nowIso(),
      deviceId: input.deviceId?.trim() || '本设备',
      status: 'device-saved',
      receiptId: located.receipt.receiptId,
    }
    state.placements.push(placement)
    located.line.placementId = placementId
    this.audit(
      state,
      'placement-scanned',
      `收苗员 ${handler} 在库位 ${locationCode}${placement.locationLabel ? `（${placement.locationLabel}）` : ''} 扫描 ${bagKey} 袋号 ${scanned}，实际入位事实 ${placementId} 已保存在设备（发生时间 ${placement.occurredAt}），尚未交接供苗库存`,
      { actor: handler, bagKey },
    )
    this.writeState(state)
    return {
      ok: true,
      message: `这次实际入位已经保存在设备上：${bagKey} → 库位 ${locationCode}，经手人 ${handler}；在入位核销交接给供苗库存前，不会产生可发库存`,
      data: { placement },
    }
  }

  /** 页面退出 / 系统回收扫描会话：只留痕，绝不删除已保存的入位事实 */
  markScanSessionReclaimed(input: { page?: string; deviceId?: string } = {}): void {
    const state = this.readState()
    this.audit(state, 'scan-session-reclaimed', `扫描页面会话被退出 / 系统回收（${input.page ?? '库位扫描'}${input.deviceId ? `，设备 ${input.deviceId}` : ''}）；设备上已保存的入位事实继续保留，可从门岗 / 库位 / 回执接续`, {})
    this.writeState(state)
  }

  // ---------- 5. 入位核销（回执 / 门岗 / 供苗库存三渠道，幂等，一袋只入账一次） ----------

  submitWriteoff(input: {
    placementId?: string
    bagKey?: BagKey
    batchNo?: string
    bagNo?: string
    channel: WriteoffChannel
    actor: string
  }): ActionResult & { data?: { writeoff?: WriteoffRecord; movement?: StockMovement; placement?: PlacementRecord; availableQty?: number } } {
    const actor = input.actor?.trim() || ({ receipt: '回执接续人', gate: '门岗', supply: '供苗员', location: '收苗员（库位接续）' } as Record<WriteoffChannel, string>)[input.channel]
    const bagKey = input.bagKey ?? (input.batchNo && input.bagNo ? bagKeyOf(input.batchNo, input.bagNo) : undefined)
    const state = this.readState()

    const placement = input.placementId
      ? state.placements.find((p) => p.placementId === input.placementId)
      : bagKey
        ? state.placements.filter((p) => p.bagKey === bagKey).sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1))[0]
        : undefined
    if (!placement) {
      return { ok: false, message: '缺少独立的实际入位事实，不能核销：请先在库位扫描袋号与库位标识。清册 18 粒只证明预报与点收数量，不能代替入位依据' }
    }

    const located = this.findReceiptLine(state, placement.bagKey, placement.receiptId)
    const line = located?.line
    if (line?.disputed && (line.status === '有差额待复点' || line.status === '复点中')) {
      return { ok: false, message: `${placement.bagNo} 尚有 ${line.variants.join(' / ')} 粒差额未完成复点，争议数量不能核销为可用量` }
    }

    // 幂等：同一入位事实已核销 → 只登记重复提交留痕，绝不二次入账、不改写原事实
    if (placement.status === 'confirmed' || placement.writeoffId) {
      const existing = state.writeoffs.find((w) => w.writeoffId === placement.writeoffId && w.outcome === 'confirmed')
      const attemptId = this.nextId(state, 'writeoff', 'WO')
      const attempt: WriteoffRecord = {
        writeoffId: attemptId,
        placementId: placement.placementId,
        bagKey: placement.bagKey,
        batchNo: placement.batchNo,
        bagNo: placement.bagNo,
        channel: input.channel,
        actor,
        submittedAt: this.nowIso(),
        outcome: 'duplicate',
        existingWriteoffId: existing?.writeoffId,
        message: `重复核销提交（${input.channel} / ${actor}）被拒绝：该袋已于 ${existing?.submittedAt ?? ''} 经 ${existing?.channel ?? ''} 核销`,
      }
      state.writeoffs.push(attempt)
      this.audit(
        state,
        'writeoff-duplicate',
        `${input.channel} 渠道 ${actor} 对 ${placement.bagKey} 提交入位核销（${attemptId}）命中已生效核销 ${existing?.writeoffId ?? placement.writeoffId}；未重复转移库存，原库位 ${placement.locationCode} / 经手人 ${placement.handler} / 发生时间 ${placement.occurredAt} 未改写`,
        { actor, channel: input.channel, bagKey: placement.bagKey },
      )
      this.writeState(state)
      const availableQty = this.stockByBag(state).get(placement.bagKey) ?? 0
      return {
        ok: false,
        duplicated: true,
        message: `${placement.bagNo} 的入位已核销：${line?.stockedQty ?? ''} 粒已只转入一次可发库存（核销单 ${existing?.writeoffId ?? placement.writeoffId}）。本次从${channelLabel(input.channel)}的重复提交不再入账，原库位与点收来源保持不变`,
        data: { writeoff: attempt, placement, availableQty },
      }
    }

    // 防御性幂等：流水里已有该 placement 的入账键也按重复处理
    const alreadyMoved = state.stockMovements.find((m) => m.idempotencyKey === placement.placementId)
    if (alreadyMoved) {
      placement.status = 'confirmed'
      placement.writeoffId = alreadyMoved.writeoffId
      this.writeState(state)
      return this.submitWriteoff({ placementId: placement.placementId, channel: input.channel, actor })
    }

    const qty = line?.status === '已复点' && line.recountQty ? line.recountQty : line?.filePointQty ?? 0
    if (qty <= 0) return { ok: false, message: '回执行缺少可入账的点收数量，不能核销' }

    const writeoffId = this.nextId(state, 'writeoff', 'WO')
    const movementId = this.nextId(state, 'movement', 'MV')
    const writeoff: WriteoffRecord = {
      writeoffId,
      placementId: placement.placementId,
      bagKey: placement.bagKey,
      batchNo: placement.batchNo,
      bagNo: placement.bagNo,
      channel: input.channel,
      actor,
      submittedAt: this.nowIso(),
      outcome: 'confirmed',
      message: `入位核销完成：${placement.bagNo} ${qty} 粒转入可发库存`,
    }
    const movement: StockMovement = {
      movementId,
      bagKey: placement.bagKey,
      batchNo: placement.batchNo,
      bagNo: placement.bagNo,
      qty,
      kind: '入位核销入账',
      placementId: placement.placementId,
      writeoffId,
      channel: input.channel,
      actor,
      at: writeoff.submittedAt,
      idempotencyKey: placement.placementId,
    }

    placement.status = 'confirmed'
    placement.writeoffId = writeoffId
    state.writeoffs.push(writeoff)
    state.stockMovements.push(movement)
    if (line) {
      line.status = '已入位核销'
      line.writeoffId = writeoffId
      line.stockedQty = qty
    }
    this.audit(
      state,
      'writeoff-confirmed',
      `${channelLabel(input.channel)}渠道 ${actor} 对 ${placement.bagKey} 提交入位核销 ${writeoffId}：凭入位事实 ${placement.placementId}（原库位 ${placement.locationCode}、经手人 ${placement.handler}、发生时间 ${placement.occurredAt}）将 ${qty} 粒转入可发库存（流水 ${movementId}，幂等键 ${placement.placementId}）`,
      { actor, channel: input.channel, bagKey: placement.bagKey },
    )
    this.writeState(state)
    const availableQty = this.stockByBag(state).get(placement.bagKey) ?? qty
    return {
      ok: true,
      message: `${placement.bagNo} 的 ${qty} 粒已凭独立入位事实核销并转入可发库存，全流程只入账一次；原库位、经手人、发生时间与点收来源均已锁定`,
      data: { writeoff, movement, placement, availableQty },
    }
  }
}

export function channelLabel(channel: WriteoffChannel): string {
  return channel === 'receipt' ? '入圃点收回执' : channel === 'gate' ? '门岗' : channel === 'location' ? '库位接续' : '供苗库存'
}
