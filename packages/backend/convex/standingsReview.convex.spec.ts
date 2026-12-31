import { expect, test, vi } from "vitest";
import { releasedStandings } from "./model/publicResults";
import { adjudicate, auditEvents } from "./adjudicationFixtures.runtime";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerReinstate,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedTournamentWithPlayers,
  playerStandings,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { lifecycle, rounds, player, publicResults, registrations } =
  api.tournaments;
type Round = Id<"tournamentRounds">;

async function field({
  review = true,
  cut = false,
  restricted = false,
  totalRounds = 3,
  withAlias = false,
} = {}) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Review Cup",
    playerCount: withAlias ? 3 : 4,
    autoPublishPairings: false,
    phases: cut
      ? [
          {
            phaseOrder: 1,
            phaseRoundMode: "fixed",
            phaseTotalRounds: 1,
            phaseCutoff: { kind: "top_X_players", playerCount: 2 },
          },
          {
            phaseOrder: 2,
            phaseRoundMode: "dynamic",
            phaseType: "single_elimination",
          },
        ]
      : [
          {
            phaseOrder: 1,
            phaseRoundMode: "fixed",
            phaseTotalRounds: totalRounds,
          },
        ],
  });
  const staff = t.withIdentity(organizerIdentity);
  const entrant = t.withIdentity(playerIdentity(1));
  const args = { tournamentId };
  if (withAlias) {
    const identity = { ...playerIdentity(4), emailVerified: true };
    const registrationId = await staff.mutation(registrations.enrollPlayer, {
      ...args,
      email: identity.email,
    });
    await staff.mutation(registrations.continueAsGuest, {
      registrationId,
      displayName: "Desk alias",
    });
    await t.withIdentity(identity).mutation(api.users.upsertMe, {});
  }
  if (review)
    await staff.mutation(lifecycle.updateTournamentSetup, {
      ...args,
      reviewStandings: true,
      standingsAudience: restricted ? "registered" : "event",
    });
  const { tournament } = await staff.query(lifecycle.getTournamentSetup, args);
  const page = { publicCode: tournament.publicCode };
  const first = await staff.mutation(rounds.startTournament, args);
  const preview = (roundId: Round) =>
    staff.query(rounds.previewStandings, { roundId });
  const release = async (roundId: Round, expectedToken?: string) =>
    staff.mutation(rounds.releaseStandings, {
      roundId,
      expectedToken: expectedToken ?? (await preview(roundId))!.token,
    });
  const profile = async () => {
    const publicCode = String(
      (await entrant.query(api.users.me, {}))!.publicCode,
    );
    return (
      await entrant.query(api.users.getPublicPlayerResults, {
        publicCode,
        paginationOpts: { cursor: null, numItems: 10 },
      })
    ).page[0];
  };
  return {
    t,
    staff,
    entrant,
    args,
    page,
    registrationIds,
    first,
    preview,
    release,
    profile,
    standings: async () =>
      (await t.query(publicResults.getPublicStandings, page))?.standings,
    mine: () => playerStandings(entrant, args),
    finish: () => playOutCurrentRound(t, tournamentId),
    next: () => staff.mutation(rounds.generateNextRound, args),
    rewind: () => staff.mutation(rounds.rewindLatestRound, args),
  };
}

test("default standings publish on completion, even with manual pairings", async () => {
  const f = await field({ review: false });
  await f.finish();
  expect(await f.standings()).toMatchObject({ roundNumber: 1 });
  expect(await f.mine()).toMatchObject({ roundNumber: 1 });
  expect(await f.preview(f.first)).toBeNull();
  await expect(f.release(f.first, "manual")).rejects.toThrow(/changed/);
});

test("only staff approve, print or preview, and only the audience sees a release", async () => {
  const f = await field({ restricted: true });
  const { args, first: roundId, staff, entrant } = f;
  await expect(
    staff.mutation(lifecycle.updateTournamentSetup, {
      ...args,
      reviewStandings: false,
    }),
  ).rejects.toThrow(/locked/);
  expect(await f.preview(roundId)).toBeNull();
  await f.finish();
  const paper = {
    ...args,
    roundId,
    kind: "standings" as const,
    requestKey: "review",
  };
  expect(await staff.query(rounds.getRoundPrint, paper)).toMatchObject({
    kind: "standings",
  });
  await expect(entrant.query(rounds.getRoundPrint, paper)).rejects.toThrow();
  await expect(
    entrant.query(rounds.previewStandings, { roundId }),
  ).rejects.toThrow();
  const preview = (await f.preview(roundId))!;
  await expect(
    entrant.mutation(rounds.releaseStandings, {
      roundId,
      expectedToken: preview.token,
    }),
  ).rejects.toThrow();
  expect(await f.mine()).toBeNull();
  expect(await entrant.query(player.getMyMatchHistory, args)).toHaveLength(1);
  await f.release(roundId, preview.token);
  await expect(f.release(roundId, preview.token)).rejects.toThrow(/changed/);
  expect(await f.preview(roundId)).toBeNull();
  for (const viewer of [f.t, staff])
    expect(
      await viewer.query(publicResults.getPublicStandings, f.page),
    ).toBeNull();
  expect(
    (await entrant.query(publicResults.getPublicStandings, f.page))?.standings
      ?.rows,
  ).toEqual(preview.rows);
  expect((await f.mine())?.rows.filter((row) => row.isMe)).toHaveLength(1);
});

