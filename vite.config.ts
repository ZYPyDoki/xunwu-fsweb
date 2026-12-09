/**
 * vite.config.ts
 * 职责：Vite 6 工程配置 —— Vue 插件、Arco 组件/图标按需自动导入、
 *       @ → src 路径别名、Less 全局变量注入与 Arco 主题定制。
 * 依赖：@vitejs/plugin-vue、unplugin-auto-import、unplugin-vue-components（ArcoResolver）
 */
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import AutoImport from 'unplugin-auto-import/vite'
import Components from 'unplugin-vue-components/vite'
import { ArcoResolver } from 'unplugin-vue-components/resolvers'
import { fileURLToPath, URL } from 'node:url'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    vue(),
    // API 自动导入：vue / vue-router / pinia 的常用 API，以及 Arco 命令式 API（Message、Modal 等）
    AutoImport({
      imports: ['vue', 'vue-router', 'pinia'],
      resolvers: [ArcoResolver({ importStyle: 'less' })],
      dts: 'src/auto-imports.d.ts',
      eslintrc: { enabled: false }
    }),
    // 组件自动按需导入：模板中的 <a-xxx> 自动解析并附带样式 sideEffect
    Components({
      resolvers: [
        ArcoResolver({
          sideEffect: true, // 加载组件对应样式
          importStyle: 'less' // 走 Less 源码，使 variables.less 中的主题变量覆盖生效
        })
      ],
      dts: 'src/components.d.ts'
    })
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    }
  },
  css: {
    preprocessorOptions: {
      less: {
        // Arco 的 Less 源码内含内联 JS，必须开启
        javascriptEnabled: true,
        // 每个 Less 文件编译前注入全局变量（Arco 主题覆盖 + 自定义主题变量）
        additionalData: `@import "@/styles/variables.less";`
      }
    }
  },
  server: {
    port: 5173,
    open: false,
    proxy: {
      // 本地开发时把 API 与上传文件转发到 Node 服务
      '/api': 'http://127.0.0.1:3000',
      '/uploads': 'http://127.0.0.1:3000'
    }
  }
})
