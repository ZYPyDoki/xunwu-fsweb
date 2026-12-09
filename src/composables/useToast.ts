/**
 * src/composables/useToast.ts
 * 职责：统一全站轻提示 —— 对 Arco Message 的薄封装，固定展示时长与最大条数，
 *       避免各页面散落不同 duration 的 Message 调用。
 * 依赖：@arco-design/web-vue（Message，样式已在 main.ts 全局引入）
 * 注册：在任意 setup / 事件回调中 const toast = useToast()；
 *       调用 toast.success('发布成功')、toast.error('失败')、toast.warning('请先登录')。
 *       loading 返回 Message 实例，异步结束后需手动调用返回值的 close()。
 */
import { Message } from '@arco-design/web-vue'

/** Message 实例类型（含 close()），用 ReturnType 推导避免依赖内部命名导出 */
export type MessageReturn = ReturnType<typeof Message.success>

/** 统一展示时长（毫秒） */
const DEFAULT_DURATION = 2000

export function useToast() {
  /** 成功提示（绿色） */
  function success(content: string, duration: number = DEFAULT_DURATION): MessageReturn {
    return Message.success({ content, duration })
  }

  /** 普通信息提示（蓝色 / 中性） */
  function info(content: string, duration: number = DEFAULT_DURATION): MessageReturn {
    return Message.info({ content, duration })
  }

  /** 警告提示（橙色） */
  function warning(content: string, duration: number = DEFAULT_DURATION): MessageReturn {
    return Message.warning({ content, duration })
  }

  /** 错误提示（红色），错误信息适当延长停留 */
  function error(content: string, duration: number = 3000): MessageReturn {
    return Message.error({ content, duration })
  }

  /** 加载中提示（不自动关闭），返回实例，任务结束后调用 .close() */
  function loading(content: string): MessageReturn {
    return Message.loading({ content, duration: 0, closable: false })
  }

  return { success, info, warning, error, loading }
}
