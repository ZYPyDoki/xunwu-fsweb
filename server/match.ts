/**
 * server/match.ts
 * 职责：失物 / 招领自动匹配引擎。
 * 打分维度：分类（硬条件）+ 时间接近度 + 地点相似度 + 特征词命中，总分 100。
 * 规则：
 *   - 只匹配「异类型 + 同分类 + 进行中 + 未超期 + 非同一发布者」的物品；
 *   - 特征词与地点都没有任何关联时直接丢弃（避免同分类刷屏）；
 *   - 阈值默认 65，可用 settings.match_threshold 调整；
 *   - 敏感物品的隐藏特征（secret）不参与匹配，只用于认领核验。
 */
import db, { generateId, getSetting, mapItem } from './db'
import type { ItemCategory, ItemType, LostItem, Subscription } from '../src/types'

const DAY = 86_400_000

/** 高频无区分度词：不参与特征比对 */
const STOP_WORDS = new Set([
  '物品', '一个', '有人', '捡到', '丢失', '寻找', '招领', '失物', '启事',
  '谢谢', '帮忙', '看到', '请问', '同学', '今天', '昨天', '本人', '联系',
  '这个', '那个', '什么', '哪里', '怎么', '可以', '没有', '已经', '还有'
])

export interface MatchableItem {
  id: string
  type: ItemType
  category: ItemCategory
  title: string
  description: string
  location: string
  time: string
}

export interface ScoreResult {
  score: number
  reasons: string[]
}

