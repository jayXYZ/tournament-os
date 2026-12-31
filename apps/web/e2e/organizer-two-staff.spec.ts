import { expect, test } from '@playwright/test'
import { signInWithTicket } from './clerk-ticket'
import { devDeployment, openDevPage } from './dev-deployment'
import {
  ORGANIZATION_NAME,
  advanceStep,
  createTestTournament,
  ensureOrganization,
  seedTestPlayers,
} from './helpers'
import { exerciseTransitions } from './two-staff'
import type { Page } from '@playwright/test'

const staffEmail = 'e2e-scorekeeper@example.com'

// The second Clerk sign-in happens inside each test.
test.use({ trace: 'off' })

async function prepareStaff(owner: Page, staff: Page) {
  await openDevPage(owner, '/admin')
  await ensureOrganization(owner)
  await owner.goto('/admin/staff')
  await expect(
    owner.getByRole('button', { name: ORGANIZATION_NAME }),
  ).toBeVisible()
  const members = owner
    .locator('section')
    .filter({ has: owner.getByRole('heading', { name: 'Members' }) })
  const more = members.getByRole('button', { name: 'Load more members' })
  const statuses = members.getByText(/^(active|inactive|pending)$/)
  await expect(statuses.first()).toBeVisible()
  while (await more.isVisible()) {
    const count = await statuses.count()
    await more.click()
    await expect(statuses.nth(count)).toBeVisible()
  }
  async function expectMembership(email: string, role: 'owner' | 'staff') {
    const row = members.getByText(email, { exact: true }).locator('..')
    await expect(row.getByText(role, { exact: true })).toBeVisible()
    await expect(row.getByText('active', { exact: true })).toBeVisible()
  }
  await expectMembership('e2e-organizer@example.com', 'owner')
  const member = members.getByText(staffEmail, { exact: true })
  if (!(await member.isVisible())) {
    // Never create an invitation on a deployment configured to send mail.
    const names = await devDeployment().cli('env', 'list', '--names-only')
    if (names.split(/\s+/).includes('INVITATION_MAIL_MODE')) {
      throw new Error(
        'Use a dev workspace with invitation mail unset or an existing E2E scorekeeper membership.',
      )
    }
    await owner.getByLabel('Email', { exact: true }).fill(staffEmail)
    await owner.getByRole('button', { name: 'Create invitation' }).click()
    await expect(owner.getByText('Invitation pending').first()).toBeVisible()
  }
  await signInWithTicket(staff, staffEmail, {
    firstName: 'E2E',
    lastName: 'Scorekeeper',
  })
  await expectMembership(staffEmail, 'staff')
  // Signing in ends on a fresh page, where Clerk may still be loading.
  const userId = async (page: Page) => {
    await page.waitForFunction(() => window.Clerk?.user != null)
    return page.evaluate(() => window.Clerk!.user?.id)
  }
  const identities = await Promise.all([userId(owner), userId(staff)])
  expect(identities).toEqual([expect.any(String), expect.any(String)])
  expect(identities[0]).not.toBe(identities[1])
  await owner.goto('/admin')
}

// Read only this fixture and return counts and roles, never player data.
async function expectStoredProgress(manager: string, name: string) {
  const code = manager.split('/').at(-1)!
  const saved = await devDeployment().query(`
    const tournament = await ctx.db.query("tournaments").withIndex("by_publicCode",
      q => q.eq("publicCode", ${JSON.stringify(code)})).unique();
    if (!tournament?.isTestEvent || tournament.name !== ${JSON.stringify(name)})
      throw new Error("Expected the new test tournament");
    const byEvent = q => q.eq("tournamentId", tournament._id);
    const log = await ctx.db.query("tournamentAuditEvents")
      .withIndex("by_tournamentId", byEvent).take(40);
    if (log.length === 40) throw new Error("Unexpected audit log size");
    const roles = new Map();
    const actions = [];
    for (const {actorUserId, event} of log) {
      if (!["pairings_published", "round_timer_changed", "round_completed",
            "round_started", "tournament_completed"].includes(event.type)) continue;
      if (!roles.has(actorUserId)) {
        const member = await ctx.db.query("organizationMemberships")
          .withIndex("by_organizationId_and_userId_and_status", q =>
            q.eq("organizationId", tournament.organizationId).eq("userId", actorUserId)).unique();
        roles.set(actorUserId, member.role);
      }
      actions.push([roles.get(actorUserId), event.type, event.operation].filter(Boolean));
    }
    const phase = await ctx.db.query("tournamentPhases").withIndex("by_tournamentId_and_phaseOrder", byEvent).unique();
    const rounds = await ctx.db.query("tournamentRounds").withIndex("by_tournamentPhaseId_and_roundNumber",
      q => q.eq("tournamentPhaseId", phase._id)).take(3);
    const standings = [];
    for (const round of rounds) {
      const rows = await ctx.db.query("roundStandings").withIndex("by_tournamentRoundId_and_rank",
        q => q.eq("tournamentRoundId", round._id)).take(5);
      standings.push([round.roundStatus, rows.length]);
    }
    return { lifecycle: tournament.lifecycle, actors: roles.size, actions, standings };
  `)
  expect(saved).toEqual({
    lifecycle: 'completed',
    actors: 2,
    actions: [
      ['owner', 'pairings_published'],
      ['staff', 'round_timer_changed', 'started'],
      ['owner', 'round_completed'],
      ['owner', 'round_started'],
      ['staff', 'pairings_published'],
      ['owner', 'round_completed'],
      ['staff', 'tournament_completed'],
    ],
    standings: [
      ['completed', 4],
      ['completed', 4],
    ],
  })
}

for (const mode of ['hold', 'review'] as const) {
  test(`two staff: a remote advance invalidates the current ${mode}`, async ({
    page: owner,
    browser,
    baseURL,
  }) => {
    const context = await browser.newContext({
      baseURL,
      storageState: { cookies: [], origins: [] },
    })
    try {
      const staff = await context.newPage()
      await prepareStaff(owner, staff)
      const name = `E2E Two Staff ${mode} ${Date.now()}`
      const manager = await createTestTournament(owner, {
        name,
        playerCount: 4,
        roundCount: 2,
      })
      await advanceStep(owner, 'Publish & open registration')
      await seedTestPlayers(owner, manager, 4)
      await advanceStep(owner, 'Generate pairings')
      await exerciseTransitions(
        owner,
        staff,
        manager,
        name,
        mode,
        (label, run) => test.step(label, run),
        () => expectStoredProgress(manager, name),
      )
    } finally {
      await context.close()
    }
  })
}