test("a held cut is masked on approval and pairing publication cannot update that snapshot or profile", async () => {
  const f = await field({ cut: true });
  await f.finish();
  const before = (await f.preview(f.first))!;
  const final = await f.next();
  await expect(f.release(f.first, before.token)).rejects.toThrow(/changed/);
  const held = (await f.preview(f.first))!;
  expect(held.rows.map((row) => row.registrationStatus)).toEqual(
    Array(4).fill("active"),
  );
  await f.release(f.first, held.token);
  const approved = await f.mine();
  await f.staff.mutation(rounds.publishPairings, { roundId: final });
  expect(await f.mine()).toEqual(approved);
  expect(
    (await f.preview(f.first))?.rows.filter(
      (row) => row.registrationStatus === "eliminated",
    ),
  ).toHaveLength(2);
  await f.finish();
  const pending = (await f.preview(final))!;
  await f.staff.mutation(lifecycle.completeTournament, f.args);
  await expect(f.release(final, pending.token)).rejects.toThrow(/changed/);
  expect(await f.mine()).toEqual(approved);
  expect(await f.standings()).toMatchObject({
    roundNumber: 1,
    rows: held.rows,
    final: false,
  });
  const me = approved!.rows.find((r) => r.isMe)!;
  expect(await f.profile()).toMatchObject({
    provisionalRound: 1,
    registrationStatus: "active",
    finalRank: me.rank,
    matchPoints: me.matchPoints,
    matchWins: me.matchWins,
    matchLosses: me.matchLosses,
  });
  const preview = (await f.preview(final))!;
  expect(preview.final).toBe(true);
  expect(preview.rows[0].playoffStatus).toBe("champion");
  await f.release(final, preview.token);
  expect(await f.standings()).toMatchObject({
    roundNumber: 2,
    rows: preview.rows,
    final: true,
  });
  const placed = (await f.mine())!.rows.find((r) => r.isMe)!;
  expect(await f.profile()).toMatchObject({
    finalRank: placed.rank,
    registrationStatus: placed.registrationStatus,
    matchWins: placed.matchWins,
    matchLosses: placed.matchLosses,
  });
  expect(await f.profile()).not.toHaveProperty("provisionalRound");
});

test("completion with no release hides placement, record and status until final approval", async () => {
  const f = await field({ cut: true });
  await f.finish();
  const final = await f.next();
  await f.finish();
  await f.staff.mutation(lifecycle.completeTournament, f.args);
  expect(await f.mine()).toBeNull();
  expect(await f.standings()).toBeNull();
  const profile = await f.profile();
  expect(profile).toMatchObject({
    registrationStatus: null,
    matchesVisible: true,
    standingsPending: true,
  });
  for (const field of [
    "matchPoints",
    "finalRank",
    "matchWins",
    "matchDraws",
    "matchLosses",
  ])
    expect(profile).not.toHaveProperty(field);
  await f.release(final);
  expect(await f.profile()).toHaveProperty("finalRank");
});

test("rewind retires the release and recompletion with the same id needs fresh approval", async () => {
  const f = await field();
  await f.finish();
  await f.release(f.first);
  const first = await f.mine();
  const second = await f.next();
  await f.finish();
  const old = (await f.preview(second))!;
  await f.release(second);
  const third = await f.next();
  await f.rewind();
  expect(await f.mine()).toEqual(first);
  await f.finish();
  await expect(f.release(second, old.token)).rejects.toThrow(/changed/);
  expect(await f.mine()).toEqual(first);
  const replacement = await f.next();
  expect(replacement).not.toEqual(third);
  await f.finish();
  await f.release(replacement);
  expect((await f.mine())?.roundNumber).toBe(3);
});

