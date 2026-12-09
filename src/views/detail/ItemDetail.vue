<!--
  src/views/detail/ItemDetail.vue
  职责：失物 / 招领物品详情 —— 返回页头、图片或分类 emoji 封面、状态大标签、
        分类/地点/时间/发布者信息、描述、脱敏联系方式；底部固定操作栏：
        发布者可「标记为已找回」；访客对招领信息可「认领」（轻量特征验证）或「联系TA」，
        对寻物启事可「我捡到了」（引导联系失主）。认领需登录。
  依赖 store：useItemStore（fetchDetail / setStatus）、useUserStore（登录态 / userById）
  依赖组件：Arco a-page-header / a-tag / a-spin / a-empty / a-button / a-modal /
            a-form / a-form-item / a-input / a-image；图标 es/icon
  依赖工具：@/utils/item（分类映射 / 状态文案 / 脱敏）、@/utils/news（formatFullTime）、
            @/composables/useToast、@/composables/useConfirm
  注册：在 src/router/index.ts 注册 { path: '/item/:id', name: 'item-detail' }。
-->
<template>
  <div class="item-detail-page">
    <a-spin :loading="loading" class="item-detail-spin">
      <article v-if="item" class="item-detail">
        <a-page-header :title="typeText" @back="goBack">
          <template #subtitle>
            <span class="detail-subtitle">物品详情</span>
          </template>
        </a-page-header>

        <!-- 封面区：有图展示图，无图用分类 emoji 渐变占位 -->
        <div class="detail-cover" :style="{ background: coverGradient }">
          <img
            v-if="item.image"
            :src="item.image"
            class="cover-image"
            alt="物品图片"
            loading="lazy"
          />
          <span v-else class="cover-emoji">{{ coverEmoji }}</span>
        </div>

        <div class="detail-body">
          <div class="status-row">
            <a-tag :color="status.color" size="large">{{ status.text }}</a-tag>
            <a-tag v-if="item.pinned" color="red" size="small">置顶</a-tag>
          </div>

          <h1 class="detail-title">{{ item.title }}</h1>

          <div class="info-grid">
            <div class="info-item">
              <span class="info-label">分类</span>
              <span class="info-value">{{ item.category }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">地点</span>
              <span class="info-value">{{ item.location }}</span>
            </div>
            <div class="info-item">
              <span class="info-label">时间</span>
              <span class="info-value">{{ itemTimeText }}</span>
            </div>
          </div>

          <a-typography class="detail-desc">
            <p>{{ item.description || '（暂无补充描述）' }}</p>
          </a-typography>

          <div class="detail-meta">
            <span>发布者：{{ publisherName }}</span>
            <span>{{ timeAgo }}发布</span>
            <span>
              联系方式：
              <a class="contact-link" @click="openContact">{{ maskedContact }}</a>
            </span>
          </div>
        </div>
      </article>

      <a-empty
        v-else-if="!loading"
        description="物品不存在或已被删除"
        class="detail-empty"
      >
        <a-button type="primary" @click="goBack">返回首页</a-button>
      </a-empty>
    </a-spin>

    <!-- 底部固定操作栏（移动端避开全局底部导航） -->
    <div v-if="item" class="action-bar" :class="{ 'with-tabbar': isMobile }">
      <template v-if="isPublisher">
        <a-button
          long
          :disabled="isResolved"
          :status="isResolved ? undefined : 'warning'"
          @click="onMarkResolved"
        >
          {{ isResolved ? '已找回' : '标记为已找回' }}
        </a-button>
      </template>

      <template v-else-if="item.type === 'found'">
        <a-button
          v-if="canFeishuChat"
          type="primary"
          long
          @click="openFeishuChat"
        >
          飞书联系 TA
        </a-button>
        <a-button
          :type="canFeishuChat ? 'secondary' : 'primary'"
          long
          :disabled="isResolved"
          @click="onClaim"
        >
          {{ isResolved ? '已找回' : '这是你的物品？' }}
        </a-button>
        <a-button long class="action-gap" @click="openContact">联系TA</a-button>
      </template>

      <template v-else>
        <a-button
          v-if="canFeishuChat"
          type="primary"
          long
          @click="openFeishuChat"
        >
          飞书联系 TA
        </a-button>
        <a-button
          :type="canFeishuChat ? 'secondary' : 'primary'"
          long
          :disabled="isResolved"
          @click="onIFound"
        >
          {{ isResolved ? '已找回' : '我捡到了' }}
        </a-button>
      </template>
    </div>

    <!-- 认领弹窗：轻量所有权验证（占位逻辑） -->
    <a-modal
      v-model:visible="claimVisible"
      title="确认认领"
      ok-text="确认认领"
      cancel-text="取消"
      :ok-button-props="{ disabled: submitting }"
      @ok="confirmClaim"
    >
      <p class="claim-tip">
        请描述该物品的特征（如颜色、品牌、贴纸等），通过验证后将标记为「已找回」。
      </p>
      <a-form ref="claimFormRef" :model="claimForm" :rules="claimRules" layout="vertical">
        <a-form-item field="feature" label="物品特征" required>
          <a-input
            v-model="claimForm.feature"
            placeholder="如：杯身上有一张熊猫贴纸"
            :max-length="100"
            allow-clear
          />
        </a-form-item>
      </a-form>
    </a-modal>

    <!-- 联系方式弹窗：完整信息 + 复制 -->
    <a-modal v-model:visible="contactVisible" title="联系方式" :footer="false">
      <div v-if="item" class="contact-box">
        <div class="contact-text">{{ item.contact }}</div>
        <a-button type="primary" long @click="copyContact">复制联系方式</a-button>
      </div>
    </a-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useBreakpoints } from '@vueuse/core'
