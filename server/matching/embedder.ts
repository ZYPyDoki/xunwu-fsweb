/**
 * server/matching/embedder.ts
 * 职责：bge-base-zh-v1.5（ONNX 量化版）本地推理封装 —— 懒加载、状态上报、批量向量化、余弦相似度。
 * 模型目录：MODEL_DIR/bge-base-zh-v1.5（默认 DATA_DIR/models/bge-base-zh-v1.5）。
 * 仅做模型推理，不读写数据库；缓存逻辑在 semantic.ts。
 */
import fs from 'node:fs'
import path from 'node:path'
import { MODEL_DIR } from '../config'

export const MATCH_MODEL_ID = 'bge-base-zh-v1.5'

export type EmbedderState = 'idle' | 'loading' | 'ready' | 'error'

export interface EmbedderStatus {
  state: EmbedderState
  model: string
  modelDir: string
  error: string
  loadedAt: number | null
}

interface TensorLike {
  data: Float32Array | number[]
  dims?: number[]
}

type Extractor = (
  texts: string | string[],
  options?: Record<string, unknown>
) => Promise<TensorLike>

const modelPath = path.join(MODEL_DIR, MATCH_MODEL_ID)

let extractorPromise: Promise<Extractor> | null = null
let status: EmbedderStatus = {
  state: 'idle',
  model: MATCH_MODEL_ID,
  modelDir: modelPath,
  error: '',
  loadedAt: null
}

export function embedderStatus(): EmbedderStatus {
  return { ...status }
}

/** 模型文件是否齐全（config / tokenizer / onnx 量化权重） */
export function modelInstalled(): boolean {
  const required = [
    'config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    path.join('onnx', 'model_quantized.onnx')
  ]
  return required.every((file) => fs.existsSync(path.join(modelPath, file)))
}

/** 懒加载模型（并发请求共享同一个加载 Promise） */
export async function loadEmbedder(): Promise<Extractor> {
  if (extractorPromise) return extractorPromise
  if (!modelInstalled()) {
    const message = `未找到语义模型文件（${modelPath}），请先在服务端执行 npm run model:download`
    status = { ...status, state: 'error', error: message, loadedAt: null }
    throw new Error(message)
  }
  status = { ...status, state: 'loading', error: '', loadedAt: null }
  extractorPromise = (async () => {
    const mod = await import('@huggingface/transformers')
    const env = mod.env as unknown as Record<string, unknown>
    env.localModelPath = MODEL_DIR
    env.allowRemoteModels = false
    env.allowLocalModels = true
    const pipe = await mod.pipeline('feature-extraction', MATCH_MODEL_ID, { dtype: 'q8' })
    status = { ...status, state: 'ready', error: '', loadedAt: Date.now() }
    console.log(`[matching] 语义模型已加载：${MATCH_MODEL_ID}`)
    return pipe as unknown as Extractor
  })()
  extractorPromise.catch((error) => {
    extractorPromise = null
    status = {
      ...status,
      state: 'error',
      error: error instanceof Error ? error.message : String(error),
      loadedAt: null
    }
  })
  return extractorPromise
}

/** 批量向量化（CLS pooling + L2 归一化）；空输入返回空数组 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return []
  const extractor = await loadEmbedder()
  const vectors: number[][] = []
  const batchSize = 8
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize)
    const output = await extractor(batch, { pooling: 'cls', normalize: true })
    const data = Array.from(output.data ?? [])
    const dims = output.dims ?? []
    const dim =
      dims.length >= 2
        ? dims[dims.length - 1]
        : batch.length === 1
          ? data.length
          : Math.floor(data.length / batch.length)
    for (let j = 0; j < batch.length; j += 1) {
      vectors.push(data.slice(j * dim, (j + 1) * dim))
    }
  }
  return vectors
}

/** 余弦相似度（入参已归一化，仍做完整计算保证健壮） */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i]
    na += a[i] * a[i]
    nb += b[i] * b[i]
  }
  if (na === 0 || nb === 0) return 0
  return dot / Math.sqrt(na * nb)
}
