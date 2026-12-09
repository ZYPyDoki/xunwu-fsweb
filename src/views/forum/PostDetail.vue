<!--
  src/views/forum/PostDetail.vue
  职责：帖子详情页（views 编排）—— 主楼展示与点赞/编辑/删除、
        两层回复树（顶层 a-comment，子回复缩进+竖线）、楼中楼回复、
        底部固定回复输入区（Enter 发送 / Shift+Enter 换行）、未登录引导。
  依赖 store：useForumStore（fetchPostDetail/replyTree/点赞/回复/删除）
  依赖 composable：useAuth
  依赖组件：Arco a-card / a-comment / a-avatar / a-tag / a-typography /
            a-button / a-textarea / a-spin / a-empty / a-image-group / a-image；
            Icon 图标；Arco Modal.confirm
  注册：在 src/router/index.ts 注册 { path: '/forum/post/:id', name: 'post-detail' }。
-->
<template>
  <div class="post-detail-page">
    <a-spin :loading="loading" class="detail-spin">
      <template v-if="post">
        <!-- 返回 -->
        <a-button type="text" class="detail-back" @click="goBack">
          <template #icon><IconLeft /></template>
          返回论坛
        </a-button>

        <!-- 主楼 -->
        <a-card class="post-main" :bordered="true" :body-style="{ padding: '20px' }">
          <div class="post-main-head">
            <a-avatar :size="40" :style="{ backgroundColor: mainAvatarColor }">
              <span class="main-avatar-emoji">{{ mainAvatarEmoji }}</span>
            </a-avatar>
            <div class="post-main-meta">
              <div class="post-main-author">
                {{ post.authorName }}
                <a-tag v-if="isAdmin" color="red" size="small" class="author-tag">
                  管理员
                </a-tag>
              </div>
              <div class="post-main-sub">
                <a-tag :color="boardColor" size="small">{{ post.board }}</a-tag>
                <a-tag v-if="post.pinned" color="red" size="small">置顶</a-tag>
                <span class="post-main-time">{{ formatRelativeTime(post.createdAt) }}</span>
              </div>
            </div>
          </div>

          <h1 class="post-main-title">{{ post.title }}</h1>

          <a-typography class="post-main-content">
            <p>{{ post.content }}</p>
          </a-typography>

          <div v-if="post.images.length > 0" class="post-main-images">
            <a-image
              v-for="(img, index) in post.images"
              :key="index"
              :src="img"
              :alt="`配图${index + 1}`"
              width="108"
              height="108"
              fit="cover"
              class="post-main-image"
            />
          </div>

          <div class="post-main-actions">
            <a-button
              :type="post.likedBy.includes(currentUserId) ? 'primary' : 'outline'"
              shape="round"
              size="small"
              @click="toggleMainLike"
            >
              👍 {{ post.likedBy.length }}
            </a-button>
            <template v-if="isPostAuthor">
              <a-button shape="round" size="small" @click="editPost">编辑</a-button>
              <a-button status="danger" shape="round" size="small" @click="confirmDeletePost">
                删除
              </a-button>
            </template>
          </div>
        </a-card>

        <!-- 回复区 -->
        <div class="reply-section">
          <h2 class="reply-title">全部回复（{{ replyCount }}）</h2>

          <a-empty
            v-if="replyTree.length === 0"
            description="还没有回复，来抢沙发吧"
            class="reply-empty"
          />

          <a-card v-else :bordered="false" :body-style="{ padding: '8px 4px' }">
            <!-- 顶层回复 -->
            <a-comment
              v-for="node in replyTree"
              :key="node.reply.id"
              class="root-comment"
            >
              <template #avatar>
                <a-avatar
                  :size="32"
                  :style="{ backgroundColor: pickAvatarColor(node.reply.authorId) }"
                >
                  {{ pickAvatarEmoji(node.reply.authorId) }}
                </a-avatar>
              </template>
              <template #author>
                <span class="reply-author">
                  {{ node.reply.authorName }}
                  <a-tag
                    v-if="node.reply.authorId === post.authorId"
                    color="blue"
                    size="small"
                    class="author-tag"
                  >
                    楼主
                  </a-tag>
                </span>
              </template>
              <template #datetime>
                <span class="reply-datetime">
                  {{ formatRelativeTime(node.reply.createdAt) }}
                </span>
              </template>
              <template #content>
                <div class="reply-content">{{ node.reply.content }}</div>
              </template>
              <template #actions>
                <span
                  class="reply-action"
                  :class="{ active: node.reply.likedBy.includes(currentUserId) }"
                  @click="toggleReplyLike(node.reply.id)"
                >
                  👍 {{ node.reply.likedBy.length || '赞' }}
                </span>
                <span class="reply-action" @click="startReply(node.reply.id, node.reply.authorName)">
                  回复
                </span>
                <span
                  v-if="node.reply.authorId === currentUserId || isAdmin"
                  class="reply-action reply-action-danger"
                  @click="confirmDeleteReply(node.reply.id)"
                >
                  删除
                </span>
              </template>

              <!-- 楼中楼：缩进 + 左侧竖线 -->
              <div v-if="node.children.length > 0" class="reply-children">
                <a-comment v-for="child in node.children" :key="child.id">
                  <template #avatar>
                    <a-avatar
                      :size="26"
                      :style="{ backgroundColor: pickAvatarColor(child.authorId) }"
                    >
                      {{ pickAvatarEmoji(child.authorId) }}
                    </a-avatar>
                  </template>
                  <template #author>
                    <span class="reply-author">
                      {{ child.authorName }}
                      <a-tag
                        v-if="child.authorId === post.authorId"
                        color="blue"
                        size="small"
                        class="author-tag"
                      >
                        楼主
                      </a-tag>
                    </span>
                  </template>
                  <template #datetime>
                    <span class="reply-datetime">
                      {{ formatRelativeTime(child.createdAt) }}
                    </span>
                  </template>
                  <template #content>
                    <div class="reply-content">{{ child.content }}</div>
                  </template>
                  <template #actions>
                    <span
                      class="reply-action"
                      :class="{ active: child.likedBy.includes(currentUserId) }"
                      @click="toggleReplyLike(child.id)"
                    >
                      👍 {{ child.likedBy.length || '赞' }}
                    </span>
                    <span class="reply-action" @click="startReply(node.reply.id, child.authorName)">
                      回复
                    </span>
                    <span
                      v-if="child.authorId === currentUserId || isAdmin"
                      class="reply-action reply-action-danger"
                      @click="confirmDeleteReply(child.id)"
                    >
                      删除
                    </span>
                  </template>
                </a-comment>
              </div>
            </a-comment>
          </a-card>
        </div>

        <!-- 底部占位，避免内容被固定栏遮挡 -->
        <div class="reply-bar-placeholder" />

        <!-- 底部固定输入区 -->
        <div class="reply-bar">
          <a-button v-if="!isLogin" type="primary" long size="large" @click="goLogin">
            登录后参与讨论
          </a-button>
          <div v-else class="reply-input">
            <div v-if="replyTo" class="reply-to">
              回复 @{{ replyTo.name }}
              <IconClose class="reply-to-cancel" @click="cancelReply" />
            </div>
            <div class="reply-input-row">
              <a-textarea
                ref="textareaRef"
                v-model="replyText"
                :auto-size="{ minRows: 1, maxRows: 4 }"
                :placeholder="replyTo ? `回复 @${replyTo.name}…` : '友善发言，Enter 发送，Shift+Enter 换行'"
                class="reply-textarea"
                @keydown.enter.exact.prevent="sendReply"
              />
              <a-button
                type="primary"
                :disabled="!replyText.trim()"
                @click="sendReply"
              >
                发送
              </a-button>
            </div>
          </div>
        </div>
      </template>

      <a-empty
        v-else-if="!loading"
        description="帖子不存在或已被删除"
        class="detail-empty"
      >
        <a-button type="primary" @click="goBack">返回论坛</a-button>
      </a-empty>
    </a-spin>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Modal, Message } from '@arco-design/web-vue'
