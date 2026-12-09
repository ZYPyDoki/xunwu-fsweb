/**
 * server/feishu.ts
 * 职责：飞书开放平台「网页应用免登」的最小客户端。
 * 流程：授权页（accounts.feishu.cn/authen/v1/authorize）→ 回调拿 code
 *      → POST accounts.feishu.cn/oauth/v3/token 换取 user_access_token
 *      → GET open.feishu.cn/open-apis/authen/v1/user_info 拿身份。
 * 说明：只做登录，不申请额外权限；App Secret 只在服务端出现，绝不下发前端。
 *       客户端内免登由前端 JSSDK 取 code 后调用 /api/feishu/auth/silent，不走重定向。
 *       shortcut: OAuth 回退流程不启用 PKCE——飞书 oauth/v3/token 对带 code_verifier
 *       的请求固定返回 20049（上游 issue larksuite/oapi-sdk-go#230），待其修复后恢复；
 *       期间靠 state Cookie 校验防 CSRF，App Secret 在服务端防授权码注入。
 */
import { FEISHU, FEISHU_ENABLED } from './config'

export interface FeishuIdentity {
  openId: string
  unionId: string
  tenantKey: string
  name: string
  avatarUrl: string
  /** 需要「获取用户 ID」权限才会返回；没有时为空 */
  userId: string
  email: string
}

const AUTHORIZE_URL = 'https://accounts.feishu.cn/open-apis/authen/v1/authorize'
/** 官方现行版本（v2 已废弃，v3 请求参数与响应结构一致）；仅用于网页 OAuth 重定向流程的 code */
const TOKEN_URL = 'https://accounts.feishu.cn/oauth/v3/token'
/** 端内免登 JSAPI（requestAuthCode/requestAccess）的 code 换 token 端点（官方接入指南第五步） */
const SILENT_TOKEN_URL = 'https://open.feishu.cn/open-apis/authen/v2/oauth/token'
const USER_INFO_URL = 'https://open.feishu.cn/open-apis/authen/v1/user_info'

export const FEISHU_LOGIN_ENABLED = FEISHU_ENABLED

/** 回调地址：优先 PUBLIC_URL，其次按当前请求推断（反代后仍正确） */
export function buildRedirectUri(origin: string): string {
  return `${FEISHU.publicUrl || origin}/api/feishu/auth/callback`
}

/** 拼授权页地址；mock 模式直接回本地回调，方便没有真凭证时联调 */
export function buildAuthorizeUrl(redirectUri: string, state: string): string {
  if (FEISHU.mock) {
    return `/api/feishu/auth/callback?code=mock&state=${encodeURIComponent(state)}`
  }
  const params = new URLSearchParams({
    client_id: FEISHU.appId,
    redirect_uri: redirectUri,
    response_type: 'code',
    state
  })
  if (FEISHU.scopes) params.set('scope', FEISHU.scopes)
  return `${AUTHORIZE_URL}?${params.toString()}`
}

export interface FeishuApiError extends Error {
  feishuCode?: number
  logId?: string
}

type Json = Record<string, unknown>

async function requestJson(url: string, init: RequestInit): Promise<Json> {
  const response = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(8000)
  })
  const text = await response.text()
  let body: Json
  try {
    body = JSON.parse(text) as Json
  } catch {
    throw new Error(`飞书接口返回非 JSON（HTTP ${response.status}）`)
  }
  if (!response.ok || (typeof body.code === 'number' && body.code !== 0)) {
    const message =
      (body.msg as string) ||
      (body.message as string) ||
      (body.error_description as string) ||
      (body.error as string) ||
      `HTTP ${response.status}`
    const error: FeishuApiError = new Error(`飞书接口调用失败：${message}`)
    if (typeof body.code === 'number') error.feishuCode = body.code
    if (typeof body.error_log_id === 'string') error.logId = body.error_log_id
    throw error
  }
  return body
}

/** code 换 user_access_token；silent 流程不传 redirect_uri，OAuth 回退流程必须传 */
export async function exchangeCode(
  code: string,
  redirectUri?: string
): Promise<string> {
  const payload: Record<string, string> = {
    grant_type: 'authorization_code',
    client_id: FEISHU.appId,
    client_secret: FEISHU.appSecret,
    code
  }
  if (redirectUri) payload.redirect_uri = redirectUri
  // 免登 code（无 redirect_uri）只能在 authen/v2 端点换 token，发到 oauth/v3 会校验失败
  const body = await requestJson(redirectUri ? TOKEN_URL : SILENT_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(payload)
  })
  const token = body.access_token as string | undefined
  if (!token) throw new Error('飞书未返回 access_token')
  return token
}

/** user_access_token 换用户身份 */
export async function fetchIdentity(accessToken: string): Promise<FeishuIdentity> {
  const body = await requestJson(USER_INFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` }
  })
  const data = (body.data ?? {}) as Json
  const openId = String(data.open_id ?? '')
  if (!openId) throw new Error('飞书未返回 open_id')
  return {
    openId,
    unionId: String(data.union_id ?? ''),
    tenantKey: String(data.tenant_key ?? ''),
    name: String(data.name ?? data.en_name ?? '飞书用户'),
    avatarUrl: String(data.avatar_url ?? data.avatar_middle ?? ''),
    userId: String(data.user_id ?? ''),
    email: String(data.enterprise_email ?? data.email ?? '')
  }
}

/**
 * mock 模式：没有真凭证时用固定假身份把链路跑通（仅本地调试）。
 * 传入 variant 可得到第二个假身份（如 'student'），供冒烟测试同时验证管理员与学生。
 */
export function mockIdentity(variant = ''): FeishuIdentity {
  if (variant === 'student') {
    return {
      openId: 'ou_mock_student_000000000000000000',
      unionId: 'on_mock_student_000000000000000000',
      tenantKey: 'mock_tenant',
      name: '测试学生',
      avatarUrl: '',
      userId: '20230102',
      email: 'student@mock.local'
    }
  }
  return {
    openId: 'ou_mock_000000000000000000000000',
    unionId: 'on_mock_000000000000000000000000',
    tenantKey: 'mock_tenant',
    name: '测试同学',
    avatarUrl: '',
    userId: '20230101',
    email: 'test@mock.local'
  }
}

/** 本地账号可用作 student_id 的候选值（可读性优先） */
export function pickStudentId(identity: FeishuIdentity): string {
  if (identity.userId) return identity.userId
  if (identity.email && identity.email.includes('@')) {
    return identity.email.split('@')[0]
  }
  return `FS${identity.openId.replace(/[^a-zA-Z0-9]/g, '').slice(-10)}`
}
