/// <reference types="vite/client" />

import { ConvexError } from "convex/values";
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
  expect(await t.query(signInDue, {})).toBeNull();
  const identity = playerIdentity(1);
  for (const change of [
    {},
    { name: "New Name" },
    { pictureUrl: "https://img.test/new.png" },
    { email: "new@example.test" },
    { emailVerified: false },
  ]) {
    const player = t.withIdentity({ ...identity, ...change });
    expect(await player.query(signInDue, {})).not.toBeNull();
    await player.mutation(upsertMe, {});
    expect(await player.query(signInDue, {})).toBeNull();
  }
});

test("each thing a sign-in would settle has its own key", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const identity = playerIdentity(1);
  await t.withIdentity(identity).mutation(upsertMe, {});
  // One account, open in two sessions whose tokens carry different pictures.
  const session = (pictureUrl: string) =>
    t.withIdentity({ ...identity, pictureUrl });
  const [old, fresh] = ["https://img.test/1", "https://img.test/2"].map(
    session,
  );
  const first = await old.query(signInDue, {});
  expect(await fresh.query(signInDue, {})).not.toBe(first);
  await old.mutation(upsertMe, {});
  await fresh.mutation(upsertMe, {});
  // Undone by the other session, it is the same key again and not a new one.
  expect(await old.query(signInDue, {})).toBe(first);
  // Something else coming due meanwhile is.
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.organizations.inviteMember, {
      organizationId,
      role: "staff",
      email: identity.email,
    });
  expect(await old.query(signInDue, {})).not.toBe(first);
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
  expect(await player.query(signInDue, {})).not.toBeNull();
  await player.mutation(upsertMe, {});
  expect(await player.query(signInDue, {})).toBeNull();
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
  expect(await player.query(signInDue, {})).not.toBeNull();
  const suspend = (suspensionReason?: string) =>
    rawSeed(t, "only the flag is under test", (ctx) =>
      ctx.db.patch("organizations", organizationId, { suspensionReason }),
    );
  await suspend("Review");
  expect(await player.query(signInDue, {})).toBeNull();
  await suspend(undefined);
  await player.mutation(upsertMe, {});
  expect(await player.query(signInDue, {})).toBeNull();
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
  expect(await player.query(signInDue, {})).not.toBeNull();

  // A renamed account is brought up to date first, so the entry carries the
  // current name. That is the whole sign-in, invitation included.
  const renamed = t.withIdentity({ ...identity, name: "Renamed" });
  await cancelRegistrationAsPlayer(renamed, tournamentId);
  await renamed.mutation(join, { tournamentId });
  expect((await renamed.query(me, {}))?.name).toBe("Renamed");
  expect(await renamed.query(signInDue, {})).toBeNull();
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
  // Only a ConvexError's text reaches a caller. None of these may carry one, or
  // the difference would say which codes exist.
  for (const viewer of [staff, player, t]) {
    for (const args of [{ publicCode: "ZZZZZZ" }, {}]) {
      const refusal = await viewer.query(board, args).catch((e: unknown) => e);
      expect(refusal).toBeInstanceOf(Error);
      expect(refusal).not.toBeInstanceOf(ConvexError);
    }
  }
  for (const viewer of [player, t]) {
    const refusal = await viewer
      .query(board, { publicCode })
      .catch((e: unknown) => e);
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal).not.toBeInstanceOf(ConvexError);
  }
});
