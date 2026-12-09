/**
 * 校园论坛：帖子列表 / 详情 / 增删改 / 置顶 / 回复 / 点赞。
 */
import { Router } from 'express'
import db, { generateId, mapPost, mapReply, writeLog } from '../db'
import { requireAdmin, requireAuth } from '../auth'
import { notifyNewPost, notifyNewReply } from '../notify'
import {
  collectReplyTree,
  currentUser,
  deletePostCascade,
  findPost,
  findReply,
  forbidden,
  isAdmin,
  likesMap,
  paging,
  parseBody,
  postDetail,
  rowsToPosts,
  text,
  toggleLike,
  zod
} from '../http'

const router = Router()

router.get('/posts', (req, res) => {
  const { page, pageSize, offset } = paging(req, 5, 100)
  const board = text(req.query.board)
  const keyword = text(req.query.keyword).toLowerCase()
  const sort = text(req.query.sort) === 'hot' ? 'hot' : 'latest'
  const where: string[] = []
  const params: unknown[] = []
  if (board && board !== 'all') {
    where.push('p.board = ?')
    params.push(board)
  }
  if (keyword) {
    where.push('(LOWER(p.title) LIKE ? OR LOWER(p.content) LIKE ?)')
    params.push(`%${keyword}%`, `%${keyword}%`)
  }
  const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
  const total = (db
    .prepare(`SELECT COUNT(*) AS c FROM posts p ${clause}`)
    .get(...params) as { c: number }).c
  const order =
    sort === 'hot'
      ? '(like_count * 2 + reply_count) DESC, p.created_at DESC'
      : 'p.created_at DESC'
  const rows = db
    .prepare(
      `SELECT p.*,
        (SELECT COUNT(*) FROM replies r WHERE r.post_id = p.id) AS reply_count,
        (SELECT COUNT(*) FROM likes l WHERE l.target_type = 'post' AND l.target_id = p.id) AS like_count
       FROM posts p ${clause}
       ORDER BY p.pinned DESC, ${order}
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, offset) as Record<string, unknown>[]
  res.json({ items: rowsToPosts(rows), total, page, pageSize })
})

router.get('/posts/:id', (req, res) => {
  const detail = postDetail(req.params.id)
  if (!detail) {
    res.status(404).json({ message: '帖子不存在' })
    return
  }
  res.json(detail)
})

const postSchema = zod.object({
  board: zod.enum(['综合讨论', '失物求助', '招领反馈', '灌水闲聊']),
  title: zod.string().trim().min(2, '标题长度为 2—50 字').max(50, '标题长度为 2—50 字'),
  content: zod.string().trim().min(5, '正文不少于 5 字').max(2000, '正文不超过 2000 字'),
  images: zod.array(zod.string().max(2048)).max(3, '最多上传 3 张图片').optional()
})

router.post('/posts', requireAuth, (req, res) => {
  const data = parseBody(postSchema, req, res)
  if (!data) return
  const id = generateId('P')
  const now = Date.now()
  const user = currentUser(req)
  db.prepare(`
    INSERT INTO posts (id, board, title, content, images, author_id, author_name,
                       pinned, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    data.board,
    data.title,
    data.content,
    JSON.stringify(data.images ?? []),
    user.id,
    user.nickname,
    now,
    now
  )
  const post = mapPost(findPost(id) as Record<string, unknown>)
  notifyNewPost(post)
  res.status(201).json({ ...post, replyCount: 0 })
})

router.patch('/posts/:id', requireAuth, (req, res) => {
  const row = findPost(req.params.id)
  if (!row) {
    res.status(404).json({ message: '帖子不存在' })
    return
  }
  if (!isAdmin(req) && String(row.author_id) !== currentUser(req).id) {
    forbidden(res)
    return
  }
  const data = parseBody(
    zod.object({
      board: zod.enum(['综合讨论', '失物求助', '招领反馈', '灌水闲聊']).optional(),
      title: zod.string().trim().min(2).max(50).optional(),
      content: zod.string().trim().min(5).max(2000).optional(),
      images: zod.array(zod.string().max(2048)).max(3).optional()
    }),
    req,
    res
  )
  if (!data) return
  const fields: string[] = []
  const params: unknown[] = []
  if (data.board !== undefined) {
    fields.push('board = ?')
    params.push(data.board)
  }
  if (data.title !== undefined) {
    fields.push('title = ?')
    params.push(data.title)
  }
  if (data.content !== undefined) {
    fields.push('content = ?')
    params.push(data.content)
  }
  if (data.images !== undefined) {
    fields.push('images = ?')
    params.push(JSON.stringify(data.images))
  }
  fields.push('updated_at = ?')
  params.push(Date.now())
  db.prepare(`UPDATE posts SET ${fields.join(', ')} WHERE id = ?`).run(
    ...params,
    req.params.id
  )
  const likes = likesMap('post', [req.params.id]).get(req.params.id) ?? []
  res.json(mapPost(findPost(req.params.id) as Record<string, unknown>, likes))
})

router.delete('/posts/:id', requireAuth, (req, res) => {
  const row = findPost(req.params.id)
  if (!row) {
    res.status(404).json({ message: '帖子不存在' })
    return
  }
  if (!isAdmin(req) && String(row.author_id) !== currentUser(req).id) {
    forbidden(res)
    return
  }
  deletePostCascade(req.params.id)
  if (isAdmin(req)) {
    writeLog({
      operator: currentUser(req),
      action: 'delete-post',
      targetType: 'post',
      targetId: req.params.id,
      detail: `删除帖子「${String(row.title)}」`
    })
  }
  res.json({ ok: true })
})

router.patch('/posts/:id/pin', requireAdmin, (req, res) => {
  const data = parseBody(zod.object({ pinned: zod.boolean() }), req, res)
  if (!data) return
  const row = findPost(req.params.id)
  if (!row) {
    res.status(404).json({ message: '帖子不存在' })
    return
  }
  db.prepare('UPDATE posts SET pinned = ? WHERE id = ?').run(
    data.pinned ? 1 : 0,
    req.params.id
  )
  writeLog({
    operator: currentUser(req),
    action: 'pin-post',
    targetType: 'post',
    targetId: req.params.id,
    detail: `${data.pinned ? '置顶' : '取消置顶'}帖子「${String(row.title)}」`
  })
  res.json({ ok: true, pinned: data.pinned })
})

router.post('/posts/:id/replies', requireAuth, (req, res) => {
  const data = parseBody(
    zod.object({
      content: zod.string().trim().min(1, '请输入回复内容').max(500, '回复内容不能超过 500 字'),
      parentId: zod.string().nullable().optional()
    }),
    req,
    res
  )
  if (!data) return
  const post = findPost(req.params.id)
  if (!post) {
    res.status(404).json({ message: '帖子不存在' })
    return
  }
  let parentId: string | null = data.parentId ?? null
  if (parentId) {
    const parent = findReply(parentId)
    if (!parent || String(parent.post_id) !== req.params.id) parentId = null
  }
  const id = generateId('R')
  const now = Date.now()
  const user = currentUser(req)
  db.prepare(`
    INSERT INTO replies (id, post_id, parent_id, author_id, author_name, content, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.params.id, parentId, user.id, user.nickname, data.content, now)
  db.prepare('UPDATE posts SET updated_at = ? WHERE id = ?').run(now, req.params.id)
  const reply = mapReply(findReply(id) as Record<string, unknown>)
  notifyNewReply(reply, String(post.title))
  res.status(201).json(reply)
})

router.delete('/replies/:id', requireAuth, (req, res) => {
  const row = findReply(req.params.id)
  if (!row) {
    res.status(404).json({ message: '回复不存在' })
    return
  }
  if (!isAdmin(req) && String(row.author_id) !== currentUser(req).id) {
    forbidden(res)
    return
  }
  const ids = collectReplyTree(req.params.id)
  db.transaction(() => {
    const placeholders = ids.map(() => '?').join(',')
    db.prepare(
      `DELETE FROM likes WHERE target_type = 'reply' AND target_id IN (${placeholders})`
    ).run(...ids)
    db.prepare(`DELETE FROM replies WHERE id IN (${placeholders})`).run(...ids)
  })()
  if (isAdmin(req)) {
    writeLog({
      operator: currentUser(req),
      action: 'delete-reply',
      targetType: 'reply',
      targetId: req.params.id,
      detail: `删除帖子 ${String(row.post_id)} 下的回复`
    })
  }
  res.json({ ok: true, deleted: ids })
})

router.post('/posts/:id/like', requireAuth, (req, res) => {
  if (!findPost(req.params.id)) {
    res.status(404).json({ message: '帖子不存在' })
    return
  }
  res.json(toggleLike('post', req.params.id, currentUser(req).id))
})

router.post('/replies/:id/like', requireAuth, (req, res) => {
  if (!findReply(req.params.id)) {
    res.status(404).json({ message: '回复不存在' })
    return
  }
  res.json(toggleLike('reply', req.params.id, currentUser(req).id))
})

export default router