import { IconLeft, IconClose } from '@arco-design/web-vue/es/icon'
import { useForumStore } from '@/stores/forum'
import { useAuth } from '@/composables/useAuth'
import {
  BOARD_COLOR,
  pickAvatarEmoji,
  pickAvatarColor,
  formatRelativeTime
} from '@/utils/forum'
import type { Post, ReplyNode } from '@/types'

const route = useRoute()
const router = useRouter()
const forumStore = useForumStore()
const { isLogin, isAdmin, currentUser, requireLogin } = useAuth()

const loading = ref(false)
const post = ref<Post | null>(null)

const replyText = ref('')
const replyTo = ref<{ rootId: string; name: string } | null>(null)
const textareaRef = ref<{ focus: () => void } | null>(null)

const currentUserId = computed(() => currentUser.value?.id ?? '')
const isPostAuthor = computed(
  () => !!post.value && post.value.authorId === currentUserId.value
)
const replyTree = computed<ReplyNode[]>(() =>
  post.value ? forumStore.replyTree(post.value.id) : []
)
const replyCount = computed(() => post.value?.replyCount ?? forumStore.replies.length)

const mainAvatarEmoji = computed(() =>
  post.value ? pickAvatarEmoji(post.value.authorId) : '👤'
)
const mainAvatarColor = computed(() =>
  post.value ? pickAvatarColor(post.value.authorId) : '#e8f3ff'
)
const boardColor = computed(() =>
  post.value ? BOARD_COLOR[post.value.board] ?? 'gray' : 'gray'
)

