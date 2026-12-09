<!--
  src/views/admin/ForumManage.vue
  职责：论坛管理页 —— a-tabs 切换帖子管理 / 回复管理：
        帖子表（标题/板块/作者/回复数/点赞/置顶状态/操作：置顶切换、查看正文、删除）；
        回复表（内容摘要/所属帖子/作者/时间/操作：删除，级联楼中楼）；
        置顶与删除写 adminStore 日志，删除统一 Modal.confirm。
  依赖 store：useForumStore、useAdminStore
  依赖组件：Arco a-tabs/a-table/a-tag/a-button/a-modal；Arco Modal.confirm
-->
<template>
  <div class="forum-manage">
    <h2 class="page-title">论坛管理</h2>

    <a-card :bordered="false" :body-style="{ padding: '12px 20px 20px' }">
      <a-tabs v-model:active-key="activeTab" @change="handleTabChange">
        <!-- 帖子管理 -->
        <a-tab-pane key="posts" title="帖子管理">
          <a-table
            :data="pagedPosts"
            :columns="postColumns"
            :row-key="(record: Post) => record.id"
            :pagination="{
              current: postPage,
              pageSize: POST_PAGE_SIZE,
              total: postTotal,
              showTotal: true,
              size: 'small'
            }"
            :scroll="{ x: 980 }"
            size="small"
            @page-change="handlePostPageChange"
          >
            <template #title="{ record }">
              <div class="cell-title">
                <IconPushpin v-if="record.pinned" class="cell-pin" />
                <span class="cell-title-text">{{ record.title }}</span>
              </div>
            </template>

            <template #board="{ record }">
              <a-tag :color="BOARD_COLOR[record.board as Board]" size="small">{{ record.board }}</a-tag>
            </template>

            <template #replyCount="{ record }">
              {{ record.replyCount ?? 0 }}
            </template>

            <template #likes="{ record }">
              {{ record.likedBy.length }}
            </template>

            <template #status="{ record }">
              <a-tag :color="record.pinned ? 'red' : 'gray'" size="small">
                {{ record.pinned ? '已置顶' : '正常' }}
              </a-tag>
            </template>

            <template #operations="{ record }">
              <div class="row-actions">
                <a-button type="text" size="mini" @click="viewPost(record)">查看</a-button>
                <a-button type="text" size="mini" @click="toggleTop(record)">
                  {{ record.pinned ? '取消置顶' : '置顶' }}
                </a-button>
                <a-button
                  type="text"
                  size="mini"
                  status="danger"
                  @click="deletePost(record)"
                >
                  删除
                </a-button>
              </div>
            </template>
          </a-table>
        </a-tab-pane>

        <!-- 回复管理 -->
        <a-tab-pane key="replies" title="回复管理">
          <a-table
            :data="pagedReplies"
            :columns="replyColumns"
            :row-key="(record: Reply) => record.id"
            :pagination="{
              current: replyPage,
              pageSize: REPLY_PAGE_SIZE,
              total: replyTotal,
              showTotal: true,
              size: 'small'
            }"
            :scroll="{ x: 860 }"
            size="small"
            @page-change="handleReplyPageChange"
          >
            <template #content="{ record }">
              <span class="cell-content">{{ record.content }}</span>
            </template>

            <template #postTitle="{ record }">
              <span class="cell-post-title">{{ record.postTitle ?? '（帖子已删除）' }}</span>
            </template>

            <template #parent="{ record }">
              <a-tag :color="record.parentId ? 'arcoblue' : 'gray'" size="small">
                {{ record.parentId ? '楼中楼' : '楼层' }}
              </a-tag>
            </template>

            <template #createdAt="{ record }">
              <span class="cell-time">{{ formatFullTime(record.createdAt) }}</span>
            </template>

            <template #operations="{ record }">
              <a-button type="text" size="mini" status="danger" @click="deleteReply(record)">
                删除
              </a-button>
            </template>
          </a-table>
        </a-tab-pane>
      </a-tabs>
    </a-card>

    <!-- 帖子正文查看弹窗 -->
    <a-modal v-model:visible="postModalVisible" :title="viewingPost?.title" :footer="false">
      <div v-if="viewingPost" class="post-view">
        <div class="post-view-meta">
          <a-tag :color="BOARD_COLOR[viewingPost.board as Board]" size="small">
            {{ viewingPost.board }}
          </a-tag>
          <span>{{ viewingPost.authorName }}</span>
          <span class="cell-time">{{ formatFullTime(viewingPost.createdAt) }}</span>
        </div>
        <p class="post-view-content">{{ viewingPost.content }}</p>
      </div>
    </a-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { Modal } from '@arco-design/web-vue'
import type { TableColumnData } from '@arco-design/web-vue/es/table/interface'
import { IconPushpin } from '@arco-design/web-vue/es/icon'
import { useForumStore } from '@/stores/forum'
import { BOARD_COLOR } from '@/utils/forum'
import { formatFullTime } from '@/utils/admin'
import type { Post, Reply, Board } from '@/types'

const POST_PAGE_SIZE = 8
const REPLY_PAGE_SIZE = 10