test("batch late entry preserves the approved field until staff release its replacement", async () => {
  const f = await field();
  await f.finish();
  await f.release(f.first);
  const approved = await f.standings();
  const mine = await f.mine();
  await f.next();
  const batch = { ...f.args, csv: "name,email\nAlex,\nBea," };
  const { token } = await f.staff.query(
    api.tournaments.entrantImport.preview,
    batch,
  );
  await f.staff.mutation(api.tournaments.entrantImport.confirm, {
    ...batch,
    token,
    reason: "Delayed arrival",
  });
  expect(await f.standings()).toEqual(approved);
  expect(await f.mine()).toEqual(mine);
  const replacement = (await f.preview(f.first))!;
  expect(replacement.rows).toHaveLength(6);
  await f.release(f.first, replacement.token);
  expect((await f.standings())?.rows).toEqual(replacement.rows);
  expect((await f.mine())?.rows).toHaveLength(6);
});

test("a replacement after late admission is held, and cancellation freezes the previous release", async () => {
  const f = await field();
  await f.finish();
  await f.release(f.first);
  const initial = await f.standings();
  const args = { ...f.args, player: { displayName: "Late guest" } };
  await f.staff.mutation(registrations.admitLatePlayer, {
    ...args,
    expected: await f.staff.query(registrations.previewLateEntry, args),
    reason: "Delayed train",
  });
  expect(await f.standings()).toEqual(initial);
  const replacement = (await f.preview(f.first))!;
  expect(replacement.rows).toHaveLength(5);
  await f.release(f.first, replacement.token);
  const approved = await f.standings();
  expect(approved?.rows).toHaveLength(5);
  const second = await f.next();
  await f.finish();
  const pending = (await f.preview(second))!;
  await f.staff.mutation(lifecycle.cancelTournament, f.args);
  await expect(f.release(second, pending.token)).rejects.toThrow(/changed/);
  expect(await f.standings()).toEqual(approved);
  expect((await f.mine())?.roundNumber).toBe(1);
});

test("an all-disqualified field releases no places and staff review the unranked records", async () => {
  const f = await field();
  await f.finish();
  for (const registrationId of f.registrationIds) {
    await adjudicate(f.staff, {
      kind: "dq",
      registrationId,
      reason: "Private ruling",
    });
  }
  const review = (await f.preview(f.first))!;
  expect(review.rows).toEqual([]);
  expect(review.unranked).toHaveLength(4);
  expect(review.unranked[0]).not.toHaveProperty("rank");
  expect(JSON.stringify(review)).not.toContain("Private ruling");
  await f.release(f.first, review.token);
  expect(await f.mine()).toEqual({ ...(await f.standings()), rows: [] });
  expect(await f.standings()).toMatchObject({ roundNumber: 1, rows: [] });
  expect(await f.standings()).not.toHaveProperty("unranked");
  await f.staff.mutation(lifecycle.completeTournament, f.args);
  await f.release(f.first);
  expect(await f.profile()).toMatchObject({
    registrationStatus: "disqualified",
    finalRank: null,
  });
});

test("the approved field survives a DQ and re-ranking until a fresh review", async () => {
  const f = await field();
  await f.finish();
  await f.release(f.first);
  const before = await f.mine();
  const [winner] = await f.staff.query(rounds.listRoundStandings, {
    roundId: f.first,
  });
  await adjudicate(f.staff, {
    kind: "dq",
    registrationId: winner.standing.playerId,
    reason: "Private decision",
  });
  expect(await f.mine()).toEqual(before);
  const replacement = (await f.preview(f.first))!;
  expect(replacement.rows.map((row) => row.rank)).toEqual([1, 2, 3]);
  await organizerDrop(
    f.staff,
    f.registrationIds.find((id) => id !== winner.standing.playerId)!,
  );
  await expect(f.release(f.first, replacement.token)).rejects.toThrow(
    /changed/,
  );
  expect(await f.mine()).toEqual(before);
  await f.release(f.first);
  const rows = (await f.standings())!.rows;
  expect(rows).toHaveLength(3);
  expect(rows.some((row) => row.name === winner.playerName)).toBe(false);
  expect(
    rows.filter((row) => row.registrationStatus === "dropped"),
  ).toHaveLength(1);
  const journal = await auditEvents(f.t, f.args.tournamentId);
  expect(
    journal.filter((row) => row.event.type === "standings_released"),
  ).toHaveLength(2);
});

