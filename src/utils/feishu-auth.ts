/**
 * src/utils/feishu-auth.ts
 * 职责：飞书免登的前端入口 —— 读取开关、判断是否在飞书容器内、
 *       加载官方 JSSDK 取免登 code（客户端内无感登录）、跳转授权页（外部浏览器回退）。
 * 说明：免登 code 由页内 JSAPI 获取，不经过重定向，因此不需要 state；
 *       授权跳转仍由服务端拼 URL（App ID 不下发到前端逻辑里）。
 */
import { http } from '@/api/http'
import { useUserStore } from '@/stores/user'
import type { User } from '@/types'

export interface FeishuAuthConfig {
  /** 服务端是否已配置好飞书登录 */
  enabled: boolean
  appId: string
  /** 本地调试的假登录模式 */
  mock: boolean
}

const FALLBACK: FeishuAuthConfig = {
  enabled: false,
  appId: '',
  mock: false
}

let configPromise: Promise<FeishuAuthConfig> | null = null

export function loadFeishuAuthConfig(force = false): Promise<FeishuAuthConfig> {
  if (force) configPromise = null
  if (!configPromise) {
    configPromise = http
      .get<FeishuAuthConfig>('/feishu/auth/config', undefined, { silent: true })
      .catch(() => ({ ...FALLBACK }))
  }
  return configPromise
}

/** 是否在飞书 / Lark 客户端内打开（WebView 的 UA 带 Lark） */
export function isFeishuContainer(): boolean {
  if (typeof navigator === 'undefined') return false
  return /Lark|Feishu|feishu/i.test(navigator.userAgent)
}

/** 当前页面地址（登录成功后回到这里） */
export function currentPath(): string {
  if (typeof window === 'undefined') return '/home'
  return `${window.location.pathname}${window.location.search}`
}

/** 跳转飞书授权页（整页跳转，回来后由回调写入登录态） */
export function startFeishuLogin(next: string = currentPath()): void {
  window.location.href = `/api/feishu/auth/start?next=${encodeURIComponent(next)}`
}

/* ------------------------- 客户端内免登（JSSDK） ------------------------- */

/** 官方当前版本的 H5 JS-SDK */
const JSSDK_URL = 'https://lf-scm-cn.feishucdn.com/lark/op/h5-js-sdk-1.5.48.js'

interface JsapiResponse {
  code?: string
}

interface JsapiError {
  errno?: number
  errCode?: number
  errMsg?: string
}

interface TtApi {
  requestAccess?: (options: {
    appID: string
    scopeList: string[]
    state: string
    success?: (res: JsapiResponse) => void
    fail?: (err: JsapiError) => void
  }) => void
  requestAuthCode?: (options: {
    appId: string
    success?: (res: JsapiResponse) => void
    fail?: (err: JsapiError) => void
  }) => void
}

declare global {
  interface Window {
    tt?: TtApi
    h5sdk?: { ready: (callback: () => void) => void }
  }
}

let jssdkPromise: Promise<void> | null = null

/**
 * 动态加载飞书 H5 JS-SDK 并等待 h5sdk.ready。
 * 仅在飞书容器内加载；外部浏览器直接 reject，避免无谓请求。
 */
export function loadJssdk(): Promise<void> {
  if (!isFeishuContainer()) {
    return Promise.reject(new Error('当前不在飞书客户端内'))
  }
  if (jssdkPromise) return jssdkPromise

  jssdkPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement('script')
    script.src = JSSDK_URL
    script.async = true

    const loadTimer = setTimeout(() => {
      reject(new Error('飞书 JSSDK 加载超时'))
    }, 5000)

    script.onload = () => {
      clearTimeout(loadTimer)
      const readyTimer = setTimeout(() => {
        reject(new Error('飞书 JSSDK 初始化超时'))
      }, 5000)
      const done = () => {
        clearTimeout(readyTimer)
        resolve()
      }
      if (window.h5sdk?.ready) {
        window.h5sdk.ready(done)
      } else {
        done()
      }
    }

    script.onerror = () => {
      clearTimeout(loadTimer)
      reject(new Error('飞书 JSSDK 加载失败'))
    }

    document.head.appendChild(script)
  }).catch((error) => {
    // 失败后允许下一次重试
    jssdkPromise = null
    throw error
  })

  return jssdkPromise
}

/**
 * 获取客户端免登 code。
 * 优先 requestAuthCode（静默免登，V5.1.0+ 全支持，不弹客户端界面）；
 * requestAccess 是「用户授权」接口，会弹原生授权框、条件不满足时客户端直接弹「授权失败」，
 * 仅当 JSSDK 过旧没有 requestAuthCode 时才使用。
 * 两个 JSAPI 均无需网页应用鉴权（config），但必须在 h5sdk.ready 之后调用。
 */
