<!--
  src/views/admin/ItemManage.vue
  职责：物品管理页 —— 类型/状态/关键词筛选、a-table 物品列表
        （ID/标题/类型/分类/发布者/地点/状态/时间/操作）、查看详情弹窗、
        置顶/标记已找回/下架/上架/删除、多选批量下架与批量删除；
        所有管理操作写 adminStore 日志，危险操作 Modal.confirm 二次确认。
  依赖 store：useItemStore、useUserStore、useAdminStore
  依赖组件：Arco a-table/a-select/a-input-search/a-button/a-tag/a-modal/
            a-descriptions/a-checkbox；Arco Modal.confirm/Message
-->
<template>
  <div class="item-manage">
    <h2 class="page-title">物品管理</h2>

    <a-card :bordered="false" :body-style="{ padding: '16px 20px 20px' }">
      <!-- 筛选栏 -->
      <div class="filter-bar">
        <a-select v-model="filterType" style="width: 120px" @change="resetPage">
          <a-option value="all">全部类型</a-option>
          <a-option value="lost">寻物启事</a-option>
          <a-option value="found">招领信息</a-option>
        </a-select>
        <a-select v-model="filterStatus" style="width: 120px" @change="resetPage">
          <a-option value="all">全部状态</a-option>
          <a-option value="active">进行中</a-option>
          <a-option value="resolved">已认领</a-option>
          <a-option value="archived">已归档</a-option>
          <a-option value="offline">已下架</a-option>
        </a-select>
        <a-input-search
          v-model="keyword"
          placeholder="搜索标题、地点、描述"
          style="width: 240px"
          allow-clear
          @search="resetPage"
          @clear="resetPage"
        />
      </div>

      <!-- 批量操作栏 -->
      <div v-if="selectedKeys.length > 0" class="batch-bar">
        <span>已选 {{ selectedKeys.length }} 项</span>
        <a-space>
          <a-button size="small" @click="batchOffline">批量下架</a-button>
          <a-button size="small" status="danger" @click="batchDelete">
            批量删除
          </a-button>
          <a-button size="small" type="text" @click="selectedKeys = []">
            取消选择
          </a-button>
        </a-space>
      </div>

      <a-table
        :data="pagedData"
        :columns="columns"
        :row-key="(record: LostItem) => record.id"
        :selected-keys="selectedKeys"
        :row-selection="{ type: 'checkbox', showCheckedAll: true, width: 48 }"
        :pagination="{
          current: page,
          pageSize: PAGE_SIZE,
          total,
          showTotal: true,
          size: 'small'
        }"
        :scroll="{ x: 1088 }"
        size="small"
        @page-change="handlePageChange"
        @selection-change="handleSelectionChange"
      >
        <template #title="{ record }">
          <div class="cell-title">
            <IconPushpin v-if="record.pinned" class="cell-pin" />
            <span class="cell-title-text">{{ record.title }}</span>
          </div>
        </template>

        <template #type="{ record }">
          <a-tag :color="record.type === 'lost' ? 'orange' : 'blue'" size="small">
            {{ ITEM_TYPE_LABELS[record.type as ItemType] }}
          </a-tag>
        </template>

        <template #category="{ record }">
          <span>{{ CATEGORY_EMOJI[record.category] }} {{ record.category }}</span>
        </template>

        <template #publisher="{ record }">
          {{ publisherName(record.publisherId) }}
        </template>

        <template #status="{ record }">
          <a-tag :color="ITEM_STATUS_COLORS[record.status as ItemStatus]" size="small">
            {{ ITEM_STATUS_LABELS[record.status as ItemStatus] }}
          </a-tag>
        </template>

        <template #createdAt="{ record }">
          <span class="cell-time">{{ formatFullTime(record.createdAt) }}</span>
        </template>

        <template #operations="{ record }">
          <!-- 直接操作 ≤3：查看 / 置顶 / 更多（其余收进下拉面板） -->
          <div class="row-actions">
            <a-button type="text" size="mini" @click="viewItem(record)">查看</a-button>
            <a-button type="text" size="mini" @click="togglePinned(record)">
              {{ record.pinned ? '取消置顶' : '置顶' }}
            </a-button>
            <a-dropdown trigger="click">
              <a-button type="text" size="mini">更多</a-button>
              <template #content>
                <a-doption
                  v-if="record.status === 'active' || record.status === 'resolved'"
                  @click="offlineItem(record)"
                >
                  下架
                </a-doption>
                <a-doption
                  v-else-if="record.status === 'offline'"
                  @click="onlineItem(record)"
                >
                  重新上架
                </a-doption>
                <a-doption class="action-danger" @click="deleteItem(record)">
                  删除
                </a-doption>
              </template>
            </a-dropdown>
          </div>
        </template>
      </a-table>
    </a-card>

    <!-- 物品详情弹窗 -->
    <a-modal v-model:visible="detailVisible" :title="detailItem?.title" :footer="false">
      <a-descriptions
        v-if="detailItem"
        :column="1"
        size="small"
        :data="detailDescriptions"
        bordered
      />
    </a-modal>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { watchDebounced } from '@vueuse/core'
