import type { FunctionReturnType } from "convex/server";
import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import {
  insertLinkedParticipant,
  organizerIdentity,
  rawSeed,
  seedOrganizer,
  specPublicCode,
  patchTournament,
  seedSeatsTaken,
} from "./specHelpers";
import { syncTicketWindow } from "./model/ticketTypes";
import { createConvexTest } from "./specHelpers.runtime";
import { setDetailsMarkdown } from "./model/eventDetails";

const paginationOpts = { cursor: null, numItems: 25 };
const upcoming = { today: 1, paginationOpts };
async function fixture() {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const base = {
    organizationId,
    createdBy: userId,
    visibility: "public",
    isTestEvent: false,
    playerCapacity: 32,
    updatedAt: 1,
  } as const;
  const tournament = {
    ...base,
    lifecycle: "upcoming",
    registration: "open",
    seed: 1,
    format: "standard",
    timeZone: "UTC",
    autoPublishPairings: false,
    decklistRequired: false,
    enforceDecklistLegality: true,
    registrationRequiresApproval: false,
  } as const;
  const convention = {
    ...base,
    lifecycle: "registration" as const,
    timeZone: "UTC",
    badgeRequiredForChildEvents: false,
    availableTicketWindows: [],
    endDate: 500,
  };
  return {
    t,
    organizer: t.withIdentity(organizerIdentity),
    userId,
    organizationId,
    tournament,
    convention,
  };
}

test("the 101st public event is discoverable by date and format", async () => {
  const { t, tournament, convention } = await fixture();
  await rawSeed(
    t,
    "Dense schedule beyond the old public cutoff",
    async (ctx) => {
      for (let i = 1; i <= 151; i++) {
        const event = {
          name: "Event " + i,
          startDate: i,
          publicCode: specPublicCode(i),
        };
        await ctx.db.insert("tournaments", {
          ...tournament,
          ...event,
          format: i === 101 ? "modern" : i === 151 ? "draft" : "standard",
        });
        await ctx.db.insert("conventions", { ...convention, ...event });
      }
    },
  );
  const dates = { ...upcoming, from: 101, to: 101 };
  for (const result of [
    await t.query(api.tournaments.lifecycle.listPublic, dates),
    await t.query(api.tournaments.lifecycle.listPublic, {
      ...upcoming,
      formats: ["modern"],
    }),
    await t.query(api.conventions.lifecycle.listPublic, dates),
  ]) {
    expect(result.page.map((row) => row.name)).toEqual(["Event 101"]);
    expect(result.page[0]).not.toHaveProperty("createdBy");
  }
  let cursor: string | null = null;
  const matches: string[] = [];
  do {
    const result: FunctionReturnType<
      typeof api.tournaments.lifecycle.listPublic
    > = await t.query(api.tournaments.lifecycle.listPublic, {
      ...upcoming,
      formats: ["modern", "draft"],
      q: "EVENT 151",
      paginationOpts: { ...paginationOpts, cursor },
    });
    matches.push(...result.page.map((row) => row.name));
    cursor = result.isDone ? null : result.continueCursor;
  } while (cursor);
  expect(matches).toEqual(["Event 151"]);
});

test("a running entry remains reachable behind more than 200 newer completions", async () => {
  const { t, organizer, userId, tournament } = await fixture();
  const tournamentIds = await rawSeed(
    t,
    "Long player history with a late-running event",
    async (ctx) => {
      const participantId = await insertLinkedParticipant(ctx, userId);
      const ids = [];
      for (let i = 0; i <= 211; i++) {
        const tournamentId = await ctx.db.insert("tournaments", {
          ...tournament,
          name: "Event " + i,
          publicCode: specPublicCode(i),
          startDate: i,
          lifecycle: i === 0 || i === 211 ? "in_progress" : "completed",
        });
        ids.push(tournamentId);
        await ctx.db.insert("tournamentRegistrations", {
          participantId,
          tournamentId,
          tournamentStartDate: i,
          entryStatus: "confirmed",
          participationStatus: "eliminated",
          createdAt: i,
          updatedAt: i,
          tiebreakRandom: i,
        });
      }
      return ids;
    },
  );
  const mine = await organizer.query(
    api.tournaments.registrations.listMyTournaments,
    { paginationOpts },
  );
  expect(mine.page.map((row) => row.tournament.name)).toEqual(["Event 0"]);
  expect(mine.isDone).toBe(false);
  // The other running event is behind the same 210 entries in ascending
  // order. Once archival drains them, both appear on the first page.
  for (const tournamentId of tournamentIds.slice(1, -1)) {
    await t.mutation(internal.tournaments.lifecycle.archiveEntries, {
      tournamentId,
    });
  }
  const after = await organizer.query(
    api.tournaments.registrations.listMyTournaments,
    { paginationOpts },
  );
  expect(after.page.map((row) => row.tournament.name)).toEqual([
    "Event 0",
    "Event 211",
  ]);
  expect(after.isDone).toBe(true);
});

