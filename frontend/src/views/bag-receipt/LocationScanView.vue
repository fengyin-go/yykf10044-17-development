<template>
  <div class="scan-grid">
    <section class="phone-card scan-card" data-testid="location-scan-page">
      <div class="phone-statusbar"><span>📷 库位实物扫描</span><span>入位事实先存本机</span></div>

      <h3>扫描袋号 + 库位标识</h3>
      <p class="hint">
        收苗员到货架库位，扫描实物袋的袋号标签与库位标识。提交后系统会明确提示
        <b>这次实际入位已经保存在设备上</b>；在入位信息核销交接给供苗库存之前，不产生可发库存。
        退出页面或会话被系统回收都不会删除这条事实。
      </p>

      <form class="scan-form" @submit.prevent="submitScan">
        <div class="field-row">
          <label class="field">
            <span>批次</span>
            <input v-model="batch" data-testid="scan-batch" placeholder="M22" />
          </label>
          <label class="field">
            <span>袋号（扫描袋标签）</span>
            <input v-model="bagCode" data-testid="scan-bag-code" placeholder="B13" />
          </label>
        </div>
        <label class="field">
          <span>库位标识（扫描库位条码）</span>
          <input v-model="locationCode" data-testid="scan-location-code" placeholder="K-M22-A03-02" />
        </label>
        <label class="field">
          <span>库位名称 / 备注（可选）</span>
          <input v-model="locationLabel" data-testid="scan-location-label" placeholder="A 区 03 架 02 位" />
        </label>
        <div class="field-row">
          <label class="field">
            <span>经手人（收苗员）</span>
            <input v-model="handler" data-testid="scan-handler" />
          </label>
          <label class="field">
            <span>设备标识</span>
            <input v-model="deviceId" data-testid="scan-device" />
          </label>
        </div>

        <div class="scan-actions">
          <button class="btn" type="button" data-testid="scan-demo-fill" @click="fillDemoScan">
            📲 模拟扫码填入 B13 / 库位
          </button>
          <button class="btn primary" type="submit" data-testid="scan-submit" :disabled="busy">
            {{ busy ? '保存中…' : '确认扫描入位并保存在设备' }}
          </button>
        </div>
      </form>

      <p v-if="notice.message" class="notice" :class="notice.tone" data-testid="scan-notice">{{ notice.message }}</p>

      <div v-if="savedPlacement" class="saved-panel" data-testid="placement-saved-panel">
        <div class="saved-title" data-testid="placement-saved-title">✅ 这次实际入位已经保存在设备上</div>
        <p class="saved-sub">该入位事实尚未交给供苗库存；重导清册、退出页面或系统回收会话都不会补造或删除它。</p>
        <dl class="fact-grid">
          <div><dt>入位事实号</dt><dd data-testid="saved-placement-id">{{ savedPlacement.placementId }}</dd></div>
          <div><dt>袋</dt><dd>{{ savedPlacement.batchNo }}/{{ savedPlacement.bagNo }}（扫到 {{ savedPlacement.scannedBagCode }}）</dd></div>
          <div><dt>原库位</dt><dd data-testid="saved-location">{{ savedPlacement.locationCode }}</dd></div>
          <div><dt>经手人</dt><dd data-testid="saved-handler">{{ savedPlacement.handler }}</dd></div>
          <div><dt>发生时间</dt><dd data-testid="saved-time">{{ formatDateTime(savedPlacement.occurredAt) }}</dd></div>
          <div><dt>设备保存时间</dt><dd>{{ formatDateTime(savedPlacement.savedAt) }} · {{ savedPlacement.deviceId }}</dd></div>
        </dl>
        <div class="saved-actions">
          <RouterLink class="btn primary" :data-testid="`saved-continue-receipt-${savedPlacement.bagNo}`" :to="`/bag-receipt/receipts/${savedPlacement.receiptId}`">
            从入圃点收回执接续核销 →
          </RouterLink>
          <RouterLink class="btn" data-testid="scan-exit-page" to="/bag-receipt/import">
            退出本页（去另一页重新导入）
          </RouterLink>
        </div>
      </div>
    </section>

    <aside class="scan-side">
      <section class="panel device-list" data-testid="device-placements-panel">
        <header class="panel-head">
          <h3>本设备已保存、待交接的入位事实</h3>
          <p>重新打开页面后仍在这里，可从库位直接接续核销，不必把袋从架上取下重扫。</p>
        </header>
        <div v-if="!pendingPlacements.length" class="empty-inline">暂无已保存的入位事实。</div>
        <article
          v-for="placement in pendingPlacements"
          :key="placement.placementId"
          class="device-placement"
          :data-testid="`device-placement-${placement.placementId}`"
        >
          <div class="dp-main">
            <strong data-testid="device-placement-bag">{{ placement.batchNo }}/{{ placement.bagNo }}</strong>
            <span>库位 <b data-testid="device-placement-location">{{ placement.locationCode }}</b></span>
            <span>经手 {{ placement.handler }} · {{ formatDateTime(placement.occurredAt) }}</span>
            <small>{{ placement.placementId }} · {{ placement.deviceId }}</small>
          </div>
          <div class="dp-actions">
            <button
              class="btn primary small"
              type="button"
              :data-testid="`location-continue-writeoff-${placement.bagNo}`"
              @click="continueFromLocation(placement)"
            >
              库位接续核销
            </button>
            <RouterLink class="link" :data-testid="`device-placement-receipt-${placement.bagNo}`" :to="`/bag-receipt/receipts/${placement.receiptId}`">
              凭回执核对
            </RouterLink>
          </div>
        </article>
        <p v-if="continueNotice.message" class="notice" :class="continueNotice.tone" data-testid="location-continue-notice">{{ continueNotice.message }}</p>
      </section>

      <section class="panel rule-panel">
        <h3>为什么扫描和导入要分开？</h3>
        <ul>
          <li>清册 / 回执上的 18 粒是<b>预报与文件点收数量</b>，可能与实物、库位不一致。</li>
          <li>库位扫描产生的是<b>独立实际入位事实</b>：带原库位、经手人、发生时间，保存在设备。</li>
          <li>只有入位核销交接后，18 粒才转入<b>一次</b>可发库存；重导不能补造入位依据。</li>
        </ul>
      </section>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useRoute } from 'vue-router'