import type { FormInstance } from '@arco-design/web-vue'
import { useItemStore } from '@/stores/item'
import { useUserStore } from '@/stores/user'
import { useToast } from '@/composables/useToast'
import { useConfirm } from '@/composables/useConfirm'
import {
  ITEM_CATEGORY_EMOJI,
  ITEM_CATEGORY_GRADIENT,
  itemTypeText,
  itemStatusMeta,
  maskContact,
  formatTimeAgo
} from '@/utils/item'
import { formatFullTime } from '@/utils/news'
import { isFeishuContainer } from '@/utils/feishu-auth'
import type { LostItem } from '@/types'

const route = useRoute()
const router = useRouter()
const itemStore = useItemStore()
const userStore = useUserStore()
const toast = useToast()
const { warningConfirm } = useConfirm()

const loading = ref(false)
const item = ref<LostItem | null>(null)

// 断点对齐飞书响应式规范：XS < 600px（避开 DefaultLayout 底部导航）
const { smaller } = useBreakpoints({ mobile: 600, pad: 1024 })
const isMobile = smaller('mobile')

const typeText = computed(() => (item.value ? itemTypeText(item.value.type) : '物品详情'))
const coverEmoji = computed(() =>
  item.value ? ITEM_CATEGORY_EMOJI[item.value.category] ?? '📦' : '📦'
)
const coverGradient = computed(() =>
  item.value ? ITEM_CATEGORY_GRADIENT[item.value.category] : '#f2f3f5'
)
const status = computed(() => (item.value ? itemStatusMeta(item.value) : { text: '', color: 'gray' }))
const itemTimeText = computed(() =>
  item.value ? formatFullTime(new Date(item.value.time).getTime()) : ''
)
const timeAgo = computed(() => (item.value ? formatTimeAgo(item.value.createdAt) : ''))
const maskedContact = computed(() =>
  item.value ? maskContact(item.value.contact) : ''
)
const publisherName = computed(() => {
  if (!item.value) return ''
  return item.value.publisherName ?? '未知用户'
})
const isPublisher = computed(
  () => item.value !== null && userStore.currentUserId === item.value.publisherId
)
const isResolved = computed(() => item.value?.status === 'resolved')

/* ---------------- 飞书一键私聊（AppLink） ---------------- */
/** 优先指定的企业内联系人，其次发布者本人；仅端内、且不是自己的物品 */
const feishuChatOpenId = computed(() => {
  if (!item.value) return ''
  return item.value.contactOpenId || item.value.publisherOpenId || ''
})
const canFeishuChat = computed(
  () => !isPublisher.value && !!feishuChatOpenId.value && isFeishuContainer()
)

function openFeishuChat(): void {
  // 官方 AppLink：在飞书内打开与该用户的单聊窗口
  window.location.href = `https://applink.feishu.cn/client/chat/open?openId=${encodeURIComponent(feishuChatOpenId.value)}`
}

async function loadDetail(id: string): Promise<void> {
  loading.value = true
  try {
    item.value = await itemStore.fetchDetail(id)
  } finally {
    loading.value = false
  }
}

watch(
  () => route.params.id,
  (id) => {
    void loadDetail(String(id))
  },
  { immediate: true }
)

function goBack(): void {
  router.push('/home')
}

/* ---------------- 登录校验 ---------------- */
function ensureLogin(): boolean {
  if (userStore.isLogin) return true
  toast.warning('请先登录后操作')
  router.push({ path: '/login', query: { redirect: route.fullPath } })
  return false
}

/* ---------------- 发布者：标记为已找回 ---------------- */
function onMarkResolved(): void {
  if (!item.value) return
  warningConfirm({
    title: '标记为已找回',
    content: `确定将「${item.value.title}」标记为已找回吗？`,
    okText: '确认标记',
    onOk: async () => {
      await itemStore.setStatus(item.value!.id, 'resolved')
    }
  })
}

