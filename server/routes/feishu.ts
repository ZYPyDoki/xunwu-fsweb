/**
 * server/routes/feishu.ts
 * 职责：飞书登录的全部端点
 *   GET  /api/feishu/auth/config   前端读取是否启用（公开）
 *   POST /api/feishu/auth/silent   飞书客户端内免登：JSAPI 取 code → 直接换身份
 *   GET  /api/feishu/auth/start    外部浏览器回退：跳转飞书授权页
 *   GET  /api/feishu/auth/callback 收 code → 换身份 → 建号/绑定 → 下发本站会话
 * 说明：会话仍是 HttpOnly Cookie + 服务端 JWT；密码登录已彻底移除，
 *       user_access_token 只在请求内使用，不落库、不下发前端。
 */
import { Router } from 'express'
import crypto from 'node:crypto'
import rateLimit from 'express-rate-limit'
import { z } from 'zod'
import db, { generateId, mapUser, writeLog } from '../db'
import { setSessionCookie, signSession } from '../auth'
import { FEISHU, FEISHU_ENABLED } from '../config'
import {
  buildAuthorizeUrl,
  buildRedirectUri,
  exchangeCode,
  fetchIdentity,
  mockIdentity,
  pickStudentId,
  type FeishuApiError,
  type FeishuIdentity
} from '../feishu'
import { parseBody } from '../http'
import type { User } from '../../src/types'

const router = Router()

const STATE_COOKIE = 'lf_oauth_state'

/** 免登接口限流：30 次 / 15 分钟 / IP */
const silentLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { message: '登录尝试过于频繁，请稍后再试' }
})

/** 只允许站内相对路径回跳，避免开放重定向 */
function safeNext(value: unknown): string {
  const raw = typeof value === 'string' ? value : ''
  if (!raw.startsWith('/') || raw.startsWith('//')) return '/home'
  return raw.slice(0, 200)
}

function failRedirect(res: import('express').Response, message: string): void {
  res.redirect(`/login?feishu_error=${encodeURIComponent(message)}`)
}

/**
 * 飞书错误码 → 面向用户的中文文案。
 * 原始 code/msg/log_id 只写服务端日志，前端仅展示映射后的文案。
 */
function mapFeishuError(error: unknown): { status: number; message: string } {
  const code = (error as FeishuApiError | undefined)?.feishuCode
  switch (code) {
    case 20065:
      return { status: 400, message: '授权码已失效，请重试' }
    case 20066:
    case 20021:
    case 20022:
      return { status: 403, message: '飞书账号状态异常，请联系管理员' }
    case 20069:
      return { status: 403, message: '应用已停用，请联系管理员' }
    case 20010:
      return { status: 403, message: '当前账号无权访问本应用，请联系管理员' }
    default:
      return { status: 502, message: '飞书服务暂不可用，请稍后重试' }
  }
}

/** 登录成功日志：便于运维从日志中获取 open_id 配置 FEISHU_ADMIN_OPEN_IDS */
function logLogin(identity: FeishuIdentity, user: User): void {
  console.log(
    `[feishu] login open_id=${identity.openId} tenant=${identity.tenantKey} role=${user.role}`
  )
}

router.get('/feishu/auth/config', (_req, res) => {
  res.json({
    enabled: FEISHU_ENABLED,
    appId: FEISHU_ENABLED ? FEISHU.appId : '',
    mock: FEISHU.mock
  })
})

