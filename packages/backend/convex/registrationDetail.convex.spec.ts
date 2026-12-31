/// <reference types="vite/client" />

import { expect, test } from "vitest";

import { api } from "./_generated/api";
import {
  organizerDrop,
  organizerIdentity,
  playOutCurrentRound,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import {
  adjudicate,
  seedStartedTournament,
} from "./adjudicationFixtures.runtime";
import { createConvexTest } from "./specHelpers.runtime";

// The organizer's player dialog reads one registration through
// getRegistrationDetail: the roster row (with every status action's
// server-computed effect), the profile the name may link to, and the player's
// latest standing. These pin what it discloses, to whom, and that the ways
// back it and the roster menu offer match what reinstateRegistration will do.

test("the player detail carries the roster row, a linkable profile, and no standing before play", async () => {
  const t = createConvexTest();
  const { registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Detail Event",
    playerCount: 2,
  });
  const organizer = t.withIdentity(organizerIdentity);

  const detail = await organizer.query(
    api.tournaments.registrations.getRegistrationDetail,
    { registrationId: registrationIds[0] },
  );

  const publicCode = await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_tokenIdentifier", (q) =>
        q.eq("tokenIdentifier", playerIdentity(1).tokenIdentifier),
      )
      .unique();
    return user!.publicCode;
  });
  expect(detail).toMatchObject({
    playerName: "Player 1",
    awaitingPlayerDetails: false,
    // Before play a confirmed seat can be released or rejected, and there is
    // nothing to undo.
    dropEffect: "cancel",
    rejectEffect: "remove",
    canReinstate: false,
    profile: { publicCode, avatarUrl: null },
    standing: null,
  });
  expect(detail).not.toHaveProperty("canRestore");
  expect(detail?.registration._id).toBe(registrationIds[0]);
});

test("only the event's organizers can read a player's detail", async () => {
  const t = createConvexTest();
  const { registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Detail Event",
    playerCount: 2,
  });

  // Not the player themself, and not another entrant.
  for (const playerNumber of [1, 2]) {
    await expect(
      t
        .withIdentity(playerIdentity(playerNumber))
        .query(api.tournaments.registrations.getRegistrationDetail, {
          registrationId: registrationIds[0],
        }),
    ).rejects.toThrow();
  }
  await expect(
    t.query(api.tournaments.registrations.getRegistrationDetail, {
      registrationId: registrationIds[0],
    }),
  ).rejects.toThrow();
});

test("a private profile and a guest offer no profile link, and an enrolled email reveals none until it is claimed", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Detail Event",
    playerCount: 1,
  });
  const organizer = t.withIdentity(organizerIdentity);
  const profileOf = async (registrationId: (typeof registrationIds)[number]) =>
    (
      await organizer.query(
        api.tournaments.registrations.getRegistrationDetail,
        { registrationId },
      )
    )?.profile;

  // A private profile answers "not found" at its URL, so it is not linked.
  expect(await profileOf(registrationIds[0])).not.toBeNull();
  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.users.updateMyProfileSettings, {
      profileVisibility: "private",
    });
  expect(await profileOf(registrationIds[0])).toBeNull();

  // A guest has no account behind it.
  const guestId = await organizer.mutation(
    api.tournaments.registrations.addGuest,
    { tournamentId, displayName: "Walk-up Wanda" },
  );
  expect(await profileOf(guestId)).toBeNull();

  // Enrolling an email must not reveal whose profile it is, so the entry
  // stays unlinked, even once named, until the address's holder signs in and
  // the Claim hands it to them. From then on it follows their account.
  const enrolledId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email: playerIdentity(2).email },
  );
  await organizer.mutation(api.tournaments.registrations.continueAsGuest, {
    registrationId: enrolledId,
    displayName: "Table Two",
  });
  expect(await profileOf(enrolledId)).toBeNull();
  await t.withIdentity(playerIdentity(2)).mutation(api.users.upsertMe, {});
  const claimer = await t.run(
    async (ctx) =>
      await ctx.db
        .query("users")
        .withIndex("by_tokenIdentifier", (q) =>
          q.eq("tokenIdentifier", playerIdentity(2).tokenIdentifier),
        )
        .unique(),
  );
  expect(await profileOf(enrolledId)).toEqual({
    publicCode: claimer!.publicCode,
    avatarUrl: null,
  });
});

