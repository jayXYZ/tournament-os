import { afterEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { conduct, lifecycle, player, rounds, registrations, timer } =
  api.tournaments;
const facts = {
  category: "procedure",
  severity: "minor",
  infraction: "Synthetic infraction",
  ruling: "Test marker",
  remedy: "Example remedy",
} as const;
const paginationOpts = { numItems: 10, cursor: null };
const amend = {
  kind: "amended",
  facts: { ...facts, ruling: "Revised marker" },
  reason: "Fixture correction",
} as const;
const voided = { kind: "voided", reason: "Wrong player" } as const;
afterEach(() => {
  vi.useRealTimers();
});

async function setup(start = true) {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Test",
    playerCount: 4,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
  });
  const owner = t.withIdentity(organizerIdentity);
  const [
    {
      organization: { _id: organizationId },
    },
  ] = await owner.query(api.organizations.listMine, {});
  const event = { tournamentId };
  const subject = { ...event, registrationId: registrationIds[0] };
  const history = () =>
    owner.mutation(conduct.history, { ...subject, paginationOpts });
  const startRound = () => owner.mutation(rounds.startTournament, event);
  if (start) await startRound();
  return {
    t,
    owner,
    organizationId,
    event,
    subject,
    history,
    startRound,
    registrationIds,
  };
}

test("a warning is private, superseded append-only, and survives rewind without changing play", async () => {
  const { t, owner, event, subject, history, registrationIds } = await setup();
  const contestant = t.withIdentity(playerIdentity(1));
  const round = await owner.query(rounds.getCurrentRound, event);
  const roundId = round!._id;
  const pairs = await owner.query(rounds.listRoundPairings, { roundId });
  const match = pairs.find((p) =>
    p.players.some((s) => s.playerId === subject.registrationId),
  )!.match;
  const other = pairs.find((p) => p.match._id !== match._id)!.match;
  const snapshot = () =>
    Promise.all([
      owner.query(rounds.getPairingsBoard, event),
      owner.query(rounds.listRoundPairings, { roundId }),
      owner.query(rounds.getRoundPrint, {
        ...event,
        roundId,
        kind: "pairings",
        requestKey: "test",
      }),
      contestant.query(player.getMyCurrentMatch, event),
      contestant.query(player.getMyMatchHistory, event),
      contestant.query(player.getLatestStandings, event),
      t.run((ctx) => ctx.db.get(subject.registrationId)),
      t.run((ctx) => ctx.db.get(event.tournamentId)),
    ]);
  const before = await snapshot();
  await expect(
    owner.mutation(conduct.record, { ...subject, facts, matchId: other._id }),
  ).rejects.toThrow();
  await expect(
    owner.mutation(conduct.record, {
      ...subject,
      facts: { ...facts, ruling: " " },
    }),
  ).rejects.toThrow();
  const previousId = await owner.mutation(conduct.record, {
    ...subject,
    facts,
    matchId: match._id,
  });
  await expect(
    owner.mutation(conduct.correct, {
      ...subject,
      registrationId: registrationIds[1],
      previousId,
      change: amend,
    }),
  ).rejects.toThrow();
  const amended = await owner.mutation(conduct.correct, {
    ...subject,
    previousId,
    change: amend,
  });
  await expect(
    owner.mutation(conduct.correct, { ...subject, previousId, change: voided }),
  ).rejects.toThrow();
  expect(await snapshot()).toEqual(before);
  const journal = await owner.query(api.tournaments.auditLog.listAuditEvents, {
    ...event,
    paginationOpts,
  });
  expect(journal.page[0].event).toEqual({
    type: "conduct_updated",
    entryId: amended,
  });
  expect(JSON.stringify(journal)).not.toContain("marker");
  await owner.mutation(rounds.rewindLatestRound, event);
  const { page } = await history();
  expect(page).toMatchObject([
    {
      originalId: previousId,
      change: amend,
      rewound: true,
      context: { tableNumber: match.tableNumber, roundNumber: 1 },
    },
    {
      id: previousId,
      supersededBy: amended,
      change: { facts },
      actor: "Organizer",
    },
  ]);
  await owner.mutation(conduct.correct, {
    ...subject,
    previousId: amended,
    change: voided,
  });
  await expect(
    owner.mutation(conduct.record, { ...subject, facts }),
  ).rejects.toThrow();
  expect((await history()).page[0].change).toEqual(voided);
});

