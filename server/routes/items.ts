/**
 * 物品（失物 / 招领）：公开检索、详情、发布、编辑、删除、认领、置顶、批量操作。
 */
import { Router } from 'express'
import db, { generateId, mapItem, writeLog } from '../db'
import { requireAdmin, requireAuth } from '../auth'
import {
  currentUser,
  findItem,
  forbidden,
  isAdmin,
  paging,
  parseBody,
  text,
  zod
} from '../http'

const router = Router()

router.get('/items', (req, res) => {
  const { page, pageSize, offset } = paging(req, 10, 100)
  const type = text(req.query.type)
  const category = text(req.query.category)
  const status = text(req.query.status)
  const keyword = text(req.query.keyword).toLowerCase()
  const includeOffline =
    req.query.includeOffline === '1' || req.query.includeOffline === 'true'

  if (includeOffline && !isAdmin(req)) {
    forbidden(res, '仅管理员可查看已下架物品')
    return
  }

  const where: string[] = []
  const params: unknown[] = []
  if (!includeOffline) where.push("i.status <> 'offline'")
  if (type && type !== 'all') {
    where.push('i.type = ?')
    params.push(type)
  }
  if (category && category !== 'all') {
    where.push('i.category = ?')
    params.push(category)
  }
  if (status && status !== 'all') {
    where.push('i.status = ?')
    params.push(status)
  }
  if (keyword) {
    where.push(
      '(LOWER(i.title) LIKE ? OR LOWER(i.location) LIKE ? OR LOWER(i.description) LIKE ?)'
    )
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`)
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (db
    .prepare(`SELECT COUNT(*) AS c FROM items i ${clause}`)
    .get(...params) as { c: number }).c
  const rows = db
    .prepare(
      `SELECT i.*, u.nickname AS publisher_name,
              u.feishu_open_id AS publisher_open_id,
              cu.nickname AS contact_user_name
       FROM items i
       LEFT JOIN users u ON u.id = i.publisher_id
       LEFT JOIN users cu ON cu.feishu_open_id = i.contact_open_id
       ${clause}
       ORDER BY i.pinned DESC, i.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset) as Record<string, unknown>[]
  res.json({ items: rows.map(mapItem), total, page, pageSize })
})

router.get('/items/:id', (req, res) => {
  const row = db
    .prepare(
      `SELECT i.*, u.nickname AS publisher_name,
              u.feishu_open_id AS publisher_open_id,
              cu.nickname AS contact_user_name
       FROM items i
       LEFT JOIN users u ON u.id = i.publisher_id
       LEFT JOIN users cu ON cu.feishu_open_id = i.contact_open_id
       WHERE i.id = ?`
    )
    .get(req.params.id) as Record<string, unknown> | undefined
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  res.json(mapItem(row))
})

const itemCreateSchema = zod.object({
  type: zod.enum(['lost', 'found']),
  title: zod.string().trim().min(2, '名称需为 2-30 个字').max(30, '名称需为 2-30 个字'),
  category: zod.enum(['证件', '电子', '书籍', '衣物', '钥匙', '其他']),
  description: zod.string().max(200, '描述不超过 200 字').default(''),
  location: zod.string().trim().min(1, '请输入地点').max(50, '地点不超过 50 个字'),
  time: zod.string().min(1, '请选择时间'),
  image: zod.string().max(2048).nullable().optional(),
  contact: zod.string().trim().min(1, '请输入联系方式').max(100),
  contactOpenId: zod.string().trim().max(64).default('')
})

/** 企业内联系人必须真实存在（openId 来自 /users/search，防伪造） */
function contactOpenIdExists(openId: string): boolean {
  return Boolean(
    db
      .prepare('SELECT id FROM users WHERE feishu_open_id = ?')
      .get(openId)
  )
}

