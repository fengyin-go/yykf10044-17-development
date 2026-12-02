/**
 * 分袋收种场景验收脚本（与 UI 共用 src/bag-receipt 领域引擎）。
 *
 * 按需求规定的顺序走完整条业务链并断言不变量：
 *  1. 导入 M22 清册（B12 32 / B13 18）
 *  2. 另一人手录 B12 = 30，两笔原数量与来源并列保留
 *  3. 供苗领取 B12 复点并核对原两笔
 *  4. B13 库位扫描 → 设备保存入位事实 → 退出/会话回收
 *  5. 另一页重导同一清册（幂等复用，不补造依据）+ 发料依据核查
 *  6. 从回执接续 B13 核销 → 可发只 +18 一次
 *  7. 门岗 / 供苗重复（含并发首提）核销 → 幂等拦截，原库位与来源不改写
 *  8. B14 只预览不导入 → 仍不能发料
 *  9. 供苗记录待办同步到通用 supplier 模块且幂等
 *
 * 运行：见 /workspace/Makefile 的 verify-bags 目标或 scripts/run-verify.sh。
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { BagReceiptService, type KeyValueStorage } from '../frontend/src/bag-receipt/engine'
import { syncSupplierTodos } from '../frontend/src/bag-receipt/supplier-sync'
import { listRows } from '../frontend/src/data/local-store'

const here = path.dirname(fileURLToPath(import.meta.url))
const fixturesDir = path.resolve(here, '../../frontend/public/fixtures')

let passed = 0
function check(name: string, fn: () => void) {
  try {
    fn()
    passed += 1
    console.log(`  ✅ ${name}`)
  } catch (error) {
    console.error(`  ❌ ${name}`)
    console.error(`     ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

class MemoryStorage implements KeyValueStorage {
  private map = new Map<string, string>()
  getItem(key: string): string | null {
    return this.map.has(key) ? (this.map.get(key) as string) : null
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
  dump(): Record<string, unknown> {
    return Object.fromEntries(this.map)
  }
}

/** 可控时钟：每次取时间前进 47 秒，保证时间戳有序且可断言 */
function makeClock(start = '2026-12-02T08:00:00.000Z') {
  let current = new Date(start).getTime()
  return () => new Date((current += 47_000))
}

const M22_CSV = `批次,袋号,粒数,备注
M22,B12,32,分袋清册
M22,B13,18,分袋清册
`
const B14_CSV = `批次,袋号,粒数,备注
M22,B14,12,只预览
`

console.log('\n[0] 仓库自带清册文件可被同一解析管线读取')
const diskCsv = fs.readFileSync(path.join(fixturesDir, 'm22-分袋清册.csv'), 'utf8')
const b14Disk = fs.readFileSync(path.join(fixturesDir, 'm22-b14-仅预览.csv'), 'utf8')
const kv = new MemoryStorage()
const clock = makeClock()
const svc = new BagReceiptService(kv, clock)

check('磁盘 fixture m22-分袋清册.csv 含 B12=32、B13=18', () => {
  const parsed = svc.preview(diskCsv, 'm22-分袋清册.csv')
  const b12 = parsed.lines.find((l) => l.bagNo === 'B12')
  const b13 = parsed.lines.find((l) => l.bagNo === 'B13')
  assert.equal(b12?.qty, 32)
  assert.equal(b13?.qty, 18)
})
check('磁盘 B14 仅预览 fixture 可解析为 B14=12', () => {
  const parsed = svc.preview(b14Disk, 'm22-b14-仅预览.csv')
  assert.equal(parsed.lines[0]?.bagNo, 'B14')
  assert.equal(parsed.lines[0]?.qty, 12)
})

