/// <reference types="vite/client" />

import type { TestConvex } from "convex-test";
import { expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import schema from "./schema";
import {
  organizerIdentity,
  playerIdentity,
  registerPlayers,
  rawSeed,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// A published tournament open for registration, with playerCount confirmed
// active players registered through registerSelf (the organizer's publicCode
// sits above the codes the allocator hands those players).
async function seedOpenTournament(
  t: TestConvex<typeof schema>,
  playerCount: number,
  decklistRequired = true,
  isTestEvent = false,
) {
  const { organizationId } = await seedOrganizer(t, 999);
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Decklist Event",
      isTestEvent,
      startDate: Date.now(),
      playerCapacity: 16,
      format: "standard",
      decklistRequired,
      enforceDecklistLegality: false,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });

  const registrationIds = await registerPlayers(t, tournamentId, playerCount);

  return { tournamentId, registrationIds, organizationId };
}

async function decklistAuditEvents(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
) {
  return await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(50);
    return rows.filter((row) => row.event.type === "decklist_submitted");
  });
}

test("submitMyDecklist normalizes the boards and getMyDecklist returns them", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedOpenTournament(t, 1);

  const decklistId = await t
    .withIdentity(playerIdentity(1))
    .mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      deckName: "  Burn  ",
      // Duplicate entries (with stray whitespace and casing differences)
      // must merge into the first occurrence.
      expectedRevision: 0,
      maindeck: [
        { name: "  Lightning Bolt ", quantity: 3 },
        { name: "Mountain", quantity: 20 },
        { name: "lightning bolt", quantity: 1 },
      ],
      sideboard: [{ name: "Pyroblast", quantity: 4 }],
      rawText:
        "3 Lightning Bolt\n20 Mountain\n1 lightning bolt\nSideboard\n4 Pyroblast",
    });

  const result = await t
    .withIdentity(playerIdentity(1))
    .query(api.tournaments.decklists.getMyDecklist, {
      now: Date.now(),
      tournamentId,
    });
  expect(result?.submissionOpen).toBe(true);
  expect(result?.decklist?._id).toBe(decklistId);
  expect(result?.decklist?.registrationId).toBe(registrationIds[0]);
  expect(result?.decklist?.deckName).toBe("Burn");
  expect(result?.decklist?.maindeck).toEqual([
    { name: "Lightning Bolt", quantity: 4 },
    { name: "Mountain", quantity: 20 },
  ]);
  expect(result?.decklist?.sideboard).toEqual([
    { name: "Pyroblast", quantity: 4 },
  ]);
  expect(result?.decklist?.rawText).toBe(
    "3 Lightning Bolt\n20 Mountain\n1 lightning bolt\nSideboard\n4 Pyroblast",
  );

  // The roster's denormalized copy is written through in the same mutation.
  const registration = await t.run(
    async (ctx) =>
      await ctx.db.get("tournamentRegistrations", registrationIds[0]),
  );
  expect(registration?.decklistId).toBe(decklistId);
  expect(registration?.deckName).toBe("Burn");

  const audited = await decklistAuditEvents(t, tournamentId);
  expect(audited).toHaveLength(1);
  expect(audited[0].actorRole).toBe("player");
  expect(audited[0].event).toMatchObject({
    type: "decklist_submitted",
    player: { registrationId: registrationIds[0], playerName: "Player 1" },
    maindeckCardCount: 24,
    sideboardCardCount: 4,
    isUpdate: false,
  });
});

test("a suspended event takes no decklists", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, 1);
  const { organizationId } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  await t.mutation(internal.organizationReviews.suspend, {
    organizationId,
    reviewer: "Operator",
    reason: "Impersonation",
  });
  await t.mutation(internal.organizationReviews.copySuspension, {
    organizationId,
    table: "tournaments",
  });
  await expect(
    t
      .withIdentity(playerIdentity(1))
      .mutation(api.tournaments.decklists.submitMyDecklist, {
        tournamentId,
        expectedRevision: 0,
        maindeck: [{ name: "Island", quantity: 60 }],
        sideboard: [],
        rawText: "60 Island",
      }),
  ).rejects.toThrow();
});

