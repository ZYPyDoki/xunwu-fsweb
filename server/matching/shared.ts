/**
 * server/matching/shared.ts
 * 匹配引擎共用工具：词切分、词重叠、候选物品查询、匹配结果读写、订阅命中判断。
 * 不包含任何具体打分逻辑（旧版在 legacy.ts，语义版在 semantic.ts）。
 */
import db, { generateId, mapItem } from '../db'
import type { LostItem, MatchSource, Subscription } from '../../src/types'
import { mergeMatchSources, parseMatchSources } from './sources'
import type { MatchPair } from './types'

const DAY = 86_400_000

/** 高频无区分度词：不参与特征比对 */
const STOP_WORDS = new Set([
  '物品', '一个', '有人', '捡到', '丢失', '寻找', '招领', '失物', '启事',
  '谢谢', '帮忙', '看到', '请问', '同学', '今天', '昨天', '本人', '联系',
  '这个', '那个', '什么', '哪里', '怎么', '可以', '没有', '已经', '还有'
])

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

export function sharedTokens(a: Set<string>, b: Set<string>): string[] {
  const shared: string[] = []
  a.forEach((token) => {
    if (b.has(token)) shared.push(token)
  })
  return shared
}

/** 参与匹配向量化的物品文本：标题 + 公开描述（隐藏特征 secret 不参与） */
export function itemText(item: Pick<LostItem, 'title' | 'description'>): string {
  const title = (item.title || '').trim()
  const description = (item.description || '').trim()
  return description ? `${title}。${description}` : title
}

export function parseTime(value: string): number {
  const parsed = new Date(value).getTime()
  return Number.isNaN(parsed) ? 0 : parsed
}

export function timeDiffDays(a: string, b: string): number | null {
  const at = parseTime(a)
  const bt = parseTime(b)
  if (!at || !bt) return null
  return Math.abs(at - bt) / DAY
}

export function loadItem(itemId: string): LostItem | null {
  const row = db.prepare('SELECT * FROM items WHERE id = ?').get(itemId) as
    | Record<string, unknown>
    | undefined
  return row ? mapItem(row) : null
}

/** 仅返回可参与匹配的物品（进行中、未超期） */
export function loadActiveItem(itemId: string): LostItem | null {
  const item = loadItem(itemId)
  if (!item) return null
  if (item.status !== 'active') return null
  if (item.expiresAt !== null && item.expiresAt !== undefined && item.expiresAt < Date.now()) {
    return null
  }
  return item
}

/**
 * 候选：另一方「未匹配成功」的记录 —— 异类型、同分类、状态仍为进行中（active）、未超期、非同一发布者。
 * 丢失 / 捡到任一方新提交都会走这里，因此历史提交但当时没匹配上的记录会在另一方出现后被重新比对；
 * 已经通过核验认领（resolved）/ 下架（offline）/ 归档（archived）的记录不再参与匹配。
 */
export function loadCandidates(item: LostItem): LostItem[] {
  const oppositeType = item.type === 'lost' ? 'found' : 'lost'
  const rows = db
    .prepare(
      `SELECT * FROM items
       WHERE id <> ? AND type = ? AND category = ? AND status = 'active'
         AND publisher_id <> ?
         AND (expires_at IS NULL OR expires_at > ?)`
    )
    .all(item.id, oppositeType, item.category, item.publisherId, Date.now()) as Record<
    string,
    unknown
  >[]
  return rows.map(mapItem)
}

export function clearMatches(itemId: string): void {
  db.prepare('DELETE FROM matches WHERE item_id = ? OR target_id = ?').run(itemId, itemId)
}

export interface MatchRecord {
  itemId: string
  targetId: string
  score: number
  reasons: string[]
  sources?: MatchSource[]
}

const insertMatchStmt = db.prepare(
  `INSERT OR REPLACE INTO matches (id, item_id, target_id, score, reasons, sources, created_at)
   VALUES (?, ?, ?, ?, ?, ?, ?)`
)

/** 统一写入匹配行：分数取整、来源按固定顺序归一化去重 */
function writeMatchRecords(records: MatchRecord[], now: number): void {
  records.forEach((record) => {
    insertMatchStmt.run(
      generateId('MT'),
      record.itemId,
      record.targetId,
      Math.round(record.score),
      JSON.stringify(record.reasons),
      JSON.stringify(mergeMatchSources(record.sources)),
      now
    )
  })
}

/** 写入匹配结果（Top 5），先清掉该物品相关的旧结果 */
export function replaceMatches(itemId: string, pairs: MatchPair[]): void {
  clearMatches(itemId)
  const records = pairs.slice(0, 5).map((pair) => ({
    itemId,
    targetId: pair.item.id,
    score: pair.score,
    reasons: pair.reasons,
    sources: pair.sources
  }))
  db.transaction(() => writeMatchRecords(records, Date.now()))()
}

/** 全量写入匹配结果（先清空整表，供管理员全量重算使用，避免逐条清理丢失双向匹配） */
export function replaceAllMatches(records: MatchRecord[]): void {
  const now = Date.now()
  db.transaction(() => {
    db.prepare('DELETE FROM matches').run()
    writeMatchRecords(records, now)
  })()
}

/** 读取某物品的全部匹配（双向），附带对方物品的公开信息 */
export function matchesOf(itemId: string): {
  matchId: string
  score: number
  reasons: string[]
  sources: MatchSource[]
  item: LostItem
}[] {
  const rows = db
    .prepare(
      `SELECT m.id AS match_id, m.score, m.reasons, m.sources, m.item_id, m.target_id
       FROM matches m
       WHERE m.item_id = ? OR m.target_id = ?
       ORDER BY m.score DESC`
    )
    .all(itemId, itemId) as Record<string, unknown>[]

  const result: {
    matchId: string
    score: number
    reasons: string[]
    sources: MatchSource[]
    item: LostItem
  }[] = []
  for (const row of rows) {
    const otherId = String(row.item_id) === itemId ? String(row.target_id) : String(row.item_id)
    const other = db.prepare('SELECT * FROM items WHERE id = ?').get(otherId) as
      | Record<string, unknown>
      | undefined
    if (!other) continue
    const item = mapItem(other)
    if (item.status !== 'active') continue
    if (item.expiresAt !== null && item.expiresAt !== undefined && item.expiresAt < Date.now()) {
      continue
    }
    let reasons: string[] = []
    try {
      const parsed = JSON.parse(String(row.reasons || '[]')) as unknown
      if (Array.isArray(parsed)) reasons = parsed.map(String)
    } catch {
      reasons = []
    }
    const sources = parseMatchSources(row.sources)
    result.push({
      matchId: String(row.match_id),
      score: Number(row.score),
      reasons,
      sources,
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