/* ---------------- 认领（招领信息） ---------------- */
const claimVisible = ref(false)
const submitting = ref(false)
const claimFormRef = ref<FormInstance>()
const claimForm = reactive({ feature: '' })
const claimRules = {
  feature: [
    { required: true, message: '请描述物品特征以完成认领', trigger: 'blur' }
  ]
}

function onClaim(): void {
  if (!ensureLogin()) return
  claimForm.feature = ''
  claimVisible.value = true
}

async function confirmClaim(): Promise<void> {
  if (!item.value) return
  try {
    await claimFormRef.value?.validate()
  } catch {
    return
  }
  submitting.value = true
  try {
    const ok = await itemStore.setStatus(item.value.id, 'resolved')
    if (!ok) return
    claimVisible.value = false
  } finally {
    submitting.value = false
  }
}

/* ---------------- 我捡到了（寻物启事） ---------------- */
function onIFound(): void {
  if (!ensureLogin()) return
  toast.info('已记录，请通过联系方式联系失主')
  openContact()
}

/* ---------------- 联系方式 ---------------- */
const contactVisible = ref(false)

function openContact(): void {
  contactVisible.value = true
}

async function copyContact(): Promise<void> {
  if (!item.value) return
  const text = item.value.contact
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    // 低版本 / 非安全上下文回退
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    document.body.removeChild(textarea)
  }
  toast.success('已复制到剪贴板')
}
</script>

<style lang="less" scoped>
.item-detail-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 0 24px 110px;
  min-height: 100vh;
}

/* XS：底部导航 + 操作栏双层，正文预留更多空间 */
@media (max-width: 599px) {
  .item-detail-page {
    padding: 0 16px 200px;
  }
}

.item-detail-spin {
  display: block;
}

.detail-subtitle {
  color: @text-secondary;
}

/* 封面 */
.detail-cover {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  height: 200px;
  border-radius: @card-radius;
  overflow: hidden;
  margin-top: 8px;
}

.cover-emoji {
  font-size: 72px;
}

.cover-image {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* 正文 */
.detail-body {
  margin-top: 16px;
  padding: 20px;
  background: @card-bg;
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.status-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.detail-title {
  margin: 12px 0 16px;
  font-size: 22px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

.info-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 12px;
  padding: 12px 0;
  border-top: 1px solid var(--color-border-2);
  border-bottom: 1px solid var(--color-border-2);
}

.info-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.info-label {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.info-value {
  font-size: 14px;
  line-height: 22px;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.detail-desc {
  margin: 16px 0;
  font-size: 16px;
  line-height: 24px;
  color: @text-primary;
  white-space: pre-wrap;
}

.detail-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

.contact-link {
  color: @primary-color;
  cursor: pointer;

  &:hover {
    text-decoration: underline;
  }
}

/* 底部操作栏 */
.action-bar {
  position: fixed;
  left: 0;
  right: 0;
  bottom: 0;
  z-index: 90;
  display: flex;
  align-items: center;
  gap: 12px;
  max-width: 720px;
  margin: 0 auto;
  padding: 12px 16px calc(12px + env(safe-area-inset-bottom, 0px));
  background: @card-bg;
  border-top: 1px solid var(--lf-divider);
  box-shadow: @shadow-up;

  :deep(.arco-btn) {
    flex: 1;
  }

  /* 主操作 48，次操作 40 */
  :deep(.arco-btn-primary) {
    height: 48px;
    font-size: 16px;
  }

  :deep(.arco-btn-secondary),
  :deep(.arco-btn:not(.arco-btn-primary)) {
    height: 40px;
    font-size: 14px;
  }
}

.action-gap {
  margin-left: 0;
}

/* XS：操作栏位于底部导航（48 + safe）上方 */
.action-bar.with-tabbar {
  bottom: calc(48px + env(safe-area-inset-bottom, 0px));
}

/* 认领弹窗 */
.claim-tip {
  margin: 0 0 12px;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

/* 联系方式弹窗 */
.contact-box {
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding: 8px 0;
}

.contact-text {
  padding: 16px;
  background: var(--color-fill-1);
  border-radius: 8px;
  font-size: 16px;
  font-weight: 600;
  color: @text-primary;
  text-align: center;
  word-break: break-all;
}

/* XS：单列信息、16 内容边距、标题 20/30 */
@media (max-width: 599px) {
  .detail-body {
    padding: 16px;
  }

  .detail-title {
    font-size: 20px;
    line-height: 30px;
    font-weight: 500;
  }

  .info-grid {
    grid-template-columns: 1fr;
    gap: 8px;
  }

  .info-value {
    white-space: normal;
  }

  .claim-tip {
    font-size: 14px;
    line-height: 22px;
  }
}
</style>
