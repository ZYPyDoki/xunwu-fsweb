<!--
  src/views/admin/NewsManage.vue
  职责：资讯管理页 —— a-table 资讯列表（封面/标题/标签/状态/置顶/阅读量/时间/操作）、
        置顶 switch、删除（Modal.confirm）、新建与编辑共用 a-drawer 抽屉表单
        （a-form + rules：标签/标题/摘要/作者/正文）；操作写 adminStore 日志。
  依赖 store：useNewsStore、useUserStore、useAdminStore
  依赖组件：Arco a-table/a-button/a-tag/a-switch/a-drawer/a-form/a-input/
            a-textarea/a-select；Arco Modal.confirm；@vueuse/core useBreakpoints
-->
<template>
  <div class="news-manage">
    <div class="page-head">
      <h2 class="page-title">资讯管理</h2>
      <a-button type="primary" @click="openCreate">
        <template #icon><IconPlus /></template>
        发布资讯
      </a-button>
    </div>

    <a-card :bordered="false" :body-style="{ padding: '16px 20px 20px' }">
      <a-table
        :data="pagedData"
        :columns="columns"
        :row-key="(record: News) => record.id"
        :pagination="{
          current: page,
          pageSize: PAGE_SIZE,
          total,
          showTotal: true,
          size: 'small'
        }"
        :scroll="{ x: 1000 }"
        size="small"
        @page-change="handlePageChange"
      >
        <template #cover="{ record }">
          <div class="cell-cover">
            {{ record.cover ?? NEWS_TAG_EMOJI[record.tag as NewsTag] }}
          </div>
        </template>

        <template #title="{ record }">
          <div class="cell-title">
            <IconPushpin v-if="record.pinned" class="cell-pin" />
            <span class="cell-title-text">{{ record.title }}</span>
          </div>
        </template>

        <template #tag="{ record }">
          <a-tag :color="NEWS_TAG_COLOR[record.tag as NewsTag]" size="small">
            {{ record.tag }}
          </a-tag>
        </template>

        <template #status>
          <a-tag color="green" size="small">已发布</a-tag>
        </template>

        <template #pinned="{ record }">
          <a-switch
            :model-value="record.pinned"
            @change="(value: string | number | boolean) => toggleTop(record, Boolean(value))"
          />
        </template>

        <template #views="{ record }">
          {{ record.views }}
        </template>

        <template #publishedAt="{ record }">
          <span class="cell-time">{{ formatFullTime(record.publishedAt) }}</span>
        </template>

        <template #operations="{ record }">
          <div class="row-actions">
            <a-button type="text" size="mini" @click="openEdit(record)">编辑</a-button>
            <a-button type="text" size="mini" status="danger" @click="removeNews(record)">
              删除
            </a-button>
          </div>
        </template>
      </a-table>
    </a-card>

    <!-- 新建 / 编辑抽屉（共用） -->
    <a-drawer
      v-model:visible="drawerVisible"
      :title="editingId ? '编辑资讯' : '发布资讯'"
      :width="drawerWidth"
      :mask-closable="false"
      :ok-loading="saving"
      @ok="handleSubmit"
      @cancel="handleCancel"
    >
      <a-form ref="formRef" :model="form" :rules="rules" layout="vertical">
        <a-form-item field="tag" label="标签">
          <a-select v-model="form.tag" placeholder="请选择标签">
            <a-option
              v-for="tag in NEWS_TAGS"
              :key="tag"
              :value="tag"
            >
              {{ NEWS_TAG_EMOJI[tag] }} {{ tag }}
            </a-option>
          </a-select>
        </a-form-item>

        <a-form-item field="title" label="标题">
          <a-input
            v-model="form.title"
            placeholder="请输入资讯标题"
            :max-length="40"
            show-word-limit
            allow-clear
          />
        </a-form-item>

        <a-form-item field="summary" label="摘要">
          <a-textarea
            v-model="form.summary"
            placeholder="一句话概括资讯内容（列表展示）"
            :max-length="80"
            show-word-limit
            :auto-size="{ minRows: 2, maxRows: 3 }"
          />
        </a-form-item>

        <a-form-item field="cover" label="封面 Emoji（可选，默认按标签生成）">
          <a-input v-model="form.cover" placeholder="如 📢" :max-length="4" style="width: 160px" />
        </a-form-item>

        <a-form-item field="author" label="发布者">
          <a-input v-model="form.author" placeholder="如 学生服务中心" :max-length="20" />
        </a-form-item>

        <a-form-item field="content" label="正文">
          <a-textarea
            v-model="form.content"
            placeholder="请输入资讯正文"
            :max-length="3000"
            show-word-limit
            :auto-size="{ minRows: 8, maxRows: 16 }"
          />
        </a-form-item>

        <a-form-item field="pinned" label="置顶">
          <a-switch v-model="form.pinned">
            <template #checked>置顶</template>
            <template #unchecked>不置顶</template>
          </a-switch>
        </a-form-item>
      </a-form>
    </a-drawer>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue'
import { Message } from '@arco-design/web-vue'
import type { FormInstance } from '@arco-design/web-vue'
import type { TableColumnData } from '@arco-design/web-vue/es/table/interface'
import { IconPlus, IconPushpin } from '@arco-design/web-vue/es/icon'
import { useBreakpoints } from '@vueuse/core'
import { Modal } from '@arco-design/web-vue'
import { useNewsStore } from '@/stores/news'
import { useUserStore } from '@/stores/user'
import { NEWS_TAG_EMOJI, NEWS_TAG_COLOR, formatFullTime } from '@/utils/news'
import type { News, NewsTag } from '@/types'

