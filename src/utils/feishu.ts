/**
 * src/utils/feishu.ts
 * 职责：飞书独立机器人「个人私聊通知」设置的前端 API 封装。
 * 推送由服务端以应用身份调用飞书 IM 开放接口发给用户本人（server/notify.ts），
 * App Secret 与 tenant_access_token 只在服务端出现，绝不下发前端。
 */
import { http } from '@/api/http'

export interface FeishuSetting {
  /** 是否开启飞书机器人通知（管理员全局开关） */
  enabled: boolean
  /** 服务端是否已配置飞书应用凭证 */
  appReady: boolean
}

export interface BotResult {
  ok: boolean
  message: string
}

const DEFAULT_SETTING: FeishuSetting = { enabled: false, appReady: false }

export async function loadFeishuSetting(): Promise<FeishuSetting> {
  try {
    return await http.get<FeishuSetting>('/feishu/settings')
  } catch {
    return { ...DEFAULT_SETTING }
  }
}

export async function saveFeishuSetting(enabled: boolean): Promise<boolean> {
  try {
    await http.put('/feishu/settings', { enabled })
    return true
  } catch {
    return false
  }
}

/** 给当前管理员本人发一条私聊测试消息 */
export async function sendFeishuTest(): Promise<BotResult> {
  try {
    return await http.post<BotResult>('/feishu/test', undefined, { silent: true })
  } catch {
    return { ok: false, message: '测试消息发送失败，请检查机器人配置' }
  }
}
