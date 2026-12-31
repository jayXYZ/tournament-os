import { expect, test } from "vitest";
import { api } from "./_generated/api";
import {
  adjudicate,
  auditEvents,
  currentPairings,
  matchState,
  participationOf,
  reviewDecision,
  seedStartedTournament,
} from "./adjudicationFixtures.runtime";
import {
  organizerReinstate,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
  playOutCurrentRound,
  playerStandings,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { adjudication, rounds, player, registrations } = api.tournaments;

for (const bestOf of [1, 3, 5] as const) {
  test.each(["swiss", "single_elimination"] as const)(
    `%s best of ${bestOf} awards the required games and two explicit losses`,
    async (phaseType) => {
      const t = createConvexTest();
      const { tournamentId } = await seedStartedTournament(t, 8, [
        { phaseType, phaseOrder: 1, bestOf, phaseRoundMode: "dynamic" },
      ]);
      const staff = t.withIdentity(organizerIdentity);
      const tables = await currentPairings(t, tournamentId);
      for (const [index, kind] of (
        ["forfeit", "no_show", "dq", "both"] as const
      ).entries()) {
        const { match, players } = tables[index];
        const matchId = match._id;
        const registrationId = players[0].playerId;
        const decision =
          kind === "dq"
            ? { kind, registrationId, reason: "Test decision" }
            : kind === "forfeit"
              ? { kind, matchId, registrationId }
              : {
                  kind: "no_show" as const,
                  matchId,
                  absent: players
                    .slice(0, kind === "both" ? 2 : 1)
                    .map((p) => ({ registrationId: p.playerId, drop: false })),
                };
        const args = await reviewDecision(staff, decision);
        await staff.mutation(adjudication.record, args);
        await expect(
          staff.mutation(adjudication.record, args),
        ).rejects.toThrow();
        const { revisions } = await matchState(t, matchId);
        expect(revisions).toHaveLength(1);
        expect(
          revisions[0].lines.map((line) => line.registrationId).sort(),
        ).toEqual(players.map((player) => player.playerId).sort());
        for (const line of revisions[0].lines) {
          const won = kind !== "both" && line.registrationId !== registrationId;
          expect(line).toMatchObject({
            outcome: won ? "win" : "loss",
            matchPointsEarned: won ? 3 : 0,
            gameWins: won ? Math.ceil(bestOf / 2) : 0,
            gameLosses: kind === "both" || won ? 0 : Math.ceil(bestOf / 2),
            gameDraws: 0,
          });
        }
      }
      await staff.mutation(rounds.completeRound, {
        roundId: tables[0].match.tournamentRoundId,
      });
    },
  );
}

test.each(["forfeit", "no_show", "dq"] as const)(
  "a player report beats a stale %s, then a reviewed award preserves provenance",
  async (kind) => {
    const t = createConvexTest();
    const { tournamentId, registrationIds } = await seedStartedTournament(t, 2);
    const staff = t.withIdentity(organizerIdentity);
    const [{ match }] = await currentPairings(t, tournamentId);
    const matchId = match._id;
    const registrationId = registrationIds[0];
    const decision =
      kind === "dq"
        ? { kind, registrationId, reason: "Private detail" }
        : kind === "forfeit"
          ? { kind, matchId, registrationId }
          : { kind, matchId, absent: [{ registrationId, drop: true }] };
    const stale = await reviewDecision(staff, decision);
    await t
      .withIdentity(playerIdentity(1))
      .mutation(player.reportMyMatchResult, {
        matchId,
        myGameWins: 2,
        opponentGameWins: 1,
      });
    await expect(staff.mutation(adjudication.record, stale)).rejects.toThrow(
      /changed/,
    );
    expect(await participationOf(t, registrationId)).toBe("active");
    const review = await staff.query(adjudication.preview, {
      target: kind === "dq" ? { registrationId } : { matchId },
    });
    expect(review).toMatchObject({ reporter: "Player 1", kind: "played" });
    await adjudicate(staff, decision);
    const state = await matchState(t, matchId);
    expect(state.revisions[0].actorRole).toBe("player");
    expect(state.revisions).toHaveLength(kind === "dq" ? 1 : 2);
    expect(state.match?.currentResultKind).toBe(
      kind === "dq" ? "played" : kind,
    );
    const journal = await auditEvents(t, tournamentId);
    expect(
      journal.find((row) => row.event.type === "match_result_reported")
        ?.actorName,
    ).toBe("Player 1");
    if (kind !== "dq") {
      const action = journal.find(
        ({ event }) =>
          event.type ===
          (kind === "forfeit" ? "match_forfeited" : "match_no_show"),
      );
      expect(action?.event).toMatchObject({
        previousReporterId: registrationId,
        previousRevisionId: state.revisions[0]._id,
        revisionId: state.revisions[1]._id,
        ...(kind === "no_show" ? { dropped: [registrationId] } : {}),
      });
    }
    const client = t.withIdentity(playerIdentity(1));
    expect(
      JSON.stringify([
        await client.query(player.getMyMatchHistory, { tournamentId }),
        await client.query(player.getMyCurrentMatch, { tournamentId }),
        state,
      ]),
    ).not.toContain("Private detail");
  },
);

test("participation changes invalidate a reviewed correction even if the result stays put", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 2);
  const staff = t.withIdentity(organizerIdentity);
  const [{ match }] = await currentPairings(t, tournamentId);
  const matchId = match._id;
  const registrationId = registrationIds[0];
  await adjudicate(staff, { kind: "forfeit", matchId, registrationId });
  const stale = await reviewDecision(staff, {
    kind: "no_show",
    matchId,
    absent: [{ registrationId, drop: true }],
  });
  await organizerDrop(staff, registrationIds[1]);
  await expect(staff.mutation(adjudication.record, stale)).rejects.toThrow(
    /changed/,
  );
  expect(await participationOf(t, registrationId)).toBe("active");
  expect((await matchState(t, matchId)).revisions).toHaveLength(1);
});

