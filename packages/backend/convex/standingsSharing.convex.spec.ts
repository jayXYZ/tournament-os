import { markOwnRow } from "@paper-pairings/shared/standings";
import type { FunctionReturnType } from "convex/server";
import { afterEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { QueryCtx } from "./_generated/server";
import { adjudicate } from "./adjudicationFixtures.runtime";
import { standingsEvent } from "./model/publication";
import { publicStandings } from "./model/publicResults";
import {
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playerStandings,
  playOutCurrentRound,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { invites, lifecycle, player, publicResults, registrations, rounds } =
  api.tournaments;

afterEach(() => {
  vi.useRealTimers();
});

async function field(options: {
  playerNames?: string[];
  playerCount?: number;
  setup?: Partial<{
    reviewStandings: boolean;
    standingsAudience: "event" | "registered";
    pairingsAudience: "event" | "registered";
    decklistAudience: "event" | "registered";
    decklistRequired: boolean;
    decklistPublication: "start";
  }>;
}) {
  const { playerNames, playerCount = 6, setup } = options;
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Shared table",
    playerCount,
    playerNames,
    autoPublishPairings: false,
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: 3,
        phaseCutoff: { kind: "top_X_players", playerCount: 2 },
      },
      {
        phaseOrder: 2,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  });
  const staff = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  if (setup)
    await staff.mutation(lifecycle.updateTournamentSetup, {
      ...args,
      ...setup,
    });
  const { tournament } = await staff.query(lifecycle.getTournamentSetup, args);
  const page = { publicCode: tournament.publicCode };
  return { t, staff, args, page, registrationIds };
}

// Runs the shared read with an identity that must not be touched.
function readAnonymously(
  t: ReturnType<typeof createConvexTest>,
  page: { publicCode: string; inviteCode?: string },
) {
  return t.run(async (ctx) => {
    const anonymous: QueryCtx = {
      ...ctx,
      auth: {
        getUserIdentity: () => {
          throw new Error("Read the viewer");
        },
      },
    };
    const tournament = await standingsEvent(anonymous, page);
    return tournament && (await publicStandings(anonymous, tournament));
  });
}

test("open standings never read the viewer, even when pairings and decklists do", async () => {
  const { t, staff, args, page } = await field({
    setup: {
      pairingsAudience: "registered",
      decklistRequired: true,
      decklistPublication: "start",
      decklistAudience: "registered",
    },
  });
  await staff.mutation(rounds.startTournament, args);
  await playOutCurrentRound(t, args.tournamentId);
  const shared = await readAnonymously(t, page);
  expect(shared?.rows).toHaveLength(6);

  const entrant = t.withIdentity(playerIdentity(1));
  for (const viewer of [t, staff, entrant]) {
    expect(
      (await viewer.query(publicResults.getPublicStandings, page))?.standings,
    ).toEqual(shared);
    const event = await viewer.query(lifecycle.getPublicTournament, page);
    expect(event?.publication).toMatchObject({
      standings: true,
      standingsOpen: true,
      pairings: viewer === entrant,
      decklists: { canView: viewer === entrant },
    });
    // Sharing the table opens nothing else.
    expect(
      (await viewer.query(publicResults.getPublicMatches, page)) !== null,
    ).toBe(viewer === entrant);
  }
  // Every entrant's own query returns the identical table.
  expect(await entrant.query(player.getLatestStandings, args)).toEqual(shared);
});

test("a private, suspended or registered-only event keeps its table to those allowed", async () => {
  const { t, staff, args, page } = await field({});
  await staff.mutation(rounds.startTournament, args);
  await playOutCurrentRound(t, args.tournamentId);
  const table = await readAnonymously(t, page);
  const entrant = t.withIdentity(playerIdentity(1));
  const stranger = t.withIdentity(playerIdentity(40));
  await stranger.mutation(api.users.upsertMe, {});
  const inviteCode = await staff.mutation(invites.regenerateInviteLink, args);
  const read = async (
    viewer: typeof t | typeof entrant,
    link: { publicCode: string; inviteCode?: string } = page,
  ) => (await viewer.query(publicResults.getPublicStandings, link))?.standings;
  const open = async () =>
    (await entrant.query(lifecycle.getPublicTournament, page))?.publication
      .standingsOpen;

  await staff.mutation(lifecycle.updateTournamentVisibility, {
    ...args,
    visibility: "private",
  });
  expect(await open()).toBe(false);
  await expect(readAnonymously(t, page)).rejects.toThrow("Read the viewer");
  for (const viewer of [t, stranger])
    expect(await read(viewer)).toBeUndefined();
  expect(await read(entrant)).toEqual(table);
  expect(await entrant.query(player.getLatestStandings, args)).toEqual(table);
  expect(await read(stranger, { ...page, inviteCode })).toEqual(table);

  await staff.mutation(lifecycle.updateTournamentVisibility, {
    ...args,
    visibility: "public",
  });
  expect(await open()).toBe(true);
  // Audiences lock at the start, so set this one the way setup would have.
  const patch = (value: {
    suspended?: true;
    standingsAudience?: "registered";
  }) => t.run((ctx) => ctx.db.patch("tournaments", args.tournamentId, value));
  await patch({ suspended: true });
  expect(await open()).toBe(false);
  expect(await read(t)).toBeUndefined();
  expect(await entrant.query(player.getLatestStandings, args)).toEqual(table);
  await patch({ suspended: undefined, standingsAudience: "registered" });
  expect(await open()).toBe(false);
  for (const viewer of [t, stranger, staff])
    expect(await read(viewer)).toBeUndefined();
  expect(await read(entrant)).toEqual(table);

  for (const viewer of [t, stranger, staff])
    await expect(viewer.query(player.getMyStanding, args)).rejects.toThrow();
});