test("the row offers the way back from a cancellation and a drop, and the verb takes it", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Detail Event",
    playerCount: 4,
  });
  const organizer = t.withIdentity(organizerIdentity);
  const detailOf = async (registrationId: (typeof registrationIds)[number]) =>
    await organizer.query(api.tournaments.registrations.getRegistrationDetail, {
      registrationId,
    });

  const revisionOf = async (registrationId: (typeof registrationIds)[number]) =>
    (await detailOf(registrationId))?.registration.admissionRevision;

  // Before play the drop cancels the entry, and the way back restores it.
  await organizerDrop(organizer, registrationIds[0]);
  expect(await detailOf(registrationIds[0])).toMatchObject({
    dropEffect: null,
    rejectEffect: "bar",
    canReinstate: false,
    canRestore: true,
  });

  // Restoring retakes a seat, so a full event offers no restore — the same
  // capacity rule the verb applies.
  await rawSeed(
    t,
    "capacity cannot be lowered below the confirmed count through the settings mutation; the scenario needs a full event with a cancelled row",
    async (ctx) => {
      await ctx.db.patch("tournaments", tournamentId, { playerCapacity: 3 });
    },
  );
  expect(await detailOf(registrationIds[0])).not.toHaveProperty("canRestore");
  await expect(
    organizer.mutation(api.tournaments.registrations.reinstateRegistration, {
      registrationId: registrationIds[0],
      expectedRevision: await revisionOf(registrationIds[0]),
    }),
  ).rejects.toThrow("Tournament is at capacity");
  await rawSeed(t, "undo the capacity squeeze above", async (ctx) => {
    await ctx.db.patch("tournaments", tournamentId, { playerCapacity: 16 });
  });

  // Nor while someone is waiting on an automatic list: the free seat is theirs.
  const setWaiting = (waiting: boolean) =>
    rawSeed(
      t,
      "hold a free seat with a promotion still pending, which the scheduled promotion would otherwise settle at once",
      async (ctx) => {
        await ctx.db.patch("tournaments", tournamentId, {
          automaticWaitlist: waiting,
        });
        await ctx.db.patch("tournamentRegistrations", registrationIds[3], {
          waitlistTicket: waiting ? 1 : undefined,
        });
      },
    );
  await setWaiting(true);
  expect(await detailOf(registrationIds[0])).not.toHaveProperty("canRestore");
  await expect(
    organizer.mutation(api.tournaments.registrations.reinstateRegistration, {
      registrationId: registrationIds[0],
      expectedRevision: await revisionOf(registrationIds[0]),
    }),
  ).rejects.toThrow("Wait for automatic promotion");
  await setWaiting(false);

  await organizer.mutation(
    api.tournaments.registrations.reinstateRegistration,
    {
      registrationId: registrationIds[0],
      expectedRevision: await revisionOf(registrationIds[0]),
    },
  );
  const restored = await detailOf(registrationIds[0]);
  expect(restored).toMatchObject({
    registration: { entryStatus: "confirmed", participationStatus: "active" },
    canReinstate: false,
  });
  expect(restored).not.toHaveProperty("canRestore");

  // In play the drop is competitive, and the way back reinstates the player.
  await organizer.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await organizerDrop(organizer, registrationIds[1]);
  expect(await detailOf(registrationIds[1])).toMatchObject({
    registration: { participationStatus: "dropped" },
    dropEffect: null,
    canReinstate: true,
  });
});

