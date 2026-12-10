<!--
  src/views/publish/ItemPublish.vue
  职责：发布失物 / 招领表单页 —— 依据路由 query.type 进入「寻物启事」或「招领信息」表单，
        字段含名称/分类/描述/地点/时间/联系方式/图片（base64 预览，不上传）；
        校验通过后调用 itemStore.add 发布，成功后回到对应 Tab 首页。
  依赖 store：useItemStore（add）、useUserStore（currentUserId）
  依赖组件：Arco a-page-header / a-form / a-form-item / a-input / a-textarea /
            a-radio-group / a-radio / a-date-picker / a-upload / a-button / a-image
  依赖工具：@/utils/item（ITEM_CATEGORIES）、@/composables/useToast
  注册：在 src/router/index.ts 注册 { path: '/publish', name: 'item-publish',
        meta: { requireAuth: true } }，未登录由守卫统一拦截到登录页。
-->
<template>
  <div class="publish-page">
    <a-page-header
      :title="form.type === 'lost' ? '发布寻物启事' : '发布招领信息'"
      @back="goBack"
    >
      <template #subtitle>
        <span class="page-subtitle">
          {{ form.type === 'lost' ? '描述丢失物品，等待捡到者联系' : '描述拾获物品，等待失主认领' }}
        </span>
      </template>
    </a-page-header>

    <a-form
      ref="formRef"
      :model="form"
      :rules="rules"
      layout="vertical"
      class="publish-form"
    >
      <!-- 1. 物品名称 -->
      <a-form-item field="title" label="物品名称" required>
        <a-input
          v-model="form.title"
          placeholder="如：蓝色保温杯"
          :max-length="30"
          show-word-limit
          allow-clear
        />
      </a-form-item>

      <!-- 2. 分类 -->
      <a-form-item field="category" label="分类" required>
        <a-radio-group v-model="form.category" class="category-group">
          <a-radio v-for="c in ITEM_CATEGORIES" :key="c" :value="c">
            {{ c }}
          </a-radio>
        </a-radio-group>
      </a-form-item>

      <!-- 3. 描述 -->
      <a-form-item field="description" label="描述">
        <a-textarea
          v-model="form.description"
          placeholder="补充特征，如颜色、品牌、特殊标记"
          :max-length="200"
          show-word-limit
          :auto-size="{ minRows: 3, maxRows: 6 }"
        />
      </a-form-item>

      <!-- 3.1 敏感物品：隐藏关键特征，认领时核验防冒领 -->
      <a-form-item field="sensitive" label="敏感物品">
        <a-switch v-model="form.sensitive" :disabled="form.category === '证件'" />
        <template #extra>
          证件、钱包等敏感物品会隐藏关键特征与图片，认领时由你核验，防止冒领
        </template>
      </a-form-item>

      <a-form-item v-if="form.sensitive" field="secret" label="隐藏特征" required>
        <a-textarea
          v-model="form.secret"
          placeholder="只有物主知道的信息，如证件尾号、钱包内物品；仅你与管理员可见"
          :max-length="200"
          show-word-limit
          :auto-size="{ minRows: 2, maxRows: 4 }"
        />
      </a-form-item>

      <!-- 4. 地点 -->
      <a-form-item field="location" label="地点" required>
        <a-input
          v-model="form.location"
          placeholder="如：三教201教室"
          :max-length="50"
          allow-clear
        />
      </a-form-item>

      <!-- 5. 时间 -->
      <a-form-item field="time" label="时间" required>
        <a-date-picker
          v-model="form.time"
          class="time-picker"
          show-time
          format="YYYY-MM-DD HH:mm"
          value-format="YYYY-MM-DD HH:mm"
          placeholder="选择丢失 / 拾获时间"
          allow-clear
        />
      </a-form-item>

      <!-- 6. 联系方式 -->
      <a-form-item field="contact" label="联系方式" required>
        <a-input
          v-model="form.contact"
          placeholder="手机号或微信号"
          allow-clear
        />
      </a-form-item>

      <!-- 6.1 企业内联系人（选填）：选中后详情页可一键打开飞书聊天 -->
      <a-form-item field="contactOpenId" label="企业内联系人">
        <a-select
          v-model="form.contactOpenId"
          placeholder="搜索姓名 / 学号，选择飞书企业内人员（选填）"
          allow-clear
          allow-search
          :filter-option="false"
          :options="contactOptions"
          :loading="contactLoading"
          @search="searchContacts"
        />
        <template #extra>选择后对方物品页将出现「飞书联系 TA」按钮，无需留电话</template>
      </a-form-item>

      <!-- 7. 图片（选填） -->
      <a-form-item label="图片">
        <div class="image-field">
          <div v-if="imageData" class="image-preview">
            <img :src="imageData" class="preview-img" alt="物品图片预览" />
            <button
              type="button"
              class="remove-image"
              aria-label="移除图片"
              @click="removeImage"
            >
              ✕
            </button>
          </div>
          <a-upload
            v-else
            :auto-upload="false"
            :show-file-list="false"
            accept="image/*"
            class="image-upload"
            @change="onImageChange"
          >
            <a-button>选择图片</a-button>
          </a-upload>
          <span class="image-hint">支持常见图片格式，不超过 5MB</span>
        </div>
      </a-form-item>

      <!-- 提交 -->
      <p class="expire-hint">
        发布后 {{ expireDays }} 天未认领将自动下架，可在物品详情页重新上架
      </p>
      <a-button
        type="primary"
        long
        size="large"
        class="submit-btn"
        :disabled="!canSubmit"
        @click="submit"
      >
        发布
      </a-button>
    </a-form>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import type { FormInstance, FileItem } from '@arco-design/web-vue'