router.post('/items', requireAuth, (req, res) => {
  const data = parseBody(itemCreateSchema, req, res)
  if (!data) return
  if (data.contactOpenId && !contactOpenIdExists(data.contactOpenId)) {
    res.status(400).json({ message: '企业内联系人不存在，请重新选择' })
    return
  }
  const id = generateId('LF')
  db.prepare(`
    INSERT INTO items (id, type, title, category, description, location, time, image,
                       contact, contact_open_id, status, pinned, publisher_id, claimed_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, NULL, ?)
  `).run(
    id,
    data.type,
    data.title.trim(),
    data.category,
    (data.description ?? '').trim(),
    data.location.trim(),
    data.time,
    data.image ?? null,
    data.contact.trim(),
    data.contactOpenId,
    currentUser(req).id,
    Date.now()
  )
  const row = db
    .prepare(
      `SELECT i.*, u.nickname AS publisher_name,
              u.feishu_open_id AS publisher_open_id,
              cu.nickname AS contact_user_name
       FROM items i
       LEFT JOIN users u ON u.id = i.publisher_id
       LEFT JOIN users cu ON cu.feishu_open_id = i.contact_open_id WHERE i.id = ?`
    )
    .get(id) as Record<string, unknown>
  res.status(201).json(mapItem(row))
})

const itemUpdateSchema = zod.object({
  type: zod.enum(['lost', 'found']).optional(),
  title: zod.string().trim().min(2).max(30).optional(),
  category: zod.enum(['证件', '电子', '书籍', '衣物', '钥匙', '其他']).optional(),
  description: zod.string().max(200).optional(),
  location: zod.string().trim().min(1).max(50).optional(),
  time: zod.string().optional(),
  image: zod.string().max(2048).nullable().optional(),
  contact: zod.string().trim().min(1).max(100).optional(),
  contactOpenId: zod.string().trim().max(64).optional()
})

router.patch('/items/:id', requireAuth, (req, res) => {
  const row = findItem(req.params.id)
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  if (!isAdmin(req) && String(row.publisher_id) !== currentUser(req).id) {
    forbidden(res)
    return
  }
  const data = parseBody(itemUpdateSchema, req, res)
  if (!data) return
  if (data.contactOpenId && !contactOpenIdExists(data.contactOpenId)) {
    res.status(400).json({ message: '企业内联系人不存在，请重新选择' })
    return
  }
  const fields: string[] = []
  const params: unknown[] = []
  if (data.type !== undefined) {
    fields.push('type = ?')
    params.push(data.type)
  }
  if (data.title !== undefined) {
    fields.push('title = ?')
    params.push(data.title)
  }
  if (data.category !== undefined) {
    fields.push('category = ?')
    params.push(data.category)
  }
  if (data.description !== undefined) {
    fields.push('description = ?')
    params.push(data.description)
  }
  if (data.location !== undefined) {
    fields.push('location = ?')
    params.push(data.location)
  }
  if (data.time !== undefined) {
    fields.push('time = ?')
    params.push(data.time)
  }
  if (data.image !== undefined) {
    fields.push('image = ?')
    params.push(data.image ?? null)
  }
  if (data.contact !== undefined) {
    fields.push('contact = ?')
    params.push(data.contact)
  }
  if (data.contactOpenId !== undefined) {
    fields.push('contact_open_id = ?')
    params.push(data.contactOpenId)
  }
  if (fields.length === 0) {
    res.json(mapItem(row))
    return
  }
  db.prepare(`UPDATE items SET ${fields.join(', ')} WHERE id = ?`).run(...params, req.params.id)
  const updated = db
    .prepare(
      `SELECT i.*, u.nickname AS publisher_name,
              u.feishu_open_id AS publisher_open_id,
              cu.nickname AS contact_user_name
       FROM items i
       LEFT JOIN users u ON u.id = i.publisher_id
       LEFT JOIN users cu ON cu.feishu_open_id = i.contact_open_id WHERE i.id = ?`
    )
    .get(req.params.id) as Record<string, unknown>
  res.json(mapItem(updated))
})

