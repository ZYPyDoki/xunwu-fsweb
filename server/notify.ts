/**
 * server/notify.ts
 * 职责：
 *   1) 站内通知：按用户投递，命中匹配 / 认领 / 核验 / 归还 / 超期时触发；
 *   2) 飞书个人私聊通知：使用应用凭证换取 tenant_access_token，
 *      通过 IM 开放接口（/open-apis/im/v1/messages，receive_id_type=open_id）
 *      以应用机器人身份给用户本人发私聊卡片；
 *      按用户分组把多条通知合并成一张卡片，免打扰时段内不推，用户可自行关闭；
 *   3) 不再提供群通知与全量广播。
 * 依赖：飞书开发者后台为应用开启「机器人」能力，并申请
 *      「以应用的身份发消息（im:message:send_as_bot）」权限后发布版本；
 *      接收者需在应用可用范围内。
 * 配置保存在 settings 表，由管理员在个人中心维护；发送失败只记录服务端日志。
 */
import { FEISHU, FEISHU_ENABLED } from './config'
import db, { generateId, getSetting, mapNotification, setSetting } from './db'
import type { NotificationType } from '../src/types'

type CardTemplate = 'blue' | 'green' | 'red' | 'orange' | 'grey'

interface CardPayload {
  title: string
  content: string
  template?: CardTemplate
}

export interface FeishuSetting {
  enabled: boolean
  /** 服务端是否已配置飞书应用凭证（FEISHU_APP_ID / FEISHU_APP_SECRET） */
  appReady: boolean
}

export interface BotResult {
  ok: boolean
  message: string
}

const FEISHU_OPEN_API = 'https://open.feishu.cn/open-apis'
const TENANT_TOKEN_URL = `${FEISHU_OPEN_API}/auth/v3/tenant_access_token/internal`
const MESSAGE_CREATE_URL = `${FEISHU_OPEN_API}/im/v1/messages`

export function loadFeishuSetting(): FeishuSetting {
  return {
    enabled: getSetting('feishu_enabled', '0') === '1',
    appReady: FEISHU_ENABLED
  }
}

export function saveFeishuSetting(setting: { enabled: boolean }): void {
  setSetting('feishu_enabled', setting.enabled ? '1' : '0')
}

/* --------------------------- 应用机器人客户端 --------------------------- */

let tokenCache: { token: string; expiresAt: number } | null = null

/** 飞书错误码 → 面向管理员的中文提示（来自开放平台「发送消息」文档） */
export function feishuErrorText(code: number, msg = ''): string {
  switch (code) {
    case 230006:
      return '应用未开启机器人能力，请在飞书开发者后台「应用能力」中添加机器人并发布版本'
    case 230013:
      return '接收者不在应用机器人的可用范围内，请调整应用可用范围并发布版本'
    case 230020:
      return '发送过于频繁，请稍后重试'
    case 230027:
      return '缺少应用权限，请在开发者后台申请「以应用的身份发消息（im:message:send_as_bot）」并发布版本'
    case 230029:
      return '该用户已离职，无法发送私聊消息'
    case 230034:
      return '接收者 ID 无效，无法发送私聊消息'
    case 230053:
      return '对方已设置不再接收机器人消息'
    case 230099:
      return '卡片内容创建失败，请稍后重试'
    case 99991663:
      return 'tenant_access_token 已失效，请稍后重试'
    case 99991672:
      return '缺少应用权限：请在开发者后台申请「以应用的身份发消息（im:message:send_as_bot）」并发布版本'
    default:
      return msg || `飞书接口返回错误（${code}）`
  }
}