test.each(["owner", "admin", "staff"] as const)(
  "%s can adjudicate, pending and revoked members cannot",
  async (role) => {
    const t = createConvexTest();
    const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
    const owner = t.withIdentity(organizerIdentity);
    const [
      {
        organization: { _id: organizationId },
      },
    ] = await owner.query(api.organizations.listMine, {});
    const [{ match, players }] = await currentPairings(t, tournamentId);
    const matchId = match._id;
    const staff = role === "owner" ? owner : t.withIdentity(playerIdentity(1));
    const award = await reviewDecision(owner, {
      kind: "forfeit",
      matchId,
      registrationId: players[0].playerId,
    });
    const dq = await reviewDecision(owner, {
      kind: "dq",
      registrationId: registrationIds[1],
      reason: "Test reason",
    });
    const denied = async () => {
      for (const args of [award, dq])
        await expect(staff.mutation(adjudication.record, args)).rejects.toThrow(
          "Unauthorized",
        );
      await expect(
        staff.query(adjudication.preview, { target: { matchId } }),
      ).rejects.toThrow("Unauthorized");
    };
    if (role !== "owner") {
      await denied();
      await owner.mutation(api.organizations.inviteMember, {
        organizationId,
        email: playerIdentity(1).email,
        role,
      });
      await denied();
      await staff.mutation(api.users.upsertMe, {});
    }
    await staff.mutation(adjudication.record, award);
    const reviewed = await reviewDecision(staff, dq.decision);
    await staff.mutation(adjudication.record, reviewed);
    const { membership } = await staff.query(api.organizations.getById, {
      organizationId,
    });
    await rawSeed(t, "No membership revocation mutation", (ctx) =>
      ctx.db.patch("organizationMemberships", membership._id, {
        status: "inactive",
      }),
    );
    await denied();
  },
);

