<template>
  <section class="panel readiness" data-testid="readiness-panel">
    <header class="panel-head">
      <div>
        <h3>发料依据核查</h3>
        <p>逐层核对：清册文件 → 入圃点收回执（点收数量 / 来源）→ 库位实际入位事实 → 入位核销入账。</p>
      </div>
    </header>

    <form class="readiness-form" @submit.prevent="runCheck">
      <label class="field">
        <span>批次</span>
        <input v-model="batch" data-testid="readiness-batch" placeholder="如 M22" />
      </label>
      <label class="field">
        <span>袋号</span>
        <input v-model="bag" data-testid="readiness-bag" placeholder="如 B13" />
      </label>
      <button class="btn primary" type="submit" data-testid="readiness-check">核查能否发料</button>
    </form>

    <div v-if="basis" class="basis-result" :data-testid="`readiness-result-${basis.bagKey.replace('::', '-')}`">
      <div
        class="verdict"
        :class="basis.canIssue ? 'ok' : 'blocked'"
        :data-testid="basis.canIssue ? 'readiness-can-issue' : 'readiness-blocked'"
      >
        <span class="verdict-icon">{{ basis.canIssue ? '✅' : '⛔' }}</span>
        <div>
          <strong>{{ basis.canIssue ? `${basis.batchNo}/${basis.bagNo} 可以发料：可发库存 ${basis.availableQty} 粒` : `${basis.batchNo}/${basis.bagNo} 此刻不能发料` }}</strong>
          <p>{{ basis.nextAction }}</p>
        </div>
      </div>

      <ol class="basis-layers">
        <li class="basis-layer" :class="basis.manifest.present ? 'done' : 'missing'" data-testid="basis-manifest">
          <span class="layer-mark">{{ basis.manifest.present ? '✓' : '○' }}</span>
          <div>
            <strong>① 分袋清册文件（预报）</strong>
            <small v-if="basis.manifest.present">
              {{ basis.manifest.fileName }} · {{ basis.manifest.qty }} 粒 · {{ basis.manifest.manifestId }}
            </small>
            <small v-else>未导入（仅预览文件不产生这层依据）</small>
          </div>
        </li>
        <li class="basis-layer" :class="basis.receipt.present ? (basis.receipt.disputed ? 'warn' : 'done') : 'missing'" data-testid="basis-receipt">
          <span class="layer-mark">{{ !basis.receipt.present ? '○' : basis.receipt.disputed ? '!' : '✓' }}</span>
          <div>
            <strong>② 入圃点收回执（点收数量与经手来源）</strong>
            <small v-if="basis.receipt.present">
              {{ basis.receipt.receiptId }} · 文件点收 {{ basis.receipt.filePointQty }} 粒 · 状态「{{ basis.receipt.status }}」
              <template v-if="basis.receipt.variants.length > 1"> · 原数量并存 {{ basis.receipt.variants.join(' / ') }} 粒</template>
            </small>
            <small v-else>尚无回执</small>
            <ul v-if="basis.receipt.sources.length" class="source-mini">
              <li v-for="source in basis.receipt.sources" :key="source.recordId" :data-testid="`readiness-source-${source.recordId}`">
                {{ source.qty }} 粒 — {{ source.sourceLabel }}（{{ formatDateTime(source.occurredAt) }}）
              </li>
            </ul>
          </div>
        </li>
        <li class="basis-layer" :class="basis.placement.present ? (basis.placement.status === 'confirmed' ? 'done' : 'warn') : 'missing'" data-testid="basis-placement">
          <span class="layer-mark">{{ !basis.placement.present ? '○' : basis.placement.status === 'confirmed' ? '✓' : '!' }}</span>
          <div>
            <strong>③ 独立的实际入位事实（库位扫描，保存在设备）</strong>
            <small v-if="basis.placement.present">
              {{ basis.placement.placementId }} · 原库位 {{ basis.placement.locationCode }} · 经手人 {{ basis.placement.handler }} · 发生时间 {{ formatDateTime(basis.placement.occurredAt) }}
              · {{ basis.placement.status === 'confirmed' ? '已核销' : '设备已保存·待交接' }}
            </small>
            <small v-else>未扫描：文件中的 18 粒只证明预报与点收，不能替代实际入位</small>
          </div>
        </li>
        <li class="basis-layer" :class="basis.writeoff.present ? 'done' : 'missing'" data-testid="basis-writeoff">
          <span class="layer-mark">{{ basis.writeoff.present ? '✓' : '○' }}</span>
          <div>
            <strong>④ 入位核销 / 交接供苗库存（库存入账）</strong>
            <small v-if="basis.writeoff.present">
              {{ basis.writeoff.writeoffId }} · {{ channelText(basis.writeoff.channel) }} · {{ basis.writeoff.actor }} · {{ formatDateTime(basis.writeoff.at) }}
            </small>
            <small v-else>尚未核销：入位事实还没交给供苗库存，可发库存不增加</small>
          </div>
        </li>
      </ol>

      <div v-if="basis.missing.length" class="missing-box" data-testid="readiness-missing">
        <strong>尚缺依据：</strong>
        <ul>
          <li v-for="(item, index) in basis.missing" :key="index">{{ item }}</li>
        </ul>
      </div>
      <div v-else class="ok-box" data-testid="readiness-complete">
        依据链完整，可发库存合计 <b data-testid="readiness-available-qty">{{ basis.availableQty }}</b> 粒（入账流水唯一，重复核销不会增加）。
      </div>
    </div>
  </section>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue'