test("resubmitting replaces the list in place and clears omitted fields", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedOpenTournament(t, 1);
  const player = t.withIdentity(playerIdentity(1));

  const firstId = await player.mutation(
    api.tournaments.decklists.submitMyDecklist,
    {
      tournamentId,
      deckName: "Burn",
      expectedRevision: 0,
      maindeck: [{ name: "Lightning Bolt", quantity: 4 }],
      sideboard: [],
      rawText: "4 Lightning Bolt",
    },
  );
  const secondId = await player.mutation(
    api.tournaments.decklists.submitMyDecklist,
    {
      tournamentId,
      expectedRevision: 1,
      maindeck: [{ name: "Island", quantity: 60 }],
      sideboard: [{ name: "Pyroblast", quantity: 4 }],
    },
  );
  expect(secondId).toBe(firstId);

  const result = await player.query(api.tournaments.decklists.getMyDecklist, {
    now: Date.now(),
    tournamentId,
  });
  expect(result?.decklist?.deckName).toBeUndefined();
  expect(result?.decklist?.rawText).toBeUndefined();
  expect(result?.decklist?.maindeck).toEqual([
    { name: "Island", quantity: 60 },
  ]);

  const rowCount = await t.run(async (ctx) => {
    const rows = await ctx.db
      .query("tournamentDecklists")
      .withIndex("by_registrationId", (q) =>
        q.eq("registrationId", registrationIds[0]),
      )
      .take(10);
    return rows.length;
  });
  expect(rowCount).toBe(1);

  // The denormalized copy tracks the resubmission: the id survives, the
  // dropped name clears.
  const registration = await t.run(
    async (ctx) =>
      await ctx.db.get("tournamentRegistrations", registrationIds[0]),
  );
  expect(registration?.decklistId).toBe(firstId);
  expect(registration?.deckName).toBeUndefined();

  const audited = await decklistAuditEvents(t, tournamentId);
  expect(audited).toHaveLength(2);
  expect(audited[1].event).toMatchObject({
    maindeckCardCount: 60,
    sideboardCardCount: 4,
    isUpdate: true,
  });
});

test("submitMyDecklist rejects signed-out, unregistered, and malformed submissions", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, 1);
  const validBoards = {
    tournamentId,
    expectedRevision: 0,
    maindeck: [{ name: "Island", quantity: 60 }],
    sideboard: [],
  };

  await expect(
    t.mutation(api.tournaments.decklists.submitMyDecklist, validBoards),
  ).rejects.toThrow("Not authenticated");

  const unregistered = t.withIdentity(playerIdentity(99));
  await unregistered.mutation(api.users.upsertMe, {});
  await expect(
    unregistered.mutation(
      api.tournaments.decklists.submitMyDecklist,
      validBoards,
    ),
  ).rejects.toThrow("You are not registered for this tournament");

  const player = t.withIdentity(playerIdentity(1));
  await expect(
    player.mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      expectedRevision: 0,
      maindeck: [{ name: "Island", quantity: 0 }],
      sideboard: [],
    }),
  ).rejects.toThrow("positive whole numbers");
  await expect(
    player.mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      expectedRevision: 0,
      maindeck: [{ name: "Island", quantity: 1.5 }],
      sideboard: [],
    }),
  ).rejects.toThrow("positive whole numbers");
  await expect(
    player.mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      expectedRevision: 0,
      maindeck: [{ name: "   ", quantity: 1 }],
      sideboard: [],
    }),
  ).rejects.toThrow("empty card name");
  await expect(
    player.mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      expectedRevision: 0,
      maindeck: [],
      sideboard: [{ name: "Pyroblast", quantity: 4 }],
    }),
  ).rejects.toThrow("Maindeck cannot be empty");
});

test("decklist submission closes once the tournament starts", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, 4);
  const player = t.withIdentity(playerIdentity(1));

  await player.mutation(api.tournaments.decklists.submitMyDecklist, {
    tournamentId,
    expectedRevision: 0,
    maindeck: [{ name: "Island", quantity: 60 }],
    sideboard: [],
  });
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.rounds.startTournament, { tournamentId });

  // The stored list stays readable, but the server reports the editor closed
  // and refuses replacements — from players who already submitted and from
  // ones who never did.
  const result = await player.query(api.tournaments.decklists.getMyDecklist, {
    now: Date.now(),
    tournamentId,
  });
  expect(result?.submissionOpen).toBe(false);
  expect(result?.decklist?.maindeck).toEqual([
    { name: "Island", quantity: 60 },
  ]);
  await expect(
    player.mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      expectedRevision: 0,
      maindeck: [{ name: "Mountain", quantity: 60 }],
      sideboard: [],
    }),
  ).rejects.toThrow("Decklist submission is closed for this tournament");
  await expect(
    t
      .withIdentity(playerIdentity(2))
      .mutation(api.tournaments.decklists.submitMyDecklist, {
        tournamentId,
        expectedRevision: 0,
        maindeck: [{ name: "Mountain", quantity: 60 }],
        sideboard: [],
      }),
  ).rejects.toThrow("Decklist submission is closed for this tournament");
});