import { useItemStore } from '@/stores/item'
import { useUserStore } from '@/stores/user'
import { http, uploadImage } from '@/api/http'
import { useToast } from '@/composables/useToast'
import { ITEM_CATEGORIES, looksSensitive } from '@/utils/item'
import type { ItemCategory, ItemType } from '@/types'

const route = useRoute()
const router = useRouter()
const itemStore = useItemStore()
const userStore = useUserStore()
const toast = useToast()

const formRef = ref<FormInstance>()
const submitting = ref(false)
const uploading = ref(false)
/** 已上传到服务端的图片 URL */
const imageData = ref<string | null>(null)
/** 有效期（天）：来自服务端策略，用于提示 */
const expireDays = ref(30)

const form = reactive({
  type: 'lost' as ItemType,
  title: '',
  category: '' as '' | ItemCategory,
  description: '',
  location: '',
  time: '',
  contact: '',
  contactOpenId: '',
  sensitive: false,
  secret: ''
})

/* ---------------- 敏感物品自动识别 ---------------- */
// 证件类强制敏感；标题 / 描述命中敏感词时自动打开开关（只开不关，避免误触）
watch(
  () => [form.category, form.title, form.description] as const,
  ([category, title, description]) => {
    if (looksSensitive(category, title, description)) form.sensitive = true
  }
)

/* ---------------- 有效期策略 ---------------- */
onMounted(async () => {
  try {
    const policy = await http.get<{ expireDays: number }>('/policy', undefined, {
      silent: true
    })
    expireDays.value = policy.expireDays
  } catch {
    // 读取失败用默认 30 天
  }
})

/* ---------------- 企业内联系人搜索 ---------------- */
interface ContactOption {
  label: string
  value: string
  nickname: string
}
const contactOptions = ref<ContactOption[]>([])
const contactLoading = ref(false)
let contactTimer: number | undefined

async function searchContacts(keyword: string): Promise<void> {
  window.clearTimeout(contactTimer)
  contactTimer = window.setTimeout(async () => {
    contactLoading.value = true
    try {
      const result = await http.get<{
        users: { nickname: string; studentId: string; openId: string }[]
      }>('/users/search', { keyword }, { silent: true })
      contactOptions.value = result.users.map((u) => ({
        label: `${u.nickname}（${u.studentId}）`,
        value: u.openId,
        nickname: u.nickname
      }))
    } catch {
      contactOptions.value = []
    } finally {
      contactLoading.value = false
    }
  }, 300)
}

// 选中联系人后，联系方式自动填展示文案（文本仅作兜底展示）
watch(
  () => form.contactOpenId,
  (openId) => {
    const picked = contactOptions.value.find((o) => o.value === openId)
    if (picked && !form.contact.trim()) form.contact = `飞书：${picked.nickname}`
  }
)

// 由 URL query.type 决定发布类型（lost / found）
watch(
  () => route.query.type,
  (type) => {
    form.type = type === 'found' ? 'found' : 'lost'
  },
  { immediate: true }
)

const rules = {
  title: [
    { required: true, message: '请输入物品名称' },
    { minLength: 2, maxLength: 30, message: '名称需为 2-30 个字' }
  ],
  category: [{ required: true, message: '请选择分类' }],
  location: [
    { required: true, message: '请输入地点' },
    { maxLength: 50, message: '地点不超过 50 个字' }
  ],
  time: [{ required: true, message: '请选择时间' }],
  contact: [
    { required: true, message: '请输入联系方式' },
    { validator: validateContact, trigger: 'blur' }
  ],
  secret: [
    { required: true, message: '敏感物品请填写隐藏特征，用于认领核验' },
    { minLength: 2, message: '隐藏特征至少 2 个字' }
  ]
}

