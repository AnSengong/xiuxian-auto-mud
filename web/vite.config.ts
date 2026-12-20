import { defineConfig } from 'vite';

/**
 * 开发期：前端 5174，/api 代理到 3100（不做 rewrite，服务端同时挂 /api）。
 * 生产/本地单端口：vite build 到 dist，由 Fastify 在 3100 同源托管。
 */
export default defineConfig({
  server: {
    host: true,
    port: 5174,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3100',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
