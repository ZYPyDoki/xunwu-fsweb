<!--
  src/views/profile/index.vue
  职责：个人中心页（前台「我的」Tab 落点）—— 用户信息卡、我的发布统计、
        外观设置（壁纸背景）、飞书通知设置（开关 + Webhook + 测试）、
        后台管理入口（管理员）与退出登录。路由 meta.requireAuth，未登录由守卫拦截。
  依赖 store：userStore、itemStore、forumStore、backgroundStore
  依赖组件：Arco a-card / a-grid / a-statistic / a-switch / a-input / a-button /
            a-tag / a-avatar / a-alert / a-divider；图标 es/icon
  依赖工具：@/composables/useAuth、@/composables/useToast、@/utils/feishu
  注册：在 src/router/index.ts 注册为 DefaultLayout 子路由 { path: 'profile', meta:{requireAuth:true} }。
-->
<template>
  <div class="profile-page">
    <header class="profile-header">
      <h1 class="page-title">我的</h1>
    </header>

    <!-- 用户信息卡 -->
    <a-card :bordered="false" class="user-card">
      <div class="user-info">
        <a-avatar :size="64" :style="{ backgroundColor: avatarColor, fontSize: '24px' }">
          {{ avatarText }}
        </a-avatar>
        <div class="user-meta">
          <div class="user-name-row">
            <span class="user-name">{{ user?.nickname }}</span>
            <a-tag :color="user?.role === 'admin' ? 'red' : 'arcoblue'" size="small">
              {{ user?.role === 'admin' ? '管理员' : '学生' }}
            </a-tag>
          </div>
          <div class="user-sub">学号：{{ user?.studentId }}</div>
          <div class="user-sub">{{ user?.college }} · {{ user?.className }}</div>
        </div>
      </div>
    </a-card>

    <!-- 发布统计 -->
    <a-grid :cols="3" :col-gap="12" class="stat-grid">
      <a-grid-item>
        <a-card :bordered="false" class="stat-card">
          <a-statistic :value="itemCount" title="我的物品" />
        </a-card>
      </a-grid-item>
      <a-grid-item>
        <a-card :bordered="false" class="stat-card">
          <a-statistic :value="postCount" title="我的帖子" />
        </a-card>
      </a-grid-item>
      <a-grid-item>
        <a-card :bordered="false" class="stat-card">
          <a-statistic :value="replyCount" title="我的回复" />
        </a-card>
      </a-grid-item>
    </a-grid>

    <!-- 外观设置 -->
    <a-card :bordered="false" class="setting-card" title="外观设置">
      <div class="setting-row">
        <div class="setting-label">
          <IconBgColors class="setting-icon" />
          <div>
            <div class="setting-title">壁纸背景</div>
            <div class="setting-desc">开启后每 6 秒自动换一张必应每日壁纸，也可手动换一张</div>
          </div>
        </div>
        <div class="setting-actions">
          <a-button
            v-if="backgroundStore.enabled"
            size="mini"
            class="change-bg-btn"
            @click="backgroundStore.next()"
          >
            换一张
          </a-button>
          <a-switch
            :model-value="backgroundStore.enabled"
            @change="(v) => (backgroundStore.enabled = Boolean(v))"
          />
        </div>
      </div>
    </a-card>

    <!-- 个人飞书私聊提醒开关（所有用户） -->
    <a-card :bordered="false" class="setting-card" title="飞书私聊提醒">
      <div class="setting-row">
        <div class="setting-label">
          <IconNotification class="setting-icon" />
          <div>
            <div class="setting-title">接收飞书私聊提醒</div>
            <div class="setting-desc">
              匹配命中、认领申请、核验结果、归还归档与超期下架会通过应用机器人私聊发给你本人，
              不会发到群里；关闭后仍可在消息中心查看
            </div>
          </div>
        </div>
        <a-switch
          :model-value="user?.notifyFeishu !== false"
          :loading="notifySaving"
          @change="onToggleNotify"
        />
      </div>
    </a-card>

    <!-- 飞书机器人全局设置（仅管理员） -->
    <a-card
      v-if="userStore.isAdmin"
      :bordered="false"
      class="setting-card"
      title="飞书机器人通知（管理员）"
    >
      <a-alert type="info" class="feishu-alert">
        使用应用机器人私聊推送：在飞书开发者后台为应用开启「机器人」能力，申请
        「以应用的身份发消息（im:message:send_as_bot）」权限并发布版本，确保应用可用范围
        覆盖全体师生。命中匹配 / 认领进展 / 超期下架等个人事件会按用户合并成一张卡片，
        只私聊发给当事人本人；免打扰时段不推，用户可在上方自行关闭。
      </a-alert>
      <a-alert v-if="!feishu.appReady" type="warning" class="feishu-alert">
        服务端未配置 FEISHU_APP_ID / FEISHU_APP_SECRET，独立机器人通知暂不可用。
      </a-alert>
      <div class="setting-row feishu-enable-row">
        <div class="setting-label">
          <IconNotification class="setting-icon" />
          <div class="setting-title">开启飞书私聊通知</div>
        </div>
        <a-switch v-model="feishu.enabled" />
      </div>
      <div class="feishu-actions">
        <a-button type="primary" @click="saveFeishu">保存设置</a-button>
        <a-button :loading="testing" @click="sendTest">给我发测试消息</a-button>
      </div>

      <a-divider />

      <!-- 闭环与推送策略 -->
      <a-form :model="policy" layout="vertical" class="policy-form">
        <a-form-item label="物品有效期（天）：超期自动下架">
          <a-input-number v-model="policy.expireDays" :min="1" :max="365" />
        </a-form-item>
        <a-form-item label="匹配阈值（30-100）：越高越准、越少打扰">
          <a-input-number v-model="policy.matchThreshold" :min="30" :max="100" />
        </a-form-item>
        <a-form-item label="合并推送间隔（分钟）：同一用户多条提醒合成一张卡片">
          <a-input-number v-model="policy.digestIntervalMin" :min="5" :max="1440" />
        </a-form-item>
        <a-form-item label="免打扰时段（HH:mm）">
          <a-space>
            <a-input v-model="policy.dndStart" placeholder="22:00" style="width: 96px" />
            <span>至</span>
            <a-input v-model="policy.dndEnd" placeholder="08:00" style="width: 96px" />
          </a-space>
        </a-form-item>
        <a-form-item label="合并卡片推送">
          <a-switch v-model="policy.digest" />
        </a-form-item>
        <a-button type="primary" @click="savePolicy">保存闭环与推送策略</a-button>
      </a-form>
    </a-card>

    <!-- 账号操作 -->
    <a-card :bordered="false" class="setting-card">
      <a-button long class="account-btn" @click="router.push('/messages')">
        <template #icon><IconNotification /></template>
        消息中心{{ notifyStore.unread ? `（${notifyStore.unread} 条未读）` : '' }}
      </a-button>
      <a-button
        v-if="userStore.isAdmin"
        long
        class="account-btn"
        @click="router.push('/admin/dashboard')"
      >
        <template #icon><IconDashboard /></template>
        进入后台管理
      </a-button>
      <a-button long status="danger" @click="logout">
        <template #icon><IconExport /></template>
        退出登录
      </a-button>
    </a-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  IconNotification,
  IconDashboard,
  IconExport,
  IconBgColors
} from '@arco-design/web-vue/es/icon'
import { useUserStore } from '@/stores/user'
import { useNotifyStore } from '@/stores/notify'
import { useBackgroundStore } from '@/stores/background'
import { useAuth } from '@/composables/useAuth'
import { useToast } from '@/composables/useToast'
import { http } from '@/api/http'
import {
  loadFeishuSetting,
  saveFeishuSetting,
  sendFeishuTest,
  type FeishuSetting
} from '@/utils/feishu'