test("a schedule holds the day's events until they start, and conventions until they end", async () => {
  const { t, tournament, convention } = await fixture();
  await rawSeed(
    t,
    "Exercise every publication state, and sales the client judges by its clock",
    async (ctx) => {
      for (const [index, name] of [
        "Door",
        "Future",
        "Expired",
        "Sold out",
        "Full",
        "Hidden",
        "Unlisted",
        "Draft",
        "Cancelled",
        "Ended",
      ].entries()) {
        const event = {
          name,
          publicCode: specPublicCode(index),
          startDate: name === "Future" ? 300 : 100,
          visibility:
            name === "Hidden"
              ? ("private" as const)
              : name === "Unlisted"
                ? ("unlisted" as const)
                : ("public" as const),
          ...(name === "Draft"
            ? { lifecycle: "setup" as const }
            : name === "Cancelled"
              ? { lifecycle: "cancelled" as const }
              : name === "Ended" && { lifecycle: "completed" as const }),
        };
        const conventionId = await ctx.db.insert("conventions", {
          ...convention,
          ...event,
        });
        const ticketTypeId = await ctx.db.insert("conventionTicketTypes", {
          conventionId,
          name: "Pass",
          priceCents: 0,
          sortOrder: 1,
          capacity: 1,
          saleStartDate: name === "Future" ? 201 : 100,
          saleEndDate: name === "Expired" ? 199 : undefined,
          updatedAt: 1,
        });
        if (name === "Full")
          await seedSeatsTaken(
            ctx,
            { _id: conventionId, playerCapacity: 32 },
            32,
          );
        if (name === "Sold out")
          await seedSeatsTaken(ctx, { _id: ticketTypeId, capacity: 1 }, 1);
        await syncTicketWindow(ctx, conventionId, ticketTypeId);
        if (name === "Sold out" || name === "Expired") continue;
        await ctx.db.insert("tournaments", { ...tournament, ...event });
        if (name === "Hidden")
          await ctx.db.insert("tournaments", {
            ...tournament,
            conventionId,
            name: "Standalone",
            publicCode: specPublicCode(1000),
            startDate: 100,
          });
      }
    },
  );
  const names = async (today: number) =>
    (
      await t.query(api.tournaments.lifecycle.listPublic, {
        ...upcoming,
        today,
      })
    ).page.map((row) => row.name);
  // A full event stays for its waitlist. Each leaves after its own day.
  const tournaments = await t.query(api.tournaments.lifecycle.listPublic, {
    ...upcoming,
    today: 100,
  });
  expect(tournaments.page.map((row) => row.name)).toEqual([
    "Door",
    "Full",
    "Standalone",
    "Future",
  ]);
  expect(tournaments.page[2].conventionId).toBeUndefined();
  expect(await names(101)).toEqual(["Future"]);
  const parent = await t.query(api.conventions.lifecycle.getPublicConvention, {
    publicCode: specPublicCode(0),
  });
  expect(parent?.convention.name).toBe("Door");
  expect(parent?.convention).not.toHaveProperty("availableTicketWindows");
  const conventions = async (today: number, dates = {}) =>
    (
      await t.query(api.conventions.lifecycle.listPublic, {
        ...upcoming,
        ...dates,
        today,
      })
    ).page.map(({ name, sales }) => [name, sales]);
  const all = [
    ["Door", [{ opensAt: 100, closesAt: 500 }]],
    ["Future", [{ opensAt: 201, closesAt: 500 }]],
    ["Expired", [{ opensAt: 100, closesAt: 199 }]],
    ["Sold out", []],
    ["Full", [{ opensAt: 100, closesAt: 500 }]],
  ];
  expect(await conventions(500)).toEqual(all);
  expect(await conventions(501)).toEqual([]);
  // Dates describe the start, before today or after it.
  expect(await conventions(200, { to: 299 })).toEqual(
    all.filter(([name]) => name !== "Future"),
  );
  expect(await conventions(200, { from: 200 })).toEqual([all[1]]);
});

