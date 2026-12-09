/**
 * 校园资讯：公开列表（分页）、详情（阅读量 + 上下篇）、后台增删改与置顶。
 */
import { Router } from 'express'
import db, { generateId, mapNews, writeLog } from '../db'
import { requireAdmin } from '../auth'
import { notifyNewsPublished } from '../notify'
import {
  currentUser,
  findNews,
  paging,
  parseBody,
  text,
  zod
} from '../http'

const router = Router()

function sortedNews(): Record<string, unknown>[] {
  return db
    .prepare('SELECT * FROM news ORDER BY pinned DESC, published_at DESC')
    .all() as Record<string, unknown>[]
}

router.get('/news', (req, res) => {
  const { page, pageSize, offset } = paging(req, 5, 100)
  const tag = text(req.query.tag)
  const keyword = text(req.query.keyword).toLowerCase()
  const where: string[] = []
  const params: unknown[] = []
  if (tag && tag !== 'all') {
    where.push('tag = ?')
    params.push(tag)
  }
  if (keyword) {
    where.push('(LOWER(title) LIKE ? OR LOWER(summary) LIKE ?)')
    params.push(`%${keyword}%`, `%${keyword}%`)
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (db
    .prepare(`SELECT COUNT(*) AS c FROM news ${clause}`)
    .get(...params) as { c: number }).c
  const rows = db
    .prepare(
      `SELECT * FROM news ${clause}
       ORDER BY pinned DESC, published_at DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset) as Record<string, unknown>[]
  res.json({ items: rows.map(mapNews), total, page, pageSize })
})

router.get('/news/:id', (req, res) => {
  const row = findNews(req.params.id)
  if (!row) {
    res.status(404).json({ message: '资讯不存在' })
    return
  }
  db.prepare('UPDATE news SET views = views + 1 WHERE id = ?').run(req.params.id)
  const fresh = findNews(req.params.id) as Record<string, unknown>
  const sorted = sortedNews()
  const index = sorted.findIndex((item) => String(item.id) === req.params.id)
  const prev = index > 0 ? mapNews(sorted[index - 1]) : null
  const next = index >= 0 && index < sorted.length - 1 ? mapNews(sorted[index + 1]) : null
  res.json({ news: mapNews(fresh), prev, next })
})

const newsSchema = zod.object({
  tag: zod.enum(['通知公告', '校园活动', '安全提醒', '失物招领']),
  title: zod.string().trim().min(2).max(40),
  summary: zod.string().trim().min(1, '请输入摘要').max(80, '摘要不超过 80 字'),
  content: zod.string().trim().min(5, '正文不少于 5 字'),
  cover: zod.string().max(2048).nullable().optional(),
  author: zod.string().trim().min(1).max(50),
  pinned: zod.boolean().optional().default(false)
})

router.post('/news', requireAdmin, (req, res) => {
  const data = parseBody(newsSchema, req, res)
  if (!data) return
  const id = generateId('NEWS')
  const now = Date.now()
  db.prepare(`
    INSERT INTO news (id, tag, title, summary, content, cover, author, pinned, views,
                      published_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    data.tag,
    data.title,
    data.summary,
    data.content,
    data.cover ?? null,
    data.author,
    data.pinned ? 1 : 0,
    now,
    now
  )
  writeLog({
    operator: currentUser(req),
    action: 'add-news',
    targetType: 'news',
    targetId: id,
    detail: `发布资讯「${data.title}」`
  })
  const created = mapNews(findNews(id) as Record<string, unknown>)
  notifyNewsPublished(created)
  res.status(201).json(created)
})

router.patch('/news/:id', requireAdmin, (req, res) => {
  const row = findNews(req.params.id)
  if (!row) {
    res.status(404).json({ message: '资讯不存在' })
    return
  }
  const data = parseBody(newsSchema.partial(), req, res)
  if (!data) return
  const fields: string[] = []
  const params: unknown[] = []
  if (data.tag !== undefined) {
    fields.push('tag = ?')
    params.push(data.tag)
  }
  if (data.title !== undefined) {
    fields.push('title = ?')
    params.push(data.title)
  }
  if (data.summary !== undefined) {
    fields.push('summary = ?')
    params.push(data.summary)
  }
  if (data.content !== undefined) {
    fields.push('content = ?')
    params.push(data.content)
  }
  if (data.cover !== undefined) {
    fields.push('cover = ?')
    params.push(data.cover ?? null)
  }
  if (data.author !== undefined) {
    fields.push('author = ?')
    params.push(data.author)
  }
  if (data.pinned !== undefined) {
    fields.push('pinned = ?')
    params.push(data.pinned ? 1 : 0)
  }
  if (fields.length) {
    db.prepare(`UPDATE news SET ${fields.join(', ')} WHERE id = ?`).run(
      ...params,
      req.params.id
    )
  }
  writeLog({
    operator: currentUser(req),
    action: 'update-news',
    targetType: 'news',
    targetId: req.params.id,
    detail: `编辑资讯「${String(data.title ?? row.title)}」`
  })
  res.json(mapNews(findNews(req.params.id) as Record<string, unknown>))
})

router.delete('/news/:id', requireAdmin, (req, res) => {
  const row = findNews(req.params.id)
  if (!row) {
    res.status(404).json({ message: '资讯不存在' })
    return
  }
  db.prepare('DELETE FROM news WHERE id = ?').run(req.params.id)
  writeLog({
    operator: currentUser(req),
    action: 'delete-news',
    targetType: 'news',
    targetId: req.params.id,
    detail: `删除资讯「${String(row.title)}」`
  })
  res.json({ ok: true })
})

router.patch('/news/:id/pin', requireAdmin, (req, res) => {
  const data = parseBody(zod.object({ pinned: zod.boolean() }), req, res)
  if (!data) return
  const row = findNews(req.params.id)
  if (!row) {
    res.status(404).json({ message: '资讯不存在' })
    return
  }
  db.prepare('UPDATE news SET pinned = ? WHERE id = ?').run(
    data.pinned ? 1 : 0,
    req.params.id
  )
  writeLog({
    operator: currentUser(req),
    action: 'pin-news',
    targetType: 'news',
    targetId: req.params.id,
    detail: `${data.pinned ? '置顶' : '取消置顶'}资讯「${String(row.title)}」`
  })
  res.json({ ok: true, pinned: data.pinned })
})

export default router
