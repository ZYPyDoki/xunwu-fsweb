/**
 * src/types/index.ts
 * 职责：集中定义全部业务 TypeScript 接口与枚举字面量联合类型。
 * 覆盖领域：user / item / news / forum(post+reply) / admin(log) / 筛选状态。
 * 字段与原型（A 方案 / M1 数据结构）保持一致，保证 localStorage 数据可迁移。
 */

/* ===================== 用户 ===================== */

export type UserRole = 'student' | 'admin'

/** 账号状态：正常 / 封禁 */
export type UserStatus = 'normal' | 'banned'

export interface User {
  /** 用户 ID，格式 u + 时间戳36进制 + 随机后缀；管理员为 u-admin */
  id: string
  /** 登录账号：学号（学生）或 admin（管理员） */
  studentId: string
  /** 昵称，默认“校园用户” */
  nickname: string
  /** 头像（dataURL 或 URL），预留字段 */
  avatar: string | null
  /** 角色：学生 / 管理员 */
  role: UserRole
  /** 学院 */
  college: string
  /** 班级 */
  className: string
  /** 账号状态 */
  status: UserStatus
  /** 联系方式（手机号或微信号），可选 */
  contact?: string
  /** 是否接收飞书私聊提醒（默认 true，用户可在个人中心关闭） */
  notifyFeishu?: boolean
  /** 创建时间戳（ms） */
  createdAt: number
  /** 后台用户列表附带的发布数（接口返回） */
  itemCount?: number
  /** 后台用户列表附带的发帖数（接口返回） */
  postCount?: number
}

/* ===================== 失物 / 招领物品 ===================== */

/** 物品类型：寻物启事 / 招领信息 */
export type ItemType = 'lost' | 'found'

/** 物品状态：进行中 / 已认领待归还 / 已归还归档 / 已下架 */
export type ItemStatus = 'active' | 'resolved' | 'offline' | 'archived'

/** 物品分类 */
export type ItemCategory = '证件' | '电子' | '书籍' | '衣物' | '钥匙' | '其他'

/** 下架原因：超期自动下架 / 手动下架 */
export type OfflineReason = '' | 'expired' | 'manual'

export interface LostItem {
  /** 唯一 ID，格式 LF + 时间戳 */
  id: string
  /** 寻物 / 招领 */
  type: ItemType
  /** 物品名称，≤30 字 */
  title: string
  /** 分类 */
  category: ItemCategory
  /** 描述，≤200 字 */
  description: string
  /** 地点，如“三教201”，≤50 字 */
  location: string
  /** 事发/拾获时间，ISO 字符串 */
  time: string
  /** 图片 base64（dataURL），无图为 null */
  image: string | null
  /** 联系方式（手机号或微信号） */
  contact: string
  /** 进行中 / 已认领 / 已归档 / 已下架 */
  status: ItemStatus
  /** 管理员置顶标记 */
  pinned: boolean
  /** 发布者用户 ID */
  publisherId: string
  /** 认领者用户 ID，未认领为 null */
  claimedBy: string | null
  /** 发布时间戳（ms） */
  createdAt: number
  /** 发布者昵称（接口返回，详情页展示用） */
  publisherName?: string
  /** 指定的企业内联系人飞书 openId（空串=未指定） */
  contactOpenId?: string
  /** 发布者飞书 openId（接口返回，端内一键私聊用） */
  publisherOpenId?: string
  /** 企业内联系人昵称（接口返回） */
  contactUserName?: string
  /** 敏感物品（证件、钱包等）：公开侧隐藏关键特征与图片，核验时再确认 */
  sensitive?: boolean
  /** 隐藏特征：仅发布者与管理员可见，用于认领核验防冒领 */
  secret?: string
  /** 超期自动下架时间戳（ms）；null 表示不设超期 */
  expiresAt?: number | null
  /** 下架原因（超期 / 手动） */
  offlineReason?: OfflineReason
  /** 归档时间戳（ms） */
  archivedAt?: number | null
}

/* ===================== 认领闭环（申请 → 核验 → 归还归档） ===================== */

/** 认领状态：待核验 / 核验通过 / 已拒绝 / 已归还归档 / 已撤销 */
export type ClaimStatus = 'pending' | 'approved' | 'rejected' | 'returned' | 'cancelled'

