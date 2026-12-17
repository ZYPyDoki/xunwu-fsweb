/**
 * src/utils/feishu.ts
 * 职责：飞书独立机器人通知设置的前端 API 封装。
 * 推送由服务端以应用身份调用飞书 IM 开放接口完成（server/notify.ts），
 * App Secret 与 tenant_access_token 只在服务端出现，绝不下发前端。
 */
import { http } from '@/api/http'

export interface FeishuSetting {
  /** 是否开启飞书机器人通知 */
  enabled: boolean
  /** 目标群聊 ID（oc_ 开头） */
  chatId: string
  /** 群名称（展示用） */
  chatName: string
  /** 服务端是否已配置飞书应用凭证 */
  appReady: boolean
}

export interface BotChat {
  chatId: string
  name: string
  description: string
}

export interface BotResult {
  ok: boolean
  message: string
}

const DEFAULT_SETTING: FeishuSetting = {
  enabled: false,
  chatId: '',
  chatName: '',
  appReady: false
}

export async function loadFeishuSetting(): Promise<FeishuSetting> {
  try {
    return await http.get<FeishuSetting>('/feishu/settings')
  } catch {
    return { ...DEFAULT_SETTING }
  }
}

export async function saveFeishuSetting(
  setting: Pick<FeishuSetting, 'enabled' | 'chatId' | 'chatName'>
): Promise<boolean> {
  try {
    await http.put('/feishu/settings', {
      enabled: setting.enabled,
      chatId: setting.chatId.trim(),
      chatName: setting.chatName.trim()
    })
    return true
  } catch {
    return false
  }
}

/** 拉取应用机器人所在的群列表（需要应用具备机器人能力与群组信息权限） */
export async function loadFeishuChats(): Promise<{
  chats: BotChat[]
  message: string
}> {
  try {
    const result = await http.get<{ chats: BotChat[]; message?: string }>(
      '/feishu/chats',
      undefined,
      { silent: true }
    )
    return { chats: result.chats ?? [], message: result.message ?? '' }
  } catch {
    return { chats: [], message: '群列表加载失败，可手动填写群聊 ID' }
  }
}

export async function sendFeishuTest(): Promise<BotResult> {
  try {
    return await http.post<BotResult>('/feishu/test', undefined, { silent: true })
  } catch {
    return { ok: false, message: '测试消息发送失败，请检查机器人配置' }
  }
}
