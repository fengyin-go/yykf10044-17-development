<template>
  <div class="gate-grid">
    <section class="panel verify-card" data-testid="gate-page">
      <header class="panel-head">
        <h3>🚪 门岗凭原回执核对</h3>
        <p>门岗不看手机页面状态也能核对：输入批次 + 袋号，系统调出<b>原入圃点收回执</b>的点收数量与来源，以及设备已保存的入位事实。</p>
      </header>

      <form class="verify-form" @submit.prevent="runVerify">
        <label class="field">
          <span>批次</span>
          <input v-model="verifyBatch" data-testid="gate-verify-batch" placeholder="M22" />
        </label>
        <label class="field">
          <span>袋号</span>
          <input v-model="verifyBag" data-testid="gate-verify-bag" placeholder="B13" />
        </label>
        <label class="field">
          <span>门岗经手人</span>
          <input v-model="gateActor" data-testid="gate-actor" />
        </label>
        <button class="btn primary" type="submit" data-testid="gate-verify">凭回执核对</button>
      </form>

      <div v-if="basis" class="verify-result" data-testid="gate-verify-result">
        <div class="verify-row" data-testid="gate-receipt-check">
          <span class="v-mark" :class="basis.receipt.present ? 'ok' : 'no'">{{ basis.receipt.present ? '✓' : '×' }}</span>
          <div>
            <strong>
              原回执点收：{{ basis.receipt.present ? `${basis.receipt.receiptId} · ${basis.batchNo}/${basis.bagNo} · 文件点收 ${basis.receipt.filePointQty} 粒` : '查无回执' }}
            </strong>
            <ul v-if="basis.receipt.sources.length" class="mini-sources">
              <li v-for="source in basis.receipt.sources" :key="source.recordId">
                {{ source.qty }} 粒 — {{ source.sourceLabel }}
              </li>
            </ul>
          </div>
        </div>
        <div class="verify-row" data-testid="gate-placement-check">
          <span class="v-mark" :class="basis.placement.present ? 'ok' : 'no'">{{ basis.placement.present ? '✓' : '×' }}</span>
          <div>
            <strong>
              实物入位事实：{{ basis.placement.present ? `${basis.placement.placementId} · 库位 ${basis.placement.locationCode}` : '无扫描入位事实' }}
            </strong>
            <p v-if="basis.placement.present">
              经手人 {{ basis.placement.handler }} · 发生时间 {{ formatDateTime(basis.placement.occurredAt) }} ·
              {{ basis.placement.status === 'confirmed' ? '已核销' : '设备已保存·待交接' }}
            </p>
          </div>
        </div>
        <div class="verify-row" data-testid="gate-stock-check">
          <span class="v-mark" :class="basis.canIssue ? 'ok' : 'warn'">{{ basis.canIssue ? '✓' : '!' }}</span>
          <div>
            <strong>当前可发库存：<span data-testid="gate-available-qty">{{ basis.availableQty }}</span> 粒</strong>
            <p>{{ basis.canIssue ? '依据链完整，可放行发料。' : basis.nextAction }}</p>
            <ul v-if="basis.missing.length" class="missing-list" data-testid="gate-missing">
              <li v-for="item in basis.missing" :key="item">{{ item }}</li>
            </ul>
          </div>
        </div>
      </div>
    </section>

    <section class="panel gate-writeoff-panel" data-testid="gate-writeoff-panel">
      <header class="panel-head row-between">
        <div>
          <h3>门岗入位核销</h3>
          <p>门岗与供苗库存可对同一袋分别提交核销；领域层以入位事实为幂等键，<b>只有第一次生效，18 粒只入账一次</b>。重复提交只留痕，不改写原库位与点收来源。</p>
        </div>
        <button class="btn" type="button" data-testid="gate-refresh" @click="refresh">刷新</button>
      </header>

      <div class="table-scroll">
        <table class="data-table gate-table">
          <thead>
            <tr>
              <th>袋</th><th>原数量 / 状态</th><th>原库位</th><th>经手人 / 时间</th><th>可发量</th><th>门岗操作</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in board" :key="row.bagKey" :data-testid="`gate-row-${row.bagNo}`">
              <td><b>{{ row.batchNo }}/{{ row.bagNo }}</b></td>
              <td>
                <div>{{ row.variants.join(' / ') }} 粒</div>
                <span class="tag" :class="row.lineStatus === '已入位核销' ? 'green' : row.disputed ? 'amber' : 'blue'">{{ row.lineStatus }}</span>
              </td>
              <td data-testid="gate-location">{{ row.placement?.locationCode ?? '—' }}</td>
              <td>
                <template v-if="row.placement">
                  {{ row.placement.handler }}<br /><small>{{ formatDateTime(row.placement.occurredAt) }}</small>
                </template>
                <template v-else>—</template>
              </td>
              <td><strong :class="{ zero: row.availableQty === 0 }" :data-testid="`gate-available-${row.bagNo}`">{{ row.availableQty }}</strong></td>
              <td class="row-actions">
                <button
                  v-if="row.placement"
                  class="btn primary small"
                  type="button"
                  :data-testid="`gate-writeoff-${row.bagNo}`"
                  @click="submitGateWriteoff(row.bagKey, row.bagNo)"
                >
                  提交入位核销
                </button>
                <span v-else class="muted">无入位事实，不能核销</span>
                <p
                  v-if="notices[row.bagNo]"
                  class="inline-notice"
                  :class="notices[row.bagNo].tone"
                  :data-testid="`gate-writeoff-result-${row.bagNo}`"
                >
                  {{ notices[row.bagNo].message }}
                </p>
              </td>
            </tr>
            <tr v-if="!board.length">
              <td colspan="6" class="empty-state">暂无回执袋，请先导入分袋清册。</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import { withBagLock } from '@/bag-receipt/browser-store'