test("malformed pairings cannot transfer a decision to another event or a duplicate seat", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedStartedTournament(t, 4);
  const staff = t.withIdentity(organizerIdentity);
  const [{ match, players }] = await currentPairings(t, tournamentId);
  const matchId = match._id;
  const registrationId = players[0].playerId;
  const award = await reviewDecision(staff, {
    kind: "forfeit",
    matchId,
    registrationId,
  });
  const dq = await reviewDecision(staff, {
    kind: "dq",
    registrationId,
    reason: "Test reason",
  });
  const [
    {
      organization: { _id: organizationId },
    },
  ] = await staff.query(api.organizations.listMine, {});
  const other = await staff.mutation(
    api.tournaments.lifecycle.createTournament,
    {
      name: "Other",
      organizationId,
      startDate: Date.now(),
      playerCapacity: 16,
      format: "modern",
    },
  );
  await rawSeed(t, "Simulate a cross-event opponent", (ctx) =>
    ctx.db.patch("tournamentRegistrations", players[1].playerId, {
      tournamentId: other,
    }),
  );
  for (const args of [award, dq])
    await expect(staff.mutation(adjudication.record, args)).rejects.toThrow();
  await rawSeed(t, "Simulate duplicate seats", (ctx) =>
    ctx.db.patch("tournamentMatchPlayers", players[1]._id, {
      playerId: registrationId,
    }),
  );
  await expect(staff.mutation(adjudication.record, award)).rejects.toThrow();
  expect((await matchState(t, matchId)).revisions).toHaveLength(0);
  expect(await participationOf(t, registrationId)).toBe("active");
});

test("DQ at a held cut keeps pairings private and closes gaps in standings and print", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Held cut",
    playerCount: 8,
    autoPublishPairings: false,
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
  const roundId = await staff.mutation(rounds.startTournament, {
    tournamentId,
  });
  const publicCode = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!.publicCode;
  await playOutCurrentRound(t, tournamentId);
  await staff.mutation(rounds.generateNextRound, { tournamentId });
  const [table] = await currentPairings(t, tournamentId);
  const registrationId = table.players[0].playerId;
  const reason = "Private decision";
  await adjudicate(staff, { kind: "dq", registrationId, reason });
  const publicStandings = await t.query(
    api.tournaments.publicResults.getPublicStandings,
    { publicCode },
  );
  const matches = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode, roundId: table.match.tournamentRoundId },
  );
  expect(matches?.round?.roundId).toBe(roundId);
  expect(JSON.stringify(matches)).not.toContain(table.match.tournamentRoundId);
  expect(publicStandings?.standings?.rows.map((row) => row.rank)).toEqual([
    1, 2, 3, 4, 5, 6, 7,
  ]);
  for (const row of publicStandings!.standings!.rows)
    expect(row).not.toHaveProperty("registrationStatus");
  const printed = await staff.query(rounds.getRoundPrint, {
    roundId,
    tournamentId,
    kind: "standings",
    requestKey: "review",
  });
  if (printed?.kind !== "standings") throw new Error("Expected standings");
  expect(printed.rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(printed.rows.map((r) => r.player.name)).toEqual(
    publicStandings?.standings?.rows.map((r) => r.name),
  );
  expect(printed.rows.map((r) => r.player.name)).not.toContain(
    table.players[0].playerName,
  );
  const sheet = await staff.query(rounds.getRoundPrint, {
    tournamentId,
    roundId: table.match.tournamentRoundId,
    kind: "pairings",
    requestKey: "review",
  });
  expect(sheet).toMatchObject({ kind: "pairings", held: true });
  expect(JSON.stringify([printed, sheet, publicStandings])).not.toContain(
    reason,
  );
  await staff.mutation(rounds.rewindLatestRound, { tournamentId });
  expect(await participationOf(t, registrationId)).toBe("disqualified");
  await staff.mutation(rounds.completeRound, { roundId });
  await staff.mutation(rounds.generateNextRound, { tournamentId });
  expect(
    (await currentPairings(t, tournamentId)).flatMap((r) =>
      r.players.map((p) => p.playerId),
    ),
  ).not.toContain(registrationId);
});