export async function getSilentCode(appId: string): Promise<string> {
  let timer: number | undefined
  // 整体（加载 JSSDK + JSAPI 取码）8 秒超时
  const deadline = new Promise<never>((_, reject) => {
    timer = window.setTimeout(
      () => reject(new Error('获取飞书免登授权码超时')),
      8000
    )
  })
  try {
    return await Promise.race([requestCode(appId), deadline])
  } finally {
    if (timer !== undefined) window.clearTimeout(timer)
  }
}

async function requestCode(appId: string): Promise<string> {
  await loadJssdk()

  return new Promise<string>((resolve, reject) => {
    let settled = false

    const done = (code: string): void => {
      if (settled) return
      settled = true
      if (code) resolve(code)
      else reject(new Error('飞书未返回授权码'))
    }

    const fail = (err?: JsapiError): void => {
      if (settled) return
      settled = true
      // errCode 10235/10236 = 当前页面 URL 未配置在应用「安全设置 > 重定向 URL」中
      const detail = err?.errCode ?? err?.errno
      reject(
        new Error(
          detail
            ? `飞书免登取码失败（错误码 ${detail}），请确认当前页面地址已配置在应用重定向 URL 中`
            : '飞书未返回授权码'
        )
      )
    }

    const tt = window.tt
    if (tt?.requestAuthCode) {
      tt.requestAuthCode({
        appId,
        success: (res) => done(String(res?.code ?? '')),
        fail: (err) => fail(err)
      })
      return
    }

    // 仅 JSSDK 过旧（无 requestAuthCode）时才走用户授权接口
    if (!tt?.requestAccess) {
      fail()
      return
    }
    tt.requestAccess({
      appID: appId,
      scopeList: [],
      state: Math.random().toString(36).slice(2),
      success: (res) => done(String(res?.code ?? '')),
      fail: (err) => fail(err)
    })
  })
}

const SILENT_TRIED_KEY = 'lf_silent_tried'
const REAUTH_TRIED_KEY = 'lf_reauth_tried'
const AUTO_OAUTH_KEY = 'lf_auto_oauth'

/** 最近一次静默免登失败的原因（服务端已映射为中文文案） */
let lastSilentError = ''

export function getLastSilentError(): string {
  return lastSilentError
}

function readFlag(key: string): boolean {
  try {
    return sessionStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

function writeFlag(key: string, value: boolean): void {
  try {
    if (value) sessionStorage.setItem(key, '1')
    else sessionStorage.removeItem(key)
  } catch {
    // 隐私模式下 sessionStorage 不可用，忽略
  }
}

/**
 * 客户端内静默免登：JSSDK 取 code → POST /feishu/auth/silent → 写入登录态。
 * 会话级防循环：自动调用每次会话只尝试一次（成功后清除标记），
 * 用户手动「重试」可传 force=true 绕过标记。
 */
export async function trySilentLogin(force = false): Promise<boolean> {
  if (!isFeishuContainer()) return false
  if (!force && readFlag(SILENT_TRIED_KEY)) return false
  writeFlag(SILENT_TRIED_KEY, true)
  lastSilentError = ''

  try {
    const config = await loadFeishuAuthConfig()
    if (!config.enabled) return false
    const code = await getSilentCode(config.appId)
    const result = await http.post<{ user: User }>(
      '/feishu/auth/silent',
      { code },
      { silent: true }
    )
    useUserStore().setUser(result.user)
    writeFlag(SILENT_TRIED_KEY, false)
    writeFlag(REAUTH_TRIED_KEY, false)
    writeFlag(AUTO_OAUTH_KEY, false)
    return true
  } catch (error) {
    // 服务端返回的映射文案优先（如「该账号已被封禁，请联系管理员」）
    lastSilentError = (error as Error)?.message || ''
    return false
  }
}

/** 401 自动续登：同一会话只允许自动续登一次 */
export function canAutoReauth(): boolean {
  return !readFlag(REAUTH_TRIED_KEY)
}

export function markAutoReauth(): void {
  writeFlag(REAUTH_TRIED_KEY, true)
}

/** 免登失败自动改用授权登录：同一会话只自动跳转一次，防止失败页 ↔ 授权页死循环 */
export function canAutoOauthFallback(): boolean {
  return !readFlag(AUTO_OAUTH_KEY)
}

export function markAutoOauthFallback(): void {
  writeFlag(AUTO_OAUTH_KEY, true)
}
