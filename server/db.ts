/**
 * server/db.ts
 * 职责：SQLite 连接、建表、首次播种、行 → 领域对象映射、审计日志写入。
 * 设计：单文件数据库 + WAL，读写事务由 better-sqlite3 同步 API 保证一致性；
 *       首次启动把前端原有种子数据原样写入，保证页面内容与之前一致。
 */
import Database from 'better-sqlite3'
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
  OperationTarget
} from '../src/types'

const db = new Database(DB_PATH)
db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')
db.pragma('busy_timeout = 5000')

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
ensureColumn('items', 'contact_open_id', "contact_open_id TEXT NOT NULL DEFAULT ''")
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
      typeof row.contact_user_name === 'string' ? row.contact_user_name : ''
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
