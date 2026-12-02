<template>
  <article
    class="line-card"
    :class="{ dispute: line.disputed && line.status !== '已复点', done: line.status === '已入位核销' }"
    :id="line.bagNo"
    :data-testid="`receipt-line-${line.bagKey}`"
    :data-bag="line.bagNo"
  >
    <header class="line-head">
      <div>
        <h4>{{ line.batchNo }} / {{ line.bagNo }} <span class="bag-no-pill">实物袋</span></h4>
        <p class="line-sub">
          清册预报 <b>{{ line.forecastQty }}</b> 粒 · 文件点收 <b>{{ line.filePointQty }}</b> 粒 ·
          当前状态 <span class="status-pill" :class="statusClass">{{ line.status }}</span>
        </p>
      </div>
      <div class="line-stock" :data-testid="`receipt-stock-${line.bagNo}`">
        <span>已转可发库存</span>
        <strong :class="{ zero: line.stockedQty === 0 }">{{ line.stockedQty }} 粒</strong>
      </div>
    </header>

    <!-- 原数量与经手来源：只追加、不合并、不改写 -->
    <section class="sources" data-testid="source-list">
      <h5>原数量与经手来源（全部保留，复点 / 重导 / 核销均不改写）</h5>
      <ul class="source-records">
        <li
          v-for="record in sources"
          :key="record.recordId"
          class="source-record"
          :data-testid="`source-record-${record.recordId}`"
          :data-kind="record.kind"
        >
          <div class="source-qty">
            <strong>{{ record.qty }}</strong><span>粒</span>
          </div>
          <div class="source-body">
            <div class="source-tags">
              <span class="tag" :class="kindTag(record.kind)">{{ kindText(record.kind) }}</span>
              <span v-if="line.variants.length > 1" class="tag amber" data-testid="discrepancy-badge">差额并存</span>
            </div>
            <p class="source-label" :data-testid="`source-label-${record.recordId}`">{{ record.sourceLabel }}</p>
            <p class="source-meta">经手人：{{ record.actor }} · 时间：{{ formatDateTime(record.occurredAt) }} · 记录号 {{ record.recordId }}</p>
          </div>
        </li>
      </ul>
      <p v-if="line.variants.length > 1" class="rule-note" data-testid="discrepancy-rule">
        ⚠️ 同一实物袋存在 {{ line.variants.join('、') }} 粒两笔原数量：复点前<b>不得当成两份可发库存</b>，
        也不能把有争议的数量充当已到货可用量。
      </p>
    </section>

    <!-- 手录另一数量 -->
    <section v-if="canManual" class="manual-box" data-testid="manual-count-box">
      <h5>另一人手录同一实物袋（追加一笔，不覆盖清册）</h5>
      <form class="manual-form" @submit.prevent="submitManual">
        <label class="field">
          <span>实点粒数</span>
          <input
            v-model="manualQty"
            type="number"
            min="1"
            step="1"
            inputmode="numeric"
            :data-testid="`manual-qty-${line.bagNo}`"
            :placeholder="`如 ${line.forecastQty === 32 ? 30 : '实际点数'}`"
          />
        </label>
        <label class="field grow">
          <span>手录经手人</span>
          <input v-model="manualActor" :data-testid="`manual-actor-${line.bagNo}`" placeholder="另一人姓名" />
        </label>
        <button class="btn" type="submit" :disabled="manualBusy" :data-testid="`manual-submit-${line.bagNo}`">
          {{ manualBusy ? '提交中…' : '记入手录数量' }}
        </button>
      </form>
      <p v-if="manualNotice.message" class="inline-notice" :class="manualNotice.tone" :data-testid="`manual-notice-${line.bagNo}`">
        {{ manualNotice.message }}
      </p>
    </section>

    <!-- 复点任务入口 -->
    <section v-if="task" class="recount-link-box" :data-testid="`recount-task-box-${line.bagNo}`">
      <div>
        <h5>差额复点任务 {{ task.taskId }} · {{ task.status }}</h5>
        <p>{{ task.reason }}</p>
        <p v-if="task.claimant">领取人：{{ task.claimant }} · 领取时间 {{ formatDateTime(task.claimedAt) }}</p>
        <p v-if="task.status === '已复点'">复点结果：{{ task.recountQty }} 粒（{{ task.recountActor }} · {{ formatDateTime(task.resolvedAt) }}），原记录保留。</p>
      </div>
      <RouterLink class="btn primary" :data-testid="`goto-recount-${line.bagNo}`" to="/bag-receipt/supply">
        到供苗库存{{ task.status === '待领取' ? '领取复点' : '查看复点' }} →
      </RouterLink>
    </section>

    <!-- 独立入位事实 -->
    <section v-if="placement" class="placement-box" data-testid="placement-info">
      <h5>
        库位实际入位事实
        <span class="tag" :class="placement.status === 'confirmed' ? 'green' : 'amber'" data-testid="placement-status">
          {{ placement.status === 'confirmed' ? '已核销入账' : '已保存在设备·待交接' }}
        </span>
      </h5>
      <dl class="fact-grid" :data-testid="`placement-facts-${line.bagNo}`">
        <div><dt>入位单号</dt><dd :data-testid="`placement-id-${line.bagNo}`">{{ placement.placementId }}</dd></div>
        <div><dt>原库位标识</dt><dd :data-testid="`placement-location-${line.bagNo}`">{{ placement.locationCode }}{{ placement.locationLabel ? `（${placement.locationLabel}）` : '' }}</dd></div>
        <div><dt>扫描袋号原文</dt><dd>{{ placement.scannedBagCode }}</dd></div>
        <div><dt>经手人</dt><dd :data-testid="`placement-handler-${line.bagNo}`">{{ placement.handler }}</dd></div>
        <div><dt>实际入位发生时间</dt><dd :data-testid="`placement-time-${line.bagNo}`">{{ formatDateTime(placement.occurredAt) }}</dd></div>
        <div><dt>设备保存时间 / 设备</dt><dd>{{ formatDateTime(placement.savedAt) }} · {{ placement.deviceId }}</dd></div>
      </dl>

      <div v-if="placement.status === 'device-saved'" class="writeoff-box">
        <label class="field actor-field">
          <span>回执接续核销经手人</span>
          <input v-model="writeoffActor" :data-testid="`receipt-writeoff-actor-${line.bagNo}`" />
        </label>
        <button
          class="btn primary"
          type="button"
          :disabled="writeoffBusy"
          :data-testid="`continue-writeoff-${line.bagNo}`"
          @click="submitReceiptWriteoff"
        >
          {{ writeoffBusy ? '核销中…' : '从本回执接续该次入位并核销' }}
        </button>
      </div>
      <p
        v-if="writeoffNotice.message"
        class="inline-notice"
        :class="writeoffNotice.tone"
        :data-testid="`writeoff-result-${line.bagNo}`"
      >
        {{ writeoffNotice.message }}
      </p>
      <div v-else-if="writeoffRecord" class="writeoff-done" data-testid="writeoff-done">
        已由{{ channelText(writeoffRecord.channel) }}渠道 {{ writeoffRecord.actor }} 于 {{ formatDateTime(writeoffRecord.submittedAt) }}
        提交核销单 {{ writeoffRecord.writeoffId }}，{{ line.stockedQty }} 粒已入账一次；原库位与来源锁定。
      </div>
    </section>

    <!-- 还没有入位事实：引导去扫描 -->
    <section v-else class="no-placement" data-testid="no-placement">
      <p>🔎 该袋还没有独立的库位扫描入位事实。清册 / 回执数量不能代替入位依据，暂不能发料。</p>
      <RouterLink
        class="btn"
        :data-testid="`goto-location-scan-${line.bagNo}`"
        :to="{ path: '/bag-receipt/location', query: { batch: line.batchNo, bag: line.bagNo } }"
      >
        去库位扫描 {{ line.bagNo }} →
      </RouterLink>
    </section>
  </article>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { channelLabel } from '@/bag-receipt/engine'
