/**
 * 认证与用户管理：注销 / 当前用户 / 个人统计 / 后台用户列表 / 封禁。
 * 说明：密码登录机制已彻底移除，登录唯一入口为飞书免登（server/routes/feishu.ts）。
 */
import { Router } from 'express'
import db, { mapUser, writeLog } from '../db'
import { clearSessionCookie, requireAdmin, requireAuth } from '../auth'
import {
  currentUser,
  forbidden,
  paging,
  parseBody,
  text,
  zod
} from '../http'

const router = Router()

router.post('/auth/logout', (req, res) => {
  clearSessionCookie(req, res)
  res.json({ ok: true })
})

router.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: currentUser(req) })
})

/** 个人私聊提醒开关：用户可自行关闭，只影响自己 */
router.patch('/users/me/notify', requireAuth, (req, res) => {
  const data = parseBody(
    zod.object({ notifyFeishu: zod.boolean() }),
    req,
    res
  )
  if (!data) return
  const user = currentUser(req)
  db.prepare('UPDATE users SET notify_feishu = ? WHERE id = ?').run(
    data.notifyFeishu ? 1 : 0,
    user.id
  )
  res.json({ ok: true, notifyFeishu: data.notifyFeishu })
})

router.get('/users/me/stats', requireAuth, (req, res) => {
  const user = currentUser(req)
  const itemCount = (db
    .prepare('SELECT COUNT(*) AS c FROM items WHERE publisher_id = ?')
    .get(user.id) as { c: number }).c
  const postCount = (db
    .prepare('SELECT COUNT(*) AS c FROM posts WHERE author_id = ?')
    .get(user.id) as { c: number }).c
  const replyCount = (db
    .prepare('SELECT COUNT(*) AS c FROM replies WHERE author_id = ?')
    .get(user.id) as { c: number }).c
  res.json({ itemCount, postCount, replyCount })
})

/** 企业内人员搜索（发布页选联系人用）：仅返回正常状态且有飞书身份的少量用户 */
router.get('/users/search', requireAuth, (req, res) => {
  const keyword = text(req.query.keyword).trim().toLowerCase()
  const like = `%${keyword}%`
  const rows = db
    .prepare(
      `SELECT nickname, student_id, feishu_open_id FROM users
       WHERE status = 'normal' AND feishu_open_id IS NOT NULL AND feishu_open_id <> ''
         ${keyword ? 'AND (LOWER(nickname) LIKE ? OR LOWER(student_id) LIKE ?)' : ''}
       ORDER BY created_at DESC LIMIT 20`
    )
    .all(...(keyword ? [like, like] : [])) as Record<string, unknown>[]
  res.json({
    users: rows.map((row) => ({
      nickname: String(row.nickname),
      studentId: String(row.student_id),
      openId: String(row.feishu_open_id)
    }))
  })
})

router.get('/users', requireAdmin, (req, res) => {
  const { page, pageSize, offset } = paging(req, 10, 100)
  const role = text(req.query.role)
  const status = text(req.query.status)
  const keyword = text(req.query.keyword).toLowerCase()
  const where: string[] = []
  const params: unknown[] = []
  if (role && role !== 'all') {
    where.push('u.role = ?')
    params.push(role)
  }
  if (status && status !== 'all') {
    where.push('u.status = ?')
    params.push(status)
  }
  if (keyword) {
    where.push(
      '(LOWER(u.nickname) LIKE ? OR LOWER(u.student_id) LIKE ? OR LOWER(u.college) LIKE ?)'
    )
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`)
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (db
    .prepare(`SELECT COUNT(*) AS c FROM users u ${clause}`)
    .get(...params) as { c: number }).c
  const rows = db
    .prepare(
      `SELECT u.*,
        (SELECT COUNT(*) FROM items i WHERE i.publisher_id = u.id) AS item_count,
        (SELECT COUNT(*) FROM posts p WHERE p.author_id = u.id) AS post_count
       FROM users u ${clause}
       ORDER BY u.created_at DESC LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset) as Record<string, unknown>[]

  res.json({
    items: rows.map((row) => ({
      ...mapUser(row),
      itemCount: Number(row.item_count ?? 0),
      postCount: Number(row.post_count ?? 0)
    })),
    total,
    page,
    pageSize
  })
})

router.patch('/users/:id/status', requireAdmin, (req, res) => {
  const data = parseBody(zod.object({ status: zod.enum(['normal', 'banned']) }), req, res)
  if (!data) return
  const target = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(req.params.id) as Record<string, unknown> | undefined
  if (!target) {
    res.status(404).json({ message: '用户不存在' })
    return
  }
  const targetUser = mapUser(target)
  if (targetUser.id === currentUser(req).id || targetUser.role === 'admin') {
    forbidden(res, '不可封禁管理员或当前登录账号')
    return
  }
  db.prepare('UPDATE users SET status = ? WHERE id = ?').run(data.status, targetUser.id)
  writeLog({
    operator: currentUser(req),
    action: data.status === 'banned' ? 'ban-user' : 'unban-user',
    targetType: 'user',
    targetId: targetUser.id,
    detail: `${data.status === 'banned' ? '封禁' : '解封'}用户「${targetUser.nickname}（${targetUser.studentId}）」`
  })
  res.json({ ok: true, status: data.status })
})

export default router
