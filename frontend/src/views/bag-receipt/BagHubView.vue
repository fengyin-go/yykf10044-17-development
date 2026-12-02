<template>
  <div class="hub-grid" data-testid="bag-hub">
    <section class="panel scenario-panel" data-testid="scenario-checklist">
      <header class="panel-head">
        <h3>本次分袋收种演练进度</h3>
        <p>按规定顺序执行；每一步的结果都由领域状态实时计算，可作为验收对照。</p>
      </header>
      <ol class="steps">
        <li v-for="step in steps" :key="step.id" class="step" :class="{ done: step.done, active: step.active }" :data-testid="`scenario-step-${step.id}`" :data-done="step.done">
          <span class="step-mark">{{ step.done ? '✓' : step.active ? '…' : '○' }}</span>
          <div class="step-body">
            <strong>{{ step.title }}</strong>
            <small>{{ step.detail }}</small>
          </div>
          <RouterLink v-if="step.to" class="link step-link" :to="step.to" :data-testid="`scenario-link-${step.id}`">前往 →</RouterLink>
        </li>
      </ol>
    </section>

    <section class="panel stats-panel">
      <header class="panel-head"><h3>领域台账</h3></header>
      <div class="mini-stats">
        <div class="mini-stat" data-testid="hub-stat-receipts"><span>入圃回执</span><strong>{{ state.receipts.length }}</strong></div>
        <div class="mini-stat" data-testid="hub-stat-bags"><span>回执袋数</span><strong>{{ bagCount }}</strong></div>
        <div class="mini-stat" data-testid="hub-stat-counts"><span>数量证据笔数</span><strong>{{ state.countRecords.length }}</strong></div>
        <div class="mini-stat warn" data-testid="hub-stat-recounts"><span>复点任务</span><strong>{{ state.recountTasks.length }}</strong></div>
        <div class="mini-stat" data-testid="hub-stat-placements"><span>入位事实</span><strong>{{ state.placements.length }}</strong></div>
        <div class="mini-stat ok" data-testid="hub-stat-stock"><span>可发库存</span><strong>{{ stockTotal }} 粒</strong></div>
      </div>

      <h4 class="chain-title">M22 各袋依据链</h4>
      <div class="table-scroll">
        <table class="data-table chain-table">
          <thead>
            <tr><th>袋</th><th>数量来源</th><th>点收状态</th><th>库位 / 经手</th><th>核销</th><th>可发</th></tr>
          </thead>
          <tbody>
            <tr v-for="row in board" :key="row.bagKey" :data-testid="`hub-chain-${row.bagNo}`">
              <td><b>{{ row.batchNo }}/{{ row.bagNo }}</b></td>
              <td>{{ row.variants.map((q) => `${q}`).join(' / ') }} 粒</td>
              <td>{{ row.lineStatus }}</td>
              <td>
                <template v-if="row.placement">{{ row.placement.locationCode }} · {{ row.placement.handler }}</template>
                <span v-else class="muted">未扫描</span>
              </td>
              <td>{{ row.writeoff ? `${channelText(row.writeoff.channel)} / ${row.writeoff.actor}` : '—' }}</td>
              <td><strong :class="{ zero: row.availableQty === 0 }">{{ row.availableQty }}</strong></td>
            </tr>
            <tr v-if="!board.length"><td colspan="6" class="empty-state">尚未导入清册。</td></tr>
          </tbody>
        </table>
      </div>
    </section>

    <section class="panel audit-panel" data-testid="hub-audit">
      <header class="panel-head"><h3>操作留痕（审计链）</h3><p>重导、复点、重复核销都只追加留痕，不覆盖原事实。</p></header>
      <ul class="audit-feed">
        <li v-for="event in state.audit.slice(0, 40)" :key="event.eventId" :data-testid="`hub-audit-${event.eventId}`">
          <time>{{ formatDateTime(event.at) }}</time>
          <span class="audit-type" :class="event.type">{{ auditLabel(event.type) }}</span>
          <p>{{ event.detail }}</p>
        </li>
        <li v-if="!state.audit.length" class="empty-inline">暂无操作。</li>
      </ul>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { channelLabel } from '@/bag-receipt/engine'
import { useBagReceipt, formatDateTime } from '@/bag-receipt/use-bag-receipt'
import type { AuditEvent, WriteoffChannel } from '@/bag-receipt/types'

const { state, service } = useBagReceipt()

