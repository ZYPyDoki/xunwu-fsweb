/**
 * src/utils/matching.ts
 * 职责：匹配引擎管理端 API 封装（引擎切换、阈值、模型状态、预热、重算）。
 */
import { http } from '@/api/http'

export type MatchEngineId = 'legacy' | 'semantic'

export interface EmbedderStatus {
  state: 'idle' | 'loading' | 'ready' | 'error'
  model: string
  modelDir: string
  error: string
  loadedAt: number | null
}

export interface MatchingSettings {
  engine: MatchEngineId
  threshold: number
  legacyThreshold: number
  semanticThreshold: number
  model: EmbedderStatus
  modelInstalled: boolean
}

export interface WarmupResult {
  ok: boolean
  message: string
  model: EmbedderStatus
}

export async function loadMatchingSettings(): Promise<MatchingSettings> {
  return http.get<MatchingSettings>('/matching/settings')
}

export async function saveMatchingSettings(
  engine: MatchEngineId,
  threshold: number
): Promise<MatchingSettings> {
  const result = await http.put<{ ok: boolean; settings: MatchingSettings }>(
    '/matching/settings',
    { engine, threshold }
  )
  return result.settings
}

export async function warmupModel(): Promise<WarmupResult> {
  return http.post<WarmupResult>('/matching/warmup', undefined, { silent: true })
}

export async function recomputeMatches(): Promise<{
  ok: boolean
  total: number
  matched: number
}> {
  return http.post('/matching/recompute')
}
