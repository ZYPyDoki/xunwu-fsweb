<!--
  src/views/forum/ForumList.vue
  职责：论坛列表页（views 编排）—— 板块 chips 筛选、最新/最热排序、
        a-list 分页渲染 PostCard、空态/加载态、右下角悬浮发帖入口
        （未登录走 requireLogin 拦截）。
  依赖 store：useForumStore（fetchPosts、replyCountByPost）
  依赖 composable：useAuth（登录态与拦截）
  依赖组件：Arco a-radio-group / a-select / a-list / a-pagination /
            a-button / a-spin / a-empty、IconPlus；业务组件 PostCard
  注册：在 src/router/index.ts 注册 { path: '/forum', name: 'forum' }。
-->
<template>
  <div class="forum-page">
    <header class="forum-header">
      <h1 class="forum-title">讨论论坛</h1>
      <p class="forum-subtitle">寻物求助、招领反馈、校园交流</p>
    </header>

    <!-- 筛选栏：板块 chips + 排序 -->
    <div class="forum-toolbar">
      <a-radio-group
        v-model="board"
        type="button"
        size="medium"
        class="forum-boards"
        @change="handleFilterChange"
      >
        <a-radio v-for="item in BOARD_FILTERS" :key="item" :value="item">
          {{ item === 'all' ? '全部' : item }}
        </a-radio>
      </a-radio-group>

      <a-select
        v-model="sort"
        class="forum-sort"
        :style="{ width: '108px' }"
        @change="handleFilterChange"
      >
        <a-option value="latest">最新</a-option>
        <a-option value="hot">最热</a-option>
      </a-select>
    </div>

    <!-- 帖子列表 -->
    <a-spin :loading="loading && posts.length === 0" class="forum-spin">
      <a-list v-if="posts.length > 0" :bordered="false" split class="forum-list">
        <a-list-item v-for="post in posts" :key="post.id" class="forum-list-item">
          <PostCard
            :post="post"
            :reply-count="post.replyCount ?? 0"
            @click="goDetail"
          />
        </a-list-item>
      </a-list>

      <a-empty v-else-if="!loading" description="该板块还没有帖子，来发第一帖吧" class="forum-empty" />

      <!-- 分页 -->
      <div v-if="total > pageSize" class="forum-pagination">
        <a-pagination
          v-model:current="page"
          :total="total"
          :page-size="pageSize"
          :show-total="true"
          size="small"
          @change="handlePageChange"
        />
      </div>
    </a-spin>

    <!-- 悬浮发帖按钮 -->
    <a-button
      shape="circle"
      type="primary"
      size="large"
      class="forum-fab"
      @click="goEditor"
    >
      <template #icon>
        <IconPlus />
      </template>
    </a-button>
  </div>
</template>

<script setup lang="ts">
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { IconPlus } from '@arco-design/web-vue/es/icon'
import { useForumStore } from '@/stores/forum'
import { useAuth } from '@/composables/useAuth'
import { BOARD_FILTERS } from '@/utils/forum'
import type { Post, Board, PostSort } from '@/types'
import PostCard from '@/components/PostCard.vue'

const pageSize = 5

const router = useRouter()
const forumStore = useForumStore()
const { requireLogin } = useAuth()

const board = ref<'all' | Board>('all')
const sort = ref<PostSort>('latest')
const posts = ref<Post[]>([])
const page = ref(1)
const total = ref(0)
const loading = ref(false)

async function loadPage(): Promise<void> {
  loading.value = true
  try {
    const result = await forumStore.fetchPosts({
      board: board.value,
      sort: sort.value,
      page: page.value,
      pageSize
    })
    posts.value = result.items
    total.value = result.total
  } finally {
    loading.value = false
  }
}

/** 板块 / 排序变化：回到第 1 页重新查询 */
function handleFilterChange(): void {
  page.value = 1
  loadPage()
}

function handlePageChange(nextPage: number): void {
  page.value = nextPage
  loadPage()
  // 分页后回到列表顶部
  window.scrollTo({ top: 0, behavior: 'smooth' })
}

function goDetail(id: string): void {
  router.push(`/forum/post/${id}`)
}

function goEditor(): void {
  if (!requireLogin()) return
  router.push('/forum/edit')
}

onMounted(loadPage)
</script>

<style lang="less" scoped>
.forum-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 24px 24px 96px;
  min-height: 100vh;
}

.forum-header {
  padding: 4px 4px 12px;
}

.forum-title {
  margin: 0;
  font-size: 24px;
  line-height: 32px;
  font-weight: 600;
  color: @text-primary;
}

.forum-subtitle {
  margin: 4px 0 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

.forum-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 12px;
}

.forum-boards {
  flex: 1;
  min-width: 0;
  overflow-x: auto;
  white-space: nowrap;
}

.forum-spin {
  display: block;
  width: 100%;
}

.forum-list {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.forum-list-item {
  padding: 0 !important;
  border-bottom: none !important;
}

.forum-empty {
  padding: 72px 0;
  background: @card-bg;
  border-radius: @card-radius;
}

.forum-pagination {
  display: flex;
  justify-content: center;
  margin-top: 24px;
}

.forum-fab {
  position: fixed;
  right: 24px;
  bottom: 32px;
  width: 48px;
  height: 48px;
  box-shadow: 0 4px 16px rgba(20, 86, 240, 0.35);
  z-index: 100;
}

@media (max-width: 599px) {
  .forum-page {
    padding: 16px 16px 96px;
  }

  .forum-title {
    font-size: 20px;
    line-height: 30px;
    font-weight: 500;
  }

  .forum-toolbar {
    flex-wrap: wrap;
    gap: 8px;
  }

  .forum-boards {
    flex: 1 1 100%;
  }

  .forum-fab {
    right: 16px;
    bottom: calc(48px + env(safe-area-inset-bottom, 0px) + 16px);
  }
}
</style>
