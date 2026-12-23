/**
 * 物品（失物 / 招领）：公开检索、详情、发布、编辑、删除、置顶、批量操作。
 * 闭环相关：敏感物品脱敏、超期自动下架、发布后自动匹配、状态流转受认领核验约束。
 */
import { Router } from 'express'
import db, { generateId, writeLog } from '../db'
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
import { matchesOf, removeItemVectors } from '../matching'
import { pushNotification } from '../notify'
import {
  announceItem,
  assertStatusTransition,
  cancelOpenClaims,
  detectSensitive,
  expireAtFromNow,
  runExpiry,
  safeLabel,
  serializeItem
} from '../policy'

const router = Router()

/** 物品下架 / 重新上架撤销申请时通知申请人，闭环留痕 */
function notifyCancelledClaims(
  claims: { id: string; claimantId: string; itemId: string }[],
  content: string,
  label = ''
): void {
  claims.forEach((claim) => {
    pushNotification({
      userId: claim.claimantId,
      type: 'verify',
      title: '认领申请已取消',
      content: label ? `${label} ${content}` : content,
      itemId: claim.itemId,
      dedupeKey: `cancel:${claim.id}`
    })
  })
}

/** 每次物品请求前先做一次超期下架，保证列表与详情即时一致 */
router.use((_req, _res, next) => {
  runExpiry()
  next()
})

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
  // 公开列表只展示进行中与已认领物品；已下架 / 已归档仅后台可见
  if (!includeOffline) where.push("i.status NOT IN ('offline','archived')")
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
  res.json({
    items: rows.map((row) => serializeItem(row, req.user)),
    total,
    page,
    pageSize
  })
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
  const hidden = ['offline', 'archived'].includes(String(row.status))
  const viewer = req.user
  if (hidden && viewer?.id !== String(row.publisher_id) && viewer?.role !== 'admin') {
    res.status(404).json({ message: '物品已下架或已归档' })
    return
  }
  res.json(serializeItem(row, viewer))
})

/** 该物品的自动匹配结果（双方物品均为公开信息） */
router.get('/items/:id/matches', requireAuth, (req, res) => {
  const row = findItem(req.params.id)
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  const list = matchesOf(req.params.id).map((entry) => {
    const other = db
      .prepare(
        `SELECT i.*, u.nickname AS publisher_name,
                u.feishu_open_id AS publisher_open_id,
                cu.nickname AS contact_user_name
         FROM items i
         LEFT JOIN users u ON u.id = i.publisher_id
         LEFT JOIN users cu ON cu.feishu_open_id = i.contact_open_id
         WHERE i.id = ?`
      )
      .get(entry.item.id) as Record<string, unknown>
    return {
      matchId: entry.matchId,
      score: entry.score,
      reasons: entry.reasons,
      sources: entry.sources,
      item: serializeItem(other, req.user)
    }
  })
  res.json({ matches: list })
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
  contactOpenId: zod.string().trim().max(64).default(''),
  sensitive: zod.boolean().optional(),
  secret: zod.string().trim().max(200, '隐藏特征不超过 200 字').default('')
})

/** 企业内联系人必须真实存在（openId 来自 /users/search，防伪造） */
function contactOpenIdExists(openId: string): boolean {
  return Boolean(
    db
      .prepare('SELECT id FROM users WHERE feishu_open_id = ?')
      .get(openId)
  )
}