test("reviewed standings read name stamps without subscribing to the whole roster", async () => {
  const f = await field();
  await f.finish();
  await f.release(f.first);
  const ranges = () =>
    f.t.run(async (ctx) => {
      const tournament = (await ctx.db.get(
        "tournaments",
        f.args.tournamentId,
      ))!;
      const query = vi.spyOn(ctx.db, "query");
      try {
        const standings = await releasedStandings(ctx, tournament);
        return {
          round: standings?.round.roundNumber,
          tables: query.mock.calls.map(([table]) => table),
        };
      } finally {
        query.mockRestore();
      }
    });
  const current = await ranges();
  expect(current.round).toBe(1);
  expect(current.tables).not.toContain("tournamentRegistrations");
  expect(
    current.tables.filter((table) => table === "roundStandings"),
  ).toHaveLength(1);
  await f.next();
  await f.finish();
  const lagging = await ranges();
  expect(lagging.round).toBe(1);
  expect(lagging.tables).not.toContain("tournamentRegistrations");
  expect(
    lagging.tables.filter((table) => table === "roundStandings"),
  ).toHaveLength(2);
});

test("rewind skips held rounds and preserves approved values with current names, a claimed guest's included", async () => {
  const f = await field({ totalRounds: 4, withAlias: true });
  await f.finish();
  await f.release(f.first);
  const approved = (await f.mine())!;
  expect(approved.rows.some((row) => row.name === "Player 4")).toBe(true);
  const renamed = approved.rows.map((row) =>
    row.isMe
      ? { ...row, name: "New name" }
      : row.name === "Player 4"
        ? { ...row, name: "New account name" }
        : row,
  );
  const second = await f.next();
  await f.finish();
  const stale = (await f.preview(second))!;
  for (const [id, name] of [
    [1, "New name"],
    [4, "New account name"],
  ] as const) {
    await f.t
      .withIdentity({ ...playerIdentity(id), emailVerified: true, name })
      .mutation(api.users.upsertMe, {});
  }
  await expect(f.release(second, stale.token)).rejects.toThrow(/changed/);
  await organizerDrop(f.staff, f.registrationIds[2]);
  const checkFirst = async () => {
    expect(await f.mine()).toEqual({ ...approved, rows: renamed });
    expect(await f.standings()).toMatchObject({
      roundNumber: 1,
      rows: renamed.map(({ isMe: _isMe, ...row }) => row),
    });
  };
  await checkFirst();
  const third = await f.next();
  await f.finish();
  await f.release(third);
  expect(
    (await f.mine())?.rows.find((row) => row.name === "Player 3")
      ?.registrationStatus,
  ).toBe("dropped");
  await f.next();
  expect(await f.rewind()).toBe(third);
  expect(
    (await f.t.run((ctx) => ctx.db.get("tournamentRounds", third)))
      ?.standingsRelease,
  ).toBeUndefined();
  await checkFirst();
  const promoted = (await f.preview(second))!;
  expect(promoted.rows.map((row) => row.name).sort()).toEqual([
    "New account name",
    "New name",
    "Player 2",
    "Player 3",
  ]);
  expect(
    promoted.rows.find((row) => row.name === "Player 3")?.registrationStatus,
  ).toBe("dropped");
  await f.release(second, promoted.token);
  expect((await f.standings())?.rows).toEqual(promoted.rows);
});

test("rewind keeps names current on the prior release and the next approval", async () => {
  const f = await field();
  await f.finish();
  await f.release(f.first);
  await f.next();
  await f.finish();
  await f.next();
  await f.t
    .withIdentity({ ...playerIdentity(1), name: "Changed" })
    .mutation(api.users.upsertMe, {});
  // An address from the provider is no name, so it replaces nothing.
  await f.t
    .withIdentity({ ...playerIdentity(1), name: "changed@example.test" })
    .mutation(api.users.upsertMe, {});
  expect((await f.mine())?.rows.find((row) => row.isMe)?.name).toBe("Changed");
  await f.rewind();
  const snapshot = await f.mine();
  expect(snapshot?.roundNumber).toBe(1);
  const me = snapshot!.rows.find((row) => row.isMe)!;
  expect(me.name).toBe("Changed");
  expect((await f.standings())!.rows[me.rank - 1].name).toBe("Changed");
  await organizerDrop(f.staff, f.registrationIds[1]);
  const review = await f.preview(f.first);
  expect(review?.rows[me.rank - 1].name).toBe(me.name);
});

test("even an approved last round needs a separate final release", async () => {
  const f = await field({ cut: true });
  await f.finish();
  const final = await f.next();
  await f.finish();
  await f.release(final);
  const before = await f.standings();
  expect(before?.final).toBe(false);
  await f.staff.mutation(lifecycle.completeTournament, f.args);
  expect(await f.standings()).toEqual(before);
  expect(await f.profile()).toMatchObject({ provisionalRound: 2 });
  await f.release(final);
  expect((await f.standings())?.rows[0].playoffStatus).toBe("champion");
  expect(await f.preview(final)).toBeNull();
});

