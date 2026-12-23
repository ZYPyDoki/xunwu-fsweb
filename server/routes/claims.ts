/**
 * server/routes/claims.ts
 * 职责：认领闭环 —— 申请 → 核验 → 归还归档。
 *   POST   /api/claims              提交认领申请（敏感物品必须回答隐藏特征）
 *   GET    /api/claims/mine         我的认领申请
 *   GET    /api/items/:id/claims    某物品的申请列表（发布者 / 管理员，附隐藏特征供比对）
 *   PATCH  /api/claims/:id/review   核验：通过 / 拒绝（通过即锁定物品并拒绝其他申请）
 *   POST   /api/claims/:id/return   确认归还并归档
 *   POST   /api/claims/:id/cancel   申请人撤回待核验申请
 *   GET    /api/admin/claims        后台认领管理
 * 规则：隐藏特征与申请人回答只对发布者 / 管理员可见，公开侧永不返回。
 */
import { Router } from 'express'
import db, { generateId, mapClaim, writeLog } from '../db'
import { requireAdmin, requireAuth } from '../auth'
import { currentUser, findItem, forbidden, paging, parseBody, zod } from '../http'
import { clearMatches, removeItemVectors } from '../matching'
import { pushNotification } from '../notify'
import { runExpiry, safeLabel } from '../policy'

const router = Router()

/** 认领相关操作前先做超期下架，防止对已超期物品发起/核验认领 */
router.use((_req, _res, next) => {
  runExpiry()
  next()
})

interface ItemRow extends Record<string, unknown> {
  id: string
  title: string
  category: string
  status: string
  publisher_id: string
  sensitive: number
  secret: string
}

function labelOf(row: ItemRow): string {
  return safeLabel({
    title: String(row.title),
    sensitive: Number(row.sensitive) === 1,
    category: row.category as never
  })
}

const claimCreateSchema = zod.object({
  itemId: zod.string().min(1, '缺少物品 ID'),
  evidence: zod
    .string()
    .trim()
    .min(4, '请描述物品特征（至少 4 个字）')
    .max(300, '特征描述不超过 300 字'),
  secretAnswer: zod.string().trim().max(200, '隐藏特征回答不超过 200 字').default('')
})

/* ------------------------------ 申请 ------------------------------ */

router.post('/claims', requireAuth, (req, res) => {
  // 说明：runExpiry 已在此路由中间件执行，超期物品会被置为 offline，下面状态校验会拦截
  const data = parseBody(claimCreateSchema, req, res)
  if (!data) return
  const row = findItem(data.itemId) as ItemRow | undefined
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  const user = currentUser(req)
  if (String(row.status) !== 'active') {
    res.status(400).json({ message: '该物品当前不可认领' })
    return
  }
  if (String(row.publisher_id) === user.id) {
    res.status(400).json({ message: '不能认领自己发布的物品' })
    return
  }
  const sensitive = Number(row.sensitive) === 1
  const secretAnswer = data.secretAnswer ?? ''
  if (sensitive && secretAnswer.length < 2) {
    res.status(400).json({
      message:
        String(row.type) === 'lost'
          ? '该物品为敏感物品，请填写物品上的特殊标记以便发布者核对'
          : '该物品为敏感物品，请填写隐藏特征以便核验'
    })
    return
  }
  const pending = db
    .prepare(`SELECT id FROM claims WHERE item_id = ? AND claimant_id = ? AND status = 'pending'`)
    .get(data.itemId, user.id)
  if (pending) {
    res.status(409).json({ message: '你已提交过认领申请，请等待核验' })
    return
  }

  const id = generateId('CL')
  db.prepare(
    `INSERT INTO claims (id, item_id, claimant_id, evidence, secret_answer, status,
                         reviewer_id, review_note, created_at, reviewed_at, returned_at)
     VALUES (?, ?, ?, ?, ?, 'pending', NULL, '', ?, NULL, NULL)`
  ).run(id, data.itemId, user.id, data.evidence, secretAnswer, Date.now())

  pushNotification({
    userId: String(row.publisher_id),
    type: 'claim',
    title: `${labelOf(row)} 收到认领申请`,
    content: `申请人：${user.nickname}，请核验特征后处理`,
    itemId: data.itemId,
    dedupeKey: `claim:${id}`
  })

  const created = db
    .prepare(
      `SELECT c.*, u.nickname AS claimant_name
       FROM claims c LEFT JOIN users u ON u.id = c.claimant_id WHERE c.id = ?`
    )
    .get(id) as Record<string, unknown>
  res.status(201).json(mapClaim(created))
})

