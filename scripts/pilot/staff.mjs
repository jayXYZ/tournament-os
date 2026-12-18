import {
  disqualification,
  forfeitAndNoShow,
} from "../../apps/web/e2e/adjudication.ts";
import assert from "node:assert/strict";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { exerciseTransitions } from "../../apps/web/e2e/two-staff.ts";
const { lifecycle, rounds, registrations, auditLog } = api.tournaments;

export async function audit(owner, event) {
  const events = [];
  let cursor = null;
  do {
    const response = await owner.query(auditLog.listAuditEvents, {
      ...event,
      paginationOpts: { numItems: 50, cursor },
    });
    events.push(...response.page);
    cursor = response.isDone ? null : response.continueCursor;
  } while (cursor);
  return events.reverse();
}

export async function exercise(open, owner, staff, organizationId) {
  const member = async (client) =>
    (await client.query(api.organizations.getById, { organizationId }))
      .membership;
  const a = await member(owner),
    b = await member(staff);
  assert.equal(a.role, "owner");
  assert.equal(b.role, "staff");
  assert.notEqual(a.userId, b.userId);
  for (const mode of ["hold", "review"]) {
    const name = "Two staff " + mode;
    const { event, board, publicCode } = await smallEvent(name, 2);
    const manager = await open("Owner"),
      operator = await open("StaffA");
    await exerciseTransitions(
      manager,
      operator,
      "/admin/tournaments/" + publicCode,
      name,
      mode,
      async (label, step) => {
        await step();
        console.log(publicCode, mode, label);
      },
      async () => {
        const final = await board();
        assert.equal(final.tournament.lifecycle, "completed");
        assert.equal(final.phases[0].rounds.length, 2);
        for (const round of final.phases[0].rounds) {
          assert.equal(round.roundStatus, "completed");
          assert.equal(
            (
              await owner.query(rounds.listRoundStandings, {
                roundId: round._id,
              })
            ).length,
            4,
          );
        }
        const expected = [
          [a.userId, "pairings_published"],
          [b.userId, "round_timer_changed", "started"],
          [a.userId, "round_completed"],
          [a.userId, "round_started"],
          [b.userId, "pairings_published"],
          [a.userId, "round_completed"],
          [b.userId, "tournament_completed"],
        ];
        const actions = (await audit(owner, event)).filter((r) =>
          expected.some((e) => e[1] === r.event.type),
        );
        assert.deepEqual(
          actions.map(({ actorUserId, event }) =>
            [actorUserId, event.type, event.operation].filter(Boolean),
          ),
          expected,
        );
      },
    );
    await manager.close();
    await operator.close();
  }

  for (const check of [forfeitAndNoShow, disqualification]) {
    const { roundId, publicCode } = await smallEvent(check.name, 1);
    await owner.mutation(rounds.publishPairings, { roundId });
    const page = await open("Owner");
    await check(page, "/admin/tournaments/" + publicCode);
    console.log(publicCode, check.name);
    await page.close();
  }
  async function smallEvent(name, phaseTotalRounds) {
    const tournamentId = await owner.mutation(
      lifecycle.createTournamentWithPhases,
      {
        organizationId,
        name,
        format: "standard",
        playerCapacity: 4,
        startDate: Date.now() + 3600000,
        phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds }],
      },
    );
    const event = { tournamentId };
    await owner.mutation(lifecycle.updatePairingsAutoPublish, {
      ...event,
      autoPublishPairings: false,
    });
    await owner.mutation(lifecycle.publishTournament, event);
    for (const displayName of ["Seat01", "Seat02", "Seat03", "Seat04"])
      await staff.mutation(registrations.addGuest, { ...event, displayName });
    const roundId = await owner.mutation(rounds.startTournament, event);
    const board = () => owner.query(rounds.getPairingsBoard, event);
    const {
      tournament: { publicCode },
    } = await board();

    return { board, event, roundId, publicCode };
  }
}
