/**
 * scripts/pack.mjs
 * 用途：打发布包 —— npm run pack
 * 产物：release/xyswzlxt-YYYYMMDD.zip（Windows）/ .tar.gz（Linux）
 *
 * 发布包内已包含构建好的 dist/ 与 server/dist/index.cjs，
 * 服务器只需要 `npm ci --omit=dev` + 启动，不需要装构建工具、不需要编译前端。
 * 用法：先 npm run build:all（pack 会自动执行），再 npm run pack。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STAMP = new Date().toISOString().slice(0, 10).replace(/-/g, '')
const OUT_DIR = path.join(ROOT, 'release')
const STAGE = path.join(OUT_DIR, `xyswzlxt-${STAMP}`)

/** 需要进发布包的运行期文件（不含源码与构建工具） */
const ITEMS = [
  'dist',
  'server/dist',
  'scripts/deploy.sh',
  'scripts/deploy-bt.sh',
  'scripts/deploy-check.mjs',
  'scripts/backup.mjs',
  'scripts/verify-restart.mjs',
  'scripts/smoke.mjs',
  'package.json',
  'package-lock.json',
  'ecosystem.config.cjs',
  '.env',
  '.env.example',
  '宝塔部署指南.md',
  'Dockerfile',
  'docker-compose.yml'
]

function copy(item) {
  const from = path.join(ROOT, item)
  const to = path.join(STAGE, item)
  if (!fs.existsSync(from)) {
    console.warn(`  ! 跳过（不存在）：${item}`)
    return false
  }
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.cpSync(from, to, { recursive: true })
  return true
}

function sizeOf(dir) {
  let total = 0
  const walk = (p) => {
    for (const entry of fs.readdirSync(p, { withFileTypes: true })) {
      const full = path.join(p, entry.name)
      if (entry.isDirectory()) walk(full)
      else total += fs.statSync(full).size
    }
  }
  walk(dir)
  return total
}

function zip(sourceDir, targetBase) {
  if (process.platform === 'win32') {
    const ps = [
      '-NoProfile',
      '-Command',
      `Compress-Archive -Path '${sourceDir}\\*' -DestinationPath '${targetBase}.zip' -Force`
    ]
    execFileSync('pwsh', ps, { stdio: 'inherit' })
    return `${targetBase}.zip`
  }
  execFileSync('tar', ['-czf', `${targetBase}.tar.gz`, '-C', sourceDir, '.'], {
    stdio: 'inherit'
  })
  return `${targetBase}.tar.gz`
}

// 1) 确保有构建产物
if (!fs.existsSync(path.join(ROOT, 'dist/index.html')) || !fs.existsSync(path.join(ROOT, 'server/dist/index.cjs'))) {
  console.log('==> 缺少构建产物，先执行 npm run build:all')
  execFileSync('npm', ['run', 'build:all'], { stdio: 'inherit', shell: true })
}

// 2) 清空并复制
fs.rmSync(STAGE, { recursive: true, force: true })
fs.mkdirSync(STAGE, { recursive: true })
console.log('==> 收集发布文件')
for (const item of ITEMS) copy(item)

// 3) 体积与提示
const mb = (sizeOf(STAGE) / 1024 / 1024).toFixed(1)
const out = zip(STAGE, path.join(OUT_DIR, `xyswzlxt-${STAMP}`))
console.log(`✓ 发布包：${out}`)
console.log(`  大小：${mb} MB；解压后直接上传服务器，执行 bash scripts/deploy.sh`)
if (fs.existsSync(path.join(ROOT, '.env'))) {
  console.log('  ⚠ .env 内含飞书 App Secret，发布包请勿外传')
}
