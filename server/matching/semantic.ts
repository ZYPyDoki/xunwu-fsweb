/**
 * server/matching/semantic.ts
 * 新版语义匹配引擎：bge-base-zh-v1.5 描述余弦相似度 + 名称 / 地点 / 时间 / 类别规则。
 *
 * 打分（满分 100）：
 *   语义 82 + 名称 6 + 地点 7 + 时间 5
 *   - 硬过滤：异类型、同分类、进行中、未超期、非同一发布者；
 *   - 语义分：标题 + 描述文本经 bge 向量化后的余弦相似度，归一化到 0-1；
 *   - 名称分：标题词重叠（Dice）/ 包含关系；
 *   - 地点 / 时间接近度按 sim² 计分：相似度高时正常加分，相似度低时权重迅速衰减，
 *     避免用户忘记时间或地点表达不准导致真实匹配被拖累（低相似仅不加分，不扣分）；
 *   - 语义余弦低于 0.60 且名称不高度相似 → 直接丢弃；余弦低于 0.55 → 直接丢弃。
 */
import crypto from 'node:crypto'
import db from '../db'
import type { LostItem } from '../../src/types'
import { MATCH_MODEL_ID, cosineSimilarity, embedTexts } from './embedder'
import {
  clearMatches,
  loadActiveItem,
  loadCandidates,
  replaceMatches,
  sharedTokens,
  timeDiffDays,
  tokenize
} from './shared'
import type { ComputeOptions, MatchEngine, MatchPair, ScoreResult } from './types'

/** 各维度权重（合计 100） */
export const SEMANTIC_WEIGHTS = {
  semantic: 82,
  name: 6,
  location: 7,
  time: 5
} as const

/** bge 中文文本余弦区间：无关约 0.5，相关约 0.72+，映射到 0-1 */
const COSINE_FLOOR = 0.45
const COSINE_CEIL = 0.9
/** 语义最低门槛 */
const MIN_COSINE = 0.6
const RELAXED_MIN_COSINE = 0.55
const STRONG_NAME = 0.75

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** 参与向量化的文本：标题 + 公开描述（隐藏特征 secret 不参与） */
export function semanticText(item: Pick<LostItem, 'title' | 'description'>): string {
  const title = (item.title || '').trim()
  const description = (item.description || '').trim()
  return description ? `${title}。${description}` : title
}

/** 名称相似度：完全一致 / 包含关系 / 词重叠（Dice） */
export function nameSimilarity(
  a: string,
  b: string
): { sim: number; shared: string[] } {
  const x = a.trim().toLowerCase()
  const y = b.trim().toLowerCase()
  if (!x || !y) return { sim: 0, shared: [] }
  if (x === y) return { sim: 1, shared: [a] }
  if (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x))) {
    return { sim: 0.9, shared: [a.length <= b.length ? a : b] }
  }
  const tokensA = tokenize(x)
  const tokensB = tokenize(y)
  const shared = sharedTokens(tokensA, tokensB)
  if (shared.length === 0) {
    // 单字兜底：如“杯”“伞”这类单字标题
    const charsA = new Set(Array.from(x))
    const common = Array.from(y).filter((ch) => charsA.has(ch))
    if (common.length === 0) return { sim: 0, shared: [] }
    return { sim: 0.2, shared: [common[0]] }
  }
  const dice = (2 * shared.length) / (tokensA.size + tokensB.size)
  return { sim: Math.min(1, dice), shared }
}

/** 地点接近度：一致 1 / 包含 0.85 / 多词重叠 0.7 / 单词重叠 0.4 */
export function locationSimilarity(
  a: string,
  b: string
): { sim: number; label: string } {
  const x = a.trim().toLowerCase()
  const y = b.trim().toLowerCase()
  if (!x || !y) return { sim: 0, label: '' }
  if (x === y) return { sim: 1, label: `地点一致：${a}` }
  if (x.length >= 2 && y.length >= 2 && (x.includes(y) || y.includes(x))) {
    return { sim: 0.85, label: `地点相近：${a} / ${b}` }
  }
  const shared = sharedTokens(tokenize(x), tokenize(y))
  if (shared.length >= 2) {
    return { sim: 0.7, label: `地点相近：${shared.slice(0, 2).join('、')}` }
  }
  if (shared.length === 1) return { sim: 0.4, label: `地点相关：${shared[0]}` }
  return { sim: 0, label: '' }
}

/** 时间接近度：1 天内 1 / 3 天内 0.8 / 7 天内 0.55 / 14 天内 0.3 / 30 天内 0.12 */
export function timeSimilarity(
  aTime: string,
  bTime: string
): { sim: number; label: string } {
  const days = timeDiffDays(aTime, bTime)
  if (days === null) return { sim: 0, label: '' }
  const rounded = Math.max(1, Math.round(days))
  if (days <= 1) return { sim: 1, label: `时间相近：相差 ${rounded} 天` }
  if (days <= 3) return { sim: 0.8, label: `时间相近：相差 ${rounded} 天` }
  if (days <= 7) return { sim: 0.55, label: `时间相近：相差 ${rounded} 天` }
  if (days <= 14) return { sim: 0.3, label: `时间相差 ${rounded} 天` }
  if (days <= 30) return { sim: 0.12, label: `时间相差 ${rounded} 天` }
  return { sim: 0, label: '' }
}

