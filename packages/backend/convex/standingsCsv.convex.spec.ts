import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { adjudicate } from "./adjudicationFixtures.runtime";
import {
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { entrantImport, lifecycle, rounds } = api.tournaments;
type RoundId = Id<"tournamentRounds">;
type Scope = "round" | "phase" | "final";

async function field(
  reviewStandings = false,
  imported = false,
  playerNames?: string[],
) {
  const t = createConvexTest(true);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: imported ? "Prize Cup" : "Test Cup",
    playerCount: imported ? 0 : (playerNames?.length ?? 4),
    playerNames,
    autoPublishPairings: false,
    phases: imported
      ? [
          {
            phaseOrder: 1,
            phaseRoundMode: "fixed",
            phaseTotalRounds: 1,
            phaseCutoff: { kind: "top_X_players", playerCount: 8 },
          },
          {
            phaseOrder: 2,
            phaseType: "single_elimination",
            phaseRoundMode: "dynamic",
          },
        ]
      : undefined,
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    reviewStandings,
    playerCapacity: 64,
  });
  if (imported) {
    const csv = [
      "name,email",
      '"Étoile, ""A""",',
      ...Array.from({ length: 16 }, (_, i) => `Guest ${i + 2},`),
    ].join("\r\n");
    const { token, rows } = await owner.query(entrantImport.preview, {
      ...args,
      csv,
    });
    expect(rows.every((row) => row.status === "ready")).toBe(true);
    expect(
      await owner.mutation(entrantImport.confirm, { ...args, csv, token }),
    ).toBe(17);
  }
  const first = await owner.mutation(rounds.startTournament, args);
  const read = (
    roundId: RoundId,
    scope: Scope = "round",
    expectedToken?: string,
  ) =>
    owner.query(rounds.getStandingsCsv, {
      ...args,
      roundId,
      scope,
      requestKey: crypto.randomUUID(),
      expectedToken,
    });
  async function download(roundId: RoundId, scope: Scope = "round") {
    const preview = await read(roundId, scope);
    expect(preview).not.toHaveProperty("rows");
    const result = await read(roundId, scope, preview!.token);
    expect(result?.rows).toHaveLength(preview!.count);
    return result!;
  }
  async function comparePrint(roundId: RoundId, scope: Scope) {
    const file = await download(roundId, scope);
    const paper = await owner.query(rounds.getRoundPrint, {
      ...args,
      roundId,
      kind: "standings",
      requestKey: "print",
    });
    if (paper?.kind !== "standings")
      throw new Error("Missing standings printout");
    expect(file.rows).toEqual(
      paper.rows.map(({ player, ...scores }) => ({
        ...scores,
        player: `${player.name} #${player.number}`,
      })),
    );
    // The optional browser rehearsal replays only these synthetic projections.
    // A flag for the Node test process, not a deployment variable.
    // eslint-disable-next-line @convex-dev/no-process-env
    const dir = process.env.F2_REHEARSAL_DIR;
    if (dir)
      writeFileSync(
        join(dir, scope + ".json"),
        JSON.stringify({
          file,
          paper,
          board: await owner.query(rounds.getPairingsBoard, args),
        }),
        { flag: "wx" },
      );
    return file;
  }
  return {
    t,
    owner,
    args,
    first,
    read,
    download,
    comparePrint,
    finish: () => playOutCurrentRound(t, tournamentId),
    next: () => owner.mutation(rounds.generateNextRound, args),
    release: async (roundId: RoundId) => {
      const preview = await owner.query(rounds.previewStandings, { roundId });
      await owner.mutation(rounds.releaseStandings, {
        roundId,
        expectedToken: preview!.token,
      });
    },
  };
}