test("DQ survives return to registration and its occupied seat cannot be reused", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
  const registrationId = registrationIds[0];
  const staff = t.withIdentity(organizerIdentity);
  const self = t.withIdentity(playerIdentity(1));
  await expect(
    adjudicate(staff, { kind: "dq", registrationId, reason: "   " }),
  ).rejects.toThrow(/reason/);
  await adjudicate(staff, {
    kind: "dq",
    registrationId,
    reason: "Test reason",
  });
  await staff.mutation(rounds.rewindLatestRound, { tournamentId });
  await expect(
    staff.mutation(registrations.reinstateRegistration, { registrationId }),
  ).rejects.toThrow();
  await expect(
    staff.mutation(registrations.dropRegistration, {
      registrationId,
      expectedDropToken: "invalid",
    }),
  ).rejects.toThrow("cannot be dropped");
  await expect(
    staff.mutation(registrations.rejectRegistration, { registrationId }),
  ).rejects.toThrow();
  await expect(
    staff.mutation(registrations.enrollPlayer, {
      tournamentId,
      email: playerIdentity(1).email,
    }),
  ).rejects.toThrow();
  await expect(
    self.mutation(registrations.cancelMyRegistration, { tournamentId }),
  ).rejects.toThrow();
  await expect(
    self.mutation(registrations.registerSelf, { tournamentId }),
  ).rejects.toThrow();
  expect(
    await self.query(registrations.getMyRegistration, { tournamentId }),
  ).toMatchObject({
    entryStatus: "confirmed",
    participationStatus: "disqualified",
  });
  await staff.mutation(rounds.startTournament, { tournamentId });
  expect(
    (await currentPairings(t, tournamentId)).flatMap((r) =>
      r.players.map((p) => p.playerId),
    ),
  ).not.toContain(registrationId);
});

test.each(["forfeit", "no_show", "both", "dq"] as const)(
  "%s clears an empty table in the award transaction",
  async (kind) => {
    const t = createConvexTest();
    const { tournamentId } = await seedStartedTournament(t, 2);
    const owner = t.withIdentity(organizerIdentity);
    const [{ match, players }] = await currentPairings(t, tournamentId);
    const matchId = match._id;
    const registrationId = players[0].playerId;
    await owner.mutation(rounds.setTableEmpty, {
      matchId,
      roundId: match.tournamentRoundId,
      expectedRevision: 0,
      empty: true,
    });
    const { auditEventId, revisionId } = await adjudicate(
      owner,
      kind === "dq"
        ? { kind, registrationId, reason: "Private decision" }
        : kind === "forfeit"
          ? { kind, matchId, registrationId }
          : {
              kind: "no_show",
              matchId,
              absent: players
                .slice(0, kind === "both" ? 2 : 1)
                .map((p) => ({ registrationId: p.playerId, drop: true })),
            },
    );
    const state = await matchState(t, matchId);
    expect(state.match?.tableEmpty).toBeUndefined();
    expect(state.match?.currentResultRevisionId).toBe(revisionId);
    expect(state.revisions).toHaveLength(1);
    const journal = await auditEvents(t, tournamentId);
    expect(
      journal.filter((r) => r.event.type === "table_status_changed"),
    ).toHaveLength(1);
    expect(journal.find((r) => r._id === auditEventId)?.event.type).toBe(
      kind === "dq"
        ? "player_disqualified"
        : kind === "forfeit"
          ? "match_forfeited"
          : "match_no_show",
    );
    const board = await owner.query(rounds.getPairingsBoard, { tournamentId });
    expect(board.liveRound).toMatchObject({
      resultsIn: 1,
      activeTableCount: 0,
    });
    await owner.mutation(rounds.completeRound, {
      roundId: match.tournamentRoundId,
    });
  },
);

