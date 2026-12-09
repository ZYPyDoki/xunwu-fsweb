/**
 * src/stores/forum.ts
 * 职责：帖子分页查询、详情与两层回复树、发帖/编辑/删除/置顶、回复、点赞。
 * 列表只缓存当前页；详情页单独拉取该帖全部回复。
 */
import { defineStore } from 'pinia'
import { Message } from '@arco-design/web-vue'
import type {
  Post,
  Reply,
  ReplyNode,
  PostQuery,
  PostPage,
  Board
} from '@/types'
import { http } from '@/api/http'

interface AdminReplyPage {
  items: Reply[]
  total: number
  page: number
  pageSize: number
}

interface ForumState {
  posts: Post[]
  currentPost: Post | null
  replies: Reply[]
  total: number
  loading: boolean
}

export const useForumStore = defineStore('forum', {
  state: (): ForumState => ({
    posts: [],
    currentPost: null,
    replies: [],
    total: 0,
    loading: false
  }),

  getters: {
    replyCountByPost: (state) => (postId: string): number =>
      state.replies.filter((reply) => reply.postId === postId).length,

    replyTree: (state) => (postId: string): ReplyNode[] => {
      const list = state.replies
        .filter((reply) => reply.postId === postId)
        .sort((a, b) => a.createdAt - b.createdAt)
      const roots = list.filter((reply) => reply.parentId === null)
      return roots.map((root) => ({
        reply: root,
        children: list.filter((reply) => reply.parentId === root.id)
      }))
    }
  },

  actions: {
    async fetchPosts(params: PostQuery = {}): Promise<PostPage> {
      const {
        board = 'all',
        keyword = '',
        sort = 'latest',
        page = 1,
        pageSize = 5
      } = params
      this.loading = true
      try {
        const result = await http.get<PostPage>('/posts', {
          board: board === 'all' ? undefined : board,
          keyword: keyword.trim(),
          sort,
          page,
          pageSize
        })
        this.posts = result.items
        this.total = result.total
        return result
      } catch {
        return { items: this.posts, total: this.total, page, pageSize }
      } finally {
        this.loading = false
      }
    },

    async fetchAdminPosts(page = 1, pageSize = 8): Promise<PostPage> {
      return http.get<PostPage>('/admin/posts', { page, pageSize })
    },

    async fetchAdminReplies(page = 1, pageSize = 10): Promise<AdminReplyPage> {
      return http.get<AdminReplyPage>('/admin/replies', { page, pageSize })
    },

    async fetchPostDetail(id: string): Promise<Post | null> {
      try {
        const result = await http.get<{
          post: Post
          replies: Reply[]
        }>(`/posts/${id}`)
        this.currentPost = result.post
        this.replies = result.replies
        const inList = this.posts.find((post) => post.id === id)
        if (inList) {
          inList.replyCount = result.post.replyCount
          inList.likedBy = result.post.likedBy
        }
        return result.post
      } catch {
        this.currentPost = null
        this.replies = []
        return null
      }
    },

    async addPost(
      payload: {
        board: Board
        title: string
        content: string
        images?: string[]
      },
      _user?: { id: string; name: string }
    ): Promise<Post | null> {
      try {
        const post = await http.post<Post>('/posts', payload)
        this.posts.unshift(post)
        Message.success('发帖成功')
        return post
      } catch {
        return null
      }
    },

    async updatePost(
      id: string,
      patch: Partial<Pick<Post, 'board' | 'title' | 'content' | 'images'>>
    ): Promise<boolean> {
      try {
        const updated = await http.patch<Post>(`/posts/${id}`, patch)
        const target = this.posts.find((post) => post.id === id)
        if (target) Object.assign(target, updated)
        if (this.currentPost?.id === id) Object.assign(this.currentPost, updated)
        Message.success('帖子已更新')
        return true
      } catch {
        return false
      }
    },

    async removePost(id: string): Promise<boolean> {
      try {
        await http.delete(`/posts/${id}`)
        this.posts = this.posts.filter((post) => post.id !== id)
        this.replies = this.replies.filter((reply) => reply.postId !== id)
        if (this.currentPost?.id === id) this.currentPost = null
        Message.success('帖子已删除')
        return true
      } catch {
        return false
      }
    },

    async setPostTop(id: string, pinned: boolean): Promise<boolean> {
      try {
        await http.patch(`/posts/${id}/pin`, { pinned })
        const target = this.posts.find((post) => post.id === id)
        if (target) target.pinned = pinned
        if (this.currentPost?.id === id) this.currentPost.pinned = pinned
        Message.success(pinned ? '已置顶' : '已取消置顶')
        return true
      } catch {
        return false
      }
    },

    async addReply(
      postId: string,
      _user: { id: string; name: string },
      content: string,
      parentId: string | null = null
    ): Promise<Reply | null> {
      try {
        const reply = await http.post<Reply>(`/posts/${postId}/replies`, {
          content: content.trim(),
          parentId
        })
        this.replies.push(reply)
        if (this.currentPost?.id === postId) {
          this.currentPost.replyCount = (this.currentPost.replyCount ?? 0) + 1
        }
        const inList = this.posts.find((post) => post.id === postId)
        if (inList) inList.replyCount = (inList.replyCount ?? 0) + 1
        Message.success(parentId ? '回复成功' : '评论成功')
        return reply
      } catch {
        return null
      }
    },

    async removeReply(id: string): Promise<boolean> {
      try {
        const result = await http.delete<{ deleted: string[] }>(`/replies/${id}`)
        const removed = new Set(result.deleted)
        this.replies = this.replies.filter((reply) => !removed.has(reply.id))
        if (this.currentPost) {
          this.currentPost.replyCount = Math.max(
            0,
            (this.currentPost.replyCount ?? 0) - removed.size
          )
        }
        Message.success('回复已删除')
        return true
      } catch {
        return false
      }
    },

    async togglePostLike(id: string): Promise<void> {
      try {
        const result = await http.post<{
          liked: boolean
          likedBy: string[]
        }>(`/posts/${id}/like`)
        const apply = (post: Post | null | undefined): void => {
          if (post && post.id === id) post.likedBy = result.likedBy
        }
        apply(this.currentPost)
        apply(this.posts.find((post) => post.id === id))
      } catch {
        // 错误已提示
      }
    },

    async toggleReplyLike(id: string): Promise<void> {
      try {
        const result = await http.post<{
          liked: boolean
          likedBy: string[]
        }>(`/replies/${id}/like`)
        const target = this.replies.find((reply) => reply.id === id)
        if (target) target.likedBy = result.likedBy
      } catch {
        // 错误已提示
      }
    }
  }
})
