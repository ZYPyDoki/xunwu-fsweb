<!--
  src/App.vue
  职责：根组件 —— 全站壁纸背景层 + 路由出口 + 飞书端内首屏免登加载页。
        首屏免登由 router/guard 在渲染页面前完成（userStore.booting 驱动加载页），
        登录成功淡出进入应用，顶栏头像随首屏一起出现；免登失败则正常渲染公开页，
        需要登录的动作再引导去 /login（登录页自身负责重试免登）。
  依赖：vue-router（RouterView）、components/AppBackdrop、stores/user
-->
<template>
  <AppBackdrop />
  <div class="app-content">
    <RouterView />
  </div>

  <!-- 飞书端内首屏免登加载页：登录检查完成即淡出 -->
  <transition name="splash-fade">
    <div v-if="userStore.booting" class="boot-splash">
      <span class="splash-logo">校</span>
      <p class="splash-name">校园失物招领</p>
      <a-spin :size="24" />
      <p class="splash-text">正在登录…</p>
    </div>
  </transition>
</template>

<script setup lang="ts">
import AppBackdrop from '@/components/AppBackdrop.vue'
import { useUserStore } from '@/stores/user'

const userStore = useUserStore()
</script>

<style lang="less" scoped>
/* 全屏磨砂加载页：与卡片同源的 @card-bg */
.boot-splash {
  position: fixed;
  inset: 0;
  z-index: 200;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 12px;
  background-color: @card-bg;
  -webkit-backdrop-filter: saturate(1.3) blur(18px);
  backdrop-filter: saturate(1.3) blur(18px);
}

.splash-logo {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 10px;
  background: @primary-color;
  color: #fff;
  font-size: 28px;
  font-weight: 700;
  box-shadow: @shadow-float;
}

.splash-name {
  margin: 0 0 8px;
  font-size: 20px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

.splash-text {
  margin: 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

/* 淡出 0.3s，与路由过渡同节奏 */
.splash-fade-leave-active {
  transition: opacity 0.3s ease;
}

.splash-fade-leave-to {
  opacity: 0;
}
</style>
