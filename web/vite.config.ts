import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

/**
 * 开发期把 /api 代理到后端 8787，避免前端写死后端地址、也免去 CORS 折腾。
 * 生产由后端同源托管 dist，不需要代理。
 */
export default defineConfig({
  plugins: [vue()],
  server: {
    host: true,      // 监听 0.0.0.0，方便手机同局域网打开
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8787',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/api/, '')
      }
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  }
});
