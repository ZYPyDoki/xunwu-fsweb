<!--
  src/views/detail/ItemDetail.vue
  职责：失物 / 招领物品详情 —— 封面（懒加载）、状态与有效期、敏感物品提示、
        分类/地点/时间/描述、自动匹配结果、认领闭环（申请 → 核验 → 归还归档）。
        敏感物品对访客隐藏关键特征 / 图片 / 联系方式，仅发布者与管理员可见隐藏特征。
  依赖 store：useItemStore、useClaimStore、useUserStore
  依赖工具：@/utils/item（状态 / 有效期 / 认领状态文案）、@/utils/news（formatFullTime）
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

        <!-- 封面区：有图展示图（懒加载），无图用分类 emoji 渐变占位 -->
        <div class="detail-cover" :style="{ background: coverGradient }">
          <img
            v-if="item.image"
            :src="item.image"
            class="cover-image"
            alt="物品图片"
            loading="lazy"
            decoding="async"
          />
          <template v-else>
            <span class="cover-emoji">{{ coverEmoji }}</span>
            <span v-if="item.sensitive" class="cover-hint">敏感物品 · 图片仅核验通过后可见</span>
          </template>
        </div>

        <div class="detail-body">
          <div class="status-row">
            <a-tag :color="status.color" size="large">{{ status.text }}</a-tag>
            <a-tag v-if="item.pinned" color="red" size="small">置顶</a-tag>
            <a-tag v-if="item.sensitive" color="orangered" size="small">敏感物品</a-tag>
            <a-tag v-if="expireHint" color="gold" size="small">{{ expireHint }}</a-tag>
          </div>

          <h1 class="detail-title">{{ item.title }}</h1>

          <a-alert v-if="item.sensitive" type="warning" class="sensitive-alert">
            关键特征已隐藏。申请认领需回答隐藏特征，由发布者核验通过后才可见图片与联系方式，防止冒领。
          </a-alert>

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

          <div v-if="canManage && item.secret" class="secret-box">
            <span class="secret-label">隐藏特征（仅你与管理员可见，用于核验）</span>
            <span class="secret-value">{{ item.secret }}</span>
          </div>

          <div class="detail-meta">
            <span>发布者：{{ publisherName }}</span>
            <span>{{ timeAgo }}发布</span>
            <span v-if="item.contact">
              联系方式：
              <a class="contact-link" @click="openContact">{{ maskedContact }}</a>
            </span>
          </div>
        </div>

        <!-- 自动匹配结果 -->
        <section v-if="matches.length" class="panel">
          <h2 class="panel-title">可能匹配（{{ matches.length }}）</h2>
          <div
            v-for="entry in matches"
            :key="entry.matchId"
            class="match-row"
            @click="goItem(entry.item.id)"
          >
            <div class="match-main">
              <span class="match-title">{{ entry.item.title }}</span>
              <span class="match-meta">
                {{ entry.item.type === 'lost' ? '寻物启事' : '招领信息' }} ·
                {{ entry.item.location }} · 匹配度 {{ entry.score }}%
                <template v-if="entry.sources?.length">
                  · 命中来源：{{ entry.sources.map(matchSourceText).join(' + ') }}
                </template>
              </span>
              <span class="match-reasons">{{ entry.reasons.join(' · ') }}</span>
            </div>
            <IconRight class="match-arrow" />
          </div>
        </section>

        <!-- 我的认领申请（申请人视角） -->
        <section v-if="myClaim" class="panel">
          <h2 class="panel-title">{{ claimCopy.myPanelTitle }}</h2>
          <div class="claim-row">
            <a-tag :color="claimStatusMeta(myClaim.status).color">
              {{ claimStatusMeta(myClaim.status).text }}
            </a-tag>
            <span class="claim-text">{{ myClaim.evidence }}</span>
            <a-button
              v-if="myClaim.status === 'pending'"
              size="small"
              @click="onCancelClaim"
            >
              撤回
            </a-button>
          </div>
          <p v-if="myClaim.reviewNote" class="claim-note">核验备注：{{ myClaim.reviewNote }}</p>
        </section>

        <!-- 认领申请列表（发布者 / 管理员核验） -->
        <section v-if="canManage && claims.length" class="panel">
          <h2 class="panel-title">{{ claimCopy.claimsTitle }}（{{ claims.length }}）</h2>
          <div v-for="claim in claims" :key="claim.id" class="claim-item">
            <div class="claim-head">
              <span class="claim-user">{{ claim.claimantName || '用户' }}</span>
              <a-tag :color="claimStatusMeta(claim.status).color" size="small">
                {{ claimStatusMeta(claim.status).text }}
              </a-tag>
              <span class="claim-time">{{ formatTimeAgo(claim.createdAt) }}</span>
            </div>
            <p class="claim-text">特征描述：{{ claim.evidence }}</p>
            <p v-if="claim.secretAnswer" class="claim-text claim-secret">
              {{ claimCopy.secretAnswerLabel }}：{{ claim.secretAnswer }}
            </p>
            <p v-if="claim.reviewNote" class="claim-note">备注：{{ claim.reviewNote }}</p>
            <div v-if="claim.status === 'pending'" class="claim-actions">
              <a-button type="primary" size="small" @click="onReview(claim.id, 'approve')">
                通过核验
              </a-button>
              <a-button status="danger" size="small" @click="onReview(claim.id, 'reject')">
                拒绝
              </a-button>
            </div>
            <div v-else-if="claim.status === 'approved'" class="claim-actions">
              <a-button type="primary" size="small" @click="onReturn(claim.id)">
                确认归还并归档
              </a-button>
            </div>
          </div>
        </section>
      </article>

      <a-empty
        v-else-if="!loading"
        description="物品不存在、已下架或已归档"
        class="detail-empty"
      >
        <a-button type="primary" @click="goBack">返回首页</a-button>
      </a-empty>
    </a-spin>

    <!-- 底部固定操作栏（移动端避开全局底部导航） -->
    <div v-if="item" class="action-bar" :class="{ 'with-tabbar': isMobile }">
      <template v-if="canManage">
        <a-button v-if="item.status === 'active'" long status="warning" @click="onOffline">
          下架
        </a-button>
        <a-button v-else-if="item.status === 'offline'" long type="primary" @click="onRelist">
          重新上架
        </a-button>
        <template v-else-if="item.status === 'resolved' && approvedClaim">
          <a-button type="primary" long @click="onReturn(approvedClaim.id)">
            确认归还并归档
          </a-button>
          <a-button long @click="onRelist">取消认领并重新上架</a-button>
        </template>
        <a-button v-else long disabled>
          {{ item.status === 'archived' ? '已归还归档' : '已认领待归还' }}
        </a-button>
      </template>

      <template v-else>
        <a-button v-if="canFeishuChat" type="primary" long @click="openFeishuChat">
          飞书联系 TA
        </a-button>
        <a-button
          :type="canFeishuChat ? 'secondary' : 'primary'"
          long
          :disabled="item.status !== 'active' || !!myClaim"
          @click="onApply"
        >
          {{ applyButtonText }}
        </a-button>
        <a-button v-if="item.contact" long class="action-gap" @click="openContact">
          联系TA
        </a-button>
      </template>
    </div>

    <!-- 认领申请弹窗：特征描述 + 敏感物品隐藏特征回答 -->
    <a-modal
      v-model:visible="claimVisible"
      :title="claimCopy.modalTitle"
      :ok-text="claimCopy.okText"
      cancel-text="取消"
      :ok-button-props="{ disabled: submitting }"
      @ok="submitClaim"
    >
      <p class="claim-tip">{{ claimCopy.tip }}</p>
      <a-form ref="claimFormRef" :model="claimForm" :rules="claimRules" layout="vertical">
        <a-form-item field="evidence" :label="claimCopy.evidenceLabel" required>
          <a-textarea
            v-model="claimForm.evidence"
            :placeholder="claimCopy.evidencePlaceholder"
            :max-length="300"
            show-word-limit
            :auto-size="{ minRows: 3, maxRows: 5 }"
          />
        </a-form-item>
        <a-form-item
          v-if="item?.sensitive"
          field="secretAnswer"
          :label="claimCopy.secretLabel"
          required
        >
          <a-textarea
            v-model="claimForm.secretAnswer"
            :placeholder="claimCopy.secretPlaceholder"
            :max-length="200"
            :auto-size="{ minRows: 2, maxRows: 4 }"
          />
          <template #extra>{{ claimCopy.secretExtra }}</template>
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
import { IconRight } from '@arco-design/web-vue/es/icon'
import { useItemStore } from '@/stores/item'
import { useClaimStore } from '@/stores/claim'
import { useUserStore } from '@/stores/user'
import { useToast } from '@/composables/useToast'
import { useConfirm } from '@/composables/useConfirm'
import { http } from '@/api/http'
import {
  ITEM_CATEGORY_EMOJI,
  ITEM_CATEGORY_GRADIENT,
  itemTypeText,
  itemStatusMeta,
  claimStatusMeta,
  expireText,
  maskContact,
  formatTimeAgo
} from '@/utils/item'
import { formatFullTime } from '@/utils/news'
import { isFeishuContainer } from '@/utils/feishu-auth'
import type { Claim, LostItem, MatchCandidate, MatchSource } from '@/types'