import { withBagLock } from '@/bag-receipt/browser-store'
import { useBagReceipt, formatDateTime } from '@/bag-receipt/use-bag-receipt'
import type { CountKind, CountRecord, ReceiptLine, PlacementRecord, RecountTask, WriteoffRecord, WriteoffChannel } from '@/bag-receipt/types'

const props = defineProps<{ receiptId: string; line: ReceiptLine }>()

const { state, runAsync, service } = useBagReceipt()

const manualQty = ref('')
const manualActor = ref('手录人·阿岚')
const manualBusy = ref(false)
const manualNotice = ref<{ message: string; tone: 'success' | 'warning' | 'error' | 'info' }>({ message: '', tone: 'info' })

const writeoffActor = ref('收苗员·阿岭（回执接续）')
const writeoffBusy = ref(false)
const writeoffNotice = ref<{ message: string; tone: 'success' | 'warning' | 'error' | 'info' }>({ message: '', tone: 'info' })

const sources = computed<CountRecord[]>(() =>
  props.line.countRecordIds
    .map((id) => state.value.countRecords.find((record) => record.recordId === id))
    .filter((record): record is CountRecord => Boolean(record)),
)

const placement = computed<PlacementRecord | undefined>(() => {
  const byLink = state.value.placements.find((p) => p.placementId === props.line.placementId)
  if (byLink) return byLink
  return state.value.placements.filter((p) => p.bagKey === props.line.bagKey).sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1))[0]
})

