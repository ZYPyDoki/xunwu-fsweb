<!--
  src/layouts/AdminLayout.vue
  职责：后台管理统一布局 —— a-layout + 可折叠侧边菜单（图标+路由高亮）、
        顶部折叠按钮 / 面包屑 / 管理员头像下拉（返回前台、退出登录）、
        内容区 router-view（淡入过渡）；移动端侧边栏抽屉式展开并带遮罩。
  依赖 store：useUserStore（管理员信息、logout）
  依赖组件：Arco a-layout 系列 / a-menu / a-breadcrumb / a-avatar /
            a-dropdown / a-button；Arco 图标；@vueuse/core useBreakpoints
-->
<template>
  <a-layout class="admin-layout">
    <!-- 移动端展开遮罩 -->
    <div
      v-if="isMobile && !collapsed"
      class="admin-sider-mask"
      @click="collapsed = true"
    />

    <a-layout-sider
      v-model:collapsed="collapsed"
      :collapsible="true"
      :hide-trigger="true"
      :width="220"
      :collapsed-width="isMobile ? 0 : 64"
      class="admin-sider"
      :class="{ 'admin-sider--mobile-open': isMobile && !collapsed }"
    >
      <div class="admin-logo">
        <span class="admin-logo-icon">🎒</span>
        <span v-if="!collapsed" class="admin-logo-text">失物招领后台</span>
      </div>
      <a-menu
        theme="dark"
        :collapsed="collapsed"
        :selected-keys="[route.path]"
        class="admin-menu"
        @menu-item-click="handleMenuClick"
      >
        <a-menu-item v-for="item in menus" :key="item.path">
          <template #icon>
            <component :is="item.icon" />
          </template>
          {{ item.title }}
        </a-menu-item>
      </a-menu>
    </a-layout-sider>

    <a-layout class="admin-main">
      <a-layout-header class="admin-header">
        <div class="admin-header-left">
          <a-button type="text" shape="circle" class="admin-collapse-btn" @click="toggleSider">
            <component :is="collapsed ? IconMenuUnfold : IconMenuFold" />
          </a-button>
          <a-breadcrumb class="admin-breadcrumb">
            <a-breadcrumb-item>管理后台</a-breadcrumb-item>
            <a-breadcrumb-item v-if="currentTitle">{{ currentTitle }}</a-breadcrumb-item>
          </a-breadcrumb>
        </div>

        <a-dropdown @select="handleUserAction">
          <div class="admin-user">
            <a-avatar :size="32" class="admin-avatar">管</a-avatar>
            <span class="admin-username">
              {{ userStore.currentUser?.nickname ?? '管理员' }}
            </span>
          </div>
          <template #content>
            <a-doption value="home">返回前台首页</a-doption>
            <a-doption value="logout">退出登录</a-doption>
          </template>
        </a-dropdown>
      </a-layout-header>

      <a-layout-content class="admin-content">
        <router-view v-slot="{ Component }">
          <transition name="admin-fade" mode="out-in">
            <component :is="Component" />
          </transition>
        </router-view>
      </a-layout-content>
    </a-layout>
  </a-layout>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useBreakpoints } from '@vueuse/core'
import {
  IconDashboard,
  IconStorage,
  IconUser,
  IconBook,
  IconMessage,
  IconHistory,
  IconCheckCircle,
  IconRobot,
  IconMenuFold,
  IconMenuUnfold
} from '@arco-design/web-vue/es/icon'
import { useUserStore } from '@/stores/user'

const route = useRoute()
const router = useRouter()
const userStore = useUserStore()

// 断点对齐飞书响应式规范：XS < 600px，S 600–1023px，M ≥ 1024px
const breakpoints = useBreakpoints({
  mobile: 600,
  pad: 1024
})
const isMobile = breakpoints.smaller('mobile')

// 移动端默认收起，桌面端默认展开
const collapsed = ref(isMobile.value)
watch(isMobile, (mobile) => {
  collapsed.value = mobile
})

const menus = [
  { path: '/admin/dashboard', title: '工作台', icon: IconDashboard },
  { path: '/admin/items', title: '物品管理', icon: IconStorage },
  { path: '/admin/claims', title: '认领核验', icon: IconCheckCircle },
  { path: '/admin/matching', title: '匹配引擎', icon: IconRobot },
  { path: '/admin/users', title: '用户管理', icon: IconUser },
  { path: '/admin/news', title: '资讯管理', icon: IconBook },
  { path: '/admin/forum', title: '论坛管理', icon: IconMessage },
  { path: '/admin/logs', title: '操作日志', icon: IconHistory }
]

const currentTitle = computed(
  () => menus.find((item) => route.path.startsWith(item.path))?.title ?? ''
)

function toggleSider(): void {
  collapsed.value = !collapsed.value
}

function handleMenuClick(path: string | number): void {
  router.push(String(path))
  if (isMobile.value) collapsed.value = true
}

function handleUserAction(
  value: string | number | Record<string, unknown> | undefined
): void {
  if (value === 'home') {
    router.push('/home')
  } else if (value === 'logout') {
    userStore.logout()
    router.push('/login')
  }
}
</script>

<style lang="less" scoped>
.admin-layout {
  min-height: 100vh;
}

.admin-sider {
  background: #1d2129;
  transition: all 0.2s ease;

  :deep(.arco-layout-sider-children) {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
}

.admin-logo {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 56px;
  padding: 0 20px;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  white-space: nowrap;
  overflow: hidden;
  flex-shrink: 0;
}

.admin-logo-icon {
  font-size: 22px;
  flex-shrink: 0;
}

.admin-menu {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
}

.admin-main {
  min-width: 0;
}

.admin-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 56px;
  padding: 0 20px;
  background: @card-bg;
  border-bottom: 1px solid #f0f1f5;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.03);
}

.admin-header-left {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.admin-collapse-btn {
  font-size: 20px;
  flex-shrink: 0;
}

.admin-breadcrumb {
  font-size: 14px;
  white-space: nowrap;
}

.admin-user {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 8px;
  transition: background 0.15s ease;

  &:hover {
    background: #f2f3f5;
  }
}

.admin-avatar {
  background: rgb(var(--primary-6));
  color: #fff;
  font-size: 14px;
  flex-shrink: 0;
}

.admin-username {
  font-size: 14px;
  color: @text-primary;
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.admin-content {
  padding: 24px;
  background: @page-bg;
  min-height: calc(100vh - 56px);
}

/* 路由切换淡入淡出 */
.admin-fade-enter-active,
.admin-fade-leave-active {
  transition: opacity 0.18s ease;
}

.admin-fade-enter-from,
.admin-fade-leave-to {
  opacity: 0;
}

/* 移动端：侧边栏抽屉化 */
.admin-sider-mask {
  display: none;
}

@media (max-width: 599px) {
  .admin-sider {
    position: fixed !important;
    top: 0;
    left: 0;
    bottom: 0;
    z-index: 1001;
    width: 0 !important;
    min-width: 0 !important;
    max-width: min(350px, 86vw);
    box-shadow: none;
  }

  .admin-sider--mobile-open {
    width: min(350px, 86vw) !important;
    box-shadow: 2px 0 12px rgba(0, 0, 0, 0.2);
  }

  .admin-sider-mask {
    display: block;
    position: fixed;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    z-index: 1000;
  }

  /* 顶栏面包屑只保留当前页标题 */
  .admin-breadcrumb :deep(.arco-breadcrumb > :first-child) {
    display: none;
  }

  .admin-header {
    padding: 0 16px;
  }

  .admin-content {
    padding: 16px;
  }

  .admin-username {
    display: none;
  }
}
</style>
