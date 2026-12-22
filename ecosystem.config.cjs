/**
 * ecosystem.config.cjs
 * PM2 进程配置（宝塔一键部署使用）
 * 启动：bash scripts/deploy.sh（内部调用 pm2 startOrReload ecosystem.config.cjs）
 * 说明：单实例 fork 模式即可，SQLite 不适合多进程同时写入。
 * 业务配置（飞书 App、端口等）在项目根目录 .env，这里只放进程级参数。
 */
module.exports = {
  apps: [
    {
      name: 'xyswzlxt',
      cwd: __dirname,
      script: 'server/dist/index.cjs',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      // 语义匹配模型（bge-base-zh-v1.5 ONNX）常驻约 300MB，需给推理留足内存余量
      max_memory_restart: '850M',
      time: true,
      env: {
        NODE_ENV: 'production',
        APP_ROOT: __dirname,
        TZ: 'Asia/Shanghai'
      }
    }
  ]
}