router.post('/items', requireAuth, async (req, res) => {
  const data = parseBody(itemCreateSchema, req, res)
  if (!data) return
  if (data.contactOpenId && !contactOpenIdExists(data.contactOpenId)) {
    res.status(400).json({ message: '企业内联系人不存在，请重新选择' })
    return
  }
  const id = generateId('LF')
  // 证件类强制敏感；其余按关键词判定，发布者可手动标记
  const sensitive =
    data.sensitive === true ||
    detectSensitive(data.category, data.title, data.description ?? '')
  const secret = data.secret ?? ''
  if (sensitive && secret.length < 2) {
    res.status(400).json({ message: '敏感物品请填写隐藏特征，用于认领核验防冒领' })
    return
  }
  db.prepare(`
    INSERT INTO items (id, type, title, category, description, location, time, image,
                       contact, contact_open_id, status, pinned, publisher_id, claimed_by, created_at,
                       sensitive, secret, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', 0, ?, NULL, ?, ?, ?, ?)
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
    Date.now(),
    sensitive ? 1 : 0,
    secret,
    expireAtFromNow()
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
  // 发布后立即匹配并通知命中方（订阅者 + 被匹配到的物品发布者）
  await announceItem(id)
  res.status(201).json(serializeItem(row, req.user))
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
  contactOpenId: zod.string().trim().max(64).optional(),
  sensitive: zod.boolean().optional(),
  secret: zod.string().trim().max(200, '隐藏特征不超过 200 字').optional()
})

router.patch('/items/:id', requireAuth, async (req, res) => {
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
  // 敏感标记：证件类不可取消；隐藏特征随标记维护
  const nextSensitive =
    data.sensitive !== undefined
      ? data.sensitive || String(row.category) === '证件'
      : Number(row.sensitive) === 1
  if (data.sensitive !== undefined && nextSensitive !== (Number(row.sensitive) === 1)) {
    fields.push('sensitive = ?')
    params.push(nextSensitive ? 1 : 0)
  }
  if (data.secret !== undefined) {
    fields.push('secret = ?')
    params.push(data.secret)
  }
  const nextSecret = data.secret !== undefined ? data.secret : String(row.secret ?? '')
  if (nextSensitive && nextSecret.length < 2) {
    res.status(400).json({ message: '敏感物品请填写隐藏特征，用于认领核验防冒领' })
    return
  }
  if (fields.length === 0) {
    res.json(serializeItem(row, req.user))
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
  // 关键信息变了：重新匹配并通知命中方
  const matchFields = ['type', 'title', 'category', 'description', 'location', 'time']
  if (matchFields.some((key) => data[key as keyof typeof data] !== undefined)) {
    await announceItem(req.params.id)
  }
  res.json(serializeItem(updated, req.user))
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
  db.transaction(() => {
    db.prepare('DELETE FROM items WHERE id = ?').run(req.params.id)
    db.prepare('DELETE FROM claims WHERE item_id = ?').run(req.params.id)
    db.prepare('DELETE FROM matches WHERE item_id = ? OR target_id = ?').run(
      req.params.id,
      req.params.id
    )
    db.prepare('DELETE FROM item_embeddings WHERE item_id = ?').run(req.params.id)
    removeItemVectors(req.params.id)
  })()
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

/**
 * 状态流转：只允许「下架」与「重新上架」。
 * 「已认领」必须走认领核验，「归档」由归还确认自动完成，避免任何人直接把物品标成已找回。
 */
router.patch('/items/:id/status', requireAuth, async (req, res) => {
  const data = parseBody(
    zod.object({
      status: zod.enum(['active', 'offline'])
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
  if (!owner && !isAdmin(req)) {
    forbidden(res)
    return
  }
  const from = String(row.status) as 'active' | 'resolved' | 'offline' | 'archived'
  const check = assertStatusTransition(from, data.status)
  if (!check.ok) {
    res.status(400).json({ message: check.message })
    return
  }

  if (data.status === 'offline') {
    let cancelled: { id: string; claimantId: string; itemId: string }[] = []
    db.transaction(() => {
      db.prepare(
        `UPDATE items SET status = 'offline', offline_reason = 'manual', claimed_by = NULL WHERE id = ?`
      ).run(req.params.id)
      cancelled = cancelOpenClaims(req.params.id, '物品已下架，申请已取消')
      db.prepare('DELETE FROM matches WHERE item_id = ? OR target_id = ?').run(
        req.params.id,
        req.params.id
      )
      removeItemVectors(req.params.id)
    })()
    const label = safeLabel({
      title: String(row.title),
      sensitive: Number(row.sensitive) === 1,
      category: String(row.category) as never
    })
    notifyCancelledClaims(cancelled, '已下架，您的申请已自动取消', label)
  } else {
    // 重新上架：撤销进行中的认领（含已通过待归还），重置有效期，重新参与匹配
    let cancelled: { id: string; claimantId: string; itemId: string }[] = []
    db.transaction(() => {
      db.prepare(
        `UPDATE items SET status = 'active', offline_reason = '', claimed_by = NULL,
                expires_at = ? WHERE id = ?`
      ).run(expireAtFromNow(), req.params.id)
      cancelled = cancelOpenClaims(req.params.id, '物品已重新上架，原认领已撤销')
    })()
    const label = safeLabel({
      title: String(row.title),
      sensitive: Number(row.sensitive) === 1,
      category: String(row.category) as never
    })
    notifyCancelledClaims(cancelled, '已重新上架，原申请已撤销，可重新提交', label)
    await announceItem(req.params.id)
  }

  if (isAdmin(req)) {
    writeLog({
      operator: currentUser(req),
      action: data.status === 'offline' ? 'offline-item' : 'update-item',
      targetType: 'item',
      targetId: req.params.id,
      detail:
        data.status === 'offline'
          ? `下架物品「${String(row.title)}」`
          : `重新上架物品「${String(row.title)}」`
    })
  }
  res.json({ ok: true, status: data.status, claimedBy: null })
})

router.post('/items/batch-status', requireAdmin, async (req, res) => {
  const data = parseBody(
    zod.object({
      ids: zod.array(zod.string()).min(1, '请选择物品').max(1000),
      status: zod.enum(['active', 'offline'])
    }),
    req,
    res
  )
  if (!data) return
  const update =
    data.status === 'offline'
      ? db.prepare(
          `UPDATE items SET status = 'offline', offline_reason = 'manual', claimed_by = NULL WHERE id = ?`
        )
      : db.prepare(
          `UPDATE items SET status = 'active', offline_reason = '', claimed_by = NULL, expires_at = ? WHERE id = ?`
        )
  let cancelled: { id: string; claimantId: string; itemId: string }[] = []
  db.transaction(() => {
    data.ids.forEach((id) => {
      if (data.status === 'offline') {
        update.run(id)
        cancelled = cancelled.concat(
          cancelOpenClaims(id, '物品已下架，申请已取消')
        )
        db.prepare('DELETE FROM matches WHERE item_id = ? OR target_id = ?').run(id, id)
        removeItemVectors(id)
      } else {
        update.run(expireAtFromNow(), id)
        cancelled = cancelled.concat(
          cancelOpenClaims(id, '物品已重新上架，原认领已撤销')
        )
      }
    })
  })()
  notifyCancelledClaims(
    cancelled,
    data.status === 'offline'
      ? '物品已下架，您的申请已自动取消'
      : '物品已重新上架，原申请已撤销，可重新提交'
  )
  // 批量重新上架后同样重新参与匹配，避免批量操作绕过匹配闭环
  if (data.status === 'active') {
    for (const id of data.ids) {
      await announceItem(id)
    }
  }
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
  const removeClaims = db.prepare('DELETE FROM claims WHERE item_id = ?')
  const removeMatches = db.prepare('DELETE FROM matches WHERE item_id = ? OR target_id = ?')
  const removeEmbeddings = db.prepare('DELETE FROM item_embeddings WHERE item_id = ?')
  db.transaction(() =>
    data.ids.forEach((id) => {
      remove.run(id)
      removeClaims.run(id)
      removeMatches.run(id, id)
      removeEmbeddings.run(id)
      removeItemVectors(id)
    })
  )()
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
