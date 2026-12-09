/**
 * src/types/router.d.ts
 * 职责：扩展 vue-router 的 RouteMeta 类型，使路由元信息（标题/鉴权标记）有类型提示。
 */
declare module 'vue-router' {
  interface RouteMeta {
    /** 页面标题（守卫 afterEach 中拼接到 document.title） */
    title?: string
    /** 是否需要登录 */
    requireAuth?: boolean
    /** 是否需要管理员权限 */
    requireAdmin?: boolean
  }
}

export {}
