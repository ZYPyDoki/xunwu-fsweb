<!--
  src/views/admin/MatchingManage.vue
  职责：后台「匹配引擎」管理 —— 切换旧版规则匹配 / 新版语义匹配（bge-base-zh-v1.5）、
        调整匹配阈值、查看语义模型状态并预热、按当前引擎重算全部匹配。
  依赖工具：@/utils/matching（匹配设置 / 模型状态 API）
  注册：在 src/router/index.ts 注册 { path: '/admin/matching', name: 'admin-matching' }。
-->
<template>
  <div class="matching-manage">
    <a-card :bordered="false" :body-style="{ padding: '20px' }">
      <div class="page-head">
        <div>
          <h2 class="page-title">匹配引擎</h2>
          <p class="page-desc">
            选择失物 / 招领的自动匹配方式；综合得分超过阈值才会生成匹配并通知双方
          </p>
        </div>
        <a-button :loading="loading" @click="load">刷新状态</a-button>
      </div>

      <a-alert type="info" class="tip">
        旧版规则匹配：分类 + 特征词 + 地点 + 时间打分；新版语义匹配：用
        bge-base-zh-v1.5 计算描述文本余弦相似度，再叠加名称、地点、时间、类别规则。
        地点 / 时间相似度较低时权重自动衰减，避免记错时间或地点表达不准影响真实匹配。
      </a-alert>

      <a-form :model="form" layout="vertical" class="matching-form">
        <a-form-item label="匹配引擎">
          <a-radio-group
            v-model="form.engine"
            type="button"
            @change="onEngineChange"
          >
            <a-radio value="legacy">旧版规则匹配</a-radio>
            <a-radio value="semantic">新版语义匹配（bge-base-zh-v1.5）</a-radio>
          </a-radio-group>
        </a-form-item>

        <a-form-item
          :label="`匹配阈值（${form.engine === 'legacy' ? '旧版' : '语义版'}，30-100，超过阈值才匹配并推送）`"
        >
          <a-input-number v-model="form.threshold" :min="30" :max="100" />
          <span class="unit">%</span>
        </a-form-item>

        <div class="form-actions">
          <a-button type="primary" :loading="saving" @click="onSave">保存设置</a-button>
          <a-button :loading="recomputing" @click="onRecompute">
            按当前引擎重算全部匹配
          </a-button>
        </div>
      </a-form>

      <a-divider />

      <!-- 语义模型状态 -->
      <div v-if="form.engine === 'semantic'" class="model-panel">
        <div class="model-head">
          <span class="model-title">语义模型</span>
          <a-tag :color="modelTag.color">{{ modelTag.text }}</a-tag>
        </div>
        <div class="model-grid">
          <span class="model-label">模型</span>
          <span>{{ settings?.model.model || 'bge-base-zh-v1.5' }}</span>
          <span class="model-label">状态</span>
          <span>{{ modelStatusText }}</span>
          <span class="model-label">目录</span>
          <span class="model-path">{{ settings?.model.modelDir || '-' }}</span>
        </div>
        <a-alert
          v-if="settings && !settings.modelInstalled"
          type="warning"
          class="model-alert"
        >
          语义模型文件未安装，请在服务端执行 npm run model:download；未安装时语义匹配会自动回退旧版规则匹配。
        </a-alert>
        <a-alert
          v-else-if="settings?.model.state === 'error'"
          type="error"
          class="model-alert"
        >
          {{ settings.model.error || '语义模型加载失败' }}
        </a-alert>
        <a-button
          v-if="settings?.model.state !== 'ready'"
          :loading="warming"
          @click="onWarmup"
        >
          加载模型
        </a-button>
      </div>
    </a-card>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Message, Modal } from '@arco-design/web-vue'
import {
  loadMatchingSettings,
  recomputeMatches,
  saveMatchingSettings,
  warmupModel,
  type MatchingSettings,
  type MatchEngineId
} from '@/utils/matching'

const loading = ref(false)
const saving = ref(false)
const warming = ref(false)
const recomputing = ref(false)
const settings = ref<MatchingSettings | null>(null)

const form = reactive({
  engine: 'semantic' as MatchEngineId,
  threshold: 60
})

let pollTimer: number | undefined

