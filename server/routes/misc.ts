/**
 * 飞书通知配置 / 测试、闭环策略配置、必应每日壁纸列表，以及图片上传。
 */
import path from 'node:path'
import fs from 'node:fs'
import crypto from 'node:crypto'
import { Router } from 'express'
import multer from 'multer'
import { z } from 'zod'
import { UPLOAD_DIR } from '../config'
import { requireAdmin, requireAuth } from '../auth'
import { getSetting, setSetting } from '../db'
import {
  digestIntervalMinutes,
  listBotChats,
  loadFeishuSetting,
  saveFeishuSetting,
  sendFeishuCardResult
} from '../notify'
import { matchThreshold } from '../match'
import { expireDays } from '../policy'
import { parseBody } from '../http'

const router = Router()

/* ------------------------------ 闭环策略 ------------------------------ */

/** 登录用户可读的策略（发布页提示有效期用） */
router.get('/policy', requireAuth, (_req, res) => {
  res.json({ expireDays: expireDays(), matchThreshold: matchThreshold() })
})

function policySettings() {
  return {
    expireDays: expireDays(),
    matchThreshold: matchThreshold(),
    digest: getSetting('feishu_digest', '1') === '1',
    digestIntervalMin: digestIntervalMinutes(),
    dndStart: getSetting('dnd_start', '22:00'),
    dndEnd: getSetting('dnd_end', '08:00'),
    broadcast: getSetting('feishu_broadcast', '0') === '1'
  }
}

router.get('/policy/settings', requireAdmin, (_req, res) => {
  res.json(policySettings())
})

router.put('/policy/settings', requireAdmin, (req, res) => {
  const data = parseBody(
    z.object({
      expireDays: z.number().int().min(1).max(365),
      matchThreshold: z.number().int().min(30).max(100),
      digest: z.boolean(),
      digestIntervalMin: z.number().int().min(5).max(1440),
      dndStart: z.string().regex(/^\d{1,2}:\d{2}$/, '免打扰开始时间格式为 HH:mm'),
      dndEnd: z.string().regex(/^\d{1,2}:\d{2}$/, '免打扰结束时间格式为 HH:mm'),
      broadcast: z.boolean()
    }),
    req,
    res
  )
  if (!data) return
  setSetting('item_expire_days', String(data.expireDays))
  setSetting('match_threshold', String(data.matchThreshold))
  setSetting('feishu_digest', data.digest ? '1' : '0')
  setSetting('digest_interval_min', String(data.digestIntervalMin))
  setSetting('dnd_start', data.dndStart)
  setSetting('dnd_end', data.dndEnd)
  setSetting('feishu_broadcast', data.broadcast ? '1' : '0')
  res.json({ ok: true, settings: policySettings() })
})

router.get('/feishu/settings', requireAdmin, (_req, res) => {
  res.json(loadFeishuSetting())
})

router.put('/feishu/settings', requireAdmin, (req, res) => {
  const data = parseBody(
    z.object({
      enabled: z.boolean(),
      chatId: z.string().trim().max(100, '群聊 ID 不超过 100 个字符').default(''),
      chatName: z.string().trim().max(100).default('')
    }),
    req,
    res
  )
  if (!data) return
  if (data.enabled && !data.chatId) {
    res.status(400).json({ message: '请先选择要推送的通知群' })
    return
  }
  if (data.chatId && !data.chatId.startsWith('oc_')) {
    res.status(400).json({ message: '群聊 ID 需以 oc_ 开头，请从群列表中选择' })
    return
  }
  const chatId = data.chatId ?? ''
  saveFeishuSetting({
    enabled: data.enabled,
    chatId,
    chatName: data.chatName || chatId
  })
  res.json({ ok: true, settings: loadFeishuSetting() })
})

/** 应用机器人所在的群列表：供管理员选择通知群 */
router.get('/feishu/chats', requireAdmin, async (_req, res) => {
  res.json(await listBotChats())
})

router.post('/feishu/test', requireAdmin, async (_req, res) => {
  const setting = loadFeishuSetting()
  if (!setting.enabled || !setting.chatId) {
    res.status(400).json({ message: '请先开启通知并选择通知群' })
    return
  }
  const result = await sendFeishuCardResult({
    title: '✅ 飞书独立机器人测试',
    template: 'green',
    content:
      '**校园失物招领系统**\n这是一条测试消息，收到即表示应用机器人通知配置成功。'
  })
  res.json(result)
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