import { emitBagChanged, withBagLock } from '@/bag-receipt/browser-store'
import { useBagReceipt, formatDateTime } from '@/bag-receipt/use-bag-receipt'
import type { PlacementRecord } from '@/bag-receipt/types'

const route = useRoute()
const { state, runAsync, service } = useBagReceipt()

const queryBatch = typeof route.query.batch === 'string' ? route.query.batch : 'M22'
const queryBag = typeof route.query.bag === 'string' ? route.query.bag : 'B13'

const batch = ref(queryBatch)
const bagCode = ref(queryBag)
const locationCode = ref('')
const locationLabel = ref('')
const handler = ref('收苗员·阿岭')
const deviceId = ref('收苗员手机-01')
const busy = ref(false)
const notice = ref<{ message: string; tone: 'success' | 'warning' | 'error' | 'info' }>({ message: '', tone: 'info' })
const savedPlacement = ref<PlacementRecord | null>(null)
const continueNotice = ref<{ message: string; tone: 'success' | 'warning' | 'error' | 'info' }>({ message: '', tone: 'info' })

const pendingPlacements = computed(() =>
  state.value.placements
    .filter((placement) => placement.status === 'device-saved')
    .sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1)),
)

function fillDemoScan() {
  batch.value = 'M22'
  bagCode.value = 'B13'
  locationCode.value = 'K-M22-A03-02'
  locationLabel.value = 'A 区 03 架 02 位'
  if (!handler.value) handler.value = '收苗员·阿岭'
}

async function submitScan() {
  notice.value = { message: '', tone: 'info' }
  busy.value = true
  const result = await runAsync(() =>
    withBagLock(() =>
      service.savePlacementScan({
        batchNo: batch.value,
        bagNo: bagCode.value,
        scannedBagCode: bagCode.value,
        locationCode: locationCode.value,
        locationLabel: locationLabel.value,
        handler: handler.value,
        deviceId: deviceId.value,
      }),
    ),
  )
  busy.value = false
  if (result.ok && result.data?.placement) {
    savedPlacement.value = result.data.placement as PlacementRecord
    notice.value = { message: result.message, tone: result.duplicated ? 'warning' : 'success' }
  } else {
    notice.value = { message: result.message, tone: result.duplicated ? 'warning' : 'error' }
  }
}