const modelTag = computed(() => {
  const state = settings.value?.model.state ?? 'idle'
  if (state === 'ready') return { color: 'green', text: '已加载' }
  if (state === 'loading') return { color: 'orange', text: '加载中' }
  if (state === 'error') return { color: 'red', text: '加载失败' }
  return { color: 'gray', text: '未加载' }
})

const modelStatusText = computed(() => {
  const state = settings.value?.model.state ?? 'idle'
  if (state === 'ready') {
    const at = settings.value?.model.loadedAt
    return at ? `已加载（${new Date(at).toLocaleTimeString('zh-CN', { hour12: false })}）` : '已加载'
  }
  if (state === 'loading') return '加载中，请稍候…'
  if (state === 'error') return '加载失败，请查看下方错误信息'
  return '未加载（首次匹配或点击「加载模型」时自动加载）'
})

function applySettings(value: MatchingSettings): void {
  settings.value = value
  form.engine = value.engine
  form.threshold = value.threshold
  syncPolling()
}

function syncPolling(): void {
  window.clearTimeout(pollTimer)
  if (settings.value?.model.state === 'loading') {
    pollTimer = window.setTimeout(() => void refreshStatus(), 2000)
  }
}

async function load(): Promise<void> {
  loading.value = true
  try {
    applySettings(await loadMatchingSettings())
  } finally {
    loading.value = false
  }
}

async function refreshStatus(): Promise<void> {
  try {
    const next = await loadMatchingSettings()
    settings.value = next
    syncPolling()
  } catch {
    // 轮询失败忽略，下次手动刷新
  }
}

onMounted(load)
onBeforeUnmount(() => window.clearTimeout(pollTimer))

function onEngineChange(): void {
  if (!settings.value) return
  form.threshold =
    form.engine === 'legacy'
      ? settings.value.legacyThreshold
      : settings.value.semanticThreshold
}

async function onSave(): Promise<void> {
  saving.value = true
  try {
    const next = await saveMatchingSettings(form.engine, form.threshold)
    applySettings(next)
    Message.success('匹配引擎设置已保存')
  } finally {
    saving.value = false
  }
}

async function onWarmup(): Promise<void> {
  warming.value = true
  try {
    const result = await warmupModel()
    if (result.ok) {
      Message.success('语义模型已加载')
    } else {
      Message.error(result.message || '语义模型加载失败')
    }
    await refreshStatus()
  } finally {
    warming.value = false
  }
}

function onRecompute(): void {
  Modal.confirm({
    title: '重算全部匹配',
    content: '将按当前引擎重新计算所有进行中物品的匹配结果（不会发送通知），确定继续吗？',
    okText: '开始重算',
    cancelText: '取消',
    onOk: async () => {
      recomputing.value = true
      try {
        const result = await recomputeMatches()
        Message.success(
          `已重算 ${result.total} 条物品，其中 ${result.matched} 条命中匹配`
        )
      } finally {
        recomputing.value = false
      }
    }
  })
}
</script>

<style lang="less" scoped>
.page-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.page-title {
  margin: 0;
  font-size: 20px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

.page-desc {
  margin: 4px 0 0;
  font-size: 14px;
  line-height: 22px;
  color: @text-secondary;
}

.tip {
  margin-bottom: 20px;
  border-radius: 8px;
}

.matching-form {
  max-width: 640px;
}

.unit {
  margin-left: 8px;
  font-size: 14px;
  color: @text-secondary;
}

.form-actions {
  display: flex;
  gap: 12px;
  margin-top: 8px;
}

.model-panel {
  max-width: 720px;
}

.model-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.model-title {
  font-size: 16px;
  line-height: 24px;
  font-weight: 600;
  color: @text-primary;
}

.model-grid {
  display: grid;
  grid-template-columns: 72px 1fr;
  row-gap: 8px;
  column-gap: 12px;
  margin-bottom: 12px;
  font-size: 14px;
  line-height: 22px;
  color: @text-primary;
}

.model-label {
  color: @text-tertiary;
}

.model-path {
  color: @text-secondary;
  word-break: break-all;
}

.model-alert {
  margin-bottom: 12px;
  border-radius: 8px;
}

@media (max-width: 599px) {
  .page-head {
    flex-direction: column;
  }

  .form-actions {
    flex-wrap: wrap;
  }
}
</style>