router.get('/claims/mine', requireAuth, (req, res) => {
  const rows = db
    .prepare(
      `SELECT c.*, i.title AS item_title, i.type AS item_type, i.status AS item_status
       FROM claims c LEFT JOIN items i ON i.id = c.item_id
       WHERE c.claimant_id = ? ORDER BY c.created_at DESC LIMIT 100`
    )
    .all(currentUser(req).id) as Record<string, unknown>[]
  res.json({ claims: rows.map(mapClaim) })
})

router.get('/items/:id/claims', requireAuth, (req, res) => {
  const row = findItem(req.params.id) as ItemRow | undefined
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  const user = currentUser(req)
  if (String(row.publisher_id) !== user.id && user.role !== 'admin') {
    forbidden(res, '仅发布者与管理员可查看认领申请')
    return
  }
  const rows = db
    .prepare(
      `SELECT c.*, u.nickname AS claimant_name
       FROM claims c LEFT JOIN users u ON u.id = c.claimant_id
       WHERE c.item_id = ? ORDER BY c.created_at DESC`
    )
    .all(req.params.id) as Record<string, unknown>[]
  res.json({
    claims: rows.map(mapClaim),
    sensitive: Number(row.sensitive) === 1,
    // 隐藏特征只在这里返回，供核验时与申请人回答比对
    secret: String(row.secret ?? '')
  })
})

/* ------------------------------ 核验 ------------------------------ */

const reviewSchema = zod.object({
  action: zod.enum(['approve', 'reject']),
  note: zod.string().trim().max(200, '备注不超过 200 字').default('')
})

router.patch('/claims/:id/review', requireAuth, (req, res) => {
  const data = parseBody(reviewSchema, req, res)
  if (!data) return
  const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined
  if (!claim) {
    res.status(404).json({ message: '认领申请不存在' })
    return
  }
  const row = findItem(String(claim.item_id)) as ItemRow | undefined
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  const user = currentUser(req)
  const isOwner = String(row.publisher_id) === user.id
  if (!isOwner && user.role !== 'admin') {
    forbidden(res, '仅发布者与管理员可核验')
    return
  }
  if (String(claim.status) !== 'pending') {
    res.status(400).json({ message: '该申请已处理' })
    return
  }

  const now = Date.now()
  const itemId = String(claim.item_id)
  const claimantId = String(claim.claimant_id)

  if (data.action === 'approve') {
    if (String(row.status) !== 'active') {
      res.status(400).json({ message: '物品状态已变化，无法通过核验' })
      return
    }
    // 同一物品的其他待核验申请：自动拒绝并通知，避免申请人一直卡在待核验
    const others = db
      .prepare(
        `SELECT id, claimant_id FROM claims
         WHERE item_id = ? AND status = 'pending' AND id <> ?`
      )
      .all(itemId, req.params.id) as { id: string; claimant_id: string }[]
    db.transaction(() => {
      db.prepare(
        `UPDATE claims SET status = 'approved', reviewer_id = ?, review_note = ?, reviewed_at = ?
         WHERE id = ?`
      ).run(user.id, data.note, now, req.params.id)
      db.prepare(
        `UPDATE claims SET status = 'rejected', reviewer_id = ?,
                review_note = '其他申请已通过核验', reviewed_at = ?
         WHERE item_id = ? AND status = 'pending' AND id <> ?`
      ).run(user.id, now, itemId, req.params.id)
      db.prepare(`UPDATE items SET status = 'resolved', claimed_by = ? WHERE id = ?`).run(
        claimantId,
        itemId
      )
      // 已锁定认领，清理匹配关系与向量，不再参与后续匹配
      clearMatches(itemId)
      removeItemVectors(itemId)
    })()

    pushNotification({
      userId: claimantId,
      type: 'verify',
      title: '认领申请已通过核验',
      content: `${labelOf(row)} 请与发布者确认交接，归还后由对方确认归档`,
      itemId,
      dedupeKey: `review:${req.params.id}`
    })
    others.forEach((other) => {
      pushNotification({
        userId: other.claimant_id,
        type: 'verify',
        title: '认领申请已自动取消',
        content: `${labelOf(row)} 已通过其他申请核验，您的申请未能通过`,
        itemId,
        dedupeKey: `review-auto:${other.id}`
      })
    })
    if (user.role === 'admin') {
      writeLog({
        operator: user,
        action: 'approve-claim',
        targetType: 'claim',
        targetId: req.params.id,
        detail: `通过「${String(row.title)}」的认领申请`
      })
    }
    res.json({ ok: true, status: 'approved' })
    return
  }

  db.prepare(
    `UPDATE claims SET status = 'rejected', reviewer_id = ?, review_note = ?, reviewed_at = ?
     WHERE id = ?`
  ).run(user.id, data.note || '特征核验未通过', now, req.params.id)
  pushNotification({
    userId: claimantId,
    type: 'verify',
    title: '认领申请未通过核验',
    content: data.note || '特征核验未通过，如有疑问可联系发布者',
    itemId,
    dedupeKey: `review:${req.params.id}`
  })
  if (user.role === 'admin') {
    writeLog({
      operator: user,
      action: 'reject-claim',
      targetType: 'claim',
      targetId: req.params.id,
      detail: `拒绝「${String(row.title)}」的认领申请`
    })
  }
  res.json({ ok: true, status: 'rejected' })
})