test("a schedule leaves out invite-only events and says how a new entry would join", async () => {
  const { t, tournament, convention } = await fixture();
  await rawSeed(t, "Waitlists with seats confirmed or offered", async (ctx) => {
    for (const [index, { taken, openOffers, ...event }] of [
      { name: "Open", automaticWaitlist: true, openOffers: 1 },
      { name: "Offered", automaticWaitlist: true, openOffers: 2 },
      { name: "No waitlist", taken: 32 },
      { name: "Invited", inviteOnly: true },
      // Closed registration doesn't take an event off the list.
      {
        name: "Closed",
        registration: "closed" as const,
        registrationOpensAt: 90,
      },
    ].entries()) {
      const id = await ctx.db.insert("tournaments", {
        ...tournament,
        ...event,
        publicCode: specPublicCode(index),
        startDate: 100 + index,
      });
      await patchTournament(ctx, id, {
        confirmedRegistrationCount: taken ?? 30,
        openOffers,
      });
    }
    await ctx.db.insert("conventions", {
      ...convention,
      name: "By approval",
      publicCode: specPublicCode(100),
      startDate: 100,
      registrationRequiresApproval: true,
    });
  });
  const conventions = await t.query(
    api.conventions.lifecycle.listPublic,
    upcoming,
  );
  expect(conventions.page).toMatchObject([
    { name: "By approval", registrationRequiresApproval: true },
  ]);
  const { page } = await t.query(
    api.tournaments.lifecycle.listPublic,
    upcoming,
  );
  expect(
    page.map((row) => [row.name, row.automaticWaitlist, row.queueBusy]),
  ).toEqual([
    ["Open", true, false],
    ["Offered", true, true],
    ["No waitlist", undefined, false],
    ["Closed", undefined, false],
  ]);
  expect(page[3]).toMatchObject({
    registration: "closed",
    registrationOpensAt: 90,
  });
});

test("convention history pages past 200, with membership and lifecycle enforced", async () => {
  const { t, organizer, organizationId, convention } = await fixture();
  await rawSeed(
    t,
    "Dense convention history at identical dates",
    async (ctx) => {
      for (let i = 1; i <= 211; i++)
        await ctx.db.insert("conventions", {
          ...convention,
          name: "Con " + i,
          startDate: 100,
          publicCode: specPublicCode(i),
          lifecycle: i === 1 ? "registration" : "completed",
        });
    },
  );
  const query = api.conventions.lifecycle.listForOrganization;
  await expect(
    t.query(query, { organizationId, paginationOpts }),
  ).rejects.toThrow();
  const live = await organizer.query(query, {
    organizationId,
    paginationOpts,
    lifecycle: "registration",
  });
  expect(live.page.map((row) => row.name)).toEqual(["Con 1"]);
  let cursor: string | null = null;
  const names: string[] = [];
  do {
    const result: FunctionReturnType<typeof query> = await organizer.query(
      query,
      { organizationId, paginationOpts: { ...paginationOpts, cursor } },
    );
    names.push(...result.page.map((row) => row.name));
    cursor = result.isDone ? null : result.continueCursor;
  } while (cursor);
  expect(names).toEqual(
    Array.from({ length: 211 }, (_, i) => "Con " + (211 - i)),
  );
});

