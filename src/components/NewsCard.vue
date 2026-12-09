<!--
  src/components/NewsCard.vue
  职责：无状态资讯卡片 —— emoji/图片封面、标题（2 行截断）、摘要（1 行）、
        置顶/分类标签、阅读量与发布时间；整卡点击向父级 emit('click', id)。
  依赖 store：无（纯展示，禁止直接调用 store）
  依赖组件：Arco a-card / a-tag
  注册：由父页面（NewsFeed.vue）import 后在 a-list-item 中使用。
-->
<template>
  <a-card
    class="news-card"
    :bordered="true"
    hoverable
    :body-style="{ padding: '16px' }"
    @click="emit('click', news.id)"
  >
    <div class="news-card-inner">
      <!-- 封面：有图显图，无图按标签显 emoji -->
      <div class="news-cover">
        <img
          v-if="news.cover"
          :src="news.cover"
          :alt="news.title"
          class="news-cover-img"
          loading="lazy"
        />
        <span v-else class="news-cover-emoji">{{ coverEmoji }}</span>
      </div>

      <div class="news-body">
        <h3 class="news-title">{{ news.title }}</h3>
        <p class="news-summary">{{ news.summary }}</p>
        <div class="news-meta">
          <div class="news-tags">
            <a-tag v-if="news.pinned" color="red" size="small">置顶</a-tag>
            <a-tag :color="tagColor" size="small">{{ news.tag }}</a-tag>
          </div>
          <span class="news-stats">
            <span class="news-author">{{ news.author }}</span>
            <span class="news-dot">·</span>
            <span>{{ formatNewsTime(news.publishedAt) }}</span>
            <span class="news-dot">·</span>
            <span>{{ news.views }} 阅读</span>
          </span>
        </div>
      </div>
    </div>
  </a-card>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { News } from '@/types'
import {
  NEWS_TAG_EMOJI,
  NEWS_TAG_COLOR,
  formatNewsTime
} from '@/utils/news'

const props = defineProps<{ news: News }>()
const emit = defineEmits<{
  (e: 'click', id: string): void
}>()

const coverEmoji = computed(() => NEWS_TAG_EMOJI[props.news.tag] ?? '📰')
const tagColor = computed(() => NEWS_TAG_COLOR[props.news.tag] ?? 'gray')
</script>

<style lang="less" scoped>
.news-card {
  border-radius: @card-radius;
  cursor: pointer;
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease;

  &:active {
    transform: scale(0.995);
  }
}

.news-card-inner {
  display: flex;
  gap: 12px;
  align-items: flex-start;
}

.news-cover {
  width: 56px;
  height: 56px;
  flex-shrink: 0;
  border-radius: 8px;
  overflow: hidden;
  background: #e8f3ff;
  display: flex;
  align-items: center;
  justify-content: center;
}

.news-cover-emoji {
  font-size: 28px;
  line-height: 1;
}

.news-cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.news-body {
  flex: 1;
  min-width: 0;
}

.news-title {
  margin: 0;
  font-size: 17px;
  font-weight: 500;
  line-height: 26px;
  color: @text-primary;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.news-summary {
  margin: 2px 0 8px;
  font-size: 14px;
  color: @text-secondary;
  line-height: 22px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.news-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.news-tags {
  display: flex;
  gap: 4px;
}

.news-stats {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
  white-space: nowrap;
}

.news-dot {
  margin: 0 4px;
}

/* XS：配图宽 100%，标题与元信息在图片下方 */
@media (max-width: 599px) {
  .news-card-inner {
    flex-direction: column;
    gap: 8px;
  }

  .news-cover {
    width: 100%;
    height: 160px;
    border-radius: 8px;
  }

  .news-summary {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
}
</style>