const board = computed(() => {
  void state.value
  return service.stockBoard()
})
const bagCount = computed(() => state.value.receipts.reduce((sum, receipt) => sum + receipt.lines.length, 0))
const stockTotal = computed(() => state.value.stockMovements.reduce((sum, m) => sum + m.qty, 0))

const b12 = computed(() => board.value.find((row) => row.bagNo === 'B12'))
const b13 = computed(() => board.value.find((row) => row.bagNo === 'B13'))
const b12Manual = computed(() => state.value.countRecords.some((r) => r.bagNo === 'M22::B12' && r.kind === 'manual-count' && r.qty === 30))
const b12Claimed = computed(() => state.value.recountTasks.some((t) => t.bagNo === 'B12' && t.status !== '待领取'))
const b12Done = computed(() => state.value.recountTasks.some((t) => t.bagNo === 'B12' && t.status === '已复点'))
const b13Scanned = computed(() => state.value.placements.some((p) => p.bagNo === 'M22::B13'))
const b13Confirmed = computed(() => b13.value?.availableQty === 18)
const duplicateRejected = computed(() => state.value.writeoffs.some((w) => w.bagNo === 'M22::B13' && w.outcome === 'duplicate'))
const movementCount13 = computed(() => state.value.stockMovements.filter((m) => m.bagNo === 'M22::B13').length)
const reimported = computed(() => state.value.manifests.some((m) => m.reimports.length > 0))

const steps = computed(() => [
  {
    id: 'import',
    title: '从文件导入 M22 分袋清册（B12 32 粒、B13 18 粒）',
    detail: state.value.receipts.length > 0 ? `回执 ${state.value.receipts[0]?.receiptId} 已出具，待办已写供苗记录` : '到「手机文件点收」选择 CSV 并确认导入',
    done: state.value.receipts.length > 0,
    active: state.value.receipts.length === 0,
    to: '/bag-receipt/import',
  },
  {
    id: 'manual-b12',
    title: '另一人手录同一实物 B12 袋实点 30 粒',
    detail: b12Manual.value ? '32 与 30 两笔原数量、经手来源并列保留' : '在 B12 回执行记入手录数量 30',
    done: b12Manual.value,
    active: state.value.receipts.length > 0 && !b12Manual.value,
    to: '/bag-receipt/receipts',
  },
  {
    id: 'recount-b12',
    title: '从供苗领取 B12 复点并核对原两笔',
    detail: b12Done.value ? '复点已提交，原记录未改写' : b12Claimed.value ? '已领取，可提交复点结果' : '供苗库存页领取复点任务，查看 32 / 30 来源',
    done: b12Claimed.value,
    active: b12Manual.value && !b12Claimed.value,
    to: '/bag-receipt/supply',
  },
  {
    id: 'scan-b13',
    title: 'B13 到库位扫描袋号 + 库位标识，入位事实保存在设备',
    detail: b13Scanned.value ? '已带原库位、经手人、发生时间落盘' : '库位扫描页填入 B13 与库位 K-M22-A03-02',
    done: b13Scanned.value,
    active: b12Manual.value && !b13Scanned.value,
    to: '/bag-receipt/location',
  },
  {
    id: 'reimport-check',
    title: '退出扫描页后在另一页重导同一清册，核查能否发料',
    detail: reimported.value ? '重导已幂等复用原回执；核查显示尚缺入位核销' : '在文件点收页再次导入同一文件并查看依据核查',
    done: reimported.value,
    active: b13Scanned.value && !reimported.value,
    to: '/bag-receipt/import',
  },
  {
    id: 'writeoff-b13',
    title: '从入圃点收回执接续 B13 入位核销',
    detail: b13Confirmed.value ? `可发数量只增加一份 18 粒（流水 ${movementCount13.value} 条）` : '回执 B13 卡片点击「接续该次入位并核销」',
    done: b13Confirmed.value,
    active: reimported.value && !b13Confirmed.value,
    to: '/bag-receipt/receipts',
  },
  {
    id: 'duplicate-guard',
    title: '门岗与供苗同时 / 重复提交同一袋核销',
    detail: duplicateRejected.value ? '重复提交被幂等拒绝，库存仍只有 +18 一条流水，原库位与来源未改写' : '分别在门岗、供苗库存页点击 B13 核销（应提示已核销）',
    done: duplicateRejected.value || movementCount13.value === 1,
    active: b13Confirmed.value && !duplicateRejected.value,
    to: '/bag-receipt/gate',
  },
  {
    id: 'preview-b14',
    title: '只预览清册、未做入位的袋（B14）仍不能发料',
    detail: '在文件点收载入 B14 示例仅预览，再用发料依据核查 M22/B14',
    done: false,
    active: b13Confirmed.value,
    to: '/bag-receipt/import',
  },
] as const)

