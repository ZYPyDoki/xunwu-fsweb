/**
 * src/stores/news.ts
 * 职责：校园资讯分页查询、详情（阅读量 + 上下篇）、后台增删改与置顶。
 * 数据全部来自服务端，列表只缓存当前页。
 */
import { defineStore } from 'pinia'
import { Message } from '@arco-design/web-vue'
import type { News, NewsQuery, NewsPage, NewsTag } from '@/types'
import { http } from '@/api/http'

interface NewsState {
  list: News[]
  current: News | null
  prev: News | null
  next: News | null
  total: number
  loading: boolean
}

export const useNewsStore = defineStore('news', {
  state: (): NewsState => ({
    list: [],
    current: null,
    prev: null,
    next: null,
    total: 0,
    loading: false
  }),

  getters: {
    prevNews: (state): News | null => state.prev,
    nextNews: (state): News | null => state.next,
    allTags(): ('all' | NewsTag)[] {
      return ['all', '通知公告', '校园活动', '安全提醒', '失物招领']
    }
  },

  actions: {
    async fetchList(params: NewsQuery = {}): Promise<NewsPage> {
      const { tag = 'all', keyword = '', page = 1, pageSize = 5 } = params
      this.loading = true
      try {
        const result = await http.get<NewsPage>('/news', {
          tag: tag === 'all' ? undefined : tag,
          keyword: keyword.trim(),
          page,
          pageSize
        })
        this.list = result.items
        this.total = result.total
        return result
      } catch {
        return { items: this.list, total: this.total, page, pageSize }
      } finally {
        this.loading = false
      }
    },

    async fetchDetail(id: string): Promise<News | null> {
      try {
        const result = await http.get<{
          news: News
          prev: News | null
          next: News | null
        }>(`/news/${id}`)
        this.current = result.news
        this.prev = result.prev
        this.next = result.next
        return result.news
      } catch {
        this.current = null
        this.prev = null
        this.next = null
        return null
      }
    },

    async add(
      payload: Pick<News, 'tag' | 'title' | 'summary' | 'content' | 'author'> &
        Partial<Pick<News, 'cover' | 'pinned'>>
    ): Promise<News | null> {
      try {
        const created = await http.post<News>('/news', payload)
        this.list.unshift(created)
        Message.success('资讯发布成功')
        return created
      } catch {
        return null
      }
    },

    async update(
      id: string,
      patch: Partial<Omit<News, 'id' | 'createdAt'>>
    ): Promise<boolean> {
      try {
        const updated = await http.patch<News>(`/news/${id}`, patch)
        const target = this.list.find((item) => item.id === id)
        if (target) Object.assign(target, updated)
        if (this.current?.id === id) Object.assign(this.current, updated)
        Message.success('资讯已更新')
        return true
      } catch {
        return false
      }
    },

    async remove(id: string): Promise<boolean> {
      try {
        await http.delete(`/news/${id}`)
        this.list = this.list.filter((item) => item.id !== id)
        if (this.current?.id === id) this.current = null
        Message.success('资讯已删除')
        return true
      } catch {
        return false
      }
    },

    async setTop(id: string, pinned: boolean): Promise<boolean> {
      try {
        await http.patch(`/news/${id}/pin`, { pinned })
        const target = this.list.find((item) => item.id === id)
        if (target) target.pinned = pinned
        if (this.current?.id === id) this.current.pinned = pinned
        Message.success(pinned ? '已置顶' : '已取消置顶')
        return true
      } catch {
        return false
      }
    }
  }
})