async function loadDetail(id: string): Promise<void> {
  loading.value = true
  try {
    post.value = await forumStore.fetchPostDetail(id)
  } finally {
    loading.value = false
  }
}

function goBack(): void {
  router.push('/forum')
}

function goLogin(): void {
  router.push({ path: '/login', query: { redirect: route.fullPath } })
}

function toggleMainLike(): void {
  if (!requireLogin() || !post.value) return
  void forumStore.togglePostLike(post.value.id)
}

function toggleReplyLike(replyId: string): void {
  if (!requireLogin()) return
  void forumStore.toggleReplyLike(replyId)
}

/** 点击“回复”：两层结构下统一挂到楼层主回复（rootId）下 */
function startReply(rootId: string, name: string): void {
  if (!requireLogin()) return
  replyTo.value = { rootId, name }
  nextTick(() => textareaRef.value?.focus())
}

function cancelReply(): void {
  replyTo.value = null
}

function sendReply(): void {
  if (!requireLogin() || !post.value) return
  const content = replyText.value.trim()
  if (!content) {
    Message.warning('请输入回复内容')
    return
  }
  if (content.length > 500) {
    Message.warning('回复内容不能超过 500 字')
    return
  }
  const finalContent = replyTo.value
    ? `@${replyTo.value.name} ${content}`
    : content
  forumStore.addReply(
    post.value.id,
    { id: currentUserId.value, name: currentUser.value?.nickname ?? '校园用户' },
    finalContent,
    replyTo.value?.rootId ?? null
  )
  replyText.value = ''
  replyTo.value = null
}

function editPost(): void {
  if (!post.value) return
  router.push(`/forum/edit/${post.value.id}`)
}

function confirmDeletePost(): void {
  if (!post.value) return
  Modal.confirm({
    title: '确认删除',
    content: `确定删除帖子「${post.value.title}」吗？其全部回复将一并删除。`,
    okText: '删除',
    cancelText: '取消',
    okButtonProps: { status: 'danger' },
    onOk: async () => {
      if (await forumStore.removePost(post.value!.id)) {
        router.replace('/forum')
      }
    }
  })
}

function confirmDeleteReply(replyId: string): void {
  Modal.confirm({
    title: '确认删除',
    content: '确定删除这条回复吗？楼中楼回复将一并删除。',
    okText: '删除',
    cancelText: '取消',
    okButtonProps: { status: 'danger' },
    onOk: async () => {
      await forumStore.removeReply(replyId)
    }
  })
}

watch(
  () => route.params.id,
  (id) => {
    if (typeof id === 'string') loadDetail(id)
  },
  { immediate: true }
)
</script>

<style lang="less" scoped>
.post-detail-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 8px 24px 24px;
}

.detail-spin {
  display: block;
}

