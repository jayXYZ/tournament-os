import { api } from '@paper-pairings/backend/convex/_generated/api.js'
import type {
  Doc,
  Id,
} from '@paper-pairings/backend/convex/_generated/dataModel'
import type { Sandbox } from './sandbox'

export const fixtureFeeCents = 1500
const day = 86_400_000

export async function createDraft(
  sandbox: Sandbox,
  kind: 'direct' | 'approval' | 'badge' | 'onDemand',
) {
  const { organizationId, organize } = sandbox
  const startDate = Math.ceil((Date.now() + 14 * day) / 3600000) * 3600000
  const base = {
    organizationId,
    name: `Stripe E2E ${kind} ${Date.now()}`,
    playerCapacity: 2,
  }
  const tournament = api.tournaments.lifecycle
  const convention = api.conventions.lifecycle
  if (kind === 'badge') {
    const conventionId = await organize(convention.createConvention, {
      ...base,
      startDate,
      endDate: startDate + day,
    })
    return { kind, id: conventionId }
  }
  const tournamentId = await organize(tournament.createTournamentWithPhases, {
    ...base,
    // Already open, so a card is held at signup and charged when play starts.
    // The page's clock can run a minute behind.
    ...(kind === 'onDemand'
      ? {
          onDemand: {
            opensAt: Date.now() - 5 * 60_000,
            closesAt: Date.now() + day / 2,
          },
        }
      : { startDate }),
    format: 'modern',
    phases: [{ phaseOrder: 1, phaseRoundMode: 'fixed', phaseTotalRounds: 1 }],
  })
  return { kind, id: tournamentId }
}

type Draft = Awaited<ReturnType<typeof createDraft>>

export async function publishEvent({ organize, query }: Sandbox, draft: Draft) {
  const tournament = api.tournaments.lifecycle
  const convention = api.conventions.lifecycle
  const { kind, id } = draft
  if (kind === 'badge') {
    const conventionId = id
    await organize(convention.updateConventionVisibility, {
      conventionId,
      visibility: 'unlisted',
    })
    const ticketTypeId = await organize(
      api.conventions.ticketTypes.createTicketType,
      { conventionId, name: 'Sandbox pass', priceCents: fixtureFeeCents },
    )
    await organize(convention.publishConvention, { conventionId })
    const code = await query<string>(
      `return (await ctx.db.get("${conventionId}")).publicCode`,
    )
    return {
      kind,
      id: conventionId,
      ticketTypeId,
      path: `/conventions/${code}`,
    }
  }
  const tournamentId = id
  await organize(tournament.updateTournamentVisibility, {
    tournamentId,
    visibility: 'unlisted',
  })
  await organize(tournament.updateTournamentSetup, {
    tournamentId,
    entryFeeCents: fixtureFeeCents,
    registrationRequiresApproval: kind === 'approval',
  })
  await organize(tournament.updatePairingsAutoPublish, {
    tournamentId,
    autoPublishPairings: true,
  })
  await organize(tournament.publishTournament, { tournamentId })
  const {
    tournament: { publicCode },
  } = await organize(tournament.getTournamentSetup, { tournamentId })
  return { kind, id: tournamentId, path: `/tournaments/${publicCode}` }
}
export type EventFixture = Awaited<ReturnType<typeof publishEvent>>

export async function cancelEvent({ organize, query }: Sandbox, event: Draft) {
  if (event.kind === 'badge') {
    const lifecycle = await query<string>(
      `return (await ctx.db.get("${event.id}")).lifecycle`,
    )
    if (lifecycle !== 'completed' && lifecycle !== 'cancelled')
      await organize(api.conventions.lifecycle.cancelConvention, {
        conventionId: event.id,
      })
    return
  }
  // Closing a line leaves its sessions running, so each one is cancelled too.
  const open = await query<Array<Id<'tournaments'>>>(`
    const event = await ctx.db.get("${event.id}");
    const rows = event.seriesId
      ? await ctx.db.query("tournaments").withIndex("by_seriesId",
          q => q.eq("seriesId",event.seriesId)).take(10)
      : [event];
    return rows.filter(row => row.lifecycle !== "completed" && row.lifecycle !== "cancelled")
      .sort((a, b) => !!b.onDemand - !!a.onDemand).map(row => row._id)`)
  for (const tournamentId of open)
    await organize(api.tournaments.lifecycle.cancelTournament, { tournamentId })
}

// Each fixture has one buyer. Read through the event index so a second
// order or an accidental duplicate seat cannot hide behind a "latest" query.
export function state({ query }: Sandbox, event: EventFixture) {
  const field = event.kind === 'badge' ? 'conventionId' : 'tournamentId'
  const index =
    event.kind === 'badge'
      ? 'by_conventionId_and_status'
      : 'by_tournamentId_and_status_and_offerGeneration'
  return query<{
    count: number
    lifecycle: string
    order: Doc<'paymentOrders'>
    registration:
      Doc<'tournamentRegistrations'> | Doc<'conventionRegistrations'>
  }>(`
    const fixture = await ctx.db.get("${event.id}");
    // An order moves with its player from the line to a session and back.
    const ids = fixture.seriesId
      ? (await ctx.db.query("tournaments").withIndex("by_seriesId",
          q => q.eq("seriesId",fixture.seriesId)).take(10)).map(row => row._id)
      : [fixture._id];
    const orders = (await Promise.all(ids.map(id => ctx.db.query("paymentOrders")
      .withIndex("${index}", q => q.eq("${field}",id)).take(2)))).flat();
    if (orders.length !== 1) throw new Error("Expected one checkout order");
    const [order] = orders;
    const event = await ctx.db.get(order.${field});
    const seats = await ctx.db.query("seatCounts")
      .withIndex("by_ownerId_and_shard", q => q.eq("ownerId",event._id)).collect();
    return {order, registration:await ctx.db.get(order.registrationId),
      count:seats.reduce((sum, {taken}) => sum + taken, 0),
      lifecycle:event.lifecycle};
  `)
}

export async function finishTournament(
  { organize }: Sandbox,
  tournamentId: Id<'tournaments'>,
) {
  // A guest is fee-exempt and gives the paying player a single real match.
  await organize(api.tournaments.registrations.addGuest, {
    tournamentId,
    displayName: 'E2E Guest',
  })
  const rounds = api.tournaments.rounds
  const roundId = await organize(rounds.startTournament, { tournamentId })
  const [{ match, players }] = await organize(rounds.listRoundPairings, {
    roundId,
  })
  await organize(rounds.recordMatchResult, {
    matchId: match._id,
    playerOneRegistrationId: players[0].playerId,
    playerTwoRegistrationId: players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  })
  await organize(rounds.completeRound, { roundId })
  await organize(api.tournaments.lifecycle.completeTournament, { tournamentId })
}