test("a missed round has no table to adjudicate or flag, even under a malformed pairing", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedStartedTournament(t, 4);
  const staff = t.withIdentity(organizerIdentity);
  const args = { tournamentId, player: { displayName: "Late guest" } };
  const expected = await staff.query(registrations.previewLateEntry, args);
  const admission = await staff.mutation(registrations.admitLatePlayer, {
    ...args,
    expected,
    reason: "Delay",
  });
  if (admission.kind !== "admitted") throw new Error("Late entry failed");
  const registrationId = admission.registrationId;
  const tables = await currentPairings(t, tournamentId);
  expect(tables.flatMap((r) => r.players.map((p) => p.playerId))).not.toContain(
    registrationId,
  );
  const [{ match, players }] = tables;
  const matchId = match._id;
  const award = { kind: "forfeit" as const, matchId, registrationId };
  await expect(adjudicate(staff, award)).rejects.toThrow();
  await expect(
    adjudicate(staff, {
      kind: "no_show",
      matchId,
      absent: [{ registrationId, drop: true }],
    }),
  ).rejects.toThrow();
  const stale = await reviewDecision(staff, {
    kind: "dq",
    registrationId,
    reason: "Decision",
  });
  await rawSeed(
    t,
    "Manual pairing cannot seat a missed-round entrant",
    async (ctx) => {
      await ctx.db.patch("tournamentMatchPlayers", players[0]._id, {
        playerId: registrationId,
      });
      await ctx.db.patch("tournamentMatchPlayers", players[1]._id, {
        opponentPlayerId: registrationId,
      });
    },
  );
  await expect(
    staff.mutation(rounds.setTableEmpty, {
      matchId,
      roundId: match.tournamentRoundId,
      expectedRevision: 0,
      empty: true,
    }),
  ).rejects.toThrow();
  await expect(adjudicate(staff, award)).rejects.toThrow();
  await expect(staff.mutation(adjudication.record, stale)).rejects.toThrow();
  const state = await matchState(t, matchId);
  expect(state.revisions).toHaveLength(0);
  expect(state.match?.tableEmpty).toBeUndefined();
  expect(await participationOf(t, registrationId)).toBe("active");
});

test.each(["forfeit", "no_show"] as const)(
  "%s protects held pairings from break and rewind, correction leaves participation alone",
  async (kind) => {
    const t = createConvexTest();
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Held awards",
      playerCount: 4,
      autoPublishPairings: false,
    });
    const staff = t.withIdentity(organizerIdentity);
    await staff.mutation(rounds.startTournament, { tournamentId });
    const [{ match, players }] = await currentPairings(t, tournamentId);
    const matchId = match._id;
    const registrationId = players[0].playerId;
    const { revisionId } = await adjudicate(
      staff,
      kind === "forfeit"
        ? { kind, matchId, registrationId }
        : { kind, matchId, absent: [{ registrationId, drop: true }] },
    );
    await expect(
      staff.mutation(rounds.breakPairing, { matchId }),
    ).rejects.toThrow(/recorded result/);
    await expect(
      staff.mutation(rounds.rewindLatestRound, { tournamentId }),
    ).rejects.toThrow(/result has been recorded/);
    await staff.mutation(rounds.recordMatchResult, {
      matchId,
      expectedResultRevisionId: revisionId,
      playerOneRegistrationId: registrationId,
      playerTwoRegistrationId: players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 1,
    });
    expect(await participationOf(t, registrationId)).toBe(
      kind === "forfeit" ? "active" : "dropped",
    );
    const { revisions } = await matchState(t, matchId);
    expect(revisions.map((r) => r.kind)).toEqual([kind, "played"]);
  },
);

test.each(["forfeit", "dq"] as const)(
  "a player cannot supersede a committed %s by reporting a score",
  async (kind) => {
    const t = createConvexTest();
    const { tournamentId, registrationIds } = await seedStartedTournament(t, 2);
    const staff = t.withIdentity(organizerIdentity);
    const [{ match }] = await currentPairings(t, tournamentId);
    const matchId = match._id;
    const registrationId = registrationIds[1];
    await adjudicate(
      staff,
      kind === "dq"
        ? { kind, registrationId, reason: "Test decision" }
        : { kind, matchId, registrationId },
    );
    await expect(
      t.withIdentity(playerIdentity(1)).mutation(player.reportMyMatchResult, {
        matchId,
        myGameWins: 1,
        opponentGameWins: 2,
      }),
    ).rejects.toThrow(/already has a result/);
    const { revisions } = await matchState(t, matchId);
    expect(revisions.map((r) => r.kind)).toEqual([kind]);
  },
);

