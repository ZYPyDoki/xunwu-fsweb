/**
 * server/policy.ts
 * 职责：物品业务策略的单一出口 ——
 *   1) 敏感物品判定与公开侧脱敏（隐藏关键特征 / 图片 / 联系方式）；
 *   2) 超期自动下架；
 *   3) 发布或修改后的自动匹配与通知投递（只通知命中方，不做全量提醒）。
 * 路由层只调用这里，不各自实现规则。
 */
import db, { getSetting, mapItem, mapSubscription } from './db'
import {
  clearMatches,
  computeMatchesFor,
  matchSourceLabel,
  removeItemVectors,
  subscriptionHits
} from './matching'
import { pushNotification } from './notify'
import type { ItemCategory, ItemStatus, ItemType, LostItem, User } from '../src/types'

const DAY = 86_400_000

/** 敏感词：标题或描述命中即按敏感物品处理 */
const SENSITIVE_WORDS = [
  '证件', '身份证', '学生证', '校园卡', '银行卡', '驾驶证', '社保卡', '户口本', '护照',
  '钱包', '现金', '支票', '借条', '合同'
]

/** 敏感物品判定：证件类强制为敏感，其余按关键词 */
export function detectSensitive(category: string, title: string, description: string): boolean {
  if (category === '证件') return true
  const text = `${title} ${description}`
  return SENSITIVE_WORDS.some((word) => text.includes(word))
}

/** 公开侧脱敏：连续 4 位以上的数字 / 字母串（证件号、卡号、手机号）替换为 **** */
export function maskDigits(value: string): string {
  return value.replace(/[0-9A-Za-z]{4,}/g, '****')
}

/** 物品有效期（天），默认 30，可用 settings.item_expire_days 调整 */
export function expireDays(): number {
  const raw = Number(getSetting('item_expire_days', '30'))
  return Number.isFinite(raw) && raw >= 1 && raw <= 365 ? raw : 30
}

export function expireAtFromNow(): number {
  return Date.now() + expireDays() * DAY
}

export function itemTypeText(type: ItemType): string {
  return type === 'lost' ? '寻物启事' : '招领信息'
}

/** 通知里展示的物品名：敏感物品只给类别，不泄露标题 */
export function safeLabel(item: Pick<LostItem, 'title' | 'sensitive' | 'category'>): string {
  return item.sensitive ? `${item.category}类敏感物品（登录核验）` : `「${item.title}」`
}

export interface CancelledClaim {
  id: string
  claimantId: string
  itemId: string
}

/**
 * 撤销某物品上未完成的认领申请（待核验 / 已通过待归还）。
 * 用于物品下架、超期、重新上架与认领取消；返回被撤销的申请，便于通知申请人。
 */
export function cancelOpenClaims(itemId: string, note: string): CancelledClaim[] {
  const rows = db
    .prepare(
      `SELECT id, claimant_id FROM claims
       WHERE item_id = ? AND status IN ('pending','approved')`
    )
    .all(itemId) as { id: string; claimant_id: string }[]
  if (rows.length === 0) return []
  const update = db.prepare(
    `UPDATE claims SET status = 'cancelled', review_note = ?, reviewed_at = ?
     WHERE id = ? AND status IN ('pending','approved')`
  )
  const now = Date.now()
  rows.forEach((row) => update.run(note, now, row.id))
  return rows.map((row) => ({ id: row.id, claimantId: row.claimant_id, itemId }))
}

export interface ExpiredItem {
  id: string
  publisherId: string
  title: string
  type: ItemType
}

/** 超期自动下架：同步撤销未完成认领、清理匹配关系并通知相关人，返回本次被下架的物品 */
export function sweepExpired(): ExpiredItem[] {
  const rows = db
    .prepare(
      `SELECT id, publisher_id, title, type, sensitive, category FROM items
       WHERE status = 'active' AND expires_at IS NOT NULL AND expires_at < ?`
    )
    .all(Date.now()) as {
    id: string
    publisher_id: string
    title: string
    type: ItemType
    sensitive: number
    category: ItemCategory
  }[]
  if (rows.length === 0) return []
  const update = db.prepare(
    `UPDATE items SET status = 'offline', offline_reason = 'expired', claimed_by = NULL
     WHERE id = ? AND status = 'active'`
  )
  db.transaction(() => {
    rows.forEach((row) => {
      update.run(row.id)
      const cancelled = cancelOpenClaims(row.id, '物品已超期下架，申请已取消')
      clearMatches(row.id)
      removeItemVectors(row.id)
      const label = safeLabel({
        title: row.title,
        sensitive: Number(row.sensitive) === 1,
        category: row.category
      })
      cancelled.forEach((claim) => {
        pushNotification({
          userId: claim.claimantId,
          type: 'expire',
          title: '认领申请已取消',
          content: `${label} 已超期下架，您的申请已自动取消`,
          itemId: row.id,
          dedupeKey: `expire-claim:${claim.id}`
        })
      })
    })
  })()
  return rows.map((row) => ({
    id: row.id,
    publisherId: row.publisher_id,
    title: row.title,
    type: row.type
  }))
}

/** 超期通知：每个物品只提醒一次 */
export function notifyExpired(rows: ExpiredItem[]): void {
  rows.forEach((row) => {
    const lost = row.type === 'lost'
    pushNotification({
      userId: row.publisherId,
      type: 'expire',
      title: `「${row.title}」已超期自动下架`,
      content: lost
        ? '超过有效期未找回，系统已自动下架；仍可重新上架继续寻找'
        : '超过有效期未认领，系统已自动下架；仍需招领可重新上架',
      itemId: row.id,
      dedupeKey: `expire:${row.id}`
    })
  })
}

