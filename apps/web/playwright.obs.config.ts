import { defineConfig } from '@playwright/test'

const port = 3185
const baseURL = 'http://127.0.0.1:' + port
export default defineConfig({
  testDir: './e2e-obs',
  workers: 1,
  retries: 0,
  reporter: 'list',
  use: { baseURL, trace: 'off', viewport: { width: 1920, height: 1080 } },
  webServer: {
    command: process.env.PP_OBS_PRODUCTION
      ? 'pnpm start'
      : 'pnpm dev --host 127.0.0.1 --port ' + port + ' --strictPort',
    url: baseURL + '/build/obs/index.html',
    env: {
      PORT: String(port),
      HOST: '127.0.0.1',
      PP_BUNDLE_CHECK: '1',
      VITE_CONVEX_URL: 'http://127.0.0.1:3210',
      VITE_CLERK_PUBLISHABLE_KEY: 'pk_live_Y2xlcmsuaW52YWxpZCQ',
    },
  },
})
