import { expect, test } from '@playwright/test'
import { signInWithTicket } from './clerk-ticket'
import { devDeployment, openDevPage } from './dev-deployment'
import {
  ORGANIZATION_NAME,
  advanceButton,
  advanceStep,
  createTestTournament,
  ensureOrganization,
  enterResult,
  seedTestPlayers,
} from './helpers'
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
  const userId = (page: Page) => page.evaluate(() => window.Clerk!.user?.id)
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
          .withIndex("by_organizationId_and_userId", q =>
            q.eq("organizationId", tournament.organizationId).eq("userId", actorUserId)).unique();
        roles.set(actorUserId, member.role);
      }
      actions.push([roles.get(actorUserId), event.type, event.operation].filter(Boolean));
    }
    const phase = await ctx.db.query("tournamentPhases").withIndex("by_tournamentId", byEvent).unique();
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

// Count attempts, including commands that would be refused by the server.
// Only observe the staff page. All other advances come from the owner.
function watchAdvances(page: Page) {
  const commands: Array<string> = []
  page.on('websocket', (socket) => {
    if (!socket.url().endsWith('/sync')) return
    socket.on('framesent', ({ payload }) => {
      const frame = JSON.parse(payload.toString())
      if (frame.type !== 'Mutation') return
      if (frame.udfPath === 'tournaments/rounds:advance') {
        // The third field of model/progression.advanceTarget is the step kind.
        const [, , kind] = JSON.parse(frame.args[0].expectedTarget)
        commands.push(kind)
      } else if (frame.udfPath.startsWith('tournaments/')) {
        // A direct lifecycle, pairing or timer mutation would bypass advance.
        commands.push(frame.udfPath)
      }
    })
  })
  return commands
}

type Step = { action: string; target: string }

function trigger(page: Page, { action }: Step) {
  return advanceButton(page, 'Hold to ' + action.toLowerCase())
}

async function review(
  page: Page,
  step: Step,
  input: 'click' | 'Enter' | 'Space',
) {
  const { action, target } = step
  const button = trigger(page, step)
  await expect(button).toBeEnabled()
  if (input === 'click') await button.click()
  else await button.press(input)
  const dialog = page.getByRole('alertdialog', {
    name: action + '?',
    exact: true,
  })
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveAccessibleDescription(target)
  const cancel = dialog.getByRole('button', { name: 'Cancel', exact: true })
  await expect(cancel).toBeFocused()
  const confirm = dialog.getByRole('button', { name: action, exact: true })
  await expect(confirm).toBeEnabled()
  return { confirm, cancel }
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
      await advanceStep(owner, 'Hold to publish and open registration')
      await seedTestPlayers(owner, manager, 4)
      await advanceStep(owner, 'Hold to generate pairings')
      await owner.goto(manager + '/pairings')
      const commands = watchAdvances(staff)
      if (mode === 'hold') await staff.clock.install()
      await staff.goto(manager + '/pairings')
      const expected: Array<string> = []
      const publish = (round: number) => ({
        action: 'Publish pairings',
        target: `${name} · Round ${round} of 2 · Players cannot see their tables until pairings are published.`,
      })
      const timer = {
        action: 'Start round timer',
        target: `${name} · Round 1 of 2 · 50:00 round. Results can be entered before the timer starts.`,
      }
      const generate = {
        action: 'Generate pairings',
        target: `${name} · Round 2 · Pairs the next round from the posted standings.`,
      }
      const complete = {
        action: 'Complete round and post standings',
        target: `${name} · Round 2 of 2 · All results are in. Posts standings and readies the next round.`,
      }
      const finish = {
        action: 'Complete tournament',
        target: `${name} · Posts final standings and closes the event.`,
      }

      async function race(from: Step, to: Step, kind: string) {
        const remote = await review(owner, from, 'click')
        const current = trigger(staff, from)
        await expect(current).toBeEnabled()
        const pointer = kind === 'publishPairings'
        if (mode === 'hold') {
          // Stop only the scorekeeper's clock. Network and the owner's
          // confirmation run normally while the hold is halfway through.
          if (pointer) await current.hover()
          else await current.focus()
          await staff.clock.pauseAt(
            new Date(await staff.evaluate(() => Date.now() + 2000)),
          )
          if (pointer) await staff.mouse.down()
          else await staff.keyboard.down('Enter')
          await staff.clock.runFor(400)
          await expect(current).toHaveAttribute('data-phase', 'holding')
          const progress = await current.evaluate((button) =>
            Number(button.style.getPropertyValue('--hold-progress')),
          )
          expect(progress).toBeCloseTo(0.5, 1)
        } else {
          const { cancel } = await review(staff, from, 'click')
          await cancel.click()
          await expect(current).toBeFocused()
          await review(staff, from, 'Enter')
        }
        expect(commands).toEqual(expected)
        await remote.confirm.click()
        const replacement = trigger(staff, to)
        await expect(replacement).toBeEnabled()
        if (mode === 'hold') {
          await staff.clock.runFor(600)
          if (pointer) await staff.mouse.up()
          else await staff.keyboard.up('Enter')
          await expect(replacement).toHaveAttribute('data-phase', 'idle')
        } else {
          await expect(replacement).toBeFocused()
        }
        await expect(staff.getByRole('alertdialog')).toHaveCount(0)
        // Reconnect independently before retrying, so a stale local board
        // cannot hide publication, a running timer or a closed event.
        await owner.reload()
        await expect(trigger(owner, to)).toBeEnabled()
        expect(commands).toEqual(expected)
        if (mode === 'hold') {
          await replacement.focus()
          await staff.keyboard.down('Enter')
          await staff.clock.runFor(900)
          await staff.keyboard.up('Enter')
          await staff.clock.resume()
        } else {
          const { confirm } = await review(staff, to, 'Space')
          expect(commands).toEqual(expected)
          if (pointer) await confirm.click()
          else await confirm.press('Enter')
        }
        expected.push(kind)
        await expect.poll(() => commands).toEqual(expected)
      }

      await test.step('publish → start timer', async () => {
        await race(publish(1), timer, 'startTimer')
        await expect(advanceButton(owner, '0 of 2 results in')).toBeDisabled()
        await owner.reload()
        await expect(
          owner.getByRole('link', { name: 'Round timer: open timer controls' }),
        ).toHaveText(/^\d+:\d\d$/)
      })
      await enterResult(owner, 0, 2, 0)
      await enterResult(owner, 1, 2, 1)
      await advanceStep(owner, 'Hold to complete round and post standings')

      await test.step('generate next round → publish', async () => {
        await race(generate, publish(2), 'publishPairings')
        await expect(trigger(owner, timer)).toBeEnabled()
        await owner.reload()
        await expect(trigger(owner, timer)).toBeEnabled()
        await expect(owner.getByLabel('Unreported')).toHaveCount(2)
      })
      await enterResult(owner, 0, 2, 0)
      await enterResult(owner, 1, 2, 1)
      await test.step('complete final round → finish tournament', async () => {
        await race(complete, finish, 'completeTournament')
        await expect(advanceButton(owner, 'Tournament complete')).toBeVisible()
        await owner.reload()
        await expect(advanceButton(owner, 'Tournament complete')).toBeVisible()
        await expectStoredProgress(manager, name)
        expect(commands).toEqual(expected)
      })
    } finally {
      await context.close()
    }
  })
}