test("rewind refreshes the promoted field without publishing a late admission", async () => {
  const f = await field({ totalRounds: 4 });
  await f.finish();
  await f.release(f.first);
  const approved = await f.standings();
  const original = await f.mine();
  await f.next();
  await f.finish();
  await f.next();
  const args = { ...f.args, player: { displayName: "Late guest" } };
  await f.staff.mutation(registrations.admitLatePlayer, {
    ...args,
    expected: await f.staff.query(registrations.previewLateEntry, args),
    reason: "Delayed train",
  });
  await f.rewind();
  expect(await f.standings()).toEqual(approved);
  expect(await f.mine()).toEqual(original);
  const review = (await f.preview(f.first))!;
  expect(review.rows).toHaveLength(5);
  expect(review.rows).toContainEqual(
    expect.objectContaining({ name: "Late guest", matchLosses: 1 }),
  );
  await f.release(f.first, review.token);
  expect((await f.standings())?.rows).toEqual(review.rows);
});

test("timer actions on the next round keep an unchanged standings review valid", async () => {
  const f = await field();
  await f.finish();
  const roundId = await f.next();
  await f.staff.mutation(rounds.publishPairings, { roundId });
  const review = (await f.preview(f.first))!;
  await f.staff.mutation(api.tournaments.timer.startTimer, f.args);
  await f.staff.mutation(api.tournaments.timer.pauseTimer, f.args);
  expect(await f.preview(f.first)).toEqual(review);
  await f.release(f.first, review.token);
  expect((await f.standings())?.rows).toEqual(review.rows);
});

test("a preview from before a later completion cannot be replayed after rewind", async () => {
  const f = await field();
  await f.finish();
  const original = (await f.preview(f.first))!;
  await f.next();
  await f.finish();
  await f.next();
  await f.rewind();
  expect((await f.preview(f.first))?.rows).toEqual(original.rows);
  await expect(f.release(f.first, original.token)).rejects.toThrow(/changed/);
  expect(await f.mine()).toBeNull();
});

test("a reinstated player outside a no-cut bracket stays dropped until staff release the elimination", async () => {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Reviewed playoff",
    playerCount: 6,
    autoPublishPairings: false,
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 1,
        phaseCutoff: null,
      },
      {
        phaseOrder: 2,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const staff = t.withIdentity(organizerIdentity);
  const entrant = t.withIdentity(playerIdentity(1));
  const event = { tournamentId };
  const mine = async () =>
    (await playerStandings(entrant, event))?.rows.find((row) => row.isMe);
  await staff.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  await staff.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);
  const registrationId = registrationIds[0];
  await organizerDrop(staff, registrationId);
  const roundId = await staff.mutation(rounds.generateNextRound, event);
  await playOutCurrentRound(t, tournamentId);
  const release = async () => {
    const preview = await staff.query(rounds.previewStandings, { roundId });
    await staff.mutation(rounds.releaseStandings, {
      roundId,
      expectedToken: preview!.token,
    });
  };
  await release();
  expect((await mine())?.registrationStatus).toBe("dropped");
  await organizerReinstate(staff, registrationId);
  expect((await mine())?.registrationStatus).toBe("dropped");
  await release();
  expect(await mine()).toMatchObject({
    rank: 6,
    registrationStatus: "eliminated",
    playoffStatus: "eliminated",
    eliminatedInRoundNumber: null,
  });
});

test("the approval dialog identifies the player privately and releases only the listed name", async () => {
  const f = await field();
  const names = {
    username: "Nightfall",
    firstName: "Jane",
    lastName: "Doe",
    listedAs: "username" as const,
  };
  await f.entrant.mutation(api.users.savePlayerNames, names);
  await f.finish();
  const review = (await f.preview(f.first))!;
  expect(review.rows.map((r) => r.name)).toContain("Jane Doe (Nightfall)");
  await f.entrant.mutation(api.users.savePlayerNames, {
    ...names,
    lastName: "Roe",
  });
  await expect(f.release(f.first, review.token)).rejects.toThrow(/changed/);
  await f.release(f.first);
  for (const result of [await f.standings(), await f.mine()]) {
    expect(result?.rows.map((r) => r.name)).toContain("Nightfall");
    expect(JSON.stringify(result)).not.toContain("Jane");
  }
});
