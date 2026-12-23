/**
 * server/matching/index.ts
 * 匹配模块统一入口：
 *   - 三个独立匹配引擎：legacy（旧规则）、semantic（bge 语义）、vector（Chinese-CLIP 图文向量），
 *     各有独立开关与阈值，可任意组合；结果按目标物品合并，score 取最高、来源取并集；
 *   - 路由与策略层只依赖本模块，不直接接触具体引擎实现；
 *   - 语义 / 向量模型失败时只跳过该引擎并记录日志，不影响其它引擎与主流程。
 */
import db, { getSetting, setSetting } from '../db'
import type { LostItem, MatchSource } from '../../src/types'
import { embedderStatus, loadEmbedder, modelInstalled } from './embedder'
import { clipModelInstalled, clipModelStatus, loadClip } from './clip'
import { legacyEngine } from './legacy'
import { semanticEngine } from './semantic'
import { vectorEngine } from './vector'
import {
  clearMatches,
  matchesOf,
  replaceAllMatches,
  replaceMatches,
  subscriptionHits
} from './shared'
import { removeItemVectors } from './vectorStore'
import { VECTOR_STORE_READY } from '../db'
import type { MatchEngine, MatchEngineId, MatchPair } from './types'

export { clearMatches, matchesOf, removeItemVectors, subscriptionHits }
export type { MatchEngine, MatchEngineId, MatchPair }
export { embedderStatus, clipModelStatus, VECTOR_STORE_READY }

const ENGINES: Record<MatchEngineId, MatchEngine> = {
  legacy: legacyEngine,
  semantic: semanticEngine,
  vector: vectorEngine
}
const ENGINE_ORDER: MatchEngineId[] = ['legacy', 'semantic', 'vector']
const THRESHOLD_KEYS: Record<MatchEngineId, string> = {
  legacy: 'match_threshold',
  semantic: 'semantic_threshold',
  vector: 'vector_threshold'
}
const DEFAULT_THRESHOLDS: Record<MatchEngineId, number> = {
  legacy: 65,
  semantic: 60,
  vector: 60
}
const SOURCE_LABELS: Record<MatchSource, string> = {
  legacy: '旧版规则匹配',
  semantic: '语义匹配',
  vector: '向量匹配'
}

export interface EngineSetting {
  enabled: boolean
  threshold: number
}

export type EngineSettings = Record<MatchEngineId, EngineSetting>

export interface MatchingSettings {
  engines: EngineSettings
  semanticModel: { status: ReturnType<typeof embedderStatus>; installed: boolean }
  vectorModel: { status: ReturnType<typeof clipModelStatus>; installed: boolean }
  vectorStoreReady: boolean
}

function readThreshold(engine: MatchEngineId): number {
  const fallback = DEFAULT_THRESHOLDS[engine]
  const raw = Number(getSetting(THRESHOLD_KEYS[engine], String(fallback)))
  return Number.isFinite(raw) && raw >= 30 && raw <= 100 ? raw : fallback
}

/** 旧版单引擎设置 match_engine 的兼容迁移：新开关未写入时按旧值推导 */
function legacySwitches(): { legacy: boolean; semantic: boolean } {
  const explicitLegacy = getSetting('match_legacy_enabled', '')
  const explicitSemantic = getSetting('match_semantic_enabled', '')
  if (explicitLegacy !== '' || explicitSemantic !== '') {
    return {
      legacy: explicitLegacy === '1',
      semantic: explicitSemantic !== '' ? explicitSemantic === '1' : true
    }
  }
  const old = getSetting('match_engine', 'semantic')
  return old === 'legacy'
    ? { legacy: true, semantic: false }
    : { legacy: false, semantic: true }
}

export function engineSettings(): EngineSettings {
  const switches = legacySwitches()
  return {
    legacy: { enabled: switches.legacy, threshold: readThreshold('legacy') },
    semantic: { enabled: switches.semantic, threshold: readThreshold('semantic') },
    vector: {
      enabled: getSetting('match_vector_enabled', '0') === '1',
      threshold: readThreshold('vector')
    }
  }
}

export function matchingSettings(): MatchingSettings {
  return {
    engines: engineSettings(),
    semanticModel: { status: embedderStatus(), installed: modelInstalled() },
    vectorModel: { status: clipModelStatus(), installed: clipModelInstalled() },
    vectorStoreReady: VECTOR_STORE_READY
  }
}

export function saveMatchingSettings(input: EngineSettings): MatchingSettings {
  const normalized = {} as EngineSettings
  for (const id of ENGINE_ORDER) {
    const raw = input[id]
    const threshold = Number(raw?.threshold)
    normalized[id] = {
      enabled: Boolean(raw?.enabled),
      threshold:
        Number.isFinite(threshold) && threshold >= 30 && threshold <= 100
          ? Math.round(threshold)
          : DEFAULT_THRESHOLDS[id]
    }
    setSetting(`match_${id}_enabled`, normalized[id].enabled ? '1' : '0')
    setSetting(THRESHOLD_KEYS[id], String(normalized[id].threshold))
  }
  // 保存后后台预热新开启的模型，不阻塞接口响应
  preloadMatchingEngine()
  return matchingSettings()
}

