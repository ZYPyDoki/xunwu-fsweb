/**
 * src/utils/item.ts
 * 职责：失物 / 招领物品展示层的纯工具 —— 分类 emoji / 颜色 / 渐变映射、
 *       类型与状态文案、相对时间格式化、联系方式脱敏。
 *       供 ItemCard、ItemDetail、home 等复用，组件内不重复定义。
 * 依赖：@/types（ItemCategory / ItemType / LostItem）
 */
import type { ItemCategory, ItemType, LostItem } from '@/types'

/** 全部分类（发布表单 chip 选择器、后台筛选用） */
export const ITEM_CATEGORIES: ItemCategory[] = ['证件', '电子', '书籍', '衣物', '钥匙', '其他']

/** 分类 → emoji（卡片 / 封面占位图标） */
export const ITEM_CATEGORY_EMOJI: Record<ItemCategory, string> = {
  证件: '🪪',
  电子: '📱',
  书籍: '📚',
  衣物: '👕',
  钥匙: '🔑',
  其他: '📦'
}

/** 分类 → Arco 标签颜色 */
export const ITEM_CATEGORY_COLOR: Record<ItemCategory, string> = {
  证件: 'orange',
  电子: 'arcoblue',
  书籍: 'green',
  衣物: 'purple',
  钥匙: 'gold',
  其他: 'gray'
}

/** 分类 → 渐变背景（详情页封面占位使用） */
export const ITEM_CATEGORY_GRADIENT: Record<ItemCategory, string> = {
  证件: 'linear-gradient(135deg, #fff7e8 0%, #ffcf8b 100%)',
  电子: 'linear-gradient(135deg, #e8f3ff 0%, #bedaff 100%)',
  书籍: 'linear-gradient(135deg, #e8ffea 0%, #aff0b5 100%)',
  衣物: 'linear-gradient(135deg, #f5e8ff 0%, #d3a5ed 100%)',
  钥匙: 'linear-gradient(135deg, #fffbe8 0%, #ffe58a 100%)',
  其他: 'linear-gradient(135deg, #f2f3f5 0%, #e5e6eb 100%)'
}

/** 类型中文名 */
export function itemTypeText(type: ItemType): string {
  return type === 'lost' ? '寻物启事' : '招领信息'
}

export interface ItemStatusMeta {
  text: string
  color: string
}

/** 状态标签文案与颜色：寻物中（橙）/ 待认领（蓝）/ 已找回（灰）/ 已下架（灰） */
export function itemStatusMeta(item: Pick<LostItem, 'type' | 'status'>): ItemStatusMeta {
  if (item.status === 'resolved') return { text: '已找回', color: 'gray' }
  if (item.status === 'offline') return { text: '已下架', color: 'gray' }
  return item.type === 'lost'
    ? { text: '寻物中', color: 'orange' }
    : { text: '待认领', color: 'arcoblue' }
}

/** 相对时间：刚刚 / X分钟前 / X小时前 / X天前；超过 30 天回退为日期 */
export function formatTimeAgo(timestamp: number): string {
  const diff = Date.now() - timestamp
  if (diff < 60_000) return '刚刚'
  const minutes = Math.floor(diff / 60_000)
  if (minutes < 60) return `${minutes}分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days}天前`
  const date = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * 联系方式脱敏：手机号（11 位）→ 138****1234；
 * 微信号等其它文本 → 保留前 2 后 2（不足 4 字原样返回）。
 */
export function maskContact(contact: string): string {
  const trimmed = contact.trim()
  if (/^1[3-9]\d{9}$/.test(trimmed)) {
    return `${trimmed.slice(0, 3)}****${trimmed.slice(7)}`
  }
  if (trimmed.length <= 4) return trimmed
  return `${trimmed.slice(0, 2)}****${trimmed.slice(-2)}`
}
