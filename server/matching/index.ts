/**
 * server/matching/index.ts
 * 匹配模块统一入口：引擎注册 / 切换、阈值读取、匹配计算（含语义模型失败回退旧引擎）、
 * 全量重算与模型状态查询。路由与策略层只依赖本模块，不直接接触具体引擎实现。
 */
import db, { getSetting, setSetting } from '../db'
import type { LostItem } from '../../src/types'
import {
  embedderStatus,
  loadEmbedder,
  modelInstalled
} from './embedder'
import { legacyEngine } from './legacy'
import { semanticEngine } from './semantic'
import {
  clearMatches,
  matchesOf,
  replaceAllMatches,
  subscriptionHits
} from './shared'
import type { MatchEngine, MatchEngineId, MatchPair } from './types'

export { clearMatches, matchesOf, subscriptionHits }
export type { MatchEngine, MatchEngineId, MatchPair }
export { embedderStatus }

const ENGINES: Record<MatchEngineId, MatchEngine> = {
  legacy: legacyEngine,
  semantic: semanticEngine
}

const DEFAULT_ENGINE: MatchEngineId = 'semantic'
const DEFAULT_LEGACY_THRESHOLD = 65
const DEFAULT_SEMANTIC_THRESHOLD = 60

function normalizeEngine(value: string): MatchEngineId {
  return value === 'legacy' ? 'legacy' : 'semantic'
}

export function matchEngineId(): MatchEngineId {
  return normalizeEngine(getSetting('match_engine', DEFAULT_ENGINE))
}

export function legacyThreshold(): number {
  const raw = Number(getSetting('match_threshold', String(DEFAULT_LEGACY_THRESHOLD)))
  return Number.isFinite(raw) && raw >= 30 && raw <= 100 ? raw : DEFAULT_LEGACY_THRESHOLD
}

export function semanticThreshold(): number {
  const raw = Number(getSetting('semantic_threshold', String(DEFAULT_SEMANTIC_THRESHOLD)))
  return Number.isFinite(raw) && raw >= 30 && raw <= 100 ? raw : DEFAULT_SEMANTIC_THRESHOLD
}

/** 当前启用引擎的阈值 */
export function matchThreshold(): number {
  return matchEngineId() === 'legacy' ? legacyThreshold() : semanticThreshold()
}

export interface MatchingSettings {
  engine: MatchEngineId
  threshold: number
  legacyThreshold: number
  semanticThreshold: number
  model: ReturnType<typeof embedderStatus>
  modelInstalled: boolean
}

export function matchingSettings(): MatchingSettings {
  const engine = matchEngineId()
  return {
    engine,
    threshold: engine === 'legacy' ? legacyThreshold() : semanticThreshold(),
    legacyThreshold: legacyThreshold(),
    semanticThreshold: semanticThreshold(),
    model: embedderStatus(),
    modelInstalled: modelInstalled()
  }
}

export function saveMatchingSettings(engine: MatchEngineId, threshold: number): MatchingSettings {
  setSetting('match_engine', engine)
  if (engine === 'legacy') {
    setSetting('match_threshold', String(threshold))
  } else {
    setSetting('semantic_threshold', String(threshold))
  }
  if (engine === 'semantic') {
    // 保存后后台预热模型，不阻塞接口响应
    void loadEmbedder().catch(() => undefined)
  }
  return matchingSettings()
}

/** 预热语义模型，返回最新状态 */
export async function warmupSemanticModel(): Promise<{
  ok: boolean
  message: string
  model: ReturnType<typeof embedderStatus>
}> {
  try {
    await loadEmbedder()
    return { ok: true, message: '语义模型已加载', model: embedderStatus() }
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : '语义模型加载失败',
      model: embedderStatus()
    }
  }
}

/**
 * 按当前引擎计算某物品的匹配并写入 matches 表。
 * 语义引擎因模型缺失/推理异常失败时，自动回退旧版引擎，保证匹配服务不中断。
 */
export async function computeMatchesFor(itemId: string): Promise<MatchPair[]> {
  const engineId = matchEngineId()
  const threshold = matchThreshold()
  if (engineId === 'legacy') {
    return legacyEngine.computeMatches(itemId, threshold)
  }
  try {
    return await semanticEngine.computeMatches(itemId, threshold)
  } catch (error) {
    console.warn(
      `[matching] 语义匹配失败，回退旧版引擎：${error instanceof Error ? error.message : String(error)}`
    )
    return legacyEngine.computeMatches(itemId, legacyThreshold())
  }
}

/** 服务启动时预加载当前引擎（仅语义引擎需要），避免首次匹配等待 */
export function preloadMatchingEngine(): void {
  if (matchEngineId() !== 'semantic') return
  void loadEmbedder().catch((error) => {
    console.warn(
      `[matching] 语义模型预加载失败：${error instanceof Error ? error.message : String(error)}`
    )
  })
}

/**
 * 按当前引擎重算全部进行中物品的匹配（不产生通知，仅更新匹配结果）。
 * 先按物品计算候选（不落库），按无序对去重后一次性写入，避免逐条清理导致双向匹配丢失。
 */
export async function recomputeAllMatches(): Promise<{ total: number; matched: number }> {
  const rows = db
    .prepare(`SELECT id FROM items WHERE status = 'active'`)
    .all() as { id: string }[]
  const engineId = matchEngineId()
  const threshold = engineId === 'legacy' ? legacyThreshold() : semanticThreshold()
  const engine = ENGINES[engineId]
  const pairMap = new Map<
    string,
    { itemId: string; targetId: string; score: number; reasons: string[] }
  >()
  const matchedItems = new Set<string>()

  for (const row of rows) {
    let pairs: MatchPair[] = []
    try {
      pairs = await engine.computeMatches(row.id, threshold, { persist: false })
    } catch (error) {
      console.warn(
        `[matching] 重算 ${row.id} 失败：${error instanceof Error ? error.message : String(error)}`
      )
      if (engineId === 'semantic') {
        try {
          pairs = await legacyEngine.computeMatches(row.id, legacyThreshold(), {
            persist: false
          })
        } catch {
          pairs = []
        }
      }
    }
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
          reasons: pair.reasons
        })
      }
    }
  }

  replaceAllMatches([...pairMap.values()])
  return { total: rows.length, matched: matchedItems.size }
}

export type { LostItem }
