/**
 * src/main.ts
 * 职责：创建 Vue 应用并按序装配插件 —— ArcoVue（组件库）→ Pinia（含自实现持久化插件）
 *       → Vue Router，最后挂载 #app。
 * 依赖：@arco-design/web-vue、pinia、./router、./api/storage、./styles/global.less
 * 样式说明：组件样式由 unplugin-vue-components 的 ArcoResolver 按需 sideEffect 加载，
 *           此处不再全量引入 arco.css，避免样式重复打包。
 */
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import ArcoVue from '@arco-design/web-vue'
import App from './App.vue'
import router from './router'
import { Message } from '@arco-design/web-vue'
import { piniaPersist } from './api/storage'
import { useUserStore } from './stores/user'
import {
  canAutoReauth,
  isFeishuContainer,
  markAutoReauth,
  trySilentLogin
} from './utils/feishu-auth'
// 命令式 API（Message/Modal）由 JS 显式调用，ArcoResolver 无法附带样式，需全局引入
import '@arco-design/web-vue/es/message/style/index.js'
import '@arco-design/web-vue/es/modal/style/index.js'
import './styles/global.less'

const app = createApp(App)

// Pinia 需在 app.use(pinia) 前注册持久化插件
const pinia = createPinia()
pinia.use(piniaPersist)

// 按全局架构约定顺序装配
app.use(ArcoVue) // 1. Arco 组件全局注册（模板中仍由 resolver 按需附带样式）
app.use(pinia) // 2. 状态管理（localStorage 持久化生效）

// 服务端返回 401 时统一清理登录态：飞书客户端内先尝试自动续登一次，其余情况回登录页
window.addEventListener('lf:unauthorized', async () => {
  const userStore = useUserStore()
  const wasLoggedIn = userStore.isLogin
  userStore.clearSession()
  if (!wasLoggedIn) return

  if (isFeishuContainer() && canAutoReauth()) {
    markAutoReauth()
    if (await trySilentLogin(true)) {
      // 续登成功：整页刷新一次（标记防循环），让所有已失效的请求重新发起
      window.location.reload()
      return
    }
  }

  if (router.currentRoute.value.path !== '/login') {
    Message.warning('登录已失效，请重新登录')
    void router.replace({
      path: '/login',
      query: { redirect: router.currentRoute.value.fullPath }
    })
  }
})

app.use(router) // 3. 路由（守卫在 router/guard.ts 统一注册）

app.mount('#app')