test("the shared table and the own place carry no identifiers", async () => {
  const { t, staff, args, page, registrationIds } = await field({});
  await staff.mutation(rounds.startTournament, args);
  await playOutCurrentRound(t, args.tournamentId);
  const table = (await t.query(publicResults.getPublicStandings, page))
    ?.standings;
  expect(Object.keys(table!).sort()).toEqual([
    "roundName",
    "roundNumber",
    "rows",
    "version",
  ]);
  expect(Object.keys(table!.rows[0]).sort()).toEqual([
    "eliminatedInRoundNumber",
    "gameWinPct",
    "matchDraws",
    "matchLosses",
    "matchPoints",
    "matchWins",
    "name",
    "opponentGameWinPct",
    "opponentMatchWinPct",
    "playoffStatus",
    "rank",
    "registrationStatus",
  ]);
  const own = await t
    .withIdentity(playerIdentity(1))
    .query(player.getMyStanding, args);
  expect(Object.keys(own!).sort()).toEqual(["rank", "version"]);
  for (const id of [...registrationIds, args.tournamentId])
    expect(JSON.stringify([table, own])).not.toContain(id);
});

type Table = FunctionReturnType<typeof player.getLatestStandings>;
type Own = FunctionReturnType<typeof player.getMyStanding>;