import { useBagReceipt, formatDateTime } from '@/bag-receipt/use-bag-receipt'
import type { IssuanceBasis } from '@/bag-receipt/types'

const { state, runAsync, service, refresh } = useBagReceipt()

const verifyBatch = ref('M22')
const verifyBag = ref('B13')
const gateActor = ref('门岗·老周')
const basis = ref<IssuanceBasis | null>(null)
const notices = ref<Record<string, { message: string; tone: 'success' | 'warning' | 'error' | 'info' }>>({})

// 随全局快照刷新的看板：读取 state.value 建立响应式依赖，
// 使门岗 / 供苗 / 回执任一渠道核销后，本页表格即时更新。
const board = computed(() => {
  void state.value
  return service.stockBoard()
})

function runVerify() {
  basis.value = service.checkIssuance(verifyBatch.value, verifyBag.value)
}

async function submitGateWriteoff(bagKey: string, bagNo: string) {
  notices.value[bagNo] = { message: '提交中…', tone: 'info' }
  const result = await runAsync(() =>
    withBagLock(() => service.submitWriteoff({ bagKey, channel: 'gate', actor: gateActor.value || '门岗' })),
  )
  notices.value[bagNo] = {
    message: result.message,
    tone: result.ok ? 'success' : result.duplicated ? 'warning' : 'error',
  }
}
</script>

<style scoped>
.gate-grid { display: grid; grid-template-columns: minmax(0, 420px) minmax(0, 1fr); gap: 18px; align-items: start; }
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
.panel-head h3 { margin: 0 0 4px; font-size: 16px; }
.panel-head p { margin: 0; color: var(--muted); font-size: 12.5px; line-height: 1.7; }
.row-between { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
.verify-form { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; margin: 12px 0; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.field input { border: 1px solid #9eafa4; border-radius: 6px; padding: 8px 10px; font: inherit; min-width: 110px; }
.verify-result { display: flex; flex-direction: column; gap: 10px; }
.verify-row { display: flex; gap: 10px; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; background: #fbfdfb; }
.v-mark { flex-shrink: 0; width: 24px; height: 24px; border-radius: 999px; display: grid; place-items: center; font-weight: 700; color: #fff; font-size: 13px; }
.v-mark.ok { background: #22c55e; }
.v-mark.no { background: #ef4444; }
.v-mark.warn { background: #d99a16; }
.verify-row strong { font-size: 13.5px; }
.verify-row p { margin: 4px 0 0; font-size: 12.5px; color: #475569; line-height: 1.7; }
.mini-sources, .missing-list { margin: 6px 0 0; padding-left: 16px; display: flex; flex-direction: column; gap: 2px; font-size: 12px; color: #344e40; }
.missing-list { color: #9b1c12; }
.gate-table th, .gate-table td { font-size: 12.5px; padding: 9px 10px; }
.gate-table small { color: var(--muted); }
.tag { border-radius: 999px; padding: 1px 9px; font-size: 11px; white-space: nowrap; }
.tag.green { background: #e9f6ec; color: #14532d; border: 1px solid #9fd3ac; }
.tag.blue { background: #e8f0fe; color: #1a4fa0; border: 1px solid #b9cff5; }
.tag.amber { background: #fdf0d5; color: #8a5a00; border: 1px solid #ecd08a; }
.btn.small { min-height: 34px; padding: 4px 10px; font-size: 12px; }
.inline-notice { margin-top: 6px; font-size: 12px; line-height: 1.6; padding: 6px 8px; border-radius: 7px; }
.inline-notice.success { background: #e9f6ec; color: #14532d; }
.inline-notice.warning { background: #fdf6e3; color: #7c5200; }
.inline-notice.error { background: #fdeceb; color: #9b1c12; }
.muted { color: var(--muted); font-size: 12px; }
.zero { color: #b42318; }
.empty-state { text-align: center; color: var(--muted); padding: 24px; }
@media (max-width: 1080px) { .gate-grid { grid-template-columns: 1fr; } }
</style>
