/**
 * server/matching/index.ts
 * 匹配模块统一入口：
 *   - 三个独立匹配引擎：legacy（旧规则）、semantic（bge 语义）、vector（Chinese-CLIP 图文向量），
 *     通过 ENGINE_DEFS 声明式注册，各有独立开关与阈值，可任意组合；结果按目标物品合并，
 *     score 取最高、理由去重、来源取并集；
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
import { mergeMatchSources } from './sources'
import type { MatchEngine, MatchEngineId, MatchPair } from './types'

export { clearMatches, matchesOf, removeItemVectors, subscriptionHits }
export { matchSourceLabel } from './sources'
export type { MatchEngine, MatchEngineId, MatchPair }
export { embedderStatus, clipModelStatus, VECTOR_STORE_READY }

interface EngineDef {
  id: MatchEngineId
  engine: MatchEngine
  /** 阈值设置键 */
  thresholdKey: string
  defaultThreshold: number
  /** 可选：该引擎依赖的模型预加载函数 */
  preload?: () => Promise<unknown>
}

const ENGINE_DEFS: EngineDef[] = [
  {
    id: 'legacy',
    engine: legacyEngine,
    thresholdKey: 'match_threshold',
    defaultThreshold: 65
  },
  {
    id: 'semantic',
    engine: semanticEngine,
    thresholdKey: 'semantic_threshold',
    defaultThreshold: 60,
    preload: loadEmbedder
  },
  {
    id: 'vector',
    engine: vectorEngine,
    thresholdKey: 'vector_threshold',
    defaultThreshold: 60,
    preload: loadClip
  }
]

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

function enabledSettingKey(id: MatchEngineId): string {
  return `match_${id}_enabled`
}

function readThreshold(def: EngineDef): number {
  const raw = Number(getSetting(def.thresholdKey, String(def.defaultThreshold)))
  return Number.isFinite(raw) && raw >= 30 && raw <= 100 ? raw : def.defaultThreshold
}

/**
 * 读取三个引擎开关：
 * - legacy / semantic 兼容旧版单引擎设置 match_engine（未写入新开关时按旧值推导）；
 * - vector 默认关闭，由管理员在「匹配引擎」页面开启。
 */
function readEngineSwitches(): Record<MatchEngineId, boolean> {
  const explicitLegacy = getSetting('match_legacy_enabled', '')
  const explicitSemantic = getSetting('match_semantic_enabled', '')
  let legacy: boolean
  let semantic: boolean
  if (explicitLegacy !== '' || explicitSemantic !== '') {
    legacy = explicitLegacy === '1'
    semantic = explicitSemantic !== '' ? explicitSemantic === '1' : true
  } else {
    const old = getSetting('match_engine', 'semantic')
    legacy = old === 'legacy'
    semantic = !legacy
  }
  return {
    legacy,
    semantic,
    vector: getSetting('match_vector_enabled', '0') === '1'
  }
}

export function engineSettings(): EngineSettings {
  const switches = readEngineSwitches()
  const settings = {} as EngineSettings
  for (const def of ENGINE_DEFS) {
    settings[def.id] = {
      enabled: switches[def.id],
      threshold: readThreshold(def)
    }
  }
  return settings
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
  for (const def of ENGINE_DEFS) {
    const raw = input[def.id]
    const threshold = Number(raw?.threshold)
    normalized[def.id] = {
      enabled: Boolean(raw?.enabled),
      threshold:
        Number.isFinite(threshold) && threshold >= 30 && threshold <= 100
          ? Math.round(threshold)
          : def.defaultThreshold
    }
    setSetting(enabledSettingKey(def.id), normalized[def.id].enabled ? '1' : '0')
    setSetting(def.thresholdKey, String(normalized[def.id].threshold))
  }
  // 保存后后台预热新开启的模型，不阻塞接口响应
  preloadMatchingEngine()
  return matchingSettings()
}

const WARMUP_STEPS: Record<
  'semantic' | 'vector',
  { label: string; run: () => Promise<unknown> }
> = {
  semantic: { label: '语义模型', run: loadEmbedder },
  vector: { label: '向量模型', run: loadClip }
}

/** 管理员手动加载指定模型（semantic / vector / all） */
export async function warmupMatchingModel(
  kind: 'semantic' | 'vector' | 'all'
): Promise<{ ok: boolean; message: string; settings: MatchingSettings }> {
  try {
    const keys: ('semantic' | 'vector')[] =
      kind === 'all' ? ['semantic', 'vector'] : [kind]
    const messages: string[] = []
    for (const key of keys) {
      await WARMUP_STEPS[key].run()
      messages.push(`${WARMUP_STEPS[key].label}已加载`)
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
    const sources = mergeMatchSources(
      pair.sources?.length ? pair.sources : [engineId]
    )
    const existing = merged.get(pair.item.id)
    if (!existing) {
      merged.set(pair.item.id, {
        item: pair.item,
        score: pair.score,
        reasons: [...new Set(pair.reasons)],
        sources
      })
      continue
    }
    existing.score = Math.max(existing.score, pair.score)
    for (const reason of pair.reasons) {
      if (!existing.reasons.includes(reason)) existing.reasons.push(reason)
    }
    existing.sources = mergeMatchSources(existing.sources, sources)
  }
}

/** 运行所有已开启引擎并合并结果（不写库），失败引擎跳过 */
async function computeMergedCandidates(itemId: string): Promise<MatchPair[]> {
  const cfg = engineSettings()
  const enabledDefs = ENGINE_DEFS.filter((def) => cfg[def.id].enabled)
  if (enabledDefs.length === 0) return []

  const merged = new Map<string, MergedMatch>()
  for (const def of enabledDefs) {
    try {
      const pairs = await def.engine.computeMatches(itemId, cfg[def.id].threshold, {
        persist: false
      })
      mergeEnginePairs(merged, pairs, def.id)
    } catch (error) {
      console.warn(
        `[matching] 引擎 ${def.id} 计算失败：${error instanceof Error ? error.message : String(error)}`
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

/** 服务启动或保存设置时预加载已开启引擎对应的模型，避免首次匹配等待 */
export function preloadMatchingEngine(): void {
  const cfg = engineSettings()
  for (const def of ENGINE_DEFS) {
    if (!cfg[def.id].enabled || !def.preload) continue
    void def.preload().catch((error) => {
      console.warn(
        `[matching] 引擎 ${def.id} 模型预加载失败：${error instanceof Error ? error.message : String(error)}`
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
