<!--
  src/views/home/index.vue
  职责：首页编排 —— 顶部标题、主 Tabs（全部/寻物启事/招领信息/校园资讯）、
        物品搜索栏（资讯 Tab 下隐藏）、物品信息流（分页 + 加载态 + 空态 + 加载更多）、
        校园资讯 NewsFeed 挂载；Tab 与 URL query.tab 双向同步。
  依赖 store：useItemStore（fetchItems 分页查询）
  依赖组件：Arco a-tabs / a-input-search / a-list / a-skeleton / a-empty / a-button；
            业务组件 ItemCard / NewsFeed；@/composables/useToast
  注册：在 src/router/index.ts 注册 { path: '/home', name: 'home' }，
        根路径 '/' 重定向到 '/home'。
-->
<template>
  <div class="home-page">
    <div class="home-hero">
      <header class="home-header">
        <h1 class="home-title">校园失物招领</h1>
        <p class="home-subtitle">让每一件失物回家</p>
      </header>

      <!-- 主 Tabs -->
      <a-tabs
        v-model:active-key="activeTab"
        class="home-tabs"
        animation
        @change="handleTabChange"
      >
        <a-tab-pane key="all" title="全部" />
        <a-tab-pane key="lost" title="寻物启事" />
        <a-tab-pane key="found" title="招领信息" />
        <a-tab-pane key="news" title="校园资讯" />
      </a-tabs>
    </div>

    <!-- 物品搜索栏：校园资讯 Tab 下隐藏 -->
    <div v-show="activeTab !== 'news'" class="search-bar">
      <a-input-search
        v-model="keyword"
        placeholder="搜索物品名称、地点..."
        allow-clear
        class="search-input"
        @search="flushSearch"
      />
    </div>

    <!-- 内容区 -->
    <main class="home-content">
      <NewsFeed v-if="activeTab === 'news'" />

      <template v-else>
        <!-- 加载中：骨架屏 -->
        <div v-if="loading && !list.length" class="skeleton-list">
          <a-skeleton
            v-for="i in 3"
            :key="i"
            :animation="true"
            class="item-skeleton"
          />
        </div>

        <!-- 空状态 -->
        <a-empty
          v-else-if="!list.length"
          class="item-empty"
          :description="`「${currentTabLabel}」暂无相关物品`"
        >
          <p class="empty-hint">换个关键词试试，或稍后再来看看</p>
        </a-empty>

        <!-- 信息流列表 -->
        <template v-else>
          <a-list :bordered="false" class="item-list">
            <a-list-item v-for="item in list" :key="item.id" class="item-list-row">
              <ItemCard :item="item" @click="goDetail(item)" @i-found="onIFound" />
            </a-list-item>
          </a-list>

          <div class="list-footer">
            <a-button
              v-if="hasMore"
              :loading="loadingMore"
              class="load-more-btn"
              @click="loadMore"
            >
              加载更多（还有 {{ total - list.length }} 条）
            </a-button>
            <span v-else class="list-end">— 已展示全部 {{ total }} 条 —</span>
          </div>
        </template>
      </template>
    </main>

    <!-- 悬浮发布按钮：物品 Tab 下显示（资讯 Tab 隐藏），选择类型后进入发布页 -->
    <button
      v-show="activeTab !== 'news'"
      type="button"
      class="publish-fab"
      aria-label="发布物品"
      @click="publishVisible = true"
    >
      <IconPlus />
    </button>

    <!-- 发布类型选择弹窗 -->
    <a-modal
      v-model:visible="publishVisible"
      title="发布物品"
      :footer="false"
      class="publish-type-modal"
    >
      <div class="publish-type-options">
        <button type="button" class="type-option" @click="goPublish('lost')">
          <span class="type-emoji">📢</span>
          <span class="type-info">
            <span class="type-name">发布寻物启事</span>
            <span class="type-desc">我不小心丢了东西，想找回来</span>
          </span>
        </button>
        <button type="button" class="type-option" @click="goPublish('found')">
          <span class="type-emoji">📦</span>
          <span class="type-info">
            <span class="type-name">发布招领信息</span>
            <span class="type-desc">我捡到了东西，等待失主认领</span>
          </span>
        </button>
      </div>
    </a-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { IconPlus } from '@arco-design/web-vue/es/icon'