test("time and played scores never load history or imply a formal ruling", async () => {
  const { t, owner, event } = await setup();
  const round = await owner.query(rounds.getCurrentRound, event);
  const [{ match, players }] = await owner.query(rounds.listRoundPairings, {
    roundId: round!._id,
  });
  await owner.mutation(timer.setMatchTimeExtension, {
    matchId: match._id,
    minutes: 5,
  });
  for (const wins of [2, 1]) {
    await owner.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: players[0].playerId,
      playerTwoRegistrationId: players[1].playerId,
      playerOneGameWins: wins,
      playerTwoGameWins: wins === 1 ? 2 : 0,
    });
  }
  expect(
    await t.run((ctx) => ctx.db.query("conductEntries").first()),
  ).toBeNull();
  expect(
    await t.run((ctx) => ctx.db.query("conductAccess").first()),
  ).toBeNull();
});

test.each(["staff", "admin"] as const)(
  "audit empty and paginated reads, recheck %s on revocation",
  async (role) => {
    const { t, owner, subject, history, organizationId } = await setup();
    const identity = playerIdentity(20);
    const member = t.withIdentity(identity);
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      role,
      email: identity.email,
    });
    const read = {
      ...subject,
      paginationOpts: { ...paginationOpts, numItems: 1 },
    };
    for (const outsider of [member, t.withIdentity(playerIdentity(1)), t]) {
      await expect(outsider.mutation(conduct.history, read)).rejects.toThrow();
      await expect(
        outsider.mutation(conduct.record, { ...subject, facts }),
      ).rejects.toThrow();
    }
    await member.mutation(api.users.upsertMe, {});
    expect((await member.mutation(conduct.history, read)).page).toEqual([]);
    const previousId = await member.mutation(conduct.record, {
      ...subject,
      facts,
    });
    await owner.mutation(conduct.record, { ...subject, facts });
    const first = await member.mutation(conduct.history, read);
    const next = {
      ...subject,
      paginationOpts: { numItems: 1, cursor: first.continueCursor },
    };
    expect((await member.mutation(conduct.history, next)).page[0].id).toBe(
      previousId,
    );
    const { membership } = await member.query(api.organizations.getById, {
      organizationId,
    });
    const accesses = await t.run((ctx) =>
      ctx.db.query("conductAccess").take(10),
    );
    expect(accesses).toHaveLength(3);
    expect(accesses[0]).toMatchObject({
      ...subject,
      organizationId,
      scope: "current",
      actorUserId: membership.userId,
      participantId: expect.any(String),
      _creationTime: expect.any(Number),
    });
    await rawSeed(
      t,
      "Active membership revocation has no public mutation",
      (ctx) => ctx.db.delete(membership._id),
    );
    expect(await member.query(conduct.session, subject)).toBeNull();
    await expect(member.mutation(conduct.history, next)).rejects.toThrow();
    await expect(
      member.mutation(conduct.correct, {
        ...subject,
        previousId,
        change: amend,
      }),
    ).rejects.toThrow();
    expect((await history()).page).toHaveLength(2);
  },
);

test("Claim carries a guest's history once within the owning organization, including convention children", async () => {
  const { t, owner, event, startRound, organizationId } = await setup(false);
  const identity = playerIdentity(15);
  const guest = await owner.mutation(registrations.enrollPlayer, {
    ...event,
    email: identity.email,
  });
  await owner.mutation(registrations.continueAsGuest, {
    registrationId: guest,
    displayName: "Same",
  });
  const twin = await owner.mutation(registrations.addGuest, {
    ...event,
    displayName: "Same",
  });
  await startRound();
  const source = { ...event, registrationId: guest };
  await owner.mutation(conduct.record, { ...source, facts });
  expect(
    (
      await owner.mutation(conduct.history, {
        ...event,
        registrationId: twin,
        paginationOpts,
      })
    ).page,
  ).toHaveLength(0);
  const account = t.withIdentity(identity);
  await account.mutation(api.users.upsertMe, {});
  await account.mutation(api.users.upsertMe, {});
  const other = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Other" },
  );
  const startDate = Date.now() + 86400000;
  for (const org of [organizationId, other.organizationId]) {
    const conventionId = await owner.mutation(
      api.conventions.lifecycle.createConvention,
      {
        organizationId: org,
        name: "Convention",
        startDate,
        endDate: startDate + 86400000,
        playerCapacity: 100,
      },
    );
    const tournamentId = await owner.mutation(
      api.conventions.events.createTournamentForConvention,
      {
        conventionId,
        name: "Child",
        startDate,
        playerCapacity: 16,
        format: "standard",
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      },
    );
    await owner.mutation(lifecycle.publishTournament, { tournamentId });
    const registrationId = await account.mutation(registrations.registerSelf, {
      tournamentId,
    });
    const args = { tournamentId, registrationId, paginationOpts };
    const prior = await owner.mutation(conduct.priorEvents, args);
    const read = owner.mutation(conduct.history, { ...args, prior: source });
    if (org === organizationId) {
      expect(prior.page).toMatchObject([source]);
      expect((await read).page).toHaveLength(1);
    } else {
      expect(prior.page).toHaveLength(0);
      await expect(read).rejects.toThrow();
    }
    await expect(
      owner.mutation(conduct.history, { ...args, registrationId: guest }),
    ).rejects.toThrow();
  }
});

