import { defineConfig, devices } from '@playwright/test'

/**
 * E2E suite: drives the real SPA in Chromium with every /api/** call mocked
 * at the network layer (see e2e/support/mocks.ts), so no backend, database,
 * or LLM/supplier credentials are needed. Runs against the Vite dev server.
 */
export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: 'http://localhost:4173',
    trace: 'on-first-retry',
    // The landing page and route transitions honor prefers-reduced-motion;
    // reducing motion keeps screenshots/assertions deterministic.
    reducedMotion: 'reduce',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'npm run dev -- --port 4173 --strictPort',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
    env: {
      // Pin the Builder to the v2 agentic sourcing flow (what production
      // runs) so specs are deterministic regardless of local .env files.
      VITE_USE_BOM_AGENT_V2: 'true',
    },
  },
})
