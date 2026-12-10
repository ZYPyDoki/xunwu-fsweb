/**
 * src/stores/notify.ts
 * 职责：站内通知与订阅 store。
 * 通知只在命中匹配 / 认领进展 / 超期下架时产生（服务端保证），前端不做全量提醒。
 */
import { defineStore } from 'pinia'
import { Message } from '@arco-design/web-vue'
import type { ItemCategory, ItemType, Notification, Subscription } from '@/types'
import { http } from '@/api/http'

export interface SubscriptionInput {
  type: 'all' | ItemType
  category: 'all' | ItemCategory
  keyword: string
  location: string
}

export const useNotifyStore = defineStore('notify', {
  state: () => ({
    notifications: [] as Notification[],
    unread: 0,
    subscriptions: [] as Subscription[],
    maxSubscriptions: 10,
    loaded: false
  }),

  actions: {
    /** 拉取通知列表与未读数 */
    async fetchNotifications(): Promise<void> {
      try {
        const result = await http.get<{ notifications: Notification[]; unread: number }>(
          '/notifications',
          undefined,
          { silent: true }
        )
        this.notifications = result.notifications
        this.unread = result.unread
        this.loaded = true
      } catch {
        // 未登录或网络异常：保持旧值
      }
    },

    /** 只刷新未读数（顶栏角标轮询用） */
    async refreshUnread(): Promise<void> {
      try {
        const result = await http.get<{ notifications: Notification[]; unread: number }>(
          '/notifications',
          undefined,
          { silent: true }
        )
        this.unread = result.unread
      } catch {
        // ignore
      }
    },

    async markRead(id: string): Promise<void> {
      try {
        const result = await http.patch<{ unread: number }>(`/notifications/${id}/read`)
        this.unread = result.unread
        const target = this.notifications.find((item) => item.id === id)
        if (target) target.read = true
      } catch {
        // ignore
      }
    },

    async markAllRead(): Promise<void> {
      try {
        await http.post('/notifications/read-all')
        this.unread = 0
        this.notifications.forEach((item) => {
          item.read = true
        })
      } catch {
        // ignore
      }
    },

    async fetchSubscriptions(): Promise<void> {
      try {
        const result = await http.get<{ subscriptions: Subscription[]; max: number }>(
          '/subscriptions'
        )
        this.subscriptions = result.subscriptions
        this.maxSubscriptions = result.max
      } catch {
        this.subscriptions = []
      }
    },

    async addSubscription(input: SubscriptionInput): Promise<boolean> {
      try {
        const created = await http.post<Subscription>('/subscriptions', input)
        this.subscriptions.unshift(created)
        Message.success('订阅已添加，命中后才会提醒')
        return true
      } catch {
        return false
      }
    },

    async toggleSubscription(id: string, enabled: boolean): Promise<void> {
      try {
        const updated = await http.patch<Subscription>(`/subscriptions/${id}`, { enabled })
        const target = this.subscriptions.find((item) => item.id === id)
        if (target) Object.assign(target, updated)
      } catch {
        // ignore
      }
    },

    async removeSubscription(id: string): Promise<void> {
      try {
        await http.delete(`/subscriptions/${id}`)
        this.subscriptions = this.subscriptions.filter((item) => item.id !== id)
        Message.success('订阅已删除')
      } catch {
        // ignore
      }
    }
  }
})