import { useBagReceipt, formatDateTime } from '@/bag-receipt/use-bag-receipt'
import { channelLabel } from '@/bag-receipt/engine'
import type { IssuanceBasis, WriteoffChannel } from '@/bag-receipt/types'

const props = withDefaults(defineProps<{ defaultBatch?: string; defaultBag?: string; autoCheck?: boolean }>(), {
  defaultBatch: '',
  defaultBag: '',
  autoCheck: false,
})

const { state, service } = useBagReceipt()
const batch = ref(props.defaultBatch)
const bag = ref(props.defaultBag)
const basis = ref<IssuanceBasis | null>(null)

function channelText(channel?: WriteoffChannel): string {
  return channel ? channelLabel(channel) : ''
}

function runCheck() {
  if (!batch.value.trim() || !bag.value.trim()) {
    basis.value = null
    return
  }
  basis.value = service.checkIssuance(batch.value, bag.value)
}

watch(
  () => state.value,
  () => {
    if (props.autoCheck && batch.value.trim() && bag.value.trim()) runCheck()
  },
)

if (props.autoCheck && props.defaultBatch && props.defaultBag) {
  batch.value = props.defaultBatch
  bag.value = props.defaultBag
  runCheck()
}
</script>

<style scoped>
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
.panel-head h3 { margin: 0 0 4px; font-size: 16px; }
.panel-head p { margin: 0 0 12px; color: var(--muted); font-size: 12.5px; line-height: 1.7; }
.readiness-form { display: flex; flex-wrap: wrap; gap: 10px; align-items: flex-end; margin-bottom: 14px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); }
.field input { min-width: 150px; border: 1px solid #9eafa4; border-radius: 6px; padding: 8px 10px; font: inherit; }
.verdict { display: flex; gap: 12px; align-items: flex-start; border-radius: 10px; padding: 12px 14px; margin-bottom: 12px; }
.verdict.ok { background: #e9f6ec; border: 1px solid #9fd3ac; }
.verdict.blocked { background: #fdeceb; border: 1px solid #f0b4ae; }
.verdict-icon { font-size: 22px; line-height: 1.2; }
.verdict p { margin: 4px 0 0; font-size: 12.5px; color: #475569; }
.basis-layers { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
.basis-layer { display: flex; gap: 10px; border: 1px solid var(--border); border-radius: 9px; padding: 10px 12px; background: #fbfdfb; }
.basis-layer.done { border-color: #b9dcbf; background: #f4faf5; }
.basis-layer.warn { border-color: #ecd08a; background: #fdf8ec; }
.basis-layer.missing { border-style: dashed; background: #fafafa; }
.layer-mark { flex-shrink: 0; width: 22px; height: 22px; border-radius: 999px; display: grid; place-items: center; font-weight: 700; font-size: 13px; }
.done .layer-mark { background: #22c55e; color: #fff; }
.warn .layer-mark { background: #d99a16; color: #fff; }
.missing .layer-mark { background: #e2e8f0; color: #64748b; }
.basis-layer strong { font-size: 13.5px; display: block; }
.basis-layer small { display: block; color: var(--muted); font-size: 12px; line-height: 1.6; margin-top: 2px; }
.source-mini { margin: 6px 0 0; padding-left: 16px; display: flex; flex-direction: column; gap: 2px; }
.source-mini li { font-size: 12px; color: #344e40; }
.missing-box { margin-top: 12px; background: #fff7ed; border: 1px solid #f0c98d; border-radius: 9px; padding: 10px 12px; font-size: 13px; }
.missing-box ul { margin: 6px 0 0; padding-left: 18px; display: flex; flex-direction: column; gap: 4px; }
.ok-box { margin-top: 12px; background: #ecfdf3; border: 1px solid #a6e3bf; border-radius: 9px; padding: 10px 12px; font-size: 13px; }
</style>
