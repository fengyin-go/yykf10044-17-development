<template>
  <section class="bag-module" data-testid="bag-receipt-module">
    <header class="bag-hero">
      <div>
        <p class="bag-eyebrow">采种记录 · 分袋收种文件导入</p>
        <h2>分袋收种 · 文件点收与入位核销</h2>
        <p class="bag-lede">
          点收人导入分袋清册 → 出具<b>入圃点收回执</b>（每袋收了多少、哪几袋要重数）→
          供苗待办与差额复点 → 收苗员库位扫描独立入位 → 门岗 / 供苗 / 回执接续核销，
          可发库存一袋只入账一次。清册数量只证明预报与点收，<b>实际入位事实</b>才是发料依据。
        </p>
      </div>
      <div class="bag-hero-actions">
        <RouterLink class="btn primary" data-testid="bag-go-import" to="/bag-receipt/import">
          手机文件点收
        </RouterLink>
        <button class="btn ghost" data-testid="bag-reset-demo" type="button" @click="confirmReset">
          重置演示数据
        </button>
      </div>
    </header>

    <nav class="bag-tabs" aria-label="分袋收种页面">
      <RouterLink
        v-for="tab in tabs"
        :key="tab.to"
        :to="tab.to"
        class="bag-tab"
        :class="{ 'bag-tab-active': isTabActive(tab) }"
        :data-testid="`bag-tab-${tab.testid}`"
      >
        <span class="bag-tab-icon" aria-hidden="true">{{ tab.icon }}</span>
        <span class="bag-tab-text">
          <strong>{{ tab.label }}</strong>
          <small>{{ tab.hint }}</small>
        </span>
        <span v-if="badge(tab.key) > 0" class="bag-tab-badge" :data-testid="`bag-tab-badge-${tab.key}`">{{ badge(tab.key) }}</span>
      </RouterLink>
    </nav>

    <RouterView v-slot="{ Component }">
      <component :is="Component" />
    </RouterView>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

import { useBagReceipt } from '@/bag-receipt/use-bag-receipt'

const { state, resetDemo } = useBagReceipt()
const router = useRouter()
const route = useRoute()

const tabs = [
  { key: 'hub', testid: 'hub', to: '/bag-receipt', icon: '🧭', label: '流程总览', hint: '依据链与审计' },
  { key: 'import', testid: 'import', to: '/bag-receipt/import', icon: '📄', label: '手机文件点收', hint: '导入清册 / 预览' },
  { key: 'receipts', testid: 'receipts', to: '/bag-receipt/receipts', icon: '🧾', label: '入圃点收回执', hint: '逐袋数量与来源' },
  { key: 'location', testid: 'location', to: '/bag-receipt/location', icon: '📷', label: '库位扫描', hint: '袋号 + 库位标识' },
  { key: 'gate', testid: 'gate', to: '/bag-receipt/gate', icon: '🚪', label: '门岗核对', hint: '凭回执核对 / 核销' },
  { key: 'supply', testid: 'supply', to: '/bag-receipt/supply', icon: '📦', label: '供苗库存', hint: '待办 / 复点 / 可发量' },
] as const

function isTabActive(tab: (typeof tabs)[number]): boolean {
  if (tab.key === 'hub') return route.path === '/bag-receipt'
  return route.path === tab.to || route.path.startsWith(`${tab.to}/`)
}

const disputedOpen = computed(
  () => state.value.recountTasks.filter((task) => task.status !== '已复点').length,
)
const pendingPlacement = computed(
  () => state.value.placements.filter((p) => p.status === 'device-saved').length,
)
const stockTotal = computed(() =>
  state.value.stockMovements.reduce((sum, movement) => sum + movement.qty, 0),
)

function badge(key: string): number {
  if (key === 'supply') return disputedOpen.value
  if (key === 'gate' || key === 'location' || key === 'receipts') return pendingPlacement.value
  if (key === 'hub') return stockTotal.value
  return 0
}

function confirmReset() {
  if (window.confirm('确定清空本分袋收种演示数据（清册、回执、手录、复点、入位、库存流水）吗？通用供苗记录里的待办行会保留但可能与新数据不一致。')) {
    resetDemo()
    void router.push('/bag-receipt')
  }
}
</script>

<style scoped>
.bag-module { display: flex; flex-direction: column; gap: 16px; }
.bag-hero {
  display: flex; justify-content: space-between; gap: 20px; align-items: flex-start;
  background: linear-gradient(135deg, #173c32 0%, #254d40 100%);
  color: #eef5ef; border-radius: 14px; padding: 22px 24px;
}
.bag-eyebrow { margin: 0 0 6px; font-size: 12px; letter-spacing: 0.12em; color: #b9d3c4; }
.bag-hero h2 { margin: 0 0 8px; color: #fff; font-size: clamp(22px, 2.6vw, 30px); }
.bag-lede { margin: 0; max-width: 760px; font-size: 13.5px; line-height: 1.8; color: #dce9e0; }
.bag-lede b { color: #ffe3a3; }
.bag-hero-actions { display: flex; flex-direction: column; gap: 8px; flex-shrink: 0; }
.bag-hero-actions .btn { white-space: nowrap; }
.bag-hero-actions .btn.ghost { background: transparent; color: #eef5ef; border-color: #6f9384; }
.bag-tabs { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
.bag-tab {
  position: relative; display: flex; align-items: center; gap: 10px;
  background: #fff; border: 1px solid var(--border); border-radius: 12px;
  padding: 10px 12px; text-decoration: none; color: #192e27; min-height: 56px;
  transition: border-color 0.15s, box-shadow 0.15s, transform 0.15s;
}
.bag-tab:hover { border-color: #708c70; box-shadow: 0 6px 18px rgb(23 60 50 / 10%); transform: translateY(-1px); }
.bag-tab.bag-tab-active { border-color: #175849; box-shadow: inset 0 0 0 1px #175849; background: #f1f7ef; }
.bag-tab-icon { font-size: 20px; }
.bag-tab-text { display: flex; flex-direction: column; min-width: 0; }
.bag-tab-text strong { font-size: 13.5px; }
.bag-tab-text small { color: var(--muted); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.bag-tab-badge {
  margin-left: auto; min-width: 20px; height: 20px; padding: 0 6px; border-radius: 999px;
  background: #b42318; color: #fff; font-size: 12px; line-height: 20px; text-align: center;
}
@media (max-width: 720px) {
  .bag-hero { flex-direction: column; padding: 18px; }
  .bag-hero-actions { flex-direction: row; width: 100%; }
  .bag-hero-actions .btn { flex: 1; }
  .bag-tabs { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
</style>
