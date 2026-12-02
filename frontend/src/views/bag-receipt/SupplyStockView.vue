<template>
  <div class="supply-page" data-testid="supply-page">
    <div class="stat-row supply-stats">
      <article class="stat-card" data-testid="supply-stat-available">
        <span class="stat-label">可发库存（已核销入账）</span>
        <strong class="stat-value">{{ totalAvailable }} 粒</strong>
      </article>
      <article class="stat-card" data-testid="supply-stat-recount">
        <span class="stat-label">待领取 / 处理中复点</span>
        <strong class="stat-value">{{ openTasks.length }} 个</strong>
      </article>
      <article class="stat-card" data-testid="supply-stat-placement">
        <span class="stat-label">设备已保存待交接入位</span>
        <strong class="stat-value">{{ pendingPlacements.length }} 袋</strong>
      </article>
      <article class="stat-card" data-testid="supply-stat-disputed">
        <span class="stat-label">争议原数量（未复点，不计可用）</span>
        <strong class="stat-value">{{ disputedQtyText }}</strong>
      </article>
    </div>

    <div class="supply-grid">
      <div class="supply-main">
        <!-- 复点工作队列 -->
        <section class="panel" data-testid="recount-queue">
          <header class="panel-head row-between">
            <div>
              <h3>差额复点工作（从供苗记录待办领取）</h3>
              <p>领取后可查看原两笔数量与经手来源；复点只追加新证据，<b>不能改写 32 / 30 原记录</b>，复点前争议数量不进可发库存。</p>
            </div>
            <RouterLink class="btn" to="/supplier" data-testid="link-generic-supplier">查看供苗记录模块待办 →</RouterLink>
          </header>

          <div v-if="!state.recountTasks.length" class="empty-state">暂无差额复点任务。</div>

          <article
            v-for="task in state.recountTasks"
            :key="task.taskId"
            class="recount-card"
            :class="{ done: task.status === '已复点' }"
            :data-testid="`recount-task-${task.taskId}`"
            :data-bag="task.bagNo"
          >
            <header class="recount-head">
              <div>
                <h4>{{ task.batchNo }}/{{ task.bagNo }} · 复点任务 {{ task.taskId }}</h4>
                <p class="recount-reason" data-testid="recount-reason">{{ task.reason }}</p>
              </div>
              <span class="tag" :class="task.status === '已复点' ? 'green' : task.status === '复点中' ? 'blue' : 'amber'" data-testid="recount-status">
                {{ task.status }}
              </span>
            </header>

            <div class="recount-sources" :data-testid="`recount-sources-${task.taskId}`">
              <h5>原两笔（及后续）数量与经手来源</h5>
              <ul>
                <li
                  v-for="record in taskSources(task)"
                  :key="record.recordId"
                  class="recount-source"
                  :data-testid="`recount-source-${record.recordId}`"
                >
                  <span class="rs-qty">{{ record.qty }} 粒</span>
                  <span class="rs-kind">{{ kindText(record.kind) }}</span>
                  <span class="rs-label">{{ record.sourceLabel }}</span>
                  <span class="rs-meta">{{ record.actor }} · {{ formatDateTime(record.occurredAt) }}</span>
                </li>
              </ul>
            </div>

            <div v-if="task.status === '待领取'" class="claim-row">
              <label class="field">
                <span>领取人（供苗员）</span>
                <input v-model="claimants[task.taskId]" :data-testid="`recount-claimant-${task.taskId}`" placeholder="供苗员姓名" />
              </label>
              <button
                class="btn primary"
                type="button"
                :data-testid="`recount-claim-${task.taskId}`"
                @click="claim(task)"
              >
                领取复点工作
              </button>
            </div>

            <div v-else class="recount-result-row">
              <p class="claim-info" data-testid="recount-claim-info">
                已由 <b>{{ task.claimant }}</b> 于 {{ formatDateTime(task.claimedAt) }} 领取
              </p>
              <form v-if="task.status === '复点中'" class="result-form" @submit.prevent="submitRecount(task)">
                <label class="field">
                  <span>复点实粒数</span>
                  <input v-model="recountQtys[task.taskId]" type="number" min="1" :data-testid="`recount-qty-${task.taskId}`" placeholder="重新点数" />
                </label>
                <label class="field">
                  <span>复点经手人</span>
                  <input v-model="recountActors[task.taskId]" :data-testid="`recount-actor-${task.taskId}`" />
                </label>
                <button class="btn primary" type="submit" :data-testid="`recount-submit-${task.taskId}`">提交复点结果</button>
              </form>
              <p v-if="task.status === '已复点'" class="done-info" data-testid="recount-done-info">
                复点结果 <b>{{ task.recountQty }}</b> 粒（{{ task.recountActor }} · {{ formatDateTime(task.resolvedAt) }}）已追加；
                原数量与来源不变。该袋仍需独立入位核销才能发料。
              </p>
            </div>

            <p
              v-if="notices[task.taskId]"
              class="inline-notice"
              :class="notices[task.taskId].tone"
              :data-testid="`recount-notice-${task.taskId}`"
            >
              {{ notices[task.taskId].message }}
            </p>
          </article>
        </section>

        <!-- 可发库存表 + 供苗渠道核销 -->
        <section class="panel" data-testid="stock-panel">
          <header class="panel-head">
            <h3>可发库存（只认入位核销入账）</h3>
            <p>同一袋可从回执 / 门岗 / 供苗 / 库位提交核销，但幂等键为入位事实号：<b>一袋只增加一次</b>，重复核销不改写原库位与来源。</p>
          </header>
          <div class="table-scroll">
            <table class="data-table stock-table">
              <thead>
                <tr>
                  <th>袋</th><th>点收数量</th><th>状态</th><th>原库位 / 经手人</th><th>可发库存</th><th>供苗核销</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="row in board" :key="row.bagKey" :data-testid="`stock-row-${row.bagNo}`">
                  <td><b>{{ row.batchNo }}/{{ row.bagNo }}</b></td>
                  <td>{{ row.variants.join(' / ') }} 粒</td>
                  <td><span class="tag" :class="row.lineStatus === '已入位核销' ? 'green' : row.disputed ? 'amber' : 'blue'">{{ row.lineStatus }}</span></td>
                  <td>
                    <template v-if="row.placement">
                      <div data-testid="stock-location">{{ row.placement.locationCode }}</div>
                      <small>{{ row.placement.handler }} · {{ formatDateTime(row.placement.occurredAt) }}</small>
                    </template>
                    <span v-else class="muted">无入位事实</span>
                  </td>
                  <td><strong class="stock-qty" :class="{ zero: row.availableQty === 0 }" :data-testid="`stock-qty-${row.bagNo}`">{{ row.availableQty }}</strong> 粒</td>
                  <td class="row-actions">
                    <button
                      v-if="row.placement"
                      class="btn primary small"
                      type="button"
                      :data-testid="`supply-writeoff-${row.bagNo}`"
                      @click="submitSupplyWriteoff(row.bagKey, row.bagNo)"
                    >
                      提交入位核销
                    </button>
                    <span v-else class="muted">缺入位依据</span>
                    <p
                      v-if="writeoffNotices[row.bagNo]"
                      class="inline-notice"
                      :class="writeoffNotices[row.bagNo].tone"
                      :data-testid="`supply-writeoff-result-${row.bagNo}`"
                    >
                      {{ writeoffNotices[row.bagNo].message }}
                    </p>
                  </td>
                </tr>
                <tr v-if="!board.length">
                  <td colspan="6" class="empty-state">暂无回执袋。</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <!-- 库存流水（append-only） -->
        <section class="panel" data-testid="stock-ledger-panel">
          <header class="panel-head">
            <h3>可发库存流水</h3>
            <p>只有核销确认才追加 +数量流水；每条流水带幂等键（入位事实号）。</p>
          </header>
          <ul class="ledger" data-testid="stock-ledger">
            <li v-for="movement in state.stockMovements" :key="movement.movementId" :data-testid="`stock-movement-${movement.movementId}`">
              <span class="ledger-qty">+{{ movement.qty }}</span>
              <div>
                <strong>{{ movement.batchNo }}/{{ movement.bagNo }} {{ movement.kind }}</strong>
                <small>{{ movement.movementId }} · 核销 {{ movement.writeoffId }} · {{ channelText(movement.channel) }} / {{ movement.actor }} · {{ formatDateTime(movement.at) }}</small>
                <small>幂等键 {{ movement.idempotencyKey }}</small>
              </div>
            </li>
            <li v-if="!state.stockMovements.length" class="empty-inline">还没有任何入账流水——任何袋此刻都没有可发库存。</li>
          </ul>
        </section>
      </div>

      <aside class="supply-side">
        <ReadinessPanel default-batch="M22" default-bag="B13" auto-check />
        <section class="panel basis-legend" data-testid="supply-basis-legend">
          <h3>发料判定口径</h3>
          <ol>
            <li>文件清册数量 = 预报；回执点收 = 点收事实与来源。</li>
            <li>库位扫描 = 独立实际入位事实（原库位 / 经手人 / 发生时间）。</li>
            <li>入位核销 = 库存交接，一袋仅入账一次。</li>
            <li>只预览清册、未扫描入位的袋（如 B14）永远不能发料。</li>
          </ol>
        </section>
      </aside>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive } from 'vue'