test("cancellation freezes held pairings, including an automatic DQ loss", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Cancelled Swiss",
    playerCount: 4,
    autoPublishPairings: false,
  });
  const staff = t.withIdentity(organizerIdentity);
  const roundId = await staff.mutation(rounds.startTournament, {
    tournamentId,
  });
  const [held, other] = await currentPairings(t, tournamentId);
  const matchId = held.match._id;
  await adjudicate(staff, {
    kind: "dq",
    registrationId: held.players[0].playerId,
    reason: "Test decision",
  });
  await staff.mutation(rounds.breakPairing, { matchId: other.match._id });
  const before = await matchState(t, matchId);
  expect(before.revisions).toMatchObject([{ kind: "dq" }]);
  await staff.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  await expect(
    staff.mutation(rounds.breakPairing, { matchId }),
  ).rejects.toThrow(/active round/);
  await expect(
    staff.mutation(rounds.assignBye, {
      roundId,
      registrationId: other.players[0].playerId,
    }),
  ).rejects.toThrow(/active round/);
  await expect(
    staff.mutation(rounds.pairPlayers, {
      roundId,
      playerOneRegistrationId: other.players[0].playerId,
      playerTwoRegistrationId: other.players[1].playerId,
    }),
  ).rejects.toThrow(/active round/);
  expect(await matchState(t, matchId)).toEqual(before);
});

test("publication requires a fresh review of a held no-show", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Held award",
    playerCount: 4,
    autoPublishPairings: false,
  });
  const staff = t.withIdentity(organizerIdentity);
  const roundId = await staff.mutation(rounds.startTournament, {
    tournamentId,
  });
  const [{ match, players }] = await currentPairings(t, tournamentId);
  const matchId = match._id;
  const registrationId = players[0].playerId;
  expect(
    await staff.query(adjudication.preview, { target: { matchId } }),
  ).toMatchObject({ held: true });
  const stale = await reviewDecision(staff, {
    kind: "no_show",
    matchId,
    absent: [{ registrationId, drop: true }],
  });
  await staff.mutation(rounds.publishPairings, { roundId });
  await expect(staff.mutation(adjudication.record, stale)).rejects.toThrow(
    /changed/,
  );
  expect(await participationOf(t, registrationId)).toBe("active");
  expect((await matchState(t, matchId)).revisions).toHaveLength(0);
});

test.each([true, false])(
  "reinstatement after a held walkover preserves the bracket (explicit publication %s)",
  async (publish) => {
    const t = createConvexTest();
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Held bracket",
      playerCount: 4,
      autoPublishPairings: false,
      phases: [
        {
          phaseType: "single_elimination",
          phaseOrder: 1,
          phaseRoundMode: "dynamic",
        },
      ],
    });
    const staff = t.withIdentity(organizerIdentity);
    await staff.mutation(rounds.startTournament, { tournamentId });
    const [{ match, players }] = await currentPairings(t, tournamentId);
    const registrationId = players[0].playerId;
    await adjudicate(staff, {
      kind: "no_show",
      matchId: match._id,
      absent: [{ registrationId, drop: true }],
    });
    await staff.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: registrationId,
      playerTwoRegistrationId: players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    });
    await playOutCurrentRound(t, tournamentId);
    const roundId = await staff.mutation(rounds.generateNextRound, {
      tournamentId,
    });
    const final = await currentPairings(t, tournamentId);
    expect(final).toMatchObject([{ players: [{ isBye: true }] }]);
    await organizerReinstate(staff, registrationId);
    const board = await staff.query(rounds.getPairingsBoard, { tournamentId });
    expect(board.nextStep).toMatchObject({
      kind: "publishPairings",
      ready: true,
    });
    expect(
      await staff.query(rounds.getRoundPrint, {
        tournamentId,
        roundId,
        kind: "pairings",
        requestKey: "held",
      }),
    ).toMatchObject({
      held: true,
      byeLabel: "Walkover",
      byes: [{ name: final[0].players[0].playerName }],
      tables: [],
    });
    if (publish) await staff.mutation(rounds.publishPairings, { roundId });
    await staff.mutation(rounds.completeRound, { roundId });
    expect(await participationOf(t, registrationId)).toBe("eliminated");
    expect(await currentPairings(t, tournamentId)).toEqual(final);
  },
);

