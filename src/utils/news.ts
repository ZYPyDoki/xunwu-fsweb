/**
 * src/utils/news.ts
 * 职责：资讯展示层的纯工具 —— 标签 emoji/颜色映射、时间格式化。
 *       供 NewsCard、NewsDetail 等组件复用，组件内不重复定义。
 * 依赖：@/types（NewsTag）
 */
import type { NewsTag } from '@/types'

/** 标签 → emoji 封面映射 */
export const NEWS_TAG_EMOJI: Record<NewsTag, string> = {
  通知公告: '📢',
  校园活动: '🎉',
  安全提醒: '⚠️',
  失物招领: '🔍'
}

/** 标签 → Arco 标签颜色映射 */
export const NEWS_TAG_COLOR: Record<NewsTag, string> = {
  通知公告: 'blue',
  校园活动: 'green',
  安全提醒: 'orange',
  失物招领: 'purple'
}

/** 标签 → 封面渐变背景（详情页使用） */
export const NEWS_TAG_GRADIENT: Record<NewsTag, string> = {
  通知公告: 'linear-gradient(135deg, #e8f3ff 0%, #bedaff 100%)',
  校园活动: 'linear-gradient(135deg, #e8ffea 0%, #aff0b5 100%)',
  安全提醒: 'linear-gradient(135deg, #fff7e8 0%, #ffcf8b 100%)',
  失物招领: 'linear-gradient(135deg, #f5e8ff 0%, #d3a5ed 100%)'
}

/** 格式化为 MM-DD HH:mm */
export function formatNewsTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes()
  )}`
}

/** 格式化为完整日期 YYYY-MM-DD HH:mm */
export function formatFullTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`
}
