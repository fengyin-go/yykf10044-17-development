<template>
  <div class="import-grid">
    <section class="phone-card" data-testid="bag-import-page">
      <div class="phone-statusbar"><span>📱 手机文件点收</span><span>离线可用 · 本机留存</span></div>

      <h3>导入分袋清册</h3>
      <p class="hint">
        点收人选择手机里的分袋清册文件（CSV / JSON / TXT），先预览解析结果，确认后出具
        <b>入圃点收回执</b>。同一清册重复导入只复用原回执、留痕，不会补造入位依据。
      </p>

      <label
        class="dropzone"
        :class="{ dragging }"
        data-testid="manifest-dropzone"
        @dragover.prevent="dragging = true"
        @dragleave.prevent="dragging = false"
        @drop.prevent="onDrop"
      >
        <input
          ref="fileInput"
          type="file"
          accept=".csv,.json,.txt,text/csv,application/json,text/plain"
          data-testid="manifest-file-input"
          @change="onFileChange"
        />
        <span class="drop-icon">📄</span>
        <strong>{{ draft ? draft.fileName : '点这里选择清册文件，或把文件拖到此处' }}</strong>
        <small>支持表头「批次 / 袋号 / 粒数」、无表头三列与 JSON 数组</small>
      </label>

      <div class="sample-row">
        <button class="btn ghost" type="button" data-testid="load-sample-manifest" @click="loadSample(M22_MANIFEST_CSV, M22_MANIFEST_FILE_NAME)">
          载入规范示例 M22（B12 32 / B13 18）
        </button>
        <button class="btn ghost" type="button" data-testid="load-preview-b14" @click="loadSample(M22_B14_PREVIEW_CSV, M22_B14_PREVIEW_FILE_NAME)">
          载入 B14 仅预览示例
        </button>
      </div>

      <label class="field">
        <span>点收人（导入经手人）</span>
        <input v-model="importer" data-testid="importer-name" placeholder="例如：点收人·阿青" />
      </label>

      <div v-if="parseError" class="notice error" data-testid="parse-error">{{ parseError }}</div>

      <div v-if="preview" class="preview-block" data-testid="manifest-preview">
        <div class="preview-head">
          <h4>清册预览（{{ preview.lines.length }} 袋 / {{ previewTotal }} 粒）</h4>
          <span v-if="previewOnly" class="tag amber" data-testid="preview-only-tag">仅预览 · 未导入</span>
        </div>
        <div class="table-scroll">
          <table class="data-table preview-table">
            <thead>
              <tr><th>批次</th><th>袋号</th><th>粒数</th><th>文件行</th></tr>
            </thead>
            <tbody>
              <tr
                v-for="line in preview.lines"
                :key="`${line.batchNo}-${line.bagNo}-${line.lineNo}`"
                :data-testid="`preview-row-${line.batchNo}-${line.bagNo}`"
              >
                <td>{{ line.batchNo }}</td>
                <td><b>{{ line.bagNo }}</b></td>
                <td :data-testid="`preview-qty-${line.batchNo}-${line.bagNo}`">{{ line.qty }}</td>
                <td>{{ line.lineNo }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <ul v-if="preview.warnings.length" class="warn-list" data-testid="preview-warnings">
          <li v-for="warning in preview.warnings" :key="warning">⚠️ {{ warning }}</li>
        </ul>

        <div class="preview-actions">
          <button class="btn" type="button" data-testid="preview-only-button" @click="markPreviewOnly">
            仅预览，不导入
          </button>
          <button
            class="btn primary"
            type="button"
            data-testid="confirm-import-manifest"
            :disabled="importing || !importer.trim()"
            @click="confirmImport"
          >
            {{ importing ? '导入中…' : '确认导入并出具入圃点收回执' }}
          </button>
        </div>
        <p v-if="!importer.trim()" class="hint error-text">请先填写点收人姓名，回执要带经手来源。</p>
      </div>

      <div v-if="importResult" class="notice" :class="importResult.ok ? (importResult.duplicated ? 'warning' : 'success') : 'error'" data-testid="import-result">
        <p data-testid="import-result-message">{{ importResult.message }}</p>
        <RouterLink
          v-if="importedReceiptId"
          class="btn primary small"
          :data-testid="`link-receipt-${importedReceiptId}`"
          :to="`/bag-receipt/receipts/${importedReceiptId}`"
        >
          查看入圃点收回执 {{ importedReceiptId }} →
        </RouterLink>
      </div>
    </section>

    <aside class="import-side">
      <ReadinessPanel default-batch="M22" default-bag="B13" auto-check />
      <section class="panel flow-note" data-testid="import-flow-note">
        <h3>导入之后发生什么</h3>
        <ol>
          <li>生成<b>入圃点收回执</b>：逐袋写明文件点收数量、经手来源；B12 若另有手录数量，会标出差额并生成复点任务。</li>
          <li>点收结果同步写入左侧「供苗记录」模块的待办（登记编号以 <code>BAG-TODO-</code> 开头）。</li>
          <li>收苗员到库位扫描袋号 + 库位标识，入位事实先保存在手机设备上。</li>
          <li>退出页面 / 系统回收会话不丢事实；从回执、门岗或供苗库存接续核销后，18 粒才进入一次可发库存。</li>
        </ol>
        <RouterLink class="link" data-testid="goto-receipts" to="/bag-receipt/receipts">前往回执列表 →</RouterLink>
      </section>
    </aside>
  </div>
</template>

<script setup lang="ts">
import { computed, ref } from 'vue'

import ReadinessPanel from '@/bag-receipt/ReadinessPanel.vue'
import { withBagLock } from '@/bag-receipt/browser-store'
import { useBagReceipt } from '@/bag-receipt/use-bag-receipt'
import { M22_B14_PREVIEW_CSV, M22_B14_PREVIEW_FILE_NAME, M22_MANIFEST_CSV, M22_MANIFEST_FILE_NAME } from '@/bag-receipt/samples'
import type { ParseResult } from '@/bag-receipt/types'

const { runAsync, service } = useBagReceipt()

const fileInput = ref<HTMLInputElement | null>(null)
const dragging = ref(false)
const importer = ref('点收人·阿青')
const draftText = ref('')
const draft = ref<{ fileName: string } | null>(null)
const preview = ref<(ParseResult & { contentHash: string }) | null>(null)
const previewOnly = ref(false)
const parseError = ref('')
const importing = ref(false)
const importResult = ref<{ ok: boolean; message: string; duplicated?: boolean } | null>(null)
const importedReceiptId = ref('')

const previewTotal = computed(() => (preview.value ? preview.value.lines.reduce((sum, line) => sum + line.qty, 0) : 0))

async function readFile(file: File) {
  parseError.value = ''
  importResult.value = null
  importedReceiptId.value = ''
  try {
    const text = await file.text()
    loadSample(text, file.name)
  } catch (error) {
    parseError.value = error instanceof Error ? error.message : '文件读取失败'
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (file) void readFile(file)
}

function onDrop(event: DragEvent) {
  dragging.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file) void readFile(file)
}

function loadSample(text: string, fileName: string) {
  parseError.value = ''
  previewOnly.value = false
  draftText.value = text
  draft.value = { fileName }
  try {
    // 走与真实文件完全相同的预览解析管线（纯函数，不写领域状态）
    preview.value = service.preview(text, fileName)
  } catch (error) {
    parseError.value = error instanceof Error ? error.message : '清册解析失败'
    preview.value = null
  }
}

function markPreviewOnly() {
  previewOnly.value = true
  importResult.value = null
}

async function confirmImport() {
  if (!preview.value || !draft.value) return
  importing.value = true
  parseError.value = ''
  const result = await runAsync(() =>
    withBagLock(() =>
      service.importManifest({
        text: draftText.value,
        fileName: draft.value!.fileName,
        importer: importer.value,
        page: '手机文件点收',
      }),
    ),
  )
  importing.value = false
  importResult.value = { ok: result.ok, message: result.message, duplicated: result.duplicated }
  const receiptId = result.data?.receiptId
  importedReceiptId.value = typeof receiptId === 'string' ? receiptId : ''
  if (!result.ok) parseError.value = result.message
}
</script>

<style scoped>
.import-grid { display: grid; grid-template-columns: minmax(0, 480px) minmax(0, 1fr); gap: 18px; align-items: start; }
.phone-card {
  background: #fff; border: 1px solid var(--border); border-radius: 18px; padding: 18px;
  box-shadow: 0 18px 44px rgb(16 24 40 / 10%);
}
.phone-statusbar { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); border-bottom: 1px solid #eef2f7; padding-bottom: 8px; margin-bottom: 12px; }
.phone-card h3 { margin: 0 0 6px; font-size: 19px; }
.hint { font-size: 12.5px; line-height: 1.75; color: var(--muted); margin: 0 0 14px; }
.dropzone {
  display: flex; flex-direction: column; align-items: center; gap: 6px; text-align: center;
  border: 2px dashed #9eafa4; border-radius: 14px; padding: 22px 14px; cursor: pointer; background: #f7faf7;
  transition: border-color .15s, background .15s; position: relative;
}
.dropzone.dragging { border-color: #175849; background: #eaf4ec; }
.dropzone input[type='file'] { position: absolute; inset: 0; opacity: 0; cursor: pointer; }
.drop-icon { font-size: 30px; }
.dropzone strong { font-size: 14px; }
.dropzone small { color: var(--muted); font-size: 11.5px; }
.sample-row { display: flex; flex-wrap: wrap; gap: 8px; margin: 10px 0 14px; }
.sample-row .btn { font-size: 12px; min-height: 34px; padding: 4px 10px; }
.field { display: flex; flex-direction: column; gap: 4px; font-size: 12px; color: var(--muted); margin-bottom: 12px; }
.field input { border: 1px solid #9eafa4; border-radius: 8px; padding: 10px; font: inherit; font-size: 14px; }
.preview-block { border: 1px solid var(--border); border-radius: 12px; padding: 12px; margin-top: 6px; background: #fcfdfc; }
.preview-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
.preview-head h4 { margin: 0; font-size: 14.5px; }
.preview-table th, .preview-table td { padding: 7px 9px; font-size: 12.5px; }
.tag { border-radius: 999px; padding: 2px 10px; font-size: 11.5px; }
.tag.amber { background: #fdf0d5; color: #8a5a00; border: 1px solid #ecd08a; }
.warn-list { margin: 8px 0 0; padding-left: 18px; color: #9a6700; font-size: 12px; display: flex; flex-direction: column; gap: 2px; }
.preview-actions { display: flex; gap: 8px; justify-content: flex-end; margin-top: 12px; flex-wrap: wrap; }
.notice { border-radius: 10px; padding: 10px 12px; margin-top: 12px; font-size: 13px; line-height: 1.7; }
.notice p { margin: 0 0 8px; }
.notice.success { background: #e9f6ec; border: 1px solid #9fd3ac; color: #14532d; }
.notice.warning { background: #fdf6e3; border: 1px solid #ecd08a; color: #7c5200; }
.notice.error { background: #fdeceb; border: 1px solid #f0b4ae; color: #9b1c12; }
.btn.small { min-height: 32px; padding: 4px 12px; font-size: 12.5px; display: inline-flex; align-items: center; }
.import-side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
.flow-note ol { margin: 0 0 10px; padding-left: 20px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; line-height: 1.7; color: #334155; }
.flow-note code { background: #eef2f7; padding: 1px 5px; border-radius: 4px; font-size: 12px; }
@media (max-width: 980px) { .import-grid { grid-template-columns: 1fr; } }
</style>
