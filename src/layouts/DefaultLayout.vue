<!--
  src/layouts/DefaultLayout.vue
  职责：前台统一布局 —— 桌面端顶部横向导航栏（品牌 + 菜单 + 壁纸切换 + 用户区），
        移动端底部自定义导航栏四 Tab（首页/资讯/论坛/我的，Arco web-vue 无 TabBar 组件）；
        中部为路由出口，使用 <transition> 做路由淡入淡出。登录态变化时刷新用户区并兜底跳转。
  依赖 store：userStore（登录态/用户信息）、backgroundStore（壁纸）
  依赖组件：Arco a-layout / a-menu / a-avatar / a-dropdown / a-button；
            图标 @arco-design/web-vue/es/icon；@vueuse/core useBreakpoints
  注册：在 src/router/index.ts 作为前台父路由组件，children 为 home/news/forum/profile 等；
        /login 与 /admin 不套此布局。
-->
<template>
  <a-layout class="default-layout">
    <!-- ============ 桌面端顶部导航 ============ -->
    <a-layout-header v-if="!isMobile" class="top-header">
      <div class="header-inner">
        <div class="brand" @click="navigate('home')">
          <span class="brand-logo">校</span>
          <span class="brand-name">校园失物招领</span>
        </div>

        <a-menu
          mode="horizontal"
          class="top-menu"
          :selected-keys="[activeMenu]"
          :auto-open-selected="false"
          @menu-item-click="onMenuClick"
        >
          <a-menu-item key="home">
            <template #icon><IconHome /></template>
            首页
          </a-menu-item>
          <a-menu-item key="news">
            <template #icon><IconBook /></template>
            资讯
          </a-menu-item>
          <a-menu-item key="forum">
            <template #icon><IconMessage /></template>
            论坛
          </a-menu-item>
          <a-menu-item key="profile">
            <template #icon><IconUser /></template>
            我的
          </a-menu-item>
        </a-menu>

        <div class="header-right">
          <!-- 消息中心：未读角标（只提醒命中匹配与认领进展） -->
          <a-badge
            v-if="userStore.isLogin"
            :count="notifyStore.unread"
            :max-count="99"
            dot-class-name="notice-dot"
          >
            <a-button
              type="text"
              shape="circle"
              class="theme-btn"
              title="消息中心"
              @click="router.push('/messages')"
            >
              <IconNotification />
            </a-button>
          </a-badge>

          <!-- 换一张壁纸 -->
          <a-button
            type="text"
            shape="circle"
            class="theme-btn"
            title="换一张背景"
            @click="changeBackdrop"
          >
            <IconBgColors />
          </a-button>

          <!-- 未登录：登录入口 -->
          <a-button
            v-if="!userStore.isLogin"
            type="outline"
            size="small"
            @click="goLogin"
          >
            <template #icon><IconImport /></template>
            登录
          </a-button>

          <!-- 已登录：用户下拉 -->
          <a-dropdown v-else @select="onUserMenuSelect">
            <div class="user-trigger">
              <a-avatar :size="28" :style="{ backgroundColor: avatarColor }">
                {{ avatarText }}
              </a-avatar>
              <span class="user-name">{{ userStore.currentUser?.nickname }}</span>
              <IconDown class="user-caret" />
            </div>
            <template #content>
              <a-doption value="profile">
                <template #icon><IconUser /></template>
                个人中心
              </a-doption>
              <a-doption value="messages">
                <template #icon><IconNotification /></template>
                消息中心
              </a-doption>
              <a-doption v-if="userStore.isAdmin" value="admin">
                <template #icon><IconDashboard /></template>
                后台管理
              </a-doption>
              <a-doption value="logout">
                <template #icon><IconExport /></template>
                退出登录
              </a-doption>
            </template>
          </a-dropdown>
        </div>
      </div>
    </a-layout-header>

    <!-- ============ 路由出口（淡入淡出） ============ -->
    <a-layout-content class="layout-content">
      <router-view v-slot="{ Component }">
        <transition name="page-fade" mode="out-in">
          <component :is="Component" :key="route.path" />
        </transition>
      </router-view>
    </a-layout-content>

    <!-- ============ 移动端底部导航（Arco web-vue 无 TabBar，自定义对齐 Arco 风格） ============ -->
    <nav v-if="isMobile" class="mobile-tabbar" aria-label="底部导航">
      <button
        v-for="item in mobileNav"
        :key="item.key"
        type="button"
        class="tabbar-item"
        :class="{ active: activeMenu === item.key }"
        @click="navigate(item.key)"
      >
        <a-badge
          v-if="item.key === 'messages' && notifyStore.unread > 0"
          :count="notifyStore.unread"
          :max-count="99"
          dot-class-name="notice-dot"
        >
          <component :is="item.icon" class="tabbar-icon" />
        </a-badge>
        <component :is="item.icon" v-else class="tabbar-icon" />
        <span class="tabbar-label">{{ item.label }}</span>
      </button>
    </nav>
  </a-layout>
