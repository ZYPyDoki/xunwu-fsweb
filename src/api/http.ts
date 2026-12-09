/**
 * src/api/http.ts
 * 职责：浏览器端统一 API 客户端。
 * - 同源请求自带 HttpOnly Cookie，无需在前端保存 token
 * - 非 2xx 统一弹错误提示，并抛出 ApiError 供页面按需处理
 * - 401 时广播事件，由 main.ts 统一清理登录态
 */
import { Message } from '@arco-design/web-vue'

export class ApiError extends Error {
  status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

type Query = Record<string, string | number | boolean | undefined | null>

function buildQuery(params?: Query): string {
  if (!params) return ''
  const search = new URLSearchParams()
  Object.entries(params).forEach(([key, value]) => {
    if (value === undefined || value === null || value === '') return
    search.set(key, String(value))
  })
  const query = search.toString()
  return query ? `?${query}` : ''
}

async function parseResponse(response: Response): Promise<unknown> {
  const raw = await response.text()
  if (!raw) return {}
  try {
    return JSON.parse(raw)
  } catch {
    return { message: raw }
  }
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  silent = false
): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api${path}`, {
      credentials: 'include',
      ...options
    })
  } catch {
    Message.error('无法连接服务器，请检查网络或服务是否已启动')
    throw new ApiError(0, '网络错误')
  }

  const body = (await parseResponse(response)) as { message?: string }
  if (!response.ok) {
    if (response.status === 401 && !silent) {
      window.dispatchEvent(new CustomEvent('lf:unauthorized'))
    }
    const message = body.message || `请求失败（${response.status}）`
    if (!silent) Message.error(message)
    throw new ApiError(response.status, message)
  }
  return body as T
}

function jsonRequest(method: string, body?: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  }
}

export const http = {
  get<T>(path: string, params?: Query, options?: { silent?: boolean }): Promise<T> {
    return request<T>(`${path}${buildQuery(params)}`, {}, options?.silent)
  },
  post<T>(path: string, body?: unknown, options?: { silent?: boolean }): Promise<T> {
    return request<T>(path, jsonRequest('POST', body), options?.silent)
  },
  put<T>(path: string, body?: unknown): Promise<T> {
    return request<T>(path, jsonRequest('PUT', body))
  },
  patch<T>(path: string, body?: unknown): Promise<T> {
    return request<T>(path, jsonRequest('PATCH', body))
  },
  delete<T>(path: string): Promise<T> {
    return request<T>(path, { method: 'DELETE' })
  },
  upload<T>(path: string, formData: FormData): Promise<T> {
    return request<T>(path, { method: 'POST', body: formData })
  }
}

/** 上传图片并返回可访问 URL；失败返回空字符串，错误已由上层提示 */
export async function uploadImage(file: File): Promise<string> {
  const allowed = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
  if (!allowed.includes(file.type)) {
    Message.error('仅支持 JPG / PNG / WEBP / GIF 图片')
    return ''
  }
  if (file.size > 5 * 1024 * 1024) {
    Message.error('图片不能超过 5MB')
    return ''
  }
  const data = new FormData()
  data.append('file', file)
  try {
    const result = await http.upload<{ url: string }>('/uploads', data)
    return result.url
  } catch {
    return ''
  }
}