async function continueFromLocation(placement: PlacementRecord) {
  continueNotice.value = { message: '', tone: 'info' }
  const result = await runAsync(() =>
    withBagLock(() =>
      service.submitWriteoff({
        placementId: placement.placementId,
        channel: 'location',
        actor: `${handler.value || '收苗员'}（库位接续）`,
      }),
    ),
  )
  continueNotice.value = {
    message: result.message,
    tone: result.ok ? 'success' : result.duplicated ? 'warning' : 'error',
  }
}

// 退出页面 / 系统回收扫描会话：留痕但保留已保存事实
onUnmounted(() => {
  void withBagLock(() => service.markScanSessionReclaimed({ page: '库位扫描', deviceId: deviceId.value }))
  emitBagChanged()
})
</script>

<style scoped>
.scan-grid { display: grid; grid-template-columns: minmax(0, 480px) minmax(0, 1fr); gap: 18px; align-items: start; }
.phone-card { background: #fff; border: 1px solid var(--border); border-radius: 18px; padding: 18px; box-shadow: 0 18px 44px rgb(16 24 40 / 10%); }
.phone-statusbar { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); border-bottom: 1px solid #eef2f7; padding-bottom: 8px; margin-bottom: 12px; }
.phone-card h3 { margin: 0 0 6px; font-size: 19px; }
.hint { font-size: 12.5px; line-height: 1.75; color: var(--muted); margin: 0 0 14px; }
.scan-form { display: flex; flex-direction: column; gap: 10px; }
.field-row { display: flex; gap: 10px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); flex: 1; }
.field input { border: 1px solid #9eafa4; border-radius: 8px; padding: 10px; font: inherit; font-size: 14px; width: 100%; }
.scan-actions { display: flex; gap: 8px; justify-content: space-between; flex-wrap: wrap; margin-top: 4px; }
.notice { border-radius: 10px; padding: 10px 12px; margin-top: 12px; font-size: 13px; line-height: 1.7; }
.notice.success { background: #e9f6ec; border: 1px solid #9fd3ac; color: #14532d; }
.notice.warning { background: #fdf6e3; border: 1px solid #ecd08a; color: #7c5200; }
.notice.error { background: #fdeceb; border: 1px solid #f0b4ae; color: #9b1c12; }
.saved-panel { margin-top: 14px; border: 2px solid #9fd3ac; background: #f4faf5; border-radius: 14px; padding: 14px 16px; }
.saved-title { font-size: 16px; font-weight: 700; color: #14532d; }
.saved-sub { margin: 6px 0 12px; font-size: 12.5px; color: #3f6212; line-height: 1.7; }
.fact-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); gap: 8px 14px; margin: 0 0 12px; }
.fact-grid dt { font-size: 11.5px; color: var(--muted); }
.fact-grid dd { margin: 2px 0 0; font-size: 13px; font-weight: 600; word-break: break-all; }
.saved-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.btn.small { min-height: 34px; padding: 4px 12px; font-size: 12.5px; }
.scan-side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.panel { background: #fff; border: 1px solid var(--border); border-radius: 12px; padding: 16px 18px; }
.panel-head h3 { margin: 0 0 4px; font-size: 16px; }
.panel-head p { margin: 0 0 10px; color: var(--muted); font-size: 12.5px; line-height: 1.7; }
.empty-inline { color: var(--muted); font-size: 13px; padding: 14px 0; }
.device-placement { display: flex; justify-content: space-between; gap: 12px; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; background: #fcfdfc; flex-wrap: wrap; }
.dp-main { display: flex; flex-direction: column; gap: 3px; font-size: 12.5px; color: #334155; }
.dp-main strong { font-size: 14px; color: #175849; }
.dp-main small { color: var(--muted); }
.dp-actions { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; justify-content: center; }
.rule-panel h3 { margin: 0 0 8px; font-size: 15px; }
.rule-panel ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 7px; font-size: 13px; line-height: 1.7; color: #334155; }
@media (max-width: 980px) { .scan-grid { grid-template-columns: 1fr; } }
</style>
