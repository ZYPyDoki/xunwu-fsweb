/**
 * server/matching/modelRuntime.ts
 * 职责：本地 ONNX 模型懒加载运行时 —— 统一管理加载状态机（idle/loading/ready/error）、
 * 并发请求去重、失败后重置、模型文件完整性检查与 transformers.js 本地加载环境配置。
 * 语义模型（embedder.ts）与向量模型（clip.ts）只提供各自的加载实现，不再重复生命周期逻辑。
 */
import fs from 'node:fs'
import path from 'node:path'
import { MODEL_DIR } from '../config'

export type ModelState = 'idle' | 'loading' | 'ready' | 'error'

export interface ModelStatus {
  state: ModelState
  model: string
  modelDir: string
  error: string
  loadedAt: number | null
}

export interface ModelRuntimeOptions<T> {
  /** 模型 ID（同时作为 MODEL_DIR 下的目录名） */
  modelId: string
  /** 中文称呼，用于安装提示与加载日志，如「语义模型」 */
  title: string
  /** 必须存在的文件（相对于模型目录） */
  requiredFiles: string[]
  /** 实际加载实现：返回可调用的运行时对象 */
  load: (modelPath: string) => Promise<T>
}

export interface ModelRuntime<T> {
  readonly modelId: string
  readonly path: string
  status(): ModelStatus
  installed(): boolean
  load(): Promise<T>
}

/** 让 transformers.js 只从本地 MODEL_DIR 加载模型，避免运行时外网请求 */
export async function importTransformers(): Promise<typeof import('@huggingface/transformers')> {
  const mod = await import('@huggingface/transformers')
  const env = mod.env as unknown as Record<string, unknown>
  env.localModelPath = MODEL_DIR
  env.allowRemoteModels = false
  env.allowLocalModels = true
  return mod
}

/** 创建一个具备统一状态机与懒加载语义的模型运行时 */
export function createModelRuntime<T>(options: ModelRuntimeOptions<T>): ModelRuntime<T> {
  const modelPath = path.join(MODEL_DIR, options.modelId)
  let runtimePromise: Promise<T> | null = null
  let status: ModelStatus = {
    state: 'idle',
    model: options.modelId,
    modelDir: modelPath,
    error: '',
    loadedAt: null
  }

  const installed = (): boolean =>
    options.requiredFiles.every((file) => fs.existsSync(path.join(modelPath, file)))

  const load = async (): Promise<T> => {
    if (runtimePromise) return runtimePromise
    if (!installed()) {
      const message = `未找到${options.title}文件（${modelPath}），请先在服务端执行 npm run model:download`
      status = { ...status, state: 'error', error: message, loadedAt: null }
      throw new Error(message)
    }
    status = { ...status, state: 'loading', error: '', loadedAt: null }
    runtimePromise = options.load(modelPath).then((runtime) => {
      status = { ...status, state: 'ready', error: '', loadedAt: Date.now() }
      console.log(`[matching] ${options.title}已加载：${options.modelId}`)
      return runtime
    })
    runtimePromise.catch((error) => {
      runtimePromise = null
      status = {
        ...status,
        state: 'error',
        error: error instanceof Error ? error.message : String(error),
        loadedAt: null
      }
    })
    return runtimePromise
  }

  return {
    modelId: options.modelId,
    path: modelPath,
    status: () => ({ ...status }),
    installed,
    load
  }
}
