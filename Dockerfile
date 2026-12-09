# ============================================================
# Dockerfile（可选路线：宝塔 → Docker → 编排，粘贴 docker-compose.yml 即可）
# 说明：只装运行依赖，构建产物由本地 npm run pack 打进镜像上下文。
#       基础镜像用 slim（glibc），better-sqlite3 可直接用预编译包。
# ============================================================
FROM node:22-slim

WORKDIR /app
ENV NODE_ENV=production \
    APP_ROOT=/app \
    DATA_DIR=/data \
    TZ=Asia/Shanghai

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund --registry=https://registry.npmmirror.com

COPY dist ./dist
COPY server/dist ./server/dist
COPY .env* ./

RUN mkdir -p /data/uploads

EXPOSE 3000
CMD ["node", "server/dist/index.cjs"]