.detail-back {
  padding-left: 0;
  margin-bottom: 4px;
}

.post-main {
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.post-main-head {
  display: flex;
  align-items: center;
  gap: 12px;
}

.main-avatar-emoji {
  font-size: 20px;
}

.post-main-author {
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
  color: @text-primary;
  display: flex;
  align-items: center;
  gap: 6px;
}

.post-main-sub {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
}

.post-main-time {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.post-main-title {
  margin: 16px 0 12px;
  font-size: 20px;
  font-weight: 600;
  line-height: 30px;
  color: @text-primary;
}

.post-main-content {
  font-size: 16px;
  line-height: 24px;
  color: @text-primary;

  :deep(p) {
    margin: 0;
    white-space: pre-wrap;
    word-break: break-word;
  }
}

.post-main-images {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 16px;

  :deep(.post-main-image) {
    border-radius: 8px;
    overflow: hidden;
  }
}

.post-main-actions {
  display: flex;
  gap: 8px;
  margin-top: 16px;
  padding-top: 16px;
  border-top: 1px solid var(--lf-divider);
}

.reply-section {
  margin-top: 16px;
}

.reply-title {
  margin: 0 4px 12px;
  font-size: 17px;
  line-height: 26px;
  font-weight: 500;
  color: @text-primary;
}

.reply-empty {
  padding: 48px 0;
  background: @card-bg;
  border-radius: @card-radius;
}

.root-comment {
  background: @card-bg;
  border-radius: @card-radius;
  padding: 4px 12px;
}

.reply-author {
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
  color: @text-primary;
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.reply-datetime {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.reply-content {
  font-size: 16px;
  line-height: 24px;
  color: @text-primary;
  white-space: pre-wrap;
  word-break: break-word;
}

.reply-actions,
:deep(.arco-comment-actions) {
  display: flex;
  gap: 16px;
  margin-top: 4px;
}

.reply-action {
  min-height: 32px;
  display: inline-flex;
  align-items: center;
  font-size: 14px;
  line-height: 22px;
  color: @text-tertiary;
  cursor: pointer;
  user-select: none;

  &:hover {
    color: @primary-color;
  }

  &.active {
    color: var(--lf-danger);
  }

  &.reply-action-danger:hover {
    color: var(--lf-danger);
  }
}

/* 楼中楼：缩进 + 左侧竖线 */
.reply-children {
  margin-top: 8px;
  padding: 8px 0 4px 14px;
  border-left: 2px solid var(--lf-divider);
  background: var(--color-fill-1);
  border-radius: 0 8px 8px 0;

  :deep(.arco-comment) {
    padding: 6px 8px;
  }
}

.author-tag {
  transform: scale(0.9);
}

.reply-bar-placeholder {
  height: 120px;
}

.reply-bar {
  position: fixed;
  bottom: 0;
  left: 50%;
  transform: translateX(-50%);
  width: 100%;
  max-width: 720px;
  padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
  background: var(--lf-card-solid);
  border-top: 1px solid var(--lf-divider);
  box-shadow: @shadow-up;
  z-index: 100;
}

.reply-to {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 14px;
  line-height: 22px;
  color: @primary-color;
  margin-bottom: 8px;
}

.reply-to-cancel {
  cursor: pointer;
  color: @text-tertiary;
}

.reply-input-row {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.reply-textarea {
  flex: 1;
}

.detail-empty {
  padding: 96px 0;
  background: @card-bg;
  border-radius: @card-radius;
}

/* XS：16 内容边距；底部输入条位于 48px 底部导航之上 */
@media (max-width: 599px) {
  .post-detail-page {
    padding: 8px 16px 24px;
  }

  .post-main {
    :deep(.arco-card-body) {
      padding: 16px !important;
    }
  }

  .post-main-title {
    font-size: 20px;
    line-height: 30px;
    font-weight: 500;
  }

  .reply-bar {
    bottom: calc(48px + env(safe-area-inset-bottom, 0px));
    padding-bottom: 12px;
  }

  .reply-bar-placeholder {
    height: 160px;
  }

  .reply-textarea :deep(.arco-textarea) {
    min-height: 40px;
  }
}
</style>
