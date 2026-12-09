<!--
  src/views/admin/UserManage.vue
  职责：用户管理页 —— 角色/状态/关键词筛选、a-table 用户列表
        （头像+姓名/学号/学院/班级/角色/发布数/封禁状态/操作）、
        封禁-解封 switch（禁止封禁自己与其他管理员）、用户详情弹窗；
        封禁操作写 adminStore 日志。密码登录已移除，不再提供重置密码。
  依赖 store：useUserStore、useItemStore、useForumStore、useAdminStore
  依赖组件：Arco a-table/a-select/a-input-search/a-button/a-tag/a-switch/
            a-modal/a-descriptions/a-avatar；Arco Modal/Message
-->
<template>
  <div class="user-manage">
    <h2 class="page-title">用户管理</h2>

    <a-card :bordered="false" :body-style="{ padding: '16px 20px 20px' }">
      <!-- 筛选栏 -->
      <div class="filter-bar">
        <a-select v-model="filterRole" style="width: 130px" @change="resetPage">
          <a-option value="all">全部角色</a-option>
          <a-option value="admin">管理员</a-option>
          <a-option value="student">学生</a-option>
        </a-select>
        <a-select v-model="filterStatus" style="width: 130px" @change="resetPage">
          <a-option value="all">全部状态</a-option>
          <a-option value="normal">正常</a-option>
          <a-option value="banned">已封禁</a-option>
        </a-select>
        <a-input-search
          v-model="keyword"
          placeholder="搜索姓名、学号、学院"
          style="width: 240px"
          allow-clear
          @search="resetPage"
          @clear="resetPage"
        />
      </div>

      <a-table
        :data="pagedData"
        :columns="columns"
        :row-key="(record: User) => record.id"
        :pagination="{
          current: page,
          pageSize: PAGE_SIZE,
          total,
          showTotal: true,
          size: 'small'
        }"
        :scroll="{ x: 1080 }"
        size="small"
        @page-change="handlePageChange"
      >
        <template #name="{ record }">
          <div class="cell-user">
            <a-avatar :size="30" :style="{ backgroundColor: pickAvatarColor(record.id) }">
              {{ pickAvatarEmoji(record.id) }}
            </a-avatar>
            <span class="cell-name">{{ record.nickname }}</span>
          </div>
        </template>

        <template #role="{ record }">
          <a-tag :color="record.role === 'admin' ? 'red' : 'blue'" size="small">
            {{ record.role === 'admin' ? '管理员' : '学生' }}
          </a-tag>
        </template>

        <template #publishCount="{ record }">
          {{ publishCount(record) }}
        </template>

        <template #status="{ record }">
          <a-tooltip
            :content="isSwitchDisabled(record) ? '不可封禁管理员或自己' : ''"
          >
            <a-switch
              :model-value="record.status === 'normal'"
              :disabled="isSwitchDisabled(record)"
              checked-text="正常"
              unchecked-text="封禁"
              @change="(value: string | number | boolean) => handleBanChange(record, Boolean(value))"
            />
          </a-tooltip>
        </template>

        <template #operations="{ record }">
          <div class="row-actions">
            <a-button type="text" size="mini" @click="viewUser(record)">详情</a-button>
          </div>
        </template>
      </a-table>
    </a-card>

    <!-- 用户详情弹窗 -->
    <a-modal v-model:visible="detailVisible" title="用户详情" :footer="false">
      <a-descriptions
        v-if="detailUser"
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
import { Modal, Message } from '@arco-design/web-vue'
import type { TableColumnData } from '@arco-design/web-vue/es/table/interface'
import type { DescData } from '@arco-design/web-vue/es/descriptions/interface'
import { useUserStore } from '@/stores/user'
import { pickAvatarEmoji, pickAvatarColor } from '@/utils/forum'
import type { User, UserRole, UserStatus } from '@/types'

const PAGE_SIZE = 10

const userStore = useUserStore()

