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
import db, { getSetting, setSetting } from '../db'
import {
  digestIntervalMinutes,
  loadFeishuSetting,
  saveFeishuSetting,
  sendFeishuCardToUser
} from '../notify'
import { expireDays } from '../policy'
import {
  matchingSettings,
  recomputeAllMatches,
  saveMatchingSettings,
  warmupMatchingModel
} from '../matching'
import { currentUser, parseBody } from '../http'

const router = Router()

/* ------------------------------ 闭环策略 ------------------------------ */

/** 登录用户可读的策略（发布页提示有效期用） */
router.get('/policy', requireAuth, (_req, res) => {
  res.json({ expireDays: expireDays() })
})

function policySettings() {
  return {
    expireDays: expireDays(),
    digest: getSetting('feishu_digest', '1') === '1',
    digestIntervalMin: digestIntervalMinutes(),
    dndStart: getSetting('dnd_start', '22:00'),
    dndEnd: getSetting('dnd_end', '08:00')
  }
}

router.get('/policy/settings', requireAdmin, (_req, res) => {
  res.json(policySettings())
})

router.put('/policy/settings', requireAdmin, (req, res) => {
  const data = parseBody(
    z.object({
      expireDays: z.number().int().min(1).max(365),
      digest: z.boolean(),
      digestIntervalMin: z.number().int().min(5).max(1440),
      dndStart: z.string().regex(/^\d{1,2}:\d{2}$/, '免打扰开始时间格式为 HH:mm'),
      dndEnd: z.string().regex(/^\d{1,2}:\d{2}$/, '免打扰结束时间格式为 HH:mm')
    }),
    req,
    res
  )
  if (!data) return
  setSetting('item_expire_days', String(data.expireDays))
  setSetting('feishu_digest', data.digest ? '1' : '0')
  setSetting('digest_interval_min', String(data.digestIntervalMin))
  setSetting('dnd_start', data.dndStart)
  setSetting('dnd_end', data.dndEnd)
  res.json({ ok: true, settings: policySettings() })
})

/* ------------------------------ 匹配引擎 ------------------------------ */

const engineSettingSchema = z.object({
  enabled: z.boolean(),
  threshold: z.number().int().min(30).max(100)
})

/** 各匹配引擎开关、阈值与语义 / 向量模型状态（管理员） */
router.get('/matching/settings', requireAdmin, (_req, res) => {
  res.json(matchingSettings())
})

/** 保存三个独立引擎的开关与阈值（旧版规则 / 语义匹配 / 向量匹配，可任意组合） */
router.put('/matching/settings', requireAdmin, (req, res) => {
  const data = parseBody(
    z.object({
      engines: z.object({
        legacy: engineSettingSchema,
        semantic: engineSettingSchema,
        vector: engineSettingSchema
      })
    }),
    req,
    res
  )
  if (!data) return
  res.json({ ok: true, settings: saveMatchingSettings(data.engines) })
})

/** 预热指定模型：semantic（bge）/ vector（Chinese-CLIP）/ all */
router.post('/matching/warmup', requireAdmin, async (req, res) => {
  const data = parseBody(
    z.object({ model: z.enum(['semantic', 'vector', 'all']).default('all') }),
    req,
    res
  )
  if (!data) return
  res.json(await warmupMatchingModel(data.model ?? 'all'))
})

/** 按当前开启的引擎重算全部进行中物品的匹配（不发送通知） */
router.post('/matching/recompute', requireAdmin, async (_req, res) => {
  const result = await recomputeAllMatches()
  res.json({ ok: true, ...result })
})

router.get('/feishu/settings', requireAdmin, (_req, res) => {
  res.json(loadFeishuSetting())
})

router.put('/feishu/settings', requireAdmin, (req, res) => {
  const data = parseBody(z.object({ enabled: z.boolean() }), req, res)
  if (!data) return
  saveFeishuSetting({ enabled: data.enabled })
  res.json({ ok: true, settings: loadFeishuSetting() })
})

/** 给当前管理员发一条飞书私聊测试消息（验证应用机器人与本人可用范围） */
router.post('/feishu/test', requireAdmin, async (req, res) => {
  const setting = loadFeishuSetting()
  if (!setting.enabled) {
    res.status(400).json({ message: '请先开启飞书私聊通知' })
    return
  }
  const row = db
    .prepare('SELECT feishu_open_id FROM users WHERE id = ?')
    .get(currentUser(req).id) as { feishu_open_id: string | null } | undefined
  const openId = String(row?.feishu_open_id ?? '')
  if (!openId) {
    res.status(400).json({ message: '当前账号未绑定飞书身份，无法发送私聊消息' })
    return
  }
  const result = await sendFeishuCardToUser(openId, {
    title: '✅ 飞书私聊通知测试',
    template: 'green',
    content: '**校园失物招领系统**\n这是一条测试消息，收到即表示应用机器人私聊通知配置成功。'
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