const route = useRoute()
const router = useRouter()
const itemStore = useItemStore()
const claimStore = useClaimStore()
const userStore = useUserStore()
const toast = useToast()
const { warningConfirm } = useConfirm()

const loading = ref(false)
const item = ref<LostItem | null>(null)
const matches = ref<MatchCandidate[]>([])
const claims = ref<Claim[]>([])
const myClaim = ref<Claim | null>(null)

/** 匹配命中来源标注：语义匹配 / 向量匹配 / 两者同时命中 */
const MATCH_SOURCE_TEXT: Record<MatchSource, string> = {
  legacy: '旧版规则',
  semantic: '语义匹配',
  vector: '向量匹配'
}
function matchSourceText(source: MatchSource): string {
  return MATCH_SOURCE_TEXT[source] ?? source
}

// 断点对齐飞书响应式规范：XS < 600px（避开 DefaultLayout 底部导航）
const { smaller } = useBreakpoints({ mobile: 600, pad: 1024 })
const isMobile = smaller('mobile')

const typeText = computed(() => (item.value ? itemTypeText(item.value.type) : '物品详情'))
const isLostItem = computed(() => item.value?.type === 'lost')

/** 寻物启事（捡到者提交线索）与招领信息（失主申请认领）的文案区分 */
const claimCopy = computed(() => {
  if (isLostItem.value) {
    return {
      modalTitle: '我捡到了',
      okText: '提交线索',
      tip: '请描述你捡到物品的特征，发布者核对后会与你联系确认归还。',
      evidenceLabel: '物品特征',
      evidencePlaceholder: '如：物品外观、特殊标记、捡到时的情形',
      secretLabel: '物品上的特殊标记',
      secretPlaceholder: '如：挂件、贴纸、划痕位置（物品上能看到的细节）',
      secretExtra: '发布者据此确认你确实拿着这件物品',
      claimsTitle: '捡到线索',
      secretAnswerLabel: '特殊标记回答',
      myPanelTitle: '我的线索'
    }
  }
  return {
    modalTitle: '申请认领',
    okText: '提交申请',
    tip: '请描述该物品的特征（颜色、品牌、贴纸等）。发布者核验通过后才算认领成功，防止冒领。',
    evidenceLabel: '物品特征',
    evidencePlaceholder: '如：杯身上有一张熊猫贴纸，杯底有划痕',
    secretLabel: '隐藏特征',
    secretPlaceholder: '请填写只有物主知道的信息，如证件尾号、钱包内物品',
    secretExtra: '仅发布者与管理员可见，用于核验',
    claimsTitle: '认领申请',
    secretAnswerLabel: '隐藏特征回答',
    myPanelTitle: '我的认领申请'
  }
})
const coverEmoji = computed(() =>
  item.value ? ITEM_CATEGORY_EMOJI[item.value.category] ?? '📦' : '📦'
)
const coverGradient = computed(() =>
  item.value ? ITEM_CATEGORY_GRADIENT[item.value.category] : '#f2f3f5'
)
const status = computed(() =>
  item.value ? itemStatusMeta(item.value) : { text: '', color: 'gray' }
)
const expireHint = computed(() => (item.value ? expireText(item.value) : ''))
const itemTimeText = computed(() =>
  item.value ? formatFullTime(new Date(item.value.time).getTime()) : ''
)
const timeAgo = computed(() => (item.value ? formatTimeAgo(item.value.createdAt) : ''))
const maskedContact = computed(() => (item.value ? maskContact(item.value.contact) : ''))
const publisherName = computed(() => item.value?.publisherName ?? '未知用户')

