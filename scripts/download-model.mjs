/**
 * scripts/download-model.mjs
 * 用途：下载匹配引擎所需的本地 ONNX 量化模型到模型目录：
 *   - bge-base-zh-v1.5：语义匹配引擎（文本语义向量）
 *   - chinese-clip-vit-base-patch16：向量匹配引擎（Chinese-CLIP ViT-B-16，图文统一向量）
 * 运行：npm run model:download          # 下载全部模型
 *       npm run model:download -- bge   # 只下载名称包含关键字（bge / clip）的模型
 * 可覆盖：MODEL_DIR（默认 data/models）、HF_ENDPOINT（默认 https://huggingface.co，国内可用 https://hf-mirror.com）
 */
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const MODEL_DIR = path.resolve(
  process.env.MODEL_DIR || path.join(process.cwd(), 'data', 'models')
)
const ENDPOINT = (process.env.HF_ENDPOINT || 'https://huggingface.co').replace(/\/+$/, '')

const MODELS = [
  {
    id: 'bge-base-zh-v1.5',
    repo: 'Xenova/bge-base-zh-v1.5',
    title: '语义模型 bge-base-zh-v1.5',
    files: [
      'config.json',
      'tokenizer.json',
      'tokenizer_config.json',
      'special_tokens_map.json',
      'vocab.txt',
      'onnx/model_quantized.onnx'
    ]
  },
  {
    id: 'chinese-clip-vit-base-patch16',
    repo: 'Xenova/chinese-clip-vit-base-patch16',
    title: '向量模型 Chinese-CLIP ViT-B-16',
    files: [
      'config.json',
      'preprocessor_config.json',
      'tokenizer.json',
      'tokenizer_config.json',
      'special_tokens_map.json',
      'vocab.txt',
      'onnx/model_quantized.onnx'
    ]
  }
]

function exists(file) {
  try {
    return fs.statSync(file).size > 0
  } catch {
    return false
  }
}

async function download(model, file) {
  const target = path.join(MODEL_DIR, model.id, file)
  if (exists(target)) {
    console.log(`✓ 已存在 ${model.id}/${file}`)
    return
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const url = `${ENDPOINT}/${model.repo}/resolve/main/${file}`
  console.log(`↓ 下载 ${model.id}/${file} ...`)
  const response = await fetch(url, { signal: AbortSignal.timeout(600000) })
  if (!response.ok || !response.body) {
    throw new Error(`下载失败（HTTP ${response.status}）：${url}`)
  }
  const temp = `${target}.part`
  await pipeline(Readable.fromWeb(response.body), fs.createWriteStream(temp))
  fs.renameSync(temp, target)
  const size = fs.statSync(target).size
  console.log(`✓ ${file}（${(size / 1024 / 1024).toFixed(1)} MB）`)
}

async function main() {
  const keyword = (process.argv[2] || process.env.MODEL_ONLY || '').trim().toLowerCase()
  const targets = keyword
    ? MODELS.filter((model) => model.id.toLowerCase().includes(keyword))
    : MODELS
  if (targets.length === 0) {
    throw new Error(`未找到匹配「${keyword}」的模型，可选：bge / clip`)
  }
  console.log(`模型目录：${MODEL_DIR}`)
  console.log(`下载源：${ENDPOINT}`)
  for (const model of targets) {
    console.log(`\n== ${model.title}（${model.id}）==`)
    for (const file of model.files) {
      await download(model, file)
    }
  }
  console.log(`\n✅ 模型已就绪：${targets.map((model) => model.id).join('、')}`)
}

main().catch((error) => {
  console.error(`✗ ${error.message}`)
  console.error('可尝试使用镜像：HF_ENDPOINT=https://hf-mirror.com npm run model:download')
  process.exit(1)
})
