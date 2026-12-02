<template>
  <section class="panel" data-testid="receipt-list-page">
    <header class="panel-head row-between">
      <div>
        <h3>入圃点收回执</h3>
        <p>每份回执对应一次清册导入，逐袋记录文件点收数量、全部经手来源与差额状态。</p>
      </div>
      <RouterLink class="btn primary" data-testid="receipt-new-import" to="/bag-receipt/import">导入新清册</RouterLink>
    </header>

    <div v-if="!state.receipts.length" class="empty-state">
      还没有入圃点收回执。先到「手机文件点收」导入分袋清册。
    </div>

    <div class="receipt-cards">
      <article
        v-for="receipt in state.receipts"
        :key="receipt.receiptId"
        class="receipt-card"
        :data-testid="`receipt-row-${receipt.receiptId}`"
      >
        <div class="receipt-card-main">
          <div class="receipt-title">
            <RouterLink :to="`/bag-receipt/receipts/${receipt.receiptId}`" :data-testid="`receipt-link-${receipt.receiptId}`">
              🧾 {{ receipt.receiptId }}
            </RouterLink>
            <span class="tag" :class="disputedCount(receipt) ? 'amber' : 'green'">
              {{ disputedCount(receipt) ? `${disputedCount(receipt)} 袋有差额` : '全部一致 / 已处置' }}
            </span>
          </div>
          <p class="receipt-meta">文件《{{ receipt.fileName }}》 · 点收人 {{ receipt.receiver }} · 出具时间 {{ formatDateTime(receipt.issuedAt) }}</p>
          <div class="bag-chips">
            <RouterLink
              v-for="line in receipt.lines"
              :key="line.bagKey"
              class="bag-chip"
              :class="line.status === '已入位核销' ? 'done' : line.disputed ? 'dispute' : ''"
              :to="`/bag-receipt/receipts/${receipt.receiptId}#${line.bagNo}`"
              :data-testid="`receipt-bag-chip-${line.bagNo}`"
            >
              {{ line.batchNo }}/{{ line.bagNo }} · {{ line.filePointQty }}粒
              <small>{{ line.status }}</small>
            </RouterLink>
          </div>
        </div>
        <RouterLink class="btn" :to="`/bag-receipt/receipts/${receipt.receiptId}`" :data-testid="`receipt-open-${receipt.receiptId}`">
          查看回执
        </RouterLink>
      </article>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useBagReceipt, formatDateTime } from '@/bag-receipt/use-bag-receipt'
import type { ReceiptRecord } from '@/bag-receipt/types'

const { state } = useBagReceipt()

function disputedCount(receipt: ReceiptRecord): number {
  return receipt.lines.filter((line) => line.disputed && line.status !== '已复点').length
}
</script>

<style scoped>
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 18px; }
.panel-head h3 { margin: 0 0 4px; font-size: 17px; }
.panel-head p { margin: 0; color: var(--muted); font-size: 12.5px; }
.row-between { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 14px; flex-wrap: wrap; }
.empty-state { border: 1px dashed var(--border); border-radius: 10px; padding: 36px; text-align: center; color: var(--muted); font-size: 13.5px; }
.receipt-cards { display: flex; flex-direction: column; gap: 12px; }
.receipt-card { display: flex; justify-content: space-between; gap: 14px; align-items: center; border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; background: #fcfdfc; flex-wrap: wrap; }
.receipt-title { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.receipt-title a { font-size: 15.5px; font-weight: 700; color: #175849; text-decoration: none; }
.receipt-meta { margin: 6px 0 10px; font-size: 12.5px; color: var(--muted); }
.bag-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.bag-chip { display: inline-flex; flex-direction: column; border: 1px solid var(--border); border-radius: 9px; padding: 6px 10px; font-size: 12.5px; text-decoration: none; color: #192e27; background: #fff; }
.bag-chip small { color: var(--muted); font-size: 11px; }
.bag-chip.dispute { border-color: #ecd08a; background: #fdf6e3; }
.bag-chip.done { border-color: #9fd3ac; background: #e9f6ec; }
.tag { border-radius: 999px; padding: 2px 10px; font-size: 11.5px; }
.tag.amber { background: #fdf0d5; color: #8a5a00; border: 1px solid #ecd08a; }
.tag.green { background: #e9f6ec; color: #14532d; border: 1px solid #9fd3ac; }
</style>