const router = useRouter()
const userStore = useUserStore()
const notifyStore = useNotifyStore()
const backgroundStore = useBackgroundStore()
const { logout } = useAuth()
const toast = useToast()

const user = computed(() => userStore.currentUser)

/* 头像：昵称首字 + 按 ID 哈希取色 */
const avatarText = computed(() => (user.value?.nickname ?? '客').slice(0, 1))
const AVATAR_COLORS = ['#1456F0', '#0FC6C2', '#F7BA1E', '#F53F3F', '#722ED1', '#00B42A']
const avatarColor = computed(() => {
  const id = user.value?.id ?? ''
  let hash = 0
  for (let i = 0; i < id.length; i += 1) hash = (hash * 31 + id.charCodeAt(i)) >>> 0
  return AVATAR_COLORS[hash % AVATAR_COLORS.length]
})

/* 发布统计：由服务端聚合，避免只统计当前页数据 */
const itemCount = computed(() => userStore.myStats.itemCount)
const postCount = computed(() => userStore.myStats.postCount)
const replyCount = computed(() => userStore.myStats.replyCount)

/* 个人飞书私聊提醒开关（所有用户） */
const notifySaving = ref(false)

async function onToggleNotify(value: string | number | boolean): Promise<void> {
  notifySaving.value = true
  try {
    await userStore.setNotifyFeishu(Boolean(value))
  } finally {
    notifySaving.value = false
  }
}

