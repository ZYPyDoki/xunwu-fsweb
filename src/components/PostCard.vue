<!--
  src/components/PostCard.vue
  职责：无状态帖子卡片 —— 哈希头像（emoji+底色）、置顶/板块标签、
        标题（2 行截断）、摘要（2 行）、底部元信息（作者/板块/回复数/点赞数/时间）；
        整卡点击向父级 emit('click', id)。
  依赖 store：无（纯展示，禁止直接调用 store）
  依赖组件：Arco a-card / a-avatar / a-tag；工具 @/utils/forum
  注册：由父页面（ForumList.vue）import 后在 a-list-item 中使用。
-->
<template>
  <a-card
    class="post-card"
    :bordered="true"
    hoverable
    :body-style="{ padding: '16px' }"
    @click="emit('click', post.id)"
  >
    <!-- 标题行：置顶标签 + 标题 -->
    <div class="post-head">
      <a-tag v-if="post.pinned" color="red" size="small" class="post-pin-tag">
        置顶
      </a-tag>
      <h3 class="post-title">{{ post.title }}</h3>
    </div>

    <!-- 摘要 -->
    <p class="post-summary">{{ excerpt }}</p>

    <!-- 缩略图（有图时展示前 3 张） -->
    <div v-if="post.images.length > 0" class="post-images">
      <img
        v-for="(img, index) in post.images.slice(0, 3)"
        :key="index"
        :src="img"
        :alt="`配图${index + 1}`"
        class="post-image"
        loading="lazy"
      />
    </div>

    <!-- 底部元信息 -->
    <div class="post-footer">
      <div class="post-author">
        <a-avatar :size="24" :style="{ backgroundColor: avatarColor, fontSize: '12px' }">
          {{ avatarEmoji }}
        </a-avatar>
        <span class="post-author-name">{{ post.authorName }}</span>
        <a-tag :color="boardColor" size="small" class="post-board-tag">
          {{ post.board }}
        </a-tag>
      </div>
      <div class="post-stats">
        <span>💬 {{ replyCount }}</span>
        <span :class="{ 'post-liked': post.likedBy.length > 0 }">
          👍 {{ post.likedBy.length }}
        </span>
        <span class="post-time">{{ timeText }}</span>
      </div>
    </div>
  </a-card>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { Post } from '@/types'
import {
  BOARD_COLOR,
  pickAvatarEmoji,
  pickAvatarColor,
  formatRelativeTime,
  makeExcerpt
} from '@/utils/forum'

const props = withDefaults(
  defineProps<{
    post: Post
    /** 回复数由父组件从 forumStore.getter 计算后传入，保持组件无状态 */
    replyCount?: number
  }>(),
  { replyCount: 0 }
)

const emit = defineEmits<{
  (e: 'click', id: string): void
}>()

const avatarEmoji = computed(() => pickAvatarEmoji(props.post.authorId))
const avatarColor = computed(() => pickAvatarColor(props.post.authorId))
const boardColor = computed(() => BOARD_COLOR[props.post.board] ?? 'gray')
const excerpt = computed(() => makeExcerpt(props.post.content, 68))
const timeText = computed(() => formatRelativeTime(props.post.createdAt))
</script>

<style lang="less" scoped>
.post-card {
  border-radius: @card-radius;
  cursor: pointer;
  transition:
    transform 0.15s ease,
    box-shadow 0.15s ease;

  &:active {
    transform: scale(0.995);
  }
}

.post-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}

.post-pin-tag {
  flex-shrink: 0;
  margin-top: 3px;
}

.post-title {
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

.post-summary {
  margin: 4px 0 8px;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.post-images {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
  margin-bottom: 12px;
}

.post-image {
  width: 100%;
  aspect-ratio: 1;
  object-fit: cover;
  border-radius: 8px;
  background: #f2f3f5;
}

.post-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px;
}

.post-author {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.post-author-name {
  font-size: 14px;
  line-height: 22px;
  color: @text-primary;
  max-width: 96px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.post-board-tag {
  margin-left: 2px;
}

.post-stats {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
  white-space: nowrap;
}

.post-liked {
  color: var(--lf-danger);
}

.post-time {
  color: @text-tertiary;
}
</style>