/** 管理员手动加载指定模型（semantic / vector / all） */
export async function warmupMatchingModel(
  kind: 'semantic' | 'vector' | 'all'
): Promise<{ ok: boolean; message: string; settings: MatchingSettings }> {
  try {
    const messages: string[] = []
    if (kind === 'semantic' || kind === 'all') {
      await loadEmbedder()
      messages.push('语义模型已加载')
    }
    if (kind === 'vector' || kind === 'all') {
      await loadClip()
      messages.push('向量模型已加载')
    }
    return { ok: true, message: messages.join('；'), settings: matchingSettings() }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : '模型加载失败',
      settings: matchingSettings()
    }
  }
}

/** 匹配来源的可读标注：语义匹配 / 向量匹配 / 语义匹配 + 向量匹配 等 */
export function matchSourceLabel(sources?: MatchSource[]): string {
  const set = new Set(sources ?? [])
  const labels = ENGINE_ORDER.filter((id) => set.has(id)).map((id) => SOURCE_LABELS[id])
  return labels.length > 0 ? labels.join(' + ') : '匹配'
}

interface MergedMatch {
  item: LostItem
  score: number
  reasons: string[]
  sources: MatchSource[]
}

function mergeEnginePairs(
  merged: Map<string, MergedMatch>,
  pairs: MatchPair[],
  engineId: MatchEngineId
): void {
  for (const pair of pairs) {
    const sources = pair.sources?.length ? pair.sources : [engineId]
    const existing = merged.get(pair.item.id)
    if (!existing) {
      merged.set(pair.item.id, {
        item: pair.item,
        score: pair.score,
        reasons: [...new Set(pair.reasons)],
        sources: [...sources]
      })
      continue
    }
    existing.score = Math.max(existing.score, pair.score)
    for (const reason of pair.reasons) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason)
    }
    for (const source of sources) {
      if (!existing.sources.includes(source)) existing.sources.push(source)
    }
  }
}

/** 运行所有已开启引擎并合并结果（不写库），失败引擎跳过 */
async function computeMergedCandidates(itemId: string): Promise<MatchPair[]> {
  const cfg = engineSettings()
  const enabled = ENGINE_ORDER.filter((id) => cfg[id].enabled)
  if (enabled.length === 0) return []

  const merged = new Map<string, MergedMatch>()
  for (const id of enabled) {
    try {
      const pairs = await ENGINES[id].computeMatches(itemId, cfg[id].threshold, {
        persist: false
      })
      mergeEnginePairs(merged, pairs, id)
    } catch (error) {
      console.warn(
        `[matching] 引擎 ${id} 计算失败：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  const list: MatchPair[] = [...merged.values()].map((entry) => ({
    item: entry.item,
    score: Math.round(entry.score),
    reasons: entry.reasons,
    sources: entry.sources
  }))
  list.sort((a, b) => b.score - a.score)
  return list.slice(0, 5)
}

/** 按所有已开启引擎计算某物品匹配并写入 matches 表 */
export async function computeMatchesFor(itemId: string): Promise<MatchPair[]> {
  const pairs = await computeMergedCandidates(itemId)
  replaceMatches(itemId, pairs)
  return pairs
}

/** 服务启动时预加载已开启引擎对应的模型，避免首次匹配等待 */
export function preloadMatchingEngine(): void {
  const cfg = engineSettings()
  if (cfg.semantic.enabled) {
    void loadEmbedder().catch((error) => {
      console.warn(
        `[matching] 语义模型预加载失败：${error instanceof Error ? error.message : String(error)}`
      )
    })
  }
  if (cfg.vector.enabled) {
    void loadClip().catch((error) => {
      console.warn(
        `[matching] 向量模型预加载失败：${error instanceof Error ? error.message : String(error)}`
      )
    })
  }
}

/**
 * 重算全部进行中物品的匹配（不产生通知，仅更新匹配结果）。
 * 先按物品计算并合并引擎结果，按无序对去重后一次性替换写入，避免逐条清理丢失双向匹配。
 */
export async function recomputeAllMatches(): Promise<{ total: number; matched: number }> {
  const rows = db
    .prepare(`SELECT id FROM items WHERE status = 'active'`)
    .all() as { id: string }[]
  const pairMap = new Map<
    string,
    {
      itemId: string
      targetId: string
      score: number
      reasons: string[]
      sources: MatchSource[]
    }
  >()
  const matchedItems = new Set<string>()

  for (const row of rows) {
    const pairs = await computeMergedCandidates(row.id)
    if (pairs.length > 0) matchedItems.add(row.id)
    for (const pair of pairs) {
      const a = row.id
      const b = pair.item.id
      const key = a < b ? `${a}|${b}` : `${b}|${a}`
      if (!pairMap.has(key)) {
        pairMap.set(key, {
          itemId: a,
          targetId: b,
          score: pair.score,
          reasons: pair.reasons,
          sources: pair.sources ?? []
        })
      }
    }
  }

  replaceAllMatches([...pairMap.values()])
  return { total: rows.length, matched: matchedItems.size }
}

export type { LostItem, MatchSource }