test("F18 to prize sheet: approved Swiss cut and Top 8 final match print, including a walkover", async () => {
  const f = await field(true, true);
  const { first, owner, args } = f;
  await f.finish();
  expect(await f.read(first)).toBeNull();
  await f.release(first);
  const swiss = await f.comparePrint(first, "phase");
  expect(swiss).toMatchObject({ round: 1, scope: "phase", count: 17 });
  const quarter = await f.next();
  expect(await f.download(first, "phase")).toEqual(swiss);
  await f.finish();
  expect(await f.read(quarter)).toBeNull();
  expect(await f.download(first, "phase")).toEqual(swiss);
  const semi = await f.next();
  const matches = await owner.query(rounds.listRoundPairings, {
    roundId: semi,
  });
  // playOutCurrentRound gives each first seat a sweep. Drop one
  // semifinal winner, so the other must win the final by walkover.
  const [winner, departed] = matches.map((m) => m.players[0]);
  await f.finish();
  await organizerDrop(owner, departed.playerId);
  const last = await f.next();
  expect(
    await owner.query(rounds.listRoundPairings, { roundId: last }),
  ).toMatchObject([{ players: [{ playerId: winner.playerId, isBye: true }] }]);
  await f.finish();
  await f.release(last);
  expect(await f.read(last, "final")).toBeNull();
  await owner.mutation(lifecycle.completeTournament, args);
  expect(await f.read(last, "final")).toBeNull();
  await f.release(last);
  expect(await f.read(first, "final")).toBeNull();
  expect(await f.read(first, "round", swiss.token)).toBeNull();
  expect(await f.read(quarter, "phase")).toBeNull();
  const final = await f.comparePrint(last, "final");
  expect(final).toMatchObject({ round: 4, scope: "final", count: 17 });
  const rows = final.rows!;
  expect(rows.map((r) => r.rank)).toEqual(
    Array.from({ length: 17 }, (_, i) => i + 1),
  );
  expect(new Set(rows.map((r) => r.player))).toEqual(
    new Set(swiss.rows!.map((r) => r.player)),
  );
  expect(new Set(rows.map((r) => r.player)).size).toBe(17);
  expect(rows.slice(8).map((r) => r.player)).toEqual(
    swiss.rows!.slice(8).map((r) => r.player),
  );
  // Seating can put either seed first. Derive places independently
  // from who won each semifinal and the fixed 1v8, 4v5, 2v7, 3v6 draw.
  const seed = (player: typeof winner) =>
    swiss.rows!.find((row) => row.player.startsWith(player.playerName + " #"))!
      .rank;
  const finalists = [seed(winner), seed(departed)];
  const semifinalists = matches
    .map((m) => seed(m.players[1]))
    .sort((a, b) => a - b);
  // First-round wins were sweeps. The two semifinal losers both faced
  // undefeated finalists. Of the quarterfinal losers, those facing a
  // finalist beat those facing a 2–1 semifinalist on OMW. Within each
  // tied pair the tournament's residual order matches the Swiss seeds.
  const opponents = (seeds: number[]) =>
    seeds.map((s) => 9 - s).sort((a, b) => a - b);
  const expected = [
    ...finalists,
    ...semifinalists,
    ...opponents(finalists),
    ...opponents(semifinalists),
  ];
  expect(rows.slice(0, 8).map((row) => row.player)).toEqual(
    expected.map((s) => swiss.rows![s - 1].player),
  );
  expect(rows.slice(0, 2).map((r) => r.matchWins)).toEqual([4, 3]);
  expect(await f.download(first, "phase")).toEqual(swiss);
});

test("a full page plus duplicate, redacted, multiline and formula names have the printed numbers", async () => {
  const f = await field(false, false, [
    "Twin",
    "Twin",
    "hidden@example.test",
    'Zoë, "Sky"\n雪',
    "=1+1",
    "-2",
    "+3",
    "@handle",
    "\u200b\t=4",
    ...Array.from({ length: 22 }, (_, i) => "Synthetic " + i),
  ]);
  await f.finish();
  const file = await f.comparePrint(f.first, "round");
  expect(file.count).toBe(31);
  expect(file.rows!.map((row) => row.player)).toEqual(
    expect.arrayContaining(["Twin #1", "Twin #2", "Unnamed player #3"]),
  );
  expect(JSON.stringify(file)).not.toMatch(
    /hidden|example.test|playerId|opponentIds|seed|sortKey|publicCode|status|registration|payment|tiebreakRandom/i,
  );
});

test.each([true, false])(
  "rewind and identical recompletion reject old previews (review %s)",
  async (review) => {
    const f = await field(review);
    expect(await f.read(f.first)).toBeNull();
    await f.finish();
    if (review) await f.release(f.first);
    expect(await f.read(f.first, "phase")).toBeNull();
    const old = await f.download(f.first);
    await f.next();
    await f.owner.mutation(rounds.rewindLatestRound, f.args);
    expect(await f.read(f.first, "round", old.token)).toBeNull();
    await f.finish();
    if (review) {
      expect(await f.read(f.first)).toBeNull();
      await f.release(f.first);
    }
    expect((await f.download(f.first)).rows).toEqual(old.rows);
    expect(await f.read(f.first, "round", old.token)).toBeNull();
  },
);

