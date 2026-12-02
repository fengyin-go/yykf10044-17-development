import { ref } from 'vue'

import { bagService, BAG_CHANGED_EVENT, emitBagChanged } from './browser-store'
import { syncSupplierTodos } from './supplier-sync'
import type { ActionResult, BagReceiptState } from './types'

/**
 * 分袋收种页面共享的响应式状态。
 * 所有写操作都走 run()：调用领域引擎 → 同步供苗记录待办 → 刷新快照 → 广播变更，
 * 保证门岗 / 供苗 / 回执等不同页面（含不同标签页）读到同一份事实。
 */
const state = ref<BagReceiptState>(bagService.snapshot())

let listenersBound = false

function bindCrossPageRefresh(): void {
  if (listenersBound || typeof window === 'undefined') return
  listenersBound = true
  window.addEventListener('storage', (event) => {
    if (event.key === 'nursery-marker:bag-receipt:v1' || event.key === null) {
      state.value = bagService.snapshot()
    }
  })
  window.addEventListener(BAG_CHANGED_EVENT, () => {
    state.value = bagService.snapshot()
  })
}

export function useBagReceipt() {
  bindCrossPageRefresh()
  // 每次进入页面都从 localStorage 读最新快照：另一页 / 另一个标签页的重导、
  // 扫描保存、核销都能在本页立刻接续。
  state.value = bagService.snapshot()

  function refresh(): BagReceiptState {
    state.value = bagService.snapshot()
    return state.value
  }

  /** 执行一个领域动作；无论成败都刷新并广播，成功后顺带同步供苗待办 */
  function run<T extends ActionResult>(action: () => T): T {
    const result = action()
    if (result.ok) {
      try {
        syncSupplierTodos(bagService.snapshot())
      } catch (error) {
        // 供苗待办同步失败不应回滚分袋领域事实
        console.warn('供苗记录待办同步失败', error)
      }
    }
    refresh()
    emitBagChanged()
    return result
  }

  /** 异步版本：动作可先经过 withBagLock 跨页互斥，完成后再同步 / 刷新 / 广播 */
  async function runAsync<T extends ActionResult>(action: () => T | Promise<T>): Promise<T> {
    const result = await action()
    if (result.ok) {
      try {
        syncSupplierTodos(bagService.snapshot())
      } catch (error) {
        console.warn('供苗记录待办同步失败', error)
      }
    }
    refresh()
    emitBagChanged()
    return result
  }

  function resetDemo(): void {
    bagService.resetAll()
    try {
      syncSupplierTodos(bagService.snapshot())
    } catch (error) {
      console.warn(error)
    }
    refresh()
    emitBagChanged()
  }

  return { state, refresh, run, runAsync, resetDemo, service: bagService }
}

/** 轻量的本地提示状态（每个视图自己持有 message） */
export function useNotice() {
  const message = ref('')
  const tone = ref<'info' | 'success' | 'warning' | 'error'>('info')
  function show(text: string, nextTone: 'info' | 'success' | 'warning' | 'error' = 'info') {
    message.value = text
    tone.value = nextTone
  }
  function clear() {
    message.value = ''
  }
  return { message, tone, show, clear }
}

export function formatDateTime(iso?: string): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function formatDate(iso?: string): string {
  return iso ? iso.slice(0, 10) : '—'
}