/** 飞书客户端内免登：前端 JSSDK 拿到 code 后直接调用，全程无跳转 */
router.post('/feishu/auth/silent', silentLimiter, async (req, res) => {
  if (!FEISHU_ENABLED) {
    res.status(503).json({ message: '飞书登录未启用' })
    return
  }
  const data = parseBody(
    z.object({ code: z.string().min(1, '缺少授权码').max(512) }),
    req,
    res
  )
  if (!data) return

  try {
    // mock 模式：'mock' 为默认假身份，'mock:student' 为第二个假身份（仅供自动化测试）
    const identity =
      FEISHU.mock && (data.code === 'mock' || data.code === 'mock:student')
        ? mockIdentity(data.code === 'mock' ? '' : 'student')
        : await fetchIdentity(await exchangeCode(data.code))

    if (
      FEISHU.allowTenants.length > 0 &&
      !FEISHU.allowTenants.includes(identity.tenantKey)
    ) {
      res.status(403).json({ message: '该飞书账号不属于允许的学校，无法登录' })
      return
    }

    const user = resolveUser(identity)
    if (!user) {
      res.status(403).json({ message: '该账号已被封禁，请联系管理员' })
      return
    }

    setSessionCookie(req, res, signSession(user))
    logLogin(identity, user)
    res.json({ user })
  } catch (error) {
    const { status, message } = mapFeishuError(error)
    if (status === 502) {
      console.error('[feishu] silent 登录失败', error)
    } else {
      const err = error as FeishuApiError
      console.error(
        `[feishu] silent 登录被拒绝 code=${err.feishuCode} msg=${err.message} log_id=${err.logId ?? ''}`
      )
    }
    res.status(status).json({ message })
  }
})

router.get('/feishu/auth/start', (req, res) => {
  if (!FEISHU_ENABLED) {
    failRedirect(res, '飞书登录未启用，请联系管理员')
    return
  }
  const next = safeNext(req.query.next)
  const state = crypto.randomBytes(16).toString('hex')
  const origin = `${req.protocol}://${req.get('host')}`
  const redirectUri = buildRedirectUri(origin)

  // state / 回跳地址放在短期 HttpOnly Cookie 中，回调时比对，防 CSRF
  res.cookie(
    STATE_COOKIE,
    JSON.stringify({ state, next }),
    {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      path: '/',
      maxAge: 10 * 60 * 1000
    }
  )
  res.redirect(buildAuthorizeUrl(redirectUri, state))
})

router.get('/feishu/auth/callback', async (req, res) => {
  if (!FEISHU_ENABLED) {
    failRedirect(res, '飞书登录未启用，请联系管理员')
    return
  }

  if (typeof req.query.error === 'string' && req.query.error) {
    failRedirect(res, '你已取消飞书授权')
    return
  }

  const code = typeof req.query.code === 'string' ? req.query.code : ''
  const state = typeof req.query.state === 'string' ? req.query.state : ''
  const cookieRaw = req.cookies?.[STATE_COOKIE] as string | undefined
  res.clearCookie(STATE_COOKIE, { path: '/' })

  if (!code) {
    failRedirect(res, '飞书未返回授权码，请重试')
    return
  }

  let next = '/home'
  try {
    const saved = JSON.parse(cookieRaw || '{}') as {
      state?: string
      next?: string
    }
    if (!saved.state || saved.state !== state) {
      failRedirect(res, '授权校验失败，请重新登录')
      return
    }
    next = safeNext(saved.next)
  } catch {
    failRedirect(res, '授权校验失败，请重新登录')
    return
  }

  try {
    const origin = `${req.protocol}://${req.get('host')}`
    const redirectUri = buildRedirectUri(origin)
    const identity: FeishuIdentity = FEISHU.mock
      ? mockIdentity()
      : await fetchIdentity(await exchangeCode(code, redirectUri))

    // 租户白名单：不配置则不限制（自建应用本身只对本租户可见）
    if (
      FEISHU.allowTenants.length > 0 &&
      !FEISHU.allowTenants.includes(identity.tenantKey)
    ) {
      failRedirect(res, '该飞书账号不属于允许的学校，无法登录')
      return
    }

    const user = resolveUser(identity)
    if (!user) {
      failRedirect(res, '该账号已被封禁，请联系管理员')
      return
    }

    setSessionCookie(req, res, signSession(user))
    logLogin(identity, user)
    res.redirect(next)
  } catch (error) {
    console.error('[feishu] 登录失败', error)
    failRedirect(res, '飞书登录失败，请稍后重试')
  }
})