</template>

<script setup lang="ts">
import { computed, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useBreakpoints } from '@vueuse/core'
import {
  IconHome,
  IconBook,
  IconMessage,
  IconUser,
  IconDown,
  IconImport,
  IconExport,
  IconDashboard,
  IconBgColors,
  IconNotification
} from '@arco-design/web-vue/es/icon'
import { useUserStore } from '@/stores/user'
import { useNotifyStore } from '@/stores/notify'
import { useBackgroundStore } from '@/stores/background'
import { useAuth } from '@/composables/useAuth'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()
const notifyStore = useNotifyStore()
const backgroundStore = useBackgroundStore()
const { logout } = useAuth()

// 断点对齐飞书响应式规范：XS < 600px，S 600–1023px，M ≥ 1024px
const { smaller } = useBreakpoints({ mobile: 600, pad: 1024 })
const isMobile = smaller('mobile')

/** 顶部 / 底部导航当前高亮项 */
const activeMenu = computed<string>(() => {
  if (route.path.startsWith('/messages')) return 'messages'
  if (route.path.startsWith('/forum')) return 'forum'
  if (route.path.startsWith('/profile')) return 'profile'
  if (route.path.startsWith('/news')) return 'news'
  if (route.path === '/home' && route.query.tab === 'news') return 'news'
  return 'home'
})

/** 头像文字（昵称首字）与底色（按用户 ID 哈希取色） */
const avatarText = computed(() => {
  const name = userStore.currentUser?.nickname ?? '客'
  return name.slice(0, 1)
})
const AVATAR_COLORS = [
  '#1456F0',
  '#0FC6C2',
  '#14C9C9',
  '#F7BA1E',
  '#F53F3F',
  '#722ED1',
  '#00B42A'
]
const avatarColor = computed(() => {
  const id = userStore.currentUser?.id ?? ''
  let hash = 0
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
})

/** 菜单 / TabBar 跳转 */
function navigate(key: string): void {
  if (key === 'home') {
    if (route.path !== '/home') router.push('/home')
    else if (route.query.tab) router.replace({ path: '/home' })
    return
  }
  if (key === 'news') {
    router.push({ path: '/home', query: { tab: 'news' } })
    return
  }
  if (key === 'forum') {
    router.push('/forum')
    return
  }
  if (key === 'profile') {
    router.push('/profile')
  }
  if (key === 'messages') {
    router.push('/messages')
  }
}

/** 桌面菜单跳转（事件 key 统一转字符串） */
function onMenuClick(key: string | number): void {
  navigate(String(key))
}

/** 移动端底部导航项（图标为 Arco 图标组件，直接渲染） */
const mobileNav = [
  { key: 'home', label: '首页', icon: IconHome },
  { key: 'news', label: '资讯', icon: IconBook },
  { key: 'forum', label: '论坛', icon: IconMessage },
  { key: 'messages', label: '消息', icon: IconNotification },
  { key: 'profile', label: '我的', icon: IconUser }
]

function goLogin(): void {
  router.push({ path: '/login', query: { redirect: route.fullPath } })
}

/** 顶栏「换一张」：壁纸被关掉时顺手打开，避免点了没反应 */
function changeBackdrop(): void {
  backgroundStore.enabled = true
  backgroundStore.next()
}