test.each([true, false])(
  "a drop before a no-cut bracket cannot rejoin the field (reinstate before completion %s)",
  async (early) => {
    const t = createConvexTest();
    const {
      tournamentId,
      registrationIds: [registrationId],
    } = await seedTournamentWithPlayers(t, {
      name: "No-cut playoff",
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
    await staff.mutation(rounds.startTournament, { tournamentId });
    await playOutCurrentRound(t, tournamentId);
    await organizerDrop(staff, registrationId);
    const roundId = await staff.mutation(rounds.generateNextRound, {
      tournamentId,
    });
    const reinstate = () => organizerReinstate(staff, registrationId);
    const entrant = t.withIdentity(playerIdentity(1));
    const mine = async () =>
      (await playerStandings(entrant, { tournamentId }))?.rows.find(
        (row) => row.isMe,
      );
    const opening = await currentPairings(t, tournamentId);
    const seats = opening.flatMap(({ players }) =>
      players.map((row) => row.playerId),
    );
    expect(seats).toHaveLength(5);
    expect(seats).not.toContain(registrationId);
    if (early) await reinstate();
    expect(await currentPairings(t, tournamentId)).toEqual(opening);
    expect(await participationOf(t, registrationId)).toBe(
      early ? "active" : "dropped",
    );
    expect(await mine()).toMatchObject({ playoffStatus: "not_started" });
    await staff.mutation(rounds.publishPairings, { roundId });
    await playOutCurrentRound(t, tournamentId);
    if (!early) {
      expect(await participationOf(t, registrationId)).toBe("dropped");
      await reinstate();
    }
    const expectOutsideBracket = async () => {
      const row = await mine();
      expect(row?.rank).toBe(6);
      expect(await participationOf(t, registrationId)).toBe("eliminated");
      expect(row).toMatchObject({
        playoffStatus: "eliminated",
        eliminatedInRoundNumber: null,
      });
    };
    await expectOutsideBracket();
    const managed = (
      await staff.query(rounds.listRoundStandings, { roundId })
    ).find(({ standing }) => standing.playerId === registrationId);
    expect(managed?.standing.rank).toBe(6);
    expect(managed?.registrationStatus).toBe("eliminated");
    expect(managed?.standing.playoffStatus).toBe("eliminated");
    expect(managed?.standing.eliminatedInRoundNumber).toBeUndefined();
    const print = await staff.query(rounds.getRoundPrint, {
      tournamentId,
      roundId,
      kind: "standings",
      requestKey: "opener",
    });
    if (print?.kind !== "standings")
      throw new Error("Expected printable standings");
    expect(print.rows.find((row) => row.player.name === "Player 1")?.rank).toBe(
      6,
    );

    await staff.mutation(rounds.generateNextRound, { tournamentId });
    await staff.mutation(rounds.rewindLatestRound, { tournamentId });
    expect(await participationOf(t, registrationId)).toBe("active");
    expect(await mine()).toMatchObject({ playoffStatus: "not_started" });
    expect(
      (await currentPairings(t, tournamentId)).flatMap(({ players }) =>
        players.map((row) => row.playerId),
      ),
    ).toEqual(seats);
    await staff.mutation(rounds.completeRound, { roundId });
    expect(await participationOf(t, registrationId)).toBe("eliminated");
    await expectOutsideBracket();
    await staff.mutation(rounds.generateNextRound, { tournamentId });
    await playOutCurrentRound(t, tournamentId);
    await expectOutsideBracket();
  },
);
