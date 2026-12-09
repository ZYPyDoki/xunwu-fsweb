/**
 * server/auth.ts
 * 职责：JWT 登录态（HttpOnly Cookie）签发 / 校验 / 注销，以及角色守卫。
 * 安全性：Cookie 不暴露给 JS；SameSite=Lax；HTTPS 下自动 Secure；
 *         每次请求都回查数据库，用户被封禁后旧 Cookie 立即失效。
 */
import jwt from 'jsonwebtoken'
import type { NextFunction, Request, Response } from 'express'
import { JWT_SECRET, SESSION_DAYS, COOKIE_SECURE } from './config'
import db, { mapUser } from './db'
import type { User } from '../src/types'

export const COOKIE_NAME = 'lf_session'

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User
    }
  }
}

interface TokenPayload {
  sub: string
  role: string
}

export function findUserById(id: string): User | null {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined
  return row ? mapUser(row) : null
}

export function signSession(user: User): string {
  return jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET, {
    expiresIn: `${SESSION_DAYS}d`
  })
}

function cookieOptions(req: Request) {
  const secure =
    COOKIE_SECURE === 'true' || (COOKIE_SECURE === 'auto' && req.secure)
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure,
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000
  }
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  res.cookie(COOKIE_NAME, token, cookieOptions(req))
}

export function clearSessionCookie(req: Request, res: Response): void {
  res.clearCookie(COOKIE_NAME, { ...cookieOptions(req), maxAge: undefined })
}

/** 可选登录：有合法 Cookie 就挂载 req.user，无则静默放行 */
export function optionalAuth(req: Request, _res: Response, next: NextFunction): void {
  const token = req.cookies?.[COOKIE_NAME] as string | undefined
  if (!token) return next()
  try {
    const payload = jwt.verify(token, JWT_SECRET) as TokenPayload
    const user = findUserById(payload.sub)
    if (user && user.status === 'normal') req.user = user
  } catch {
    // 过期 / 伪造 Cookie：按未登录处理
  }
  next()
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ message: '请先登录' })
    return
  }
  next()
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ message: '请先登录' })
    return
  }
  if (req.user.role !== 'admin') {
    res.status(403).json({ message: '需要管理员权限' })
    return
  }
  next()
}
