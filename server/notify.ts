/**
 * server/notify.ts
 * 职责：
 *   1) 站内通知：按用户投递，命中匹配 / 认领 / 核验 / 归还 / 超期时触发；
 *   2) 飞书合并卡片：把一个时间窗内的多条通知合成一张卡片再推送到群机器人，
 *      免打扰时段内不推，未命中不推，绝不做全量提醒；
 *   3) 旧的全量广播（新帖 / 新回复 / 新资讯 / 封禁）默认关闭，需管理员显式开启。
 * 配置保存在 settings 表，由管理员在个人中心维护；发送失败只记录服务端日志。
 */
import db, { generateId, getSetting, mapNotification } from './db'
import type { News, Post, Reply, User, NotificationType } from '../src/types'

type CardTemplate = 'blue' | 'green' | 'red' | 'orange' | 'grey'

interface CardPayload {
  title: string
  content: string
  template?: CardTemplate
}

interface FeishuSetting {
  enabled: boolean
  webhookUrl: string
}

export function loadFeishuSetting(): FeishuSetting {
  return {
    enabled: getSetting('feishu_enabled', '0') === '1',
    webhookUrl: getSetting('feishu_webhook', '')
  }
}

export function saveFeishuSetting(setting: FeishuSetting): void {
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run('feishu_enabled', setting.enabled ? '1' : '0')
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run('feishu_webhook', setting.webhookUrl)
}

function buildCard(payload: CardPayload): Record<string, unknown> {
  const time = new Date().toLocaleString('zh-CN', { hour12: false })
  return {
    msg_type: 'interactive',
    card: {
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
}

export async function sendFeishuCard(payload: CardPayload): Promise<boolean> {
  const setting = loadFeishuSetting()
  if (!setting.enabled) return false
  const url = setting.webhookUrl.trim()
  if (!url) return false
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildCard(payload))
    })
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    const code = data.code ?? data.StatusCode
    return response.ok && (code === 0 || code === undefined)
  } catch (error) {
    console.warn('[feishu] 发送失败', error)
    return false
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
  if (!setting.enabled || !setting.webhookUrl.trim()) return false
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