function channelText(channel?: WriteoffChannel): string {
  return channel ? channelLabel(channel) : '—'
}

function auditLabel(type: AuditEvent['type']): string {
  const map: Record<AuditEvent['type'], string> = {
    'manifest-preview': '清册预览',
    'manifest-imported': '清册导入',
    'manifest-reimported': '清册重导',
    'manual-count': '手录数量',
    'recount-claimed': '领取复点',
    'recount-submitted': '复点提交',
    'placement-scanned': '入位扫描',
    'scan-session-reclaimed': '会话回收',
    'writeoff-confirmed': '核销入账',
    'writeoff-duplicate': '重复核销拦截',
    'supplier-todo-synced': '供苗待办同步',
  }
  return map[type]
}
</script>

<style scoped>
.hub-grid { display: grid; grid-template-columns: minmax(0, 1.1fr) minmax(0, 1fr); gap: 16px; align-items: start; }
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
.panel-head h3 { margin: 0 0 4px; font-size: 16px; }
.panel-head p { margin: 0 0 12px; color: var(--muted); font-size: 12.5px; line-height: 1.7; }
.steps { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.step { display: flex; gap: 10px; align-items: flex-start; padding: 9px 10px; border-radius: 10px; border: 1px solid transparent; }
.step.active { background: #f1f7ef; border-color: #b9dcbf; }
.step.done { background: #f6faf6; }
.step-mark { flex-shrink: 0; width: 24px; height: 24px; border-radius: 999px; display: grid; place-items: center; font-weight: 700; font-size: 13px; background: #e2e8f0; color: #64748b; }
.step.done .step-mark { background: #22c55e; color: #fff; }
.step.active .step-mark { background: #d99a16; color: #fff; }
.step-body { flex: 1; min-width: 0; }
.step-body strong { display: block; font-size: 13.5px; line-height: 1.5; }
.step-body small { display: block; color: var(--muted); font-size: 12px; line-height: 1.6; margin-top: 2px; }
.step-link { flex-shrink: 0; font-size: 12.5px; white-space: nowrap; }
.mini-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 14px; }
.mini-stat { border: 1px solid var(--border); border-radius: 10px; padding: 10px; background: #fbfdfb; }
.mini-stat span { display: block; font-size: 11.5px; color: var(--muted); }
.mini-stat strong { font-size: 22px; font-family: 'IBM Plex Mono', monospace; color: #175849; }
.mini-stat.warn strong { color: #8a5a00; }
.mini-stat.ok strong { color: #14532d; }
.chain-title { margin: 6px 0 8px; font-size: 14px; }
.chain-table th, .chain-table td { font-size: 12.5px; padding: 8px 9px; }
.zero { color: #b42318; }
.muted { color: var(--muted); }
.audit-panel { grid-column: 1 / -1; }
.audit-feed { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 0; max-height: 460px; overflow-y: auto; }
.audit-feed li { display: grid; grid-template-columns: 160px 110px 1fr; gap: 10px; padding: 8px 4px; border-bottom: 1px solid #f0f2f5; align-items: baseline; }
.audit-feed time { font-size: 11.5px; color: var(--muted); font-family: 'IBM Plex Mono', monospace; }
.audit-type { font-size: 11.5px; font-weight: 700; color: #175849; background: #e6ede7; border-radius: 999px; padding: 2px 8px; text-align: center; }
.audit-type.manifest-reimported, .audit-type.writeoff-duplicate, .audit-type.scan-session-reclaimed { color: #8a5a00; background: #fdf0d5; }
.audit-type.writeoff-confirmed, .audit-type.recount-submitted { color: #14532d; background: #e9f6ec; }
.audit-feed p { margin: 0; font-size: 12.5px; line-height: 1.7; color: #334155; }
.empty-inline { color: var(--muted); font-size: 13px; padding: 10px 0; }
.empty-state { text-align: center; color: var(--muted); padding: 20px; }
@media (max-width: 1100px) { .hub-grid { grid-template-columns: 1fr; } }
@media (max-width: 720px) { .audit-feed li { grid-template-columns: 1fr; gap: 2px; } .mini-stats { grid-template-columns: repeat(2, 1fr); } }
</style>
