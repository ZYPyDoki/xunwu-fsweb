<!--
  src/components/AppBackdrop.vue
  职责：全站壁纸背景层（Windows 聚焦锁屏风格）——
        壁纸来自必应每日壁纸（服务端代理 + 缓存），两张图层交叉淡入，6 秒一轮，
        极慢推近（Ken Burns）。壁纸整体清晰，控件可读性由卡片/顶栏及各页面
        自带磨砂面板（如首页 .home-hero）保证。
  依赖 store：useBackgroundStore（是否开启 / 当前第几张 / 列表 / 下一张）
  注册：在 src/App.vue 中作为第一个子节点挂载，位于所有内容之下。
-->
<template>
  <div v-if="store.enabled" class="app-backdrop" aria-hidden="true">
    <div
      v-for="(url, slot) in layers"
      :key="slot"
      class="bd-layer"
      :class="{ on: activeSlot === slot }"
      :style="{ backgroundImage: url ? `url(${url})` : 'none' }"
    />
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useBackgroundStore } from '@/stores/background'

/** 6 秒换一张、2.6 秒交叉淡入 */
const INTERVAL_MS = 6_000

const store = useBackgroundStore()

/** 只渲染两张图层：当前 + 下一张，避免一次把整批壁纸全拉下来 */
const layers = ref<[string, string]>([store.list[store.index % store.list.length] ?? '', ''])
const activeSlot = ref<0 | 1>(0)

let timer: number | undefined
let prefetched = new Map<string, HTMLImageElement>()

/** 先解码再换层，切换时不出现空白帧 */
function show(index: number): void {
  const url = store.list[index % store.list.length]
  if (!url) return

  let image = prefetched.get(url)
  if (!image) {
    image = new Image()
    image.decoding = 'async'
    prefetched.set(url, image)
    image.src = url
  }

  const swap = (): void => {
    const slot = activeSlot.value === 0 ? 1 : 0
    layers.value[slot] = url
    activeSlot.value = slot
  }

  if (image.complete && image.naturalWidth > 0) {
    swap()
  } else {
    image.addEventListener('load', swap, { once: true })
    image.addEventListener('error', swap, { once: true })
  }
}

function startTimer(): void {
  window.clearInterval(timer)
  if (!store.enabled) return
  // 不在此处拦 prefers-reduced-motion：飞书客户端常报 reduce 会整个停掉轮播；
  // 减弱动效由下方 CSS 媒体查询负责（淡入与推近降级为直切，轮播照常）
  timer = window.setInterval(() => store.next(), INTERVAL_MS)
}

function stopTimer(): void {
  window.clearInterval(timer)
  timer = undefined
}

function onVisibility(): void {
  if (document.hidden) stopTimer()
  else startTimer()
}

watch(
  () => store.index,
  (index) => show(index)
)

watch(
  () => store.enabled,
  (enabled) => (enabled ? startTimer() : stopTimer())
)

// 必应列表到达后交叉淡入在线壁纸（失败则保持本地兜底不动）
watch(
  () => store.list,
  () => show(store.index)
)

onMounted(() => {
  void store.load()
  startTimer()
  document.addEventListener('visibilitychange', onVisibility)
  // 空闲时预热下一张，切图更顺
  window.setTimeout(() => {
    const next = new Image()
    next.src = store.list[(store.index + 1) % store.list.length]
  }, 3000)
})

onBeforeUnmount(() => {
  stopTimer()
  document.removeEventListener('visibilitychange', onVisibility)
  prefetched.clear()
})
</script>

<style lang="less" scoped>
.app-backdrop {
  position: fixed;
  inset: 0;
  z-index: 0;
  overflow: hidden;
  pointer-events: none;
  /* 图片加载失败时的兜底：柔和渐变，不是纯白/纯黑 */
  background:
    radial-gradient(120% 90% at 70% 0%, #eef3fb 0%, #f7f8fc 55%, #eaeef5 100%);
}

.bd-layer {
  position: absolute;
  inset: -3%;
  background-position: center;
  background-size: cover;
  background-repeat: no-repeat;
  opacity: 0;
  transition: opacity 2.6s ease;
  will-change: opacity, transform;
}

.bd-layer.on {
  opacity: 1;
  animation: bd-drift 26s ease-out forwards;
}

/* 极慢推近：像系统聚焦壁纸那种「几乎察觉不到的呼吸」 */
@keyframes bd-drift {
  from {
    transform: scale(1.01);
  }
  to {
    transform: scale(1.07);
  }
}

@media (prefers-reduced-motion: reduce) {
  .bd-layer {
    transition: none;
  }

  .bd-layer.on {
    animation: none;
    transform: none;
  }
}
</style>
