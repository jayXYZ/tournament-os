import { expect, test } from "vitest";
import { broadcast, broadcastFixture } from "./broadcastHelpers.runtime";
import { playerIdentity } from "./specHelpers";
import { api } from "./_generated/api";

test("only active members can retrieve the source and only Owner and Admin can configure it", async () => {
  const { t, organizer, tournamentId, event, desk, enable } =
    await broadcastFixture();
  const player = t.withIdentity(playerIdentity(1));
  const outsider = t.withIdentity(playerIdentity(99));
  for (const visitor of [t, player, outsider]) {
    await expect(visitor.query(broadcast.console, event)).rejects.toThrow();
    await expect(
      visitor.mutation(broadcast.enable, { ...event, expected: null }),
    ).rejects.toThrow();
  }
  expect(await desk()).toMatchObject({
    configuration: null,
    source: null,
    canConfigure: true,
  });
  const { target, input } = await enable();
  const membership = await t.run(async (ctx) => {
    const event = await ctx.db.get(tournamentId);
    const userId = event!.createdBy;
    return (await ctx.db
      .query("organizationMemberships")
      .withIndex("by_organizationId_and_userId_and_status", (q) =>
        q
          .eq("organizationId", event!.organizationId)
          .eq("userId", userId)
          .eq("status", "active"),
      )
      .unique())!._id;
  });
  await t.run((ctx) => ctx.db.patch(membership, { role: "staff" }));
  expect(await desk()).toMatchObject({
    canConfigure: false,
    source: { sourceKey: input.sourceKey },
  });
  await expect(organizer.mutation(broadcast.disable, target)).rejects.toThrow(
    "Unauthorized",
  );
  await expect(
    organizer.mutation(broadcast.rotateSource, target),
  ).rejects.toThrow("Unauthorized");
  await t.run((ctx) => ctx.db.patch(membership, { status: "inactive" }));
  await expect(desk()).rejects.toThrow();
  await t.run((ctx) =>
    ctx.db.patch(membership, { role: "admin", status: "active" }),
  );
  await organizer.mutation(broadcast.disable, target);
  expect((await desk()).source).toBeNull();
  await t.run((ctx) => ctx.db.patch(membership, { role: "staff" }));
  await expect(enable()).rejects.toThrow("Unauthorized");
  await expect(organizer.mutation(broadcast.disable, target)).rejects.toThrow(
    "Unauthorized",
  );
  await t.run((ctx) => ctx.db.patch(membership, { role: "admin" }));
  await enable();
});

test("duplicate enable, stale configuration and crosses between sibling events fail closed", async () => {
  const { t, organizer, tournamentId, event, enable, desk } =
    await broadcastFixture();
  const { target } = await enable();
  await expect(
    organizer.mutation(broadcast.enable, { ...event, expected: null }),
  ).rejects.toThrow();
  const organizationId = await t.run(
    async (ctx) => (await ctx.db.get(tournamentId))!.organizationId,
  );
  const sibling = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Second event",
      startDate: Date.now(),
      playerCapacity: 16,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId: sibling,
  });
  const second = await organizer.mutation(broadcast.enable, {
    tournamentId: sibling,
    expected: null,
  });
  await expect(
    organizer.mutation(broadcast.disable, {
      ...target,
      sourceId: second.sourceId,
    }),
  ).rejects.toThrow();
  await expect(
    organizer.mutation(broadcast.rotateSource, {
      ...target,
      tournamentId: sibling,
    }),
  ).rejects.toThrow();
  await organizer.mutation(broadcast.disable, target);
  const expected = (await desk()).configuration;
  const next = await enable();
  expect((await desk()).configuration?.generation).toBe(2);
  await organizer.mutation(broadcast.disable, next.target);
  await expect(
    organizer.mutation(broadcast.enable, { ...event, expected }),
  ).rejects.toThrow();
});

test("key throttling cannot block emergency shutdown", async () => {
  const { organizer, enable, desk } = await broadcastFixture();
  const { target } = await enable();
  for (let i = 1; i < 10; i++) {
    const next = await organizer.mutation(broadcast.rotateSource, target);
    target.sourceId = next.sourceId;
  }
  await expect(
    organizer.mutation(broadcast.rotateSource, target),
  ).rejects.toMatchObject({
    data: { kind: "RateLimited", name: "broadcastSource" },
  });
  expect((await desk()).source?.sourceId).toBe(target.sourceId);
  await organizer.mutation(broadcast.disable, target);
  expect((await desk()).source).toBeNull();
});

test.each(["judge", "scorekeeper", "coverage"] as const)(
  "visiting %s has no production privileges",
  async (role) => {
    const { visit, enable, event } = await broadcastFixture();
    const { visitor } = await visit(role);
    await expect(visitor.query(broadcast.console, event)).rejects.toThrow(
      "Unauthorized",
    );
    await expect(
      visitor.mutation(broadcast.enable, { ...event, expected: null }),
    ).rejects.toThrow("Unauthorized");
    const { target } = await enable();
    await expect(
      visitor.mutation(broadcast.rotateSource, target),
    ).rejects.toThrow("Unauthorized");
    await expect(visitor.mutation(broadcast.disable, target)).rejects.toThrow(
      "Unauthorized",
    );
  },
);
