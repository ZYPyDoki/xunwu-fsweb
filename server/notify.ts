/**
 * server/notify.ts
 * 职责：飞书群机器人通知（服务端代理，避免浏览器跨域限制）。
 * 配置保存在 settings 表，由管理员在个人中心维护；
 * 发送失败只记录服务端日志，不影响主业务。
 */
import db, { getSetting } from './db'
import type { News, Post, Reply, User } from '../src/types'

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

/** 业务通知：全部异步触发，不阻塞接口响应 */
export function notifyNewPost(post: Post): void {
  void sendFeishuCard({
    title: '📝 论坛有新帖发布',
    template: 'blue',
    content: `**${post.title}**\n板块：${post.board}\n发布人：${post.authorName}`
  })
}

export function notifyNewReply(reply: Reply, postTitle: string): void {
  void sendFeishuCard({
    title: '💬 帖子收到新回复',
    template: 'green',
    content: `**${postTitle}**\n回复人：${reply.authorName}\n内容：${reply.content.slice(0, 80)}`
  })
}

export function notifyUserBanned(user: User): void {
  void sendFeishuCard({
    title: '⛔ 有用户被封禁',
    template: 'red',
    content: `**${user.nickname}**（${user.studentId}）\n学院 / 班级：${user.college} · ${user.className}`
  })
}

export function notifyNewsPublished(news: News): void {
  void sendFeishuCard({
    title: '📰 校园资讯更新',
    template: 'orange',
    content: `**${news.title}**\n标签：${news.tag}\n发布人：${news.author}`
  })
}
