/**
 * server/config.ts
 * 职责：集中解析运行环境变量与目录，保证「一条命令启动」即可运行。
 * 所有可写数据（SQLite / 上传图片 / JWT 密钥）都落在 DATA_DIR，
 * 升级代码时只需备份这一个目录。
 *
 * 配置优先级：真实环境变量 > 项目根目录 .env > 代码内默认值。
 * .env 用极简解析实现，不引入 dotenv 依赖；飞书凭证集中在 .env，换 App 只改这一个文件。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'

/** 应用根目录：npm start 默认在项目根目录执行 */
export const ROOT_DIR = path.resolve(process.env.APP_ROOT || process.cwd())

/**
 * 读取项目根目录 .env（KEY=VALUE，支持 # 注释与引号），只补全未设置的变量。
 * 已存在的真实环境变量优先，方便宝塔面板里临时覆盖。
 */
function loadEnvFile(file: string): void {
  if (!fs.existsSync(file)) return
  try {
    for (const rawLine of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim()
      if (!line || line.startsWith('#')) continue
      const eq = line.indexOf('=')
      if (eq <= 0) continue
      const key = line.slice(0, eq).trim()
      if (!key || process.env[key] !== undefined) continue
      let value = line.slice(eq + 1).trim()
      if (
        (value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))
      ) {
        value = value.slice(1, -1)
      }
      process.env[key] = value
    }
  } catch (error) {
    console.warn('[config] .env 读取失败，已忽略', error)
  }
}

loadEnvFile(path.join(ROOT_DIR, '.env'))

// 统计图按北京时间分日；可在 .env 覆盖
process.env.TZ = process.env.TZ || 'Asia/Shanghai'

export const DATA_DIR = path.resolve(
  process.env.DATA_DIR || path.join(ROOT_DIR, 'data')
)
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads')
/** 本地语义模型目录（默认 DATA_DIR/models，可用 MODEL_DIR 覆盖） */
export const MODEL_DIR = path.resolve(
  process.env.MODEL_DIR || path.join(DATA_DIR, 'models')
)
export const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'app.db')
export const DIST_DIR = path.join(ROOT_DIR, 'dist')

export const PORT = Number(process.env.PORT || 3000)
export const HOST = process.env.HOST || '127.0.0.1'

/** 首次启动写入演示数据；生产环境可通过 SEED=false 关闭 */
export const SEED = process.env.SEED !== 'false'

/** 登录态有效期（天） */
export const SESSION_DAYS = Number(process.env.SESSION_DAYS || 7)

/** 反向代理后是否使用 Secure Cookie：auto / true / false */
export const COOKIE_SECURE = (process.env.COOKIE_SECURE || 'auto').toLowerCase()

fs.mkdirSync(DATA_DIR, { recursive: true })
fs.mkdirSync(UPLOAD_DIR, { recursive: true })

/* ------------------------------ 飞书配置 ------------------------------ */

function splitList(value: string | undefined): string[] {
  if (!value) return []
  return value
    .split(/[,，\s]+/)
    .map((item) => item.trim())
    .filter(Boolean)
}

/**
 * 飞书网页应用配置。
 * 换 App 只需要改项目根目录 .env 里的 FEISHU_APP_ID / FEISHU_APP_SECRET（然后重启进程）。
 */
export const FEISHU = {
  /** 应用 App ID（公开信息，会下发给前端用于跳转授权页） */
  appId: (process.env.FEISHU_APP_ID || '').trim(),
  /** 应用 App Secret（仅服务端使用，绝不下发前端） */
  appSecret: (process.env.FEISHU_APP_SECRET || '').trim(),
  /** 对外访问地址，用于拼接回调地址；留空则按请求的 Host 自动推断 */
  publicUrl: (process.env.PUBLIC_URL || '').trim().replace(/\/+$/, ''),
  /** 只允许这些租户（tenant_key）登录；留空表示不限制 */
  allowTenants: splitList(process.env.FEISHU_ALLOW_TENANTS),
  /** 额外申请的权限（如 contact:user.base:readonly），留空则只拿基础身份 */
  scopes: (process.env.FEISHU_SCOPES || '').trim(),
  /** 本地调试用的假登录；生产环境（NODE_ENV=production）强制失效 */
  mock: process.env.FEISHU_MOCK === '1' && process.env.NODE_ENV !== 'production',
  /** 管理员身份唯一指定入口：这些飞书 open_id 登录后自动提权为 admin */
  adminOpenIds: splitList(process.env.FEISHU_ADMIN_OPEN_IDS)
}

/** 是否已具备飞书登录能力：mock 或凭证齐全 */
export const FEISHU_ENABLED = FEISHU.mock || Boolean(FEISHU.appId && FEISHU.appSecret)

/**
 * JWT 密钥：优先读环境变量；否则在 DATA_DIR 生成并复用，
 * 避免每次重启导致所有人被强制下线。
 */
function resolveJwtSecret(): string {
  const fromEnv = process.env.JWT_SECRET?.trim()
  if (fromEnv) return fromEnv
  const secretFile = path.join(DATA_DIR, '.jwt-secret')
  try {
    if (fs.existsSync(secretFile)) {
      const saved = fs.readFileSync(secretFile, 'utf8').trim()
      if (saved) return saved
    }
  } catch {
    // 读取失败则重新生成
  }
  const generated = crypto.randomBytes(48).toString('hex')
  fs.writeFileSync(secretFile, generated, { mode: 0o600 })
  return generated
}

export const JWT_SECRET = resolveJwtSecret()
