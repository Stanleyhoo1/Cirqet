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
})
