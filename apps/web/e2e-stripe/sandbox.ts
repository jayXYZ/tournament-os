import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseEnv, promisify } from 'node:util'
import Stripe from 'stripe'
import { getFunctionName } from 'convex/server'
import { api, internal } from '@paper-pairings/backend/convex/_generated/api.js'
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

const backend = fileURLToPath(
  new URL('../../../packages/backend/', import.meta.url),
)

// Use the same dev CLI mechanism as native E2E. Never inherit a selector
// that could redirect "convex run" to a different deployment.
function devDeployment() {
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

export async function openSandbox() {
  const account = process.env.STRIPE_E2E_ACCOUNT_ID
  const organizationId = process.env.STRIPE_E2E_ORGANIZATION_ID as
    | Id<'organizations'>
    | undefined
  if (
    !account ||
    !/^acct_[a-zA-Z0-9]+$/.test(account) ||
    !organizationId ||
    !/^[a-z0-9]+$/.test(organizationId)
  ) {
    throw new Error(
      'Set STRIPE_E2E_ACCOUNT_ID and STRIPE_E2E_ORGANIZATION_ID to the sandbox platform and dev organization IDs',
    )
  }
  const { cli, env, query, site } = devDeployment()
  const [key, issuer, origin] = await Promise.all(
    ['STRIPE_SECRET_KEY', 'CLERK_JWT_ISSUER_DOMAIN', 'WEB_APP_ORIGIN'].map(env),
  )
  if (!/^([rs]k)_test_/.test(key))
    throw new Error('Convex must use a Stripe test key')
  if (
    !process.env.CLERK_SECRET_KEY?.startsWith('sk_test_') ||
    !new URL(issuer).hostname.endsWith('.clerk.accounts.dev')
  )
    throw new Error('Expected development Clerk credentials')
  const stripe = new Stripe(key)
  const platform = await stripe.accounts.retrieve(null).catch(() => {
    throw new Error(
      'Unable to verify the Stripe platform with the Convex test key',
    )
  })
  if (platform.id !== account)
    throw new Error(
      'Convex Stripe platform does not match STRIPE_E2E_ACCOUNT_ID',
    )

  // Select only the explicitly named development workspace. Use its creator
  // for organizer mutations, never a browser session or a live Clerk login.
  const { tokenIdentifier, recipient } = await query<{
    tokenIdentifier: string
    recipient: string
  }>(`
    const id = ctx.db.normalizeId("organizations", ${JSON.stringify(organizationId)});
    const org = id && await ctx.db.get(id);
    if (org?.status !== "active") throw new Error("Expected active dev organization");
    const link = await ctx.db.query("organizationStripeAccounts")
      .withIndex("by_organizationId", q => q.eq("organizationId", id)).unique();
    const owner = await ctx.db.get(org.createdBy);
    return { tokenIdentifier: owner.tokenIdentifier, recipient: link?.stripeAccountId ?? "" };
  `)
  if (
    !/^acct_[A-Za-z0-9]+$/.test(recipient) ||
    !tokenIdentifier.startsWith(issuer + '|')
  )
    throw new Error(
      'Expected a real sandbox Connect recipient and dev organizer',
    )
  const identity = JSON.stringify({
    tokenIdentifier,
    issuer,
    subject: tokenIdentifier.slice(issuer.length + 1),
  })
  async function organize<
    TFunction extends FunctionReference<'query' | 'mutation' | 'action'>,
  >(
    fn: TFunction,
    args: FunctionArgs<TFunction>,
  ): Promise<FunctionReturnType<TFunction>> {
    const output = await cli(
      'run',
      '--identity',
      identity,
      getFunctionName(fn),
      JSON.stringify(args),
    )
    return JSON.parse(output || 'null')
  }
  const status = await organize(api.payments.connect.refreshAccountStatus, {
    organizationId,
  })
  if (!status.payoutsReady)
    throw new Error(
      'Complete sandbox Connect onboarding before running Stripe E2E',
    )
  // The CLI's --identity mode can invoke only public functions. The
  // internal fixture resolves the creator from the checked organization.
  const playerEmail: string = JSON.parse(
    await cli(
      'run',
      getFunctionName(internal.devSeed.prepareStripeE2E),
      JSON.stringify({ organizationId }),
    ),
  )
  return {
    playerEmail,
    stripe,
    organizationId,
    recipient,
    organize,
    query,
    site,
    origin: new URL(origin).origin,
    env,
  }
}

export type Sandbox = Awaited<ReturnType<typeof openSandbox>>
