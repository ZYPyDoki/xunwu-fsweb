<!--
  src/components/ItemCard.vue
  职责：失物 / 招领物品卡片（无状态展示组件）—— 左侧分类图标、标题（1 行省略）、
        地点 · 发布时间、状态标签与置顶标记；寻物且进行中的卡片提供「我捡到了」按钮。
  依赖：props { item: LostItem }；emit: click（查看详情）、i-found（我捡到了）
  注册：在 src/views/home/index.vue 中 <ItemCard :item="item" @click @i-found /> 使用，
        不依赖任何 store，操作全部向上 emit。
-->
<template>
  <a-card :bordered="false" hoverable class="item-card" @click="emit('click')">
    <div class="card-inner">
      <!-- 左侧：分类图标 -->
      <div class="card-icon" :style="{ background: iconBg }">
        {{ iconEmoji }}
      </div>

      <!-- 中部：标题 / 地点·时间 / 状态 -->
      <div class="card-main">
        <div class="card-title-row">
          <span class="card-title">{{ item.title }}</span>
          <a-tag v-if="item.pinned" color="red" size="small" class="pin-tag">置顶</a-tag>
        </div>
        <div class="card-meta">{{ item.location }} · {{ timeAgo }}</div>
        <div class="card-status-row">
          <a-tag :color="status.color" size="small">{{ status.text }}</a-tag>
          <a-tag v-if="item.sensitive" color="orangered" size="small">敏感</a-tag>
          <span class="card-category">{{ item.category }}</span>
          <span v-if="expire" class="card-expire">{{ expire }}</span>
        </div>
      </div>

      <!-- 右侧：寻物且进行中 → 我捡到了 -->
      <button
        v-if="showFoundBtn"
        type="button"
        class="found-btn"
        @click.stop="emit('i-found', item)"
      >
        我捡到了
      </button>
    </div>
  </a-card>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import type { LostItem } from '@/types'
import {
  ITEM_CATEGORY_EMOJI,
  ITEM_CATEGORY_GRADIENT,
  itemStatusMeta,
  expireText,
  formatTimeAgo
} from '@/utils/item'

const props = defineProps<{ item: LostItem }>()

const emit = defineEmits<{
  (e: 'click'): void
  (e: 'i-found', item: LostItem): void
}>()

const iconEmoji = computed(() => ITEM_CATEGORY_EMOJI[props.item.category] ?? '📦')
const iconBg = computed(() => ITEM_CATEGORY_GRADIENT[props.item.category] ?? '#f2f3f5')
const status = computed(() => itemStatusMeta(props.item))
const timeAgo = computed(() => formatTimeAgo(props.item.createdAt))
const expire = computed(() => expireText(props.item))

/** 寻物且进行中：展示「我捡到了」线索按钮 */
const showFoundBtn = computed(
  () => props.item.type === 'lost' && props.item.status === 'active'
)
</script>

<style lang="less" scoped>
.item-card {
  border-radius: @card-radius;
  box-shadow: @shadow-card;
  cursor: pointer;
  transition: transform 0.2s ease, box-shadow 0.2s ease;

  &:hover {
    transform: translateY(-1px);
    box-shadow: 0 4px 16px rgba(0, 0, 0, 0.1);
  }

  :deep(.arco-card-body) {
    padding: 12px 16px;
  }
}

.card-inner {
  display: flex;
  align-items: center;
  gap: 12px;
}

/* 左侧分类图标块 */
.card-icon {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 48px;
  height: 48px;
  border-radius: 8px;
  font-size: 24px;
}

/* 中部信息 */
.card-main {
  flex: 1;
  min-width: 0;
}

.card-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.card-title {
  font-size: 17px;
  line-height: 26px;
  font-weight: 500;
  color: var(--color-text-1);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pin-tag {
  flex-shrink: 0;
}

.card-meta {
  margin-top: 2px;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-status-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 6px;
}

.card-category {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.card-expire {
  margin-left: auto;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

/* 右侧线索按钮 */
.found-btn {
  flex-shrink: 0;
  min-height: 32px;
  padding: 6px 12px;
  border: 1px solid @primary-color;
  border-radius: @control-radius;
  background: transparent;
  color: @primary-color;
  font-size: 14px;
  line-height: 22px;
  cursor: pointer;
  transition: background-color 0.2s ease, color 0.2s ease;

  &:hover {
    background: @primary-color;
    color: #fff;
  }
}

/* ---------------- 移动端（XS ≤599px，对齐飞书响应式断点） ----------------
   按钮不再挤占标题：换行到卡片底部右对齐；标题允许 2 行截断；
   置顶标不再被挤出卡片 */
@media (max-width: 599px) {
  .card-inner {
    flex-wrap: wrap;
  }

  .card-main {
    flex: 1 1 calc(100% - 60px); /* 图标 48 + 间距 12 */
  }

  .card-title {
    white-space: normal;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
  }

  .found-btn {
    margin-left: auto;
  }
}
</style>
