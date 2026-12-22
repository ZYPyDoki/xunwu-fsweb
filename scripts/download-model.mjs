/**
 * scripts/download-model.mjs
 * 用途：下载 bge-base-zh-v1.5 ONNX 量化模型到本地模型目录（语义匹配引擎使用）。
 * 运行：npm run model:download
 * 可覆盖：MODEL_DIR（默认 data/models）、HF_ENDPOINT（默认 https://huggingface.co，国内可用 https://hf-mirror.com）
 */
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const MODEL_ID = 'bge-base-zh-v1.5'
const REPO = `Xenova/${MODEL_ID}`
const MODEL_DIR = path.resolve(
  process.env.MODEL_DIR || path.join(process.cwd(), 'data', 'models')
)
const TARGET = path.join(MODEL_DIR, MODEL_ID)
const ENDPOINT = (process.env.HF_ENDPOINT || 'https://huggingface.co').replace(/\/+$/, '')

const FILES = [
  'config.json',
  'tokenizer.json',
  'tokenizer_config.json',
  'special_tokens_map.json',
  'vocab.txt',
  'onnx/model_quantized.onnx'
]

function exists(file) {
  try {
    return fs.statSync(file).size > 0
  } catch {
    return false
  }
}

async function download(file) {
  const target = path.join(TARGET, file)
  if (exists(target)) {
    console.log(`✓ 已存在 ${file}`)
    return
  }
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const url = `${ENDPOINT}/${REPO}/resolve/main/${file}`
  console.log(`↓ 下载 ${file} ...`)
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
  console.log(`模型目录：${TARGET}`)
  console.log(`下载源：${ENDPOINT}`)
  for (const file of FILES) {
    await download(file)
  }
  console.log('✅ bge-base-zh-v1.5 模型已就绪')
}

main().catch((error) => {
  console.error(`✗ ${error.message}`)
  console.error('可尝试使用镜像：HF_ENDPOINT=https://hf-mirror.com npm run model:download')
  process.exit(1)
})
