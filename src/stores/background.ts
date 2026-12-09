/**
 * src/stores/background.ts
 * 职责：全站壁纸背景的状态 —— 是否开启、当前是第几张、下一张。
 *       壁纸列表来自服务端 /api/backdrop（必应每日壁纸，服务端缓存 6 小时），
 *       拉取失败时使用本地兜底清单（public/backdrop/，构建后原样复制到 dist/backdrop/）。
 * 说明：偏好持久化到 localStorage('lf_backdrop')，刷新后保持；列表不持久化。
 */
import { defineStore } from 'pinia'
import { http } from '@/api/http'

/** 本地兜底清单：低饱和风景 */
export const WALLPAPERS = [
  '/backdrop/1.jpg',
  '/backdrop/2.jpg',
  '/backdrop/3.jpg',
  '/backdrop/4.jpg',
  '/backdrop/5.jpg',
  '/backdrop/6.jpg'
]

interface BackgroundState {
  /** 是否显示壁纸背景（关闭后回到纯色页面） */
  enabled: boolean
  /** 当前壁纸下标 */
  index: number
  /** 当前壁纸列表（必应在线图，失败时为本地兜底） */
  list: string[]
}

export const useBackgroundStore = defineStore('background', {
  state: (): BackgroundState => ({
    enabled: true,
    index: 0,
    list: [...WALLPAPERS]
  }),

  actions: {
    /** 拉取必应壁纸列表（静默失败，保留现有列表） */
    async load(): Promise<void> {
      try {
        const result = await http.get<{ images: string[] }>(
          '/backdrop',
          undefined,
          { silent: true }
        )
        if (result.images?.length > 0) this.list = result.images
      } catch {
        // 保留当前列表（本地兜底或上次结果）
      }
    },

    /** 下一张 */
    next(): void {
      this.index = (this.index + 1) % this.list.length
    },

    /** 指定某张（越界自动纠正） */
    setIndex(index: number): void {
      this.index = ((index % this.list.length) + this.list.length) % this.list.length
    },

    toggle(): void {
      this.enabled = !this.enabled
    }
  },

  persist: {
    key: 'lf_backdrop',
    paths: ['enabled', 'index']
  }
})