/** 超期下架 + 通知（定时任务与物品接口都会调用，保证结果即时生效） */
export function runExpiry(): number {
  const rows = sweepExpired()
  if (rows.length > 0) {
    notifyExpired(rows)
    console.log(`[expiry] 自动下架 ${rows.length} 条超期物品`)
  }
  return rows.length
}

/**
 * 按查看者裁剪物品信息：
 * - 发布者 / 管理员：全量（含隐藏特征、图片、联系方式）；
 * - 核验通过的认领人：可见图片与联系方式，用于交接;
 * - 其他访客：敏感物品隐藏关键特征、图片、联系方式。
 */
export function serializeItem(row: Record<string, unknown>, viewer?: User | null): LostItem {
  const item = mapItem(row)
  const isOwner = Boolean(viewer && viewer.id === item.publisherId)
  const isAdmin = viewer?.role === 'admin'
  const full = isOwner || isAdmin

  if (!item.sensitive) {
    if (!full) item.secret = ''
    return item
  }

  if (full) return item

  const approved = Boolean(
    viewer &&
      db
        .prepare(
          `SELECT 1 FROM claims WHERE item_id = ? AND claimant_id = ? AND status IN ('approved','returned')`
        )
        .get(item.id, viewer.id)
  )

  item.title = maskDigits(item.title)
  item.description = maskDigits(item.description)
  if (!approved) {
    item.image = null
    item.contact = ''
    item.contactOpenId = ''
    // 敏感物品不走「一键私聊」，必须先通过认领核验
    item.publisherOpenId = ''
  }
  item.secret = ''
  return item
}

/**
 * 用户是否接受匹配推送：个人中心的「接收飞书私聊提醒」开关同时管控匹配推送通知，
 * 关闭后不再产生任何 match 类型推送（含语义匹配 / 向量匹配命中与订阅命中）。
 */
function matchNotifyAllowed(userId: string): boolean {
  const row = db
    .prepare('SELECT notify_feishu FROM users WHERE id = ?')
    .get(userId) as { notify_feishu: number } | undefined
  return Boolean(row) && Number(row?.notify_feishu) !== 0
}

/** 发布 / 修改后重新匹配并通知命中方（订阅命中 + 既有物品被匹配） */
export async function announceItem(itemId: string): Promise<void> {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId) as
    | Record<string, unknown>
    | undefined
  if (!row) return
  const item = mapItem(row)
  if (item.status !== 'active') return

  const pairs = await computeMatchesFor(itemId)
  if (pairs.length > 0) {
    // 新物品的发布者：合并成一条通知，避免逐条打扰；每条标注命中来源（语义 / 向量 / 两者）
    if (matchNotifyAllowed(item.publisherId)) {
      const lines = pairs
        .slice(0, 3)
        .map(
          (pair) =>
            `${safeLabel(pair.item)}（匹配度 ${pair.score}%，${matchSourceLabel(pair.sources)}）`
        )
      const targetKey = pairs
        .map((pair) => pair.item.id)
        .sort()
        .join(',')
      pushNotification({
        userId: item.publisherId,
        type: 'match',
        title: `你的${itemTypeText(item.type)}有 ${pairs.length} 条新的可能匹配`,
        content: lines.join('；'),
        itemId: item.id,
        dedupeKey: `match:${item.id}:${targetKey}`
      })
    }

    // 被匹配到的既有物品发布者：各自收到一条，标题与内容均标注命中来源
    pairs.forEach((pair) => {
      if (!matchNotifyAllowed(pair.item.publisherId)) return
      const sourceLabel = matchSourceLabel(pair.sources)
      pushNotification({
        userId: pair.item.publisherId,
        type: 'match',
        title: `你的${itemTypeText(pair.item.type)}有新的可能匹配（${sourceLabel}）`,
        content: `${safeLabel(item)}（匹配度 ${pair.score}%，命中来源：${sourceLabel}）`,
        itemId: pair.item.id,
        dedupeKey: `match:${pair.item.id}:${item.id}`
      })
    })
  }

  // 订阅命中：只有订阅者关心的类型 / 分类 / 关键词 / 地点都命中才提醒
  const subs = db
    .prepare('SELECT * FROM subscriptions WHERE enabled = 1')
    .all() as Record<string, unknown>[]
  subs.map(mapSubscription).forEach((sub) => {
    if (sub.userId === item.publisherId) return
    if (!subscriptionHits(sub, item)) return
    if (!matchNotifyAllowed(sub.userId)) return
    pushNotification({
      userId: sub.userId,
      type: 'match',
      title: '订阅命中：有新的相关物品',
      content: `${safeLabel(item)} · ${item.category} · ${item.location}`,
      itemId: item.id,
      dedupeKey: `sub:${sub.id}:${item.id}`
    })
  })
}

/** 物品状态流转的合法目标：认领核验只能走 claims 流程 */
export function assertStatusTransition(
  from: ItemStatus,
  to: ItemStatus
): { ok: true } | { ok: false; message: string } {
  if (to === 'resolved') {
    return { ok: false, message: '请通过认领核验流程完成认领' }
  }
  if (to === 'archived') {
    return { ok: false, message: '归档由归还确认自动完成' }
  }
  if (from === 'archived') {
    return { ok: false, message: '已归档物品不可再变更状态' }
  }
  return { ok: true }
}

export type { ItemCategory }
