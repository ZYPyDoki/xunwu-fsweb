/**
 * server/matching/sources.ts
 * 职责：匹配来源（legacy / semantic / vector）的权威定义、JSON 解析、合并与可读标注。
 * 纯函数模块，不依赖数据库，供 db / shared / matching 入口共用，避免来源枚举散落各处。
 */
import type { MatchSource } from '../../src/types'

/** 固定展示与合并顺序：旧版规则 → 语义匹配 → 向量匹配 */
export const MATCH_SOURCE_ORDER: MatchSource[] = ['legacy', 'semantic', 'vector']

const SOURCE_LABELS: Record<MatchSource, string> = {
  legacy: '旧版规则匹配',
  semantic: '语义匹配',
  vector: '向量匹配'
}

export function isMatchSource(value: unknown): value is MatchSource {
  return value === 'legacy' || value === 'semantic' || value === 'vector'
}

/** 解析数据库中的 sources（JSON 字符串或数组），过滤非法值并按固定顺序去重 */
export function parseMatchSources(raw: unknown): MatchSource[] {
  let parsed: unknown = raw
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw || '[]')
    } catch {
      return []
    }
  }
  if (!Array.isArray(parsed)) return []
  return MATCH_SOURCE_ORDER.filter((source) => parsed.includes(source))
}

/** 合并多组来源并按固定顺序去重 */
export function mergeMatchSources(
  ...lists: (MatchSource[] | undefined)[]
): MatchSource[] {
  const set = new Set<MatchSource>()
  for (const list of lists) {
    for (const source of list ?? []) {
      if (isMatchSource(source)) set.add(source)
    }
  }
  return MATCH_SOURCE_ORDER.filter((source) => set.has(source))
}

/** 命中来源的可读标注：语义匹配 / 向量匹配 / 语义匹配 + 向量匹配 等 */
export function matchSourceLabel(sources?: MatchSource[]): string {
  const labels = mergeMatchSources(sources).map((id) => SOURCE_LABELS[id])
  return labels.length > 0 ? labels.join(' + ') : '匹配'
}
