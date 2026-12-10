<!--
  src/views/admin/ClaimManage.vue
  职责：后台认领核验管理 —— 查看全部认领申请，按状态筛选，执行核验（通过 / 拒绝）
        与归还归档。敏感物品的隐藏特征回答只在这里与发布者端可见。
  依赖 store：useClaimStore
  注册：在 src/router/index.ts 注册 { path: '/admin/claims', name: 'admin-claims' }。
-->
<template>
  <div class="claim-manage">
    <a-card :bordered="false" :body-style="{ padding: '16px 20px 20px' }">
      <div class="filter-bar">
        <a-select v-model="status" style="width: 140px" @change="resetPage">
          <a-option value="all">全部状态</a-option>
          <a-option value="pending">待核验</a-option>
          <a-option value="approved">核验通过</a-option>
          <a-option value="returned">已归还归档</a-option>
          <a-option value="rejected">未通过</a-option>
          <a-option value="cancelled">已撤回</a-option>
        </a-select>
        <a-button @click="load">刷新</a-button>
      </div>

      <a-table
        :data="claims"
        :columns="columns"
        :row-key="(record: Claim) => record.id"
        :pagination="{
          current: page,
          pageSize: PAGE_SIZE,
          total,
          showTotal: true,
          size: 'small'
        }"
        :scroll="{ x: 960 }"
        size="small"
        @page-change="handlePageChange"
      >
        <template #item="{ record }">
          <a class="cell-link" @click="viewItem(record.itemId)">
            {{ record.itemTitle || record.itemId }}
          </a>
        </template>

        <template #claimant="{ record }">
          {{ record.claimantName || record.claimantId }}
        </template>

        <template #evidence="{ record }">
          <div class="cell-evidence">
            <span>{{ record.evidence }}</span>
            <span v-if="record.secretAnswer" class="cell-secret">
              隐藏特征回答：{{ record.secretAnswer }}
            </span>
          </div>
        </template>

        <template #status="{ record }">
          <a-tag :color="claimStatusMeta(record.status).color" size="small">
            {{ claimStatusMeta(record.status).text }}
          </a-tag>
        </template>

        <template #createdAt="{ record }">
          <span class="cell-time">{{ formatFullTime(record.createdAt) }}</span>
        </template>

        <template #operations="{ record }">
          <div class="row-actions">
            <a-button
              v-if="record.status === 'pending'"
              type="text"
              size="mini"
              @click="review(record, 'approve')"
            >
              通过
            </a-button>
            <a-button
              v-if="record.status === 'pending'"
              type="text"
              size="mini"
              status="danger"
              @click="review(record, 'reject')"
            >
              拒绝
            </a-button>
            <a-button
              v-if="record.status === 'approved'"
              type="text"
              size="mini"
              @click="confirmReturn(record)"
            >
              确认归还
            </a-button>
          </div>
        </template>
      </a-table>
    </a-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Modal } from '@arco-design/web-vue'
import type { TableColumnData } from '@arco-design/web-vue/es/table/interface'
import { useClaimStore } from '@/stores/claim'
import { claimStatusMeta } from '@/utils/item'
import { formatFullTime } from '@/utils/admin'
import type { Claim } from '@/types'

const PAGE_SIZE = 10

const router = useRouter()
const claimStore = useClaimStore()

const claims = ref<Claim[]>([])
const total = ref(0)
const page = ref(1)
const status = ref('all')

const columns: TableColumnData[] = [
  { title: '物品', dataIndex: 'item', slotName: 'item', width: 180, ellipsis: true, tooltip: true },
  { title: '申请人', dataIndex: 'claimant', slotName: 'claimant', width: 100 },
  { title: '特征描述', dataIndex: 'evidence', slotName: 'evidence', width: 280 },
  { title: '状态', dataIndex: 'status', slotName: 'status', width: 120 },
  { title: '申请时间', dataIndex: 'createdAt', slotName: 'createdAt', width: 134 },
  { title: '操作', dataIndex: 'operations', slotName: 'operations', width: 140 }
]

async function load(): Promise<void> {
  const result = await claimStore.fetchAdmin(status.value, page.value, PAGE_SIZE)
  claims.value = result.claims
  total.value = result.total
}

onMounted(load)

function resetPage(): void {
  page.value = 1
  void load()
}

function handlePageChange(next: number): void {
  page.value = next
  void load()
}

function viewItem(id: string): void {
  router.push(`/item/${id}`)
}

function review(claim: Claim, action: 'approve' | 'reject'): void {
  Modal.confirm({
    title: action === 'approve' ? '通过核验' : '拒绝申请',
    content:
      action === 'approve'
        ? '通过后物品锁定为「已认领」，其他申请自动拒绝。请确认特征无误。'
        : '拒绝后申请人会收到通知。',
    okText: action === 'approve' ? '确认通过' : '确认拒绝',
    cancelText: '取消',
    onOk: async () => {
      if (await claimStore.review(claim.id, action)) await load()
    }
  })
}

function confirmReturn(claim: Claim): void {
  Modal.confirm({
    title: '确认归还并归档',
    content: '确认物品已交还失主？确认后物品归档，流程结束。',
    okText: '确认归还',
    cancelText: '取消',
    onOk: async () => {
      if (await claimStore.confirmReturn(claim.id)) await load()
    }
  })
}
</script>

<style lang="less" scoped>
.filter-bar {
  display: flex;
  gap: 12px;
  margin-bottom: 12px;
}

.cell-link {
  color: @primary-color;
  cursor: pointer;
}

.cell-evidence {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 13px;
  line-height: 20px;
  color: @text-secondary;
  word-break: break-all;
}

.cell-secret {
  color: @text-primary;
}

.cell-time {
  font-size: 12px;
  color: @text-tertiary;
}

.row-actions {
  display: flex;
  gap: 4px;
}
</style>
