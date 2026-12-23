/**
 * server/db.ts
 * 职责：SQLite 连接、建表、首次播种、行 → 领域对象映射、审计日志写入。
 * 设计：单文件数据库 + WAL，读写事务由 better-sqlite3 同步 API 保证一致性；
 *       首次启动把前端原有种子数据原样写入，保证页面内容与之前一致。
 */
import Database from 'better-sqlite3'
import * as sqliteVec from 'sqlite-vec'
import { DB_PATH, SEED, FEISHU } from './config'
import {
  usersSeed,
  itemsSeed,
  newsSeed,
  postsSeed,
  repliesSeed,
  logsSeed
} from '../src/api/seed'
import type {
  User,
  LostItem,
  News,
  Post,
  Reply,
  OperationLog,
  OperationTarget,
  Claim,
  Match,
  MatchSource,
  Subscription,
  Notification
} from '../src/types'

const db = new Database(DB_PATH)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
db.pragma('busy_timeout = 5000')

/** sqlite-vec：向量存储与余弦距离检索（向量匹配引擎使用） */
let vectorStoreReady = false
try {
  db.loadExtension(sqliteVec.getLoadablePath())
  vectorStoreReady = true
} catch (error) {
  console.warn(
    `[db] sqlite-vec 扩展加载失败，向量匹配不可用：${error instanceof Error ? error.message : String(error)}`
  )
}
export const VECTOR_STORE_READY = vectorStoreReady