import { Modal } from '@arco-design/web-vue'
import { IconPushpin } from '@arco-design/web-vue/es/icon'
import type { TableColumnData } from '@arco-design/web-vue/es/table/interface'
import type { DescData } from '@arco-design/web-vue/es/descriptions/interface'
import { useItemStore } from '@/stores/item'
import { useUserStore } from '@/stores/user'
import {
  CATEGORY_EMOJI,
  ITEM_TYPE_LABELS,
  ITEM_STATUS_LABELS,
  ITEM_STATUS_COLORS,
  formatFullTime
} from '@/utils/admin'
import type { LostItem, ItemType, ItemStatus } from '@/types'

const PAGE_SIZE = 8

const itemStore = useItemStore()
const userStore = useUserStore()

const filterType = ref<ItemType | 'all'>('all')
const filterStatus = ref<ItemStatus | 'all'>('all')
const keyword = ref('')
const page = ref(1)
const total = ref(0)
const selectedKeys = ref<string[]>([])

const detailVisible = ref(false)
const detailItem = ref<LostItem | null>(null)

const columns: TableColumnData[] = [
  { title: 'ID', dataIndex: 'id', width: 72 },
  { title: '标题', dataIndex: 'title', slotName: 'title', width: 190, ellipsis: true, tooltip: true },
  { title: '类型', dataIndex: 'type', slotName: 'type', width: 76 },
  { title: '分类', dataIndex: 'category', slotName: 'category', width: 88 },
  { title: '发布者', dataIndex: 'publisher', slotName: 'publisher', width: 88 },
  { title: '地点', dataIndex: 'location', width: 104, ellipsis: true, tooltip: true },
  { title: '状态', dataIndex: 'status', slotName: 'status', width: 84 },
  { title: '发布时间', dataIndex: 'createdAt', slotName: 'createdAt', width: 134 },
  { title: '操作', dataIndex: 'operations', slotName: 'operations', width: 200 }
]

const pagedData = computed(() => itemStore.items)

async function loadItems(): Promise<void> {
  const result = await itemStore.fetchAdminItems({
    type: filterType.value,
    status: filterStatus.value,
    keyword: keyword.value,
    page: page.value,
    pageSize: PAGE_SIZE
  })
  total.value = result.total
  selectedKeys.value = []
}

onMounted(loadItems)
watch([filterType, filterStatus], () => {
  page.value = 1
  void loadItems()
})
watchDebounced(
  keyword,
  () => {
    page.value = 1
    void loadItems()
  },
  { debounce: 300 }
)

