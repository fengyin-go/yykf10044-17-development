/**
 * 分袋收种（文件点收）领域模型。
 *
 * 核心原则（见需求）：
 * 1. 清册文件里的数量只证明「预报 / 文件点收」数量与经手来源；
 * 2. B12 的 32（清册）与 30（另一人手录）是两笔并列的原数量证据，复点前都保留，
 *    不得合并成两份可发库存，也不得把争议数量当作已到货可用量；
 * 3. 可发库存只由「独立的实际入位事实 + 入位核销」产生，一袋只入账一次；
 * 4. 入位事实一旦发生，原库位、经手人、发生时间不可被重导 / 复点 / 重复核销改写。
 */

/** 袋的全局键：批次 + 袋号，例如 M22::B12 */
export type BagKey = string

export type CountKind = 'file-manifest' | 'manual-count' | 'recount'

/** 一笔数量证据（只追加，不修改、不删除） */
export interface CountRecord {
  recordId: string
  bagKey: BagKey
  batchNo: string
  bagNo: string
  /** 该笔记录的粒数（原样保留，例如 32 与 30） */
  qty: number
  kind: CountKind
  /** 来源说明，例如「分袋清册文件 m22-分袋清册.csv（点收人 阿青 导入）」 */
  sourceLabel: string
  /** 经手人 */
  actor: string
  /** 发生 / 记录时间 ISO */
  occurredAt: string
  fileName?: string
  manifestId?: string
  receiptId?: string
  recountTaskId?: string
  note?: string
}

/** 清册文件解析出的原始行 */
export interface ManifestLine {
  batchNo: string
  bagNo: string
  qty: number
  /** 该行在文件中的行号（便于报错 / 溯源） */
  lineNo: number
  raw?: string
}

/** 一次清册文件导入（同一内容哈希只保留一份，重导只留痕） */
export interface ManifestRecord {
  manifestId: string
  fileName: string
  /** 规范化内容哈希：相同清册重复导入视为同一份 */
  contentHash: string
  importer: string
  importedAt: string
  lines: ManifestLine[]
  /** 重复导入（含「另一页重新导入」）的留痕 */
  reimports: ReimportTrace[]
}

export interface ReimportTrace {
  at: string
  operator?: string
  page?: string
  note?: string
}

/** 入圃点收回执上的一袋 */
export interface ReceiptLine {
  bagKey: BagKey
  batchNo: string
  bagNo: string
  /** 文件预报数量（清册原值） */
  forecastQty: number
  /** 文件点收数量：导入清册时按清册确认的数量 */
  filePointQty: number
  /** 该袋全部数量证据 id（含清册、手录、复点），按时间排序 */
  countRecordIds: string[]
  /** 是否存在差额 */
  disputed: boolean
  /** 出现过的全部原数量（去重保留顺序），如 [32, 30] */
  variants: number[]
  /** 回执行状态 */
  status: ReceiptLineStatus
  recountTaskId?: string
  recountQty?: number
  recountActor?: string
  recountAt?: string
  /** 关联的设备入位事实 id（扫描后回填，不改变点收来源） */
  placementId?: string
  /** 关联的入位核销 id（核销后回填） */
  writeoffId?: string
  /** 已转入可发库存的粒数（仅核销后为正数） */
  stockedQty: number
}

export type ReceiptLineStatus =
  | '点收一致'
  | '有差额待复点'
  | '复点中'
  | '已复点'
  | '已入位核销'

/** 入圃点收回执 */
export interface ReceiptRecord {
  receiptId: string
  manifestId: string
  fileName: string
  receiver: string
  issuedAt: string
  lines: ReceiptLine[]
}

export type RecountTaskStatus = '待领取' | '复点中' | '已复点'

/** 差额复点任务（供苗侧领取） */
export interface RecountTask {
  taskId: string
  bagKey: BagKey
  batchNo: string
  bagNo: string
  receiptId: string
  /** 触发差额的两笔（或多笔）数量证据 id */
  countRecordIds: string[]
  /** 差额描述，例如「清册 32 粒 与 手录 30 粒，相差 2 粒」 */
  reason: string
  gap: number
  status: RecountTaskStatus
  createdAt: string
  claimant?: string
  claimedAt?: string
  recountRecordId?: string
  recountQty?: number
  recountActor?: string
  resolvedAt?: string
}

