import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: true,
    port: 3000,
    hmr: {
      // Windows->WSL2->Docker mount throws transient EISDIR errors after idle;
      // they resolve on refresh, so don't flash the red overlay at the user
      overlay: false,
    },
    watch: {
      // inotify events don't cross the Windows->WSL2->Docker mount; poll instead
      usePolling: true,
      interval: 1000,
    },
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
