import { createRouter, createWebHistory } from 'vue-router'

import BagLayout from '@/bag-receipt/BagLayout.vue'
import BagHubView from '@/views/bag-receipt/BagHubView.vue'
import FileImportView from '@/views/bag-receipt/FileImportView.vue'
import GateView from '@/views/bag-receipt/GateView.vue'
import LocationScanView from '@/views/bag-receipt/LocationScanView.vue'
import ReceiptDetailView from '@/views/bag-receipt/ReceiptDetailView.vue'
import ReceiptsView from '@/views/bag-receipt/ReceiptsView.vue'
import SupplyStockView from '@/views/bag-receipt/SupplyStockView.vue'
import Overview from '@/views/Overview.vue'
import WorkbenchView from '@/views/WorkbenchView.vue'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', name: 'overview', component: Overview },
    {
      // 分袋收种文件导入：采种记录的专项延伸模块（手机文件点收 / 回执 / 扫描 / 门岗 / 供苗）
      path: '/bag-receipt',
      component: BagLayout,
      children: [
        { path: '', name: 'bag-hub', component: BagHubView },
        { path: 'import', name: 'bag-import', component: FileImportView },
        { path: 'receipts', name: 'bag-receipts', component: ReceiptsView },
        { path: 'receipts/:receiptId', name: 'bag-receipt-detail', component: ReceiptDetailView },
        { path: 'location', name: 'bag-location', component: LocationScanView },
        { path: 'gate', name: 'bag-gate', component: GateView },
        { path: 'supply', name: 'bag-supply', component: SupplyStockView },
      ],
    },
    { path: '/:moduleKey', name: 'module', component: WorkbenchView, props: true },
  ],
})

export default router