test("cancellation drains multiple batches of registration history without waiting to hide it", async () => {
  vi.useFakeTimers();
  try {
    const { t, organizer, userId, tournament } = await fixture();
    const tournamentId = await rawSeed(
      t,
      "More entries than one archive batch",
      async (ctx) => {
        const id = await ctx.db.insert("tournaments", {
          ...tournament,
          name: "Event",
          publicCode: specPublicCode(1),
          startDate: 100,
        });
        for (let i = 0; i < 257; i++) {
          const participantId =
            i === 0
              ? await insertLinkedParticipant(ctx, userId)
              : await ctx.db.insert("participants", { updatedAt: 1 });
          await ctx.db.insert("tournamentRegistrations", {
            participantId,
            tournamentId: id,
            tournamentStartDate: 100,
            entryStatus: "waitlisted",
            createdAt: i,
            updatedAt: i,
            tiebreakRandom: i,
          });
        }
        return id;
      },
    );
    const query = api.tournaments.registrations.listMyTournaments;
    const mine = await organizer.query(query, {
      paginationOpts,
      formats: ["standard"],
      lifecycles: ["upcoming"],
      from: 100,
      to: 100,
      q: "EVENT",
    });
    expect(mine.page[0].registration.entryStatus).toBe("waitlisted");
    expect(mine.page[0].registration).not.toHaveProperty("participantId");
    expect(
      (await organizer.query(query, { paginationOpts, formats: ["draft"] }))
        .page,
    ).toEqual([]);
    await organizer.mutation(api.tournaments.lifecycle.cancelTournament, {
      tournamentId,
    });
    expect((await organizer.query(query, { paginationOpts })).page).toEqual([]);
    await t.finishAllScheduledFunctions(vi.runAllTimers);
    const remaining = await t.run((ctx) =>
      ctx.db
        .query("tournamentRegistrations")
        .withIndex("by_tournamentId_and_tournamentEnded", (q) =>
          q.eq("tournamentId", tournamentId).eq("tournamentEnded", undefined),
        )
        .first(),
    );
    expect(remaining).toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test("discovery rejects oversized pages", async () => {
  const { t } = await fixture();
  await expect(
    t.query(api.tournaments.lifecycle.listPublic, {
      ...upcoming,
      paginationOpts: { cursor: null, numItems: 10000 },
    }),
  ).rejects.toThrow("Page size");
});

test("a full page of open conventions fits the transaction budget even with large ticket descriptions", async () => {
  const t = createConvexTest(true);
  const { organizationId, userId } = await seedOrganizer(t);
  for (let i = 0; i < 25; i++) {
    await rawSeed(
      t,
      "Maximal ticket catalog with 12 KiB descriptions",
      async (ctx) => {
        const conventionId = await ctx.db.insert("conventions", {
          timeZone: "UTC",
          organizationId,
          createdBy: userId,
          visibility: "public",
          lifecycle: "registration",
          isTestEvent: false,
          playerCapacity: 100,
          updatedAt: 1,
          name: "Con " + i,
          startDate: 1,
          endDate: 500,
          availableTicketWindows: [],
          badgeRequiredForChildEvents: false,
          publicCode: specPublicCode(i),
        });
        const availableTicketWindows = [];
        for (let j = 0; j < 64; j++) {
          const ticketTypeId = await ctx.db.insert("conventionTicketTypes", {
            conventionId,
            name: "Pass " + j,
            sortOrder: j,
            priceCents: 0,
            description: "x".repeat(12 * 1024),
            updatedAt: 1,
          });
          availableTicketWindows.push({ ticketTypeId });
        }
        await ctx.db.patch("conventions", conventionId, {
          availableTicketWindows,
        });
      },
    );
  }
  const result = await t.query(api.conventions.lifecycle.listPublic, {
    today: 200,
    paginationOpts: { cursor: null, numItems: 25 },
  });
  expect(result.page).toHaveLength(25);
});

test("player date searches follow a reschedule before the last batch of registrations syncs", async () => {
  vi.useFakeTimers();
  try {
    const t = createConvexTest(true);
    const { organizationId, userId } = await seedOrganizer(t);
    const organizer = t.withIdentity(organizerIdentity);
    const tournamentId = await rawSeed(
      t,
      "One more registration than the first date sync transaction",
      async (ctx) => {
        const id = await ctx.db.insert("tournaments", {
          organizationId,
          createdBy: userId,
          visibility: "public",
          lifecycle: "upcoming",
          registration: "open",
          isTestEvent: false,
          playerCapacity: 1024,
          updatedAt: 1,
          name: "Rescheduled event",
          startDate: 1,
          publicCode: specPublicCode(1),
          format: "standard",
          seed: 1,
          decklistRequired: false,
          enforceDecklistLegality: true,
          timeZone: "UTC",
          autoPublishPairings: false,
          registrationRequiresApproval: true,
        });
        for (let i = 0; i <= 512; i++) {
          const participantId =
            i === 512
              ? await insertLinkedParticipant(ctx, userId)
              : await ctx.db.insert("participants", { updatedAt: 1 });
          await ctx.db.insert("tournamentRegistrations", {
            participantId,
            tournamentId: id,
            tournamentStartDate: 1,
            entryStatus: "pending",
            createdAt: i,
            updatedAt: i,
            tiebreakRandom: i,
          });
        }
        return id;
      },
    );
    await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
      tournamentId,
      startDate: 200,
    });
    const args = { paginationOpts: { cursor: null, numItems: 25 } };
    const query = api.tournaments.registrations.listMyTournaments;
    expect(
      (await organizer.query(query, { ...args, from: 200, to: 200 })).page.map(
        (row) => row.tournament._id,
      ),
    ).toEqual([tournamentId]);
    expect((await organizer.query(query, { ...args, to: 199 })).page).toEqual(
      [],
    );
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  } finally {
    vi.useRealTimers();
  }
});

test("listed badge sales follow ticket creation, edits, sellout, release and deletion", async () => {
  const { t, organizer, organizationId } = await fixture();
  const now = Date.now();
  const conventionId = await organizer.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Window test",
      startDate: now + 60000,
      endDate: now + 120000,
      playerCapacity: 10,
    },
  );
  await organizer.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  const sales = async () =>
    (
      await t.query(api.conventions.lifecycle.listPublic, {
        today: now,
        paginationOpts,
      })
    ).page.flatMap((row) => row.sales.map(({ opensAt }) => opensAt));
  const [pass] = await organizer.query(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now },
  );
  expect(await sales()).toEqual([undefined]);
  await organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
    ticketTypeId: pass._id,
    name: "Later",
    priceCents: 0,
    saleStartDate: now + 30000,
  });
  expect(await sales()).toEqual([now + 30000]);
  const create = () =>
    organizer.mutation(api.conventions.ticketTypes.createTicketType, {
      conventionId,
      name: "One seat",
      priceCents: 0,
      capacity: 1,
    });
  const ticketTypeId = await create();
  expect(await sales()).toEqual([now + 30000, undefined]);
  await organizer.mutation(api.conventions.ticketTypes.deleteTicketType, {
    ticketTypeId,
  });
  expect(await sales()).toEqual([now + 30000]);
  const replacement = await create();
  await organizer.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: replacement },
  );
  expect(await sales()).toEqual([now + 30000]);
  await organizer.mutation(api.conventions.registrations.cancelMyBadge, {
    conventionId,
  });
  expect(await sales()).toEqual([now + 30000, undefined]);
});