export interface Claim {
  id: string
  /** 认领的物品 ID */
  itemId: string
  /** 申请人用户 ID */
  claimantId: string
  /** 申请人描述的物品特征（公开侧不可见，仅发布者/管理员核验） */
  evidence: string
  /** 敏感物品的隐藏特征回答（仅发布者/管理员可见） */
  secretAnswer: string
  status: ClaimStatus
  /** 核验人用户 ID */
  reviewerId: string | null
  /** 核验备注 */
  reviewNote: string
  createdAt: number
  reviewedAt: number | null
  /** 归还确认时间戳 */
  returnedAt: number | null
  /** 申请人昵称（接口返回） */
  claimantName?: string
  /** 物品标题（接口返回） */
  itemTitle?: string
  itemType?: ItemType
  itemStatus?: ItemStatus
}

/* ===================== 自动匹配 ===================== */

/** 匹配来源：旧版规则 / 语义匹配（bge） / 向量匹配（Chinese-CLIP） */
export type MatchSource = 'legacy' | 'semantic' | 'vector'

export interface Match {
  id: string
  /** 较新的一条物品 */
  itemId: string
  /** 被匹配到的另一条物品 */
  targetId: string
  /** 匹配度 0-100 */
  score: number
  /** 命中原因，如「同分类：电子」「时间相近：相差 1 天」 */
  reasons: string[]
  /** 命中引擎来源，可同时包含 semantic 与 vector */
  sources?: MatchSource[]
  createdAt: number
}

/** 接口返回的匹配项：附带对方物品的公开摘要 */
export interface MatchCandidate {
  matchId: string
  score: number
  reasons: string[]
  sources?: MatchSource[]
  item: LostItem
}

/* ===================== 订阅（只有命中才推送） ===================== */

export interface Subscription {
  id: string
  userId: string
  /** 想收到的物品类型：寻物 / 招领 / 全部 */
  type: 'all' | ItemType
  /** 分类，all 为全部 */
  category: 'all' | ItemCategory
  /** 关键词（名称/描述命中） */
  keyword: string
  /** 地点关键词 */
  location: string
  enabled: boolean
  createdAt: number
}

/* ===================== 站内通知 ===================== */

/** 通知类型：匹配命中 / 新的认领申请 / 核验结果 / 归还归档 / 超期下架 */
export type NotificationType = 'match' | 'claim' | 'verify' | 'return' | 'expire'

export interface Notification {
  id: string
  userId: string
  type: NotificationType
  title: string
  content: string
  /** 关联物品 ID（点击跳转） */
  itemId: string | null
  read: boolean
  createdAt: number
}

/* ===================== 校园资讯 / 公告（newsStore） ===================== */

/** 资讯标签分类 */
export type NewsTag = '通知公告' | '校园活动' | '安全提醒' | '失物招领'

export interface News {
  id: string
  /** 标签分类（用于 chips 筛选与封面 emoji 映射） */
  tag: NewsTag
  /** 资讯标题 */
  title: string
  /** 摘要（卡片列表单行展示） */
  summary: string
  /** 正文（pre-wrap 渲染） */
  content: string
  /** 封面图（dataURL 或 URL）；为空时按标签展示 emoji 封面 */
  cover: string | null
  /** 发布者名称 */
  author: string
  /** 是否置顶 */
  pinned: boolean
  /** 阅读量 */
  views: number
  /** 发布时间戳（ms） */
  publishedAt: number
  createdAt: number
}

/** 资讯列表查询参数（newsStore.fetchList） */
export interface NewsQuery {
  /** 标签筛选，'all' 为全部 */
  tag?: 'all' | NewsTag
  /** 关键词（标题/摘要模糊匹配） */
  keyword?: string
  /** 页码，从 1 开始 */
  page?: number
  /** 每页条数 */
  pageSize?: number
}

/** 资讯分页查询结果 */
export interface NewsPage {
  items: News[]
  total: number
  page: number
  pageSize: number
}

/* ===================== 讨论论坛（forumStore） ===================== */

/** 论坛板块 */
export type Board = '综合讨论' | '失物求助' | '招领反馈' | '灌水闲聊'

/** 帖子排序方式：最新 / 最热 */
export type PostSort = 'latest' | 'hot'

export interface Post {
  /** 帖子 ID，格式 P + 时间戳 */
  id: string
  /** 所属板块 */
  board: Board
  /** 标题，≤50 字 */
  title: string
  /** 正文，≤2000 字 */
  content: string
  /** 图片 dataURL 列表（最多 3 张） */
  images: string[]
  /** 作者用户 ID */
  authorId: string
  /** 作者昵称（冗余，便于展示） */
  authorName: string
  /** 是否置顶 */
  pinned: boolean
  /** 点赞用户 ID 列表（已赞再点取消） */
  likedBy: string[]
  /** 回复数（列表接口返回，避免额外逐帖请求） */
  replyCount?: number
  createdAt: number
  updatedAt: number
}

