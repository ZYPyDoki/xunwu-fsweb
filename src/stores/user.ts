/**
 * src/stores/user.ts
 * 职责：登录态（服务端 HttpOnly Cookie）、后台用户列表、封禁。
 * 说明：currentUser 不再持久化到 localStorage，刷新后通过 /api/auth/me 恢复，
 *       路由守卫会等待 ensureReady() 完成后再判断权限。
 *       登录唯一入口为飞书免登，前端不提供密码登录。
 */
import { defineStore } from 'pinia'
import { Message } from '@arco-design/web-vue'
import type { User, UserRole, UserStatus } from '@/types'
import { http } from '@/api/http'

export interface UserQuery {
  role?: 'all' | UserRole
  status?: 'all' | UserStatus
  keyword?: string
  page?: number
  pageSize?: number
}

export interface UserPage {
  items: User[]
  total: number
  page: number
  pageSize: number
}

export interface MyStats {
  itemCount: number
  postCount: number
  replyCount: number
}

interface UserState {
  currentUser: User | null
  /** 后台用户列表（当前页） */
  users: User[]
  total: number
  ready: boolean
  /** 飞书端内首屏免登进行中：App.vue 据此展示加载页 */
  booting: boolean
  myStats: MyStats
}

let readyPromise: Promise<void> | null = null

export const useUserStore = defineStore('user', {
  state: (): UserState => ({
    currentUser: null,
    users: [],
    total: 0,
    ready: false,
    booting: false,
    myStats: { itemCount: 0, postCount: 0, replyCount: 0 }
  }),

  getters: {
    isLogin: (state): boolean => state.currentUser !== null,
    isAdmin: (state): boolean => state.currentUser?.role === 'admin',
    currentUserId: (state): string => state.currentUser?.id ?? '',
    userById: (state) => (id: string): User | undefined =>
      state.users.find((user) => user.id === id)
  },

  actions: {
    /** 启动时校验服务端登录态；未登录不弹错误 */
    async initAuth(): Promise<void> {
      try {
        const result = await http.get<{ user: User }>('/auth/me', undefined, {
          silent: true
        })
        this.currentUser = result.user
      } catch {
        this.currentUser = null
      }
    },

    /** 守卫调用：同一时刻只发起一次校验 */
    ensureReady(): Promise<void> {
      if (this.ready) return Promise.resolve()
      if (!readyPromise) {
        readyPromise = this.initAuth().finally(() => {
          this.ready = true
          readyPromise = null
        })
      }
      return readyPromise
    },

    /** 免登接口返回用户后写入登录态（登录唯一入口） */
    setUser(user: User): void {
      this.currentUser = user
    },

    async logout(): Promise<void> {
      this.currentUser = null
      this.users = []
      this.total = 0
      try {
        await http.post('/auth/logout')
      } catch {
        // 网络异常也视为已退出本地状态
      }
      Message.success('已退出登录')
    },

    clearSession(): void {
      this.currentUser = null
    },

    async fetchUsers(query: UserQuery = {}): Promise<UserPage> {
      const result = await http.get<UserPage>('/users', {
        role: query.role,
        status: query.status,
        keyword: query.keyword,
        page: query.page,
        pageSize: query.pageSize
      })
      this.users = result.items
      this.total = result.total
      return result
    },

    async setUserStatus(userId: string, status: UserStatus): Promise<boolean> {
      try {
        await http.patch(`/users/${userId}/status`, { status })
        const target = this.users.find((user) => user.id === userId)
        if (target) target.status = status
        if (status === 'banned' && this.currentUser?.id === userId) {
          this.currentUser = null
        }
        Message.success(status === 'banned' ? '已封禁该用户' : '已解封该用户')
        return true
      } catch {
        return false
      }
    },

    /** 切换飞书私聊提醒开关（只影响自己） */
    async setNotifyFeishu(enabled: boolean): Promise<boolean> {
      try {
        await http.patch('/users/me/notify', { notifyFeishu: enabled })
        if (this.currentUser) this.currentUser.notifyFeishu = enabled
        Message.success(enabled ? '已开启飞书私聊提醒' : '已关闭飞书私聊提醒')
        return true
      } catch {
        return false
      }
    },

    async fetchMyStats(): Promise<MyStats> {
      try {
        const result = await http.get<MyStats>('/users/me/stats')
        this.myStats = result
      } catch {
        // 保持旧值
      }
      return this.myStats
    }
  }
})