import ReadinessPanel from '@/bag-receipt/ReadinessPanel.vue'
import { channelLabel } from '@/bag-receipt/engine'
import { withBagLock } from '@/bag-receipt/browser-store'
import { useBagReceipt, formatDateTime } from '@/bag-receipt/use-bag-receipt'
import type { CountRecord, RecountTask, WriteoffChannel } from '@/bag-receipt/types'

const { state, runAsync, service } = useBagReceipt()

const claimants = reactive<Record<string, string>>({})
const recountQtys = reactive<Record<string, string>>({})
const recountActors = reactive<Record<string, string>>({})
const notices = reactive<Record<string, { message: string; tone: 'success' | 'warning' | 'error' | 'info' }>>({})
const writeoffNotices = reactive<Record<string, { message: string; tone: 'success' | 'warning' | 'error' | 'info' }>>({})

// 随全局快照刷新的看板：读取 state.value 建立响应式依赖，
// 使本页提交 / 其他页面（门岗、回执）核销后库存表即时更新。
const board = computed(() => {
  void state.value
  return service.stockBoard()
})
const openTasks = computed(() => state.value.recountTasks.filter((task) => task.status !== '已复点'))
const pendingPlacements = computed(() => state.value.placements.filter((p) => p.status === 'device-saved'))
const totalAvailable = computed(() => state.value.stockMovements.reduce((sum, m) => sum + m.qty, 0))
const disputedQtyText = computed(() => {
  const parts: string[] = []
  for (const task of openTasks.value) {
    parts.push(`${task.bagNo} ${task.countRecordIds.map((id) => state.value.countRecords.find((c) => c.recordId === id)?.qty).filter((q): q is number => typeof q === 'number').join('/')}`)
  }
  return parts.length ? parts.join('；') + ' 粒' : '无'
})

