<!--
  src/views/notify/index.vue
  职责：消息中心 —— 站内通知、我的订阅、我的认领申请。
        通知只来自命中匹配 / 认领进展 / 超期下架，不做全量提醒；
        订阅决定「新物品是否提醒我」，命中才推。
  依赖 store：useNotifyStore（通知 + 订阅）、useClaimStore（我的认领）
  注册：在 src/router/index.ts 注册 { path: '/messages', name: 'messages', meta: { requireAuth: true } }。
-->
<template>
  <div class="messages-page">
    <a-page-header title="消息中心" @back="goBack">
      <template #subtitle>
        <span class="page-subtitle">只提醒命中匹配与认领进展，不打扰</span>
      </template>
      <template #extra>
        <a-button
          v-if="activeTab === 'notice' && notifyStore.unread > 0"
          size="small"
          @click="onMarkAll"
        >
          全部已读
        </a-button>
      </template>
    </a-page-header>

    <a-tabs v-model:active-key="activeTab" class="messages-tabs">
      <!-- 通知 -->
      <a-tab-pane key="notice">
        <template #title>通知{{ notifyStore.unread ? `（${notifyStore.unread}）` : '' }}</template>
        <a-empty
          v-if="!notifyStore.notifications.length"
          description="暂无通知，只有命中匹配或认领进展时才会提醒"
        />
        <div
          v-for="notice in notifyStore.notifications"
          :key="notice.id"
          class="row"
          :class="{ unread: !notice.read }"
          @click="openNotice(notice)"
        >
          <div class="row-main">
            <span class="row-title">{{ notice.title }}</span>
            <span v-if="notice.content" class="row-content">{{ notice.content }}</span>
            <span class="row-time">{{ formatTimeAgo(notice.createdAt) }}</span>
          </div>
          <a-tag :color="typeColor(notice.type)" size="small">{{ typeText(notice.type) }}</a-tag>
        </div>
      </a-tab-pane>

      <!-- 订阅 -->
      <a-tab-pane key="sub" title="我的订阅">
        <a-form :model="subForm" layout="vertical" class="sub-form">
          <a-form-item label="想收到的类型">
            <a-radio-group v-model="subForm.type">
              <a-radio value="all">全部</a-radio>
              <a-radio value="found">招领信息</a-radio>
              <a-radio value="lost">寻物启事</a-radio>
            </a-radio-group>
          </a-form-item>
          <a-form-item label="分类">
            <a-select v-model="subForm.category" :options="categoryOptions" />
          </a-form-item>
          <a-form-item label="关键词">
            <a-input
              v-model="subForm.keyword"
              placeholder="如：耳机、保温杯（可留空）"
              :max-length="30"
              allow-clear
            />
          </a-form-item>
          <a-form-item label="地点">
            <a-input
              v-model="subForm.location"
              placeholder="如：三教、图书馆（可留空）"
              :max-length="30"
              allow-clear
            />
          </a-form-item>
          <a-button type="primary" long @click="onAddSubscription">添加订阅</a-button>
        </a-form>

        <div class="sub-list">
          <a-empty
            v-if="!notifyStore.subscriptions.length"
            description="还没有订阅，添加后命中才会提醒你"
          />
          <div v-for="sub in notifyStore.subscriptions" :key="sub.id" class="row">
            <div class="row-main">
              <span class="row-title">{{ describe(sub) }}</span>
              <span class="row-time">{{ sub.enabled ? '已启用' : '已暂停' }}</span>
            </div>
            <a-switch :model-value="sub.enabled" @change="(value) => onToggle(sub.id, value)" />
            <a-button size="small" status="danger" @click="onRemove(sub.id)">删除</a-button>
          </div>
        </div>
        <p class="tip">
          只有新物品命中订阅条件时才会通知；免打扰时段内不推送合并卡片，登录后可随时查看。
        </p>
      </a-tab-pane>

      <!-- 我的认领 -->
      <a-tab-pane key="claim" title="我的认领">
        <a-empty v-if="!claimStore.mine.length" description="暂无认领申请" />
        <div
          v-for="claim in claimStore.mine"
          :key="claim.id"
          class="row"
          @click="goItem(claim.itemId)"
        >
          <div class="row-main">
            <span class="row-title">{{ claim.itemTitle || '物品' }}</span>
            <span class="row-content">{{ claim.evidence }}</span>
            <span class="row-time">{{ formatTimeAgo(claim.createdAt) }}</span>
          </div>
          <a-tag :color="claimStatusMeta(claim.status).color" size="small">
            {{ claimStatusMeta(claim.status).text }}
          </a-tag>
        </div>
      </a-tab-pane>
    </a-tabs>
  </div>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useNotifyStore } from '@/stores/notify'