test("the standing is the player's row in the latest completed round", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Detail Event",
    playerCount: 4,
  });
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  const { round } = await playOutCurrentRound(t, tournamentId);

  for (const registrationId of registrationIds) {
    const detail = await organizer.query(
      api.tournaments.registrations.getRegistrationDetail,
      { registrationId },
    );
    const expected = await t.run(
      async (ctx) =>
        await ctx.db
          .query("roundStandings")
          .withIndex("by_tournamentRoundId_and_playerId", (q) =>
            q.eq("tournamentRoundId", round._id).eq("playerId", registrationId),
          )
          .unique(),
    );
    expect(detail?.standing).toEqual({
      rank: expected!.rank,
      matchPoints: expected!.matchPoints,
      matchWins: expected!.matchWins,
      matchLosses: expected!.matchLosses,
      matchDraws: expected!.matchDraws,
    });
    // Every round-one match was a sweep, so each player is 1–0 or 0–1.
    expect(detail!.standing!.matchWins + detail!.standing!.matchLosses).toBe(1);
  }

  // Rewinding round two reopens round one and withdraws its standings, so
  // none is current.
  await organizer.mutation(api.tournaments.rounds.generateNextRound, {
    tournamentId,
  });
  await organizer.mutation(api.tournaments.rounds.rewindLatestRound, {
    tournamentId,
  });
  expect(
    (
      await organizer.query(
        api.tournaments.registrations.getRegistrationDetail,
        { registrationId: registrationIds[0] },
      )
    )?.standing,
  ).toBeNull();
});

test("a disqualified player keeps their record but shows no rank", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 4);
  const organizer = t.withIdentity(organizerIdentity);
  await playOutCurrentRound(t, tournamentId);
  const standingOf = async () =>
    (
      await organizer.query(
        api.tournaments.registrations.getRegistrationDetail,
        { registrationId: registrationIds[0] },
      )
    )?.standing;
  const before = await standingOf();
  expect(before?.rank).toEqual(expect.any(Number));

  await adjudicate(organizer, {
    kind: "dq",
    registrationId: registrationIds[0],
    reason: "Synthetic ruling",
  });

  expect(await standingOf()).toEqual({ ...before, rank: null });
});

test("a drop opened from one player's detail gets the review the roster would", async () => {
  const t = createConvexTest();
  // An odd field, so one player holds a bye with nothing to concede.
  const { tournamentId, registrationIds } = await seedStartedTournament(t, 5);
  const organizer = t.withIdentity(organizerIdentity);
  const { page } = await organizer.query(
    api.tournaments.registrations.listRegistrationPage,
    { tournamentId, paginationOpts: { numItems: 10, cursor: null } },
  );
  expect(page).toHaveLength(registrationIds.length);

  const concedes = [];
  for (const row of page) {
    const registrationId = row.registration._id;
    const detail = await organizer.query(
      api.tournaments.registrations.getRegistrationDetail,
      { registrationId },
    );
    // Neither list nor detail says whether the drop concedes. Both hand the
    // dialog the same token to ask with.
    expect(detail?.dropToken).toBe(row.dropToken);
    const review = await organizer.query(
      api.tournaments.registrations.getDropReview,
      { registrationId, expectedDropToken: detail!.dropToken! },
    );
    concedes.push(review?.concedes);
  }
  expect(concedes.filter((value) => value)).toHaveLength(4);
  expect(concedes.filter((value) => value === false)).toHaveLength(1);
});

test("a registration that no longer exists reads as null", async () => {
  const t = createConvexTest();
  const { registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Detail Event",
    playerCount: 1,
  });
  await rawSeed(
    t,
    "no public mutation deletes a single registration; the dialog must survive one vanishing with its tournament",
    async (ctx) => {
      await ctx.db.delete("tournamentRegistrations", registrationIds[0]);
    },
  );

  expect(
    await t
      .withIdentity(organizerIdentity)
      .query(api.tournaments.registrations.getRegistrationDetail, {
        registrationId: registrationIds[0],
      }),
  ).toBeNull();
});
