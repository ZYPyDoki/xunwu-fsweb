/**
 * server/matching/types.ts
 * 匹配引擎公共类型与接口：新旧引擎都实现 MatchEngine，路由与策略层只依赖接口。
 */
import type { LostItem } from '../../src/types'

export type MatchEngineId = 'legacy' | 'semantic'

export interface ScoreResult {
  score: number
  reasons: string[]
}

export interface MatchPair {
  item: LostItem
  score: number
  reasons: string[]
}

/** 匹配引擎接口：threshold 为 0-100 的阈值，返回超过阈值的 Top 匹配 */
export interface MatchEngine {
  id: MatchEngineId
  label: string
  computeMatches(itemId: string, threshold: number): Promise<MatchPair[]>
}
