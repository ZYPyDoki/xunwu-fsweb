/**
 * server/routes/subscriptions.ts
 * 职责：订阅与站内通知。
 *   GET    /api/subscriptions          我的订阅
 *   POST   /api/subscriptions          新建订阅（每人最多 10 条）
 *   PATCH  /api/subscriptions/:id      启停 / 修改订阅
 *   DELETE /api/subscriptions/:id      删除订阅
 *   GET    /api/notifications          我的通知（含未读数）
 *   PATCH  /api/notifications/:id/read 标记已读
 *   POST   /api/notifications/read-all 全部已读
 * 说明：只有命中订阅或匹配的新物品才会产生通知，不做全量提醒。
 */
import { Router } from 'express'
import db, { generateId, mapNotification, mapSubscription } from '../db'
import { requireAuth } from '../auth'
import { currentUser, forbidden, parseBody, zod } from '../http'
import { unreadCount } from '../notify'

const router = Router()

const MAX_SUBSCRIPTIONS = 10

const subSchema = zod.object({
  type: zod.enum(['all', 'lost', 'found']).default('all'),
  category: zod.enum(['all', '证件', '电子', '书籍', '衣物', '钥匙', '其他']).default('all'),
  keyword: zod.string().trim().max(30, '关键词不超过 30 字').default(''),
  location: zod.string().trim().max(30, '地点不超过 30 字').default('')
})

router.get('/subscriptions', requireAuth, (req, res) => {
  const rows = db
    .prepare('SELECT * FROM subscriptions WHERE user_id = ? ORDER BY created_at DESC')
    .all(currentUser(req).id) as Record<string, unknown>[]
  res.json({ subscriptions: rows.map(mapSubscription), max: MAX_SUBSCRIPTIONS })
})

router.post('/subscriptions', requireAuth, (req, res) => {
  const data = parseBody(subSchema, req, res)
  if (!data) return
  const user = currentUser(req)
  const count = (
    db
      .prepare('SELECT COUNT(*) AS c FROM subscriptions WHERE user_id = ?')
      .get(user.id) as { c: number }
  ).c
  if (count >= MAX_SUBSCRIPTIONS) {
    res.status(400).json({ message: `最多订阅 ${MAX_SUBSCRIPTIONS} 条，请先删除不用的订阅` })
    return
  }
  const id = generateId('SB')
  db.prepare(
    `INSERT INTO subscriptions (id, user_id, type, category, keyword, location, enabled, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?)`
  ).run(id, user.id, data.type, data.category, data.keyword, data.location, Date.now())
  const row = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(id) as Record<string, unknown>
  res.status(201).json(mapSubscription(row))
})

const subPatchSchema = zod.object({
  enabled: zod.boolean().optional(),
  type: zod.enum(['all', 'lost', 'found']).optional(),
  category: zod.enum(['all', '证件', '电子', '书籍', '衣物', '钥匙', '其他']).optional(),
  keyword: zod.string().trim().max(30).optional(),
  location: zod.string().trim().max(30).optional()
})

router.patch('/subscriptions/:id', requireAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined
  if (!row) {
    res.status(404).json({ message: '订阅不存在' })
    return
  }
  if (String(row.user_id) !== currentUser(req).id) {
    forbidden(res)
    return
  }
  const data = parseBody(subPatchSchema, req, res)
  if (!data) return
  const fields: string[] = []
  const params: unknown[] = []
  if (data.enabled !== undefined) {
    fields.push('enabled = ?')
    params.push(data.enabled ? 1 : 0)
  }
  if (data.type !== undefined) {
    fields.push('type = ?')
    params.push(data.type)
  }
  if (data.category !== undefined) {
    fields.push('category = ?')
    params.push(data.category)
  }
  if (data.keyword !== undefined) {
    fields.push('keyword = ?')
    params.push(data.keyword)
  }
  if (data.location !== undefined) {
    fields.push('location = ?')
    params.push(data.location)
  }
  if (fields.length > 0) {
    db.prepare(`UPDATE subscriptions SET ${fields.join(', ')} WHERE id = ?`).run(
      ...params,
      req.params.id
    )
  }
  const updated = db
    .prepare('SELECT * FROM subscriptions WHERE id = ?')
    .get(req.params.id) as Record<string, unknown>
  res.json(mapSubscription(updated))
})

router.delete('/subscriptions/:id', requireAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM subscriptions WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined
  if (!row) {
    res.status(404).json({ message: '订阅不存在' })
    return
  }
  if (String(row.user_id) !== currentUser(req).id) {
    forbidden(res)
    return
  }
  db.prepare('DELETE FROM subscriptions WHERE id = ?').run(req.params.id)
  res.json({ ok: true })
})

/* ------------------------------ 通知 ------------------------------ */

router.get('/notifications', requireAuth, (req, res) => {
  const user = currentUser(req)
  const rows = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(user.id) as Record<string, unknown>[]
  res.json({ notifications: rows.map(mapNotification), unread: unreadCount(user.id) })
})

router.patch('/notifications/:id/read', requireAuth, (req, res) => {
  const user = currentUser(req)
  const row = db.prepare('SELECT * FROM notifications WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined
  if (!row) {
    res.status(404).json({ message: '通知不存在' })
    return
  }
  if (String(row.user_id) !== user.id) {
    forbidden(res)
    return
  }
  db.prepare('UPDATE notifications SET read = 1 WHERE id = ?').run(req.params.id)
  res.json({ ok: true, unread: unreadCount(user.id) })
})

router.post('/notifications/read-all', requireAuth, (req, res) => {
  const user = currentUser(req)
  db.prepare('UPDATE notifications SET read = 1 WHERE user_id = ? AND read = 0').run(user.id)
  res.json({ ok: true, unread: 0 })
})

export default router
