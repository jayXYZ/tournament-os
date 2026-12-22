import { defineConfig, devices } from '@playwright/test'
import { loadWebEnv } from './e2e/env'

// The standalone broadcast rehearsal serves a test bundle in memory with
// a disposable loopback backend. Never start a cloud session for that run.
if (
  process.argv.some((arg) => /(?:^|\/)broadcast(?:\.spec(?:\.ts)?)?$/.test(arg))
)
  process.env.PP_BROADCAST_REHEARSAL = '1'
// Playwright workers inherit the environment, but not the CLI test filter.
const rehearsal = process.env.PP_BROADCAST_REHEARSAL === '1'
if (!rehearsal) loadWebEnv()

export const ORGANIZER_STORAGE_STATE = 'e2e/.auth/organizer.json'

// The suite runs against the local Vite dev server backed by the cloud dev
// Convex deployment. Convex functions are pushed by `convex dev` (or
// `convex dev --once`), not by this config — run the backend dev process when
// backend code has changed.
export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  // Driving a full tournament through the UI takes a while.
  timeout: 240_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
  },
  webServer: rehearsal
    ? undefined
    : {
        command: 'pnpm dev',
        url: 'http://localhost:3000',
        reuseExistingServer: true,
        timeout: 120_000,
      },
  projects: rehearsal
    ? [
        {
          name: 'broadcast',
          testMatch: /broadcast\.spec\.ts$/,
          use: { ...devices['Desktop Chrome'], trace: 'off' },
        },
      ]
    : [
        { name: 'setup', testMatch: /auth\.setup\.ts/ },
        {
          name: 'chromium',
          testIgnore: /broadcast\.spec\.ts$/,
          use: {
            ...devices['Desktop Chrome'],
            storageState: ORGANIZER_STORAGE_STATE,
          },
          dependencies: ['setup'],
        },
      ],
})