/* ----------------------------- 表结构 ----------------------------- */

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id            TEXT PRIMARY KEY,
  student_id    TEXT NOT NULL UNIQUE,
  nickname      TEXT NOT NULL,
  avatar        TEXT,
  role          TEXT NOT NULL DEFAULT 'student',
  college       TEXT NOT NULL DEFAULT '',
  class_name    TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'normal',
  contact       TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS items (
  id           TEXT PRIMARY KEY,
  type         TEXT NOT NULL,
  title        TEXT NOT NULL,
  category     TEXT NOT NULL,
  description  TEXT NOT NULL DEFAULT '',
  location     TEXT NOT NULL DEFAULT '',
  time         TEXT NOT NULL,
  image        TEXT,
  contact      TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'active',
  pinned       INTEGER NOT NULL DEFAULT 0,
  publisher_id TEXT NOT NULL,
  claimed_by   TEXT,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_items_created ON items(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_items_type ON items(type);
CREATE INDEX IF NOT EXISTS idx_items_status ON items(status);
CREATE INDEX IF NOT EXISTS idx_items_publisher ON items(publisher_id);

CREATE TABLE IF NOT EXISTS news (
  id           TEXT PRIMARY KEY,
  tag          TEXT NOT NULL,
  title        TEXT NOT NULL,
  summary      TEXT NOT NULL DEFAULT '',
  content      TEXT NOT NULL DEFAULT '',
  cover        TEXT,
  author       TEXT NOT NULL DEFAULT '',
  pinned       INTEGER NOT NULL DEFAULT 0,
  views        INTEGER NOT NULL DEFAULT 0,
  published_at INTEGER NOT NULL,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_news_published ON news(published_at DESC);

CREATE TABLE IF NOT EXISTS posts (
  id          TEXT PRIMARY KEY,
  board       TEXT NOT NULL,
  title       TEXT NOT NULL,
  content     TEXT NOT NULL,
  images      TEXT NOT NULL DEFAULT '[]',
  author_id   TEXT NOT NULL,
  author_name TEXT NOT NULL,
  pinned      INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_posts_created ON posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_posts_author ON posts(author_id);

CREATE TABLE IF NOT EXISTS replies (
  id          TEXT PRIMARY KEY,
  post_id     TEXT NOT NULL,
  parent_id   TEXT,
  author_id   TEXT NOT NULL,
  author_name TEXT NOT NULL,
  content     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_replies_post ON replies(post_id, created_at);

CREATE TABLE IF NOT EXISTS likes (
  target_type TEXT NOT NULL,
  target_id   TEXT NOT NULL,
  user_id     TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  PRIMARY KEY (target_type, target_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_likes_target ON likes(target_type, target_id);

CREATE TABLE IF NOT EXISTS logs (
  id            TEXT PRIMARY KEY,
  operator_id   TEXT NOT NULL,
  operator_name TEXT NOT NULL,
  action        TEXT NOT NULL,
  target_type   TEXT NOT NULL,
  target_id     TEXT NOT NULL,
  detail        TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_logs_created ON logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_logs_action ON logs(action);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 认领申请：申请 → 核验 → 归还归档 的状态机
CREATE TABLE IF NOT EXISTS claims (
  id            TEXT PRIMARY KEY,
  item_id       TEXT NOT NULL,
  claimant_id   TEXT NOT NULL,
  evidence      TEXT NOT NULL DEFAULT '',
  secret_answer TEXT NOT NULL DEFAULT '',
  status        TEXT NOT NULL DEFAULT 'pending',
  reviewer_id   TEXT,
  review_note   TEXT NOT NULL DEFAULT '',
  created_at    INTEGER NOT NULL,
  reviewed_at   INTEGER,
  returned_at   INTEGER
);
CREATE INDEX IF NOT EXISTS idx_claims_item ON claims(item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_claims_claimant ON claims(claimant_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_claims_pending
  ON claims(item_id, claimant_id) WHERE status = 'pending';

-- 自动匹配结果：一对物品只存一行（item_id 为较新的一条）
CREATE TABLE IF NOT EXISTS matches (
  id         TEXT PRIMARY KEY,
  item_id    TEXT NOT NULL,
  target_id  TEXT NOT NULL,
  score      INTEGER NOT NULL,
  reasons    TEXT NOT NULL DEFAULT '[]',
  sources    TEXT NOT NULL DEFAULT '[]',
  created_at INTEGER NOT NULL,
  UNIQUE(item_id, target_id)
);
CREATE INDEX IF NOT EXISTS idx_matches_item ON matches(item_id);
CREATE INDEX IF NOT EXISTS idx_matches_target ON matches(target_id);

-- 订阅：只有命中订阅的新物品才推送
CREATE TABLE IF NOT EXISTS subscriptions (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL,
  type       TEXT NOT NULL DEFAULT 'all',
  category   TEXT NOT NULL DEFAULT 'all',
  keyword    TEXT NOT NULL DEFAULT '',
  location   TEXT NOT NULL DEFAULT '',
  enabled    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_subs_user ON subscriptions(user_id, created_at DESC);

-- 语义匹配向量缓存：标题/描述变化后 text_hash 不一致会自动重算
CREATE TABLE IF NOT EXISTS item_embeddings (
  item_id    TEXT PRIMARY KEY,
  model      TEXT NOT NULL,
  text_hash  TEXT NOT NULL,
  vector     TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 站内通知：按用户投递，digested 标记是否已进入合并卡片
CREATE TABLE IF NOT EXISTS notifications (
  id          TEXT PRIMARY KEY,
  user_id     TEXT NOT NULL,
  type        TEXT NOT NULL,
  title       TEXT NOT NULL,
  content     TEXT NOT NULL DEFAULT '',
  item_id     TEXT,
  read        INTEGER NOT NULL DEFAULT 0,
  digested    INTEGER NOT NULL DEFAULT 0,
  dedupe_key  TEXT,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notif_digest ON notifications(digested, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notif_dedupe
  ON notifications(user_id, dedupe_key) WHERE dedupe_key IS NOT NULL;
`)

/* --------------------------- 增量迁移 --------------------------- */

/** 旧库补列：CREATE TABLE IF NOT EXISTS 不会给已存在的表加字段 */
function ensureColumn(table: string, column: string, ddl: string): void {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all() as {
    name: string
  }[]
  if (!columns.some((item) => item.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`)
  }
}

ensureColumn('users', 'feishu_open_id', 'feishu_open_id TEXT')
ensureColumn('users', 'feishu_union_id', 'feishu_union_id TEXT')
ensureColumn('users', 'feishu_tenant_key', 'feishu_tenant_key TEXT')
// 飞书私聊提醒开关：默认开启，用户可在个人中心关闭
ensureColumn('users', 'notify_feishu', 'notify_feishu INTEGER NOT NULL DEFAULT 1')
ensureColumn('items', 'contact_open_id', "contact_open_id TEXT NOT NULL DEFAULT ''")
// 闭环服务新增列：敏感标记 / 隐藏特征 / 超期时间 / 下架原因 / 归档时间
ensureColumn('items', 'sensitive', 'sensitive INTEGER NOT NULL DEFAULT 0')
ensureColumn('items', 'secret', "secret TEXT NOT NULL DEFAULT ''")
ensureColumn('items', 'expires_at', 'expires_at INTEGER')
ensureColumn('items', 'offline_reason', "offline_reason TEXT NOT NULL DEFAULT ''")
ensureColumn('items', 'archived_at', 'archived_at INTEGER')
// 匹配来源：legacy / semantic / vector，可多个（语义 + 向量同时命中）
ensureColumn('matches', 'sources', "sources TEXT NOT NULL DEFAULT '[]'")

/* ----------------------- 向量匹配存储（sqlite-vec） ----------------------- */
if (vectorStoreReady) {
  try {
    db.exec(`
      -- 物品向量元信息：记录标题/描述与图片 hash，内容变化时自动重算
      CREATE TABLE IF NOT EXISTS item_vector_meta (
        item_id    TEXT PRIMARY KEY,
        model      TEXT NOT NULL,
        text_hash  TEXT NOT NULL,
        image_hash TEXT NOT NULL DEFAULT '',
        updated_at INTEGER NOT NULL
      );
      -- 统一向量索引：同一物品可存 text / image 两种 modality，共享 Chinese-CLIP 512 维空间
      CREATE VIRTUAL TABLE IF NOT EXISTS item_vec_index USING vec0(
        vector_id TEXT PRIMARY KEY,
        item_id TEXT,
        kind TEXT,
        category TEXT,
        item_type TEXT,
        embedding FLOAT[512] distance_metric=cosine
      );
    `)
  } catch (error) {
    vectorStoreReady = false
    console.warn(
      `[db] 向量表初始化失败，向量匹配不可用：${error instanceof Error ? error.message : String(error)}`
    )
  }
}
db.exec(
  'CREATE INDEX IF NOT EXISTS idx_items_expires ON items(status, expires_at)'
)

/** 历史数据补超期时间：按发布时刻 + 默认 30 天，保证老物品同样会被自动下架 */
db.prepare(
  `UPDATE items SET expires_at = created_at + 30 * 86400000
   WHERE expires_at IS NULL AND status = 'active'`
).run()

/**
 * 历史敏感物品补标：证件类与标题 / 描述命中敏感词的物品统一标为敏感，
 * 公开侧立即隐藏关键特征、图片与联系方式。隐藏特征留空，由发布者后续补充。
 */
const SENSITIVE_PATTERN =
  '%证件%|%身份证%|%学生证%|%校园卡%|%银行卡%|%驾驶证%|%社保卡%|%户口本%|%护照%|%钱包%|%现金%|%支票%|%借条%|%合同%'
db.prepare(
  `UPDATE items SET sensitive = 1
   WHERE sensitive = 0 AND (category = '证件' OR title LIKE ? OR description LIKE ?)`
).run(SENSITIVE_PATTERN, SENSITIVE_PATTERN)
db.exec(
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_feishu_open ON users(feishu_open_id) WHERE feishu_open_id IS NOT NULL'
)

/**
 * 移除密码登录遗留列（幂等）：密码登录机制已彻底删除。
 * SQLite 3.35+（better-sqlite3 12 内置）支持 DROP COLUMN。
 */
function dropPasswordHashColumn(): void {
  const columns = db.prepare('PRAGMA table_info(users)').all() as {
    name: string
  }[]
  if (columns.some((item) => item.name === 'password_hash')) {
    db.exec('ALTER TABLE users DROP COLUMN password_hash')
  }
}
dropPasswordHashColumn()

db.pragma('user_version = 3')

/* ----------------------------- 播种 ----------------------------- */

function seedDatabase(): void {
  const userCount = db
    .prepare('SELECT COUNT(*) AS count FROM users')
    .get() as { count: number }
  if (userCount.count > 0) return

  const insertUser = db.prepare(`
    INSERT INTO users (id, student_id, nickname, avatar, role, college, class_name,
                       status, contact, created_at)
    VALUES (@id, @studentId, @nickname, @avatar, @role, @college, @className,
            @status, @contact, @createdAt)
  `)
  const insertItem = db.prepare(`
    INSERT INTO items (id, type, title, category, description, location, time, image,
                       contact, status, pinned, publisher_id, claimed_by, created_at)
    VALUES (@id, @type, @title, @category, @description, @location, @time, @image,
            @contact, @status, @pinned, @publisherId, @claimedBy, @createdAt)
  `)
  const insertNews = db.prepare(`
    INSERT INTO news (id, tag, title, summary, content, cover, author, pinned, views,
                      published_at, created_at)
    VALUES (@id, @tag, @title, @summary, @content, @cover, @author, @pinned, @views,
            @publishedAt, @createdAt)
  `)
  const insertPost = db.prepare(`
    INSERT INTO posts (id, board, title, content, images, author_id, author_name,
                       pinned, created_at, updated_at)
    VALUES (@id, @board, @title, @content, @images, @authorId, @authorName,
            @pinned, @createdAt, @updatedAt)
  `)
  const insertReply = db.prepare(`
    INSERT INTO replies (id, post_id, parent_id, author_id, author_name, content, created_at)
    VALUES (@id, @postId, @parentId, @authorId, @authorName, @content, @createdAt)
  `)
  const insertLike = db.prepare(`
    INSERT OR IGNORE INTO likes (target_type, target_id, user_id, created_at)
    VALUES (@targetType, @targetId, @userId, @createdAt)
  `)
  const insertLog = db.prepare(`
    INSERT INTO logs (id, operator_id, operator_name, action, target_type, target_id,
                      detail, created_at)
    VALUES (@id, @operatorId, @operatorName, @action, @targetType, @targetId,
            @detail, @createdAt)
  `)

  db.transaction(() => {
    usersSeed.forEach((account) => {
      insertUser.run({
        ...account.user,
        avatar: account.user.avatar ?? null,
        contact: account.user.contact ?? ''
      })
    })

    itemsSeed.forEach((item) => {
      insertItem.run({
        ...item,
        image: item.image ?? null,
        pinned: item.pinned ? 1 : 0,
        claimedBy: item.claimedBy ?? null
      })
    })

    newsSeed.forEach((item) => {
      insertNews.run({
        ...item,
        cover: item.cover ?? null,
        pinned: item.pinned ? 1 : 0
      })
    })

    postsSeed.forEach((post) => {
      insertPost.run({
        ...post,
        images: JSON.stringify(post.images ?? []),
        pinned: post.pinned ? 1 : 0
      })
      post.likedBy.forEach((userId) => {
        insertLike.run({
          targetType: 'post',
          targetId: post.id,
          userId,
          createdAt: post.createdAt
        })
      })
    })

    repliesSeed.forEach((reply) => {
      insertReply.run({
        ...reply,
        parentId: reply.parentId ?? null
      })
      reply.likedBy.forEach((userId) => {
        insertLike.run({
          targetType: 'reply',
          targetId: reply.id,
          userId,
          createdAt: reply.createdAt
        })
      })
    })

    logsSeed.forEach((log) => insertLog.run(log))
  })()
}

if (SEED) seedDatabase()

/* --------------------------- 管理员校对 --------------------------- */

/**
 * FEISHU_ADMIN_OPEN_IDS 是唯一权威源：启动时把「已绑定飞书但不在名单」的
 * 管理员降回 student，实现删 ID → 重启 → 权限即刻失效（无需等对方重新登录）。
 * 只动有 feishu_open_id 的行；种子账号 u-admin 无飞书绑定、不受影响。
 */
function reconcileAdminRoles(): void {
  const keep = FEISHU.adminOpenIds
  const where =
    "role = 'admin' AND feishu_open_id IS NOT NULL AND feishu_open_id <> ''"
  const revoked = keep.length
    ? db
        .prepare(
          `UPDATE users SET role = 'student' WHERE ${where} AND feishu_open_id NOT IN (${keep
            .map(() => '?')
            .join(',')})`
        )
        .run(...keep)
    : db.prepare(`UPDATE users SET role = 'student' WHERE ${where}`).run()
  if (revoked.changes > 0) {
    console.log(`[admin] 启动校对：收回 ${revoked.changes} 个不在名单内的管理员身份`)
  }
}
reconcileAdminRoles()

/* ----------------------------- 映射 ----------------------------- */

type Row = Record<string, unknown>

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : Number(value ?? fallback)
}

function parseArray(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return []
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

export function mapUser(row: Row): User {
  return {
    id: String(row.id),
    studentId: String(row.student_id ?? row.studentId),
    nickname: String(row.nickname),
    avatar: (row.avatar as string | null) ?? null,
    role: (row.role as User['role']) ?? 'student',
    college: String(row.college ?? ''),
    className: String(row.class_name ?? row.className ?? ''),
    status: (row.status as User['status']) ?? 'normal',
    contact: String(row.contact ?? ''),
    notifyFeishu: asNumber(row.notify_feishu ?? row.notifyFeishu, 1) === 1,
    createdAt: asNumber(row.created_at ?? row.createdAt)
  }
}

export function mapItem(row: Row): LostItem & { publisherName?: string } {
  return {
    id: String(row.id),
    type: row.type as LostItem['type'],
    title: String(row.title),
    category: row.category as LostItem['category'],
    description: String(row.description ?? ''),
    location: String(row.location ?? ''),
    time: String(row.time),
    image: (row.image as string | null) ?? null,
    contact: String(row.contact ?? ''),
    status: (row.status as LostItem['status']) ?? 'active',
    pinned: asNumber(row.pinned) === 1,
    publisherId: String(row.publisher_id ?? row.publisherId),
    claimedBy: (row.claimed_by ?? row.claimedBy ?? null) as string | null,
    createdAt: asNumber(row.created_at ?? row.createdAt),
    publisherName:
      typeof row.publisher_name === 'string'
        ? row.publisher_name
        : typeof row.publisherName === 'string'
          ? row.publisherName
          : undefined,
    contactOpenId: String(row.contact_open_id ?? ''),
    publisherOpenId:
      typeof row.publisher_open_id === 'string' ? row.publisher_open_id : '',
    contactUserName:
      typeof row.contact_user_name === 'string' ? row.contact_user_name : '',
    sensitive: asNumber(row.sensitive) === 1,
    secret: String(row.secret ?? ''),
    expiresAt:
      row.expires_at === null || row.expires_at === undefined
        ? null
        : asNumber(row.expires_at),
    offlineReason: (String(row.offline_reason ?? '') as LostItem['offlineReason']) || '',
    archivedAt:
      row.archived_at === null || row.archived_at === undefined
        ? null
        : asNumber(row.archived_at)
  }
}

export function mapClaim(row: Row): Claim {
  return {
    id: String(row.id),
    itemId: String(row.item_id),
    claimantId: String(row.claimant_id),
    evidence: String(row.evidence ?? ''),
    secretAnswer: String(row.secret_answer ?? ''),
    status: (row.status as Claim['status']) ?? 'pending',
    reviewerId: (row.reviewer_id ?? null) as string | null,
    reviewNote: String(row.review_note ?? ''),
    createdAt: asNumber(row.created_at),
    reviewedAt:
      row.reviewed_at === null || row.reviewed_at === undefined
        ? null
        : asNumber(row.reviewed_at),
    returnedAt:
      row.returned_at === null || row.returned_at === undefined
        ? null
        : asNumber(row.returned_at),
    claimantName:
      typeof row.claimant_name === 'string' ? row.claimant_name : undefined,
    itemTitle: typeof row.item_title === 'string' ? row.item_title : undefined,
    itemType: row.item_type as Claim['itemType'],
    itemStatus: row.item_status as Claim['itemStatus']
  }
}

export function mapMatch(row: Row): Match {
  const sources = parseArray(row.sources).filter(
    (item): item is MatchSource =>
      item === 'legacy' || item === 'semantic' || item === 'vector'
  )
  return {
    id: String(row.id),
    itemId: String(row.item_id),
    targetId: String(row.target_id),
    score: asNumber(row.score),
    reasons: parseArray(row.reasons),
    sources,
    createdAt: asNumber(row.created_at)
  }
}

export function mapSubscription(row: Row): Subscription {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    type: (row.type as Subscription['type']) ?? 'all',
    category: (row.category as Subscription['category']) ?? 'all',
    keyword: String(row.keyword ?? ''),
    location: String(row.location ?? ''),
    enabled: asNumber(row.enabled) === 1,
    createdAt: asNumber(row.created_at)
  }
}

export function mapNotification(row: Row): Notification {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    type: (row.type as Notification['type']) ?? 'match',
    title: String(row.title),
    content: String(row.content ?? ''),
    itemId: (row.item_id ?? null) as string | null,
    read: asNumber(row.read) === 1,
    createdAt: asNumber(row.created_at)
  }
}

export function mapNews(row: Row): News {
  return {
    id: String(row.id),
    tag: row.tag as News['tag'],
    title: String(row.title),
    summary: String(row.summary ?? ''),
    content: String(row.content ?? ''),
    cover: (row.cover as string | null) ?? null,
    author: String(row.author ?? ''),
    pinned: asNumber(row.pinned) === 1,
    views: asNumber(row.views),
    publishedAt: asNumber(row.published_at ?? row.publishedAt),
    createdAt: asNumber(row.created_at ?? row.createdAt)
  }
}

export function mapPost(row: Row, likedBy: string[] = []): Post {
  return {
    id: String(row.id),
    board: row.board as Post['board'],
    title: String(row.title),
    content: String(row.content),
    images: parseArray(row.images),
    authorId: String(row.author_id ?? row.authorId),
    authorName: String(row.author_name ?? row.authorName),
    pinned: asNumber(row.pinned) === 1,
    likedBy,
    createdAt: asNumber(row.created_at ?? row.createdAt),
    updatedAt: asNumber(row.updated_at ?? row.updatedAt)
  }
}

export function mapReply(row: Row, likedBy: string[] = []): Reply {
  return {
    id: String(row.id),
    postId: String(row.post_id ?? row.postId),
    parentId: (row.parent_id ?? row.parentId ?? null) as string | null,
    authorId: String(row.author_id ?? row.authorId),
    authorName: String(row.author_name ?? row.authorName),
    content: String(row.content),
    likedBy,
    createdAt: asNumber(row.created_at ?? row.createdAt)
  }
}

export function mapLog(row: Row): OperationLog {
  return {
    id: String(row.id),
    operatorId: String(row.operator_id ?? row.operatorId),
    operatorName: String(row.operator_name ?? row.operatorName),
    action: String(row.action),
    targetType: row.target_type as OperationTarget,
    targetId: String(row.target_id ?? row.targetId),
    detail: String(row.detail ?? ''),
    createdAt: asNumber(row.created_at ?? row.createdAt)
  }
}

/* --------------------------- 通用工具 --------------------------- */

export function generateId(prefix: string): string {
  return `${prefix}${Date.now()}${Math.floor(Math.random() * 1000)
    .toString()
    .padStart(3, '0')}`
}

export interface LogInput {
  operator: Pick<User, 'id' | 'nickname'>
  action: string
  targetType: OperationTarget
  targetId: string
  detail: string
}

export function writeLog(input: LogInput): void {
  db.prepare(`
    INSERT INTO logs (id, operator_id, operator_name, action, target_type, target_id,
                      detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    generateId('LOG'),
    input.operator.id,
    input.operator.nickname,
    input.action,
    input.targetType,
    input.targetId,
    input.detail,
    Date.now()
  )
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row?.value ?? fallback
}

export function setSetting(key: string, value: string): void {
  db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value)
}

export default db
