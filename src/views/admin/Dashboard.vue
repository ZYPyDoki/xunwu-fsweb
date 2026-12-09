<!--
  src/views/admin/Dashboard.vue
  职责：后台工作台 —— 4 个统计卡片（物品/用户/资讯/帖子）、
        ECharts 近 7 天发布量柱状图（寻物/招领双系列）、
        物品分类占比饼图、最新操作日志 a-list。
  依赖 store：useAdminStore（fetchOverview/fetchLogs）
  依赖组件：Arco a-grid/a-card/a-statistic/a-list/a-tag/a-spin；
            echarts/core 按需注册 BarChart/PieChart
-->
<template>
  <div class="dashboard">
    <h2 class="page-title">工作台</h2>

    <a-spin :loading="loading" style="display: block">
      <!-- 统计卡片 -->
      <a-grid :cols="{ xs: 2, sm: 2, md: 4 }" :col-gap="12" :row-gap="12">
        <a-grid-item v-for="card in statCards" :key="card.title" :span="{ xs: 1, sm: 1, md: 1 }">
          <a-card class="stat-card" :bordered="false" :body-style="{ padding: '20px' }">
            <div class="stat-icon" :style="{ backgroundColor: card.bg, color: card.color }">
              {{ card.icon }}
            </div>
            <a-statistic :title="card.title" :value="card.value" :value-from="0" />
            <div class="stat-extra">{{ card.extra }}</div>
          </a-card>
        </a-grid-item>
      </a-grid>

      <!-- 图表区 -->
      <a-grid :cols="{ xs: 1, md: 3 }" :col-gap="16" :row-gap="16" class="chart-grid">
        <a-grid-item :span="{ xs: 1, md: 2 }">
          <a-card :bordered="false" :body-style="{ padding: '16px 20px' }">
            <div class="chart-title">近 7 天物品发布量</div>
            <div ref="barChartRef" class="chart-bar" />
          </a-card>
        </a-grid-item>
        <a-grid-item :span="{ xs: 1, md: 1 }">
          <a-card :bordered="false" :body-style="{ padding: '16px 20px' }">
            <div class="chart-title">物品分类占比</div>
            <div ref="pieChartRef" class="chart-pie" />
          </a-card>
        </a-grid-item>
      </a-grid>

      <!-- 最新日志 -->
      <a-card
        :bordered="false"
        :body-style="{ padding: '8px 20px 16px' }"
        class="latest-card"
      >
        <template #title>
          <span class="chart-title">最新操作日志</span>
        </template>
        <template #extra>
          <a-button type="text" size="small" @click="router.push('/admin/logs')">
            查看全部
          </a-button>
        </template>
        <a-list :bordered="false" :data="latestLogs">
          <template #item="{ item }">
            <a-list-item class="log-item">
              <a-tag :color="actionColor(item.action)" size="small">
                {{ actionLabel(item.action) }}
              </a-tag>
              <span class="log-detail">{{ item.detail }}</span>
              <span class="log-time">{{ formatFullTime(item.createdAt) }}</span>
            </a-list-item>
          </template>
          <template #empty>
            <a-empty description="暂无操作日志" />
          </template>
        </a-list>
      </a-card>
    </a-spin>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import { useResizeObserver } from '@vueuse/core'
import * as echarts from 'echarts/core'
import { BarChart, PieChart } from 'echarts/charts'
import {
  GridComponent,
  TooltipComponent,
  LegendComponent
} from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
import { useAdminStore } from '@/stores/admin'
import { actionLabel, actionColor, formatFullTime } from '@/utils/admin'
import type { OperationLog } from '@/types'

echarts.use([
  BarChart,
  PieChart,
  GridComponent,
  TooltipComponent,
  LegendComponent,
  CanvasRenderer
])

const router = useRouter()
const adminStore = useAdminStore()

const loading = ref(false)
const latestLogs = ref<OperationLog[]>([])

const barChartRef = ref<HTMLDivElement | null>(null)
const pieChartRef = ref<HTMLDivElement | null>(null)
// ECharts 实例为非响应式，使用 shallowRef 避免代理干扰
const barChart = shallowRef<echarts.ECharts | null>(null)
const pieChart = shallowRef<echarts.ECharts | null>(null)

const statCards = computed(() => {
  const o = adminStore.overview
  return [
    {
      title: '物品总数',
      value: o?.itemTotal ?? 0,
      icon: '📦',
      color: '#1456F0',
      bg: '#F0F4FF',
      extra: o
        ? `进行中 ${o.activeCount} · 已找回 ${o.resolvedCount} · 下架 ${o.offlineCount}`
        : '—'
    },
    {
      title: '注册用户',
      value: o?.userTotal ?? 0,
      icon: '👥',
      color: '#0FC6C2',
      bg: '#E8FFFB',
      extra: o ? `封禁账号 ${o.bannedCount} 个` : '—'
    },
    {
      title: '校园资讯',
      value: o?.newsTotal ?? 0,
      icon: '📰',
      color: '#FF7D00',
      bg: '#FFF7E8',
      extra: '已发布资讯条数'
    },
    {
      title: '论坛帖子',
      value: o?.postTotal ?? 0,
      icon: '💬',
      color: '#722ED1',
      bg: '#F5E8FF',
      extra: o ? `回复 ${o.replyTotal} 条` : '—'
    }
  ]
})