const isPublisher = computed(
  () => item.value !== null && userStore.currentUserId === item.value.publisherId
)
/** 发布者与管理员可核验认领、查看隐藏特征 */
const canManage = computed(() => isPublisher.value || userStore.isAdmin)
const approvedClaim = computed(() => claims.value.find((c) => c.status === 'approved') ?? null)

const applyButtonText = computed(() => {
  if (!item.value) return '申请认领'
  if (item.value.status === 'resolved') return '已认领'
  if (item.value.status === 'archived') return '已归还归档'
  if (item.value.status === 'offline') return '已下架'
  if (myClaim.value) return '已提交申请'
  return item.value.type === 'found' ? '这是我的物品' : '我捡到了'
})

/* ---------------- 飞书一键私聊（AppLink） ---------------- */
/** 优先指定的企业内联系人，其次发布者本人；敏感物品核验通过后才下发 openId */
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

/* ---------------- 数据加载 ---------------- */

async function loadDetail(id: string): Promise<void> {
  loading.value = true
  matches.value = []
  claims.value = []
  myClaim.value = null
  try {
    const detail = await itemStore.fetchDetail(id)
    item.value = detail
    if (!detail) return

    if (detail.status === 'active' && userStore.isLogin) {
      try {
        const result = await http.get<{ matches: MatchCandidate[] }>(
          `/items/${id}/matches`,
          undefined,
          { silent: true }
        )
        matches.value = result.matches
      } catch {
        matches.value = []
      }
    }

    if (canManage.value) {
      const result = await claimStore.fetchForItem(id)
      claims.value = result.claims
    } else if (userStore.isLogin) {
      const mine = await claimStore.fetchMine()
      myClaim.value = mine.find((c) => c.itemId === id && c.status !== 'cancelled') ?? null
    }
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

function goItem(id: string): void {
  router.push(`/item/${id}`)
}

/* ---------------- 登录校验 ---------------- */
function ensureLogin(): boolean {
  if (userStore.isLogin) return true
  toast.warning('请先登录后操作')
  router.push({ path: '/login', query: { redirect: route.fullPath } })
  return false
}

/* ---------------- 发布者：下架 / 重新上架 ---------------- */

function onOffline(): void {
  if (!item.value) return
  warningConfirm({
    title: '下架物品',
    content: `确定下架「${item.value.title}」吗？下架后他人不可见，可随时重新上架。`,
    okText: '确认下架',
    onOk: async () => {
      const ok = await itemStore.setStatus(item.value!.id, 'offline')
      if (ok) await loadDetail(item.value!.id)
    }
  })
}

function onRelist(): void {
  if (!item.value) return
  const resolved = item.value.status === 'resolved'
  warningConfirm({
    title: resolved ? '取消认领并重新上架' : '重新上架',
    content: resolved
      ? '将撤销已通过的认领，物品重新上架并重置有效期，确定吗？'
      : '重新上架将重置有效期，并撤销进行中的认领申请。',
    okText: resolved ? '取消认领并上架' : '确认上架',
    onOk: async () => {
      const ok = await itemStore.setStatus(item.value!.id, 'active')
      if (ok) await loadDetail(item.value!.id)
    }
  })
}

/* ---------------- 认领申请 ---------------- */

const claimVisible = ref(false)
const submitting = ref(false)
const claimFormRef = ref<FormInstance>()
const claimForm = reactive({ evidence: '', secretAnswer: '' })
const claimRules = computed(() => ({
  evidence: [
    { required: true, message: '请描述物品特征（至少 4 个字）' },
    { minLength: 4, message: '特征描述至少 4 个字' }
  ],
  secretAnswer: [
    {
      required: true,
      message: isLostItem.value ? '请填写物品上的特殊标记' : '请填写隐藏特征以便核验'
    },
    { minLength: 2, message: '至少填写 2 个字' }
  ]
}))

function onApply(): void {
  if (!ensureLogin() || !item.value) return
  if (item.value.status !== 'active') return
  claimForm.evidence = ''
  claimForm.secretAnswer = ''
  claimVisible.value = true
}

async function submitClaim(): Promise<void> {
  if (!item.value) return
  try {
    await claimFormRef.value?.validate()
  } catch {
    return
  }
  submitting.value = true
  try {
    const created = await claimStore.apply(
      item.value.id,
      claimForm.evidence.trim(),
      claimForm.secretAnswer.trim()
    )
    if (!created) return
    claimVisible.value = false
    await loadDetail(item.value.id)
  } finally {
    submitting.value = false
  }
}

async function onCancelClaim(): Promise<void> {
  if (!myClaim.value || !item.value) return
  const ok = await claimStore.cancel(myClaim.value.id)
  if (ok) await loadDetail(item.value.id)
}

/* ---------------- 核验与归还 ---------------- */

function onReview(claimId: string, action: 'approve' | 'reject'): void {
  if (!item.value) return
  warningConfirm({
    title: action === 'approve' ? '通过核验' : '拒绝申请',
    content:
      action === 'approve'
        ? `通过后物品将锁定为「${isLostItem.value ? '已找回' : '已认领'}」，其他申请自动拒绝。请确认特征无误。`
        : '拒绝后对方会收到通知，可填写备注说明原因。',
    okText: action === 'approve' ? '确认通过' : '确认拒绝',
    onOk: async () => {
      const ok = await claimStore.review(claimId, action)
      if (ok) await loadDetail(item.value!.id)
    }
  })
}

function onReturn(claimId: string): void {
  if (!item.value) return
  warningConfirm({
    title: '确认归还并归档',
    content: '确认物品已交还失主？确认后物品归档，流程结束。',
    okText: '确认归还',
    onOk: async () => {
      const ok = await claimStore.confirmReturn(claimId)
      if (ok) await loadDetail(item.value!.id)
    }
  })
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
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  height: 200px;
  border-radius: @card-radius;
  overflow: hidden;
  margin-top: 8px;
}

.cover-emoji {
  font-size: 72px;
}

.cover-hint {
  font-size: 12px;
  line-height: 20px;
  color: @text-secondary;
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
  flex-wrap: wrap;
  gap: 8px;
}

.detail-title {
  margin: 12px 0 16px;
  font-size: 22px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

.sensitive-alert {
  margin-bottom: 12px;
  border-radius: 8px;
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

/* 隐藏特征（发布者 / 管理员） */
.secret-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-bottom: 16px;
  padding: 12px;
  background: var(--color-fill-1);
  border-radius: 8px;
}

.secret-label {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.secret-value {
  font-size: 14px;
  line-height: 22px;
  color: @text-primary;
  word-break: break-all;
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

/* 面板：匹配 / 认领 */
.panel {
  margin-top: 16px;
  padding: 16px 20px;
  background: @card-bg;
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.panel-title {
  margin: 0 0 12px;
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  color: @text-primary;
}

.match-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 0;
  border-top: 1px solid var(--color-border-2);
  cursor: pointer;

  &:first-of-type {
    border-top: none;
  }
}

.match-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.match-title {
  font-size: 14px;
  line-height: 22px;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.match-meta,
.match-reasons {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.match-arrow {
  flex-shrink: 0;
  color: @text-tertiary;
}

.claim-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.claim-item {
  padding: 12px 0;
  border-top: 1px solid var(--color-border-2);

  &:first-of-type {
    border-top: none;
    padding-top: 0;
  }
}

.claim-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.claim-user {
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
  color: @text-primary;
}

.claim-time {
  margin-left: auto;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.claim-text {
  margin: 4px 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
  word-break: break-all;
}

.claim-secret {
  color: @text-primary;
}

.claim-note {
  margin: 4px 0 0;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.claim-actions {
  display: flex;
  gap: 8px;
  margin-top: 8px;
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

  .panel {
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
