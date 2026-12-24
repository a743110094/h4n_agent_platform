import { fileURLToPath, URL } from 'node:url'

import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

/**
 * 产物落 web/dist，由 agent 的 HTTP 层直接当静态目录服务（src/http/server.js 的 WEB_DIR）。
 *
 * `assetsDir: 'assets'` 不是默认值凑巧对上 —— 服务端只放行 `/assets/*` 这一条通配路由
 * （其余路径一律 404，见 serveStatic 的 confineTo）。改这个名字会让所有 JS/CSS 404，
 * 而首页 HTML 还能正常返回，表现为"白屏但没报 404 页面"。
 */
// 代理目标跟着后端的 PORT 走：两个进程读同一个变量，就不用手动改这里的端口。
const backend = `http://127.0.0.1:${process.env.PORT || 8787}`

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: [
      { find: '@', replacement: fileURLToPath(new URL('./src', import.meta.url)) },
      // GenUI 共享 Catalog/schema（前后端唯一一份），位置：repo 根 shared/genui/
      { find: '@genui', replacement: fileURLToPath(new URL('../shared/genui', import.meta.url)) },
      /**
       * shared/genui/catalog.js 在 web/ 之外，裸包名不会按它自己的位置找到
       * web/node_modules（Vite 只从项目根解析）。显式指向 web 侧已装的同版本，
       * 保证前端与后端用的是同一份包，也不依赖 repo 根有没有 node_modules。
       * 用精确匹配（数组形式）而不是前缀 alias，否则 `@json-render/vue/schema`
       * 会被吞成裸目录。
       */
      { find: /^@json-render\/core$/, replacement: fileURLToPath(new URL('./node_modules/@json-render/core', import.meta.url)) },
      // 子路径要排在裸包名**前面**：字符串 alias 是前缀匹配，放后面会被前者吃掉
      { find: /^@json-render\/vue\/schema$/, replacement: fileURLToPath(new URL('./node_modules/@json-render/vue/dist/schema.mjs', import.meta.url)) },
      { find: /^@json-render\/vue$/, replacement: fileURLToPath(new URL('./node_modules/@json-render/vue', import.meta.url)) },
      { find: /^zod$/, replacement: fileURLToPath(new URL('./node_modules/zod', import.meta.url)) },
    ],
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    // 线上是内网 http 域名，没人会去看 sourcemap；少几 MB 产物
    sourcemap: false,
    // 超过 500 kB 的都是懒加载 chunk（mermaid / @vue/compiler-sfc），
    // 不在首屏路径上；首屏入口 ~490 kB 未超线。这里只消音，不缩体积。
    chunkSizeWarningLimit: 1000,
    emptyOutDir: true,
  },
  server: {
    host: '127.0.0.1',
    port: 5273,
    // 本地 `npm run dev` 时把接口打到本机跑着的 agent 上，
    // 这样前端热更新与真实后端可以同时用。
    proxy: {
      '/v1': backend,
      '/healthz': backend,
      '/metrics.json': backend,
    },
  },
})