// The player apps save without reading first, so these are the only checks
// between a repeated or misdirected save and the list on file.
test("a save repeated after a lost response or sent for another seat changes nothing", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedOpenTournament(t, 2);
  const player = t.withIdentity(playerIdentity(1));
  const save = {
    tournamentId,
    expectedRevision: 0,
    expectedRegistrationId: registrationIds[0],
    maindeck: [{ name: "Island", quantity: 60 }],
    sideboard: [],
  };
  await player.mutation(api.tournaments.decklists.submitMyDecklist, save);
  await expect(
    player.mutation(api.tournaments.decklists.submitMyDecklist, {
      ...save,
      maindeck: [{ name: "Mountain", quantity: 60 }],
    }),
  ).rejects.toThrow("Decklist changed");
  await expect(
    t
      .withIdentity(playerIdentity(2))
      .mutation(api.tournaments.decklists.submitMyDecklist, save),
  ).rejects.toThrow("Registration changed");
  const read = (number: number) =>
    t
      .withIdentity(playerIdentity(number))
      .query(api.tournaments.decklists.getMyDecklist, {
        now: Date.now(),
        tournamentId,
      });
  expect(await read(1)).toMatchObject({
    revision: 1,
    decklist: { maindeck: save.maindeck },
  });
  expect(await read(2)).toMatchObject({ revision: 0, decklist: null });
});

test("getMyDecklist is null for signed-out, unregistered, and cancelled callers", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, 1);

  expect(
    await t.query(api.tournaments.decklists.getMyDecklist, {
      now: Date.now(),
      tournamentId,
    }),
  ).toBeNull();
  expect(
    await t
      .withIdentity(playerIdentity(99))
      .query(api.tournaments.decklists.getMyDecklist, {
        now: Date.now(),
        tournamentId,
      }),
  ).toBeNull();

  // Registered but nothing submitted yet: the editor is open and empty.
  const player = t.withIdentity(playerIdentity(1));
  expect(
    await player.query(api.tournaments.decklists.getMyDecklist, {
      now: Date.now(),
      tournamentId,
    }),
  ).toMatchObject({ decklist: null, submissionOpen: true });

  // Cancelling the entry hides the decklist surface entirely.
  await player.mutation(api.tournaments.registrations.cancelMyRegistration, {
    tournamentId,
  });
  expect(
    await player.query(api.tournaments.decklists.getMyDecklist, {
      now: Date.now(),
      tournamentId,
    }),
  ).toBeNull();
});

test("the player controller's status agrees with the full deck view without returning cards", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedOpenTournament(t, 2);
  const { getMyDecklist, getMyDecklistStatus, submitMyDecklist } =
    api.tournaments.decklists;
  const player = t.withIdentity(playerIdentity(1));
  const status = () => player.query(getMyDecklistStatus, { tournamentId });

  expect(await t.query(getMyDecklistStatus, { tournamentId })).toBeNull();
  expect(
    await t
      .withIdentity(playerIdentity(99))
      .query(getMyDecklistStatus, { tournamentId }),
  ).toBeNull();
  expect(await status()).toMatchObject({
    decklist: null,
    submissionOpen: true,
  });

  await player.mutation(submitMyDecklist, {
    tournamentId,
    expectedRevision: 0,
    deckName: "Blue",
    maindeck: [
      { name: "Island", quantity: 56 },
      { name: "Opt", quantity: 4 },
    ],
    sideboard: [{ name: "Negate", quantity: 3 }],
  });
  const full = await player.query(getMyDecklist, {
    tournamentId,
    now: Date.now(),
  });
  const light = await status();
  expect(light).toEqual({
    registrationId: full!.registrationId,
    submissionOpen: full!.submissionOpen,
    timeZone: full!.timeZone,
    decklist: {
      deckName: "Blue",
      corrected: full!.decklist!.corrected,
      mainCount: 60,
      sideCount: 3,
    },
  });
  expect(JSON.stringify(light)).not.toContain("Island");

  // The deadline goes to the client, whose clock closes the action. An
  // exception closes it on the server.
  const organizer = t.withIdentity(organizerIdentity);
  const decklistDeadline = Math.floor(Date.now() / 60_000) * 60_000 - 60_000;
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    decklistDeadline,
  });
  expect(await status()).toMatchObject({
    submissionOpen: true,
    deadline: decklistDeadline,
  });
  await organizer.mutation(api.tournaments.decklists.setDecklistException, {
    registrationId: registrationIds[1],
    expectedRevision: 0,
    exception: "paper",
  });
  expect(
    await t
      .withIdentity(playerIdentity(2))
      .query(getMyDecklistStatus, { tournamentId }),
  ).toMatchObject({
    submissionOpen: false,
    exception: "paper",
  });

  await player.mutation(api.tournaments.registrations.cancelMyRegistration, {
    tournamentId,
  });
  expect(await status()).toBeNull();
});

