/**
 * src/utils/feishu.ts
 * 职责：飞书通知设置的前端 API 封装。
 * 真正的 Webhook 推送已迁移到服务端（server/notify.ts），
 * 因此不存在浏览器跨域问题，Webhook 地址也不会暴露给学生用户。
 */
import { http } from '@/api/http'

export interface FeishuSetting {
  /** 是否开启飞书通知 */
  enabled: boolean
  /** 飞书群自定义机器人 Webhook 地址 */
  webhookUrl: string
}

const DEFAULT_SETTING: FeishuSetting = { enabled: false, webhookUrl: '' }

export async function loadFeishuSetting(): Promise<FeishuSetting> {
  try {
    return await http.get<FeishuSetting>('/feishu/settings')
  } catch {
    return { ...DEFAULT_SETTING }
  }
}

export async function saveFeishuSetting(setting: FeishuSetting): Promise<boolean> {
  try {
    await http.put('/feishu/settings', {
      enabled: setting.enabled,
      webhookUrl: setting.webhookUrl.trim()
    })
    return true
  } catch {
    return false
  }
}

export async function sendFeishuTest(): Promise<boolean> {
  try {
    await http.post('/feishu/test')
    return true
  } catch {
    return false
  }
}
