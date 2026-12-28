import { createHash } from 'node:crypto'
import { openDevPage } from './dev-deployment'
import type { Page } from '@playwright/test'

// The app signs in with Google OAuth only, which cannot be driven headlessly.
// Instead the suite mints Clerk sign-in tickets with the Backend API and
// activates the session through window.Clerk. auth.setup.ts uses this for
// the persistent organizer; specs that need a second identity (e.g. a player
// joining an event) sign their own contexts in with a different email.

type ClerkUser = { id: string }

async function clerkApi<T>(
  secretKey: string,
  apiPath: string,
  init?: { method?: string; body?: unknown },
): Promise<T> {
  const response = await fetch(`https://api.clerk.com${apiPath}`, {
    method: init?.method ?? 'GET',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    body: init?.body === undefined ? undefined : JSON.stringify(init.body),
  })
  if (!response.ok) {
    throw new Error(
      `Clerk API ${apiPath} failed with ${response.status}: ${await response.text()}`,
    )
  }
  return (await response.json()) as T
}

/**
 * Signs the page's browser context into the app as the given user, creating
 * the Clerk user on first use. Users persist in the Clerk dev instance
 * across runs (the pre-production Convex database may be wiped
 * independently), so lookups come first.
 */
export async function signInWithTicket(
  page: Page,
  email: string,
  name: { firstName: string; lastName: string },
) {
  const secretKey = process.env.CLERK_SECRET_KEY
  const publishableKey = process.env.VITE_CLERK_PUBLISHABLE_KEY
  if (
    !secretKey?.startsWith('sk_test_') ||
    !publishableKey?.startsWith('pk_test_')
  ) {
    throw new Error('Browser E2E requires Clerk development keys')
  }

  // Vite may already be running from another checkout. Check the signed-out
  // page before creating a Clerk user, requesting a ticket or starting a session.
  await openDevPage(page, '/')
  await page.waitForFunction(() => window.Clerk?.loaded === true)
  if (
    (await page.evaluate(() => window.Clerk!.publishableKey)) !== publishableKey
  ) {
    throw new Error('Browser and test Clerk instances differ')
  }

  const existing = await clerkApi<Array<ClerkUser>>(
    secretKey,
    `/v1/users?email_address=${encodeURIComponent(email)}`,
  )
  const user =
    existing[0] ??
    (await clerkApi<ClerkUser>(secretKey, '/v1/users', {
      method: 'POST',
      body: {
        email_address: [email],
        first_name: name.firstName,
        last_name: name.lastName,
        skip_password_requirement: true,
      },
    }))

  const ticket = await clerkApi<{ token: string }>(
    secretKey,
    '/v1/sign_in_tokens',
    { method: 'POST', body: { user_id: user.id } },
  )

  await page.evaluate(async (token) => {
    const clerk = window.Clerk!
    const result = await clerk.client!.signIn.create({
      strategy: 'ticket',
      ticket: token,
    })
    await clerk.setActive({ session: result.createdSessionId })
  }, ticket.token)
  await page.waitForFunction(() => window.Clerk?.user != null)
  await finishAccountSetup(page, user.id, name)
}

// A new account chooses its names before it can use the app. Settings shows
// its sections only once the account is filed, and that same server update
// says whether setup is due, so the dialog is either up by then or not coming.
async function finishAccountSetup(
  page: Page,
  clerkUserId: string,
  name: { firstName: string; lastName: string },
) {
  await page.goto('/settings')
  await page.getByText('Profile privacy').waitFor({ timeout: 30_000 })
  const setup = page.getByRole('dialog', { name: 'Choose your player name' })
  if (await setup.isVisible()) {
    const suffix = createHash('sha256').update(clerkUserId).digest('hex')
    await setup
      .getByRole('textbox', { name: 'Username' })
      .fill(`e2e-${suffix.slice(0, 12)}`)
    await setup.getByLabel('First name').fill(name.firstName)
    await setup.getByLabel('Last name').fill(name.lastName)
    await setup.getByRole('radio', { name: 'Real name' }).click()
    await setup.getByRole('button', { name: 'Continue' }).click()
    await setup.waitFor({ state: 'hidden' })
  }
  await page.goto('/')
}
