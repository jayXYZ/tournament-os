/// <reference types="vite/client" />

import { expect, test } from "vitest";

import { api } from "./_generated/api";
import {
  cancelRegistrationAsPlayer,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { signInDue, upsertMe, me } = api.users;

test("a sign-in is due until the account matches its identity, and never for a signed-out viewer", async () => {
  const t = createConvexTest();
  expect(await t.query(signInDue, {})).toBe(false);
  const identity = playerIdentity(1);
  for (const change of [
    {},
    { name: "New Name" },
    { pictureUrl: "https://img.test/new.png" },
    { email: "new@example.test" },
    { emailVerified: false },
  ]) {
    const player = t.withIdentity({ ...identity, ...change });
    expect(await player.query(signInDue, {})).toBe(true);
    await player.mutation(upsertMe, {});
    expect(await player.query(signInDue, {})).toBe(false);
  }
});

test("a sign-in is due while another account holds the viewer's email", async () => {
  const t = createConvexTest();
  const player = t.withIdentity(playerIdentity(1));
  await player.mutation(upsertMe, {});
  const other = await rawSeed(t, "a stale duplicate of the email", (ctx) =>
    ctx.db.insert("users", {
      tokenIdentifier: "https://old.test|player-1",
      publicCode: 500,
      email: playerIdentity(1).email,
      name: "Old",
      updatedAt: 1,
    }),
  );
  expect(await player.query(signInDue, {})).toBe(true);
  await player.mutation(upsertMe, {});
  expect(await player.query(signInDue, {})).toBe(false);
  expect(
    (await t.run((ctx) => ctx.db.get("users", other)))?.email,
  ).toBeUndefined();
});

test("a sign-in is due for an invitation it can accept, not for a suspended organization's", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const identity = playerIdentity(1);
  const player = t.withIdentity(identity);
  await player.mutation(upsertMe, {});
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.organizations.inviteMember, {
      organizationId,
      role: "staff",
      email: identity.email,
    });
  expect(await player.query(signInDue, {})).toBe(true);
  const suspend = (suspensionReason?: string) =>
    rawSeed(t, "only the flag is under test", (ctx) =>
      ctx.db.patch("organizations", organizationId, { suspensionReason }),
    );
  await suspend("Review");
  expect(await player.query(signInDue, {})).toBe(false);
  await suspend(undefined);
  await player.mutation(upsertMe, {});
  expect(await player.query(signInDue, {})).toBe(false);
});

test("joining an event leaves an invitation to the sign-in, unless the account is out of date", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Friday Modern",
    playerCount: 2,
  });
  const identity = playerIdentity(7);
  const player = t.withIdentity(identity);
  await player.mutation(upsertMe, {});
  const { organizationId } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.organizations.inviteMember, {
      organizationId,
      role: "staff",
      email: identity.email,
    });
  const join = api.tournaments.registrations.registerSelf;
  await player.mutation(join, { tournamentId });
  expect(await player.query(signInDue, {})).toBe(true);

  // A renamed account is brought up to date first, so the entry carries the
  // current name. That is the whole sign-in, invitation included.
  const renamed = t.withIdentity({ ...identity, name: "Renamed" });
  await cancelRegistrationAsPlayer(renamed, tournamentId);
  await renamed.mutation(join, { tournamentId });
  expect((await renamed.query(me, {}))?.name).toBe("Renamed");
  expect(await renamed.query(signInDue, {})).toBe(false);
});

test("the board answers the same for an event's id and its public code, to staff only", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Friday Modern",
    playerCount: 2,
  });
  const staff = t.withIdentity(organizerIdentity);
  const board = api.tournaments.rounds.getPairingsBoard;
  const byId = await staff.query(board, { tournamentId });
  const { publicCode } = byId.tournament;
  expect(
    await staff.query(board, { publicCode: publicCode.toLowerCase() }),
  ).toEqual(byId);
  const player = t.withIdentity(playerIdentity(1));
  await expect(player.query(board, { publicCode })).rejects.toThrow();
  await expect(t.query(board, { publicCode })).rejects.toThrow();
  await expect(staff.query(board, { publicCode: "ZZZZZZ" })).rejects.toThrow(
    "Tournament not found",
  );
  await expect(staff.query(board, {})).rejects.toThrow("Tournament not found");
});
