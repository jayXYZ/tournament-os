import { defineConfig } from '@playwright/test'
import { loadWebEnv } from './e2e/env'

loadWebEnv()

// This opt-in suite requires a fresh catalog on the configured dev deployment.
const port = 3128
const baseURL = `http://localhost:${port}`

export default defineConfig({
  testDir: './e2e-catalog',
  workers: 1,
  timeout: 180_000,
  expect: { timeout: 20_000 },
  reporter: 'list',
  use: { baseURL, trace: 'off', actionTimeout: 25_000 },
  webServer: {
    command: `pnpm dev --port ${port} --strictPort`,
    url: baseURL,
    timeout: 120_000,
  },
})