const filterRole = ref<UserRole | 'all'>('all')
const filterStatus = ref<UserStatus | 'all'>('all')
const keyword = ref('')
const page = ref(1)
const total = ref(0)

const detailVisible = ref(false)
const detailUser = ref<User | null>(null)

const columns: TableColumnData[] = [
  { title: '姓名', dataIndex: 'name', slotName: 'name', width: 150 },
  { title: '学号', dataIndex: 'studentId', width: 110 },
  { title: '学院', dataIndex: 'college', width: 160, ellipsis: true, tooltip: true },
  { title: '班级', dataIndex: 'className', width: 120 },
  { title: '角色', dataIndex: 'role', slotName: 'role', width: 90 },
  { title: '发布数', dataIndex: 'publishCount', slotName: 'publishCount', width: 80, align: 'center' },
  { title: '状态', dataIndex: 'status', slotName: 'status', width: 110 },
  { title: '操作', dataIndex: 'operations', slotName: 'operations', width: 150 }
]

const pagedData = computed(() => userStore.users)

async function loadUsers(): Promise<void> {
  const result = await userStore.fetchUsers({
    role: filterRole.value,
    status: filterStatus.value,
    keyword: keyword.value,
    page: page.value,
    pageSize: PAGE_SIZE
  })
  total.value = result.total
}

onMounted(loadUsers)
watch([filterRole, filterStatus], () => {
  page.value = 1
  void loadUsers()
})
watchDebounced(
  keyword,
  () => {
    page.value = 1
    void loadUsers()
  },
  { debounce: 300 }
)

const detailDescriptions = computed<DescData[]>(() => {
  const user = detailUser.value
  if (!user) return []
  return [
    { label: '用户 ID', value: user.id },
    { label: '姓名', value: user.nickname },
    { label: '学号', value: user.studentId },
    { label: '角色', value: user.role === 'admin' ? '管理员' : '学生' },
    { label: '学院', value: user.college },
    { label: '班级', value: user.className },
    {
      label: '状态',
      value: user.status === 'banned' ? '已封禁' : '正常'
    },
    { label: '联系方式', value: user.contact || '未填写' },
    { label: '发布数', value: `${publishCount(user)} 条（物品+帖子）` }
  ]
})

/** 发布数 = 物品数 + 帖子数（由服务端聚合后随用户列表返回） */
function publishCount(user: User): number {
  return (user.itemCount ?? 0) + (user.postCount ?? 0)
}

function isSwitchDisabled(user: User): boolean {
  // 禁止封禁自己和其他管理员
  return user.id === userStore.currentUserId || user.role === 'admin'
}

function resetPage(): void {
  page.value = 1
}

function handlePageChange(next: number): void {
  page.value = next
  void loadUsers()
}

function handleBanChange(user: User, normal: boolean): void {
  if (isSwitchDisabled(user)) {
    Message.warning('不可封禁管理员或当前登录账号')
    return
  }
  if (!normal) {
    // 正常 → 封禁
    Modal.confirm({
      title: '确认封禁',
      content: `确定封禁用户「${user.nickname}（${user.studentId}）」吗？封禁后该账号无法登录。`,
      okText: '封禁',
      cancelText: '取消',
      okButtonProps: { status: 'danger' },
      onOk: async () => {
        if (await userStore.setUserStatus(user.id, 'banned')) {
          await loadUsers()
        }
      },
      onCancel: () => {
        // switch 受控值绑定 record.status，取消后无需手动回滚（数据未变）
      }
    })
  } else {
    // 封禁 → 解封，直接生效
    void userStore.setUserStatus(user.id, 'normal').then(() => loadUsers())
  }
}

function viewUser(user: User): void {
  detailUser.value = user
  detailVisible.value = true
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
  .cell-user {
    width: 100%;
  }

  .cell-name {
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

  .row-actions :deep(.arco-btn) {
    height: 32px;
    font-size: 14px;
  }
}

.cell-user {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cell-name {
  font-size: 14px;
  color: @text-primary;
}

.row-actions {
  display: flex;
  align-items: center;
}
</style>