/** 获取应用 tenant_access_token（带缓存，提前 5 分钟刷新） */
export async function getTenantAccessToken(): Promise<string> {
  if (FEISHU.mock) return 'mock-tenant-access-token'
  if (!FEISHU.appId || !FEISHU.appSecret) {
    throw new Error('服务端未配置 FEISHU_APP_ID / FEISHU_APP_SECRET，无法使用独立机器人')
  }
  if (tokenCache && tokenCache.expiresAt > Date.now() + 5 * 60 * 1000) {
    return tokenCache.token
  }
  const response = await fetch(TENANT_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify({ app_id: FEISHU.appId, app_secret: FEISHU.appSecret }),
    signal: AbortSignal.timeout(8000)
  })
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
  const code = typeof data.code === 'number' ? data.code : -1
  const token = typeof data.tenant_access_token === 'string' ? data.tenant_access_token : ''
  if (!response.ok || code !== 0 || !token) {
    throw new Error(
      code !== 0
        ? feishuErrorText(code, String(data.msg ?? ''))
        : `获取 tenant_access_token 失败（HTTP ${response.status}）`
    )
  }
  const expire = Number(data.expire) || 7200
  tokenCache = { token, expiresAt: Date.now() + expire * 1000 }
  return token
}

/** 卡片内容：IM 发送接口的 content 为卡片对象序列化后的字符串 */
function buildCard(payload: CardPayload): Record<string, unknown> {
  const time = new Date().toLocaleString('zh-CN', { hour12: false })
  return {
    config: { wide_screen_mode: true },
    header: {
      template: payload.template ?? 'blue',
      title: { tag: 'plain_text', content: payload.title }
    },
    elements: [
      { tag: 'div', text: { tag: 'lark_md', content: payload.content } },
      { tag: 'hr' },
      {
        tag: 'note',
        elements: [{ tag: 'plain_text', content: `校园失物招领系统 · ${time}` }]
      }
    ]
  }
}