console.log('\n[1] 先从文件导入 M22 分袋清册 → 入圃点收回执')
const imported = svc.importManifest({ text: M22_CSV, fileName: 'm22-分袋清册.csv', importer: '点收人·阿青', page: '手机文件点收' })
check('导入成功并返回回执号', () => {
  assert.equal(imported.ok, true, imported.message)
  assert.match(String(imported.data?.receiptId), /^RP-20261202-\d{3}$/)
})
const receiptId = imported.data!.receiptId as string
let state = svc.snapshot()
check('回执含 B12 32、B13 18 两条点收行且无差额', () => {
  const receipt = state.receipts.find((r) => r.receiptId === receiptId)!
  assert.ok(receipt)
  const b12 = receipt.lines.find((l) => l.bagNo === 'B12')!
  const b13 = receipt.lines.find((l) => l.bagNo === 'B13')!
  assert.equal(b12.filePointQty, 32)
  assert.equal(b13.filePointQty, 18)
  assert.equal(b12.disputed, false)
  assert.deepEqual(b12.variants, [32])
  assert.equal(b13.status, '点收一致')
})
check('每袋都有带文件名与导入人的清册来源记录', () => {
  const b12Src = state.countRecords.find((r) => r.bagKey === 'M22::B12' && r.kind === 'file-manifest')!
  const b13Src = state.countRecords.find((r) => r.bagKey === 'M22::B13' && r.kind === 'file-manifest')!
  assert.equal(b12Src.qty, 32)
  assert.equal(b13Src.qty, 18)
  assert.ok(b12Src.sourceLabel.includes('m22-分袋清册.csv'))
  assert.ok(b12Src.sourceLabel.includes('点收人·阿青'))
  assert.equal(b12Src.actor, '点收人·阿青')
  assert.ok(b12Src.occurredAt)
})
check('导入后任何袋都还没有可发库存', () => {
  const basis12 = svc.checkIssuance('M22', 'B12')
  const basis13 = svc.checkIssuance('M22', 'B13')
  assert.equal(basis12.availableQty, 0)
  assert.equal(basis13.availableQty, 0)
  assert.equal(basis13.canIssue, false)
})

console.log('\n[2] 另一人手录同一实物 B12 袋实点 30 粒')
const manual = svc.recordManualCount({ receiptId, bagKey: 'M22::B12', qty: 30, actor: '手录人·阿岚', note: '货架前当场复点' })
check('手录 30 成功并生成 B12 差额复点任务', () => {
  assert.equal(manual.ok, true, manual.message)
  assert.equal(manual.data?.task?.status, '待领取')
  assert.equal(manual.data?.task?.gap, 2)
})
state = svc.snapshot()
const b12Line = state.receipts.find((r) => r.receiptId === receiptId)!.lines.find((l) => l.bagNo === 'B12')!
const taskId = b12Line.recountTaskId!
check('B12 原 32 与新 30 两笔原数量、经手来源同时保留', () => {
  assert.deepEqual(b12Line.variants.sort((a, b) => a - b), [30, 32])
  assert.equal(b12Line.disputed, true)
  const records = state.countRecords.filter((r) => r.bagKey === 'M22::B12')
  assert.equal(records.length, 2)
  const file32 = records.find((r) => r.kind === 'file-manifest')
  const manual30 = records.find((r) => r.kind === 'manual-count')
  assert.equal(file32?.qty, 32)
  assert.equal(manual30?.qty, 30)
  assert.equal(file32?.actor, '点收人·阿青')
  assert.equal(manual30?.actor, '手录人·阿岚')
  assert.ok(manual30!.sourceLabel.includes('另一人'))
})
check('争议状态下 B12 不能发料，且不存在两份库存', () => {
  const basis = svc.checkIssuance('M22', 'B12')
  assert.equal(basis.canIssue, false)
  assert.equal(basis.availableQty, 0)
  assert.ok(basis.missing.some((m) => m.includes('差额')))
})

