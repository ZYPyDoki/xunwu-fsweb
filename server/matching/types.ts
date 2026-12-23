/**
 * server/matching/types.ts
 * 匹配引擎公共类型与接口：新旧引擎都实现 MatchEngine，路由与策略层只依赖接口。
 */
import type { LostItem, MatchSource } from '../../src/types'

export type MatchEngineId = MatchSource

export interface ScoreResult {
  score: number
  reasons: string[]
}

export interface MatchPair {
  item: LostItem
  score: number
  reasons: string[]
  /** 命中的匹配引擎来源（语义 / 向量 / 旧版规则），合并后可能多个 */
  sources?: MatchSource[]
}

export interface ComputeOptions {
  /** 是否清理并写入 matches 表（默认 true；全量重算时传 false 统一去重写入） */
  persist?: boolean
}

/** 匹配引擎接口：threshold 为 0-100 的阈值，返回超过阈值的 Top 匹配 */
export interface MatchEngine {
  id: MatchEngineId
  label: string
  computeMatches(
    itemId: string,
    threshold: number,
    options?: ComputeOptions
  ): Promise<MatchPair[]>
}