function renderBarChart(): void {
  if (!barChartRef.value || !adminStore.overview) return
  if (!barChart.value) barChart.value = echarts.init(barChartRef.value)
  const trend = adminStore.overview.weeklyTrend
  barChart.value.setOption({
    tooltip: { trigger: 'axis', axisPointer: { type: 'shadow' } },
    legend: { data: ['寻物启事', '招领信息'], right: 0, top: 0 },
    grid: { left: 32, right: 16, top: 40, bottom: 28 },
    xAxis: {
      type: 'category',
      data: trend.map((day) => day.date),
      axisLine: { lineStyle: { color: '#E5E6EB' } },
      axisLabel: { color: '#8F959E' }
    },
    yAxis: {
      type: 'value',
      minInterval: 1,
      splitLine: { lineStyle: { color: '#F2F3F5' } },
      axisLabel: { color: '#8F959E' }
    },
    series: [
      {
        name: '寻物启事',
        type: 'bar',
        data: trend.map((day) => day.lost),
        itemStyle: { color: '#FF7D00', borderRadius: [4, 4, 0, 0] },
        barWidth: 14
      },
      {
        name: '招领信息',
        type: 'bar',
        data: trend.map((day) => day.found),
        itemStyle: { color: '#1456F0', borderRadius: [4, 4, 0, 0] },
        barWidth: 14
      }
    ]
  })
}

function renderPieChart(): void {
  if (!pieChartRef.value || !adminStore.overview) return
  if (!pieChart.value) pieChart.value = echarts.init(pieChartRef.value)
  const dist = adminStore.overview.categoryDist
  pieChart.value.setOption({
    tooltip: { trigger: 'item', formatter: '{b}: {c} 件 ({d}%)' },
    legend: { bottom: 0, icon: 'circle', textStyle: { color: '#646A73' } },
    color: ['#1456F0', '#0FC6C2', '#722ED1', '#FF811A', '#F7BA1E', '#8F959E'],
    series: [
      {
        name: '物品分类',
        type: 'pie',
        radius: ['42%', '66%'],
        center: ['50%', '44%'],
        avoidLabelOverlap: true,
        label: { show: false },
        data: dist.map((entry) => ({ name: entry.category, value: entry.count }))
      }
    ]
  })
}

function handleResize(): void {
  barChart.value?.resize()
  pieChart.value?.resize()
}

// 容器尺寸变化（栅格布局完成、侧栏折叠、窗口缩放）时自动重绘
useResizeObserver(barChartRef, () => barChart.value?.resize())
useResizeObserver(pieChartRef, () => pieChart.value?.resize())

onMounted(async () => {
  loading.value = true
  try {
    await adminStore.fetchOverview()
    const page = await adminStore.fetchLogs({ page: 1, pageSize: 6 })
    latestLogs.value = page.items
    await nextTick()
    // 延迟两帧，等待 a-grid 栅格布局稳定后再初始化，避免画布宽度为 0
    setTimeout(() => {
      renderBarChart()
      renderPieChart()
    }, 150)
    window.addEventListener('resize', handleResize)
  } finally {
    loading.value = false
  }
})

onBeforeUnmount(() => {
  window.removeEventListener('resize', handleResize)
  barChart.value?.dispose()
  pieChart.value?.dispose()
})
</script>

<style lang="less" scoped>
.dashboard {
  max-width: 1200px;
  margin: 0 auto;
}

.page-title {
  margin: 0 0 16px;
  font-size: 20px;
  line-height: 30px;
  font-weight: 600;
  color: @text-primary;
}

.stat-card {
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.stat-icon {
  float: right;
  width: 44px;
  height: 44px;
  border-radius: 8px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 22px;
}

.stat-extra {
  margin-top: 8px;
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
}

.chart-grid {
  margin-top: 16px;
}

.chart-title {
  font-size: 17px;
  line-height: 26px;
  font-weight: 500;
  color: @text-primary;
}

:deep(.arco-card-header) {
  border-bottom: none;
  padding-bottom: 0;
}

.chart-bar {
  width: 100%;
  height: 300px;
}

.chart-pie {
  width: 100%;
  height: 300px;
}

.latest-card {
  margin-top: 16px;
  border-radius: @card-radius;
  box-shadow: @shadow-card;
}

.log-item {
  display: flex;
  align-items: center;
  gap: 12px;
}

.log-detail {
  flex: 1;
  font-size: 14px;
  color: @text-primary;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.log-time {
  font-size: 12px;
  line-height: 20px;
  color: @text-tertiary;
  white-space: nowrap;
}

@media (max-width: 599px) {
  .stat-card :deep(.arco-card-body) {
    padding: 12px !important;
  }

  .stat-icon {
    width: 40px;
    height: 40px;
    border-radius: 8px;
    font-size: 20px;
  }

  .chart-bar,
  .chart-pie {
    height: 240px;
  }

  .log-item {
    flex-wrap: wrap;
    gap: 6px;
  }

  .log-detail {
    font-size: 14px;
    line-height: 22px;
  }
}
</style>
