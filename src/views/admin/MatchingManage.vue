<!--
  src/views/admin/MatchingManage.vue
  职责：后台「匹配引擎」管理 —— 旧版规则匹配 / 语义匹配（bge-base-zh-v1.5）/
        向量匹配（Chinese-CLIP ViT-B-16 + sqlite-vec）三个独立引擎的开关与阈值、
        双模型状态查看与预热、按当前引擎重算全部匹配。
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
            三个独立引擎可任意组合开启；命中来源会在匹配结果与通知中标注（语义匹配 / 向量匹配 / 两者同时命中）
          </p>
        </div>
        <a-button :loading="loading" @click="load">刷新状态</a-button>
      </div>

      <a-alert type="info" class="tip">
        旧版规则匹配：分类 + 特征词 + 地点 + 时间打分；语义匹配：用 bge-base-zh-v1.5
        计算描述文本余弦相似度，再叠加名称、地点、时间、类别规则；向量匹配：用 Chinese-CLIP
        （ViT-B-16）把「名称 + 描述」与图片编码到同一 512 维向量空间，经 sqlite-vec
        存储并计算余弦相似度，支持图文跨模态匹配，作为语义匹配的补充配合功能。
        每个引擎独立开关与阈值，命中结果自动合并去重。
      </a-alert>

      <a-form :model="form" layout="vertical" class="matching-form">
        <div v-for="engine in engineRows" :key="engine.id" class="engine-row">
          <div class="engine-head">
            <div class="engine-info">
              <div class="engine-name">{{ engine.title }}</div>
              <div class="engine-desc">{{ engine.desc }}</div>
            </div>
            <a-switch v-model="form[engine.id].enabled" />
          </div>
          <div class="engine-threshold">
            <span class="threshold-label">匹配阈值</span>
            <a-input-number v-model="form[engine.id].threshold" :min="30" :max="100" />
            <span class="unit">%</span>
            <span class="threshold-hint">超过阈值才生成匹配并推送（30-100）</span>
          </div>
        </div>

        <div class="form-actions">
          <a-button type="primary" :loading="saving" @click="onSave">保存设置</a-button>
          <a-button :loading="recomputing" @click="onRecompute">
            按当前引擎重算全部匹配
          </a-button>
        </div>
      </a-form>

      <a-divider />

      <div class="model-list">
        <!-- 语义模型状态 -->
        <div class="model-panel">
          <div class="model-head">
            <span class="model-title">语义模型（bge-base-zh-v1.5）</span>
            <a-tag :color="stateTag(settings?.semanticModel.status.state).color">
              {{ stateTag(settings?.semanticModel.status.state).text }}
            </a-tag>
          </div>
          <div class="model-grid">
            <span class="model-label">模型</span>
            <span>{{ settings?.semanticModel.status.model || 'bge-base-zh-v1.5' }}</span>
            <span class="model-label">状态</span>
            <span>{{ stateText(settings?.semanticModel.status) }}</span>
            <span class="model-label">目录</span>
            <span class="model-path">{{ settings?.semanticModel.status.modelDir || '-' }}</span>
          </div>
          <a-alert
            v-if="settings && !settings.semanticModel.installed"
            type="warning"
            class="model-alert"
          >
            语义模型文件未安装，请在服务端执行 npm run model:download；未安装时语义匹配会自动跳过。
          </a-alert>
          <a-alert
            v-else-if="settings?.semanticModel.status.state === 'error'"
            type="error"
            class="model-alert"
          >
            {{ settings.semanticModel.status.error || '语义模型加载失败' }}
          </a-alert>
          <a-button
            v-if="settings?.semanticModel.status.state !== 'ready'"
            :loading="warming === 'semantic'"
            :disabled="!settings?.semanticModel.installed"
            @click="onWarmup('semantic')"
          >
            加载语义模型
          </a-button>
        </div>

        <!-- 向量模型状态 -->
        <div class="model-panel">
          <div class="model-head">
            <span class="model-title">向量模型（Chinese-CLIP ViT-B-16）</span>
            <a-tag :color="stateTag(settings?.vectorModel.status.state).color">
              {{ stateTag(settings?.vectorModel.status.state).text }}
            </a-tag>
          </div>
          <div class="model-grid">
            <span class="model-label">模型</span>
            <span>{{ settings?.vectorModel.status.model || 'chinese-clip-vit-base-patch16' }}</span>
            <span class="model-label">状态</span>
            <span>{{ stateText(settings?.vectorModel.status) }}</span>
            <span class="model-label">向量库</span>
            <span>{{ settings?.vectorStoreReady ? 'sqlite-vec 已就绪' : 'sqlite-vec 不可用' }}</span>
            <span class="model-label">目录</span>
            <span class="model-path">{{ settings?.vectorModel.status.modelDir || '-' }}</span>
          </div>
          <a-alert v-if="settings && !settings.vectorStoreReady" type="error" class="model-alert">
            sqlite-vec 向量扩展未加载，向量匹配不可用，请检查服务端依赖与运行环境。
          </a-alert>
          <a-alert
            v-else-if="settings && !settings.vectorModel.installed"
            type="warning"
            class="model-alert"
          >
            向量模型文件未安装，请在服务端执行 npm run model:download；未安装时向量匹配会自动跳过。
          </a-alert>
          <a-alert
            v-else-if="settings?.vectorModel.status.state === 'error'"
            type="error"
            class="model-alert"
          >
            {{ settings.vectorModel.status.error || '向量模型加载失败' }}
          </a-alert>
          <a-button
            v-if="settings?.vectorModel.status.state !== 'ready'"
            :loading="warming === 'vector'"
            :disabled="!settings?.vectorStoreReady || !settings?.vectorModel.installed"
            @click="onWarmup('vector')"
          >
            加载向量模型
          </a-button>
        </div>
      </div>
    </a-card>
  </div>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import { Message, Modal } from '@arco-design/web-vue'