import ItemCard from '@/components/ItemCard.vue'
import NewsFeed from './NewsFeed.vue'
import { useItemStore } from '@/stores/item'
import { useToast } from '@/composables/useToast'
import type { ItemType, LostItem } from '@/types'

type HomeTab = 'all' | 'lost' | 'found' | 'news'

const PAGE_SIZE = 10
const SEARCH_DEBOUNCE = 300

const route = useRoute()
const router = useRouter()
const itemStore = useItemStore()
const toast = useToast()

const activeTab = ref<HomeTab>('all')
const keyword = ref('')

const TAB_LABELS: Record<HomeTab, string> = {
  all: '全部',
  lost: '寻物启事',
  found: '招领信息',
  news: '校园资讯'
}
const currentTabLabel = computed(() => TAB_LABELS[activeTab.value])

/* ---------------- 物品列表状态 ---------------- */
const list = ref<LostItem[]>([])
const total = ref(0)
const page = ref(1)
const loading = ref(false)
const loadingMore = ref(false)
const hasMore = computed(() => list.value.length < total.value)

/** 当前类型筛选（news Tab 不渲染列表，取 all） */
const currentType = computed<'all' | 'lost' | 'found'>(() =>
  activeTab.value === 'news' ? 'all' : activeTab.value
)

/** 重新加载第一页 */
async function reload(): Promise<void> {
  loading.value = true
  page.value = 1
  try {
    const result = await itemStore.fetchItems({
      type: currentType.value,
      keyword: keyword.value.trim(),
      page: 1,
      pageSize: PAGE_SIZE
    })
    list.value = result.items
    total.value = result.total
  } finally {
    loading.value = false
  }
}

/** 加载下一页并追加 */
async function loadMore(): Promise<void> {
  if (loadingMore.value || !hasMore.value) return
  loadingMore.value = true
  try {
    const next = page.value + 1
    const result = await itemStore.fetchItems({
      type: currentType.value,
      keyword: keyword.value.trim(),
      page: next,
      pageSize: PAGE_SIZE
    })
    list.value = [...list.value, ...result.items]
    page.value = next
    total.value = result.total
  } finally {
    loadingMore.value = false
  }
}

/* ---------------- 搜索（debounce 300ms） ---------------- */
let searchTimer: number | undefined

function scheduleSearch(): void {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => {
    void reload()
  }, SEARCH_DEBOUNCE)
}

/** 回车 / 点击搜索图标：立即执行并取消防抖 */
function flushSearch(): void {
  window.clearTimeout(searchTimer)
  void reload()
}

/* ---------------- Tab 与 URL 同步 ---------------- */
// 响应底部 / 顶部导航与可分享 URL：?tab=news/lost/found 直达对应 Tab，无该参数回到「全部」
watch(
  () => route.query.tab,
  (tab) => {
    if (tab === 'news' || tab === 'lost' || tab === 'found') {
      activeTab.value = tab
    } else {
      activeTab.value = 'all'
    }
  },
  { immediate: true }
)

// 物品 Tab 切换即重载列表（news Tab 交给 NewsFeed）
watch(
  activeTab,
  (tab) => {
    if (tab === 'news') return
    void reload()
  },
  { immediate: true }
)

// 关键词变化：防抖重查
watch(keyword, scheduleSearch)

function handleTabChange(): void {
  // 页内手动切 Tab 时同步 URL，保证导航高亮与可分享（all 无参数，lost/found/news 带参数）
  if (activeTab.value === 'all') {
    if (route.query.tab) router.replace({ path: '/home' })
    return
  }
  if (route.query.tab !== activeTab.value) {
    router.replace({ path: '/home', query: { tab: activeTab.value } })
  }
}

/* ---------------- 交互 ---------------- */
function goDetail(item: LostItem): void {
  router.push(`/item/${item.id}`)
}