function taskSources(task: RecountTask): CountRecord[] {
  return task.countRecordIds
    .map((id) => state.value.countRecords.find((record) => record.recordId === id))
    .filter((record): record is CountRecord => Boolean(record))
}

function kindText(kind: CountRecord['kind']): string {
  return kind === 'file-manifest' ? '清册' : kind === 'manual-count' ? '手录' : '复点'
}

function channelText(channel: WriteoffChannel): string {
  return channelLabel(channel)
}

async function claim(task: RecountTask) {
  const actor = claimants[task.taskId]?.trim() || '供苗员·阿苗'
  claimants[task.taskId] = actor
  const result = await runAsync(() => withBagLock(() => service.claimRecount(task.taskId, actor)))
  notices[task.taskId] = {
    message: result.message,
    tone: result.ok ? (result.duplicated ? 'warning' : 'success') : 'error',
  }
  if (result.ok && !recountActors[task.taskId]) recountActors[task.taskId] = `${actor}（复点）`
}

async function submitRecount(task: RecountTask) {
  const qty = Number(recountQtys[task.taskId])
  if (!Number.isInteger(qty) || qty <= 0) {
    notices[task.taskId] = { message: '请填写正整数复点粒数', tone: 'error' }
    return
  }
  const actor = recountActors[task.taskId]?.trim() || claimants[task.taskId]?.trim() || '复点员'
  const result = await runAsync(() => withBagLock(() => service.submitRecount({ taskId: task.taskId, qty, actor })))
  notices[task.taskId] = { message: result.message, tone: result.ok ? 'success' : 'error' }
}

async function submitSupplyWriteoff(bagKey: string, bagNo: string) {
  writeoffNotices[bagNo] = { message: '提交中…', tone: 'info' }
  const actor = '供苗员·阿苗'
  const result = await runAsync(() =>
    withBagLock(() => service.submitWriteoff({ bagKey, channel: 'supply', actor })),
  )
  writeoffNotices[bagNo] = {
    message: result.message,
    tone: result.ok ? 'success' : result.duplicated ? 'warning' : 'error',
  }
}
</script>

