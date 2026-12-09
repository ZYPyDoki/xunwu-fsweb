/**
 * src/api/storage.ts
 * 职责：自实现 Pinia 持久化插件 —— store 初始化时从 localStorage 恢复，
 *       state 变化时通过 $subscribe 自动写入；全部存储操作 try/catch 包裹。
 * 用法：在 defineStore 的 options 中声明
 *       persist: { key: 'lf_user', paths: ['currentUser'] }
 *       （支持 boolean、单个对象、对象数组三种形式）
 * 依赖：pinia（PiniaPluginContext）、src/types（PersistOptions）
 */
import type { PiniaPluginContext } from 'pinia'
import type { PersistOptions } from '@/types'

/* 扩展 Pinia 的 store 选项类型，使 defineStore 中可声明 persist */
declare module 'pinia' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  export interface DefineStoreOptionsBase<S, Store> {
    persist?: boolean | PersistOptions | PersistOptions[]
  }
}

/** 从 localStorage 读取并反序列化，失败返回 null */
function readStorage(key: string): unknown {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as unknown) : null
  } catch (error) {
    console.warn(`[pinia-persist] 读取失败 key=${key}`, error)
    return null
  }
}

/** 序列化并写入 localStorage，失败仅告警不抛出 */
function writeStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch (error) {
    // 常见原因：隐私模式禁止写入、超出容量配额、base64 图片过大
    console.warn(`[pinia-persist] 写入失败 key=${key}`, error)
  }
}

/** 按 paths 摘取 state 字段；未指定 paths 时返回整个 state 的浅拷贝 */
function pickPaths(
  state: Record<string, unknown>,
  paths?: string[]
): Record<string, unknown> {
  if (!paths || paths.length === 0) {
    return { ...state }
  }
  return paths.reduce<Record<string, unknown>>((acc, path) => {
    acc[path] = state[path]
    return acc
  }, {})
}

/** 将三种 persist 声明形式统一归一化为数组（入口已保证非 false） */
function normalizePersist(
  persist: true | PersistOptions | PersistOptions[],
  storeId: string
): PersistOptions[] {
  if (persist === true) return [{ key: `lf_${storeId}` }]
  if (Array.isArray(persist)) return persist
  return [persist]
}

/**
 * Pinia 持久化插件
 * 注册方式：const pinia = createPinia(); pinia.use(piniaPersist)
 */
export function piniaPersist(context: PiniaPluginContext): void {
  const { store, options } = context
  const { persist } = options
  if (!persist) return

  const configs = normalizePersist(persist, store.$id)

  configs.forEach((config) => {
    // 1) 初始化恢复：localStorage 有数据则 $patch 回 state
    const saved = readStorage(config.key)
    if (saved && typeof saved === 'object') {
      store.$patch((state) => {
        Object.assign(state, saved)
      })
    }

    // 2) 订阅变更：flush post 确保 DOM 更新后写入，try/catch 在 writeStorage 内部
    store.$subscribe(
      () => {
        const snapshot = pickPaths(
          store.$state as Record<string, unknown>,
          config.paths
        )
        writeStorage(config.key, snapshot)
      },
      { flush: 'post', detached: true }
    )
  })
}
