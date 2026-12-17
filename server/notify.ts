/**
 * server/notify.ts
 * 职责：
 *   1) 站内通知：按用户投递，命中匹配 / 认领 / 核验 / 归还 / 超期时触发；
 *   2) 飞书独立机器人通知：使用应用凭证换取 tenant_access_token，
 *      通过 IM 开放接口（/open-apis/im/v1/messages）以应用身份向群聊发卡片；
 *      一个时间窗内的多条通知合并成一张卡片，免打扰时段内不推，未命中不推；
 *   3) 旧的全量广播（新帖 / 新回复 / 新资讯 / 封禁）默认关闭，需管理员显式开启。
 * 依赖：飞书开发者后台为应用开启「机器人」能力，并申请
 *      「以应用的身份发消息（im:message:send_as_bot）」与
 *      「获取群组信息（im:chat:readonly）」权限后发布版本。
 * 配置保存在 settings 表，由管理员在个人中心维护；发送失败只记录服务端日志。
 */
import { FEISHU, FEISHU_ENABLED } from './config'
import db, { generateId, getSetting, mapNotification, setSetting } from './db'
import type { News, Post, Reply, User, NotificationType } from '../src/types'

type CardTemplate = 'blue' | 'green' | 'red' | 'orange' | 'grey'

interface CardPayload {
  title: string
  content: string
  template?: CardTemplate
}

export interface FeishuSetting {
  enabled: boolean
  /** 目标群聊 ID（oc_ 开头）；应用机器人必须已在该群中 */
  chatId: string
  /** 群名称（仅用于展示） */
  chatName: string
  /** 服务端是否已配置飞书应用凭证（FEISHU_APP_ID / FEISHU_APP_SECRET） */
  appReady: boolean
}

export interface BotChat {
  chatId: string
  name: string
  description: string
}

export interface BotResult {
  ok: boolean
  message: string
}

const FEISHU_OPEN_API = 'https://open.feishu.cn/open-apis'
const TENANT_TOKEN_URL = `${FEISHU_OPEN_API}/auth/v3/tenant_access_token/internal`
const MESSAGE_CREATE_URL = `${FEISHU_OPEN_API}/im/v1/messages`
const BOT_CHATS_URL = `${FEISHU_OPEN_API}/im/v1/chats`

export function loadFeishuSetting(): FeishuSetting {
  return {
    enabled: getSetting('feishu_enabled', '0') === '1',
    chatId: getSetting('feishu_chat_id', ''),
    chatName: getSetting('feishu_chat_name', ''),
    appReady: FEISHU_ENABLED
  }
}

export function saveFeishuSetting(setting: {
  enabled: boolean
  chatId: string
  chatName?: string
}): void {
  setSetting('feishu_enabled', setting.enabled ? '1' : '0')
  setSetting('feishu_chat_id', setting.chatId.trim())
  if (setting.chatName !== undefined) {
    setSetting('feishu_chat_name', setting.chatName.trim())
  }
}

/* --------------------------- 应用机器人客户端 --------------------------- */

let tokenCache: { token: string; expiresAt: number } | null = null