/** 独立的实际入位事实：收苗员在库位扫描袋号 + 库位标识后保存在设备上 */
export interface PlacementRecord {
  placementId: string
  bagKey: BagKey
  batchNo: string
  bagNo: string
  /** 扫描到的袋号原文 */
  scannedBagCode: string
  /** 库位标识（原库位，核销前后永不改写） */
  locationCode: string
  locationLabel?: string
  /** 入位经手人（原经手人，永不改写） */
  handler: string
  /** 实际入位发生时间（永不改写） */
  occurredAt: string
  /** 保存到本设备的时间 */
  savedAt: string
  /** 设备标识 */
  deviceId: string
  /** device-saved：已在设备保存、尚未交接供苗库存；confirmed：已核销入账 */
  status: 'device-saved' | 'confirmed'
  receiptId: string
  writeoffId?: string
}

export type WriteoffChannel = 'receipt' | 'gate' | 'supply' | 'location'

/** 一次入位核销提交（含被幂等拒绝的重复提交留痕） */
export interface WriteoffRecord {
  writeoffId: string
  placementId: string
  bagKey: BagKey
  batchNo: string
  bagNo: string
  channel: WriteoffChannel
  actor: string
  submittedAt: string
  /** confirmed：本次提交完成了入账；duplicate：目标已核销，未再转移库存 */
  outcome: 'confirmed' | 'duplicate'
  /** 若 duplicate，指向已生效的核销 */
  existingWriteoffId?: string
  message: string
}

/** 可发库存流水：只有 confirmed 核销才追加一条 +qty */
export interface StockMovement {
  movementId: string
  bagKey: BagKey
  batchNo: string
  bagNo: string
  qty: number
  kind: '入位核销入账'
  placementId: string
  writeoffId: string
  channel: WriteoffChannel
  actor: string
  at: string
  /** 幂等键 = placementId，同一入位事实至多一条入账流水 */
  idempotencyKey: string
}

export interface AuditEvent {
  eventId: string
  at: string
  type:
    | 'manifest-preview'
    | 'manifest-imported'
    | 'manifest-reimported'
    | 'manual-count'
    | 'recount-claimed'
    | 'recount-submitted'
    | 'placement-scanned'
    | 'scan-session-reclaimed'
    | 'writeoff-confirmed'
    | 'writeoff-duplicate'
    | 'supplier-todo-synced'
  actor?: string
  channel?: string
  detail: string
  bagKey?: BagKey
}

/** 写入通用「供苗记录」模块的待办链接（按登记编号幂等同步） */
export interface SupplierTodoLink {
  code: string
  kind: 'receipt' | 'recount'
  title: string
  bagKey?: BagKey
  syncedEntryId?: number
  updatedAt: string
}

export interface BagReceiptState {
  version: 1
  manifests: ManifestRecord[]
  receipts: ReceiptRecord[]
  countRecords: CountRecord[]
  recountTasks: RecountTask[]
  placements: PlacementRecord[]
  writeoffs: WriteoffRecord[]
  stockMovements: StockMovement[]
  audit: AuditEvent[]
  supplierTodos: SupplierTodoLink[]
  seq: {
    manifest: number
    receipt: number
    count: number
    task: number
    placement: number
    writeoff: number
    movement: number
    audit: number
    todo: number
  }
}

export interface ParseResult {
  fileName: string
  lines: ManifestLine[]
  warnings: string[]
}

export interface ActionResult {
  ok: boolean
  message: string
  /** 重复 / 幂等命中时为 true（操作本身安全，未产生新库存） */
  duplicated?: boolean
  data?: Record<string, unknown>
}

/** 发料依据核查：逐层说明一份袋能否发料、还缺哪份依据 */
export interface IssuanceBasis {
  bagKey: BagKey
  batchNo: string
  bagNo: string
  manifest: { present: boolean; manifestId?: string; fileName?: string; qty?: number }
  receipt: {
    present: boolean
    receiptId?: string
    filePointQty?: number
    status?: ReceiptLineStatus
    disputed: boolean
    sources: CountRecord[]
    variants: number[]
  }
  placement: {
    present: boolean
    placementId?: string
    locationCode?: string
    handler?: string
    occurredAt?: string
    status?: PlacementRecord['status']
  }
  writeoff: {
    present: boolean
    writeoffId?: string
    channel?: WriteoffChannel
    actor?: string
    at?: string
  }
  /** 该袋当前可发库存（= 入账流水合计） */
  availableQty: number
  canIssue: boolean
  /** 尚缺依据的人话清单 */
  missing: string[]
  nextAction: string
}