test("a Claim collision never merges histories", async () => {
  const { t, owner, event, startRound, subject, history } = await setup(false);
  const guest = await owner.mutation(registrations.addGuest, {
    ...event,
    displayName: "Same",
  });
  await startRound();
  await owner.mutation(conduct.record, {
    ...event,
    registrationId: guest,
    facts,
  });
  const identity = playerIdentity(1);
  await rawSeed(
    t,
    "simulate an email change after both enrollments",
    async (ctx) => {
      const row = await ctx.db.get(guest);
      await ctx.db.patch(row!.participantId, { contactEmail: identity.email });
    },
  );
  await t.withIdentity(identity).mutation(api.users.upsertMe, {});
  expect((await history()).page).toHaveLength(0);
  expect(
    (await owner.mutation(conduct.priorEvents, { ...subject, paginationOpts }))
      .page,
  ).toHaveLength(0);
  expect(
    (
      await owner.mutation(conduct.history, {
        ...event,
        registrationId: guest,
        paginationOpts,
      })
    ).page,
  ).toHaveLength(1);
});

test.each(["completed", "cancelled"] as const)(
  "12 calendar months after %s, hide immediately then purge in batches",
  async (status) => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.UTC(2028, 1, 29));
    const { t, owner, event, subject, history } = await setup();
    const previousId = await owner.mutation(conduct.record, {
      ...subject,
      facts,
    });
    await playOutCurrentRound(t, event.tournamentId);
    await owner.mutation(
      status === "completed"
        ? lifecycle.completeTournament
        : lifecycle.cancelTournament,
      event,
    );
    const snapshot = () =>
      t.run(async (ctx) => [
        await ctx.db.query("roundStandings").take(10),
        await ctx.db.query("matchResultRevisions").take(10),
      ]);
    const before = await snapshot();
    const expiresAt = Date.UTC(2029, 1, 28);
    vi.setSystemTime(expiresAt - 1);
    const amendment = await owner.mutation(conduct.correct, {
      ...subject,
      previousId,
      change: amend,
    });
    await expect(
      owner.mutation(conduct.record, { ...subject, facts }),
    ).rejects.toThrow();
    expect((await history()).page).toHaveLength(2);
    await rawSeed(
      t,
      "fill a cleanup page with synthetic access records",
      async (ctx) => {
        const access = await ctx.db.query("conductAccess").first();
        const { _id, _creationTime, ...fields } = access!;
        for (let i = 0; i < 65; i++)
          await ctx.db.insert("conductAccess", fields);
      },
    );
    vi.setSystemTime(expiresAt);
    await expect(history()).rejects.toThrow();
    await expect(
      owner.mutation(conduct.correct, {
        ...subject,
        previousId: amendment,
        change: voided,
      }),
    ).rejects.toThrow();
    await t.mutation(internal.tournaments.conduct.purgeExpired, {});
    expect(
      await t.run((ctx) => ctx.db.query("conductAccess").first()),
    ).toBeTruthy();
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.mutation(internal.tournaments.conduct.purgeExpired, {});
    for (const table of [
      "conductAccess",
      "conductEntries",
      "conductSubjects",
      "conductRetention",
    ] as const)
      expect(await t.run((ctx) => ctx.db.query(table).first())).toBeNull();
    expect(await snapshot()).toEqual(before);
  },
);

test("hard deletion purges private rows", async () => {
  const { t, owner, event, subject, history } = await setup();
  await owner.mutation(conduct.record, { ...subject, facts });
  await history();
  await rawSeed(
    t,
    "exercise the test-event exception on a real played fixture",
    (ctx) => ctx.db.patch(event.tournamentId, { isTestEvent: true }),
  );
  await owner.mutation(lifecycle.deleteTournament, event);
  for (const table of [
    "conductAccess",
    "conductEntries",
    "conductSubjects",
    "conductRetention",
  ] as const)
    expect(await t.run((ctx) => ctx.db.query(table).first())).toBeNull();
});