const forumStore = useForumStore()

const activeTab = ref<'posts' | 'replies'>('posts')
const postPage = ref(1)
const replyPage = ref(1)
const postTotal = ref(0)
const replyTotal = ref(0)
const adminPosts = ref<Post[]>([])
const adminReplies = ref<Reply[]>([])

const postModalVisible = ref(false)
const viewingPost = ref<Post | null>(null)

const postColumns: TableColumnData[] = [
  { title: '标题', dataIndex: 'title', slotName: 'title', width: 300, ellipsis: true, tooltip: true },
  { title: '板块', dataIndex: 'board', slotName: 'board', width: 100 },
  { title: '作者', dataIndex: 'authorName', width: 110 },
  { title: '回复数', dataIndex: 'replyCount', slotName: 'replyCount', width: 80, align: 'center' },
  { title: '点赞', dataIndex: 'likes', slotName: 'likes', width: 70, align: 'center' },
  { title: '状态', dataIndex: 'status', slotName: 'status', width: 90 },
  { title: '操作', dataIndex: 'operations', slotName: 'operations', width: 200 }
]

const replyColumns: TableColumnData[] = [
  { title: '内容摘要', dataIndex: 'content', slotName: 'content', width: 320, ellipsis: true, tooltip: true },
  { title: '所属帖子', dataIndex: 'postTitle', slotName: 'postTitle', width: 240, ellipsis: true, tooltip: true },
  { title: '层级', dataIndex: 'parent', slotName: 'parent', width: 90 },
  { title: '作者', dataIndex: 'authorName', width: 110 },
  { title: '时间', dataIndex: 'createdAt', slotName: 'createdAt', width: 150 },
  { title: '操作', dataIndex: 'operations', slotName: 'operations', width: 90 }
]

const pagedPosts = computed(() => adminPosts.value)
const pagedReplies = computed(() => adminReplies.value)

async function loadPosts(): Promise<void> {
  const result = await forumStore.fetchAdminPosts(postPage.value, POST_PAGE_SIZE)
  adminPosts.value = result.items
  postTotal.value = result.total
}

async function loadReplies(): Promise<void> {
  const result = await forumStore.fetchAdminReplies(replyPage.value, REPLY_PAGE_SIZE)
  adminReplies.value = result.items
  replyTotal.value = result.total
}

onMounted(() => {
  void loadPosts()
  void loadReplies()
})

function handlePostPageChange(next: number): void {
  postPage.value = next
  void loadPosts()
}

function handleReplyPageChange(next: number): void {
  replyPage.value = next
  void loadReplies()
}

function handleTabChange(): void {
  // 切 Tab 时回到第一页
  postPage.value = 1
  replyPage.value = 1
  void loadPosts()
  void loadReplies()
}

function viewPost(post: Post): void {
  viewingPost.value = post
  postModalVisible.value = true
}

async function toggleTop(post: Post): Promise<void> {
  const next = !post.pinned
  if (await forumStore.setPostTop(post.id, next)) {
    await loadPosts()
  }
}

function deletePost(post: Post): void {
  Modal.confirm({
    title: '确认删除',
    content: `确定删除帖子「${post.title}」吗？其全部回复将一并删除。`,
    okText: '删除',
    cancelText: '取消',
    okButtonProps: { status: 'danger' },
    onOk: async () => {
      if (await forumStore.removePost(post.id)) {
        await loadPosts()
        await loadReplies()
      }
    }
  })
}

function deleteReply(reply: Reply): void {
  Modal.confirm({
    title: '确认删除',
    content: `确定删除回复「${reply.content.slice(0, 20)}…」吗？其楼中楼回复将一并删除。`,
    okText: '删除',
    cancelText: '取消',
    okButtonProps: { status: 'danger' },
    onOk: async () => {
      if (await forumStore.removeReply(reply.id)) {
        await loadReplies()
        await loadPosts()
      }
    }
  })
}
</script>

<style lang="less" scoped>
.page-title {
  margin: 0 0 16px;
  font-size: 20px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

@media (max-width: 599px) {
  .cell-title {
    width: 100%;
  }

  .cell-title-text,
  .cell-post-title {
    font-size: 17px;
    line-height: 26px;
    font-weight: 500;
  }

  .row-actions :deep(.arco-btn-text) {
    height: 32px;
    font-size: 14px;
  }

  .post-view-meta {
    font-size: 14px;
    line-height: 22px;
  }

  .post-view-content {
    font-size: 16px;
    line-height: 24px;
  }
}

.cell-title {
  display: flex;
  align-items: center;
  gap: 4px;
}

.cell-pin {
  color: #ff7d00;
  flex-shrink: 0;
}

.cell-title-text,
.cell-post-title {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.cell-content {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.cell-time {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
  white-space: nowrap;
}

.row-actions {
  display: flex;
  align-items: center;
}

.post-view-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
  margin-bottom: 14px;
}

.post-view-content {
  margin: 0;
  font-size: 14px;
  line-height: 1.9;
  color: @text-primary;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 50vh;
  overflow-y: auto;
}
</style>
