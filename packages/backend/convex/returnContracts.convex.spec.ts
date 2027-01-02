/// <reference types="vite/client" />
import { expect, test, vi } from "vitest";
import * as profileImage from "@paper-pairings/shared/organization-profile-image";
import { api } from "./_generated/api";
import * as views from "./model/views";
import {
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedOrganizer,
  seedTournamentWithPlayers,
  storeEmailName,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Apply the private-field check to every query by default. Only these
// organizer reads may expose operational fields, including nested fields
// and optional properties absent from fixtures.
const managedReads = new Set([
  "./series.ts:forTournament",
  "./tournaments/registrationFields.ts:mine",
  "./tournaments/registrationFields.ts:shared",
  "./venues.ts:list",
  "./conventions/auditLog.ts:listAuditEvents",
  "./conventions/events.ts:listAttachableTournaments",
  "./conventions/events.ts:listChildEvents",
  "./conventions/lifecycle.ts:getManagedConvention",
  "./conventions/registrations.ts:listBadgePage",
  "./conventions/registrations.ts:searchBadges",
  "./organizations.ts:getById",
  "./organizations.ts:listInvitations",
  "./organizations.ts:listMembers",
  "./organizations.ts:listMine",
  "./personalInvitations.ts:list",
  "./tournaments/auditLog.ts:listAuditEvents",
  "./tournaments/entrantImport.ts:preview",
  "./tournaments/lifecycle.ts:getManagedTournament",
  "./tournaments/lifecycle.ts:getTournamentSetup",
  "./tournaments/registrations.ts:getAttendance",
  "./tournaments/registrations.ts:getRegistrationDetail",
  "./tournaments/registrations.ts:listRegistrationPage",
  "./tournaments/registrations.ts:searchRegistrations",
  "./tournaments/rounds.ts:getPairingsBoard",
  "./tournaments/rounds.ts:listRoundStandings",
]);
const privateFields = new Set([
  "intakeChecked",
  "staffFilingToken",
  "publisherId",
  "eligible",
  "venueId",
  "cityKey",
  "attendance",
  "attendanceRevision",
  "favorite",
  "favoriteMembershipId",
  "fixedTable",
  "canSetFixedTable",
  "attendanceAtStart",
  "awaitingCheckIn",
  "checkInEnabled",
  "checkInLocked",
  "organizationId",
  "actorUserId",
  "displayName",
  "claimWalkAt",
  "infraction",
  "ruling",
  "remedy",
  "invitedBy",
  "opponentIds",
  "sortKey",
  "tokenIdentifier",
  "contactEmail",
  "csvEmailKey",
  "claimedGuestSeat",
  "organizerLabel",
  "organizerSettledFeeCents",
  "seed",
  "tiebreakRandom",
  "participationCounts",
  "createdBy",
  "participantId",
  "userId",
  "reviewStatus",
  "reviewRequest",
  "reviewRequestedAt",
  "reviewNote",
  "pendingName",
  "suspensionReason",
]);

// Inspect registered exports so that factories, aliases and nested modules
// count too. Convex serializes a missing validator as JSON null.
test("every public Convex export validates arguments and returns without v.any()", async () => {
  const modules = import.meta.glob<Record<string, unknown>>([
    "./**/*.{ts,js}",
    "!./**/*.spec.ts",
    "!./**/*.bench.ts",
    "!./_generated/**",
    "!./**/*.config.ts",
  ]);
  const queriesWithPrivateFields = new Set<string>();
  const names = [];
  for (const [path, load] of Object.entries(modules)) {
    for (const [name, fn] of Object.entries(await load())) {
      if (typeof fn !== "function" || !("isPublic" in fn) || !fn.isPublic)
        continue;
      const endpoint = path + ":" + name;
      names.push(endpoint);
      for (const key of ["exportArgs", "exportReturns"] as const) {
        const serialize: unknown = Reflect.get(fn, key);
        if (typeof serialize !== "function")
          throw new Error(endpoint + " missing " + key);
        const contract: unknown = JSON.parse(
          serialize.call(fn),
          (field, value: unknown) => {
            if (field === "type" && value === "any")
              throw new Error(endpoint + " uses v.any() in " + key);
            if (
              key === "exportReturns" &&
              "isQuery" in fn &&
              fn.isQuery &&
              (privateFields.has(field) ||
                /^stripe.*Id$/i.test(field) ||
                (field === "email" && endpoint !== "./users.ts:me"))
            )
              queriesWithPrivateFields.add(endpoint);
            return value;
          },
        );
        expect(contract, endpoint + " " + key).not.toBeNull();
      }
    }
  }
  expect([...queriesWithPrivateFields].sort()).toEqual(
    [...managedReads].sort(),
  );
  // Also guard against an empty glob or a change in Convex registration metadata.
  for (const verb of ["approve", "reject", "waitlist"]) {
    expect(names).toContain(
      "./tournaments/registrations.ts:" + verb + "Registration",
    );
  }
});

test("organization writes return only the requested link or identifiers", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const organizer = t.withIdentity(organizerIdentity);
  const org = { organizationId };
  const invitation = await organizer.mutation(api.organizations.inviteMember, {
    organizationId,
    email: "staff@example.test",
    role: "staff",
  });
  expect(
    await organizer.mutation(api.organizations.revokeInvitation, invitation),
  ).toEqual(invitation);
  expect(
    await organizer.mutation(
      api.organizations.generateProfileImageUploadUrl,
      org,
    ),
  ).toEqual(expect.any(String));
  const profileImageStorageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["fixture"], { type: "image/png" })),
  );
  // convex-test stores only size and SHA-256. Supply the missing MIME type
  // to the real image validator for this upload.
  const validate = profileImage.validateOrganizationProfileImageDetails;
  const imageMetadata = vi
    .spyOn(profileImage, "validateOrganizationProfileImageDetails")
    .mockImplementationOnce((details) =>
      validate({ ...details, type: "image/png" }),
    );
  try {
    expect(
      await organizer.mutation(api.organizations.updateProfileImage, {
        organizationId,
        profileImageStorageId,
      }),
    ).toEqual(org);
  } finally {
    imageMetadata.mockRestore();
  }
  expect(
    await organizer.mutation(api.organizations.updateProfile, {
      organizationId,
      name: "New Name",
    }),
  ).toEqual(org);
  expect(
    await organizer.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    }),
  ).toEqual(org);
});

