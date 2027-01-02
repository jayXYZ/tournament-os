import { afterEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { adjudicate } from "./adjudicationFixtures.runtime";
import { participantRegistrations } from "./model/registrations";
import {
  organizerDrop,
  organizerIdentity,
  organizerReinstate,
  playOutCurrentRound,
  seedOrganizer,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle, rounds, testing } = api.tournaments;

afterEach(() => {
  vi.useRealTimers();
});

const none = { dropped: 0, eliminated: 0, disqualified: 0 };

// The counts the organizer board shows, checked against the whole roster.
async function checkedCounts(
  t: ReturnType<typeof createConvexTest>,
  tournamentId: Id<"tournaments">,
) {
  const { field } = await t
    .withIdentity(organizerIdentity)
    .query(rounds.getPairingsBoard, { tournamentId });
  const roster = await t.run((ctx) =>
    participantRegistrations(ctx, tournamentId),
  );
  const status = (value: string) =>
    roster.filter((row) => row.participationStatus === value).length;
  expect(field).toEqual({
    confirmed: roster.length,
    active: status("active"),
    dropped: status("dropped"),
    eliminated: status("eliminated"),
    disqualified: status("disqualified"),
  });
  const { dropped, eliminated, disqualified } = field;
  return { dropped, eliminated, disqualified };
}

const rows = (t: ReturnType<typeof createConvexTest>) =>
  t.run((ctx) => ctx.db.query("participationCounts").collect());

test("the counts stay exact through every way a player leaves or returns", async () => {
  const t = createConvexTest(true);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Counts",
    playerCount: 8,
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: { kind: "top_X_players", playerCount: 4 },
      },
      {
        phaseOrder: 2,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const staff = t.withIdentity(organizerIdentity);
  const event = { tournamentId };
  const counts = () => checkedCounts(t, tournamentId);
  const dq = (registrationId: Id<"tournamentRegistrations">) =>
    adjudicate(staff, { kind: "dq", registrationId, reason: "Ruling" });
  expect(await counts()).toEqual(none);
  const swiss = await staff.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);
  const ranked = (
    await staff.query(rounds.listRoundStandings, { roundId: swiss })
  ).map((row) => row.standing.playerId);

  // Rank 8 drops, returns and drops again. Rank 7 is disqualified.
  await organizerDrop(staff, ranked[7]);
  expect(await counts()).toEqual({ ...none, dropped: 1 });
  await organizerReinstate(staff, ranked[7]);
  expect(await counts()).toEqual(none);
  await organizerDrop(staff, ranked[7]);
  await dq(ranked[6]);
  const beforeCut = { dropped: 1, eliminated: 0, disqualified: 1 };
  expect(await counts()).toEqual(beforeCut);

  // Ranks 5 and 6 miss the cut, and a rewind brings them back.
  await staff.mutation(rounds.generateNextRound, event);
  expect(await counts()).toEqual({ ...beforeCut, eliminated: 2 });
  await staff.mutation(rounds.rewindLatestRound, event);
  expect(await counts()).toEqual(beforeCut);
  await staff.mutation(rounds.completeRound, { roundId: swiss });
  await staff.mutation(rounds.generateNextRound, event);

  // A drop keeps its elimination, so the player returns eliminated.
  await organizerReinstate(staff, ranked[7]);
  expect(await counts()).toEqual({ ...none, eliminated: 3, disqualified: 1 });
  await playOutCurrentRound(t, tournamentId);
  expect(await counts()).toEqual({ ...none, eliminated: 5, disqualified: 1 });
  await dq(ranked[5]);
  expect(await counts()).toEqual({ ...none, eliminated: 4, disqualified: 2 });
  await staff.mutation(rounds.generateNextRound, event);
  await staff.mutation(rounds.rewindLatestRound, event);
  expect(await counts()).toEqual({
    ...none,
    eliminated: 2,
    disqualified: 2,
  });
  expect(await rows(t)).toHaveLength(1);

  // A copy starts from zero without touching the original.
  const { revision } = await staff.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  const before = await rows(t);
  const copy = await staff.mutation(lifecycle.cloneTournament, {
    tournamentId,
    revision,
    date: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
    decklistDeadline: null,
    registrationClosesAt: null,
    refundDeadline: null,
  });
  expect(await checkedCounts(t, copy.tournamentId)).toEqual(none);
  expect(await rows(t)).toEqual(before);
});

test("resetting a test event clears its counts and deleting it removes them", async () => {
  vi.useFakeTimers();
  const t = createConvexTest(true);
  const { organizationId } = await seedOrganizer(t);
  const staff = t.withIdentity(organizerIdentity);
  const tournamentId = await staff.mutation(testing.createTestTournament, {
    organizationId,
    dummyPlayerCount: 4,
    autoStart: true,
  });
  const event = { tournamentId };
  const leave = async () => {
    const [player] = await t.run((ctx) =>
      participantRegistrations(ctx, tournamentId),
    );
    await organizerDrop(staff, player._id);
    expect(await checkedCounts(t, tournamentId)).toEqual({
      ...none,
      dropped: 1,
    });
  };
  await leave();
  await staff.mutation(testing.resetTestTournament, event);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await checkedCounts(t, tournamentId)).toEqual(none);
  await staff.mutation(lifecycle.publishTournament, event);
  await staff.mutation(rounds.startTournament, event);
  await leave();
  await staff.mutation(lifecycle.deleteTournament, event);
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(
    await t.run((ctx) => ctx.db.get("tournaments", tournamentId)),
  ).toBeNull();
  expect(await rows(t)).toEqual([]);
});