// Two players share a name here, so a marker placed by name would be wrong.
// A stopped clock stands in for writes that share a millisecond.
test.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])(
  "the marker follows every entrant and never lands on another row (staff review %s, stopped clock %s)",
  async (reviewStandings, stopped) => {
    if (stopped) vi.useFakeTimers({ toFake: ["Date"] });
    const names = ["Alex Kim", "Alex Kim", "Cleo", "Dana", "Eli", "Fay"];
    const { t, staff, args, page, registrationIds } = await field({
      playerNames: names,
      setup: { reviewStandings },
    });
    const people = names.map((name, i) => ({
      name,
      number: i + 1,
      registrationId: registrationIds[i],
    }));
    const history: { table: Table; own: Map<number, Own> }[] = [];
    // Who holds each place by registration, straight from the stored rows.
    // With staff review it is taken when staff approve the round.
    const storedPlaces = async (roundNumber: number) => {
      const rows = await t.run(async (ctx) => {
        const round = (
          await ctx.db.query("tournamentRounds").order("desc").take(20)
        ).find((r) => r.roundNumber === roundNumber)!;
        return await ctx.db
          .query("roundStandings")
          .withIndex("by_tournamentRoundId_and_playerId", (q) =>
            q.eq("tournamentRoundId", round._id),
          )
          .take(20);
      });
      return new Map(rows.map((row) => [row.playerId, row.rank]));
    };
    const approved = new Map<
      number,
      Awaited<ReturnType<typeof storedPlaces>>
    >();
    const check = async (out: number[] = []) => {
      const table = (await t.query(publicResults.getPublicStandings, page))!
        .standings;
      const own = new Map<number, Own>();
      const places: number[] = [];
      const expected =
        table &&
        (reviewStandings
          ? approved.get(table.roundNumber)
          : await storedPlaces(table.roundNumber));
      for (const { number, name, registrationId } of people) {
        const viewer = t.withIdentity(playerIdentity(number));
        own.set(number, await viewer.query(player.getMyStanding, args));
        const marked =
          (await playerStandings(viewer, args))?.rows.filter((r) => r.isMe) ??
          [];
        expect(marked.map((row) => [row.name, row.rank])).toEqual(
          expected && !out.includes(number)
            ? [[name, expected.get(registrationId)]]
            : [],
        );
        places.push(...marked.map((row) => row.rank));
      }
      expect(places.sort((a, b) => a - b)).toEqual(
        table?.rows.map((row) => row.rank) ?? [],
      );
      expect(places).toEqual(places.map((_, i) => i + 1));
      history.push({ table, own });
      return table;
    };
    const release = async (roundId: typeof first) => {
      if (!reviewStandings) return;
      const preview = await staff.query(rounds.previewStandings, { roundId });
      await staff.mutation(rounds.releaseStandings, {
        roundId,
        expectedToken: preview!.token,
      });
      approved.set(
        preview!.roundNumber,
        await storedPlaces(preview!.roundNumber),
      );
    };
    const first = await staff.mutation(rounds.startTournament, args);
    expect(await check()).toBeNull();
    await playOutCurrentRound(t, args.tournamentId);
    if (reviewStandings) expect(await check()).toBeNull();
    await release(first);
    const opening = await check();

    // A late entry reranks the round. Review holds that until the next release.
    const late = {
      displayName: "Gus",
      email: playerIdentity(7).email,
    };
    const second = await staff.mutation(rounds.generateNextRound, args);
    const admission = await staff.mutation(registrations.admitLatePlayer, {
      ...args,
      player: late,
      reason: "Travel delay",
      expected: await staff.query(registrations.previewLateEntry, {
        ...args,
        player: late,
      }),
    });
    if (admission.kind !== "admitted") throw new Error("Not admitted");
    await t
      .withIdentity({ ...playerIdentity(7), name: "Gus", emailVerified: true })
      .mutation(api.users.upsertMe, {});
    people.push({
      name: "Gus",
      number: 7,
      registrationId: admission.registrationId,
    });
    const reranked = await check(reviewStandings ? [7] : []);
    if (reviewStandings) expect(reranked).toEqual(opening);
    else expect(reranked?.version).not.toBe(opening?.version);
    await release(first);
    await check();

    // A disqualification closes the gap above everyone below it.
    const leader = async () => {
      const rows = await staff.query(rounds.listRoundStandings, {
        roundId: second,
      });
      return people.find(
        (p) => p.registrationId === rows[0].standing.playerId,
      )!;
    };
    await staff.mutation(rounds.publishPairings, { roundId: second });
    await playOutCurrentRound(t, args.tournamentId);
    await release(second);
    await check();
    const { number: gone, registrationId } = await leader();
    await adjudicate(staff, { kind: "dq", registrationId, reason: "Ruling" });
    await check(reviewStandings ? [] : [gone]);
    await release(second);
    const closed = await check([gone]);
    expect(closed?.rows).toHaveLength(6);

    // A drop changes a status, not a place.
    const { registrationId: leaver } = people.find((p) => p.number !== gone)!;
    await organizerDrop(staff, leaver);
    expect((await check([gone]))?.version).toBe(closed?.version);

    // Rewinding falls back to round one, then round two is scored again.
    await staff.mutation(rounds.generateNextRound, args);
    await staff.mutation(rounds.rewindLatestRound, args);
    const fallback = await check(reviewStandings ? [] : [gone]);
    expect(fallback?.roundNumber).toBe(1);
    const [table] = (
      await staff.query(rounds.listRoundPairings, { roundId: second })
    ).filter(
      ({ match, players }) =>
        players.length === 2 && match.currentResultKind === "played",
    );
    await staff.mutation(rounds.recordMatchResult, {
      matchId: table.match._id,
      playerOneRegistrationId: table.players[0].playerId,
      playerTwoRegistrationId: table.players[1].playerId,
      playerOneGameWins: 0,
      playerTwoGameWins: 2,
      note: "Corrected",
    });
    await playOutCurrentRound(t, args.tournamentId);
    await release(second);
    const rescored = await check([gone]);
    expect(rescored?.roundNumber).toBe(2);
    expect(rescored?.version).not.toBe(closed?.version);

    // The cut into the playoff stays hidden while its pairings are held.
    const third = await staff.mutation(rounds.generateNextRound, args);
    await playOutCurrentRound(t, args.tournamentId);
    await release(third);
    const swiss = await check([gone]);
    const final = await staff.mutation(rounds.generateNextRound, args);
    expect(await check([gone])).toEqual(swiss);
    await staff.mutation(rounds.publishPairings, { roundId: final });
    const cut = await check([gone]);
    expect(cut?.version).toBe(swiss?.version);
    expect(
      cut?.rows.some((row) => row.registrationStatus === "eliminated"),
    ).toBe(!reviewStandings);
    await playOutCurrentRound(t, args.tournamentId);
    await release(final);
    await check([gone]);

    // Join every own place with every table, as if either had arrived late.
    // The marker may be missing. It must never be on someone else's row.
    let stale = 0;
    for (const before of history)
      for (const after of history)
        for (const { number, name } of people) {
          const own = before.own.get(number) ?? null;
          const marked =
            markOwnRow(after.table, own)?.rows.filter((r) => r.isMe) ?? [];
          expect(marked.length).toBeLessThanOrEqual(1);
          if (marked.length === 0) {
            stale++;
            continue;
          }
          expect(marked[0].name).toBe(name);
          expect(marked[0].rank).toBe(after.own.get(number)?.rank);
        }
    expect(stale).toBeGreaterThan(0);
  },
  30000,
);
