<!--
  src/views/admin/LogViewer.vue
  职责：操作日志审计页 —— 操作类型 / 操作人 / 时间范围筛选、
        a-table 日志列表（时间/操作人/类型/目标/详情）、分页、
        按当前筛选条件导出 CSV（Blob 下载，带 BOM）。
  依赖 store：useAdminStore（fetchLogs/logs/actionOptions）
  依赖组件：Arco a-table/a-select/a-input/a-range-picker/a-button/a-tag；
            utils/admin（动作映射、时间格式化、downloadCsv）
-->
<template>
  <div class="log-viewer">
    <div class="page-head">
      <h2 class="page-title">操作日志</h2>
      <a-button @click="exportCsv">
        <template #icon><IconExport /></template>
        导出 CSV
      </a-button>
    </div>

    <a-card :bordered="false" :body-style="{ padding: '16px 20px 20px' }">
      <!-- 筛选栏 -->
      <div class="filter-bar">
        <a-select
          v-model="filterAction"
          placeholder="操作类型"
          allow-clear
          style="width: 170px"
          @change="search"
        >
          <a-option
            v-for="action in adminStore.actionOptions"
            :key="action"
            :value="action"
          >
            {{ actionLabel(action) }}
          </a-option>
        </a-select>

        <a-input
          v-model="filterOperator"
          placeholder="操作人昵称或 ID"
          allow-clear
          style="width: 200px"
          @press-enter="search"
        />

        <a-range-picker
          v-model="dateRange"
          value-format="YYYY-MM-DD"
          style="width: 260px"
          @change="search"
          @clear="search"
        />

        <a-space>
          <a-button type="primary" @click="search">
            <template #icon><IconSearch /></template>
            查询
          </a-button>
          <a-button @click="resetFilter">重置</a-button>
        </a-space>
      </div>

      <a-table
        :data="logs"
        :columns="columns"
        :row-key="(record: OperationLog) => record.id"
        :loading="loading"
        :pagination="{
          current: page,
          pageSize,
          total,
          showTotal: true,
          showPageSize: true,
          size: 'small'
        }"
        :scroll="{ x: 960 }"
        size="small"
        @page-change="handlePageChange"
        @page-size-change="handlePageSizeChange"
      >
        <template #createdAt="{ record }">
          <span class="cell-time">{{ formatFullTime(record.createdAt) }}</span>
        </template>

        <template #operator="{ record }">
          {{ record.operatorName }}
          <span class="cell-operator-id">（{{ record.operatorId }}）</span>
        </template>

        <template #action="{ record }">
          <a-tag :color="actionColor(record.action)" size="small">
            {{ actionLabel(record.action) }}
          </a-tag>
        </template>

        <template #target="{ record }">
          <span class="cell-target">
            {{ TARGET_LABELS[record.targetType as OperationTarget] }} · {{ record.targetId }}
          </span>
        </template>

        <template #detail="{ record }">
          <span class="cell-detail">{{ record.detail }}</span>
        </template>
      </a-table>
    </a-card>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Message } from '@arco-design/web-vue'
import type { TableColumnData } from '@arco-design/web-vue/es/table/interface'
import { IconSearch, IconExport } from '@arco-design/web-vue/es/icon'
import { useAdminStore } from '@/stores/admin'
import {
  actionLabel,
  actionColor,
  formatFullTime,
  downloadCsv,
  TARGET_LABELS
} from '@/utils/admin'
import type { OperationLog, LogQuery, OperationTarget } from '@/types'

const PAGE_SIZE = 10

const adminStore = useAdminStore()

const filterAction = ref<string | undefined>(undefined)
const filterOperator = ref('')
const dateRange = ref<string[]>([])
const logs = ref<OperationLog[]>([])
const page = ref(1)
const pageSize = ref(PAGE_SIZE)
const total = ref(0)
const loading = ref(false)

const columns: TableColumnData[] = [
  { title: '时间', dataIndex: 'createdAt', slotName: 'createdAt', width: 160 },
  { title: '操作人', dataIndex: 'operator', slotName: 'operator', width: 200 },
  { title: '操作类型', dataIndex: 'action', slotName: 'action', width: 120 },
  { title: '操作目标', dataIndex: 'target', slotName: 'target', width: 170, ellipsis: true, tooltip: true },
  { title: '详情', dataIndex: 'detail', slotName: 'detail', ellipsis: true, tooltip: true }
]

/** 由筛选表单构造查询参数 */
function buildQuery(targetPage: number, size: number): LogQuery {
  const query: LogQuery = {
    action: filterAction.value || undefined,
    operator: filterOperator.value.trim() || undefined,
    page: targetPage,
    pageSize: size
  }
  if (dateRange.value && dateRange.value.length === 2) {
    const [start, end] = dateRange.value
    if (start) query.startTime = new Date(`${start}T00:00:00`).getTime()
    if (end) query.endTime = new Date(`${end}T00:00:00`).getTime()
  }
  return query
}

async function load(): Promise<void> {
  loading.value = true
  try {
    const result = await adminStore.fetchLogs(buildQuery(page.value, pageSize.value))
    logs.value = result.items
    total.value = result.total
  } finally {
    loading.value = false
  }
}

function search(): void {
  page.value = 1
  load()
}

function resetFilter(): void {
  filterAction.value = undefined
  filterOperator.value = ''
  dateRange.value = []
  page.value = 1
  load()
}

function handlePageChange(next: number): void {
  page.value = next
  load()
}

function handlePageSizeChange(size: number): void {
  pageSize.value = size
  page.value = 1
  load()
}

/** 导出当前筛选条件下的全部日志（不分页） */
async function exportCsv(): Promise<void> {
  // pageSize 给大数取全量
  const result = await adminStore.fetchLogs({ ...buildQuery(1, 100000), page: 1 })
  if (result.items.length === 0) {
    Message.warning('当前筛选条件下没有可导出的日志')
    return
  }
  const headers = ['时间', '操作人', '操作人ID', '操作类型', '对象类型', '对象ID', '详情']
  const rows = result.items.map((log) => [
    formatFullTime(log.createdAt),
    log.operatorName,
    log.operatorId,
    actionLabel(log.action),
    TARGET_LABELS[log.targetType],
    log.targetId,
    log.detail
  ])
  const stamp = formatFullTime(Date.now()).replace(/[: ]/g, '-')
  downloadCsv(`操作日志_${stamp}`, headers, rows)
  Message.success(`已导出 ${rows.length} 条日志`)
}

onMounted(load)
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

.filter-bar {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  margin-bottom: 16px;
}

@media (max-width: 599px) {
  .page-head {
    gap: 12px;
  }

  .filter-bar {
    gap: 8px;
  }

  .filter-bar :deep(.arco-select),
  .filter-bar :deep(.arco-input) {
    width: 100% !important;
  }

  .cell-detail {
    flex: 1 1 100%;
    font-size: 14px;
    line-height: 22px;
  }
}

.cell-time {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
  white-space: nowrap;
}

.cell-operator-id {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.cell-target {
  font-size: 14px;
  line-height: 22px;
  color: @text-primary;
  white-space: nowrap;
}

.cell-detail {
  font-size: 14px;
  line-height: 22px;
  color: @text-primary;
}
</style>