test("events that don't collect decklists refuse submissions until the flag turns on", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, 1, false);
  const player = t.withIdentity(playerIdentity(1));
  const boards = {
    tournamentId,
    expectedRevision: 0,
    maindeck: [{ name: "Island", quantity: 60 }],
    sideboard: [],
  };

  await expect(
    player.mutation(api.tournaments.decklists.submitMyDecklist, boards),
  ).rejects.toThrow("This tournament does not collect decklists");
  expect(
    await player.query(api.tournaments.decklists.getMyDecklist, {
      now: Date.now(),
      tournamentId,
    }),
  ).toMatchObject({ decklist: null, submissionOpen: false });

  // The organizer flips the flag pre-start and the editor opens.
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId,
      decklistRequired: true,
    });
  await player.mutation(api.tournaments.decklists.submitMyDecklist, boards);
  const result = await player.query(api.tournaments.decklists.getMyDecklist, {
    now: Date.now(),
    tournamentId,
  });
  expect(result?.decklist?.maindeck).toEqual([
    { name: "Island", quantity: 60 },
  ]);

  // Players can still find a submitted list if collection is turned off.
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId,
      decklistRequired: false,
    });
  const mine = await player.query(
    api.tournaments.registrations.getMyRegistration,
    { tournamentId },
  );
  expect(mine?.decklistRevision).toBe(result?.revision);
  expect(mine).not.toHaveProperty("decklistId");
  expect(
    await player.query(api.tournaments.decklists.getMyDecklist, {
      tournamentId,
      now: Date.now(),
    }),
  ).toMatchObject({
    submissionOpen: false,
    decklist: result?.decklist,
  });
});

test("a list surviving cancel → rename → re-register carries no stale name copy", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedOpenTournament(t, 1);

  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      expectedRevision: 0,
      maindeck: [{ name: "Island", quantity: 60 }],
      sideboard: [],
    });
  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.tournaments.registrations.cancelMyRegistration, {
      tournamentId,
    });

  // The player renames their profile, then re-registers: registerSelf reuses
  // the cancelled row (keeping the decklist alive) and rewrites its
  // playerName from the fresh identity.
  const renamed = t.withIdentity({
    ...playerIdentity(1),
    name: "Player One Renamed",
  });
  await renamed.mutation(api.tournaments.registrations.registerSelf, {
    tournamentId,
  });

  const registration = await t.run(
    async (ctx) =>
      await ctx.db.get("tournamentRegistrations", registrationIds[0]),
  );
  expect(registration?.playerName).toBe("Player One Renamed");

  // The surviving decklist row stores no name of its own — the field a
  // stale snapshot used to live in must not reappear.
  const decklistRow = await t.run(
    async (ctx) =>
      await ctx.db
        .query("tournamentDecklists")
        .withIndex("by_registrationId", (q) =>
          q.eq("registrationId", registrationIds[0]),
        )
        .unique(),
  );
  expect(decklistRow).not.toBeNull();
  expect(decklistRow !== null && "playerName" in decklistRow).toBe(false);

  // The organizer deck-check surface still serves the surviving list; any
  // name it displays comes from the roster row, which is fresh by the
  // assertion above, so it can never disagree with the roster.
  const result = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.decklists.getDecklistForRegistration, {
      now: Date.now(),
      registrationId: registrationIds[0],
    });
  expect(result.decklist?.maindeck).toEqual([{ name: "Island", quantity: 60 }]);
  expect(result.submissionOpen).toBe(true);
});

test("getDecklistForRegistration serves organizers and rejects everyone else", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedOpenTournament(t, 2);

  const decklistId = await t
    .withIdentity(playerIdentity(1))
    .mutation(api.tournaments.decklists.submitMyDecklist, {
      tournamentId,
      deckName: "Burn",
      expectedRevision: 0,
      maindeck: [{ name: "Lightning Bolt", quantity: 4 }],
      sideboard: [],
    });

  const result = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.decklists.getDecklistForRegistration, {
      now: Date.now(),
      registrationId: registrationIds[0],
    });
  expect(result.decklist?._id).toBe(decklistId);
  expect(result.decklist?.deckName).toBe("Burn");
  expect(result.submissionOpen).toBe(true);

  // A registration with nothing submitted reads as an open, empty editor.
  const empty = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.decklists.getDecklistForRegistration, {
      now: Date.now(),
      registrationId: registrationIds[1],
    });
  expect(empty).toMatchObject({ decklist: null, submissionOpen: true });

  // Players — including the list's owner — are not tournament staff.
  await expect(
    t
      .withIdentity(playerIdentity(1))
      .query(api.tournaments.decklists.getDecklistForRegistration, {
        now: Date.now(),
        registrationId: registrationIds[0],
      }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    t.query(api.tournaments.decklists.getDecklistForRegistration, {
      now: Date.now(),
      registrationId: registrationIds[0],
    }),
  ).rejects.toThrow("Not authenticated");
});

