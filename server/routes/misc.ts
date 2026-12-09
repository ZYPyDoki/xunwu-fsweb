/**
 * 飞书通知配置 / 测试、必应每日壁纸列表，以及图片上传。
 */
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { UPLOAD_DIR } from '../config'
import { requireAdmin, requireAuth } from '../auth'
import { loadFeishuSetting, saveFeishuSetting, sendFeishuCard } from '../notify'
import { parseBody } from '../http'

const router = Router()

router.get('/feishu/settings', requireAdmin, (_req, res) => {
  res.json(loadFeishuSetting())
})

router.put('/feishu/settings', requireAdmin, (req, res) => {
  const data = parseBody(
    z.object({ enabled: z.boolean(), webhookUrl: z.string().max(500) }),
    req,
    res
  )
  if (!data) return
  const webhookUrl = data.webhookUrl.trim()
  if (data.enabled && !/^https?:\/\//.test(webhookUrl)) {
    res.status(400).json({ message: 'Webhook 地址需以 http:// 或 https:// 开头' })
    return
  }
  saveFeishuSetting({ enabled: data.enabled, webhookUrl })
  res.json({ ok: true })
})

router.post('/feishu/test', requireAdmin, (_req, res) => {
  const setting = loadFeishuSetting()
  if (!setting.enabled || !setting.webhookUrl) {
    res.status(400).json({ message: '请先启用通知并保存 Webhook 地址' })
    return
  }
  void sendFeishuCard({
    title: '✅ 飞书通知测试',
    template: 'green',
    content: '**校园失物招领系统**\n这是一条测试消息，收到即表示 Webhook 配置成功。'
  })
  res.json({ ok: true })
})

/* ------------------------------ 必应每日壁纸 ------------------------------ */

/** 一次取 8 张（覆盖今昨两天 + 历史），6 小时缓存，失败回退旧缓存/空列表（前端有本地图兜底） */
const BING_API = 'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN'
const BING_TTL = 6 * 60 * 60 * 1000
let bingCache: { at: number; images: string[] } | null = null

router.get('/backdrop', async (_req, res) => {
  if (bingCache && Date.now() - bingCache.at < BING_TTL) {
    res.json({ images: bingCache.images })
    return
  }
  try {
    const response = await fetch(BING_API, { signal: AbortSignal.timeout(6000) })
    const body = (await response.json()) as { images?: { urlbase?: string }[] }
    const images = (body.images ?? [])
      .filter((item) => item.urlbase)
      .map((item) => `https://www.bing.com${item.urlbase}_1920x1080.jpg`)
    if (images.length === 0) throw new Error('必应未返回壁纸条目')
    bingCache = { at: Date.now(), images }
    res.json({ images })
  } catch (error) {
    console.warn('[backdrop] 必应壁纸获取失败', error)
    res.json({ images: bingCache?.images ?? [] })
  }
})

const IMAGE_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif'
}

const storage = multer.diskStorage({
  destination(_req, _file, callback) {
    const now = new Date()
    const dir = path.join(
      UPLOAD_DIR,
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, '0')
    )
    fs.mkdirSync(dir, { recursive: true })
    callback(null, dir)
  },
  filename(_req, file, callback) {
    const ext = IMAGE_MIME[file.mimetype] ?? '.jpg'
    callback(null, `${crypto.randomUUID()}${ext}`)
  }
})

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter(_req, file, callback) {
    if (!IMAGE_MIME[file.mimetype]) {
      callback(new Error('仅支持 JPG / PNG / WEBP / GIF 图片'))
      return
    }
    callback(null, true)
  }
})

router.post('/uploads', requireAuth, upload.single('file'), (req, res) => {
  if (!req.file) {
    res.status(400).json({ message: '请选择图片文件' })
    return
  }
  const relative = path.relative(UPLOAD_DIR, req.file.path).split(path.sep).join('/')
  res.status(201).json({ url: `/uploads/${relative}` })
})

export default router
