import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

// Separate from vite.config.ts so the dev-server proxy config stays isolated
// from the test runner. Vitest picks this file up automatically.
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    // Only run our unit tests, not the ad-hoc scripts/ harness files.
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
})