export interface Reply {
  /** 回复 ID，格式 R + 时间戳 */
  id: string
  /** 所属帖子 ID */
  postId: string
  /** 父回复 ID；null 为楼层主回复，有值为两层楼中楼 */
  parentId: string | null
  /** 回复者用户 ID */
  authorId: string
  /** 回复者昵称（冗余） */
  authorName: string
  /** 回复内容 */
  content: string
  /** 点赞用户 ID 列表 */
  likedBy: string[]
  /** 所属帖子标题（后台回复管理返回） */
  postTitle?: string
  createdAt: number
}

/** 两层回复树节点（getter 组装） */
export interface ReplyNode {
  reply: Reply
  children: Reply[]
}

/** 帖子列表查询参数（forumStore.fetchPosts） */
export interface PostQuery {
  /** 板块筛选，'all' 为全部 */
  board?: 'all' | Board
  /** 关键词（标题/正文模糊匹配） */
  keyword?: string
  /** 排序：最新 / 最热 */
  sort?: PostSort
  /** 页码，从 1 开始 */
  page?: number
  /** 每页条数 */
  pageSize?: number
}

/** 帖子分页查询结果 */
export interface PostPage {
  items: Post[]
  total: number
  page: number
  pageSize: number
}

/* ===================== 管理后台操作日志（adminStore） ===================== */

export type OperationTarget = 'item' | 'news' | 'post' | 'reply' | 'user' | 'claim'

export interface OperationLog {
  id: string
  /** 操作人 ID */
  operatorId: string
  /** 操作人昵称 */
  operatorName: string
  /** 动作标识，如 delete-item / resolve-item / remove-post */
  action: string
  /** 操作对象类型 */
  targetType: OperationTarget
  /** 操作对象 ID */
  targetId: string
  /** 补充说明 */
  detail: string
  createdAt: number
}

/* ===================== 后台概览（adminStore） ===================== */

/** 近 7 天发布趋势单日数据 */
export interface DailyTrend {
  /** MM-DD */
  date: string
  /** 当日寻物帖数 */
  lost: number
  /** 当日招领帖数 */
  found: number
}

/** 物品分类分布单项 */
export interface CategoryCount {
  category: ItemCategory
  count: number
}

/** 工作台概览聚合数据 */
export interface OverviewData {
  itemTotal: number
  activeCount: number
  resolvedCount: number
  offlineCount: number
  userTotal: number
  bannedCount: number
  newsTotal: number
  postTotal: number
  replyTotal: number
  /** 近 7 天物品发布趋势 */
  weeklyTrend: DailyTrend[]
  /** 物品分类分布 */
  categoryDist: CategoryCount[]
}

/** 操作日志查询参数 */
export interface LogQuery {
  /** 动作标识筛选 */
  action?: string
  /** 操作人 ID/昵称筛选 */
  operator?: string
  /** 起始时间戳（含） */
  startTime?: number
  /** 结束时间戳（含） */
  endTime?: number
  page?: number
  pageSize?: number
}

/** 日志分页结果 */
export interface LogPage {
  items: OperationLog[]
  total: number
  page: number
  pageSize: number
}

/* ===================== 筛选状态（itemStore） ===================== */

/** 时间范围快捷筛选 */
export type TimeRangeFilter = 'today' | '3d' | 'week' | 'all'

/** 类型 Tab：全部 / 寻物 / 招领 */
export type TypeFilter = 'all' | ItemType

/** 状态筛选：全部 / 待认领（进行中）/ 已找回 */
export type StatusFilter = 'all' | ItemStatus

export interface FilterState {
  /** 类型 Tab */
  type: TypeFilter
  /** 分类筛选，all 为全部分类 */
  category: 'all' | ItemCategory
  /** 搜索关键词（名称、地点） */
  keyword: string
  /** 时间范围 */
  timeRange: TimeRangeFilter
  /** 状态筛选（招领 Tab 下使用） */
  status: StatusFilter
}

/** 物品分页查询参数（itemStore.fetchItems） */
export interface ItemQuery {
  type?: ItemType | 'all'
  category?: ItemCategory | 'all'
  status?: ItemStatus | 'all'
  keyword?: string
  page?: number
  pageSize?: number
}

/** 物品分页查询结果 */
export interface ItemPage {
  items: LostItem[]
  total: number
  page: number
  pageSize: number
}

/* ===================== Pinia 持久化配置（供 storage 插件使用） ===================== */

/**
 * store 持久化选项：
 * persist: { key: 'lf_user', paths: ['currentUser'] }
 */
export interface PersistOptions {
  /** localStorage 存储键名，建议 lf_ 前缀 */
  key: string
  /** 需要持久化的 state 字段；不传或为空数组则持久化整个 state */
  paths?: string[]
}
