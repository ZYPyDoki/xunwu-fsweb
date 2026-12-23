/**
 * server/matching/clip.ts
 * 职责：Chinese-CLIP（ViT-B-16）本地推理封装 —— 把物品的「标题+描述」与图片编码到同一 512 维向量空间。
 *   - 文本向量与图片向量均为 L2 归一化后的向量，可直接用余弦相似度（含图文跨模态）比较；
 *   - 模型按需懒加载，状态供管理端查看；模型文件位于 MODEL_DIR/chinese-clip-vit-base-patch16。
 * 说明：ONNX 量化模型为图文联合图（需要 input_ids + pixel_values），纯文本物品会传入一张
 *       224×224 中性灰占位图完成前向，文本向量互不影响；带图物品一次前向同时得到文本与图片向量。
 */
import fs from 'node:fs'
import path from 'node:path'
import { UPLOAD_DIR } from '../config'
import {
  createModelRuntime,
  importTransformers,
  type ModelStatus
} from './modelRuntime'

export const CLIP_MODEL_ID = 'chinese-clip-vit-base-patch16'
export const CLIP_DIM = 512

export type ClipModelState = ModelStatus['state']
export type ClipModelStatus = ModelStatus

export interface ClipEmbedding {
  textVector: number[]
  imageVector: number[] | null
}

type TokenizerLike = (
  texts: string[],
  options?: Record<string, unknown>
) => Record<string, unknown>
type ProcessorLike = (image: unknown) => Promise<{ pixel_values?: unknown }>
type ModelLike = (inputs: Record<string, unknown>) => Promise<{
  text_embeds?: { data: Float32Array | number[] }
  image_embeds?: { data: Float32Array | number[] }
}>

interface ClipRuntime {
  tokenizer: TokenizerLike
  processor: ProcessorLike
  model: ModelLike
  RawImage: {
    fromBlob: (blob: Blob) => Promise<unknown>
  }
  blankPixelValues: unknown
}

const modelRuntime = createModelRuntime<ClipRuntime>({
  modelId: CLIP_MODEL_ID,
  title: 'Chinese-CLIP 模型',
  requiredFiles: [
    'config.json',
    'preprocessor_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
    path.join('onnx', 'model_quantized.onnx')
  ],
  async load() {
    const mod = await importTransformers()
    const tokenizer = (await mod.AutoTokenizer.from_pretrained(
      CLIP_MODEL_ID
    )) as unknown as TokenizerLike
    const processor = (await mod.AutoProcessor.from_pretrained(
      CLIP_MODEL_ID
    )) as unknown as ProcessorLike
    const model = (await mod.AutoModel.from_pretrained(CLIP_MODEL_ID, {
      dtype: 'q8'
    })) as unknown as ModelLike
    const RawImage = mod.RawImage as unknown as ClipRuntime['RawImage']

    // 纯文本前向所需的占位图（224×224 中性灰，经 processor 得到标准 pixel_values）
    const sharpMod = await import('sharp')
    const sharp = sharpMod.default ?? sharpMod
    const blankBuffer = await sharp({
      create: { width: 224, height: 224, channels: 3, background: { r: 128, g: 128, b: 128 } }
    })
      .jpeg()
      .toBuffer()
    const blankRaw = await RawImage.fromBlob(
      new Blob([new Uint8Array(blankBuffer)], { type: 'image/jpeg' })
    )
    const processedBlank = await processor(blankRaw)
    if (!processedBlank.pixel_values) {
      throw new Error('Chinese-CLIP 图像预处理失败')
    }
    return {
      tokenizer,
      processor,
      model,
      RawImage,
      blankPixelValues: processedBlank.pixel_values
    }
  }
})

export function clipModelStatus(): ClipModelStatus {
  return modelRuntime.status()
}

/** 模型文件是否齐全 */
export function clipModelInstalled(): boolean {
  return modelRuntime.installed()
}

/** 懒加载 Chinese-CLIP 运行环境（tokenizer / 图像 processor / ONNX 模型） */
export function loadClip(): Promise<ClipRuntime> {
  return modelRuntime.load()
}

function normalizeVector(vector: number[]): number[] {
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm)
  if (!norm) return vector
  return vector.map((value) => value / norm)
}

/** 读取物品图片字节：仅允许本站上传目录（防目录穿越）与 data URL，忽略外部链接 */
export async function loadItemImageBuffer(image: string | null | undefined): Promise<Buffer | null> {
  const value = (image ?? '').trim()
  if (!value) return null
  try {
    if (value.startsWith('data:image/')) {
      const base64 = value.slice(value.indexOf(',') + 1)
      const buffer = Buffer.from(base64, 'base64')
      return buffer.length > 0 ? buffer : null
    }
    if (value.startsWith('/uploads/')) {
      const relative = decodeURIComponent(value.slice('/uploads/'.length).split('?')[0])
      const root = path.resolve(UPLOAD_DIR) + path.sep
      const target = path.resolve(UPLOAD_DIR, relative)
      if (!target.startsWith(root)) return null
      if (!fs.existsSync(target)) return null
      return await fs.promises.readFile(target)
    }
    return null
  } catch {
    return null
  }
}

/**
 * 计算单个物品的 Chinese-CLIP 向量：
 *   text = `${title}。${description}`（不含隐藏特征 secret）；
 *   image 存在且可读取时同时返回图片向量，否则 imageVector 为 null。
 */
export async function embedClipItem(
  text: string,
  image: string | null | undefined
): Promise<ClipEmbedding> {
  if (!text.trim()) return { textVector: [], imageVector: null }
  const runtime = await loadClip()
  const textInputs = runtime.tokenizer([text.trim()], {
    padding: true,
    truncation: true,
    max_length: 52
  })

  let pixelValues = runtime.blankPixelValues
  let hasImage = false
  const buffer = await loadItemImageBuffer(image)
  if (buffer) {
    try {
      const raw = await runtime.RawImage.fromBlob(
        new Blob([new Uint8Array(buffer)], { type: 'image/jpeg' })
      )
      const processed = await runtime.processor(raw)
      if (processed.pixel_values) {
        pixelValues = processed.pixel_values
        hasImage = true
      }
    } catch (error) {
      console.warn(
        `[clip] 图片解码失败，按纯文本处理：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  const output = await runtime.model({ ...textInputs, pixel_values: pixelValues })
  const textData = output.text_embeds?.data
  if (!textData || textData.length < CLIP_DIM) {
    throw new Error('Chinese-CLIP 未返回有效的文本向量')
  }
  const textVector = normalizeVector(Array.from(textData).slice(0, CLIP_DIM))
  let imageVector: number[] | null = null
  if (hasImage && output.image_embeds?.data && output.image_embeds.data.length >= CLIP_DIM) {
    imageVector = normalizeVector(Array.from(output.image_embeds.data).slice(0, CLIP_DIM))
  }
  return { textVector, imageVector }
}