test("collection alone allows round one with two confirmed players and zero lists", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, 2);
  const organizer = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const roundId = await organizer.mutation(
    api.tournaments.rounds.startTournament,
    { tournamentId },
  );
  await t.run(async (ctx) => {
    expect((await ctx.db.get("tournamentRounds", roundId))?.roundNumber).toBe(
      1,
    );
    expect((await ctx.db.get("tournaments", tournamentId))?.lifecycle).toBe(
      "in_progress",
    );
    expect(await ctx.db.query("tournamentDecklists").take(1)).toEqual([]);
  });
  expect(
    await player.query(api.tournaments.decklists.getMyDecklist, {
      now: Date.now(),
      tournamentId,
    }),
  ).toMatchObject({
    decklist: null,
    submissionOpen: false,
  });
});

const lists = api.tournaments.decklists;
const boards = {
  maindeck: [{ name: "Island", quantity: 60 }],
  sideboard: [],
  expectedRevision: 0,
};

test("the last accepted update is before the cutoff, even after a rewind", async () => {
  const deadline = Date.UTC(2027, 0, 1, 12);
  vi.useFakeTimers({ now: deadline - 60_000, toFake: ["Date"] });
  try {
    const t = createConvexTest();
    const { tournamentId } = await seedOpenTournament(t, 2);
    const organizer = t.withIdentity(organizerIdentity);
    const player = t.withIdentity(playerIdentity(1));
    const setup = api.tournaments.lifecycle.updateTournamentSetup;
    await expect(
      organizer.mutation(setup, { tournamentId, decklistDeadline: NaN }),
    ).rejects.toThrow("valid decklist deadline");
    await organizer.mutation(setup, {
      tournamentId,
      decklistDeadline: deadline,
    });
    // The player controller uses the detail response to enable its cutoff clock.
    const { publicCode } = (await t.run((ctx) =>
      ctx.db.get("tournaments", tournamentId),
    ))!;
    const detail = () =>
      player.query(api.tournaments.lifecycle.getPublicTournament, {
        publicCode,
      });
    expect((await detail())?.tournament.decklistDeadline).toBe(deadline);
    const read = () =>
      player.query(lists.getMyDecklist, { tournamentId, now: Date.now() });
    vi.setSystemTime(deadline - 1);
    expect((await read())?.submissionOpen).toBe(true);
    await player.mutation(lists.submitMyDecklist, { tournamentId, ...boards });
    vi.setSystemTime(deadline);
    expect((await read())?.submissionOpen).toBe(false);
    await expect(
      player.mutation(lists.submitMyDecklist, {
        tournamentId,
        ...boards,
        expectedRevision: 1,
        deckName: "Late",
      }),
    ).rejects.toThrow("closed");
    await expect(
      t
        .withIdentity(playerIdentity(2))
        .mutation(lists.submitMyDecklist, { tournamentId, ...boards }),
    ).rejects.toThrow("closed");
    await organizer.mutation(api.tournaments.rounds.startTournament, {
      tournamentId,
    });
    await expect(
      organizer.mutation(setup, { tournamentId, decklistDeadline: null }),
    ).rejects.toThrow("locked");
    await organizer.mutation(api.tournaments.rounds.rewindLatestRound, {
      tournamentId,
    });
    expect((await read())?.submissionOpen).toBe(false);
    expect((await read())?.decklist?.deckName).toBeUndefined();
    await organizer.mutation(setup, { tournamentId, decklistDeadline: null });
    expect((await detail())?.tournament.decklistDeadline).toBeUndefined();
    expect((await read())?.submissionOpen).toBe(true);
    expect(await decklistAuditEvents(t, tournamentId)).toHaveLength(1);
  } finally {
    vi.useRealTimers();
  }
});