test("public and participant views keep organizer fields and new columns private", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Contract Open",
    playerCount: 1,
  });
  const player = t.withIdentity(playerIdentity(1));
  const organizer = t.withIdentity(organizerIdentity);
  const stored = await t.run(async (ctx) => ({
    tournament: (await ctx.db.get("tournaments", tournamentId))!,
    registration: (await ctx.db.get(
      "tournamentRegistrations",
      registrationIds[0],
    ))!,
  }));
  const { publicCode } = stored.tournament;
  const managed = await organizer.query(
    api.tournaments.lifecycle.getManagedTournament,
    { publicCode },
  );
  expect(managed?.tournament.seed).toBe(stored.tournament.seed);
  expect(stored.registration.organizerLabel).toBeDefined();

  const page = await t.query(api.tournaments.lifecycle.getPublicTournament, {
    publicCode,
  });
  expect(page?.tournament).toEqual({
    _id: tournamentId,
    publicCode,
    name: "Contract Open",
    format: "standard",
    lifecycle: "upcoming",
    registration: "open",
    visibility: "public",
    isTestEvent: false,
    playerCapacity: 16,
    startDate: stored.tournament.startDate,
    timeZone: "UTC",
    decklistRequired: false,
    registrationRequiresApproval: false,
  });
  const mine = await player.query(
    api.tournaments.registrations.getMyRegistration,
    { tournamentId },
  );
  expect(mine).toEqual({
    _id: registrationIds[0],
    entryStatus: "confirmed",
    participationStatus: "active",
    playerName: "Player 1",
    tournamentStartDate: stored.tournament.startDate,
  });
  expect(
    await t.query(api.tournaments.registrations.getMyRegistration, {
      tournamentId,
    }),
  ).toBeNull();

  const {
    page: [entry],
  } = await player.query(api.tournaments.registrations.listMyTournaments, {
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(entry.registration).toEqual({
    _id: registrationIds[0],
    entryStatus: "confirmed",
    participationStatus: "active",
  });
  expect(entry.tournament).not.toHaveProperty("seed");
  expect(entry.tournament).not.toHaveProperty("createdBy");
  const me = await player.query(api.users.me, {});
  expect(me).not.toHaveProperty("tokenIdentifier");
  const profile = await t.query(api.users.getPublicPlayer, {
    publicCode: String(me!.publicCode),
  });
  expect(profile?.name).toBe("Player 1");
  expect(profile).not.toHaveProperty("email");
  expect(profile).not.toHaveProperty("_id");

  // Simulate a new column before adding it to the database schema. All
  // projections must still produce exactly the existing wire values.
  const futureTournament = { ...stored.tournament, staffNotes: "internal" };
  const futureRegistration = {
    ...stored.registration,
    contactEmail: "private@example.test",
  };
  const [managedView, publicView] = await t.run((ctx) =>
    Promise.all([
      views.managedTournamentView(ctx, futureTournament),
      views.publicTournamentView(ctx, futureTournament, true),
    ]),
  );
  expect(managedView).toEqual(managed?.tournament);
  expect(publicView).toEqual(page?.tournament);
  expect(views.project(views.myRegistration, futureRegistration)).toEqual(mine);
});

