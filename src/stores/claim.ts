/**
 * src/stores/claim.ts
 * 职责：认领闭环 store —— 申请、核验、归还归档、撤回，以及我的认领与后台列表。
 * 所有状态流转由服务端裁决，前端只发起动作并刷新结果。
 */
import { defineStore } from 'pinia'
import { Message } from '@arco-design/web-vue'
import type { Claim } from '@/types'
import { http } from '@/api/http'

interface ItemClaims {
  claims: Claim[]
  sensitive: boolean
  secret: string
}

interface AdminClaimPage {
  claims: Claim[]
  total: number
  page: number
  pageSize: number
}

export const useClaimStore = defineStore('claim', {
  state: () => ({
    mine: [] as Claim[],
    unreadHint: 0
  }),

  actions: {
    /** 提交认领申请；成功返回申请对象 */
    async apply(
      itemId: string,
      evidence: string,
      secretAnswer = ''
    ): Promise<Claim | null> {
      try {
        const claim = await http.post<Claim>('/claims', {
          itemId,
          evidence,
          secretAnswer
        })
        Message.success('申请已提交，等待发布者核验')
        return claim
      } catch {
        return null
      }
    },

    async fetchMine(): Promise<Claim[]> {
      try {
        const result = await http.get<{ claims: Claim[] }>('/claims/mine')
        this.mine = result.claims
        return result.claims
      } catch {
        return []
      }
    },

    /** 发布者 / 管理员：某物品的申请列表（含隐藏特征，供核验比对） */
    async fetchForItem(itemId: string): Promise<ItemClaims> {
      try {
        return await http.get<ItemClaims>(`/items/${itemId}/claims`)
      } catch {
        return { claims: [], sensitive: false, secret: '' }
      }
    },

    async review(
      claimId: string,
      action: 'approve' | 'reject',
      note = ''
    ): Promise<boolean> {
      try {
        await http.patch(`/claims/${claimId}/review`, { action, note })
        Message.success(action === 'approve' ? '已通过核验' : '已拒绝该申请')
        return true
      } catch {
        return false
      }
    },

    /** 确认归还并归档 */
    async confirmReturn(claimId: string): Promise<boolean> {
      try {
        await http.post(`/claims/${claimId}/return`)
        Message.success('已确认归还并归档')
        return true
      } catch {
        return false
      }
    },

    async cancel(claimId: string): Promise<boolean> {
      try {
        await http.post(`/claims/${claimId}/cancel`)
        Message.success('已撤回申请')
        return true
      } catch {
        return false
      }
    },

    async fetchAdmin(status = 'all', page = 1, pageSize = 20): Promise<AdminClaimPage> {
      try {
        return await http.get<AdminClaimPage>('/admin/claims', {
          status,
          page,
          pageSize
        })
      } catch {
        return { claims: [], total: 0, page, pageSize }
      }
    }
  }
})
