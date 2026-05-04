import { resolve } from 'path'
import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: true,
    port: 3000,
    allowedHosts: ['cirqetai.com', 'www.cirqetai.com'],
    proxy: {
      '/api': {
        target: process.env.API_TARGET ?? 'http://localhost:8001',
        changeOrigin: true,
        rewrite: (path: string) => path.replace(/^\/api/, ''),
      },
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        app: resolve(__dirname, 'app.html'),
        order: resolve(__dirname, 'order.html'),
        search: resolve(__dirname, 'search.html'),
      },
    },
  },
})
