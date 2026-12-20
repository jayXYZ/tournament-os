import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv, promisify } from 'node:util'
import type { Page } from '@playwright/test'

const backend = fileURLToPath(
  new URL('../../../packages/backend/', import.meta.url),
)

// Use the same dev CLI mechanism as native E2E. Never inherit a selector
// that could redirect "convex run" to a different deployment.
export function devDeployment() {
  const { CONVEX_DEPLOYMENT: deployment } = parseEnv(
    readFileSync(backend + '.env.local', 'utf8'),
  )
  if (!deployment || !/^dev:[a-z0-9-]+$/.test(deployment))
    throw new Error('Expected a Convex dev deployment')
  const host = deployment.slice(4)
  if (process.env.VITE_CONVEX_URL !== `https://${host}.convex.cloud`)
    throw new Error('Web and backend Convex deployments differ')
  async function cli(...args: Array<string>) {
    const { stdout } = await promisify(execFile)(
      'pnpm',
      ['exec', 'convex', ...args],
      {
        cwd: backend,
        timeout: 45_000,
        env: {
          ...process.env,
          CONVEX_DEPLOYMENT: deployment,
          CONVEX_DEPLOY_KEY: '',
          CONVEX_DEPLOYMENT_TOKEN: '',
          // Block dotenv from restoring inputs for the CLI's deploy key exchange.
          CONVEX_DEPLOY_CONFIG: '',
          VERCEL_OIDC_TOKEN: '',
          CONVEX_SELF_HOSTED_URL: '',
          CONVEX_SELF_HOSTED_ADMIN_KEY: '',
        },
      },
    )
    return stdout.trim()
  }
  const env = (name: string) => cli('env', 'get', name)
  const query = async <T>(source: string): Promise<T> =>
    JSON.parse(await cli('run', '--inline-query', source))
  return {
    cli,
    env,
    query,
    host: `${host}.convex.cloud`,
    site: `https://${host}.convex.site`,
  }
}

// Check the browser's actual sync connection, including when storage state
// is reused to open the organizer workspace.
export async function openDevPage(page: Page, path: string) {
  const { host } = devDeployment()
  const [socket] = await Promise.all([
    page.waitForEvent('websocket', {
      predicate: (candidate) =>
        new URL(candidate.url()).pathname.endsWith('/sync'),
      timeout: 20_000,
    }),
    page.goto(path),
  ])
  if (new URL(socket.url()).origin !== `wss://${host}`) {
    throw new Error('Browser and CLI Convex deployments differ')
  }
}