/* --------------------------- 归还归档 --------------------------- */

router.post('/claims/:id/return', requireAuth, (req, res) => {
  const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined
  if (!claim) {
    res.status(404).json({ message: '认领申请不存在' })
    return
  }
  const row = findItem(String(claim.item_id)) as ItemRow | undefined
  if (!row) {
    res.status(404).json({ message: '物品不存在' })
    return
  }
  const user = currentUser(req)
  if (String(row.publisher_id) !== user.id && user.role !== 'admin') {
    forbidden(res, '仅发布者与管理员可确认归还')
    return
  }
  if (String(claim.status) !== 'approved') {
    res.status(400).json({ message: '需先通过核验才能确认归还' })
    return
  }
  if (String(row.status) !== 'resolved') {
    res.status(400).json({ message: '物品当前状态不可确认归还，请检查是否已下架或重新上架' })
    return
  }

  const now = Date.now()
  const itemId = String(claim.item_id)
  db.transaction(() => {
    db.prepare(
      `UPDATE claims SET status = 'returned', returned_at = ?,
              review_note = CASE WHEN review_note = '' THEN '已归还' ELSE review_note END
       WHERE id = ?`
    ).run(now, req.params.id)
    db.prepare(`UPDATE items SET status = 'archived', archived_at = ? WHERE id = ?`).run(now, itemId)
    db.prepare('DELETE FROM matches WHERE item_id = ? OR target_id = ?').run(itemId, itemId)
    removeItemVectors(itemId)
  })()

  pushNotification({
    userId: String(claim.claimant_id),
    type: 'return',
    title: '物品已归还并归档',
    content: `${labelOf(row)} 流程已完成，感谢配合`,
    itemId,
    dedupeKey: `return:${req.params.id}`
  })
  if (user.role === 'admin') {
    writeLog({
      operator: user,
      action: 'return-claim',
      targetType: 'claim',
      targetId: req.params.id,
      detail: `确认「${String(row.title)}」已归还并归档`
    })
  }
  res.json({ ok: true, status: 'returned' })
})

router.post('/claims/:id/cancel', requireAuth, (req, res) => {
  const claim = db.prepare('SELECT * FROM claims WHERE id = ?').get(req.params.id) as
    | Record<string, unknown>
    | undefined
  if (!claim) {
    res.status(404).json({ message: '认领申请不存在' })
    return
  }
  const user = currentUser(req)
  if (String(claim.claimant_id) !== user.id) {
    forbidden(res, '只能撤回自己的申请')
    return
  }
  if (String(claim.status) !== 'pending') {
    res.status(400).json({ message: '仅待核验的申请可撤回' })
    return
  }
  db.prepare(`UPDATE claims SET status = 'cancelled', reviewed_at = ? WHERE id = ?`).run(
    Date.now(),
    req.params.id
  )
  res.json({ ok: true, status: 'cancelled' })
})

/* ------------------------------ 后台 ------------------------------ */

router.get('/admin/claims', requireAdmin, (req, res) => {
  const { page, pageSize, offset } = paging(req, 20, 100)
  const status = typeof req.query.status === 'string' ? req.query.status : ''
  const where = status && status !== 'all' ? 'WHERE c.status = ?' : ''
  const params = status && status !== 'all' ? [status] : []
  const total = (
    db.prepare(`SELECT COUNT(*) AS c FROM claims c ${where}`).get(...params) as { c: number }
  ).c
  const rows = db
    .prepare(
      `SELECT c.*, u.nickname AS claimant_name, i.title AS item_title,
              i.type AS item_type, i.status AS item_status
       FROM claims c
       LEFT JOIN users u ON u.id = c.claimant_id
       LEFT JOIN items i ON i.id = c.item_id
       ${where}
       ORDER BY c.created_at DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset) as Record<string, unknown>[]
  res.json({ claims: rows.map(mapClaim), total, page, pageSize })
})

export default router