/* 飞书机器人设置（仅管理员） */
const feishu = reactive<FeishuSetting>({ enabled: false, appReady: false })
const testing = ref(false)

/* 闭环与推送策略（仅管理员） */
const policy = reactive({
  expireDays: 30,
  matchThreshold: 65,
  digest: true,
  digestIntervalMin: 60,
  dndStart: '22:00',
  dndEnd: '08:00'
})

onMounted(async () => {
  void userStore.fetchMyStats()
  void notifyStore.refreshUnread()
  if (userStore.isAdmin) {
    Object.assign(feishu, await loadFeishuSetting())
    try {
      const settings = await http.get<typeof policy>('/policy/settings')
      Object.assign(policy, settings)
    } catch {
      // 读取失败用默认值
    }
  }
})

async function savePolicy(): Promise<void> {
  try {
    await http.put('/policy/settings', { ...policy })
    toast.success('闭环与推送策略已保存')
  } catch {
    // 错误已由 http 统一提示
  }
}

async function saveFeishu(): Promise<void> {
  if (await saveFeishuSetting(feishu.enabled)) {
    toast.success('飞书机器人通知设置已保存')
  }
}

async function sendTest(): Promise<void> {
  if (!feishu.appReady) {
    toast.warning('服务端未配置飞书应用凭证，无法发送')
    return
  }
  if (!feishu.enabled) {
    feishu.enabled = true
    if (!(await saveFeishuSetting(true))) return
  }
  testing.value = true
  try {
    const result = await sendFeishuTest()
    if (result.ok) {
      toast.success('测试消息已私聊发给你，请查看飞书')
    } else {
      toast.error(result.message || '测试消息发送失败')
    }
  } finally {
    testing.value = false
  }
}
</script>

<style lang="less" scoped>
.profile-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 24px 24px 48px;
}

.profile-header {
  padding: 4px 4px 12px;
}

.page-title {
  margin: 0;
  font-size: 24px;
  line-height: 32px;
  font-weight: 600;
  color: @text-primary;
}

.user-card {
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.user-info {
  display: flex;
  align-items: center;
  gap: 16px;
}

.user-meta {
  min-width: 0;
}

.user-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.user-name {
  font-size: 20px;
  line-height: 30px;
  font-weight: 600;
  color: var(--color-text-1);
}

.user-sub {
  margin-top: 2px;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

.stat-grid {
  margin-top: 12px;
}

.stat-card {
  border-radius: @card-radius;
  box-shadow: @shadow-card;
  text-align: center;

  :deep(.arco-statistic-title) {
    font-size: 14px;
    line-height: 22px;
  }
}

.setting-card {
  margin-top: 12px;
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.setting-label {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}

.setting-icon {
  font-size: 22px;
  color: @primary-color;
}

.setting-title {
  font-size: 16px;
  line-height: 24px;
  color: var(--color-text-1);
}

.setting-desc {
  margin-top: 2px;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.row-divider {
  margin: 14px 0;
}

.setting-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.change-bg-btn {
  height: 32px;
  border-radius: @control-radius;
  font-size: 14px;
}

.feishu-alert {
  margin-bottom: 14px;
}

.feishu-enable-row {
  margin-bottom: 12px;
}



.feishu-actions {
  display: flex;
  gap: 12px;
}

.account-btn {
  margin-bottom: 12px;
}

.account-btn,
.setting-card :deep(.arco-btn-size-default) {
  height: 48px;
  font-size: 16px;
}

/* XS：16 边距、标题 20/30 */
@media (max-width: 599px) {
  .profile-page {
    padding: 16px 16px 48px;
  }

  .page-title {
    font-size: 20px;
    line-height: 30px;
    font-weight: 500;
  }

  .user-info {
    gap: 12px;
  }

  .feishu-actions {
    flex-direction: column;
    gap: 12px;
  }

  .feishu-actions :deep(.arco-btn) {
    width: 100%;
    height: 48px;
    font-size: 16px;
  }
}
</style>