// A Convex transaction serializes concurrent attempts in one of these two
// orders. Exercise both deterministically in addition to the concurrent call.
test.each(["start", "submit", "race"])(
  "last-minute submission ordering: %s",
  async (first) => {
    const t = createConvexTest();
    const { tournamentId, registrationIds } = await seedOpenTournament(t, 2);
    const organizer = t.withIdentity(organizerIdentity);
    const player = t.withIdentity(playerIdentity(1));
    const start = () =>
      organizer.mutation(api.tournaments.rounds.startTournament, {
        tournamentId,
      });
    const submit = () =>
      player.mutation(lists.submitMyDecklist, { tournamentId, ...boards });
    let submitted: Id<"tournamentDecklists"> | undefined;
    if (first === "submit") {
      submitted = await submit();
      await start();
    } else if (first === "start") {
      await start();
      await expect(submit()).rejects.toThrow("closed");
    } else {
      const [started, result] = await Promise.allSettled([start(), submit()]);
      expect(started.status).toBe("fulfilled");
      if (result.status === "fulfilled") submitted = result.value;
      else expect(String(result.reason)).toContain("closed");
    }
    const result = await player.query(lists.getMyDecklist, {
      tournamentId,
      now: Date.now(),
    });
    expect(result?.submissionOpen).toBe(false);
    const roster = await t.run((ctx) =>
      ctx.db.get("tournamentRegistrations", registrationIds[0]),
    );
    expect(result?.decklist?._id).toBe(submitted);
    expect(roster?.decklistId).toBe(submitted);
    expect(await decklistAuditEvents(t, tournamentId)).toHaveLength(
      submitted ? 1 : 0,
    );
  },
);

test("the active queue follows guest admission, paper receipts, reversal and withdrawal", async () => {
  const t = createConvexTest();
  const {
    tournamentId,
    registrationIds: [registrationId],
  } = await seedOpenTournament(t, 1);
  const organizer = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const guest = await organizer.mutation(
    api.tournaments.registrations.addGuest,
    { tournamentId, displayName: "Guest" },
  );
  const queue = () =>
    organizer.query(lists.listMissingDecklists, { tournamentId });
  expect(await queue()).toHaveLength(2);
  await expect(
    organizer.mutation(lists.setDecklistException, {
      registrationId,
      exception: "guest",
      expectedRevision: 0,
    }),
  ).rejects.toThrow("Only a guest");
  await organizer.mutation(lists.setDecklistException, {
    registrationId: guest,
    exception: "guest",
    expectedRevision: 0,
  });
  expect(await queue()).toEqual([{ registrationId, playerName: "Player 1" }]);
  await organizer.mutation(lists.setDecklistException, {
    registrationId,
    exception: "paper",
    expectedRevision: 0,
  });
  expect(await queue()).toEqual([]);
  expect(
    await player.query(lists.getMyDecklist, { tournamentId, now: Date.now() }),
  ).toMatchObject({ exception: "paper", submissionOpen: false });
  await expect(
    player.mutation(lists.submitMyDecklist, { tournamentId, ...boards }),
  ).rejects.toThrow("closed");
  await organizer.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await organizer.mutation(lists.setDecklistException, {
    registrationId,
    exception: null,
    expectedRevision: 1,
  });
  await organizer.mutation(api.tournaments.rounds.rewindLatestRound, {
    tournamentId,
  });
  expect(await queue()).toEqual([{ registrationId, playerName: "Player 1" }]);
  await expect(
    player.mutation(lists.submitMyDecklist, { tournamentId, ...boards }),
  ).rejects.toThrow("changed");
  await player.mutation(api.tournaments.registrations.cancelMyRegistration, {
    tournamentId,
  });
  expect(await queue()).toEqual([]);
  const events = await t.run((ctx) =>
    ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(50),
  );
  expect(
    events.filter((row) => row.event.type === "decklist_exception"),
  ).toMatchObject([
    {
      actorRole: "organizer",
      event: {
        exception: "guest",
        removed: false,
        player: { registrationId: guest },
      },
    },
    {
      actorRole: "organizer",
      event: { exception: "paper", removed: false, player: { registrationId } },
    },
    {
      actorRole: "organizer",
      event: { exception: "paper", removed: true, player: { registrationId } },
    },
  ]);
});

