import { BagReceiptService, BAG_STORAGE_KEY, type KeyValueStorage } from './engine'
import type { BagReceiptState } from './types'

/** 浏览器 localStorage 适配器 */
const localStorageAdapter: KeyValueStorage = {
  getItem(key) {
    try {
      return window.localStorage.getItem(key)
    } catch {
      return null
    }
  },
  setItem(key, value) {
    try {
      window.localStorage.setItem(key, value)
    } catch {
      // 隐私模式 / 配额异常时降级为内存态，本次会话仍可操作
      memoryStorage.set(key, value)
    }
  },
}

const memoryStorage = new Map<string, string>()
export const memoryKv: KeyValueStorage = {
  getItem: (key) => memoryStorage.get(key) ?? null,
  setItem: (key, value) => {
    memoryStorage.set(key, value)
  },
}

/** 全局单例：所有页面 / 标签页共用同一份领域服务与同一个 localStorage 键 */
export const bagService = new BagReceiptService(localStorageAdapter)

export { BAG_STORAGE_KEY }

/** 供多页（门岗 / 供苗 / 回执）之间刷新用的自定义事件名 */
export const BAG_CHANGED_EVENT = 'nursery:bag-receipt-changed'

/** 跨标签页 / 跨页面互斥锁名：所有分袋领域的「读-改-写」临界区都走这把锁 */
export const BAG_LOCK_NAME = 'nursery-marker:bag-receipt-write'

/**
 * 用 Web Locks 在同一浏览器的多个页面 / 标签页之间串行化领域写操作。
 * 锁回调里执行的仍是同步引擎逻辑（localStorage 读-改-写原子完成）；
 * 不支持 Web Locks 的环境（如 Node 验收脚本）退化为当前事件循环内执行。
 */
export function withBagLock<T>(task: () => T): Promise<T> {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined
  const locks = nav?.locks
  if (locks && typeof locks.request === 'function') {
    return locks.request(BAG_LOCK_NAME, async () => task()) as Promise<T>
  }
  return Promise.resolve().then(() => task())
}

export function emitBagChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(BAG_CHANGED_EVENT))
  }
}

export function readBagState(): BagReceiptState {
  return bagService.snapshot()
}

/** 测试 / 重置场景用：直接换掉存储后端（例如内存） */
export function createServiceWithStorage(kv: KeyValueStorage, clock?: () => Date): BagReceiptService {
  return new BagReceiptService(kv, clock)
}