/** 飞书错误码 → 面向管理员的中文提示（来自开放平台「发送消息 / 群列表」文档） */
export function feishuErrorText(code: number, msg = ''): string {
  switch (code) {
    case 230002:
      return '应用机器人不在该群聊中，请先把机器人拉进目标群'
    case 230006:
    case 232025:
      return '应用未开启机器人能力，请在飞书开发者后台「应用能力」中添加机器人并发布版本'
    case 230013:
      return '目标群不在应用机器人的可用范围内，请调整应用可用范围并发布版本'
    case 230018:
      return '群设置禁止机器人在本群发言，请检查群设置'
    case 230020:
      return '发送过于频繁，请稍后重试'
    case 230034:
      return '群聊 ID 无效，请重新选择通知群'
    case 230035:
      return '没有发送消息的权限（群可能已禁言或受沟通权限管控）'
    case 232009:
      return '目标群已解散，请重新选择通知群'
    case 232034:
      return '应用在本租户下未安装或未启用，请先启用应用'
    case 99991663:
      return 'tenant_access_token 已失效，请稍后重试'
    case 99991672:
      return '缺少应用权限：请在开发者后台申请「以应用的身份发消息（im:message:send_as_bot）」和「获取群组信息（im:chat:readonly）」并发布版本'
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

/** 获取应用机器人所在的群列表（供管理员选择通知群） */
export async function listBotChats(): Promise<{ chats: BotChat[]; message?: string }> {
  if (FEISHU.mock) {
    return {
      chats: [
        {
          chatId: 'oc_mock_group_0001',
          name: '测试通知群（mock）',
          description: '本地调试用'
        }
      ]
    }
  }
  if (!FEISHU.appId || !FEISHU.appSecret) {
    return { chats: [], message: '服务端未配置 FEISHU_APP_ID / FEISHU_APP_SECRET' }
  }
  try {
    const token = await getTenantAccessToken()
    const response = await fetch(`${BOT_CHATS_URL}?page_size=100`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(8000)
    })
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    const code = typeof data.code === 'number' ? data.code : -1
    if (!response.ok || code !== 0) {
      if (code === 99991663) tokenCache = null
      return { chats: [], message: feishuErrorText(code, String(data.msg ?? '')) }
    }
    const inner = (data.data ?? {}) as Record<string, unknown>
    const items = Array.isArray(inner.items) ? (inner.items as Record<string, unknown>[]) : []
    const chats = items
      .filter((item) => typeof item.chat_id === 'string')
      .map((item) => ({
        chatId: String(item.chat_id),
        name: String(item.name ?? item.chat_id),
        description: String(item.description ?? '')
      }))
    return { chats }
  } catch (error) {
    console.warn('[feishu-bot] 获取群列表失败', error)
    return {
      chats: [],
      message: error instanceof Error ? error.message : '获取群列表失败'
    }
  }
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

/** 以应用机器人身份向配置的群发送卡片，返回详细结果（测试接口用） */
export async function sendFeishuCardResult(payload: CardPayload): Promise<BotResult> {
  const setting = loadFeishuSetting()
  if (!setting.enabled) return { ok: false, message: '飞书机器人通知未开启' }
  if (!setting.chatId) return { ok: false, message: '请先选择要推送的通知群' }
  if (FEISHU.mock) {
    console.log(`[feishu-bot] mock 发送成功：${payload.title}`)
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
    const response = await fetch(`${MESSAGE_CREATE_URL}?receive_id_type=chat_id`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=utf-8'
      },
      body: JSON.stringify({
        receive_id: setting.chatId,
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
        `[feishu-bot] 发送失败 code=${code} msg=${String(data.msg ?? '')} chat=${setting.chatId}`
      )
      return { ok: false, message }
    }
    return { ok: true, message: '发送成功' }
  } catch (error) {
    console.warn('[feishu-bot] 发送异常', error)
    return {
      ok: false,
      message: error instanceof Error ? error.message : '飞书接口调用失败'
    }
  }
}

export async function sendFeishuCard(payload: CardPayload): Promise<boolean> {
  const result = await sendFeishuCardResult(payload)
  return result.ok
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

/* --------------------------- 合并卡片推送 --------------------------- */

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

/** 合并推送间隔（分钟），默认 60；窗口内多条通知只发一张卡片 */
export function digestIntervalMinutes(): number {
  const raw = Number(getSetting('digest_interval_min', '60'))
  return Number.isFinite(raw) && raw >= 5 ? raw : 60
}

/**
 * 把尚未推送的通知合并成一张卡片发到群机器人。
 * @returns 是否实际发送成功
 */
export async function flushDigest(): Promise<boolean> {
  const setting = loadFeishuSetting()
  if (!setting.enabled || !setting.chatId.trim()) return false
  if (getSetting('feishu_digest', '1') !== '1') return false
  if (inDndWindow()) return false

  const rows = db
    .prepare('SELECT * FROM notifications WHERE digested = 0 ORDER BY created_at ASC LIMIT 20')
    .all() as Record<string, unknown>[]
  if (rows.length === 0) return false

  const notifications = rows.map(mapNotification)
  const lines = notifications
    .slice(0, 8)
    .map((item) => `• **${item.title}**${item.content ? `\n  ${item.content}` : ''}`)
  const total = (
    db.prepare('SELECT COUNT(*) AS c FROM notifications WHERE digested = 0').get() as { c: number }
  ).c
  if (total > lines.length) lines.push(`…… 另有 ${total - lines.length} 条，登录后查看`)

  const sent = await sendFeishuCard({
    title: `🔔 失物招领 · ${total} 条新提醒`,
    template: 'blue',
    content: `${lines.join('\n')}\n\n仅推送命中匹配 / 认领进展，登录系统查看详情`
  })
  if (sent) {
    const mark = db.prepare('UPDATE notifications SET digested = 1 WHERE id = ?')
    db.transaction(() => notifications.forEach((item) => mark.run(item.id)))()
  }
  return sent
}

/* --------------------------- 旧的全量广播 --------------------------- */

/** 全量广播开关：默认关闭，避免打扰（管理员可在个人中心开启） */
function broadcastEnabled(): boolean {
  return getSetting('feishu_broadcast', '0') === '1'
}

/** 业务通知：全部异步触发，不阻塞接口响应 */
export function notifyNewPost(post: Post): void {
  if (!broadcastEnabled()) return
  void sendFeishuCard({
    title: '📝 论坛有新帖发布',
    template: 'blue',
    content: `**${post.title}**\n板块：${post.board}\n发布人：${post.authorName}`
  })
}

export function notifyNewReply(reply: Reply, postTitle: string): void {
  if (!broadcastEnabled()) return
  void sendFeishuCard({
    title: '💬 帖子收到新回复',
    template: 'green',
    content: `**${postTitle}**\n回复人：${reply.authorName}\n内容：${reply.content.slice(0, 80)}`
  })
}

export function notifyUserBanned(user: User): void {
  if (!broadcastEnabled()) return
  void sendFeishuCard({
    title: '⛔ 有用户被封禁',
    template: 'red',
    content: `**${user.nickname}**（${user.studentId}）\n学院 / 班级：${user.college} · ${user.className}`
  })
}

export function notifyNewsPublished(news: News): void {
  if (!broadcastEnabled()) return
  void sendFeishuCard({
    title: '📰 校园资讯更新',
    template: 'orange',
    content: `**${news.title}**\n标签：${news.tag}\n作者：${news.author}`
  })
}
