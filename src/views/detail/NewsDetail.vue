<!--
  src/views/detail/NewsDetail.vue
  职责：资讯详情 —— 返回页头、渐变 emoji 封面、正文 pre-wrap 排版、
        阅读量/作者/时间信息、上一篇/下一篇切换；未找到时展示空状态。
  依赖 store：useNewsStore（fetchDetail、sortedList）
  依赖组件：Arco a-page-header / a-tag / a-typography / a-button-group /
            a-button / a-spin / a-empty
  注册：在 src/router/index.ts 注册 { path: '/news/:id', name: 'news-detail' }。
-->
<template>
  <div class="news-detail-page">
    <a-spin :loading="loading" class="news-detail-spin">
      <article v-if="news" class="news-detail">
        <a-page-header :title="news.tag" @back="goBack">
          <template #subtitle>
            <span class="detail-subtitle">校园资讯</span>
          </template>
        </a-page-header>

        <!-- 封面区：渐变背景 + 大号 emoji -->
        <div
          class="detail-cover"
          :style="{ background: coverGradient }"
        >
          <span class="detail-cover-emoji">{{ coverEmoji }}</span>
        </div>

        <div class="detail-body">
          <h1 class="detail-title">{{ news.title }}</h1>

          <div class="detail-info">
            <a-tag v-if="news.pinned" color="red" size="small">置顶</a-tag>
            <a-tag :color="tagColor" size="small">{{ news.tag }}</a-tag>
            <span class="detail-meta">{{ news.author }}</span>
            <span class="detail-meta">{{ formatFullTime(news.publishedAt) }}</span>
            <span class="detail-meta">{{ news.views }} 阅读</span>
          </div>

          <a-typography class="detail-content">
            <p>{{ news.content }}</p>
          </a-typography>

          <!-- 上一篇 / 下一篇 -->
          <div class="detail-nav">
            <a-button-group>
              <a-button :disabled="!prevNews" @click="goSibling(prevNews)">
                上一篇
              </a-button>
              <a-button :disabled="!nextNews" @click="goSibling(nextNews)">
                下一篇
              </a-button>
            </a-button-group>
          </div>
        </div>
      </article>

      <a-empty
        v-else-if="!loading"
        description="资讯不存在或已被删除"
        class="detail-empty"
      >
        <a-button type="primary" @click="goBack">返回首页</a-button>
      </a-empty>
    </a-spin>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useNewsStore } from '@/stores/news'
import type { News } from '@/types'
import {
  NEWS_TAG_EMOJI,
  NEWS_TAG_COLOR,
  NEWS_TAG_GRADIENT,
  formatFullTime
} from '@/utils/news'

const route = useRoute()
const router = useRouter()
const newsStore = useNewsStore()

const loading = ref(false)
const news = ref<News | null>(null)

const coverEmoji = computed(() =>
  news.value ? NEWS_TAG_EMOJI[news.value.tag] ?? '📰' : '📰'
)
const tagColor = computed(() =>
  news.value ? NEWS_TAG_COLOR[news.value.tag] ?? 'gray' : 'gray'
)
const coverGradient = computed(() =>
  news.value ? NEWS_TAG_GRADIENT[news.value.tag] : '#e8f3ff'
)

/** 上一篇 / 下一篇由服务端详情接口一并返回 */
const prevNews = computed<News | null>(() => newsStore.prevNews)
const nextNews = computed<News | null>(() => newsStore.nextNews)

async function loadDetail(id: string): Promise<void> {
  loading.value = true
  try {
    news.value = await newsStore.fetchDetail(id)
  } finally {
    loading.value = false
  }
}

function goBack(): void {
  // 固定回到资讯首页（校园资讯 Tab），不依赖浏览器历史
  router.push({ path: '/home', query: { tab: 'news' } })
}

function goSibling(target: News | null): void {
  if (!target) return
  // 用 replace 切换，避免上一篇/下一篇在历史记录里堆叠导致返回异常
  router.replace(`/news/${target.id}`)
}

// 路由参数变化（上/下一篇）时重新加载
watch(
  () => route.params.id,
  (id) => {
    if (typeof id === 'string') loadDetail(id)
  },
  { immediate: true }
)
</script>

<style lang="less" scoped>
.news-detail-page {
  max-width: 760px;
  margin: 0 auto;
  padding: 8px 24px 48px;
}

.news-detail-spin {
  display: block;
}

.news-detail {
  background: @card-bg;
  border-radius: @card-radius;
  box-shadow: @shadow-card;
  overflow: hidden;
}

.detail-subtitle {
  color: @text-secondary;
  font-size: 14px;
  line-height: 22px;
}

.detail-cover {
  height: 160px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.detail-cover-emoji {
  font-size: 72px;
  line-height: 1;
}

.detail-body {
  padding: 24px;
}

.detail-title {
  margin: 0 0 12px;
  font-size: 24px;
  font-weight: 600;
  line-height: 32px;
  color: @text-primary;
}

.detail-info {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-bottom: 16px;
  margin-bottom: 16px;
  border-bottom: 1px solid var(--lf-divider);
}

.detail-meta {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.detail-content {
  font-size: 16px;
  line-height: 24px;
  color: @text-primary;

  :deep(p) {
    margin: 0 0 12px;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

.detail-nav {
  margin-top: 32px;
  padding-top: 20px;
  border-top: 1px solid var(--lf-divider);
  display: flex;
  justify-content: center;
}

.detail-empty {
  padding: 96px 0;
  background: @card-bg;
  border-radius: @card-radius;
}

@media (max-width: 599px) {
  .news-detail-page {
    padding: 8px 16px 48px;
  }

  .detail-body {
    padding: 16px;
  }

  .detail-title {
    font-size: 20px;
    line-height: 30px;
    font-weight: 500;
  }
}
</style>
