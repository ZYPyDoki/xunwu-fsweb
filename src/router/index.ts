/**
 * src/router/index.ts
 * 职责：路由表与路由器实例 —— 前台页面统一嵌套在 DefaultLayout 下（桌面顶栏 / 移动底部 TabBar），
 *       后台页面嵌套在 AdminLayout 下，登录页独立；全部页面组件均以动态 import 懒加载，
 *       路由切换过渡动画由 DefaultLayout 的 <transition> 承载。
 * 依赖：vue-router、@/layouts(DefaultLayout/AdminLayout)、@/views/*、./guard（setupGuard）
 * 注册：在 src/main.ts 中 app.use(router)；守卫由文件末尾 setupGuard(router) 统一注册。
 */
import { createRouter, createWebHistory } from 'vue-router'
import type { RouteRecordRaw } from 'vue-router'
import { setupGuard } from './guard'

/** 前台统一布局（桌面顶栏 + 移动底部 TabBar），懒加载 */
const DefaultLayout = () => import('@/layouts/DefaultLayout.vue')
/** 后台布局（侧边菜单），懒加载 */
const AdminLayout = () => import('@/layouts/AdminLayout.vue')

const routes: RouteRecordRaw[] = [
  // ---------------- 登录页（不套前台布局） ----------------
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/auth/Login.vue'),
    meta: { title: '登录' }
  },

  // ---------------- 前台（DefaultLayout 嵌套） ----------------
  {
    path: '/',
    component: DefaultLayout,
    redirect: '/home',
    children: [
      {
        path: 'home',
        name: 'home',
        component: () => import('@/views/home/index.vue'),
        meta: { title: '首页', requireAuth: true }
      },
      {
        path: 'news/:id',
        name: 'news-detail',
        component: () => import('@/views/detail/NewsDetail.vue'),
        meta: { title: '资讯详情', requireAuth: true }
      },
      {
        path: 'item/:id',
        name: 'item-detail',
        component: () => import('@/views/detail/ItemDetail.vue'),
        meta: { title: '物品详情', requireAuth: true }
      },
      {
        path: 'publish',
        name: 'item-publish',
        component: () => import('@/views/publish/ItemPublish.vue'),
        meta: { title: '发布物品', requireAuth: true }
      },
      {
        path: 'forum',
        name: 'forum-list',
        component: () => import('@/views/forum/ForumList.vue'),
        meta: { title: '讨论论坛', requireAuth: true }
      },
      {
        path: 'forum/post/:id',
        name: 'post-detail',
        component: () => import('@/views/forum/PostDetail.vue'),
        meta: { title: '帖子详情', requireAuth: true }
      },
      {
        path: 'forum/edit',
        name: 'post-create',
        component: () => import('@/views/forum/PostEditor.vue'),
        meta: { title: '发布帖子', requireAuth: true }
      },
      {
        path: 'forum/edit/:id',
        name: 'post-edit',
        component: () => import('@/views/forum/PostEditor.vue'),
        meta: { title: '编辑帖子', requireAuth: true }
      },
      {
        path: 'profile',
        name: 'profile',
        component: () => import('@/views/profile/index.vue'),
        meta: { title: '我的', requireAuth: true }
      },
      {
        path: 'messages',
        name: 'messages',
        component: () => import('@/views/notify/index.vue'),
        meta: { title: '消息中心', requireAuth: true }
      }
    ]
  },

  // ---------------- 后台管理（AdminLayout 嵌套，需管理员） ----------------
  {
    path: '/admin',
    component: AdminLayout,
    redirect: '/admin/dashboard',
    meta: { requireAuth: true, requireAdmin: true, title: '后台管理' },
    children: [
      {
        path: 'dashboard',
        name: 'admin-dashboard',
        component: () => import('@/views/admin/Dashboard.vue'),
        meta: { requireAuth: true, requireAdmin: true, title: '工作台' }
      },
      {
        path: 'items',
        name: 'admin-items',
        component: () => import('@/views/admin/ItemManage.vue'),
        meta: { requireAuth: true, requireAdmin: true, title: '物品管理' }
      },
      {
        path: 'users',
        name: 'admin-users',
        component: () => import('@/views/admin/UserManage.vue'),
        meta: { requireAuth: true, requireAdmin: true, title: '用户管理' }
      },
      {
        path: 'news',
        name: 'admin-news',
        component: () => import('@/views/admin/NewsManage.vue'),
        meta: { requireAuth: true, requireAdmin: true, title: '资讯管理' }
      },
      {
        path: 'forum',
        name: 'admin-forum',
        component: () => import('@/views/admin/ForumManage.vue'),
        meta: { requireAuth: true, requireAdmin: true, title: '论坛管理' }
      },
      {
        path: 'logs',
        name: 'admin-logs',
        component: () => import('@/views/admin/LogViewer.vue'),
        meta: { requireAuth: true, requireAdmin: true, title: '操作日志' }
      },
      {
        path: 'claims',
        name: 'admin-claims',
        component: () => import('@/views/admin/ClaimManage.vue'),
        meta: { requireAuth: true, requireAdmin: true, title: '认领核验' }
      },
      {
        path: 'matching',
        name: 'admin-matching',
        component: () => import('@/views/admin/MatchingManage.vue'),
        meta: { requireAuth: true, requireAdmin: true, title: '匹配引擎' }
      }
    ]
  },

  // ---------------- 兜底 ----------------
  {
    // 兜底：未匹配路由回到首页
    path: '/:pathMatch(.*)*',
    redirect: '/home'
  }
]

const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 })
})

// 统一注册全局前置 / 后置守卫（登录拦截、管理员拦截、页面标题）
setupGuard(router)

export default router
