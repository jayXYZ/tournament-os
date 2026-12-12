/// <reference types="vite/client" />

import { expect, test } from "vitest";

import { api } from "./_generated/api";
import {
  organizerIdentity,
  playOutCurrentRound,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// The organizer's player dialog reads one registration through
// getRegistrationDetail: the roster row (with every status action's
// server-computed effect), the profile the name may link to, and the player's
// latest standing. These pin what it discloses, to whom, and that the
// reinstate effect it and the roster menu render from matches what
// reinstateRegistration will do.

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
    reinstateEffect: null,
    profile: { publicCode, avatarUrl: null },
    standing: null,
  });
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

test("a private profile, a guest, and an organizer-named entry offer no profile link", async () => {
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

  // An entry enrolled by email and named by the organizer stays unlinked
  // after the address's holder signs in and the Claim hands them the entry:
  // enrolling an email must not reveal whose profile it is.
  const enrolledId = await organizer.mutation(
    api.tournaments.registrations.enrollPlayer,
    { tournamentId, email: playerIdentity(2).email },
  );
  await organizer.mutation(api.tournaments.registrations.continueAsGuest, {
    registrationId: enrolledId,
    displayName: "Table Two",
  });
  await t.withIdentity(playerIdentity(2)).mutation(api.users.upsertMe, {});
  const claimed = await t.run(async (ctx) => {
    const registration = await ctx.db.get(enrolledId);
    return await ctx.db.get(registration!.participantId);
  });
  expect(claimed?.userId).toBeDefined();
  expect(await profileOf(enrolledId)).toBeNull();
});

test("the reinstate effect offers the way back from a cancellation and a drop, and the verb takes it", async () => {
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

  // Before play the drop cancels the entry, and the way back restores it.
  await organizer.mutation(api.tournaments.registrations.dropRegistration, {
    registrationId: registrationIds[0],
  });
  expect(await detailOf(registrationIds[0])).toMatchObject({
    dropEffect: null,
    rejectEffect: "bar",
    reinstateEffect: "restore",
  });

  // Restoring retakes a seat, so a full event offers no restore — the same
  // capacity rule the verb applies.
  await rawSeed(
    t,
    "capacity cannot be lowered below the confirmed count through the settings mutation; the scenario needs a full event with a cancelled row",
    async (ctx) => {
      await ctx.db.patch(tournamentId, { playerCapacity: 3 });
    },
  );
  expect((await detailOf(registrationIds[0]))?.reinstateEffect).toBeNull();
  await expect(
    organizer.mutation(api.tournaments.registrations.reinstateRegistration, {
      registrationId: registrationIds[0],
    }),
  ).rejects.toThrow();
  await rawSeed(t, "undo the capacity squeeze above", async (ctx) => {
    await ctx.db.patch(tournamentId, { playerCapacity: 16 });
  });

  await organizer.mutation(
    api.tournaments.registrations.reinstateRegistration,
    { registrationId: registrationIds[0] },
  );
  expect(await detailOf(registrationIds[0])).toMatchObject({
    registration: { entryStatus: "confirmed", participationStatus: "active" },
    reinstateEffect: null,
  });

  // In play the drop is competitive, and the way back reinstates the player.
  await organizer.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await organizer.mutation(api.tournaments.registrations.dropRegistration, {
    registrationId: registrationIds[1],
  });
  expect(await detailOf(registrationIds[1])).toMatchObject({
    registration: { participationStatus: "dropped" },
    dropEffect: null,
    reinstateEffect: "reinstate",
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
      await ctx.db.delete(registrationIds[0]);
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