console.log('\n[3] 从供苗给 B12 领复点并查原两笔')
const claim = svc.claimRecount(taskId, '供苗员·阿苗')
check('领取成功，任务进入复点中并带领取人/时间', () => {
  assert.equal(claim.ok, true, claim.message)
  assert.equal(claim.data?.task?.status, '复点中')
  assert.equal(claim.data?.task?.claimant, '供苗员·阿苗')
  assert.ok(claim.data?.task?.claimedAt)
  assert.equal(claim.data?.sources?.length, 2)
  const qtys = claim.data!.sources!.map((s) => s.qty).sort((a, b) => a - b)
  assert.deepEqual(qtys, [30, 32])
})
const claimAgain = svc.claimRecount(taskId, '供苗员·阿苗')
check('同一人重复领取幂等，不报错', () => {
  assert.equal(claimAgain.ok, true)
  assert.equal(claimAgain.duplicated, true)
})
const claimOther = svc.claimRecount(taskId, '另一个供苗员')
check('他人不能重复领取已被领取的任务', () => {
  assert.equal(claimOther.ok, false)
  assert.match(claimOther.message, /已由 供苗员·阿苗 领取/)
})

console.log('\n[4] B13 库位扫描袋号 + 库位标识，实际入位保存在设备')
const scan = svc.savePlacementScan({
  receiptId,
  batchNo: 'M22',
  bagNo: 'B13',
  scannedBagCode: 'B13',
  locationCode: 'K-M22-A03-02',
  locationLabel: 'A 区 03 架 02 位',
  handler: '收苗员·阿岭',
  deviceId: '收苗员手机-01',
})
check('扫描保存成功，提示已保存在设备', () => {
  assert.equal(scan.ok, true, scan.message)
  assert.match(scan.message, /已经保存在设备上/)
  assert.ok(scan.data?.placement?.placementId)
})
state = svc.snapshot()
const placement = state.placements.find((p) => p.bagKey === 'M22::B13')!
const originalPlacement = JSON.parse(JSON.stringify(placement))
check('入位事实带原库位、经手人、发生时间、设备与回执关联', () => {
  assert.equal(placement.locationCode, 'K-M22-A03-02')
  assert.equal(placement.handler, '收苗员·阿岭')
  assert.ok(placement.occurredAt)
  assert.equal(placement.status, 'device-saved')
  assert.equal(placement.receiptId, receiptId)
})
check('扫描后、核销前 B13 仍不能发料，缺入位核销依据', () => {
  const basis = svc.checkIssuance('M22', 'B13')
  assert.equal(basis.canIssue, false)
  assert.equal(basis.availableQty, 0)
  assert.equal(basis.placement.present, true)
  assert.equal(basis.placement.status, 'device-saved')
  assert.ok(basis.missing.some((m) => m.includes('入位核销')))
})
// 模拟退出扫描页 → 系统回收本次会话（只留痕，事实保留）
svc.markScanSessionReclaimed({ page: '库位扫描', deviceId: '收苗员手机-01' })
check('会话回收后入位事实仍在设备存储中', () => {
  const again = svc.snapshot().placements.find((p) => p.placementId === originalPlacement.placementId)
  assert.ok(again)
  assert.equal(again?.status, 'device-saved')
  assert.equal(again?.locationCode, originalPlacement.locationCode)
})

console.log('\n[5] 另一页（新服务实例共享同一设备存储）重新导入同一清册')
const svcOtherPage = new BagReceiptService(kv, makeClock('2026-12-02T09:00:00.000Z'))
const reimport = svcOtherPage.importManifest({ text: M22_CSV, fileName: 'm22-分袋清册.csv', importer: '点收人·阿青', page: '另一页·文件点收' })
check('重导被幂等识别并复用原回执', () => {
  assert.equal(reimport.ok, true)
  assert.equal(reimport.duplicated, true)
  assert.equal(reimport.data?.reused, true)
  assert.equal(reimport.data?.receiptId, receiptId)
})
state = svcOtherPage.snapshot()
check('重导没有重复生成清册来源 / 回执 / 入位依据', () => {
  assert.equal(state.receipts.length, 1)
  assert.equal(state.manifests.length, 1)
  const fileRecords = state.countRecords.filter((r) => r.kind === 'file-manifest')
  assert.equal(fileRecords.length, 2) // B12、B13 各一笔
  assert.equal(state.placements.length, 1) // 只有扫描产生的 B13 入位
  assert.equal(state.manifests[0].reimports.length, 1)
})
const basisBeforeWriteoff = svcOtherPage.checkIssuance('M22', 'B13')
check('重导后此刻 B13 仍不能发料，并明确尚缺核销交接', () => {
  assert.equal(basisBeforeWriteoff.canIssue, false)
  assert.equal(basisBeforeWriteoff.availableQty, 0)
  assert.ok(basisBeforeWriteoff.missing.length >= 1)
  assert.ok(basisBeforeWriteoff.nextAction.includes('核销'))
})
check('门岗凭原回执也能核对到 B13 的 18 粒与入位事实', () => {
  const gateBasis = svcOtherPage.checkIssuance('M22', 'B13')
  assert.equal(gateBasis.receipt.filePointQty, 18)
  assert.equal(gateBasis.receipt.sources[0]?.qty, 18)
  assert.equal(gateBasis.placement.locationCode, 'K-M22-A03-02')
  assert.equal(gateBasis.placement.handler, '收苗员·阿岭')
})