/** 「我捡到了」：仅记录意图，引导到详情页联系失主（真实认领在详情页） */
function onIFound(): void {
  toast.info('已记录，请到详情页查看失主联系方式')
}

/* ---------------- 发布入口 ---------------- */
const publishVisible = ref(false)

/** 选择发布类型后进入发布表单页（需登录，守卫统一拦截） */
function goPublish(type: ItemType): void {
  publishVisible.value = false
  router.push({ path: '/publish', query: { type } })
}
</script>

<style lang="less" scoped>
.home-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 24px 24px 48px;
  min-height: 100vh;
}

/* 标题 + Tabs 共用一块磨砂面板（同卡片 @card-bg），壁纸不再直接透字 */
.home-hero {
  padding: 16px 20px 4px;
  margin-bottom: 12px;
  background: @card-bg;
  backdrop-filter: var(--lf-blur);
  -webkit-backdrop-filter: var(--lf-blur);
  border: 1px solid var(--lf-card-border);
  border-radius: @card-radius;
}

.home-header {
  padding: 0 0 12px;
}

.home-title {
  margin: 0;
  font-size: 24px;
  line-height: 32px;
  font-weight: 600;
  color: @text-primary;
}

.home-subtitle {
  margin: 4px 0 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

.home-tabs {
  margin-bottom: 0;

  :deep(.arco-tabs-nav) {
    border-radius: 8px;
  }

  :deep(.arco-tabs-nav::before) {
    background-color: var(--lf-divider);
  }
}

.search-bar {
  margin-bottom: 16px;
}

.search-input {
  border-radius: @control-radius;
}

/* ---------------- 信息流 ---------------- */
.item-list {
  background: transparent;

  :deep(.arco-list-content) {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
}

.item-list-row {
  padding: 0 !important;
  border-bottom: none !important;
}

.skeleton-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.item-skeleton {
  padding: 16px;
  background: @card-bg;
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.item-empty {
  padding: 64px 16px;
  background: @card-bg;
  border-radius: @card-radius;
  box-shadow: @shadow-card;

  :deep(.arco-empty-description) {
    color: @text-primary;
  }
}

.empty-hint {
  margin: 8px 0 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
  text-align: center;
}

.list-footer {
  display: flex;
  justify-content: center;
  padding: 20px 0 8px;
}

.load-more-btn {
  border-radius: 999px;
}

.list-end {
  font-size: 12px;
  color: @text-secondary;
}

/* ---------------- 悬浮发布按钮 ---------------- */
.publish-fab {
  position: fixed;
  right: 24px;
  bottom: 32px;
  z-index: 90;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border: none;
  border-radius: 50%;
  background: @primary-color;
  color: #fff;
  font-size: 24px;
  cursor: pointer;
  box-shadow: 0 6px 16px rgba(20, 86, 240, 0.35);
  transition: transform 0.2s ease, box-shadow 0.2s ease;

  &:hover {
    transform: translateY(-2px);
    box-shadow: 0 8px 20px rgba(20, 86, 240, 0.45);
  }
}

/* XS：16 安全边距、悬浮按钮抬升到底部导航之上 */
@media (max-width: 599px) {
  .home-page {
    padding: 16px 16px 96px;
  }

  .home-title {
    font-size: 20px;
    line-height: 30px;
    font-weight: 500;
  }

  .publish-fab {
    right: 16px;
    bottom: calc(48px + env(safe-area-inset-bottom, 0px) + 16px);
  }
}

/* ---------------- 发布类型选择弹窗 ---------------- */
.publish-type-options {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.type-option {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 16px;
  border: 1px solid var(--lf-control-border);
  border-radius: @card-radius;
  background: var(--color-fill-1);
  text-align: left;
  cursor: pointer;
  transition: border-color 0.2s ease, background-color 0.2s ease;

  &:hover {
    border-color: @primary-color;
    background: var(--color-fill-2);
  }
}

.type-emoji {
  font-size: 28px;
}

.type-info {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.type-name {
  font-size: 17px;
  line-height: 26px;
  font-weight: 500;
  color: var(--color-text-1);
}

.type-desc {
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}
</style>