const writeoffRecord = computed<WriteoffRecord | undefined>(() => {
  if (props.line.writeoffId) {
    const confirmed = state.value.writeoffs.find((w) => w.writeoffId === props.line.writeoffId && w.outcome === 'confirmed')
    if (confirmed) return confirmed
  }
  return state.value.writeoffs
    .filter((w) => w.bagKey === props.line.bagKey && w.outcome === 'confirmed')
    .sort((a, b) => (a.submittedAt < b.submittedAt ? 1 : -1))[0]
})

const task = computed<RecountTask | undefined>(() =>
  state.value.recountTasks.find((item) => item.taskId === props.line.recountTaskId)
  ?? state.value.recountTasks.filter((item) => item.bagKey === props.line.bagKey).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0],
)

const canManual = computed(() => true)

const statusClass = computed(() => {
  if (props.line.status === '已入位核销') return 'green'
  if (props.line.disputed) return 'amber'
  return 'blue'
})

function kindText(kind: CountKind): string {
  if (kind === 'file-manifest') return '清册文件点收'
  if (kind === 'manual-count') return '另一人手录'
  return '复点结果'
}

function kindTag(kind: CountKind): 'green' | 'blue' | 'amber' {
  if (kind === 'file-manifest') return 'blue'
  if (kind === 'manual-count') return 'amber'
  return 'green'
}

function channelText(channel?: WriteoffChannel): string {
  return channel ? channelLabel(channel) : ''
}

async function submitManual() {
  manualNotice.value = { message: '', tone: 'info' }
  const qty = Number(manualQty.value)
  if (!Number.isInteger(qty) || qty <= 0) {
    manualNotice.value = { message: '请填写正整数实点粒数（B12 场景填 30）', tone: 'error' }
    return
  }
  manualBusy.value = true
  const result = await runAsync(() =>
    withBagLock(() =>
      service.recordManualCount({
        receiptId: props.receiptId,
        bagKey: props.line.bagKey,
        qty,
        actor: manualActor.value,
      }),
    ),
  )
  manualBusy.value = false
  if (result.ok) {
    manualNotice.value = { message: result.message, tone: result.duplicated ? 'warning' : 'success' }
    manualQty.value = ''
  } else {
    manualNotice.value = { message: result.message, tone: 'error' }
  }
}

async function submitReceiptWriteoff() {
  writeoffNotice.value = { message: '', tone: 'info' }
  if (!placement.value) {
    writeoffNotice.value = { message: '该袋还没有设备入位事实，不能核销', tone: 'error' }
    return
  }
  writeoffBusy.value = true
  const result = await runAsync(() =>
    withBagLock(() =>
      service.submitWriteoff({
        placementId: placement.value!.placementId,
        channel: 'receipt',
        actor: writeoffActor.value,
      }),
    ),
  )
  writeoffBusy.value = false
  writeoffNotice.value = {
    message: result.message,
    tone: result.ok ? 'success' : result.duplicated ? 'warning' : 'error',
  }
}
</script>