console.log('\n[6] 从入圃点收回执接续 B13 该次入位并核销')
const writeoffReceipt = svcOtherPage.submitWriteoff({ placementId: originalPlacement.placementId, channel: 'receipt', actor: '收苗员·阿岭（回执接续）' })
check('回执渠道核销成功，B13 18 粒转入可发库存', () => {
  assert.equal(writeoffReceipt.ok, true, writeoffReceipt.message)
  assert.equal(writeoffReceipt.data?.availableQty, 18)
  assert.equal(writeoffReceipt.data?.movement?.qty, 18)
  assert.equal(writeoffReceipt.data?.movement?.idempotencyKey, originalPlacement.placementId)
})
state = svcOtherPage.snapshot()
check('可发库存按袋合计恰好 +18，流水只有一条 B13', () => {
  const b13Movements = state.stockMovements.filter((m) => m.bagKey === 'M22::B13')
  assert.equal(b13Movements.length, 1)
  assert.equal(b13Movements[0].qty, 18)
  const basis = svcOtherPage.checkIssuance('M22', 'B13')
  assert.equal(basis.canIssue, true)
  assert.equal(basis.availableQty, 18)
  assert.equal(basis.missing.length, 0)
})
check('核销后原库位 / 经手人 / 发生时间原样未改写', () => {
  const after = state.placements.find((p) => p.placementId === originalPlacement.placementId)!
  assert.equal(after.locationCode, originalPlacement.locationCode)
  assert.equal(after.handler, originalPlacement.handler)
  assert.equal(after.occurredAt, originalPlacement.occurredAt)
  assert.equal(after.scannedBagCode, originalPlacement.scannedBagCode)
  assert.equal(after.status, 'confirmed')
  assert.ok(after.writeoffId)
})
check('B12 争议袋仍为 0 可发，未被连带入账', () => {
  const basis12 = svcOtherPage.checkIssuance('M22', 'B12')
  assert.equal(basis12.availableQty, 0)
  assert.equal(basis12.canIssue, false)
})

console.log('\n[7] 门岗与供苗库存两个页面提交同一袋核销（重复 + 并发首提）')
const gateDup = svcOtherPage.submitWriteoff({ bagKey: 'M22::B13', channel: 'gate', actor: '门岗·老周' })
const supplyDup = svcOtherPage.submitWriteoff({ bagKey: 'M22::B13', channel: 'supply', actor: '供苗员·阿苗' })
check('门岗、供苗的重复核销都被幂等拦截', () => {
  assert.equal(gateDup.ok, false)
  assert.equal(gateDup.duplicated, true)
  assert.equal(supplyDup.ok, false)
  assert.equal(supplyDup.duplicated, true)
  assert.match(gateDup.message, /只转入一次|已只转入一次|不再/)
})
state = svcOtherPage.snapshot()
check('重复提交只留痕，库存仍只有一条 +18 流水', () => {
  const b13Movements = state.stockMovements.filter((m) => m.bagKey === 'M22::B13')
  assert.equal(b13Movements.length, 1)
  assert.equal(b13Movements[0].qty, 18)
  const attempts = state.writeoffs.filter((w) => w.bagKey === 'M22::B13')
  const confirmed = attempts.filter((w) => w.outcome === 'confirmed')
  const duplicates = attempts.filter((w) => w.outcome === 'duplicate')
  assert.equal(confirmed.length, 1)
  assert.equal(duplicates.length, 2)
  assert.deepEqual(duplicates.map((w) => w.channel).sort(), ['gate', 'supply'])
})
check('复点领取 / 重导 / 重复核销后 B12 两笔来源与 B13 原事实仍不可改写', () => {
  const b12Records = state.countRecords.filter((r) => r.bagKey === 'M22::B12' && r.kind !== 'recount')
  const qtyByActor = Object.fromEntries(b12Records.map((r) => [`${r.kind}:${r.actor}`, r.qty]))
  assert.equal(qtyByActor['file-manifest:点收人·阿青'], 32)
  assert.equal(qtyByActor['manual-count:手录人·阿岚'], 30)
  const p = state.placements.find((x) => x.placementId === originalPlacement.placementId)!
  assert.equal(p.locationCode, 'K-M22-A03-02')
  assert.equal(p.handler, '收苗员·阿岭')
  assert.equal(p.occurredAt, originalPlacement.occurredAt)
})