test("a full page of public children fits the read budget with maximum-size parents", async () => {
  const t = createConvexTest(true);
  const { organizationId, userId } = await seedOrganizer(t);
  const name = "界".repeat(200);
  const detailsMarkdown = "界".repeat(20000);
  const base = {
    organizationId,
    createdBy: userId,
    visibility: "public",
    isTestEvent: false,
    playerCapacity: 32,
    updatedAt: 1,
    name,
    startDate: 1,
  } as const;
  for (let i = 0; i < 25; i++) {
    await rawSeed(t, "One maximum-size parent per tournament", async (ctx) => {
      const publicCode = specPublicCode(i);
      const conventionId = await ctx.db.insert("conventions", {
        timeZone: "UTC",
        ...base,
        lifecycle: "registration",
        publicCode,
        endDate: 500,
        availableTicketWindows: [],
        badgeRequiredForChildEvents: false,
      });
      const tournamentId = await ctx.db.insert("tournaments", {
        ...base,
        lifecycle: "upcoming",
        registration: "open",
        publicCode,
        conventionId,
        format: "standard",
        seed: 1,
        timeZone: "UTC",
        autoPublishPairings: false,
        decklistRequired: false,
        enforceDecklistLegality: true,
        registrationRequiresApproval: false,
      });
      for (const id of [conventionId, tournamentId])
        await setDetailsMarkdown(ctx, id, detailsMarkdown);
    });
  }
  const result = await t.query(api.tournaments.lifecycle.listPublic, {
    today: 1,
    paginationOpts: { cursor: null, numItems: 25 },
  });
  expect(result.page).toHaveLength(25);
  expect(result.page.every((event) => event.conventionId)).toBe(true);
});

