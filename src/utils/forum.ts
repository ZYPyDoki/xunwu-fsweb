/**
 * src/utils/forum.ts
 * 职责：论坛展示层纯工具 —— 板块常量、头像 emoji/底色哈希、
 *       相对时间格式化、正文摘要提取。供 PostCard / PostDetail / ForumList 复用。
 * 依赖：@/types（Board）
 */
import type { Board } from '@/types'

/** 全部板块（含“全部”，用于筛选） */
export const BOARD_FILTERS: Array<'all' | Board> = [
  'all',
  '综合讨论',
  '失物求助',
  '招领反馈',
  '灌水闲聊'
]

/** 板块 → Arco 标签颜色 */
export const BOARD_COLOR: Record<Board, string> = {
  综合讨论: 'blue',
  失物求助: 'orange',
  招领反馈: 'green',
  灌水闲聊: 'purple'
}

/** 头像 emoji 池（按 userId 哈希选取） */
const AVATAR_EMOJIS = ['🐱', '🐶', '🦊', '🐼', '🐨', '🦁', '🐸', '🐵', '🐰', '🐯']

/** 头像底色池（HSL 柔和色，按 userId 哈希选取） */
const AVATAR_HUES = [210, 280, 145, 25, 340, 190, 95, 315, 170, 50]

/** 简单字符串哈希（djb2 变体，输出非负整数） */
export function hashString(input: string): number {
  let hash = 5381
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 33) ^ input.charCodeAt(i)
  }
  return Math.abs(hash)
}

/** 按 userId 取头像 emoji */
export function pickAvatarEmoji(userId: string): string {
  return AVATAR_EMOJIS[hashString(userId) % AVATAR_EMOJIS.length]
}

/** 按 userId 取头像底色（HSL） */
export function pickAvatarColor(userId: string): string {
  const hue = AVATAR_HUES[hashString(userId) % AVATAR_HUES.length]
  return `hsl(${hue}, 70%, 88%)`
}

/**
 * 相对时间：刚刚 / X分钟前 / X小时前 / X天前；超过 7 天显示 MM-DD
 */
export function formatRelativeTime(timestamp: number): string {
  const diff = Date.now() - timestamp
  const minute = 60000
  const hour = 60 * minute
  const day = 24 * hour

  if (diff < minute) return '刚刚'
  if (diff < hour) return `${Math.floor(diff / minute)}分钟前`
  if (diff < day) return `${Math.floor(diff / hour)}小时前`
  if (diff < 7 * day) return `${Math.floor(diff / day)}天前`

  const date = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/** 提取摘要：折叠换行、按最大长度截断 */
export function makeExcerpt(content: string, max = 60): string {
  const flat = content.replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max)}…` : flat
}