// 并发首提竞争：全新设备存储 + 全新 B13 流程，两个渠道同一刻提交
console.log('\n[7b] 两个页面「同时」首次提交同一袋核销的竞争安全')
{
  const raceKv = new MemoryStorage()
  const raceSvc = new BagReceiptService(raceKv, makeClock('2026-12-02T10:00:00.000Z'))
  raceSvc.importManifest({ text: M22_CSV, fileName: 'm22-分袋清册.csv', importer: '点收人·阿青' })
  const raceScan = raceSvc.savePlacementScan({ batchNo: 'M22', bagNo: 'B13', locationCode: 'K-RACE-01', handler: '收苗员·阿岭' })
  const racePlacementId = raceScan.data!.placement!.placementId
  const [gateRace, supplyRace] = await Promise.all([
    Promise.resolve().then(() => raceSvc.submitWriteoff({ placementId: racePlacementId, channel: 'gate', actor: '门岗·老周' })),
    Promise.resolve().then(() => raceSvc.submitWriteoff({ placementId: racePlacementId, channel: 'supply', actor: '供苗员·阿苗' })),
  ])
  const outcomes = [gateRace, supplyRace].map((r) => (r.ok ? 'confirmed' : r.duplicated ? 'duplicate' : 'error'))
  check('并发提交恰好一个生效、一个幂等拒绝', () => {
    assert.deepEqual(outcomes.sort(), ['confirmed', 'duplicate'])
    const s = raceSvc.snapshot()
    assert.equal(s.stockMovements.filter((m) => m.bagKey === 'M22::B13').length, 1)
    assert.equal(s.stockMovements[0].qty, 18)
    assert.equal(s.placements[0].locationCode, 'K-RACE-01')
  })
}

console.log('\n[8] 只预览清册、没做入位的 B14 仍不能发料')
const previewOnly = svcOtherPage.preview(B14_CSV, 'm22-b14-仅预览.csv')
check('B14 仅解析预览（12 粒），不写入任何持久状态', () => {
  assert.equal(previewOnly.lines[0].bagNo, 'B14')
  const s = svcOtherPage.snapshot()
  assert.equal(s.manifests.some((m) => m.lines.some((l) => l.bagNo === 'B14')), false)
  assert.equal(s.receipts.some((r) => r.lines.some((l) => l.bagNo === 'B14')), false)
})
const b14Basis = svcOtherPage.checkIssuance('M22', 'B14')
check('M22/B14 四层依据全缺，canIssue=false 且可发为 0', () => {
  assert.equal(b14Basis.canIssue, false)
  assert.equal(b14Basis.availableQty, 0)
  assert.equal(b14Basis.manifest.present, false)
  assert.equal(b14Basis.receipt.present, false)
  assert.equal(b14Basis.placement.present, false)
  assert.equal(b14Basis.writeoff.present, false)
  assert.ok(b14Basis.missing.length >= 3)
})

