/**
 * src/router/guard.ts
 * 职责：统一注册全局路由守卫 —— requireAuth 登录拦截、
 *       requireAdmin 管理员拦截（存 redirect 到 sessionStorage）、页面标题设置。
 *       页面组件内不写任何权限判断。
 * 依赖：vue-router、@/stores/user、@arco-design/web-vue（Message）
 * 注册：由 src/router/index.ts 调用 setupGuard(router)，无需在 main.ts 重复注册。
 */
import type { Router } from 'vue-router'
import { Message } from '@arco-design/web-vue'
import { useUserStore } from '@/stores/user'
import { isFeishuContainer, trySilentLogin } from '@/utils/feishu-auth'

const REDIRECT_KEY = 'lf_redirect'

/** 本次会话是否已完成首屏登录检查（只跑一次） */
let initialAuthChecked = false

export function setupGuard(router: Router): void {
  router.beforeEach(async (to) => {
    const userStore = useUserStore()

    // 0) 飞书客户端内首屏：展示品牌加载页，等 Cookie 校验 + 静默免登完成后
    //    再渲染页面 —— 顶栏头像随首屏一起出现，不再"打开几秒后才弹出"
    let splash = false
    if (!initialAuthChecked) {
      initialAuthChecked = true
      if (isFeishuContainer() && to.path !== '/login') {
        splash = true
        userStore.booting = true
      }
    }

    // 向服务端确认 HttpOnly Cookie 是否有效
    await userStore.ensureReady()
    if (splash) {
      if (!userStore.isLogin) await trySilentLogin()
      userStore.booting = false
    }

    // 1) 需要登录但未登录：飞书客户端内先静默免登，成功则放行原目标页（深链直达）
    if (to.meta.requireAuth && !userStore.isLogin) {
      if (isFeishuContainer() && (await trySilentLogin())) {
        // 免登成功，继续走后续的管理员权限判断
      } else {
        try {
          sessionStorage.setItem(REDIRECT_KEY, to.fullPath)
        } catch (error) {
          console.warn('[guard] 写入 redirect 失败', error)
        }
        Message.warning('请先登录')
        return {
          path: '/login',
          query: { redirect: to.fullPath }
        }
      }
    }

    // 2) 已登录用户访问登录页：直接回首页
    if (to.name === 'login' && userStore.isLogin) {
      return { path: '/home' }
    }

    // 3) 需要管理员权限但当前用户非管理员：拦截回首页
    if (to.meta.requireAdmin && !userStore.isAdmin) {
      Message.error('需要管理员权限')
      return { path: '/home' }
    }

    return true
  })

  router.afterEach((to) => {
    const title = (to.meta.title as string) || ''
    document.title = title ? `${title} - 校园失物招领` : '校园失物招领系统'
  })
}
