/**
 * src/stores/admin.ts
 * 职责：后台数据总览、审计日志查询。
 * 审计日志由服务端在管理动作中自动写入，前端不再自行拼日志。
 */
import { defineStore } from 'pinia'
import type { OperationLog } from '@/types'
import { http } from '@/api/http'

export interface TrendPoint {
  date: string
  lost: number
  found: number
}

export interface CategoryPoint {
  category: string
  count: number
}

export interface AdminOverview {
  itemTotal: number
  activeCount: number
  resolvedCount: number
  offlineCount: number
  userTotal: number
  bannedCount: number
  newsTotal: number
  postTotal: number
  replyTotal: number
  weeklyTrend: TrendPoint[]
  categoryDist: CategoryPoint[]
}

export interface LogQuery {
  action?: string
  operator?: string
  startTime?: number
  endTime?: number
  page?: number
  pageSize?: number
}

export interface LogPage {
  items: OperationLog[]
  total: number
  page: number
  pageSize: number
}

interface AdminState {
  overview: AdminOverview | null
  actions: string[]
  loading: boolean
}

export const useAdminStore = defineStore('admin', {
  state: (): AdminState => ({
    overview: null,
    actions: [],
    loading: false
  }),

  getters: {
    actionOptions: (state): string[] => state.actions
  },

  actions: {
    async fetchOverview(): Promise<AdminOverview | null> {
      this.loading = true
      try {
        const result = await http.get<AdminOverview>('/admin/overview')
        this.overview = result
        return result
      } catch {
        return this.overview
      } finally {
        this.loading = false
      }
    },

    async fetchLogs(query: LogQuery = {}): Promise<LogPage> {
      const {
        action = '',
        operator = '',
        startTime,
        endTime,
        page = 1,
        pageSize = 10
      } = query
      return http.get<LogPage>('/admin/logs', {
        action: action || undefined,
        operator: operator.trim() || undefined,
        startTime,
        endTime,
        page,
        pageSize
      })
    },

    async fetchActions(): Promise<string[]> {
      try {
        const result = await http.get<{ actions: string[] }>('/admin/actions')
        this.actions = result.actions
        return result.actions
      } catch {
        return this.actions
      }
    }
  }
})