/**
 * 飞书身份 → 本站账号：
 * 1) 已绑定过 open_id：直接取
 * 2) 飞书返回了 user_id（通常是学号）且本站有同名账号：自动绑定，无缝接管老账号
 * 3) 都没有：自动建号（学生身份）
 * 之后按 FEISHU_ADMIN_OPEN_IDS 提权（只提不降）。
 * @returns 用户；账号被封禁时返回 null
 */
function resolveUser(identity: FeishuIdentity): User | null {
  let user: User | null = null

  const byOpen = db
    .prepare('SELECT * FROM users WHERE feishu_open_id = ?')
    .get(identity.openId) as Record<string, unknown> | undefined
  if (byOpen) {
    if (String(byOpen.status) === 'banned') return null
    user = mapUser(byOpen)
  } else if (identity.userId) {
    const byStudentId = db
      .prepare('SELECT * FROM users WHERE student_id = ?')
      .get(identity.userId) as Record<string, unknown> | undefined
    if (byStudentId) {
      if (String(byStudentId.status) === 'banned') return null
      if (!byStudentId.feishu_open_id) {
        db.prepare(
          'UPDATE users SET feishu_open_id = ?, feishu_union_id = ?, feishu_tenant_key = ?, avatar = COALESCE(NULLIF(avatar, \'\'), ?) WHERE id = ?'
        ).run(
          identity.openId,
          identity.unionId,
          identity.tenantKey,
          identity.avatarUrl || null,
          String(byStudentId.id)
        )
        const updated = db
          .prepare('SELECT * FROM users WHERE id = ?')
          .get(String(byStudentId.id)) as Record<string, unknown>
        user = mapUser(updated)
      }
    }
  }

  if (!user) {
    const baseId = pickStudentId(identity)
    let studentId = baseId
    const taken = db
      .prepare('SELECT id FROM users WHERE student_id = ?')
      .get(studentId) as { id: string } | undefined
    if (taken) studentId = `${baseId}_${identity.openId.slice(-6)}`

    user = {
      id: generateId('U'),
      studentId,
      nickname: identity.name,
      avatar: identity.avatarUrl || null,
      role: 'student',
      college: '',
      className: '',
      status: 'normal',
      contact: identity.email || '',
      createdAt: Date.now()
    }
    db.prepare(
      `INSERT INTO users (id, student_id, nickname, avatar, role, college, class_name,
                          status, contact, created_at,
                          feishu_open_id, feishu_union_id, feishu_tenant_key)
       VALUES (@id, @studentId, @nickname, @avatar, @role, @college, @className,
               @status, @contact, @createdAt,
               @feishuOpenId, @feishuUnionId, @feishuTenantKey)`
    ).run({
      ...user,
      feishuOpenId: identity.openId,
      feishuUnionId: identity.unionId,
      feishuTenantKey: identity.tenantKey
    })
  }

  // 管理员指定：FEISHU_ADMIN_OPEN_IDS 是唯一权威源——登录时双向同步（在名单提权，不在名单降权）
  const shouldBeAdmin = FEISHU.adminOpenIds.includes(identity.openId)
  if (shouldBeAdmin && user.role !== 'admin') {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id)
    writeLog({
      operator: user,
      action: 'grant-admin',
      targetType: 'user',
      targetId: user.id,
      detail: `飞书管理员身份授予用户「${user.nickname}（${user.studentId}）」`
    })
    user = { ...user, role: 'admin' }
  } else if (!shouldBeAdmin && user.role === 'admin') {
    db.prepare("UPDATE users SET role = 'student' WHERE id = ?").run(user.id)
    writeLog({
      operator: user,
      action: 'revoke-admin',
      targetType: 'user',
      targetId: user.id,
      detail: `用户「${user.nickname}（${user.studentId}）」不在 FEISHU_ADMIN_OPEN_IDS，收回管理员身份`
    })
    user = { ...user, role: 'student' }
  }

  return user
}

export default router
