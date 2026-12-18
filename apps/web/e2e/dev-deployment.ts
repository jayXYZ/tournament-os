import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv, promisify } from 'node:util'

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
  return { cli, env, query, site: `https://${host}.convex.site` }
}