<style scoped>
.line-card { border: 1px solid var(--border); border-radius: 14px; padding: 16px 18px; background: #fff; display: flex; flex-direction: column; gap: 14px; }
.line-card.dispute { border-color: #e3c277; box-shadow: 0 0 0 1px #f3e2b3 inset; }
.line-card.done { border-color: #9fd3ac; }
.line-head { display: flex; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
.line-head h4 { margin: 0; font-size: 17px; display: flex; align-items: center; gap: 8px; }
.bag-no-pill { font-size: 11px; font-weight: 500; color: var(--muted); border: 1px solid var(--border); border-radius: 999px; padding: 1px 8px; }
.line-sub { margin: 6px 0 0; font-size: 13px; color: var(--muted); }
.line-sub b { color: #192e27; }
.status-pill { border-radius: 999px; padding: 2px 10px; font-size: 11.5px; font-weight: 600; }
.status-pill.green { background: #e9f6ec; color: #14532d; }
.status-pill.amber { background: #fdf0d5; color: #8a5a00; }
.status-pill.blue { background: #e8f0fe; color: #1a4fa0; }
.line-stock { text-align: right; background: #f6f9f6; border: 1px solid var(--border); border-radius: 10px; padding: 8px 14px; min-width: 110px; }
.line-stock span { display: block; font-size: 11.5px; color: var(--muted); }
.line-stock strong { font-size: 22px; font-family: 'IBM Plex Mono', monospace; color: #175849; }
.line-stock strong.zero { color: #b42318; }
.sources h5, .manual-box h5, .recount-link-box h5, .placement-box h5 { margin: 0 0 8px; font-size: 13.5px; }
.source-records { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.source-record { display: flex; gap: 12px; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; background: #fbfdfb; }
.source-record[data-kind='manual-count'] { border-color: #ecd08a; background: #fdf9ee; }
.source-record[data-kind='recount'] { border-color: #9fd3ac; background: #f4faf5; }
.source-qty { flex-shrink: 0; width: 64px; text-align: center; background: #173c32; color: #fff; border-radius: 9px; padding: 6px 4px; align-self: stretch; display: flex; flex-direction: column; justify-content: center; }
.source-qty strong { font-size: 22px; font-family: 'IBM Plex Mono', monospace; line-height: 1.1; }
.source-qty span { font-size: 11px; color: #cfe0d6; }
.source-tags { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 4px; }
.tag { border-radius: 999px; padding: 1px 9px; font-size: 11px; }
.tag.green { background: #e9f6ec; color: #14532d; border: 1px solid #9fd3ac; }
.tag.blue { background: #e8f0fe; color: #1a4fa0; border: 1px solid #b9cff5; }
.tag.amber { background: #fdf0d5; color: #8a5a00; border: 1px solid #ecd08a; }
.source-label { margin: 0; font-size: 13px; line-height: 1.6; }
.source-meta { margin: 3px 0 0; font-size: 11.5px; color: var(--muted); }
.rule-note { margin: 8px 0 0; font-size: 12.5px; color: #8a5a00; background: #fdf6e3; border: 1px solid #ecd08a; border-radius: 8px; padding: 8px 10px; line-height: 1.7; }
.manual-box { border-top: 1px dashed var(--border); padding-top: 12px; }
.manual-form { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.field input { border: 1px solid #9eafa4; border-radius: 7px; padding: 9px 10px; font: inherit; font-size: 14px; min-width: 120px; }
.field.grow { flex: 1; min-width: 180px; }
.inline-notice { margin: 8px 0 0; font-size: 12.5px; line-height: 1.6; padding: 8px 10px; border-radius: 8px; }
.inline-notice.success { background: #e9f6ec; color: #14532d; }
.inline-notice.warning { background: #fdf6e3; color: #7c5200; }
.inline-notice.error { background: #fdeceb; color: #9b1c12; }
.inline-notice.info { background: #eef2f7; color: #334155; }
.recount-link-box { display: flex; justify-content: space-between; gap: 12px; align-items: center; background: #f6f9f6; border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px; flex-wrap: wrap; }
.recount-link-box p { margin: 3px 0; font-size: 12.5px; color: #334155; line-height: 1.6; }
.placement-box { border: 1px solid #b9dcbf; background: #f4faf5; border-radius: 12px; padding: 12px 14px; }
.placement-box h5 { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.fact-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 8px 16px; margin: 0 0 10px; }
.fact-grid dt { font-size: 11.5px; color: var(--muted); }
.fact-grid dd { margin: 2px 0 0; font-size: 13px; font-weight: 600; word-break: break-all; }
.writeoff-box { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; border-top: 1px dashed #b9dcbf; padding-top: 10px; }
.actor-field { min-width: 240px; flex: 1; }
.writeoff-box .inline-notice { flex-basis: 100%; }
.writeoff-done { font-size: 12.5px; color: #14532d; line-height: 1.7; background: #e9f6ec; border-radius: 8px; padding: 8px 10px; }
.no-placement { border: 1px dashed var(--border); border-radius: 10px; padding: 12px 14px; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; background: #fafafa; }
.no-placement p { margin: 0; font-size: 12.5px; color: #50665e; line-height: 1.7; flex: 1; min-width: 240px; }
</style>