/** 提取比对词：英文数字串整体成词，中文按二元组切分 */
export function tokenize(text: string): Set<string> {
  const tokens = new Set<string>()
  const normalized = (text || '')
    .toLowerCase()
    .replace(/[\s,，。.、;；:：!！?？()（）【】[\]"'“”‘’·\-_/\\|]+/g, ' ')
  for (const word of normalized.split(' ')) {
    if (!word) continue
    const latin = word.match(/[a-z0-9]+/g) ?? []
    for (const item of latin) {
      if (item.length >= 2) tokens.add(item)
    }
    const cjk = word.replace(/[^\u4e00-\u9fa5]/g, '')
    if (cjk.length === 1) tokens.add(cjk)
    for (let i = 0; i + 2 <= cjk.length; i += 1) {
      const gram = cjk.slice(i, i + 2)
      if (!STOP_WORDS.has(gram)) tokens.add(gram)
    }
  }
  return tokens
}

function sharedTokens(a: Set<string>, b: Set<string>): string[] {
  const shared: string[] = []
  a.forEach((token) => {
    if (b.has(token)) shared.push(token)
  })
  return shared
}

function parseTime(value: string): number {
  const parsed = new Date(value).getTime()
  return Number.isNaN(parsed) ? 0 : parsed
}

/** 两物品匹配打分；不满足硬条件返回 null */
export function scorePair(a: MatchableItem, b: MatchableItem): ScoreResult | null {
  if (a.type === b.type) return null
  if (a.category !== b.category) return null

  let score = 40
  const reasons = [`同分类：${a.category}`]

  // 时间：相差越近分越高
  const at = parseTime(a.time)
  const bt = parseTime(b.time)
  if (at && bt) {
    const diffDays = Math.abs(at - bt) / DAY
    const timeScore = diffDays <= 1 ? 25 : diffDays <= 3 ? 20 : diffDays <= 7 ? 12 : diffDays <= 14 ? 6 : 0
    if (timeScore > 0) {
      score += timeScore
      const days = Math.max(1, Math.round(diffDays))
      reasons.push(`时间相近：相差 ${days} 天`)
    }
  }

  // 地点：完全一致 > 多个共同词 > 单个共同词
  const locA = a.location.trim().toLowerCase()
  const locB = b.location.trim().toLowerCase()
  let locationScore = 0
  if (locA && locA === locB) {
    locationScore = 20
    reasons.push(`地点一致：${a.location}`)
  } else {
    const sharedLoc = sharedTokens(tokenize(locA), tokenize(locB))
    if (sharedLoc.length >= 2) {
      locationScore = 14
      reasons.push(`地点相近：${sharedLoc.slice(0, 2).join('、')}`)
    } else if (sharedLoc.length === 1) {
      locationScore = 8
      reasons.push(`地点相关：${sharedLoc[0]}`)
    }
  }
  score += locationScore

  // 特征：标题 + 公开描述的词命中（隐藏特征不参与）
  const sharedFeature = sharedTokens(
    tokenize(`${a.title} ${a.description}`),
    tokenize(`${b.title} ${b.description}`)
  )
  const featureScore =
    sharedFeature.length >= 3 ? 15 : sharedFeature.length === 2 ? 10 : sharedFeature.length === 1 ? 6 : 0
  if (featureScore > 0) {
    score += featureScore
    reasons.push(`特征命中：${sharedFeature.slice(0, 3).join('、')}`)
  }

  // 只有分类和时间相近、却没有任何特征/地点关联：不视为匹配，避免打扰
  if (featureScore === 0 && locationScore < 14) return null

  return { score, reasons }
}

export function matchThreshold(): number {
  const raw = Number(getSetting('match_threshold', '65'))
  return Number.isFinite(raw) && raw >= 30 && raw <= 100 ? raw : 65
}

export interface MatchPair {
  item: LostItem
  score: number
  reasons: string[]
}

/**
 * 为指定物品重新计算匹配（幂等）：先清掉与它相关的旧结果，再写入新的 Top 5。
 * 返回命中的对方物品，供通知与前端展示。
 */
export function computeMatchesFor(itemId: string): MatchPair[] {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId) as
    | Record<string, unknown>
    | undefined
  db.prepare('DELETE FROM matches WHERE item_id = ? OR target_id = ?').run(itemId, itemId)
  if (!row) return []

  const item = mapItem(row)
  if (item.status !== 'active') return []
  if (item.expiresAt !== null && item.expiresAt !== undefined && item.expiresAt < Date.now()) {
    return []
  }

  const candidates = db
    .prepare(
      `SELECT * FROM items
       WHERE id <> ? AND type <> ? AND category = ? AND status = 'active'
         AND publisher_id <> ?
         AND (expires_at IS NULL OR expires_at > ?)`
    )
    .all(item.id, item.type, item.category, item.publisherId, Date.now()) as Record<string, unknown>[]

  const threshold = matchThreshold()
  const pairs: MatchPair[] = []
  for (const candidate of candidates) {
    const target = mapItem(candidate)
    const result = scorePair(item, target)
    if (result && result.score >= threshold) {
      pairs.push({ item: target, score: result.score, reasons: result.reasons })
    }
  }
  pairs.sort((a, b) => b.score - a.score)
  const top = pairs.slice(0, 5)

  const insert = db.prepare(
    `INSERT OR REPLACE INTO matches (id, item_id, target_id, score, reasons, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  )
  const now = Date.now()
  db.transaction(() => {
    top.forEach((pair) => {
      insert.run(
        generateId('MT'),
        item.id,
        pair.item.id,
        pair.score,
        JSON.stringify(pair.reasons),
        now
      )
    })
  })()

  return top
}

/** 读取某物品的全部匹配（双向），附带对方物品的公开信息 */
export function matchesOf(itemId: string): { matchId: string; score: number; reasons: string[]; item: LostItem }[] {
  const rows = db
    .prepare(
      `SELECT m.id AS match_id, m.score, m.reasons, m.item_id, m.target_id
       FROM matches m
       WHERE m.item_id = ? OR m.target_id = ?
       ORDER BY m.score DESC`
    )
    .all(itemId, itemId) as Record<string, unknown>[]

  const result: { matchId: string; score: number; reasons: string[]; item: LostItem }[] = []
  for (const row of rows) {
    const otherId = String(row.item_id) === itemId ? String(row.target_id) : String(row.item_id)
    const other = db.prepare('SELECT * FROM items WHERE id = ?').get(otherId) as
      | Record<string, unknown>
      | undefined
    if (!other) continue
    const item = mapItem(other)
    if (item.status !== 'active') continue
    let reasons: string[] = []
    try {
      const parsed = JSON.parse(String(row.reasons || '[]')) as unknown
      if (Array.isArray(parsed)) reasons = parsed.map(String)
    } catch {
      reasons = []
    }
    result.push({
      matchId: String(row.match_id),
      score: Number(row.score),
      reasons,
      item
    })
  }
  return result
}

/** 订阅是否命中该物品：类型 + 分类 + 关键词 + 地点 */
export function subscriptionHits(sub: Subscription, item: LostItem): boolean {
  if (!sub.enabled) return false
  if (sub.type !== 'all' && sub.type !== item.type) return false
  if (sub.category !== 'all' && sub.category !== item.category) return false
  if (sub.keyword.trim()) {
    const haystack = `${item.title} ${item.description}`.toLowerCase()
    const hit = sub.keyword
      .toLowerCase()
      .split(/[\s,，、]+/)
      .filter(Boolean)
      .some((word) => haystack.includes(word))
    if (!hit) return false
  }
  if (sub.location.trim()) {
    const haystack = item.location.toLowerCase()
    const hit = sub.location
      .toLowerCase()
      .split(/[\s,，、]+/)
      .filter(Boolean)
      .some((word) => haystack.includes(word))
    if (!hit) return false
  }
  return true
}
