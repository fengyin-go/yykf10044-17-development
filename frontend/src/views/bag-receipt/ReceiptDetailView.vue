<template>
  <section class="receipt-detail" data-testid="receipt-detail">
    <div v-if="!receipt" class="panel">
      <p class="empty-state" data-testid="receipt-not-found">没有找到该入圃点收回执，可能已被重置。</p>
      <RouterLink class="btn primary" to="/bag-receipt/receipts">返回回执列表</RouterLink>
    </div>

    <template v-else>
      <header class="panel detail-head" data-testid="receipt-header">
        <div>
          <p class="crumb"><RouterLink to="/bag-receipt/receipts">入圃点收回执</RouterLink> / {{ receipt.receiptId }}</p>
          <h3 data-testid="receipt-id">🧾 入圃点收回执 {{ receipt.receiptId }}</h3>
          <p class="meta-line">
            来源清册《{{ receipt.fileName }}》（{{ receipt.manifestId }}） ·
            点收人 {{ receipt.receiver }} · 出具时间 {{ formatDateTime(receipt.issuedAt) }}
          </p>
          <p class="meta-line rule">
            回执只明确<b>每袋文件点收了多少、哪几袋有差额要重数</b>；实际可发以独立库位入位与核销为准。
          </p>
        </div>
        <div class="head-stats">
          <div class="head-stat"><span>袋数</span><strong>{{ receipt.lines.length }}</strong></div>
          <div class="head-stat"><span>文件点收粒数</span><strong>{{ receiptTotal }}</strong></div>
          <div class="head-stat" :class="{ alert: disputedLines > 0 }"><span>差额待复点</span><strong>{{ disputedLines }}</strong></div>
          <div class="head-stat ok"><span>已核销可发</span><strong>{{ stockedTotal }}</strong></div>
        </div>
      </header>

      <div class="line-cards">
        <ReceiptLineCard
          v-for="line in receipt.lines"
          :key="line.bagKey"
          :receipt-id="receipt.receiptId"
          :line="line"
        />
      </div>

      <section class="panel audit-panel" data-testid="receipt-audit">
        <h4>本回执相关操作留痕</h4>
        <ul class="audit-list">
          <li v-for="event in relatedAudit" :key="event.eventId" :data-testid="`audit-${event.eventId}`">
            <span class="audit-time">{{ formatDateTime(event.at) }}</span>
            <span class="audit-type">{{ event.type }}</span>
            <span class="audit-detail">{{ event.detail }}</span>
          </li>
          <li v-if="!relatedAudit.length" class="empty-inline">暂无留痕</li>
        </ul>
      </section>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'

import ReceiptLineCard from './ReceiptLineCard.vue'
import { useBagReceipt, formatDateTime } from '@/bag-receipt/use-bag-receipt'

const route = useRoute()
const receiptId = String(route.params.receiptId ?? '')
const { state } = useBagReceipt()

const receipt = computed(() => state.value.receipts.find((item) => item.receiptId === receiptId))

const receiptTotal = computed(() => (receipt.value ? receipt.value.lines.reduce((sum, line) => sum + line.filePointQty, 0) : 0))
const disputedLines = computed(() => (receipt.value ? receipt.value.lines.filter((line) => line.disputed && line.status !== '已复点').length : 0))
const stockedTotal = computed(() => (receipt.value ? receipt.value.lines.reduce((sum, line) => sum + line.stockedQty, 0) : 0))

const relatedAudit = computed(() =>
  state.value.audit.filter((event) => {
    if (!receipt.value) return false
    return event.detail.includes(receiptId) || receipt.value.lines.some((line) => event.bagKey === line.bagKey)
  }).slice(0, 30),
)
</script>

<style scoped>
.receipt-detail { display: flex; flex-direction: column; gap: 14px; }
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 18px; }
.detail-head { display: flex; justify-content: space-between; gap: 18px; flex-wrap: wrap; }
.crumb { margin: 0 0 6px; font-size: 12px; color: var(--muted); }
.crumb a { color: #175849; text-decoration: none; }
.detail-head h3 { margin: 0 0 6px; font-size: 20px; }
.meta-line { margin: 3px 0; font-size: 13px; color: #475569; line-height: 1.7; }
.meta-line.rule { color: #8a5a00; }
.head-stats { display: flex; gap: 10px; flex-wrap: wrap; }
.head-stat { background: #f6f9f6; border: 1px solid var(--border); border-radius: 10px; padding: 10px 16px; text-align: center; min-width: 86px; }
.head-stat span { display: block; font-size: 11.5px; color: var(--muted); }
.head-stat strong { font-size: 22px; font-family: 'IBM Plex Mono', monospace; color: #175849; }
.head-stat.alert { background: #fdf6e3; border-color: #ecd08a; }
.head-stat.alert strong { color: #8a5a00; }
.head-stat.ok { background: #e9f6ec; border-color: #9fd3ac; }
.head-stat.ok strong { color: #14532d; }
.line-cards { display: flex; flex-direction: column; gap: 14px; }
.audit-panel h4 { margin: 0 0 10px; font-size: 15px; }
.audit-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.audit-list li { display: grid; grid-template-columns: 168px 150px 1fr; gap: 10px; font-size: 12.5px; line-height: 1.6; border-bottom: 1px solid #f0f2f5; padding: 6px 0; }
.audit-time { color: var(--muted); font-family: 'IBM Plex Mono', monospace; font-size: 11.5px; }
.audit-type { color: #175849; font-weight: 600; }
.audit-detail { color: #334155; }
.empty-inline { color: var(--muted); font-size: 12.5px; }
.empty-state { color: var(--muted); }
@media (max-width: 720px) { .audit-list li { grid-template-columns: 1fr; gap: 2px; } }
</style>
