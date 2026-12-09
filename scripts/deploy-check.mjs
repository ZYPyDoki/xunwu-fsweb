/**
 * scripts/deploy-check.mjs
 * 用途：部署后自检 —— 检查构建产物、数据目录、SQLite 完整性与运行中的服务。
 * 运行：npm run deploy:check（可用 APP_ROOT / DATA_DIR / BASE_URL 覆盖）
 * 退出码：0 全部通过；1 存在失败。
 */
import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'

const ROOT = path.resolve(process.env.APP_ROOT || process.cwd())
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'))
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads')
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'app.db')
const PORT = process.env.PORT || 3000
const BASE = process.env.BASE_URL || `http://127.0.0.1:${PORT}`

const results = []
function check(name, pass, detail = '') {
  results.push({ name, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

async function main() {
  console.log(`部署目录：${ROOT}`)
  console.log(`数据目录：${DATA_DIR}`)
  console.log(`Node 版本：${process.version}`)

  check('前端产物 dist/index.html 存在', fs.existsSync(path.join(ROOT, 'dist/index.html')))
  check('后端产物 server/dist/index.cjs 存在', fs.existsSync(path.join(ROOT, 'server/dist/index.cjs')))

  check('数据目录存在', fs.existsSync(DATA_DIR))
  check('上传目录存在', fs.existsSync(UPLOAD_DIR))

  // 写权限探测：部署用户必须能写 data 目录，否则无法建库/上传
  let writable = false
  try {
    const probe = path.join(DATA_DIR, '.deploy-check')
    fs.writeFileSync(probe, String(Date.now()))
    fs.unlinkSync(probe)
    writable = true
  } catch {
    writable = false
  }
  check('数据目录可写', writable)

  const dbExists = fs.existsSync(DB_PATH)
  check('SQLite 数据库文件存在', dbExists, DB_PATH)
  if (dbExists) {
    try {
      const db = new Database(DB_PATH, { readonly: true })
      const integrity = db.pragma('integrity_check', { simple: true })
      check('SQLite integrity_check 通过', integrity === 'ok', String(integrity))
      const tables = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all()
        .map((row) => row.name)
      const required = ['users', 'items', 'news', 'posts', 'replies', 'likes', 'logs', 'settings']
      const missing = required.filter((name) => !tables.includes(name))
      check('核心数据表齐全', missing.length === 0, missing.join(',') || `${tables.length} 张表`)
      const userCount = db.prepare('SELECT COUNT(*) AS c FROM users').get().c
      check('用户数据已初始化', userCount > 0, `users=${userCount}`)
      db.close()
    } catch (error) {
      check('SQLite 可正常打开', false, String(error?.message ?? error))
    }
  }

  // 运行中的服务
  try {
    const health = await fetch(`${BASE}/api/health`)
    const body = await health.json().catch(() => ({}))
    check(
      '运行服务健康检查通过',
      health.ok && body?.db === 'ok',
      `status=${health.status}`
    )
  } catch (error) {
    check('运行服务健康检查通过', false, String(error?.message ?? error))
  }

  try {
    const home = await fetch(`${BASE}/`)
    const text = await home.text()
    check(
      '首页可访问且返回前端 HTML',
      home.ok && /<div id="app"/.test(text),
      `status=${home.status}`
    )
  } catch (error) {
    check('首页可访问且返回前端 HTML', false, String(error?.message ?? error))
  }

  console.log(`\n运行参数：PORT=${PORT} COOKIE_SECURE=${process.env.COOKIE_SECURE || 'auto'}`)
  const failed = results.filter((item) => !item.pass)
  console.log(`共 ${results.length} 项，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项`)
  if (failed.length > 0) process.exitCode = 1
}

await main()
