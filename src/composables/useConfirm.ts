/**
 * src/composables/useConfirm.ts
 * 职责：统一全站二次确认弹窗 —— 对 Arco Modal.confirm 的薄封装，
 *       固定「取消 / 确认」按钮文案、点击遮罩不关闭、弹窗宽度，
 *       并提供 danger（红色，删除/封禁）与 warning（橙色，下架/重置）语义化方法。
 * 依赖：@arco-design/web-vue（Modal，样式已在 main.ts 全局引入）
 * 注册：在任意 setup / 事件回调中 const { confirm, dangerConfirm } = useConfirm()；
 *       onOk 支持返回 Promise，Arco 会自动给确认按钮加 loading 并等待其 resolve。
 */
import { Modal } from '@arco-design/web-vue'

/** 确认弹窗入参（title 必填，其余可选） */
export interface ConfirmOptions {
  title: string
  content?: string
  /** 确认按钮文案，默认「确定」 */
  okText?: string
  /** 取消按钮文案，默认「取消」 */
  cancelText?: string
  /** 确认后的回调；返回 Promise 时按钮自动进入 loading */
  onOk?: () => void | Promise<void>
  /** 取消回调 */
  onCancel?: () => void
}

/** 按钮语义色：default 主色 / danger 红色 / warning 橙色 */
type ConfirmTone = 'default' | 'danger' | 'warning'

export function useConfirm() {
  /** 基础确认弹窗，tone 控制确认按钮语义色 */
  function confirm(options: ConfirmOptions, tone: ConfirmTone = 'default'): void {
    const okStatus =
      tone === 'danger' ? 'danger' : tone === 'warning' ? 'warning' : undefined

    Modal.confirm({
      title: options.title,
      content: options.content ?? '',
      okText: options.okText ?? '确定',
      cancelText: options.cancelText ?? '取消',
      width: 420,
      maskClosable: false,
      escToClose: false,
      // 危险 / 警示操作给确认按钮上色
      ...(okStatus ? { okButtonProps: { status: okStatus } } : {}),
      onOk: options.onOk,
      onCancel: options.onCancel
    })
  }

  /** 危险操作确认（删除、封禁、清空等），确认按钮红色 */
  function dangerConfirm(options: ConfirmOptions): void {
    confirm(
      {
        okText: '确认删除',
        ...options
      },
      'danger'
    )
  }

  /** 警示操作确认（下架、删除、标记已找回等），确认按钮橙色 */
  function warningConfirm(options: ConfirmOptions): void {
    confirm(
      {
        okText: '确认',
        ...options
      },
      'warning'
    )
  }

  return { confirm, dangerConfirm, warningConfirm }
}
