/**
 * src/stores/item.ts
 * 职责：物品领域 store —— 分页查询、详情、发布/编辑/删除、置顶、状态流转、批量操作。
 * 所有数据由服务端 SQLite 持久化，store 只缓存当前页，避免前端全量数据。
 */
import { defineStore } from 'pinia'
import { Message } from '@arco-design/web-vue'
import type {
  LostItem,
  ItemType,
  ItemStatus,
  ItemCategory,
  ItemQuery,
  ItemPage
} from '@/types'
import { http } from '@/api/http'

interface ItemState {
  items: LostItem[]
  current: LostItem | null
  total: number
  loading: boolean
}

export const useItemStore = defineStore('item', {
  state: (): ItemState => ({
    items: [],
    current: null,
    total: 0,
    loading: false
  }),

  getters: {
    itemById: (state) => (id: string): LostItem | undefined =>
      state.items.find((item) => item.id === id),
    countByPublisher: (state) => (publisherId: string): number =>
      state.items.filter((item) => item.publisherId === publisherId).length
  },

  actions: {
    async fetchItems(
      query: ItemQuery & { includeOffline?: boolean } = {}
    ): Promise<ItemPage> {
      const {
        type = 'all',
        category = 'all',
        status = 'all',
        keyword = '',
        page = 1,
        pageSize = 10,
        includeOffline = false
      } = query
      this.loading = true
      try {
        const result = await http.get<ItemPage>('/items', {
          type: type === 'all' ? undefined : type,
          category: category === 'all' ? undefined : category,
          status: status === 'all' ? undefined : status,
          keyword: keyword.trim(),
          page,
          pageSize,
          includeOffline: includeOffline ? 1 : undefined
        })
        this.items = result.items
        this.total = result.total
        return result
      } catch {
        return {
          items: this.items,
          total: this.total,
          page,
          pageSize
        }
      } finally {
        this.loading = false
      }
    },

    /** 后台列表：包含已下架数据 */
    fetchAdminItems(
      query: Omit<ItemQuery, 'status'> & { status?: 'all' | ItemStatus } = {}
    ): Promise<ItemPage> {
      return this.fetchItems({ ...query, includeOffline: true })
    },

    async fetchDetail(id: string): Promise<LostItem | null> {
      try {
        const item = await http.get<LostItem>(`/items/${id}`)
        this.current = item
        return item
      } catch {
        this.current = null
        return null
      }
    },

    async add(
      payload: Omit<LostItem, 'id' | 'status' | 'pinned' | 'claimedBy' | 'createdAt'>,
      _publisher?: { id: string }
    ): Promise<LostItem | null> {
      try {
        const created = await http.post<LostItem>('/items', payload)
        this.items.unshift(created)
        Message.success(payload.type === 'lost' ? '寻物启事已发布' : '招领信息已发布')
        return created
      } catch {
        return null
      }
    },

    async update(id: string, patch: Partial<LostItem>): Promise<boolean> {
      try {
        const updated = await http.patch<LostItem>(`/items/${id}`, patch)
        const target = this.items.find((item) => item.id === id)
        if (target) Object.assign(target, updated)
        if (this.current?.id === id) Object.assign(this.current, updated)
        Message.success('物品已更新')
        return true
      } catch {
        return false
      }
    },

    async remove(id: string): Promise<boolean> {
      try {
        await http.delete(`/items/${id}`)
        this.items = this.items.filter((item) => item.id !== id)
        if (this.current?.id === id) this.current = null
        Message.success('物品已删除')
        return true
      } catch {
        return false
      }
    },

    async setPinned(id: string, pinned: boolean): Promise<boolean> {
      try {
        await http.patch(`/items/${id}/pin`, { pinned })
        const target = this.items.find((item) => item.id === id)
        if (target) target.pinned = pinned
        if (this.current?.id === id) this.current.pinned = pinned
        Message.success(pinned ? '已置顶' : '已取消置顶')
        return true
      } catch {
        return false
      }
    },

    async setStatus(
      id: string,
      status: ItemStatus,
      _claimerId?: string
    ): Promise<boolean> {
      try {
        const result = await http.patch<{
          status: ItemStatus
          claimedBy: string | null
        }>(`/items/${id}/status`, { status })
        const apply = (item: LostItem | null | undefined): void => {
          if (!item || item.id !== id) return
          item.status = result.status
          item.claimedBy = result.claimedBy
        }
        apply(this.current)
        apply(this.items.find((item) => item.id === id))
        Message.success(
          status === 'resolved'
            ? '已标记为已找回'
            : status === 'offline'
              ? '已下架'
              : '已重新上架'
        )
        return true
      } catch {
        return false
      }
    },

    async batchRemove(ids: string[]): Promise<boolean> {
      if (ids.length === 0) return true
      try {
        await http.post('/items/batch-delete', { ids })
        const idSet = new Set(ids)
        this.items = this.items.filter((item) => !idSet.has(item.id))
        Message.success(`已删除 ${ids.length} 条物品`)
        return true
      } catch {
        return false
      }
    },

    async batchSetStatus(ids: string[], status: ItemStatus): Promise<boolean> {
      if (ids.length === 0) return true
      try {
        await http.post('/items/batch-status', { ids, status })
        const idSet = new Set(ids)
        this.items.forEach((item) => {
          if (idSet.has(item.id)) item.status = status
        })
        Message.success(`已更新 ${ids.length} 条物品状态`)
        return true
      } catch {
        return false
      }
    }
  }
})

export type { ItemType, ItemStatus, ItemCategory }