test("event and organization create and edit paths bound discovery names", async () => {
  const { organizer, organizationId } = await fixture();
  const args = {
    organizationId,
    name: "界".repeat(200),
    playerCapacity: 10,
    startDate: 100,
  };
  const tooLong = "界".repeat(201);
  const tournaments = api.tournaments.lifecycle;
  const conventions = api.conventions.lifecycle;
  await expect(
    organizer.mutation(api.organizations.createOrganizerOrganization, {
      name: tooLong,
    }),
  ).rejects.toThrow(/at most 200/);
  await expect(
    organizer.mutation(api.organizations.updateProfile, {
      organizationId,
      name: tooLong,
    }),
  ).rejects.toThrow(/at most 200/);
  await expect(
    organizer.mutation(tournaments.createTournament, {
      ...args,
      format: "standard",
      name: tooLong,
    }),
  ).rejects.toThrow(/at most 200/);
  await expect(
    organizer.mutation(conventions.createConvention, {
      ...args,
      endDate: 200,
      name: tooLong,
    }),
  ).rejects.toThrow(/at most 200/);
  const tournamentId = await organizer.mutation(tournaments.createTournament, {
    ...args,
    format: "standard",
  });
  const conventionId = await organizer.mutation(conventions.createConvention, {
    ...args,
    endDate: 200,
  });
  await expect(
    organizer.mutation(tournaments.updateTournamentSetup, {
      tournamentId,
      name: tooLong,
    }),
  ).rejects.toThrow(/at most 200/);
  await expect(
    organizer.mutation(conventions.updateConventionSetup, {
      conventionId,
      name: tooLong,
    }),
  ).rejects.toThrow(/at most 200/);
});

test("impossible date ranges and overlong name searches terminate without walking pages", async () => {
  const { t } = await fixture();
  expect(
    await t.query(api.tournaments.lifecycle.listPublic, { ...upcoming, to: 0 }),
  ).toEqual({ page: [], continueCursor: "", isDone: true });
  for (const args of [
    { ...upcoming, from: 20, to: 10 },
    { ...upcoming, q: "x".repeat(401) },
  ]) {
    for (const result of [
      await t.query(api.tournaments.lifecycle.listPublic, args),
      await t.query(api.conventions.lifecycle.listPublic, args),
    ]) {
      expect(result).toEqual({ page: [], continueCursor: "", isDone: true });
    }
  }
});

const hall = {
  name: "City Hall",
  street: "4 Elm St",
  city: "New York",
  region: "NY",
  postalCode: "10001",
  country: "US",
};
const eastern = "America/New_York";

