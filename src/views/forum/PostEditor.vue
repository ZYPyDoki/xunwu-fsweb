<!--
  src/views/forum/PostEditor.vue
  职责：发帖 / 编辑帖（views 编排，新建与编辑共用）—— 板块选择、
        标题/正文字数统计、图片 picture-card 上传（限 3 张 5MB，本地转 base64，
        不发起网络请求）、debounce 500ms 草稿保护（sessionStorage）、
        编辑模式所有权校验与数据预填。
  依赖 store：useForumStore（addPost/updatePost/posts）
  依赖 composable：useAuth
  依赖组件：Arco a-form / a-form-item / a-select / a-input / a-textarea /
            a-upload / a-button / a-card / a-space；Arco Message
  注册：在 src/router/index.ts 注册
        /forum/edit 与 /forum/edit/:id（meta.requireAuth: true）。
-->
<template>
  <div class="editor-page">
    <a-button type="text" class="editor-back" @click="goBack">
      <template #icon><IconLeft /></template>
      返回
    </a-button>

    <a-card :bordered="false" class="editor-card" :body-style="{ padding: '20px' }">
      <h1 class="editor-title">{{ isEdit ? '编辑帖子' : '发布新帖' }}</h1>

      <a-form
        ref="formRef"
        :model="form"
        :rules="rules"
        layout="vertical"
        @submit-success="handleSubmit"
      >
        <a-form-item field="board" label="所属板块">
          <a-select v-model="form.board" placeholder="请选择板块">
            <a-option
              v-for="item in BOARD_FILTERS.filter((b) => b !== 'all')"
              :key="item"
              :value="item"
            >
              {{ item }}
            </a-option>
          </a-select>
        </a-form-item>

        <a-form-item field="title" label="标题">
          <a-input
            v-model="form.title"
            placeholder="一句话说清你的问题或发现"
            :max-length="50"
            show-word-limit
            allow-clear
          />
        </a-form-item>

        <a-form-item field="content" label="正文">
          <a-textarea
            v-model="form.content"
            placeholder="请详细描述物品特征、时间、地点等信息（5—2000 字）"
            :max-length="2000"
            show-word-limit
            :auto-size="{ minRows: 6, maxRows: 16 }"
          />
        </a-form-item>

        <a-form-item label="图片（可选，最多 3 张，单张不超过 5MB）">
          <a-upload
            list-type="picture-card"
            accept="image/*"
            :auto-upload="false"
            :file-list="fileList"
            :show-upload-button="fileList.length < MAX_IMAGES"
            :before-upload="beforeUpload"
            @change="handleUploadChange"
          />
        </a-form-item>

        <a-form-item class="editor-actions">
          <a-space>
            <a-button @click="goBack">取消</a-button>
            <a-button type="primary" html-type="submit" :loading="submitting">
              {{ isEdit ? '保存修改' : '发布' }}
            </a-button>
          </a-space>
        </a-form-item>
      </a-form>
    </a-card>
  </div>
</template>

<script setup lang="ts">
import { computed, reactive, ref, watch, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Message } from '@arco-design/web-vue'
import type { FormInstance } from '@arco-design/web-vue'
import { IconLeft } from '@arco-design/web-vue/es/icon'
import { useDebounceFn } from '@vueuse/core'
import { useForumStore } from '@/stores/forum'
import { useAuth } from '@/composables/useAuth'
import { uploadImage } from '@/api/http'
import { BOARD_FILTERS } from '@/utils/forum'
import type { Board } from '@/types'
import type { FileItem } from '@arco-design/web-vue/es/upload/interfaces'

const DRAFT_KEY = 'lf_forum_draft'
const MAX_IMAGES = 3
const MAX_SIZE = 5 * 1024 * 1024 // 5MB

const route = useRoute()
const router = useRouter()
const forumStore = useForumStore()
const { currentUser, isAdmin } = useAuth()

const formRef = ref<FormInstance>()
const submitting = ref(false)
const uploading = ref(0)
const fileList = ref<FileItem[]>([])

const editId = computed(() =>
  typeof route.params.id === 'string' ? route.params.id : ''
)
const isEdit = computed(() => !!editId.value)

const form = reactive<{ board: Board | ''; title: string; content: string }>({
  board: '',
  title: '',
  content: ''
})

const rules = {
  board: [{ required: true, message: '请选择所属板块' }],
  title: [
    { required: true, message: '请输入标题' },
    { minLength: 2, maxLength: 50, message: '标题长度为 2—50 字' }
  ],
  content: [
    { required: true, message: '请输入正文' },
    { minLength: 5, message: '正文不少于 5 字' }
  ]
}

/** 选择前的类型 / 大小 / 数量拦截 */
function beforeUpload(file: File): boolean {
  if (!file.type.startsWith('image/')) {
    Message.error('只能上传图片文件')
    return false
  }
  if (file.size > MAX_SIZE) {
    Message.error('单张图片不能超过 5MB')
    return false
  }
  if (fileList.value.length >= MAX_IMAGES) {
    Message.warning('最多上传 3 张图片')
    return false
  }
  return true
}

