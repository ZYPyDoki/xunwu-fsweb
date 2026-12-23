/**
 * server/matching/vector.ts
 * 向量匹配引擎（与语义匹配独立）：Chinese-CLIP（ViT-B-16）把标题+描述与图片编码到 512 维共享空间，
 * 用 sqlite-vec 存储向量并做余弦 KNN 检索，同分类 / 异类型硬过滤，相似度超过阈值才算命中。
 *
 * 相似度归一化（不同模态的余弦基线不同，分别校准后取最大值）：
 *   文本 ↔ 文本：[0.55, 0.90]；图片 ↔ 图片：[0.70, 0.96]；图文跨模态：[0.28, 0.55]。
 */
import { VECTOR_STORE_READY } from '../db'
import { knnQuery, ensureItemVectors } from './vectorStore'
import {
  clearMatches,
  loadActiveItem,
  loadCandidates,
  replaceMatches
} from './shared'
import type { ComputeOptions, MatchEngine, MatchPair } from './types'

export const VECTOR_RANGES = {
  'text-text': { floor: 0.55, ceil: 0.9, label: '文本相似度' },
  'image-image': { floor: 0.7, ceil: 0.96, label: '图像相似度' },
  cross: { floor: 0.28, ceil: 0.55, label: '图文跨模态相似度' }
} as const

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

type Modality = 'text' | 'image'

function rangeOf(queryKind: Modality, hitKind: Modality): (typeof VECTOR_RANGES)[keyof typeof VECTOR_RANGES] {
  if (queryKind === 'text' && hitKind === 'text') return VECTOR_RANGES['text-text']
  if (queryKind === 'image' && hitKind === 'image') return VECTOR_RANGES['image-image']
  return VECTOR_RANGES.cross
}

/** 纯函数：根据模态与原始余弦相似度计算 0-100 向量分（便于测试与校准） */
export function scoreVectorSimilarity(
  queryKind: Modality,
  hitKind: Modality,
  cosine: number
): { score: number; label: string } {
  const range = rangeOf(queryKind, hitKind)
  const normalized = clamp((cosine - range.floor) / (range.ceil - range.floor), 0, 1)
  return { score: Math.round(normalized * 100), label: range.label }
}

/**
 * 以 sqlite-vec KNN 检索候选：物品的文本/图片向量分别查询，合并到候选物品取最高归一化分。
 * KNN 结果再与候选集合（同分类、异类型、进行中、未超期、非同一发布者）取交集，保证硬过滤。
 */
export async function computeVectorMatches(
  itemId: string,
  threshold: number,
  options: ComputeOptions = {}
): Promise<MatchPair[]> {
  if (!VECTOR_STORE_READY) {
    throw new Error('sqlite-vec 扩展未加载，向量匹配不可用')
  }
  const persist = options.persist !== false
  if (persist) clearMatches(itemId)

  const item = loadActiveItem(itemId)
  if (!item) return []
  const candidates = loadCandidates(item)
  if (candidates.length === 0) return []

  // 懒加载并缓存向量：内容未变的候选直接复用已有向量
  const ownVectors = await ensureItemVectors(item)
  for (const candidate of candidates) {
    await ensureItemVectors(candidate)
  }

  const candidateMap = new Map(candidates.map((candidate) => [candidate.id, candidate]))
  const queries: { kind: Modality; vector: number[] }[] = []
  if (ownVectors.textVector) queries.push({ kind: 'text', vector: ownVectors.textVector })
  if (ownVectors.imageVector) queries.push({ kind: 'image', vector: ownVectors.imageVector })
  if (queries.length === 0) return []

  const oppositeType = item.type === 'lost' ? 'found' : 'lost'
  const k = Math.min(1000, Math.max(50, candidates.length * 4))

  // candidateId → 最佳归一化分与说明
  const best = new Map<string, { normalized: number; label: string; cosine: number }>()
  for (const query of queries) {
    const hits = knnQuery(query.vector, item.category, oppositeType, k)
    for (const hit of hits) {
      if (hit.itemId === item.id || !candidateMap.has(hit.itemId)) continue
      const cosine = clamp(1 - hit.distance, -1, 1)
      const scored = scoreVectorSimilarity(query.kind, hit.kind, cosine)
      const normalized = scored.score / 100
      const existing = best.get(hit.itemId)
      if (!existing || normalized > existing.normalized) {
        best.set(hit.itemId, {
          normalized,
          label: scored.label,
          cosine
        })
      }
    }
  }

  const pairs: MatchPair[] = []
  for (const [candidateId, result] of best) {
    const candidate = candidateMap.get(candidateId)
    if (!candidate) continue
    const score = Math.round(result.normalized * 100)
    if (score < threshold) continue
    const reasons = [
      `同分类：${item.category}`,
      `向量相似度：${score}%`,
      `命中方式：${result.label}`
    ]
    pairs.push({ item: candidate, score, reasons, sources: ['vector'] })
  }
  pairs.sort((a, b) => b.score - a.score)
  const top = pairs.slice(0, 5)
  if (persist) replaceMatches(itemId, top)
  return top
}

export const vectorEngine: MatchEngine = {
  id: 'vector',
  label: '向量匹配（Chinese-CLIP）',
  computeMatches: computeVectorMatches
}