test("an organization reuses a venue on independent and convention events without changing history", async () => {
  const { t, organizationId, organizer } = await fixture();
  const basics = {
    name: "Spring Cup",
    playerCapacity: 12,
    startDate: Date.parse("2027-03-14T14:30Z"),
  };
  const tournaments = api.tournaments.lifecycle;
  const conventions = api.conventions.lifecycle;
  const independent = await organizer.mutation(
    tournaments.createTournamentWithPhases,
    {
      ...basics,
      organizationId,
      venue: { ...hall, city: " New   York " },
      timeZone: eastern,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const directory = { organizationId, paginationOpts };
  const {
    page: [saved],
  } = await organizer.query(api.venues.list, directory);
  expect(saved?.address).toEqual(hall);
  const venue = saved!._id;
  await expect(t.query(api.venues.list, directory)).rejects.toThrow();
  const conventionId = await organizer.mutation(conventions.createConvention, {
    ...basics,
    organizationId,
    venue,
    endDate: basics.startDate + 86400000,
  });
  const createChild = api.conventions.events.createTournamentForConvention;
  const childArgs = {
    ...basics,
    conventionId,
    format: "draft",
    phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
  } as const;
  const child = await organizer.mutation(createChild, {
    ...childArgs,
    phases: [...childArgs.phases],
  });
  const away = await organizer.mutation(createChild, {
    ...childArgs,
    phases: [...childArgs.phases],
    venue: null,
  });
  expect((await organizer.query(api.venues.list, directory)).page).toHaveLength(
    1,
  );
  const get = async (tournamentId: typeof child) =>
    (await organizer.query(tournaments.getTournamentSetup, { tournamentId }))
      .tournament;
  expect(await get(away)).toMatchObject({ timeZone: eastern });
  expect((await get(away)).venue).toBeUndefined();
  await organizer.mutation(conventions.publishConvention, { conventionId });
  const search = { ...upcoming, city: " NEW  YORK " };
  const listed = await t.query(conventions.listPublic, search);
  expect(listed.page[0]).toMatchObject({ venue: hall, timeZone: eastern });
  expect(listed.page[0]).not.toHaveProperty("venueId");
  await organizer.mutation(conventions.updateConventionSetup, {
    conventionId,
    venue: { ...hall, city: "Albany" },
  });
  expect((await t.query(conventions.listPublic, search)).page).toEqual([]);
  for (const tournamentId of [child, independent]) {
    const event = await get(tournamentId);
    expect(event).toMatchObject({
      venueId: venue,
      timeZone: eastern,
      venue: hall,
    });
    await organizer.mutation(tournaments.publishTournament, { tournamentId });
    const publicEvent = await t.query(tournaments.getPublicTournament, {
      publicCode: event.publicCode,
    });
    expect(publicEvent?.tournament).toMatchObject({
      venue: hall,
      timeZone: eastern,
    });
    expect(publicEvent?.tournament).not.toHaveProperty("venueId");
  }
  await organizer.mutation(tournaments.updateTournamentSetup, {
    tournamentId: independent,
    venue: null,
  });
  expect(
    (await t.query(tournaments.listPublic, search)).page.map((row) => row._id),
  ).toEqual([child]);
  expect((await get(independent)).timeZone).toBe(eastern);
});

test("venue selection checks organization, zone and address before saving", async () => {
  const { t, organizationId, organizer } = await fixture();
  const x = api.tournaments.lifecycle;
  const args = {
    organizationId,
    playerCapacity: 8,
    name: "Cup",
    format: "modern",
    startDate: 100,
    venue: hall,
    timeZone: eastern,
  } as const;
  await expect(
    organizer.mutation(x.createTournament, {
      ...args,
      venue: { ...hall, city: "  " },
    }),
  ).rejects.toThrow(/city/);
  await expect(
    organizer.mutation(x.createTournament, {
      ...args,
      timeZone: "Invalid/Zone",
    }),
  ).rejects.toThrow(/IANA/);
  const tournamentId = await organizer.mutation(x.createTournament, args);
  const { page } = await organizer.query(api.venues.list, {
    organizationId,
    paginationOpts,
  });
  expect(page).toHaveLength(1);
  const other = await organizer.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Other Org" },
  );
  await expect(
    organizer.mutation(x.createTournament, {
      ...args,
      organizationId: other.organizationId,
      venue: page[0]!._id,
    }),
  ).rejects.toThrow(/unavailable/);
  await expect(
    organizer.mutation(x.updateTournamentSetup, {
      tournamentId,
      timeZone: "UTC",
    }),
  ).rejects.toThrow(/clear/);
  await expect(
    organizer.mutation(x.updateTournamentSetup, {
      tournamentId,
      venue: page[0]!._id,
      timeZone: "UTC",
    }),
  ).rejects.toThrow(/selected venue/);
  await rawSeed(t, "Closed tournament with an immutable venue", (ctx) =>
    ctx.db.patch("tournaments", tournamentId, { lifecycle: "completed" }),
  );
  await expect(
    organizer.mutation(x.updateTournamentSetup, { tournamentId, venue: null }),
  ).rejects.toThrow();
});

test("city, format and dates combine past empty windows without exposing hidden matches", async () => {
  const { t, organizer, organizationId, tournament } = await fixture();
  await rawSeed(t, "Mixed city and format windows", async (ctx) => {
    for (let i = 0; i < 100; i++) {
      const city = i === 75 ? "Chicago" : "New York";
      await ctx.db.insert("tournaments", {
        ...tournament,
        name: "Cup " + i,
        publicCode: specPublicCode(i),
        startDate: i,
        cityKey: city.toLowerCase(),
        venue: { ...hall, city },
        format: i % 25 === 0 ? "modern" : "draft",
        visibility: i === 25 ? "unlisted" : "public",
      });
    }
  });
  const search = {
    city: " new  YORK ",
    from: 10,
    to: 80,
    formats: ["legacy", "modern"] as ("legacy" | "modern")[],
  };
  for (const managed of [false, true]) {
    let cursor: string | null = null;
    const names: string[] = [];
    let pages = 0;
    do {
      const options: typeof search & {
        paginationOpts: { cursor: string | null; numItems: number };
      } = { ...search, paginationOpts: { cursor, numItems: 8 } };
      const result: FunctionReturnType<
        typeof api.tournaments.lifecycle.listForOrganization
      > = managed
        ? await organizer.query(api.tournaments.lifecycle.listForOrganization, {
            ...options,
            organizationId,
            lifecycle: "upcoming",
          })
        : await t.query(api.tournaments.lifecycle.listPublic, {
            ...upcoming,
            ...options,
          });
      names.push(...result.page.map((row) => row.name));
      cursor = result.isDone ? null : result.continueCursor;
      pages++;
    } while (cursor);
    expect(pages).toBeGreaterThan(3);
    expect(names).toEqual(managed ? ["Cup 50", "Cup 25"] : ["Cup 50"]);
  }
});

test("city searches include active door sales and respect organization lifecycle filters", async () => {
  const { t, organizer, organizationId } = await fixture();
  const conventions = api.conventions.lifecycle;
  const args = {
    organizationId,
    playerCapacity: 8,
    name: "Weekend",
    startDate: 100,
    endDate: 300,
    venue: hall,
    timeZone: eastern,
  };
  const conventionId = await organizer.mutation(
    conventions.createConvention,
    args,
  );
  const draft = await organizer.mutation(conventions.createConvention, {
    ...args,
    startDate: 110,
  });
  const elsewhere = await organizer.mutation(conventions.createConvention, {
    ...args,
    venue: { ...hall, city: "Rye" },
  });
  for (const id of [conventionId, elsewhere])
    await organizer.mutation(conventions.publishConvention, {
      conventionId: id,
    });
  const query = { city: "NEW york", from: 100, to: 110, paginationOpts };
  const open = { ...query, today: 200 };
  expect(
    (await t.query(conventions.listPublic, open)).page.map((row) => row._id),
  ).toEqual([conventionId]);
  expect(
    (await t.query(conventions.listPublic, { ...open, today: 301 })).page,
  ).toEqual([]);
  expect(
    (
      await organizer.query(conventions.listForOrganization, {
        ...query,
        organizationId,
      })
    ).page.map((row) => row._id),
  ).toEqual([draft, conventionId]);
  expect(
    (
      await organizer.query(conventions.listForOrganization, {
        ...query,
        organizationId,
        lifecycle: "setup",
      })
    ).page.map((row) => row._id),
  ).toEqual([draft]);
});