import {
  loadMatchingSettings,
  recomputeMatches,
  saveMatchingSettings,
  warmupModel,
  type EngineSettings,
  type MatchEngineId,
  type MatchingSettings,
  type ModelStatus
} from '@/utils/matching'

const ENGINE_IDS: MatchEngineId[] = ['legacy', 'semantic', 'vector']

const engineRows: { id: MatchEngineId; title: string; desc: string }[] = [
  {
    id: 'legacy',
    title: '旧版规则匹配',
    desc: '分类 + 特征词 + 地点 + 时间打分，作为兜底规则引擎'
  },
  {
    id: 'semantic',
    title: '语义匹配（bge-base-zh-v1.5）',
    desc: '描述文本语义相似度 + 名称 / 地点 / 时间 / 类别规则，地点时间低相似度自动降权'
  },
  {
    id: 'vector',
    title: '向量匹配（Chinese-CLIP + sqlite-vec）',
    desc: '名称、描述与图片转为 512 维向量并检索相似度，支持图文跨模态，作为语义匹配的补充'
  }
]

const loading = ref(false)
const saving = ref(false)
const warming = ref<'' | 'semantic' | 'vector'>('')
const recomputing = ref(false)
const settings = ref<MatchingSettings | null>(null)

const form = reactive<EngineSettings>({
  legacy: { enabled: false, threshold: 65 },
  semantic: { enabled: true, threshold: 60 },
  vector: { enabled: false, threshold: 60 }
})

let pollTimer: number | undefined

function stateTag(state: ModelStatus['state'] = 'idle'): { color: string; text: string } {
  if (state === 'ready') return { color: 'green', text: '已加载' }
  if (state === 'loading') return { color: 'orange', text: '加载中' }
  if (state === 'error') return { color: 'red', text: '加载失败' }
  return { color: 'gray', text: '未加载' }
}

function stateText(status?: ModelStatus): string {
  if (!status) return '未加载'
  if (status.state === 'ready') {
    return status.loadedAt
      ? `已加载（${new Date(status.loadedAt).toLocaleTimeString('zh-CN', { hour12: false })}）`
      : '已加载'
  }
  if (status.state === 'loading') return '加载中，请稍候…'
  if (status.state === 'error') return '加载失败，请查看下方错误信息'
  return '未加载（首次匹配或点击「加载」时自动加载）'
}

function applySettings(value: MatchingSettings): void {
  settings.value = value
  for (const id of ENGINE_IDS) {
    form[id].enabled = value.engines[id].enabled
    form[id].threshold = value.engines[id].threshold
  }
  syncPolling()
}

function syncPolling(): void {
  window.clearTimeout(pollTimer)
  const semantic = settings.value?.semanticModel.status.state
  const vector = settings.value?.vectorModel.status.state
  if (semantic === 'loading' || vector === 'loading') {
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

async function onSave(): Promise<void> {
  saving.value = true
  try {
    const payload: EngineSettings = {
      legacy: { ...form.legacy },
      semantic: { ...form.semantic },
      vector: { ...form.vector }
    }
    const next = await saveMatchingSettings(payload)
    applySettings(next)
    Message.success('匹配引擎设置已保存')
  } finally {
    saving.value = false
  }
}

async function onWarmup(kind: 'semantic' | 'vector'): Promise<void> {
  warming.value = kind
  try {
    const result = await warmupModel(kind)
    if (result.ok) {
      Message.success(result.message || '模型已加载')
      applySettings(result.settings)
    } else {
      Message.error(result.message || '模型加载失败')
      await refreshStatus()
    }
  } finally {
    warming.value = ''
  }
}

function onRecompute(): void {
  Modal.confirm({
    title: '重算全部匹配',
    content: '将按当前开启的引擎重新计算所有进行中物品的匹配结果（不会发送通知），确定继续吗？',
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
  max-width: 720px;
}

.engine-row {
  padding: 14px 0;
  border-top: 1px solid var(--color-border-2);

  &:first-child {
    border-top: none;
    padding-top: 0;
  }
}

.engine-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.engine-info {
  min-width: 0;
}

.engine-name {
  font-size: 15px;
  line-height: 24px;
  font-weight: 600;
  color: @text-primary;
}

.engine-desc {
  margin-top: 2px;
  font-size: 13px;
  line-height: 20px;
  color: @text-tertiary;
}

.engine-threshold {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
}

.threshold-label {
  font-size: 13px;
  color: @text-secondary;
}

.threshold-hint {
  font-size: 12px;
  color: @text-tertiary;
}

.unit {
  font-size: 14px;
  color: @text-secondary;
}

.form-actions {
  display: flex;
  gap: 12px;
  margin-top: 12px;
}

.model-list {
  max-width: 760px;
}

.model-panel {
  max-width: 760px;

  & + .model-panel {
    margin-top: 24px;
  }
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