test("the runtime contract rejects an accidental document return", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Leaky projection",
    playerCount: 1,
  });
  const tournament = await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  );
  // Structurally valid in TypeScript, but contains private fields such as seed.
  const view = vi
    .spyOn(views, "publicTournamentView")
    .mockImplementationOnce(async (_, doc) => doc);
  try {
    await expect(
      t.query(api.tournaments.lifecycle.getPublicTournament, {
        publicCode: tournament!.publicCode,
      }),
    ).rejects.toThrow(/Return value validation failed/);
  } finally {
    view.mockRestore();
  }
});

test("public profiles withhold email-shaped account names", async () => {
  const t = createConvexTest();
  const identity = playerIdentity(1);
  const player = t.withIdentity({ ...identity, name: identity.email });
  await expect(player.mutation(api.users.upsertMe, {})).rejects.toThrow(
    "Choose your player name",
  );
  const userId = await t
    .withIdentity(identity)
    .mutation(api.users.upsertMe, {});
  // A provider that later sends an address leaves the stored name alone.
  await player.mutation(api.users.upsertMe, {});
  expect((await player.query(api.users.me, {}))?.name).toBe(identity.name);
  await t.run((ctx) => ctx.db.patch("users", userId, { name: identity.email }));
  const me = await player.query(api.users.me, {});
  const profile = await t.query(api.users.getPublicPlayer, {
    publicCode: String(me!.publicCode),
  });
  expect(profile?.name).toBe("Player");
});

test("public profiles redact an email used as a guest name just like public matches", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Guest Open",
    playerCount: 1,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
  });
  const organizer = t.withIdentity(organizerIdentity);
  const email = "walkup@example.test";
  const registrationId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email },
  );
  await storeEmailName(t, registrationId, email);
  await organizer.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await playOutCurrentRound(t, tournamentId);
  await organizer.mutation(api.tournaments.lifecycle.completeTournament, {
    tournamentId,
  });
  const player = t.withIdentity(playerIdentity(1));
  const me = await player.query(api.users.me, {});
  const event = await t.run((ctx) => ctx.db.get("tournaments", tournamentId));
  const matches = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode: event!.publicCode },
  );
  expect(matches!.matches[0].players.map((row) => row.name)).toContain(null);
  const [participantRow] = await player.query(
    api.tournaments.player.getMyMatchHistory,
    { tournamentId },
  );
  const { resultKind, ...publicFields } = participantRow;
  expect(resultKind).toBe("played");
  const futureRow = { ...participantRow, privateNotes: "player only" };
  expect(views.project(views.publicHistoryRow, futureRow)).toEqual(
    publicFields,
  );
  const publicLog = await t.query(api.users.getPublicPlayerTournamentLog, {
    publicCode: String(me!.publicCode),
    tournamentId,
  });
  expect(publicLog).toEqual([
    {
      roundNumber: 1,
      roundName: expect.any(String),
      opponentName: null,
      isBye: false,
      myGameWins: expect.any(Number),
      myGameLosses: expect.any(Number),
      myGameDraws: 0,
      result: expect.stringMatching(/^(win|loss)$/),
    },
  ]);
});