/** 联系方式校验：已选企业内联系人时文本仅作展示；否则要求手机号/微信号 */
function validateContact(
  value: string,
  callback: (error?: string) => void
): void {
  const v = (value ?? '').trim()
  if (form.contactOpenId) {
    if (!v) callback('请填写联系方式展示文案')
    else callback()
    return
  }
  const isPhone = /^1[3-9]\d{9}$/.test(v)
  const isWechat = /^[a-zA-Z][a-zA-Z0-9_-]{5,19}$/.test(v)
  if (!isPhone && !isWechat) callback('请输入正确的手机号或微信号')
  else callback()
}

/** 必填项完整且通过基本长度约束 → 提交按钮可用 */
const canSubmit = computed(() => {
  const f = form
  return (
    f.title.trim().length >= 2 &&
    f.category !== '' &&
    f.location.trim().length > 0 &&
    f.time !== '' &&
    f.contact.trim().length > 0 &&
    (!f.sensitive || f.secret.trim().length >= 2)
  )
})

/** 选择图片后立即上传到服务端，保存返回的可访问 URL */
async function onImageChange(_fileList: FileItem[], fileItem: FileItem): Promise<void> {
  const file = fileItem.file
  if (!file) return
  if (!file.type.startsWith('image/')) {
    toast.warning('请选择图片文件')
    return
  }
  if (file.size > 5 * 1024 * 1024) {
    toast.warning('图片不能超过 5MB')
    return
  }
  uploading.value = true
  try {
    const url = await uploadImage(file)
    if (url) imageData.value = url
  } finally {
    uploading.value = false
  }
}

function removeImage(): void {
  imageData.value = null
}

async function submit(): Promise<void> {
  try {
    await formRef.value?.validate()
  } catch {
    return
  }
  if (uploading.value) {
    toast.warning('图片上传中，请稍候再发布')
    return
  }
  submitting.value = true
  try {
    const created = await itemStore.add({
      type: form.type,
      title: form.title.trim(),
      category: form.category as ItemCategory,
      description: form.description.trim(),
      location: form.location.trim(),
      time: new Date(form.time.replace(' ', 'T')).toISOString(),
      image: imageData.value,
      contact: form.contact.trim(),
      contactOpenId: form.contactOpenId,
      sensitive: form.sensitive,
      secret: form.sensitive ? form.secret.trim() : '',
      publisherId: userStore.currentUserId
    })
    if (!created) return
    router.push({ path: '/home', query: { tab: form.type } })
  } finally {
    submitting.value = false
  }
}

function goBack(): void {
  router.push('/home')
}
</script>

<style lang="less" scoped>
.publish-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 0 24px 48px;
  min-height: 100vh;
}

.page-subtitle {
  color: @text-secondary;
  font-size: 14px;
  line-height: 22px;
}

.publish-form {
  margin-top: 8px;
  padding: 20px;
  background: @card-bg;
  border-radius: @card-radius;
  box-shadow: @shadow-card;

  /* 表单：单列、标签顶置，页面级表单项间距 28 */
  :deep(.arco-form-item) {
    margin-bottom: 28px;
  }

  :deep(.arco-form-item-label-col) {
    padding-bottom: 8px;
  }

  :deep(.arco-form-label-item > label) {
    font-size: 14px;
    line-height: 22px;
    font-weight: 500;
    color: @text-primary;
  }

  :deep(.arco-form-message) {
    font-size: 12px;
    line-height: 20px;
    color: var(--lf-danger);
  }
}

.category-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;

  :deep(.arco-radio-button) {
    border-radius: 999px;
  }
}

.time-picker {
  width: 100%;
}

/* 图片字段 */
.image-field {
  display: flex;
  align-items: center;
  gap: 12px;
}

.image-preview {
  position: relative;
  width: 80px;
  height: 80px;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--lf-control-border);
}

.preview-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.remove-image {
  position: absolute;
  top: 4px;
  right: 4px;
  width: 20px;
  height: 20px;
  border: none;
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
}

.image-hint {
  font-size: 14px;
  line-height: 22px;
  color: @text-tertiary;
}

.expire-hint {
  margin: 0 0 8px;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.submit-btn {
  margin-top: 8px;
  height: 48px;
  border-radius: @control-radius;
  font-size: 16px;
}

/* XS：16 边距、表单卡片内边距 16、文本域最小高 120、提交栏固定底部 */
@media (max-width: 599px) {
  .publish-page {
    padding: 0 16px 120px;
  }

  .publish-form {
    padding: 16px;
  }

  .publish-form :deep(.arco-textarea) {
    min-height: 120px;
  }

  .submit-btn {
    position: fixed;
    left: 16px;
    right: 16px;
    bottom: calc(48px + env(safe-area-inset-bottom, 0px) + 12px);
    width: auto;
    margin: 0;
    z-index: 95;
    box-shadow: @shadow-up;
  }
}
</style>
