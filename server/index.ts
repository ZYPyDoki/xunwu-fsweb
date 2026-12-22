/**
 * server/index.ts
 * 单进程 HTTP 服务：REST API + 上传目录 + 前端静态资源。
 * 部署时 Nginx 仅需反向代理到本进程。
 */
import path from 'node:path'
import fs from 'node:fs'
import express, { type NextFunction, type Request, type Response } from 'express'
import cookieParser from 'cookie-parser'
import compression from 'compression'
import helmet from 'helmet'
import multer from 'multer'
import { ZodError } from 'zod'

import { PORT, HOST, DIST_DIR, UPLOAD_DIR } from './config'
import db from './db'
import { optionalAuth, requireAuth } from './auth'
import usersRoutes from './routes/users'
import itemsRoutes from './routes/items'
import newsRoutes from './routes/news'
import forumRoutes from './routes/forum'
import adminRoutes from './routes/admin'
import miscRoutes from './routes/misc'
import feishuRoutes from './routes/feishu'
import claimsRoutes from './routes/claims'
import subscriptionsRoutes from './routes/subscriptions'
import { startJobs } from './jobs'
import { preloadMatchingEngine } from './matching'

const app = express()
app.set('trust proxy', 1)
app.disable('x-powered-by')

app.use(
  helmet({
    contentSecurityPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' }
  })
)
app.use(compression())
app.use(cookieParser())
app.use(express.json({ limit: '2mb' }))
app.use(express.urlencoded({ extended: false }))
app.use(optionalAuth)

/**
 * 轻量 CSRF 防护：跨站写请求通常携带不一致的 Origin；
 * 同源 fetch 与命令行请求无 Origin，正常放行。
 */
app.use((req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next()
  const origin = req.headers.origin
  if (!origin) return next()
  try {
    if (new URL(origin).host !== req.headers.host) {
      res.status(403).json({ message: '跨站请求被拒绝' })
      return
    }
  } catch {
    res.status(403).json({ message: '非法的 Origin' })
    return
  }
  next()
})

/**
 * 全局登录门禁：除健康检查与飞书认证端点外，所有 /api 请求必须携带有效会话。
 * 防止外部人员绕过前端直接调用数据接口获取内部信息。
 */
const PUBLIC_API_PATHS = new Set([
  '/health',
  '/auth/logout',
  '/feishu/auth/config',
  '/feishu/auth/silent',
  '/feishu/auth/start',
  '/feishu/auth/callback'
])
app.use('/api', (req, res, next) => {
  if (req.user || PUBLIC_API_PATHS.has(req.path)) return next()
  res.status(401).json({ message: '请先登录' })
})

app.get('/api/health', (_req, res) => {
  try {
    db.prepare('SELECT 1').get()
    res.json({ ok: true, db: 'ok', time: Date.now() })
  } catch (error) {
    res.status(500).json({ ok: false, message: String(error) })
  }
})

app.use('/api', usersRoutes)
app.use('/api', itemsRoutes)
app.use('/api', newsRoutes)
app.use('/api', forumRoutes)
app.use('/api', adminRoutes)
app.use('/api', miscRoutes)
app.use('/api', feishuRoutes)
app.use('/api', claimsRoutes)
app.use('/api', subscriptionsRoutes)

/* ------------------------------ 静态资源 ------------------------------ */

app.use('/uploads', requireAuth, express.static(UPLOAD_DIR, { maxAge: '7d', fallthrough: false }))
app.use(express.static(DIST_DIR, { index: false, maxAge: '1h' }))

app.use('/api', (_req, res) => {
  res.status(404).json({ message: '接口不存在' })
})

app.get('*', (_req, res) => {
  const indexFile = path.join(DIST_DIR, 'index.html')
  if (fs.existsSync(indexFile)) {
    res.sendFile(indexFile)
    return
  }
  res.status(503).json({ message: '前端尚未构建，请先执行 npm run build' })
})

/* ------------------------------ 错误处理 ------------------------------ */

app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (error instanceof ZodError) {
    res.status(400).json({ message: error.issues[0]?.message ?? '参数不合法' })
    return
  }
  if (error instanceof multer.MulterError) {
    res
      .status(400)
      .json({ message: error.code === 'LIMIT_FILE_SIZE' ? '图片不能超过 5MB' : '图片上传失败' })
    return
  }
  if (error instanceof Error && error.message.includes('图片')) {
    res.status(400).json({ message: error.message })
    return
  }
  console.error('[server] 未捕获异常', error)
  res.status(500).json({ message: '服务器内部错误' })
})

const server = app.listen(PORT, HOST, () => {
  console.log(`[server] listening on http://${HOST}:${PORT}`)
  console.log(`[server] upload dir: ${UPLOAD_DIR}`)
  startJobs()
  preloadMatchingEngine()
})

function shutdown(signal: string): void {
  console.log(`[server] ${signal} received, shutting down`)
  server.close(() => {
    try {
      db.close()
    } catch {
      // ignore
    }
    process.exit(0)
  })
}

process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