<style scoped>
.supply-page { display: flex; flex-direction: column; gap: 16px; }
.supply-stats { margin: 0; }
.supply-grid { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(320px, 1fr); gap: 16px; align-items: start; }
.supply-main { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.supply-side { display: flex; flex-direction: column; gap: 16px; position: sticky; top: 12px; }
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
.panel-head h3 { margin: 0 0 4px; font-size: 16px; }
.panel-head p { margin: 0; color: var(--muted); font-size: 12.5px; line-height: 1.7; }
.row-between { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.empty-state { border: 1px dashed var(--border); border-radius: 10px; padding: 24px; text-align: center; color: var(--muted); font-size: 13px; }
.empty-inline { color: var(--muted); font-size: 13px; padding: 10px 0; }
.recount-card { border: 1px solid #e3c277; background: #fffdf7; border-radius: 12px; padding: 14px 16px; margin-bottom: 12px; }
.recount-card.done { border-color: #9fd3ac; background: #f7fcf8; }
.recount-head { display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.recount-head h4 { margin: 0 0 4px; font-size: 15px; }
.recount-reason { margin: 0; font-size: 13px; color: #7c5200; line-height: 1.7; }
.tag { border-radius: 999px; padding: 2px 10px; font-size: 11.5px; white-space: nowrap; }
.tag.green { background: #e9f6ec; color: #14532d; border: 1px solid #9fd3ac; }
.tag.blue { background: #e8f0fe; color: #1a4fa0; border: 1px solid #b9cff5; }
.tag.amber { background: #fdf0d5; color: #8a5a00; border: 1px solid #ecd08a; }
.recount-sources { margin: 10px 0; }
.recount-sources h5 { margin: 0 0 6px; font-size: 13px; }
.recount-sources ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.recount-source { display: grid; grid-template-columns: 64px 70px 1fr; gap: 8px; align-items: baseline; border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; background: #fff; font-size: 12.5px; }
.rs-qty { font-weight: 700; font-family: 'IBM Plex Mono', monospace; color: #175849; font-size: 15px; }
.rs-kind { color: #8a5a00; font-size: 11.5px; }
.rs-label { color: #334155; line-height: 1.6; }
.rs-meta { grid-column: 2 / -1; color: var(--muted); font-size: 11.5px; }
.claim-row { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.field input { border: 1px solid #9eafa4; border-radius: 7px; padding: 9px 10px; font: inherit; font-size: 14px; min-width: 180px; }
.claim-info, .done-info { font-size: 12.5px; line-height: 1.7; color: #334155; margin: 8px 0; }
.done-info { color: #14532d; background: #e9f6ec; border-radius: 8px; padding: 8px 10px; }
.result-form { display: flex; gap: 10px; align-items: flex-end; flex-wrap: wrap; margin-top: 6px; }
.inline-notice { margin-top: 8px; font-size: 12.5px; line-height: 1.6; padding: 8px 10px; border-radius: 8px; }
.inline-notice.success { background: #e9f6ec; color: #14532d; }
.inline-notice.warning { background: #fdf6e3; color: #7c5200; }
.inline-notice.error { background: #fdeceb; color: #9b1c12; }
.stock-table th, .stock-table td { font-size: 12.5px; padding: 9px 10px; }
.stock-table small { color: var(--muted); }
.stock-qty { font-size: 17px; font-family: 'IBM Plex Mono', monospace; color: #175849; }
.stock-qty.zero { color: #b42318; }
.btn.small { min-height: 34px; padding: 4px 10px; font-size: 12px; }
.muted { color: var(--muted); font-size: 12px; }
.ledger { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.ledger li { display: flex; gap: 12px; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; background: #fbfdfb; }
.ledger-qty { flex-shrink: 0; width: 56px; height: 40px; border-radius: 8px; background: #175849; color: #fff; display: grid; place-items: center; font-weight: 700; font-family: 'IBM Plex Mono', monospace; font-size: 16px; }
.ledger strong { display: block; font-size: 13.5px; }
.ledger small { display: block; color: var(--muted); font-size: 11.5px; line-height: 1.7; }
.basis-legend h3 { margin: 0 0 8px; font-size: 15px; }
.basis-legend ol { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 6px; font-size: 12.5px; line-height: 1.7; color: #334155; }
@media (max-width: 1100px) {
  .supply-grid { grid-template-columns: 1fr; }
  .supply-side { position: static; }
}
</style>
