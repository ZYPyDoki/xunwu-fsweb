#!/usr/bin/env bash
# ============================================================
# scripts/deploy.sh
# 一条命令部署 / 升级（宝塔 Linux）。
# 用法：cd /www/wwwroot/xyswzlxt && bash scripts/deploy.sh
#
# 设计目标：服务器不做构建。发布包里已带 dist/ 与 server/dist/index.cjs，
#           这里只装运行依赖、起进程、自检，失败自动回滚到上一版产物。
# 可覆盖：APP_DIR、NPM_REGISTRY、PM2_NAME
# ============================================================
set -euo pipefail

APP_DIR="${APP_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
NPM_REGISTRY="${NPM_REGISTRY:-https://registry.npmmirror.com}"
PM2_NAME="${PM2_NAME:-xyswzlxt}"

cd "$APP_DIR"
echo "==> 部署目录：$APP_DIR"

# ---------- 1. 环境自检 ----------
command -v node >/dev/null 2>&1 || {
  echo "✗ 未找到 node。宝塔「软件商店 → Node.js 版本管理」装 Node 22 后重试。"
  exit 1
}
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "✗ Node 版本过低（当前 $(node -v)），需要 20 或 22。"
  exit 1
fi
echo "✓ Node $(node -v)"

command -v npm >/dev/null 2>&1 || { echo "✗ 未找到 npm"; exit 1; }

if ! command -v pm2 >/dev/null 2>&1; then
  echo "==> 未安装 pm2，正在安装（只需一次）"
  npm install -g pm2 --registry "$NPM_REGISTRY" >/dev/null
fi
echo "✓ pm2 $(pm2 -v 2>/dev/null || echo ok)"

# ---------- 2. 产物检查（发布包应已包含构建结果） ----------
if [ ! -f dist/index.html ] || [ ! -f server/dist/index.cjs ]; then
  if [ -f vite.config.ts ] && [ -d src ]; then
    echo "==> 未检测到构建产物，源码模式：安装完整依赖并构建（较慢，仅首次）"
    npm ci --registry "$NPM_REGISTRY" --no-audit --no-fund
    npm run build:all
  else
    echo "✗ 缺少 dist/index.html 或 server/dist/index.cjs。"
    echo "  请上传完整发布包（npm run pack 生成），而不是只传源码。"
    exit 1
  fi
fi

# ---------- 3. 回滚点：保留上一版产物 ----------
STAMP="$(date +%Y%m%d-%H%M%S)"
if [ -d dist ]; then
  rm -rf .deploy-prev
  mkdir -p .deploy-prev
  cp -a dist .deploy-prev/dist
  cp -a server/dist .deploy-prev/server-dist
  echo "✓ 已记录回滚点 .deploy-prev/（失败时自动恢复）"
fi

restore_prev() {
  if [ -d .deploy-prev/dist ]; then
    rm -rf dist server/dist
    cp -a .deploy-prev/dist dist
    cp -a .deploy-prev/server-dist server/dist
    pm2 restart "$PM2_NAME" >/dev/null 2>&1 || true
    echo "↩ 已回滚到上一版产物"
  fi
}

# ---------- 4. 安装运行依赖（不含构建工具，几十秒） ----------
echo "==> 安装运行依赖（--omit=dev）"
npm config set registry "$NPM_REGISTRY" >/dev/null 2>&1 || true
if ! npm ci --omit=dev --no-audit --no-fund; then
  echo "✗ 依赖安装失败。常见原因：better-sqlite3 需要编译。"
  echo "  CentOS：yum install -y gcc-c++ make python3"
  echo "  Ubuntu：apt install -y build-essential python3"
  echo "  然后重试：npm rebuild better-sqlite3"
  exit 1
fi
echo "✓ 依赖就绪"

# ---------- 5. 数据目录与配置 ----------
mkdir -p data/uploads
if [ ! -f .env ]; then
  cp .env.example .env
  echo "! 已从 .env.example 生成 .env，请填入飞书 App ID / Secret 后重跑"
fi

# ---------- 6. 启动 / 热重载 ----------
echo "==> 启动进程"
# 旧版本进程名是 campus-lost-found，升级时清掉，避免两个进程抢 3000 端口
pm2 delete campus-lost-found >/dev/null 2>&1 || true
pm2 startOrReload ecosystem.config.cjs --update-env
pm2 save >/dev/null 2>&1 || true

# ---------- 7. 健康检查 + 自检 ----------
echo "==> 等待服务就绪"
READY=0
for _ in $(seq 1 40); do
  if curl -fsS "http://127.0.0.1:3000/api/health" >/dev/null 2>&1; then
    READY=1
    break
  fi
  sleep 0.5
done

if [ "$READY" -ne 1 ]; then
  echo "✗ 服务未在 20 秒内就绪，最近日志："
  pm2 logs "$PM2_NAME" --lines 30 --nostream || true
  restore_prev
  exit 1
fi
echo "✓ 健康检查通过"

node scripts/deploy-check.mjs || {
  echo "✗ 自检未通过，见上方 FAIL 项"
  restore_prev
  exit 1
}

echo ""
echo "================================================"
echo " 部署完成（$STAMP）"
echo " 本机：http://127.0.0.1:3000"
echo " 域名：https://swzl.gzgmzy.cn（需在宝塔反向代理到 127.0.0.1:3000）"
echo " 日志：pm2 logs $PM2_NAME --lines 50"
echo "================================================"