const PAGE_SIZE = 10
const NEWS_TAGS: NewsTag[] = ['通知公告', '校园活动', '安全提醒', '失物招领']

const newsStore = useNewsStore()
const userStore = useUserStore()

const breakpoints = useBreakpoints({ mobile: 768 })
const isMobile = breakpoints.smaller('mobile')
const drawerWidth = computed(() => (isMobile.value ? '100%' : 640))

const page = ref(1)
const total = ref(0)
const items = ref<News[]>([])
const drawerVisible = ref(false)
const saving = ref(false)
const editingId = ref('')
const formRef = ref<FormInstance>()

interface NewsForm {
  tag: NewsTag | ''
  title: string
  summary: string
  cover: string
  author: string
  content: string
  pinned: boolean
}

const form = reactive<NewsForm>({
  tag: '',
  title: '',
  summary: '',
  cover: '',
  author: '',
  content: '',
  pinned: false
})

const rules = {
  tag: [{ required: true, message: '请选择标签' }],
  title: [
    { required: true, message: '请输入标题' },
    { minLength: 2, maxLength: 40, message: '标题长度为 2—40 字' }
  ],
  summary: [
    { required: true, message: '请输入摘要' },
    { maxLength: 80, message: '摘要不超过 80 字' }
  ],
  author: [{ required: true, message: '请输入发布者' }],
  content: [
    { required: true, message: '请输入正文' },
    { minLength: 5, message: '正文不少于 5 字' }
  ]
}

const columns: TableColumnData[] = [
  { title: '封面', dataIndex: 'cover', slotName: 'cover', width: 68, align: 'center' },
  { title: '标题', dataIndex: 'title', slotName: 'title', width: 260, ellipsis: true, tooltip: true },
  { title: '标签', dataIndex: 'tag', slotName: 'tag', width: 100 },
  { title: '状态', dataIndex: 'status', slotName: 'status', width: 90 },
  { title: '置顶', dataIndex: 'pinned', slotName: 'pinned', width: 80, align: 'center' },
  { title: '阅读量', dataIndex: 'views', slotName: 'views', width: 80, align: 'center' },
  { title: '发布时间', dataIndex: 'publishedAt', slotName: 'publishedAt', width: 150 },
  { title: '操作', dataIndex: 'operations', slotName: 'operations', width: 130 }
]

const pagedData = computed(() => items.value)

async function loadNews(): Promise<void> {
  const result = await newsStore.fetchList({
    page: page.value,
    pageSize: PAGE_SIZE
  })
  items.value = result.items
  total.value = result.total
}

onMounted(loadNews)

function handlePageChange(next: number): void {
  page.value = next
  void loadNews()
}

function resetForm(): void {
  form.tag = ''
  form.title = ''
  form.summary = ''
  form.cover = ''
  form.author = userStore.currentUser?.nickname ?? '系统管理员'
  form.content = ''
  form.pinned = false
}

function openCreate(): void {
  editingId.value = ''
  resetForm()
  drawerVisible.value = true
}

function openEdit(news: News): void {
  editingId.value = news.id
  form.tag = news.tag
  form.title = news.title
  form.summary = news.summary
  form.cover = news.cover ?? ''
  form.author = news.author
  form.content = news.content
  form.pinned = news.pinned
  drawerVisible.value = true
}

async function handleSubmit(): Promise<void> {
  const errors = await formRef.value?.validate()
  if (errors) return
  saving.value = true
  try {
    const payload = {
      tag: form.tag as NewsTag,
      title: form.title.trim(),
      summary: form.summary.trim(),
      content: form.content.trim(),
      author: form.author.trim(),
      cover: form.cover.trim() || null,
      pinned: form.pinned
    }
    if (editingId.value) {
      if (!(await newsStore.update(editingId.value, payload))) return
    } else {
      if (!(await newsStore.add(payload))) return
      page.value = 1
    }
    await loadNews()
    drawerVisible.value = false
  } finally {
    saving.value = false
  }
}

function handleCancel(): void {
  drawerVisible.value = false
}

async function toggleTop(news: News, pinned: boolean): Promise<void> {
  if (await newsStore.setTop(news.id, pinned)) {
    await loadNews()
  }
}

function removeNews(news: News): void {
  Modal.confirm({
    title: '确认删除',
    content: `确定删除资讯「${news.title}」吗？`,
    okText: '删除',
    cancelText: '取消',
    okButtonProps: { status: 'danger' },
    onOk: async () => {
      if (await newsStore.remove(news.id)) {
        Message.success('已删除')
        await loadNews()
      }
    }
  })
}
</script>

<style lang="less" scoped>
.page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 16px;
}

.page-title {
  margin: 0;
  font-size: 20px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

@media (max-width: 599px) {
  .cell-title {
    width: 100%;
  }

  .cell-title-text {
    font-size: 17px;
    line-height: 26px;
    font-weight: 500;
  }

  .page-head {
    gap: 12px;
  }

  .page-head :deep(.arco-btn) {
    height: 40px;
    font-size: 14px;
  }

  .cell-time {
    font-size: 12px;
    line-height: 20px;
  }

  .row-actions :deep(.arco-btn-text) {
    height: 32px;
    font-size: 14px;
  }
}

.cell-cover {
  width: 40px;
  height: 40px;
  margin: 0 auto;
  border-radius: 10px;
  background: #f2f3f5;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 20px;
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

.cell-title-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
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
</style>