/** 已登录用户下拉菜单 */
function onUserMenuSelect(value: string | number | Record<string, unknown> | undefined): void {
  const key = String(value)
  if (key === 'profile') router.push('/profile')
  else if (key === 'messages') router.push('/messages')
  else if (key === 'admin') router.push('/admin/dashboard')
  else if (key === 'logout') logout()
}

// 未读角标：进入页面与切换路由时刷新一次（只读未读数，不产生提醒）
onMounted(() => {
  if (userStore.isLogin) void notifyStore.refreshUnread()
})

watch(
  () => [route.fullPath, userStore.isLogin] as const,
  ([, logged]) => {
    if (logged) void notifyStore.refreshUnread()
  }
)

// 登录态变化时刷新导航：登出后若停留在需登录页面，兜底回到首页（守卫统一拦截的补充）
watch(
  () => userStore.isLogin,
  (logged) => {
    if (!logged && route.meta.requireAuth) {
      router.replace('/home')
    }
  }
)
</script>

<style lang="less" scoped>
.default-layout {
  min-height: 100vh;
  background-color: @page-bg;
}

/* ---------------- 桌面顶栏 ---------------- */
.top-header {
  position: sticky;
  top: 0;
  z-index: 100;
  height: 56px;
  padding: 0;
  background-color: @header-bg;
  -webkit-backdrop-filter: saturate(1.3) blur(18px);
  backdrop-filter: saturate(1.3) blur(18px);
  border-bottom: 1px solid var(--lf-card-border);
  box-shadow: 0 1px 12px rgba(15, 23, 42, 0.05);
}

.header-inner {
  display: flex;
  align-items: center;
  height: 100%;
  max-width: 1136px;
  margin: 0 auto;
  padding: 0 24px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  user-select: none;
}

.brand-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 8px;
  background: @primary-color;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
}

.brand-name {
  font-size: 16px;
  font-weight: 700;
  color: var(--color-text-1);
  white-space: nowrap;
}

.top-menu {
  flex: 1;
  margin-left: 24px;
  background: transparent;
  border-bottom: none;
  line-height: 54px;

  :deep(.arco-menu-inner) {
    background: transparent;
  }

  :deep(.arco-menu-horizontal .arco-menu-icon-suffix) {
    display: none;
  }
}

.header-right {
  display: flex;
  align-items: center;
  gap: 8px;
}

.theme-btn {
  font-size: 20px;
}

.user-trigger {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 0.2s;

  &:hover {
    background-color: var(--color-fill-2);
  }
}

.user-name {
  font-size: 14px;
  color: var(--color-text-1);
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-caret {
  font-size: 12px;
  color: var(--color-text-3);
}

/* ---------------- 内容区 ---------------- */
.layout-content {
  min-height: calc(100vh - 56px);
}

/* ---------------- 移动端底部导航 ---------------- */
/* 规范：总高 48 + safe-area，图标 24，文字 10/16，选中 #1456F0 / 未选中 #8F959E */
.mobile-tabbar {
  position: fixed;
  z-index: 100;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  background: @header-bg;
  -webkit-backdrop-filter: saturate(1.3) blur(18px);
  backdrop-filter: saturate(1.3) blur(18px);
  border-top: 1px solid var(--lf-divider);
  box-shadow: @shadow-up;
  padding-bottom: env(safe-area-inset-bottom, 0px);
}

.tabbar-item {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0;
  height: 48px;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
  color: var(--lf-text-tertiary);
  font-size: 10px;
  line-height: 16px;
  transition: color 0.2s ease;

  &.active {
    color: @primary-color;
    font-weight: 500;
  }
}

.tabbar-icon {
  font-size: 24px;
}

/* 移动端无顶栏，内容区铺满并为底部导航预留空间 */
@media (max-width: 599px) {
  .layout-content {
    min-height: 100vh;
    padding-bottom: calc(48px + env(safe-area-inset-bottom, 0px) + 12px);
  }
}

/* ---------------- 路由淡入淡出 ---------------- */
.page-fade-enter-active,
.page-fade-leave-active {
  transition:
    opacity 0.22s ease,
    transform 0.22s ease;
}

.page-fade-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

.page-fade-leave-to {
  opacity: 0;
}
</style>
