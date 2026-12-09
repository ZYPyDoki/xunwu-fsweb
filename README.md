# 校园失物招领系统（Campus Lost & Found）

一个面向校园场景的失物招领 + 社区系统，支持飞书免登，单进程即可部署。

**技术栈：** Vue 3 · TypeScript · Vite · Arco Design Vue · Express · better-sqlite3

## 功能特性

- 🔵 **飞书免登**：基于飞书 OAuth 的应用内一键登录，支持租户白名单限制，管理员通过 open_id 指定
- 📦 **失物招领**：物品发布（多图上传）、分类浏览、搜索、认领流程
- 💬 **校园论坛**：帖子发布 / 评论 / 置顶
- 📰 **新闻公告**：校园资讯发布与详情阅读
- 🛠 **管理后台**：物品管理、用户管理、数据看板（ECharts 统计）
- 🖼 **每日壁纸**：必应每日壁纸轮播，本地壁纸兜底
- 📱 **移动端适配**：飞书端内与移动端响应式布局

## 快速开始

环境要求：Node.js >= 20

```bash
# 1. 安装依赖
npm install

# 2. 配置环境变量
cp .env.example .env
# 填入你的飞书应用凭证 FEISHU_APP_ID / FEISHU_APP_SECRET
# 本地调试可开启 FEISHU_MOCK=1 用假身份跑通登录流程

# 3. 启动开发
npm run dev          # 前端（Vite）
npm run dev:server   # 后端（tsx watch）
```

## 构建与部署

```bash
npm run build:all    # 构建前端 dist/ 与后端 server/dist/index.cjs
npm start            # 生产模式启动
```

- 数据存储：所有运行时数据（SQLite 数据库、上传图片、JWT 密钥）都在 `data/` 目录，备份 = 复制该目录
- 进程守护：仓库内附带 `ecosystem.config.cjs`（PM2）
- 容器化：`Dockerfile` + `docker-compose.yml`
- 宝塔面板部署：参见 [宝塔部署指南.md](./宝塔部署指南.md)

飞书应用侧需要把「重定向 URL」配置为 `https://你的域名/api/feishu/auth/callback`。

## 项目结构

```
├── src/                 # 前端源码（Vue 3 + TS）
│   ├── views/           # 页面：home / forum / detail / publish / profile / admin / auth
│   ├── components/      # 组件
│   ├── api/             # 接口封装
│   ├── stores/          # Pinia 状态
│   └── layouts/         # 布局
├── server/              # 后端源码（Express + TS）
│   └── routes/          # 路由：items / forum / news / users / admin / feishu / misc
├── scripts/             # 打包、备份、冒烟测试、部署检查
├── public/              # 静态资源（含本地兜底壁纸）
└── data/                # 运行时数据（不入库，已被 gitignore）
```

## 安全说明

- `.env` 与 `data/` 包含密钥与用户数据，已在 `.gitignore` 中排除，请勿提交
- 服务端内置 helmet、express-rate-limit、JWT 会话与 zod 参数校验
- 飞书身份仅存储应用级不透明 open_id，不落用户敏感信息

## License

Copyright 2026 campus-lost-found contributors

Licensed under the [Apache License 2.0](./LICENSE).
