/**
 * server/matching/legacy.ts
 * 旧版匹配引擎（保留）：分类硬条件 + 时间接近度 + 地点词重叠 + 特征词命中，总分 100。
 * 行为与原 match.ts 完全一致，供管理员在后台切换使用。
 */
import type { ItemCategory, ItemType, LostItem } from '../../src/types'
import type { ComputeOptions, MatchEngine, MatchPair, ScoreResult } from './types'
import {
  clearMatches,
  loadActiveItem,
  loadCandidates,
  replaceMatches,
  sharedTokens,
  timeDiffDays,
  tokenize
} from './shared'

export interface MatchableItem {
  id: string
  type: ItemType
  category: ItemCategory
  title: string
  description: string
  location: string
  time: string
}

/** 两物品匹配打分；不满足硬条件返回 null */
export function scorePair(a: MatchableItem, b: MatchableItem): ScoreResult | null {
  if (a.type === b.type) return null
  if (a.category !== b.category) return null

  let score = 40
  const reasons = [`同分类：${a.category}`]

  // 时间：相差越近分越高
  const diffDays = timeDiffDays(a.time, b.time)
  if (diffDays !== null) {
    const timeScore =
      diffDays <= 1 ? 25 : diffDays <= 3 ? 20 : diffDays <= 7 ? 12 : diffDays <= 14 ? 6 : 0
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
    sharedFeature.length >= 3
      ? 15
      : sharedFeature.length === 2
        ? 10
        : sharedFeature.length === 1
          ? 6
          : 0
  if (featureScore > 0) {
    score += featureScore
    reasons.push(`特征命中：${sharedFeature.slice(0, 3).join('、')}`)
  }

  // 只有分类和时间相近、却没有任何特征/地点关联：不视为匹配，避免打扰
  if (featureScore === 0 && locationScore < 14) return null

  return { score, reasons }
}

export async function computeLegacyMatches(
  itemId: string,
  threshold: number,
  options: ComputeOptions = {}
): Promise<MatchPair[]> {
  const persist = options.persist !== false
  if (persist) clearMatches(itemId)
  const item = loadActiveItem(itemId)
  if (!item) return []

  const pairs: MatchPair[] = []
  for (const target of loadCandidates(item)) {
    const result = scorePair(item, target)
    if (result && result.score >= threshold) {
      pairs.push({
        item: target,
        score: result.score,
        reasons: result.reasons,
        sources: ['legacy']
      })
    }
  }
  pairs.sort((a, b) => b.score - a.score)
  const top = pairs.slice(0, 5)
  if (persist) replaceMatches(itemId, top)
  return top
}

export const legacyEngine: MatchEngine = {
  id: 'legacy',
  label: '旧版规则匹配',
  computeMatches: computeLegacyMatches
}

export type { LostItem }
