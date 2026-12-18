import { defineConfig } from '@playwright/test'
import { loadWebEnv } from './e2e/env'

loadWebEnv()

// Keep the sandbox suite out of regular Playwright discovery. Start a fresh
// Vite process so its deployment matches the one checked by the fixture.
export default defineConfig({
  testDir: './e2e-stripe',
  workers: 1,
  retries: 0,
  timeout: 300_000,
  expect: { timeout: 30_000 },
  reporter: 'list',
  use: {
    baseURL: 'http://localhost:3017',
    headless: process.env.STRIPE_E2E_MANUAL !== '1',
    actionTimeout: 30_000,
    trace: 'off',
  },
  webServer: {
    command: 'pnpm dev --port 3017 --strictPort',
    url: 'http://localhost:3017',
    timeout: 120_000,
  },
})
