/**
 * src/utils/admin.ts
 * 职责：后台管理展示层公共工具 —— 日志动作/对象类型的中文与颜色映射、
 *       物品类型/状态映射、完整时间格式化、CSV 文件导出（Blob，带 BOM 防乱码）。
 * 依赖：@/types（OperationTarget、ItemType、ItemStatus）
 */
import type { OperationTarget, ItemType, ItemStatus } from '@/types'

/** 日志动作标识 → 中文文案 */
export const ACTION_LABELS: Record<string, string> = {
  'add-item': '发布物品',
  'update-item': '编辑物品',
  'pin-item': '置顶物品',
  'resolve-item': '标记已找回',
  'offline-item': '下架物品',
  'delete-item': '删除物品',
  'batch-offline-item': '批量下架物品',
  'batch-delete-item': '批量删除物品',
  'ban-user': '封禁用户',
  'unban-user': '解封用户',
  /** 历史动作：密码登录已移除，不再产生新记录，仅用于历史日志展示 */
  'reset-password': '重置密码',
  'grant-admin': '授予管理员',
  'add-news': '发布资讯',
  'update-news': '编辑资讯',
  'pin-news': '置顶资讯',
  'delete-news': '删除资讯',
  'pin-post': '置顶帖子',
  'delete-post': '删除帖子',
  'delete-reply': '删除回复',
  'approve-claim': '通过认领核验',
  'reject-claim': '拒绝认领申请',
  'return-claim': '确认归还归档'
}

/** 日志动作标识 → Arco 标签颜色 */
export const ACTION_COLORS: Record<string, string> = {
  'add-item': 'blue',
  'update-item': 'blue',
  'pin-item': 'orange',
  'resolve-item': 'green',
  'offline-item': 'gray',
  'delete-item': 'red',
  'batch-offline-item': 'gray',
  'batch-delete-item': 'red',
  'ban-user': 'red',
  'unban-user': 'green',
  /** 历史动作：密码登录已移除，仅用于历史日志展示 */
  'reset-password': 'orange',
  'grant-admin': 'blue',
  'add-news': 'blue',
  'update-news': 'blue',
  'pin-news': 'orange',
  'delete-news': 'red',
  'pin-post': 'orange',
  'delete-post': 'red',
  'delete-reply': 'red',
  'approve-claim': 'green',
  'reject-claim': 'red',
  'return-claim': 'blue'
}

/** 操作对象类型 → 中文 */
export const TARGET_LABELS: Record<OperationTarget, string> = {
  item: '物品',
  news: '资讯',
  post: '帖子',
  reply: '回复',
  user: '用户',
  claim: '认领'
}

/** 物品类型 → 中文 */
export const ITEM_TYPE_LABELS: Record<ItemType, string> = {
  lost: '寻物',
  found: '招领'
}

/** 物品状态 → 中文 */
export const ITEM_STATUS_LABELS: Record<ItemStatus, string> = {
  active: '进行中',
  resolved: '已认领',
  offline: '已下架',
  archived: '已归档'
}

/** 物品状态 → Arco 标签颜色 */
export const ITEM_STATUS_COLORS: Record<ItemStatus, string> = {
  active: 'blue',
  resolved: 'green',
  offline: 'gray',
  archived: 'gray'
}

/** 分类 → emoji（表格封面/占位） */
export const CATEGORY_EMOJI: Record<string, string> = {
  证件: '🪪',
  电子: '📱',
  书籍: '📚',
  衣物: '🧥',
  钥匙: '🔑',
  其他: '📦'
}

/** 取动作中文文案（未知动作回退原值） */
export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? action
}

/** 取动作标签颜色（未知动作回退灰色） */
export function actionColor(action: string): string {
  return ACTION_COLORS[action] ?? 'gray'
}

/** 完整时间：YYYY-MM-DD HH:mm */
export function formatFullTime(timestamp: number): string {
  const date = new Date(timestamp)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`
}

/**
 * 导出 CSV 文件（加 BOM，Excel 打开中文不乱码）
 * @param filename 文件名（无需扩展名）
 * @param headers 表头
 * @param rows 数据行（与表头顺序一致的字符串二维数组）
 */
export function downloadCsv(
  filename: string,
  headers: string[],
  rows: string[][]
): void {
  const escape = (cell: string): string => {
    const text = String(cell ?? '')
    // 含逗号、引号、换行时用双引号包裹，内部引号转义
    if (/[",\n\r]/.test(text)) {
      return `"${text.replace(/"/g, '""')}"`
    }
    return text
  }
  const lines = [headers, ...rows].map((line) => line.map(escape).join(','))
  const csv = `\uFEFF${lines.join('\r\n')}`
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `${filename}.csv`
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
