/**
 * scripts/verify-restart.mjs
 * 用途：验证数据在服务重启后仍然存在（SQLite 持久化 + JWT 密钥复用）。
 * 做法：在临时目录启动独立实例 → 写入数据 → 停止 → 再次启动 → 读回一致。
 * 运行：npm run verify:restart（需先执行 npm run build:server）
 * 退出码：0 通过；1 失败。
 */
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const PORT = Number(process.env.VERIFY_PORT || 3101)
const BASE = `http://127.0.0.1:${PORT}`
const SERVER_ENTRY = path.resolve(process.cwd(), 'server/dist/index.cjs')
const APP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-verify-'))

const results = []
function check(name, pass, detail = '') {
  results.push({ name, pass })
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ${detail}` : ''}`)
}

let child = null

function startServer() {
  child = spawn(process.execPath, [SERVER_ENTRY], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      APP_ROOT,
      PORT: String(PORT),
      HOST: '127.0.0.1',
      SEED: 'true',
      TZ: 'Asia/Shanghai',
      // 免登测试：mock 身份 + 指定为管理员
      FEISHU_MOCK: '1',
      NODE_ENV: 'development',
      FEISHU_ADMIN_OPEN_IDS: 'ou_mock_000000000000000000000000'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  child.stderr.on('data', (chunk) => {
    const text = String(chunk)
    if (/error/i.test(text)) console.error('[server]', text.trim())
  })
}

function stopServer() {
  return new Promise((resolve) => {
    if (!child) return resolve()
    const timer = setTimeout(() => {
      child?.kill('SIGKILL')
    }, 5000)
    child.once('exit', () => {
      clearTimeout(timer)
      child = null
      resolve()
    })
    child.kill('SIGTERM')
  })
}

async function waitHealth(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${BASE}/api/health`)
      if (response.ok) return true
    } catch {
      // 服务尚未监听
    }
    await new Promise((resolve) => setTimeout(resolve, 300))
  }
  return false
}

async function api(method, route, { body, cookie } = {}) {
  const headers = {}
  if (cookie) headers.Cookie = cookie
  let payload
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
    payload = JSON.stringify(body)
  }
  const response = await fetch(`${BASE}/api${route}`, { method, headers, body: payload })
  const raw = await response.text()
  let data = null
  try {
    data = raw ? JSON.parse(raw) : null
  } catch {
    data = raw
  }
  const setCookies = response.headers.getSetCookie?.() ?? []
  if (setCookies.length === 0) {
    const single = response.headers.get('set-cookie')
    if (single) setCookies.push(single)
  }
  return {
    status: response.status,
    data,
    cookie: setCookies.map((item) => item.split(';')[0]).join('; ')
  }
}

const marker = `重启持久化验证-${Date.now()}`
let itemId = ''
let sessionCookie = ''

async function main() {
  const buildExists = fs.existsSync(SERVER_ENTRY)
  check('后端产物 server/dist/index.cjs 存在', buildExists)
  if (!buildExists) return

  startServer()
  const up = await waitHealth()
  check('首次启动健康检查通过', up)
  if (!up) return

  const login = await api('POST', '/feishu/auth/silent', {
    body: { code: 'mock' }
  })
  check('首次启动管理员免登成功', login.status === 200)
  sessionCookie = login.cookie

  const created = await api('POST', '/items', {
    cookie: sessionCookie,
    body: {
      type: 'found',
      title: marker,
      category: '其他',
      description: '重启前写入的数据',
      location: '持久化测试地点',
      time: new Date().toISOString(),
      contact: '13800000000'
    }
  })
  itemId = created.data?.id ?? ''
  check('写入测试数据成功', created.status === 201 && !!itemId)

  await stopServer()
  check('首次实例已停止', true)

  startServer()
  const upAgain = await waitHealth()
  check('重启后健康检查通过', upAgain)
  if (!upAgain) return

  const reusedSession = await api('GET', '/auth/me', { cookie: sessionCookie })
  check(
    '重启后原登录态仍有效（JWT 密钥已持久化）',
    reusedSession.status === 200 && reusedSession.data?.user?.role === 'admin'
  )

  const readBack = await api('GET', `/items/${itemId}`)
  check(
    '重启后数据可读回且内容一致',
    readBack.status === 200 && readBack.data?.title === marker,
    `status=${readBack.status}`
  )
}

try {
  await main()
} catch (error) {
  check('验证过程未发生异常中断', false, String(error?.message ?? error))
} finally {
  await stopServer()
  try {
    fs.rmSync(APP_ROOT, { recursive: true, force: true })
  } catch {
    // 清理失败不影响结论
  }
  const failed = results.filter((item) => !item.pass)
  console.log(`\n共 ${results.length} 项，通过 ${results.length - failed.length} 项，失败 ${failed.length} 项`)
  if (failed.length > 0) process.exitCode = 1
}