const detailDescriptions = computed<DescData[]>(() => {
  const item = detailItem.value
  if (!item) return []
  return [
    { label: 'ID', value: item.id },
    { label: '类型', value: ITEM_TYPE_LABELS[item.type] },
    { label: '分类', value: `${CATEGORY_EMOJI[item.category]} ${item.category}` },
    { label: '状态', value: ITEM_STATUS_LABELS[item.status] },
    { label: '地点', value: item.location },
    { label: '事发时间', value: new Date(item.time).toLocaleString('zh-CN') },
    { label: '有效期至', value: item.expiresAt ? formatFullTime(item.expiresAt) : '未设置' },
    { label: '联系方式', value: item.contact },
    { label: '发布者', value: publisherName(item) },
    { label: '描述', value: item.description },
    ...(item.sensitive
      ? [{ label: '敏感物品', value: '是（公开侧隐藏关键特征与图片）' }]
      : []),
    ...(item.sensitive && item.secret
      ? [{ label: '隐藏特征', value: item.secret }]
      : []),
    ...(item.offlineReason === 'expired'
      ? [{ label: '下架原因', value: '超期自动下架' }]
      : [])
  ]
})

function publisherName(item: LostItem): string {
  return item.publisherName ?? userStore.userById(item.publisherId)?.nickname ?? item.publisherId
}

function resetPage(): void {
  page.value = 1
}

function handlePageChange(next: number): void {
  page.value = next
  void loadItems()
}

function handleSelectionChange(keys: (string | number)[]): void {
  selectedKeys.value = keys.map(String)
}

function viewItem(item: LostItem): void {
  detailItem.value = item
  detailVisible.value = true
}

async function togglePinned(item: LostItem): Promise<void> {
  const next = !item.pinned
  if (await itemStore.setPinned(item.id, next)) {
    await loadItems()
  }
}

function offlineItem(item: LostItem): void {
  Modal.confirm({
    title: '确认下架',
    content: `确定下架「${item.title}」吗？下架后前台将不再展示。`,
    okText: '下架',
    cancelText: '取消',
    okButtonProps: { status: 'warning' },
    onOk: async () => {
      if (await itemStore.setStatus(item.id, 'offline')) {
        await loadItems()
      }
    }
  })
}

async function onlineItem(item: LostItem): Promise<void> {
  if (await itemStore.setStatus(item.id, 'active')) {
    await loadItems()
  }
}

function deleteItem(item: LostItem): void {
  Modal.confirm({
    title: '确认删除',
    content: `确定删除「${item.title}」吗？删除后不可恢复。`,
    okText: '删除',
    cancelText: '取消',
    okButtonProps: { status: 'danger' },
    onOk: async () => {
      if (await itemStore.remove(item.id)) {
        await loadItems()
      }
    }
  })
}

function batchOffline(): void {
  Modal.confirm({
    title: '批量下架',
    content: `确定下架选中的 ${selectedKeys.value.length} 条物品吗？`,
    okText: '批量下架',
    cancelText: '取消',
    okButtonProps: { status: 'warning' },
    onOk: async () => {
      if (await itemStore.batchSetStatus(selectedKeys.value, 'offline')) {
        await loadItems()
      }
    }
  })
}

function batchDelete(): void {
  Modal.confirm({
    title: '批量删除',
    content: `确定删除选中的 ${selectedKeys.value.length} 条物品吗？删除后不可恢复。`,
    okText: '批量删除',
    cancelText: '取消',
    okButtonProps: { status: 'danger' },
    onOk: async () => {
      const ids = [...selectedKeys.value]
      if (await itemStore.batchRemove(ids)) {
        await loadItems()
      }
    }
  })
}
</script>

<style lang="less" scoped>
.page-title {
  margin: 0 0 16px;
  font-size: 20px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 16px;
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

  .filter-bar {
    gap: 8px;
  }

  .filter-bar :deep(.arco-select),
  .filter-bar :deep(.arco-input-search) {
    width: 100% !important;
  }

  .batch-bar {
    flex-wrap: wrap;
    gap: 8px;
    font-size: 14px;
    line-height: 22px;
  }

  .row-actions :deep(.arco-btn-text) {
    height: 32px;
    font-size: 14px;
  }
}

.batch-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 8px 12px;
  margin-bottom: 12px;
  background: #f0f4ff;
  border-radius: 8px;
  font-size: 14px;
  line-height: 22px;
  color: @primary-color;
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
  white-space: nowrap;

  :deep(.arco-btn-text) {
    padding: 0 4px;
    height: 24px;
  }
}

.action-danger {
  color: var(--lf-danger);
}
</style>