/** 以应用机器人身份给指定用户发私聊卡片（receive_id_type=open_id） */
export async function sendFeishuCardToUser(
  openId: string,
  payload: CardPayload
): Promise<BotResult> {
  const target = openId.trim()
  if (!target) return { ok: false, message: '该用户未绑定飞书身份' }
  if (FEISHU.mock) {
    console.log(`[feishu-bot] mock 私聊发送成功 open_id=${target}：${payload.title}`)
    return { ok: true, message: 'mock 模式：模拟发送成功' }
  }
  if (!FEISHU.appId || !FEISHU.appSecret) {
    return {
      ok: false,
      message: '服务端未配置 FEISHU_APP_ID / FEISHU_APP_SECRET，无法使用独立机器人'
    }
  }
  try {
    const token = await getTenantAccessToken()
    const response = await fetch(`${MESSAGE_CREATE_URL}?receive_id_type=open_id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({
        receive_id: target,
        msg_type: 'interactive',
        content: JSON.stringify(buildCard(payload))
      }),
      signal: AbortSignal.timeout(8000)
    })
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    const code = typeof data.code === 'number' ? data.code : -1
    if (!response.ok || code !== 0) {
      if (code === 99991663) tokenCache = null
      const message = feishuErrorText(code, String(data.msg ?? ''))
      console.warn(
        `[feishu-bot] 私聊发送失败 code=${code} msg=${String(data.msg ?? '')} open_id=${target}`
      )
      return { ok: false, message }
    }
    return { ok: true, message: '发送成功' }
  } catch (error) {
    console.warn('[feishu-bot] 私聊发送异常', error)
    return {
      ok: false,
      message: error instanceof Error ? error.message : '飞书接口调用失败'
    }
  }
}

/* ----------------------------- 站内通知 ----------------------------- */

export interface NotifyInput {
  userId: string
  type: NotificationType
  title: string
  content?: string
  itemId?: string | null
  /** 去重键：同一用户同一事件只投递一次 */
  dedupeKey: string
}

/** 投递站内通知；已投递过（去重键命中）时返回 false */
export function pushNotification(input: NotifyInput): boolean {
  const result = db
    .prepare(
      `INSERT OR IGNORE INTO notifications
         (id, user_id, type, title, content, item_id, read, digested, dedupe_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`
    )
    .run(
      generateId('NT'),
      input.userId,
      input.type,
      input.title,
      input.content ?? '',
      input.itemId ?? null,
      input.dedupeKey,
      Date.now()
    )
  return result.changes > 0
}

/** 未读数（顶栏角标用） */
export function unreadCount(userId: string): number {
  return (
    db
      .prepare('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND read = 0')
      .get(userId) as { c: number }
  ).c
}

/* --------------------------- 个人私聊合并推送 --------------------------- */

/** 免打扰时段（默认 22:00 - 08:00，可通过 settings 调整） */
export function inDndWindow(now = new Date()): boolean {
  const toMinutes = (value: string, fallback: number): number => {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
    if (!match) return fallback
    return Number(match[1]) * 60 + Number(match[2])
  }
  const start = toMinutes(getSetting('dnd_start', '22:00'), 22 * 60)
  const end = toMinutes(getSetting('dnd_end', '08:00'), 8 * 60)
  const current = now.getHours() * 60 + now.getMinutes()
  // 跨零点：start > end 时表示「当晚到次日凌晨」
  return start <= end ? current >= start && current < end : current >= start || current < end
}

/** 合并推送间隔（分钟），默认 60；窗口内同一用户的多条通知只发一张卡片 */
export function digestIntervalMinutes(): number {
  const raw = Number(getSetting('digest_interval_min', '60'))
  return Number.isFinite(raw) && raw >= 5 ? raw : 60
}

/**
 * 按用户分组，把尚未推送的站内通知合并成一张卡片私聊发给本人。
 * 只发给事件当事人；用户关闭私聊提醒或未绑定飞书时只标记已处理，不发送。
 * @returns 本轮是否至少成功发送了一条
 */
export async function flushDigest(): Promise<boolean> {
  const setting = loadFeishuSetting()
  if (!setting.enabled) return false
  if (getSetting('feishu_digest', '1') !== '1') return false
  if (inDndWindow()) return false

  const userIds = db
    .prepare('SELECT DISTINCT user_id FROM notifications WHERE digested = 0 LIMIT 200')
    .all() as { user_id: string }[]
  if (userIds.length === 0) return false

  let anySent = false
  for (const { user_id: userId } of userIds) {
    const rows = db
      .prepare(
        `SELECT * FROM notifications WHERE user_id = ? AND digested = 0
         ORDER BY created_at ASC LIMIT 20`
      )
      .all(userId) as Record<string, unknown>[]
    if (rows.length === 0) continue

    const userRow = db
      .prepare('SELECT feishu_open_id, notify_feishu FROM users WHERE id = ?')
      .get(userId) as { feishu_open_id: string | null; notify_feishu: number } | undefined
    const openId = String(userRow?.feishu_open_id ?? '')
    const enabledForUser = userRow ? Number(userRow.notify_feishu) !== 0 : false

    // 未绑定飞书或用户关闭私聊提醒：标记已处理，不发送也不堆积
    if (!openId || !enabledForUser) {
      const mark = db.prepare('UPDATE notifications SET digested = 1 WHERE id = ?')
      db.transaction(() => rows.forEach((row) => mark.run(String(row.id))))()
      continue
    }

    const notifications = rows.map(mapNotification)
    const lines = notifications
      .slice(0, 8)
      .map((item) => `• **${item.title}**${item.content ? `\n  ${item.content}` : ''}`)
    const total = (
      db
        .prepare(
          'SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND digested = 0'
        )
        .get(userId) as { c: number }
    ).c
    if (total > lines.length) lines.push(`…… 另有 ${total - lines.length} 条，登录后查看`)

    const result = await sendFeishuCardToUser(openId, {
      title: `🔔 失物招领 · ${total} 条新提醒`,
      template: 'blue',
      content: `${lines.join('\n')}\n\n仅推送与你相关的匹配 / 认领进展，登录系统查看详情`
    })
    if (result.ok) {
      anySent = true
      const mark = db.prepare('UPDATE notifications SET digested = 1 WHERE id = ?')
      db.transaction(() => notifications.forEach((item) => mark.run(item.id)))()
    } else {
      console.warn(`[feishu-bot] 用户 ${userId} 私聊推送失败：${result.message}`)
    }
  }
  return anySent
}
