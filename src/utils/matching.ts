/**
 * src/utils/matching.ts
 * 职责：匹配引擎管理端 API 封装（三引擎开关与阈值、双模型状态、预热、重算）。
 */
import { http } from '@/api/http'

export type MatchEngineId = 'legacy' | 'semantic' | 'vector'

export interface EngineSetting {
  enabled: boolean
  threshold: number
}

export type EngineSettings = Record<MatchEngineId, EngineSetting>

export interface ModelStatus {
  state: 'idle' | 'loading' | 'ready' | 'error'
  model: string
  modelDir: string
  error: string
  loadedAt: number | null
}

export interface ModelInfo {
  status: ModelStatus
  installed: boolean
}

export interface MatchingSettings {
  engines: EngineSettings
  semanticModel: ModelInfo
  vectorModel: ModelInfo
  vectorStoreReady: boolean
}

export interface WarmupResult {
  ok: boolean
  message: string
  settings: MatchingSettings
}

export async function loadMatchingSettings(): Promise<MatchingSettings> {
  return http.get<MatchingSettings>('/matching/settings')
}

export async function saveMatchingSettings(
  engines: EngineSettings
): Promise<MatchingSettings> {
  const result = await http.put<{ ok: boolean; settings: MatchingSettings }>(
    '/matching/settings',
    { engines }
  )
  return result.settings
}

export async function warmupModel(
  kind: 'semantic' | 'vector' | 'all' = 'all'
): Promise<WarmupResult> {
  return http.post<WarmupResult>(
    '/matching/warmup',
    { model: kind },
    { silent: true }
  )
}

export async function recomputeMatches(): Promise<{
  ok: boolean
  total: number
  matched: number
}> {
  return http.post('/matching/recompute')
}
