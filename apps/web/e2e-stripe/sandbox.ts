import Stripe from 'stripe'
import { getFunctionName } from 'convex/server'
import { api, internal } from '@paper-pairings/backend/convex/_generated/api.js'
import { devDeployment } from '../e2e/dev-deployment'
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from 'convex/server'
import type { Id } from '@paper-pairings/backend/convex/_generated/dataModel'

export async function openSandbox() {
  const account = process.env.STRIPE_E2E_ACCOUNT_ID
  const organizationId = process.env.STRIPE_E2E_ORGANIZATION_ID as
    Id<'organizations'> | undefined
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
  const prepare = async (): Promise<string> =>
    JSON.parse(
      await cli(
        'run',
        getFunctionName(internal.devSeed.prepareStripeE2E),
        JSON.stringify({ organizationId }),
      ),
    )
  return {
    playerEmail: await prepare(),
    prepare,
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