test("authorized corrections survive rewind and stale drafts cannot overwrite them", async () => {
  const t = createConvexTest();
  const {
    tournamentId,
    registrationIds: [registrationId, other],
  } = await seedOpenTournament(t, 2);
  const organizer = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const correction = {
    ...boards,
    registrationId,
    reason: "Wrong basic land",
    expectedRevision: 1,
    maindeck: [{ name: "Forest", quantity: 60 }],
  };
  const id = await player.mutation(lists.submitMyDecklist, {
    tournamentId,
    ...boards,
    deckName: "Old",
    rawText: "60 Island",
  });
  expect(
    await organizer.query(lists.listMissingDecklists, { tournamentId }),
  ).toEqual([{ registrationId: other, playerName: "Player 2" }]);
  await organizer.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await expect(
    organizer.mutation(lists.correctDecklist, {
      ...correction,
      registrationId: other,
    }),
  ).rejects.toThrow("Only submitted");
  await expect(
    organizer.mutation(lists.correctDecklist, { ...correction, reason: "  " }),
  ).rejects.toThrow("correction reason");
  await expect(
    organizer.mutation(lists.setDecklistException, {
      registrationId,
      exception: "paper",
      expectedRevision: 1,
    }),
  ).rejects.toThrow("without a list");
  expect(await organizer.mutation(lists.correctDecklist, correction)).toBe(id);
  await expect(
    organizer.mutation(lists.correctDecklist, correction),
  ).rejects.toThrow("changed");
  await organizer.mutation(api.tournaments.rounds.rewindLatestRound, {
    tournamentId,
  });
  await expect(
    player.mutation(lists.submitMyDecklist, {
      tournamentId,
      ...boards,
      expectedRevision: 1,
    }),
  ).rejects.toThrow("changed");
  const view = await player.query(lists.getMyDecklist, {
    tournamentId,
    now: Date.now(),
  });
  expect(view).toMatchObject({
    submissionOpen: true,
    revision: 2,
    decklist: { _id: id, maindeck: correction.maindeck },
  });
  expect(view?.decklist?.rawText).toBeUndefined();
  expect(view).not.toHaveProperty("original");
  const inspect = () =>
    organizer.query(lists.getDecklistForRegistration, {
      registrationId,
      now: Date.now(),
    });
  const original = (await inspect()).original;
  expect(original).toMatchObject({
    deckName: "Old",
    maindeck: boards.maindeck,
    sideboard: [],
    rawText: "60 Island",
  });
  await organizer.mutation(lists.correctDecklist, {
    ...correction,
    expectedRevision: 2,
    maindeck: [{ name: "Swamp", quantity: 60 }],
  });
  expect((await inspect()).original).toEqual(original);
  await player.mutation(lists.submitMyDecklist, {
    ...boards,
    tournamentId,
    expectedRevision: 3,
  });
  expect((await inspect()).original).toBeNull();
  expect(
    (
      await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", registrationId),
      )
    )?.deckName,
  ).toBeUndefined();
  expect((await decklistAuditEvents(t, tournamentId))[1]).toMatchObject({
    actorRole: "organizer",
    event: { correctionReason: correction.reason, isUpdate: true },
  });
});

test("players and anonymous visitors cannot inspect the queue, excuse entries or correct lists", async () => {
  const t = createConvexTest();
  const {
    tournamentId,
    registrationIds: [registrationId],
  } = await seedOpenTournament(t, 2);
  const player = t.withIdentity(playerIdentity(2));
  for (const caller of [player, t]) {
    const error = caller === t ? "Not authenticated" : "Unauthorized";
    await expect(
      caller.query(lists.listMissingDecklists, { tournamentId }),
    ).rejects.toThrow(error);
    await expect(
      caller.mutation(lists.setDecklistException, {
        registrationId,
        exception: "paper",
        expectedRevision: 0,
      }),
    ).rejects.toThrow(error);
    await expect(
      caller.mutation(lists.correctDecklist, {
        registrationId,
        ...boards,
        reason: "test",
      }),
    ).rejects.toThrow(error);
  }
});