router.delete('/items/:id', requireAuth, (req, res) => {
  const row = findItem(req.params.id)
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  if (!isAdmin(req) && String(row.publisher_id) !== currentUser(req).id) {
    forbidden(res)
    return
  }
  db.prepare('DELETE FROM items WHERE id = ?').run(req.params.id)
  if (isAdmin(req)) {
    writeLog({
      operator: currentUser(req),
      action: 'delete-item',
      targetType: 'item',
      targetId: req.params.id,
      detail: `删除物品「${String(row.title)}」`
    })
  }
  res.json({ ok: true })
})

router.patch('/items/:id/pin', requireAdmin, (req, res) => {
  const data = parseBody(zod.object({ pinned: zod.boolean() }), req, res)
  if (!data) return
  const row = findItem(req.params.id)
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  db.prepare('UPDATE items SET pinned = ? WHERE id = ?').run(
    data.pinned ? 1 : 0,
    req.params.id
  )
  writeLog({
    operator: currentUser(req),
    action: 'pin-item',
    targetType: 'item',
    targetId: req.params.id,
    detail: `${data.pinned ? '置顶' : '取消置顶'}物品「${String(row.title)}」`
  })
  res.json({ ok: true, pinned: data.pinned })
})

router.patch('/items/:id/status', requireAuth, (req, res) => {
  const data = parseBody(
    zod.object({
      status: zod.enum(['active', 'resolved', 'offline']),
      claimedBy: zod.string().optional()
    }),
    req,
    res
  )
  if (!data) return
  const row = findItem(req.params.id)
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  const owner = String(row.publisher_id) === currentUser(req).id
  if (!owner && !isAdmin(req) && data.status !== 'resolved') {
    forbidden(res)
    return
  }
  const claimedBy = data.status === 'resolved' ? currentUser(req).id : null
  db.prepare('UPDATE items SET status = ?, claimed_by = ? WHERE id = ?').run(
    data.status,
    claimedBy,
    req.params.id
  )
  if (isAdmin(req)) {
    writeLog({
      operator: currentUser(req),
      action:
        data.status === 'resolved'
          ? 'resolve-item'
          : data.status === 'offline'
            ? 'offline-item'
            : 'update-item',
      targetType: 'item',
      targetId: req.params.id,
      detail:
        data.status === 'resolved'
          ? `将「${String(row.title)}」标记为已找回`
          : data.status === 'offline'
            ? `下架物品「${String(row.title)}」`
            : `重新上架物品「${String(row.title)}」`
    })
  }
  res.json({ ok: true, status: data.status, claimedBy })
})

router.post('/items/batch-status', requireAdmin, (req, res) => {
  const data = parseBody(
    zod.object({
      ids: zod.array(zod.string()).min(1, '请选择物品').max(1000),
      status: zod.enum(['active', 'resolved', 'offline'])
    }),
    req,
    res
  )
  if (!data) return
  const update = db.prepare('UPDATE items SET status = ?, claimed_by = NULL WHERE id = ?')
  db.transaction(() => data.ids.forEach((id) => update.run(data.status, id)))()
  writeLog({
    operator: currentUser(req),
    action: 'batch-offline-item',
    targetType: 'item',
    targetId: `${data.ids.length}条`,
    detail: `批量修改 ${data.ids.length} 条物品状态为 ${data.status}`
  })
  res.json({ ok: true, updated: data.ids.length })
})

router.post('/items/batch-delete', requireAdmin, (req, res) => {
  const data = parseBody(zod.object({ ids: zod.array(zod.string()).min(1).max(1000) }), req, res)
  if (!data) return
  const remove = db.prepare('DELETE FROM items WHERE id = ?')
  db.transaction(() => data.ids.forEach((id) => remove.run(id)))()
  writeLog({
    operator: currentUser(req),
    action: 'batch-delete-item',
    targetType: 'item',
    targetId: `${data.ids.length}条`,
    detail: `批量删除 ${data.ids.length} 条物品`
  })
  res.json({ ok: true, deleted: data.ids.length })
})

export default router
