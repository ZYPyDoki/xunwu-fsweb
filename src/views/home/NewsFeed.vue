<!--
  src/views/home/NewsFeed.vue
  职责：校园资讯信息流 —— 标签 chips 筛选、a-list 卡片列表、
        IntersectionObserver 触底分页加载、加载态与空状态。
  依赖 store：useNewsStore（fetchList）
  依赖组件：Arco a-radio-group / a-list / a-empty / a-spin；业务组件 NewsCard
  注册：由首页 src/views/home/index.vue 在「校园资讯」Tab 中渲染。
-->
<template>
  <div class="news-feed">
    <!-- 标签筛选 chips -->
    <div class="news-filter">
      <a-radio-group
        v-model="activeTag"
        type="button"
        size="medium"
        @change="handleTagChange"
      >
        <a-radio v-for="tag in tags" :key="tag" :value="tag">{{
          tag === 'all' ? '全部' : tag
        }}</a-radio>
      </a-radio-group>
    </div>

    <!-- 资讯列表 -->
    <a-spin :loading="loading && items.length === 0" class="news-spin">
      <a-list v-if="items.length > 0" :bordered="false" split class="news-list">
        <a-list-item v-for="item in items" :key="item.id" class="news-list-item">
          <NewsCard :news="item" @click="goDetail" />
        </a-list-item>
      </a-list>

      <!-- 空状态 -->
      <a-empty v-else-if="!loading" description="暂无相关资讯" class="news-empty" />

      <!-- 底部：触底哨兵 / 加载更多 / 没有更多 -->
      <div ref="sentinel" class="news-sentinel">
        <a-spin v-if="loading" :size="16" tip="加载中..." />
        <span v-else-if="finished && items.length > 0" class="news-finished">
          已经到底啦
        </span>
      </div>
    </a-spin>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { useIntersectionObserver } from '@vueuse/core'
import { useNewsStore } from '@/stores/news'
import type { News, NewsTag } from '@/types'
import NewsCard from '@/components/NewsCard.vue'

const PAGE_SIZE = 5

const router = useRouter()
const newsStore = useNewsStore()

const tags = newsStore.allTags
const activeTag = ref<'all' | NewsTag>('all')
const items = ref<News[]>([])
const page = ref(1)
const total = ref(0)
const loading = ref(false)
const sentinel = ref<HTMLElement | null>(null)

const finished = ref(false)

/** 拉取一页数据；reset=true 时清空重建 */
async function loadPage(reset = false): Promise<void> {
  if (loading.value) return
  if (reset) {
    page.value = 1
    items.value = []
    finished.value = false
  }
  loading.value = true
  try {
    const result = await newsStore.fetchList({
      tag: activeTag.value,
      page: page.value,
      pageSize: PAGE_SIZE
    })
    items.value = reset ? result.items : items.value.concat(result.items)
    total.value = result.total
    if (items.value.length >= result.total) {
      finished.value = true
    } else {
      page.value += 1
    }
  } finally {
    loading.value = false
  }
}

/** 切换标签 */
function handleTagChange(): void {
  loadPage(true)
}

/** 触底加载下一页 */
function loadMore(): void {
  if (finished.value || loading.value) return
  loadPage(false)
}

/** 进入详情 */
function goDetail(id: string): void {
  router.push(`/news/${id}`)
}

onMounted(() => {
  loadPage(true)
  if (sentinel.value) {
    useIntersectionObserver(
      sentinel,
      ([{ isIntersecting }]) => {
        if (isIntersecting) loadMore()
      },
      { rootMargin: '120px' }
    )
  }
})
</script>

<style lang="less" scoped>
.news-feed {
  padding-bottom: 24px;
}

.news-filter {
  position: sticky;
  top: 56px;
  z-index: 5;
  padding: 8px 0;
  margin-bottom: 8px;
  background: @page-bg;
  overflow-x: auto;
  white-space: nowrap;
}

.news-spin {
  display: block;
  width: 100%;
}

.news-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.news-list-item {
  padding: 0 !important;
  border-bottom: none !important;
}

.news-empty {
  padding: 64px 0;
  background: @card-bg;
  border-radius: @card-radius;
}

.news-sentinel {
  height: 48px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.news-finished {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

@media (max-width: 599px) {
  .news-filter {
    top: 0;
  }

  .news-empty {
    font-size: 14px;
    line-height: 22px;
  }

  .news-list-item :deep(.arco-card-body) {
    padding: 12px 16px;
  }
}
</style>
