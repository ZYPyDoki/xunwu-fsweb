/**
 * server/http.ts
 * 职责：路由层共用的小工具 —— 分页、参数校验、权限判断、行查询与关联数据组装。
 */
import type { Request, Response } from 'express'
import { z, type ZodType } from 'zod'
import db, { mapPost, mapReply } from './db'
import type { Post, User } from '../src/types'

export function paging(req: Request, defaultSize = 10, maxSize = 100) {
  const page = Math.max(1, Number(req.query.page) || 1)
  const pageSize = Math.min(
    maxSize,
    Math.max(1, Number(req.query.pageSize) || defaultSize)
  )
  return { page, pageSize, offset: (page - 1) * pageSize }
}

export function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function parseBody<T>(schema: ZodType<T>, req: Request, res: Response): T | null {
  const result = schema.safeParse(req.body)
  if (!result.success) {
    res.status(400).json({ message: result.error.issues[0]?.message ?? '参数不合法' })
    return null
  }
  return result.data
}

export function currentUser(req: Request): User {
  return req.user as User
}

export function isAdmin(req: Request): boolean {
  return req.user?.role === 'admin'
}

export function forbidden(res: Response, message = '无权执行此操作'): void {
  res.status(403).json({ message })
}

export function likesMap(
  targetType: 'post' | 'reply',
  ids: string[]
): Map<string, string[]> {
  const map = new Map<string, string[]>()
  if (ids.length === 0) return map
  const placeholders = ids.map(() => '?').join(',')
  const rows = db
    .prepare(
      `SELECT target_id, user_id FROM likes
       WHERE target_type = ? AND target_id IN (${placeholders})`
    )
    .all(targetType, ...ids) as { target_id: string; user_id: string }[]
  rows.forEach((row) => {
    const list = map.get(row.target_id) ?? []
    list.push(row.user_id)
    map.set(row.target_id, list)
  })
  return map
}

export function replyCounts(ids: string[]): Map<string, number> {
  const map = new Map<string, number>()
  if (ids.length === 0) return map
  const placeholders = ids.map(() => '?').join(',')
  const rows = db
    .prepare(
      `SELECT post_id, COUNT(*) AS count FROM replies
       WHERE post_id IN (${placeholders}) GROUP BY post_id`
    )
    .all(...ids) as { post_id: string; count: number }[]
  rows.forEach((row) => map.set(row.post_id, Number(row.count)))
  return map
}

export type PostWithMeta = Post & { replyCount: number }

export function rowsToPosts(rows: Record<string, unknown>[]): PostWithMeta[] {
  const ids = rows.map((row) => String(row.id))
  const likes = likesMap('post', ids)
  const counts = replyCounts(ids)
  return rows.map((row) => ({
    ...mapPost(row, likes.get(String(row.id)) ?? []),
    replyCount: counts.get(String(row.id)) ?? 0
  }))
}

export function findPost(id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM posts WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined
}

export function findItem(id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM items WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined
}

export function findNews(id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM news WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined
}

export function findReply(id: string): Record<string, unknown> | undefined {
  return db.prepare('SELECT * FROM replies WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined
}

/** 帖子详情：帖子 + 扁平回复（含点赞） */
export function postDetail(id: string) {
  const row = findPost(id)
  if (!row) return null
  const likes = likesMap('post', [id]).get(id) ?? []
  const replyRows = db
    .prepare('SELECT * FROM replies WHERE post_id = ? ORDER BY created_at ASC')
    .all(id) as Record<string, unknown>[]
  const replyLikes = likesMap('reply', replyRows.map((item) => String(item.id)))
  return {
    post: { ...mapPost(row, likes), replyCount: replyRows.length },
    replies: replyRows.map((reply) =>
      mapReply(reply, replyLikes.get(String(reply.id)) ?? [])
    )
  }
}

/** 删除帖子及其回复、点赞 */
export function deletePostCascade(id: string): void {
  const replyIds = db
    .prepare('SELECT id FROM replies WHERE post_id = ?')
    .all(id) as { id: string }[]
  const ids = replyIds.map((row) => row.id)
  db.transaction(() => {
    if (ids.length) {
      const placeholders = ids.map(() => '?').join(',')
      db.prepare(
        `DELETE FROM likes WHERE target_type = 'reply' AND target_id IN (${placeholders})`
      ).run(...ids)
    }
    db.prepare("DELETE FROM likes WHERE target_type = 'post' AND target_id = ?").run(id)
    db.prepare('DELETE FROM posts WHERE id = ?').run(id)
  })()
}

/** 点赞 / 取消点赞并返回最新状态 */
export function toggleLike(targetType: 'post' | 'reply', targetId: string, userId: string) {
  const exists = db
    .prepare('SELECT 1 FROM likes WHERE target_type = ? AND target_id = ? AND user_id = ?')
    .get(targetType, targetId, userId)
  if (exists) {
    db.prepare(
      'DELETE FROM likes WHERE target_type = ? AND target_id = ? AND user_id = ?'
    ).run(targetType, targetId, userId)
  } else {
    db.prepare(
      'INSERT INTO likes (target_type, target_id, user_id, created_at) VALUES (?, ?, ?, ?)'
    ).run(targetType, targetId, userId, Date.now())
  }
  const likedBy = (
    db
      .prepare('SELECT user_id FROM likes WHERE target_type = ? AND target_id = ?')
      .all(targetType, targetId) as { user_id: string }[]
  ).map((row) => row.user_id)
  return { liked: !exists, count: likedBy.length, likedBy }
}

/** 递归收集一条回复及其全部楼中楼 */
export function collectReplyTree(rootId: string): string[] {
  const ids = new Set<string>([rootId])
  let changed = true
  while (changed) {
    changed = false
    const rows = db.prepare('SELECT id, parent_id FROM replies').all() as {
      id: string
      parent_id: string | null
    }[]
    for (const row of rows) {
      if (row.parent_id && ids.has(row.parent_id) && !ids.has(row.id)) {
        ids.add(row.id)
        changed = true
      }
    }
  }
  return Array.from(ids)
}

export const zod = z