console.log('\n[9] 文件点收结果写入通用「供苗记录」模块待办（localStorage 数据层）')
{
  const entriesStore = new Map<string, string>()
  ;(globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (key: string) => (entriesStore.has(key) ? entriesStore.get(key)! : null),
      setItem: (key: string, value: string) => void entriesStore.set(key, value),
      removeItem: (key: string) => void entriesStore.delete(key),
    },
  }
  const finalState = svcOtherPage.snapshot()
  const sync1 = syncSupplierTodos(finalState)
  const rowsAfterFirst = listRows('supplier')
  const receiptTodo = rowsAfterFirst.find((r) => r['登记编号'] === `BAG-TODO-${receiptId}`)
  const recountTodo = rowsAfterFirst.find((r) => r['登记编号'] === `BAG-RECOUNT-${taskId}`)
  check('回执待办行写入 supplier 模块，含批次/数量/负责人与操作指引', () => {
    assert.ok(receiptTodo, `缺少 BAG-TODO-${receiptId}`)
    assert.equal(receiptTodo?.status, '待确认')
    assert.equal(receiptTodo?.pending, true)
    assert.ok(String(receiptTodo?.['供苗批次']).includes(receiptId))
    assert.ok(String(receiptTodo?.['供苗数量']).includes('50'))
    assert.ok(String(receiptTodo?.['附注']).includes('入圃点收回执'))
  })
  check('B12 复点待办行写入 supplier 模块，保留 32/30 来源描述', () => {
    assert.ok(recountTodo, `缺少 BAG-RECOUNT-${taskId}`)
    assert.equal(recountTodo?.status, '待确认')
    assert.equal(recountTodo?.pending, true)
    assert.equal(recountTodo?.abnormal, true)
    const qtyText = String(recountTodo?.['供苗数量'])
    assert.ok(qtyText.includes('32'))
    assert.ok(qtyText.includes('30'))
    assert.ok(String(recountTodo?.['附注']).includes('手录人·阿岚'))
  })
  const sync2 = syncSupplierTodos(svcOtherPage.snapshot())
  const rowsAfterSecond = listRows('supplier')
  check('待办同步幂等：重复同步不产生重复行', () => {
    const codeCount = rowsAfterSecond.filter((r) => String(r['登记编号']) === `BAG-TODO-${receiptId}`).length
    const taskCodeCount = rowsAfterSecond.filter((r) => String(r['登记编号']) === `BAG-RECOUNT-${taskId}`).length
    assert.equal(codeCount, 1)
    assert.equal(taskCodeCount, 1)
    assert.equal(sync1.created + sync1.updated, rowsAfterFirst.length - 3) // 3 条示例 supplier
    assert.equal(sync2.created, 0)
  })
}

console.log('\n[10] 提交 B12 复点结果（31）：复点只追加证据，不产生库存、不改原两笔')
const recountDone = svcOtherPage.submitRecount({ taskId, qty: 31, actor: '复点员·老复' })
check('B12 复点结果 31 作为新证据追加，原 32/30 保留，B12 可发仍为 0', () => {
  assert.equal(recountDone.ok, true, recountDone.message)
  const s = svcOtherPage.snapshot()
  const b12 = s.receipts[0].lines.find((l) => l.bagNo === 'B12')!
  assert.equal(b12.status, '已复点')
  assert.equal(b12.recountQty, 31)
  assert.equal(b12.recountActor, '复点员·老复')
  const originalTwo = s.countRecords.filter((r) => r.bagKey === 'M22::B12' && r.kind !== 'recount')
  assert.deepEqual(originalTwo.map((r) => r.qty).sort((a, b) => a - b), [30, 32])
  assert.equal(svcOtherPage.checkIssuance('M22', 'B12').availableQty, 0)
  // 复点完成后再同步一次，待办行仍只有一条且业务字段刷新
  const sync3 = syncSupplierTodos(s)
  assert.equal(sync3.created, 0)
  assert.equal(listRows('supplier').filter((r) => String(r['登记编号']) === `BAG-RECOUNT-${taskId}`).length, 1)
})

console.log(`\n${process.exitCode ? '❌ 验收存在失败项' : `🎉 全部 ${passed} 项断言通过：分袋收种场景 invariants 成立`}\n`)