test("held revisions do not change approved scores, ranks or field, cancellation keeps only releases", async () => {
  const f = await field(true);
  await f.finish();
  await f.release(f.first);
  const before = await f.download(f.first);
  const [winner] = await f.owner.query(rounds.listRoundStandings, {
    roundId: f.first,
  });
  await adjudicate(f.owner, {
    kind: "dq",
    registrationId: winner.standing.playerId,
    reason: "Private reason",
  });
  expect(await f.download(f.first)).toEqual(before);
  await f.release(f.first);
  expect(await f.read(f.first, "round", before.token)).toBeNull();
  const revised = await f.download(f.first);
  expect(revised.rows!.map((r) => r.rank)).toEqual([1, 2, 3]);
  expect(revised.rows![0].player).toBe(before.rows![1].player);
  const second = await f.next();
  await f.finish();
  await f.owner.mutation(lifecycle.cancelTournament, f.args);
  expect(await f.download(f.first)).toEqual(revised);
  expect(await f.read(second)).toBeNull();
  expect(await f.read(f.first, "final")).toBeNull();
});

test("access is checked again on download, including cross-event round ids and revoked membership", async () => {
  const f = await field();
  await f.finish();
  const preview = await f.read(f.first);
  const request = {
    ...f.args,
    roundId: f.first,
    scope: "round",
    requestKey: "download",
    expectedToken: preview!.token,
  } as const;
  const visitor = f.t.withIdentity(playerIdentity(99));
  await visitor.mutation(api.users.upsertMe, {});
  const staff = api.tournaments.eventStaff;
  const code = await visitor.mutation(staff.issueCode, {});
  await f.owner.mutation(staff.assign, {
    ...f.args,
    role: "scorekeeper",
    code,
  });
  for (const viewer of [f.t, f.t.withIdentity(playerIdentity(1)), visitor])
    await expect(
      viewer.query(rounds.getStandingsCsv, request),
    ).rejects.toThrow();
  const { tournament } = await f.owner.query(
    lifecycle.getTournamentSetup,
    f.args,
  );
  const tournamentId = await f.owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId: tournament.organizationId,
      name: "Other",
      startDate: Date.now(),
      playerCapacity: 16,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
    },
  );
  expect(
    await f.owner.query(rounds.getStandingsCsv, { ...request, tournamentId }),
  ).toBeNull();
  await rawSeed(
    f.t,
    "Revoke the fixture owner's only membership after preview",
    async (ctx) => {
      const member = await ctx.db.query("organizationMemberships").unique();
      await ctx.db.patch("organizationMemberships", member!._id, {
        status: "inactive",
      });
    },
  );
  await expect(f.owner.query(rounds.getStandingsCsv, request)).rejects.toThrow(
    "Unauthorized",
  );
});

test("automatic publication removes disqualified players and refuses an empty prize sheet", async () => {
  const f = await field();
  await f.finish();
  const original = await f.download(f.first);
  const rows = await f.owner.query(rounds.listRoundStandings, {
    roundId: f.first,
  });
  for (const { standing } of rows) {
    await adjudicate(f.owner, {
      kind: "dq",
      registrationId: standing.playerId,
      reason: "Private ruling",
    });
    expect(await f.read(f.first, "round", original.token)).toBeNull();
  }
  expect(await f.read(f.first)).toBeNull();
});

test("a held late import cannot add players or replace released percentages", async () => {
  const f = await field(true);
  await f.finish();
  await f.release(f.first);
  const old = await f.download(f.first);
  const args = { ...f.args, csv: "name,email\nLate guest," };
  const { token } = await f.owner.query(entrantImport.preview, args);
  await f.owner.mutation(entrantImport.confirm, {
    ...args,
    token,
    reason: "Delayed",
  });
  expect(await f.read(f.first, "round", old.token)).toEqual(old);
  await f.release(f.first);
  expect((await f.download(f.first)).rows).toHaveLength(5);
});