/** 单对物品的语义综合打分（纯函数，便于测试） */
export function scoreSemanticPair(
  a: LostItem,
  b: LostItem,
  cosine: number
): ScoreResult | null {
  if (a.type === b.type) return null
  if (a.category !== b.category) return null
  if (cosine < RELAXED_MIN_COSINE) return null

  const name = nameSimilarity(a.title, b.title)
  if (cosine < MIN_COSINE && name.sim < STRONG_NAME) return null

  const sensitive = Boolean(a.sensitive || b.sensitive)
  const semanticNorm = clamp(
    (cosine - COSINE_FLOOR) / (COSINE_CEIL - COSINE_FLOOR),
    0,
    1
  )
  const loc = locationSimilarity(a.location, b.location)
  const time = timeSimilarity(a.time, b.time)

  const semanticScore = semanticNorm * SEMANTIC_WEIGHTS.semantic
  const nameScore = name.sim * SEMANTIC_WEIGHTS.name
  // 高相似度正常计分，低相似度权重按平方衰减
  const locationScore = loc.sim * loc.sim * SEMANTIC_WEIGHTS.location
  const timeScore = time.sim * time.sim * SEMANTIC_WEIGHTS.time
  const score = Math.min(100, semanticScore + nameScore + locationScore + timeScore)

  const reasons: string[] = [
    `同分类：${a.category}`,
    `语义相似度：${Math.round(cosine * 100)}%`
  ]
  if (name.sim > 0.25) {
    reasons.push(
      sensitive || name.shared.length === 0
        ? '名称匹配'
        : `名称匹配：${name.shared.slice(0, 3).join('、')}`
    )
  }
  if (loc.sim > 0) {
    reasons.push(sensitive ? '地点接近' : loc.label)
  }
  // 时间差较大时不展示“相差很多天”的负面理由，仅作为低权重加分项
  if (time.sim >= 0.55) reasons.push(time.label)

  return { score: Math.round(score), reasons }
}

/* ----------------------------- 向量缓存 ----------------------------- */

function hashText(text: string): string {
  return crypto.createHash('sha1').update(`${MATCH_MODEL_ID}\n${text}`).digest('hex')
}

function readCachedVector(itemId: string, hash: string): number[] | null {
  const row = db
    .prepare('SELECT model, text_hash, vector FROM item_embeddings WHERE item_id = ?')
    .get(itemId) as { model: string; text_hash: string; vector: string } | undefined
  if (!row || row.model !== MATCH_MODEL_ID || row.text_hash !== hash) return null
  try {
    const parsed = JSON.parse(row.vector) as unknown
    if (!Array.isArray(parsed) || parsed.length === 0) return null
    return parsed.map(Number)
  } catch {
    return null
  }
}

function writeCachedVector(itemId: string, hash: string, vector: number[]): void {
  db.prepare(
    `INSERT INTO item_embeddings (item_id, model, text_hash, vector, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET
       model = excluded.model,
       text_hash = excluded.text_hash,
       vector = excluded.vector,
       updated_at = excluded.updated_at`
  ).run(itemId, MATCH_MODEL_ID, hash, JSON.stringify(vector), Date.now())
}

async function vectorsFor(items: LostItem[]): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>()
  const missing: { item: LostItem; text: string; hash: string }[] = []
  for (const item of items) {
    const text = semanticText(item)
    const hash = hashText(text)
    const cached = readCachedVector(item.id, hash)
    if (cached) {
      result.set(item.id, cached)
    } else {
      missing.push({ item, text, hash })
    }
  }
  if (missing.length === 0) return result

  const vectors = await embedTexts(missing.map((entry) => entry.text))
  db.transaction(() => {
    missing.forEach((entry, index) => {
      const vector = vectors[index]
      if (!vector || vector.length === 0) return
      writeCachedVector(entry.item.id, entry.hash, vector)
      result.set(entry.item.id, vector)
    })
  })()
  return result
}

/* ----------------------------- 引擎入口 ----------------------------- */

export async function computeSemanticMatches(
  itemId: string,
  threshold: number,
  options: ComputeOptions = {}
): Promise<MatchPair[]> {
  const persist = options.persist !== false
  if (persist) clearMatches(itemId)
  const item = loadActiveItem(itemId)
  if (!item) return []

  const candidates = loadCandidates(item)
  if (candidates.length === 0) return []

  const vectorMap = await vectorsFor([item, ...candidates])
  const base = vectorMap.get(item.id)
  if (!base) return []

  const pairs: MatchPair[] = []
  for (const target of candidates) {
    const targetVector = vectorMap.get(target.id)
    if (!targetVector) continue
    const cosine = cosineSimilarity(base, targetVector)
    const result = scoreSemanticPair(item, target, cosine)
    if (result && result.score >= threshold) {
      pairs.push({
        item: target,
        score: result.score,
        reasons: result.reasons,
        sources: ['semantic']
      })
    }
  }
  pairs.sort((a, b) => b.score - a.score)
  const top = pairs.slice(0, 5)
  if (persist) replaceMatches(itemId, top)
  return top
}

export const semanticEngine: MatchEngine = {
  id: 'semantic',
  label: '新版语义匹配（bge-base-zh-v1.5）',
  computeMatches: computeSemanticMatches
}
