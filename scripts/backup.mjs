/**
 * scripts/backup.mjs
 * 用途：一致性备份 SQLite（使用 better-sqlite3 backup API）并复制上传目录。
 * 运行：npm run backup（可用 DATA_DIR / BACKUP_DIR / BACKUP_KEEP 覆盖）
 * 产物：BACKUP_DIR/<时间戳>/app.db + uploads/
 * 退出码：0 成功；1 失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'

const ROOT = path.resolve(process.env.APP_ROOT || process.cwd())
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'))
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'app.db')
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads')
const BACKUP_DIR = path.resolve(process.env.BACKUP_DIR || path.join(ROOT, 'backups'))
const KEEP = Number(process.env.BACKUP_KEEP || 7)

function timestamp() {
  const now = new Date()
  const pad = (value) => String(value).padStart(2, '0')
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
}

async function main() {
  if (!fs.existsSync(DB_PATH)) {
    throw new Error(`数据库不存在：${DB_PATH}`)
  }
  const target = path.join(BACKUP_DIR, timestamp())
  fs.mkdirSync(target, { recursive: true })

  const db = new Database(DB_PATH, { readonly: true })
  try {
    await db.backup(path.join(target, 'app.db'))
  } finally {
    db.close()
  }

  if (fs.existsSync(UPLOAD_DIR)) {
    fs.cpSync(UPLOAD_DIR, path.join(target, 'uploads'), { recursive: true })
  }

  console.log(`备份完成：${target}`)

  // 仅保留最近 KEEP 份
  const entries = fs
    .readdirSync(BACKUP_DIR)
    .filter((name) => fs.statSync(path.join(BACKUP_DIR, name)).isDirectory())
    .sort()
  const stale = entries.slice(0, Math.max(0, entries.length - KEEP))
  for (const name of stale) {
    fs.rmSync(path.join(BACKUP_DIR, name), { recursive: true, force: true })
  }
  if (stale.length > 0) console.log(`已清理旧备份 ${stale.length} 份（保留最近 ${KEEP} 份）`)
}

try {
  await main()
} catch (error) {
  console.error(`备份失败：${error?.message ?? error}`)
  process.exitCode = 1
}