test("inspection and exception access follow active staff membership", async () => {
  const t = createConvexTest();
  const {
    organizationId,
    tournamentId,
    registrationIds: [registrationId],
  } = await seedOpenTournament(t, 2);
  const staff = t.withIdentity(playerIdentity(2));
  const membership = await rawSeed(
    t,
    "Exercise staff revocation without an invitation exchange",
    async (ctx) => {
      const user = await ctx.db
        .query("users")
        .withIndex("by_tokenIdentifier", (q) =>
          q.eq("tokenIdentifier", playerIdentity(2).tokenIdentifier),
        )
        .unique();
      if (!user) throw new Error("Missing staff account");
      return await ctx.db.insert("organizationMemberships", {
        organizationId,
        userId: user._id,
        role: "staff",
        status: "active",
        updatedAt: Date.now(),
      });
    },
  );
  const inspect = () =>
    staff.query(lists.getDecklistForRegistration, {
      registrationId,
      now: Date.now(),
    });
  expect((await inspect()).staffEditable).toBe(true);
  await staff.mutation(lists.setDecklistException, {
    registrationId,
    expectedRevision: 0,
    exception: "paper",
  });
  await t.run((ctx) =>
    ctx.db.patch("organizationMemberships", membership, { status: "inactive" }),
  );
  await expect(inspect()).rejects.toThrow("Unauthorized");
  await expect(
    staff.query(lists.listMissingDecklists, { tournamentId }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    staff.mutation(lists.setDecklistException, {
      registrationId,
      expectedRevision: 1,
      exception: null,
    }),
  ).rejects.toThrow("Unauthorized");
});

test("a cutoff needs collection and whole minutes, and disabling clears it", async () => {
  const t = createConvexTest();
  const {
    tournamentId,
    registrationIds: [registrationId],
  } = await seedOpenTournament(t, 1, false);
  const organizer = t.withIdentity(organizerIdentity);
  const setup = api.tournaments.lifecycle.updateTournamentSetup;
  const deadline = Date.UTC(2027, 0, 1);
  await expect(
    organizer.mutation(setup, { tournamentId, decklistDeadline: deadline }),
  ).rejects.toThrow("Enable decklist collection");
  await expect(
    organizer.mutation(setup, {
      tournamentId,
      decklistRequired: true,
      decklistDeadline: deadline + 1,
    }),
  ).rejects.toThrow("to the minute");
  await organizer.mutation(setup, {
    tournamentId,
    decklistRequired: true,
    decklistDeadline: deadline,
  });
  await expect(
    organizer.mutation(lists.setDecklistException, {
      registrationId,
      expectedRevision: 0,
      exception: null,
    }),
  ).rejects.toThrow("No decklist exception");
  await organizer.mutation(setup, { tournamentId, decklistRequired: false });
  expect(
    (await t.run((ctx) => ctx.db.get("tournaments", tournamentId)))
      ?.decklistDeadline,
  ).toBeUndefined();
  await organizer.mutation(setup, { tournamentId, format: "modern" });
  await organizer.mutation(setup, { tournamentId, decklistRequired: true });
  await organizer.mutation(setup, { tournamentId, decklistRequired: true });
  await organizer.mutation(setup, { tournamentId, decklistRequired: false });
  const events = await t.run((ctx) =>
    ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(20),
  );
  expect(
    events.filter((row) => row.event.type === "decklist_settings_changed"),
  ).toMatchObject([
    { actorRole: "organizer", event: { previous: null, deadline } },
    { actorRole: "organizer", event: { previous: deadline, deadline: null } },
    {
      event: {
        wasEnabled: false,
        enabled: true,
        format: "modern",
        enforced: expect.any(Boolean),
        previous: null,
        deadline: null,
      },
    },
    {
      event: {
        wasEnabled: true,
        enabled: false,
        previous: null,
        deadline: null,
      },
    },
  ]);
  expect(
    await organizer.query(lists.listMissingDecklists, { tournamentId }),
  ).toEqual([]);
});

test("a claimed guest's exception stays visible and staff can reopen submission", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, 0);
  const organizer = t.withIdentity(organizerIdentity);
  const identity = playerIdentity(1);
  const registrationId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email: identity.email },
  );
  await organizer.mutation(lists.setDecklistException, {
    registrationId,
    exception: "guest",
    expectedRevision: 0,
  });
  const player = t.withIdentity(identity);
  await player.mutation(api.users.upsertMe, {});
  expect(
    await organizer.query(lists.getDecklistForRegistration, {
      registrationId,
      now: Date.now(),
    }),
  ).toMatchObject({ isGuest: false, exception: "guest", staffEditable: true });
  expect(
    await player.query(lists.getMyDecklist, { tournamentId, now: Date.now() }),
  ).toMatchObject({ exception: "guest", submissionOpen: false });
  await organizer.mutation(lists.setDecklistException, {
    registrationId,
    exception: null,
    expectedRevision: 1,
  });
  await player.mutation(lists.submitMyDecklist, {
    ...boards,
    tournamentId,
    expectedRevision: 2,
  });
});

test("test tournament deletion drains multiple pages of lists and corrected originals", async () => {
  vi.useFakeTimers();
  try {
    const t = createConvexTest();
    const { tournamentId, registrationIds } = await seedOpenTournament(
      t,
      9,
      true,
      true,
    );
    const organizer = t.withIdentity(organizerIdentity);
    for (const [index, registrationId] of registrationIds.entries()) {
      await t
        .withIdentity(playerIdentity(index + 1))
        .mutation(lists.submitMyDecklist, { ...boards, tournamentId });
      await organizer.mutation(lists.correctDecklist, {
        ...boards,
        registrationId,
        expectedRevision: 1,
        reason: "Typo",
        deckName: "Revised",
      });
    }
    await organizer.mutation(api.tournaments.lifecycle.deleteTournament, {
      tournamentId,
    });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    await t.run(async (ctx) => {
      expect(await ctx.db.get("tournaments", tournamentId)).toBeNull();
      for (const table of [
        "tournamentDecklists",
        "tournamentDecklistOriginals",
      ] as const) {
        expect(
          await ctx.db
            .query(table)
            .withIndex("by_tournamentId", (q) =>
              q.eq("tournamentId", tournamentId),
            )
            .take(1),
        ).toEqual([]);
      }
    });
  } finally {
    vi.useRealTimers();
  }
});