import { useClaimStore } from '@/stores/claim'
import { ITEM_CATEGORIES, claimStatusMeta, formatTimeAgo } from '@/utils/item'
import type { ItemCategory, ItemType, Notification, NotificationType, Subscription } from '@/types'

const router = useRouter()
const notifyStore = useNotifyStore()
const claimStore = useClaimStore()

const activeTab = ref('notice')

const subForm = reactive({
  type: 'all' as 'all' | ItemType,
  category: 'all' as 'all' | ItemCategory,
  keyword: '',
  location: ''
})

const categoryOptions = [
  { label: '全部分类', value: 'all' },
  ...ITEM_CATEGORIES.map((item) => ({ label: item, value: item }))
]

onMounted(async () => {
  await Promise.all([
    notifyStore.fetchNotifications(),
    notifyStore.fetchSubscriptions(),
    claimStore.fetchMine()
  ])
})

function goBack(): void {
  router.push('/home')
}

function goItem(id: string): void {
  router.push(`/item/${id}`)
}

function typeText(type: NotificationType): string {
  const map: Record<NotificationType, string> = {
    match: '匹配',
    claim: '新申请',
    verify: '核验',
    return: '归还',
    expire: '超期'
  }
  return map[type] ?? '通知'
}

function typeColor(type: NotificationType): string {
  const map: Record<NotificationType, string> = {
    match: 'arcoblue',
    claim: 'orange',
    verify: 'green',
    return: 'green',
    expire: 'gray'
  }
  return map[type] ?? 'gray'
}

async function openNotice(notice: Notification): Promise<void> {
  if (!notice.read) await notifyStore.markRead(notice.id)
  if (notice.itemId) goItem(notice.itemId)
}

async function onMarkAll(): Promise<void> {
  await notifyStore.markAllRead()
}

function describe(sub: Subscription): string {
  const typeText2 = sub.type === 'all' ? '全部类型' : sub.type === 'lost' ? '寻物启事' : '招领信息'
  const parts = [typeText2, sub.category === 'all' ? '全部分类' : sub.category]
  if (sub.keyword) parts.push(`关键词「${sub.keyword}」`)
  if (sub.location) parts.push(`地点「${sub.location}」`)
  return parts.join(' · ')
}

async function onAddSubscription(): Promise<void> {
  const ok = await notifyStore.addSubscription({
    type: subForm.type,
    category: subForm.category,
    keyword: subForm.keyword.trim(),
    location: subForm.location.trim()
  })
  if (ok) {
    subForm.keyword = ''
    subForm.location = ''
  }
}

async function onToggle(id: string, value: string | number | boolean): Promise<void> {
  await notifyStore.toggleSubscription(id, Boolean(value))
}

async function onRemove(id: string): Promise<void> {
  await notifyStore.removeSubscription(id)
}
</script>

<style lang="less" scoped>
.messages-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 0 24px 96px;
  min-height: 100vh;
}

.page-subtitle {
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

.messages-tabs {
  margin-top: 8px;
  padding: 8px 20px 20px;
  background: @card-bg;
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 0;
  border-top: 1px solid var(--color-border-2);
  cursor: pointer;

  &:first-of-type {
    border-top: none;
  }

  &.unread .row-title::before {
    content: '';
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-right: 6px;
    border-radius: 50%;
    background: @primary-color;
    vertical-align: middle;
  }
}

.row-main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.row-title {
  font-size: 14px;
  line-height: 22px;
  font-weight: 500;
  color: @text-primary;
}

.row-content {
  font-size: 13px;
  line-height: 20px;
  color: @text-secondary;
  word-break: break-all;
}

.row-time {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.sub-form {
  padding-bottom: 16px;
  border-bottom: 1px solid var(--color-border-2);

  :deep(.arco-form-item) {
    margin-bottom: 16px;
  }
}

.sub-list {
  margin-top: 8px;
}

.tip {
  margin: 12px 0 0;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

@media (max-width: 599px) {
  .messages-page {
    padding: 0 16px 120px;
  }

  .messages-tabs {
    padding: 8px 16px 16px;
  }
}
</style>
