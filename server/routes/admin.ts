/**
 * 后台管理：数据总览、审计日志、帖子 / 回复管理列表。
 */
import { Router } from 'express'
import db, { mapLog, mapReply } from '../db'
import { requireAdmin } from '../auth'
import { likesMap, paging, rowsToPosts, text } from '../http'

const router = Router()

router.get('/admin/posts', requireAdmin, (req, res) => {
  const { page, pageSize, offset } = paging(req, 8, 100)
  const total = (db.prepare('SELECT COUNT(*) AS c FROM posts').get() as { c: number }).c
  const rows = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM replies r WHERE r.post_id = p.id) AS reply_count,
        (SELECT COUNT(*) FROM likes l WHERE l.target_type = 'post' AND l.target_id = p.id) AS like_count
       FROM posts p
       ORDER BY p.pinned DESC, p.created_at DESC LIMIT ? OFFSET ?`
    )
    .all(pageSize, offset) as Record<string, unknown>[]
  res.json({ items: rowsToPosts(rows), total, page, pageSize })
})

router.get('/admin/replies', requireAdmin, (req, res) => {
  const { page, pageSize, offset } = paging(req, 10, 100)
  const total = (db.prepare('SELECT COUNT(*) AS c FROM replies').get() as { c: number }).c
  const rows = db
    .prepare(
      `SELECT r.*, p.title AS post_title
       FROM replies r LEFT JOIN posts p ON p.id = r.post_id
       ORDER BY r.created_at DESC LIMIT ? OFFSET ?`
    )
    .all(pageSize, offset) as Record<string, unknown>[]
  const likes = likesMap('reply', rows.map((row) => String(row.id)))
  res.json({
    items: rows.map((row) => ({
      ...mapReply(row, likes.get(String(row.id)) ?? []),
      postTitle: String(row.post_title ?? '（帖子已删除）')
    })),
    total,
    page,
    pageSize
  })
})

router.get('/admin/overview', requireAdmin, (_req, res) => {
  const count = (sql: string): number => (db.prepare(sql).get() as { c: number }).c

  const itemTotal = count('SELECT COUNT(*) AS c FROM items')
  const activeCount = count("SELECT COUNT(*) AS c FROM items WHERE status = 'active'")
  const resolvedCount = count("SELECT COUNT(*) AS c FROM items WHERE status = 'resolved'")
  const offlineCount = count("SELECT COUNT(*) AS c FROM items WHERE status = 'offline'")
  const userTotal = count('SELECT COUNT(*) AS c FROM users')
  const bannedCount = count("SELECT COUNT(*) AS c FROM users WHERE status = 'banned'")
  const newsTotal = count('SELECT COUNT(*) AS c FROM news')
  const postTotal = count('SELECT COUNT(*) AS c FROM posts')
  const replyTotal = count('SELECT COUNT(*) AS c FROM replies')

  const start = new Date()
  start.setHours(0, 0, 0, 0)
  start.setDate(start.getDate() - 6)

  const trend: { date: string; lost: number; found: number }[] = []
  const buckets = new Map<string, { lost: number; found: number }>()
  for (let i = 6; i >= 0; i -= 1) {
    const date = new Date()
    date.setHours(0, 0, 0, 0)
    date.setDate(date.getDate() - i)
    const key = `${date.getMonth() + 1}-${date.getDate()}`
    trend.push({ date: key, lost: 0, found: 0 })
    buckets.set(key, { lost: 0, found: 0 })
  }
  const items = db
    .prepare('SELECT type, created_at FROM items WHERE created_at >= ?')
    .all(start.getTime()) as { type: string; created_at: number }[]
  items.forEach((item) => {
    const date = new Date(item.created_at)
    const key = `${date.getMonth() + 1}-${date.getDate()}`
    const bucket = buckets.get(key)
    if (bucket) bucket[item.type === 'lost' ? 'lost' : 'found'] += 1
  })
  trend.forEach((day) => {
    const bucket = buckets.get(day.date)
    if (bucket) {
      day.lost = bucket.lost
      day.found = bucket.found
    }
  })

  const categories = ['证件', '电子', '书籍', '衣物', '钥匙', '其他']
  const categoryDist = categories
    .map((category) => ({
      category,
      count: count(`SELECT COUNT(*) AS c FROM items WHERE category = '${category}'`)
    }))
    .filter((entry) => entry.count > 0)

  res.json({
    itemTotal,
    activeCount,
    resolvedCount,
    offlineCount,
    userTotal,
    bannedCount,
    newsTotal,
    postTotal,
    replyTotal,
    weeklyTrend: trend,
    categoryDist
  })
})

router.get('/admin/logs', requireAdmin, (req, res) => {
  const { page, pageSize, offset } = paging(req, 10, 1000)
  const action = text(req.query.action)
  const operator = text(req.query.operator).toLowerCase()
  const startTime = req.query.startTime ? Number(req.query.startTime) : undefined
  const endTime = req.query.endTime ? Number(req.query.endTime) : undefined
  const where: string[] = []
  const params: unknown[] = []
  if (action) {
    where.push('action = ?')
    params.push(action)
  }
  if (operator) {
    where.push('(LOWER(operator_name) LIKE ? OR LOWER(operator_id) LIKE ?)')
    params.push(`%${operator}%`, `%${operator}%`)
  }
  if (startTime !== undefined) {
    where.push('created_at >= ?')
    params.push(startTime)
  }
  if (endTime !== undefined) {
    where.push('created_at <= ?')
    params.push(endTime + 86400000 - 1)
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (db
    .prepare(`SELECT COUNT(*) AS c FROM logs ${clause}`)
    .get(...params) as { c: number }).c
  const rows = db
    .prepare(`SELECT * FROM logs ${clause} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(...params, pageSize, offset) as Record<string, unknown>[]
  res.json({ items: rows.map(mapLog), total, page, pageSize })
})

router.get('/admin/actions', requireAdmin, (_req, res) => {
  const rows = db.prepare('SELECT DISTINCT action FROM logs ORDER BY action').all() as {
    action: string
  }[]
  res.json({ actions: rows.map((row) => row.action) })
})

export default router