test.each([true, false])(
  "a DQ after the cut changes live print but only automatic historical exports (review %s)",
  async (review) => {
    const f = await field(review, true);
    await f.finish();
    if (review) await f.release(f.first);
    const swiss = await f.download(f.first, "phase");
    const [winner] = await f.owner.query(rounds.listRoundStandings, {
      roundId: f.first,
    });
    const quarter = await f.next();
    await f.finish();
    await adjudicate(f.owner, {
      kind: "dq",
      registrationId: winner.standing.playerId,
      reason: "Ruling after quarterfinals",
    });
    if (review) await f.release(quarter);
    const latest = await f.download(quarter);
    expect(latest.count).toBe(16);
    expect(latest.rows!.map((r) => r.player)).not.toContain(
      swiss.rows![0].player,
    );
    const print = await f.owner.query(rounds.getRoundPrint, {
      ...f.args,
      roundId: f.first,
      kind: "standings",
      requestKey: "later",
    });
    if (print?.kind !== "standings") throw new Error("Missing Swiss print");
    expect(print.rows).toHaveLength(16);
    const history = await f.download(f.first, "phase");
    if (review) expect(history).toEqual(swiss);
    else
      expect(history.rows).toEqual(
        swiss.rows!.slice(1).map((row, i) => ({ ...row, rank: i + 1 })),
      );
  },
);

test("a cut rewind revokes the phase token even after reapproval and identical scores", async () => {
  const f = await field(true, true);
  await f.finish();
  await f.release(f.first);
  const swiss = await f.download(f.first, "phase");
  await f.next();
  await f.owner.mutation(rounds.rewindLatestRound, f.args);
  expect(await f.read(f.first, "phase", swiss.token)).toBeNull();
  await f.finish();
  await f.release(f.first);
  expect((await f.download(f.first, "phase")).rows).toEqual(swiss.rows);
  expect(await f.read(f.first, "phase", swiss.token)).toBeNull();
});

test("automatic phase and final sheets require the last round of their scope", async () => {
  const f = await field(false, true);
  await f.finish();
  const quarter = await f.next();
  await f.finish();
  await f.next();
  await f.finish();
  const last = await f.next();
  await f.finish();
  await f.owner.mutation(lifecycle.completeTournament, f.args);
  expect(await f.read(f.first, "phase")).not.toBeNull();
  expect(await f.read(f.first, "final")).toBeNull();
  expect(await f.read(quarter, "round")).not.toBeNull();
  expect(await f.read(quarter, "phase")).toBeNull();
  expect(await f.read(quarter, "final")).toBeNull();
  expect(await f.read(last, "phase")).not.toBeNull();
  expect(await f.read(last, "final")).not.toBeNull();
});

test.each(["completed", "cancelled"])(
  "automatic %s event allows staff and admins to export only released scopes",
  async (lifecycleState) => {
    const f = await field();
    const { tournament } = await f.owner.query(
      lifecycle.getTournamentSetup,
      f.args,
    );
    const members = [];
    for (const [i, role] of (["admin", "staff"] as const).entries()) {
      const member = f.t.withIdentity(playerIdentity(10 + i));
      const userId = await member.mutation(api.users.upsertMe, {});
      await rawSeed(
        f.t,
        "Set up organization membership without sending invitations",
        (ctx) =>
          ctx.db.insert("organizationMemberships", {
            organizationId: tournament.organizationId,
            userId,
            role,
            status: "active",
            updatedAt: Date.now(),
          }),
      );
      members.push(member);
    }
    await f.finish();
    await f.owner.mutation(
      lifecycleState === "completed"
        ? lifecycle.completeTournament
        : lifecycle.cancelTournament,
      f.args,
    );
    const final = await f.read(f.first, "final");
    expect(!!final).toBe(lifecycleState === "completed");
    const scope = final ? "final" : "round";
    const file = await f.download(f.first, scope);
    for (const member of members) {
      const request = {
        ...f.args,
        scope,
        roundId: f.first,
        requestKey: "preview",
      } as const;
      const preview = await member.query(rounds.getStandingsCsv, request);
      expect(
        await member.query(rounds.getStandingsCsv, {
          ...request,
          expectedToken: preview!.token,
          requestKey: "download",
        }),
      ).toEqual(file);
    }
  },
);
