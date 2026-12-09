/**
 * src/composables/useAuth.ts
 * 职责：登录能力组合式函数 —— 封装 userStore 的登录态与登出动作，
 *       提供 requireLogin() 供需要登录的操作前置拦截。
 * 依赖：@/stores/user、vue-router（useRouter）、@arco-design/web-vue（Message）
 * 注册：仅可在 setup 上下文中调用：const { isLogin, requireLogin } = useAuth()
 */
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import { Message } from '@arco-design/web-vue'
import { useUserStore } from '@/stores/user'

export function useAuth() {
  const userStore = useUserStore()
  const router = useRouter()

  /** 响应式登录态 */
  const isLogin = computed(() => userStore.isLogin)
  /** 响应式管理员态 */
  const isAdmin = computed(() => userStore.isAdmin)
  /** 当前用户信息（只读引用） */
  const currentUser = computed(() => userStore.currentUser)

  /** 登出并跳转首页 */
  function logout(): void {
    userStore.logout()
    Message.success('已退出登录')
    router.push('/home')
  }

  /**
   * 登录前置拦截：未登录时提示并跳转登录页（携带 redirect）
   * @returns 已登录返回 true，否则 false
   */
  function requireLogin(): boolean {
    if (userStore.isLogin) {
      return true
    }
    Message.warning('请先登录后再操作')
    router.push({
      path: '/login',
      query: { redirect: router.currentRoute.value.fullPath }
    })
    return false
  }

  return {
    userStore,
    currentUser,
    isLogin,
    isAdmin,
    logout,
    requireLogin
  }
}