/** 上传列表变化：新增文件即时上传到服务端，删除时同步 */
async function handleUploadChange(
  list: FileItem[],
  currentFile: FileItem
): Promise<void> {
  // 数量硬限制
  if (list.length > MAX_IMAGES) {
    Message.warning('最多上传 3 张图片')
    fileList.value = list.slice(0, MAX_IMAGES)
    return
  }

  if (currentFile.file && currentFile.status === 'init') {
    const file = currentFile.file
    if (!file.type.startsWith('image/') || file.size > MAX_SIZE) {
      fileList.value = list.filter((item) => item.uid !== currentFile.uid)
      return
    }
    const index = list.findIndex((item) => item.uid === currentFile.uid)
    if (index > -1) {
      list[index] = { ...list[index], status: 'uploading' }
    }
    fileList.value = [...list]
    uploading.value += 1
    try {
      const url = await uploadImage(file)
      const next = fileList.value.map((item) =>
        item.uid === currentFile.uid
          ? {
              ...item,
              url,
              status: (url ? 'done' : 'error') as FileItem['status']
            }
          : item
      )
      fileList.value = url
        ? next
        : next.filter((item) => item.uid !== currentFile.uid)
    } finally {
      uploading.value -= 1
    }
    return
  }
  fileList.value = [...list]
}

/** 草稿保存（仅文字；图片 base64 较大不写入，配额异常静默） */
const saveDraft = useDebounceFn(() => {
  if (isEdit.value) return
  try {
    sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ ...form }))
  } catch (error) {
    // sessionStorage 配额不足等异常忽略，不打断编辑
    console.warn('[PostEditor] 草稿保存失败', error)
  }
}, 500)

watch(form, saveDraft, { deep: true })

function clearDraft(): void {
  try {
    sessionStorage.removeItem(DRAFT_KEY)
  } catch (error) {
    console.warn('[PostEditor] 草稿清除失败', error)
  }
}

async function handleSubmit(): Promise<void> {
  if (uploading.value > 0) {
    Message.warning('图片上传中，请稍候再提交')
    return
  }
  const images = fileList.value
    .map((item) => item.url)
    .filter((url): url is string => !!url)

  submitting.value = true
  try {
    if (isEdit.value) {
      const ok = await forumStore.updatePost(editId.value, {
        board: form.board as Board,
        title: form.title.trim(),
        content: form.content.trim(),
        images
      })
      if (!ok) return
      router.replace(`/forum/post/${editId.value}`)
    } else {
      if (!currentUser.value) {
        Message.error('登录状态已失效，请重新登录')
        router.replace('/login')
        return
      }
      const created = await forumStore.addPost({
        board: form.board as Board,
        title: form.title,
        content: form.content,
        images
      })
      if (!created) return
      clearDraft()
      router.replace(`/forum/post/${created.id}`)
    }
  } finally {
    submitting.value = false
  }
}

function goBack(): void {
  router.back()
}

onMounted(async () => {
  if (isEdit.value) {
    // 编辑模式：从服务端拉取当前帖子，校验存在性与所有权并预填数据
    const existing = await forumStore.fetchPostDetail(editId.value)
    if (!existing) {
      Message.error('帖子不存在')
      router.replace('/forum')
      return
    }
    if (existing.authorId !== currentUser.value?.id && !isAdmin.value) {
      Message.error('只能编辑自己发布的帖子')
      router.replace(`/forum/post/${editId.value}`)
      return
    }
    form.board = existing.board
    form.title = existing.title
    form.content = existing.content
    fileList.value = existing.images.map((url, index) => ({
      uid: `${existing.id}-img-${index}`,
      name: `图片${index + 1}`,
      url,
      status: 'done'
    }))
    return
  }

  // 新建模式：恢复草稿
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY)
    if (raw) {
      const draft = JSON.parse(raw) as Partial<typeof form>
      if (draft.board) form.board = draft.board
      if (draft.title) form.title = draft.title
      if (draft.content) form.content = draft.content
      if (draft.title || draft.content) {
        Message.info('已恢复上次未发布的草稿')
      }
    }
  } catch (error) {
    console.warn('[PostEditor] 草稿恢复失败', error)
  }
})
</script>

<style lang="less" scoped>
.editor-page {
  max-width: 720px;
  margin: 0 auto;
  padding: 8px 24px 48px;
}

.editor-back {
  padding-left: 0;
  margin-bottom: 4px;
}

.editor-card {
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.editor-title {
  margin: 0 0 20px;
  font-size: 20px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

.editor-card {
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

.editor-actions {
  margin-bottom: 0;
}

/* XS：16 边距、卡片内边距 16、提交栏固定底部（主按钮在上、48 全宽） */
@media (max-width: 599px) {
  .editor-page {
    padding: 8px 16px 140px;
  }

  .editor-card {
    :deep(.arco-card-body) {
      padding: 16px !important;
    }

    :deep(.arco-textarea) {
      min-height: 120px;
    }

    :deep(.arco-upload-list-picture-card) {
      gap: 8px;
    }
  }

  .editor-actions {
    position: fixed;
    left: 0;
    right: 0;
    bottom: calc(48px + env(safe-area-inset-bottom, 0px));
    z-index: 95;
    margin: 0;
    padding: 12px 16px !important;
    background: var(--lf-card-solid);
    border-top: 1px solid var(--lf-divider);

    :deep(.arco-form-item-content) {
      width: 100%;
    }

    :deep(.arco-space) {
      display: flex;
      flex-direction: column-reverse;
      width: 100%;
      gap: 12px !important;
    }

    :deep(.arco-space-item),
    :deep(.arco-btn) {
      width: 100%;
    }

    :deep(.arco-btn) {
      height: 48px;
      font-size: 16px;
      box-shadow: @shadow-up;
    }
  }
}
</style>
