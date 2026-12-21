import { api } from "./_generated/api";
import { expect, test } from "vitest";
import { broadcast, broadcastFixture } from "./broadcastHelpers.runtime";
import { playerIdentity, playOutCurrentRound } from "./specHelpers";
import type { Doc } from "./_generated/dataModel";

test("the entire anonymous payload is a graphic, regardless of who follows the URL", async () => {
  const { t, organizer, enable, desk } = await broadcastFixture();
  const { target, read, input } = await enable();
  expect(input.sourceKey).toMatch(/^[0-9A-HJKMNP-TV-Z]{32}$/);
  for (const key of [
    "",
    "?",
    "X".repeat(32),
    input.sourceKey + " ",
    input.sourceKey.toLowerCase(),
  ]) {
    expect(
      await t.query(broadcast.source, { ...input, sourceKey: key }),
    ).toStrictEqual({ kind: "blank" });
  }
  expect(await read()).toStrictEqual({ kind: "blank" });
  await t.run((ctx) =>
    ctx.db.patch(target.sourceId, { program: { kind: "test" } }),
  );
  for (const viewer of [t, organizer, t.withIdentity(playerIdentity(1))]) {
    expect(await viewer.query(broadcast.source, input)).toStrictEqual({
      kind: "test",
    });
  }
  const rotated = await organizer.mutation(broadcast.rotateSource, target);
  expect(await read()).toStrictEqual({ kind: "blank" });
  const newKey = (await desk()).source!.sourceKey;
  expect(newKey).not.toEqual(input.sourceKey);
  expect(
    await t.query(broadcast.source, { ...input, sourceKey: newKey }),
  ).toStrictEqual({ kind: "blank" });
  await expect(organizer.mutation(broadcast.disable, target)).rejects.toThrow();
  await t.run((ctx) =>
    ctx.db.patch(rotated.sourceId, { program: { kind: "test" } }),
  );
  await organizer.mutation(broadcast.disable, {
    ...target,
    sourceId: rotated.sourceId,
  });
  expect(
    await t.query(broadcast.source, { ...input, sourceKey: newKey }),
  ).toStrictEqual({ kind: "blank" });
  expect((await enable()).input.sourceKey).not.toEqual(input.sourceKey);
  expect(await read()).toStrictEqual({ kind: "blank" });
});

const losses: Array<Partial<Doc<"tournaments">>> = [
  { visibility: "unlisted" },
  { visibility: "private" },
  { lifecycle: "setup" },
  { lifecycle: "cancelled" },
  { format: "registration only" },
  { pairingsAudience: "registered" },
  { pendingCleanup: "delete" },
];

test.each(losses)(
  "even a test signal blanks immediately for %j",
  async (loss) => {
    const { t, organizer, tournamentId, desk, enable } =
      await broadcastFixture();
    const { read, input, target } = await enable();
    await t.run(async (ctx) => {
      await ctx.db.patch(target.sourceId, { program: { kind: "test" } });
      await ctx.db.patch(tournamentId, loss);
    });
    expect(await read()).toStrictEqual({ kind: "blank" });
    expect(await organizer.query(broadcast.source, input)).toStrictEqual({
      kind: "blank",
    });
    expect((await desk()).unavailable).toBeTruthy();
    await expect(
      organizer.mutation(broadcast.rotateSource, target),
    ).rejects.toThrow();
    if (!loss.pendingCleanup) {
      await organizer.mutation(broadcast.disable, target);
      await expect(enable()).rejects.toThrow();
    }
  },
);

test("an archived organization cannot revive its source by restoring memberships", async () => {
  const { t, tournamentId, enable, desk } = await broadcastFixture();
  const { read, target } = await enable();
  const id = await t.run(async (ctx) => {
    await ctx.db.patch(target.sourceId, { program: { kind: "test" } });
    const orgId = (await ctx.db.get(tournamentId))!.organizationId;
    await ctx.db.patch(orgId, { status: "archived", broadcastEpoch: 1 });
    return orgId;
  });
  expect(await read()).toStrictEqual({ kind: "blank" });
  await expect(desk()).rejects.toThrow();
  await t.run((ctx) => ctx.db.patch(id, { status: "active" }));
  expect((await desk()).source).toBeNull();
  expect(await read()).toStrictEqual({ kind: "blank" });
  expect(await (await enable()).read()).toStrictEqual({ kind: "blank" });
  expect(await read()).toStrictEqual({ kind: "blank" });
});

test.each(["visibility", "audience"])(
  "a round trip through private %s retires the URL in the event transaction",
  async (field) => {
    const { t, organizer, event, enable, desk } = await broadcastFixture();
    const { target, read } = await enable();
    await t.run((ctx) =>
      ctx.db.patch(target.sourceId, { program: { kind: "test" } }),
    );
    const { lifecycle } = api.tournaments;
    expect(await read()).toStrictEqual({ kind: "test" });
    for (const hidden of [true, false]) {
      if (field === "visibility")
        await organizer.mutation(lifecycle.updateTournamentVisibility, {
          ...event,
          visibility: hidden ? "private" : "public",
        });
      else
        await organizer.mutation(lifecycle.updateTournamentSetup, {
          ...event,
          pairingsAudience: hidden ? "registered" : "event",
        });
      expect(await read()).toStrictEqual({ kind: "blank" });
      expect((await desk()).source).toBeNull();
    }
    const { page } = await organizer.query(
      api.tournaments.auditLog.listAuditEvents,
      {
        ...event,
        paginationOpts: { cursor: null, numItems: 10 },
      },
    );
    expect(
      page.filter(
        (row) =>
          row.event.type === "broadcast_changed" &&
          row.event.action === "disabled",
      ),
    ).toHaveLength(1);
    await enable();
    expect(await read()).toStrictEqual({ kind: "blank" });
  },
);

test("cancellation deletes the source immediately", async () => {
  const { t, enable, organizer, event, desk } = await broadcastFixture();
  const { target, read } = await enable();
  await t.run((ctx) =>
    ctx.db.patch(target.sourceId, { program: { kind: "test" } }),
  );
  await organizer.mutation(api.tournaments.lifecycle.cancelTournament, event);
  const { page } = await organizer.query(
    api.tournaments.auditLog.listAuditEvents,
    {
      ...event,
      paginationOpts: { cursor: null, numItems: 20 },
    },
  );
  const creator = await t.run(
    async (ctx) => (await ctx.db.get(event.tournamentId))!.createdBy,
  );
  expect(
    page.filter(
      (row) =>
        row.event.type === "broadcast_changed" &&
        row.event.action === "disabled",
    ),
  ).toMatchObject([{ actorRole: "organizer", actorUserId: creator }]);
  expect(
    page.filter((row) => row.event.type === "tournament_cancelled"),
  ).toHaveLength(1);
  expect((await desk()).source).toBeNull();
  expect(await t.run((ctx) => ctx.db.get(target.sourceId))).toBeNull();
  expect(await read()).toStrictEqual({ kind: "blank" });
});

test("archiving a finished tournament's workspace retires the signal across payment restoration", async () => {
  const { t, organizer, event, enable, desk } = await broadcastFixture({
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
  });
  const { target, read } = await enable();
  await organizer.mutation(api.tournaments.rounds.startTournament, event);
  await playOutCurrentRound(t, event.tournamentId);
  await organizer.mutation(api.tournaments.lifecycle.completeTournament, event);
  const organizationId = await t.run(async (ctx) => {
    await ctx.db.patch(target.sourceId, { program: { kind: "test" } });
    return (await ctx.db.get(event.tournamentId))!.organizationId;
  });
  expect(await read()).toStrictEqual({ kind: "test" });
  await organizer.mutation(api.organizations.archiveOrganization, {
    organizationId,
    confirmationName: "Test Org",
  });
  expect(await read()).toStrictEqual({ kind: "blank" });
  await t.run((ctx) => ctx.db.patch(organizationId, { status: "active" }));
  expect((await desk()).source).toBeNull();
  expect(await read()).toStrictEqual({ kind: "blank" });
  await organizer.mutation(
    api.tournaments.lifecycle.updateTournamentVisibility,
    { ...event, visibility: "private" },
  );
  expect(await t.run((ctx) => ctx.db.get(target.sourceId))).toBeNull();
  const { page } = await organizer.query(
    api.tournaments.auditLog.listAuditEvents,
    {
      ...event,
      paginationOpts: { cursor: null, numItems: 50 },
    },
  );
  expect(
    page.filter(
      (row) =>
        row.event.type === "broadcast_changed" &&
        row.event.action === "disabled",
    ),
  ).toHaveLength(0);
});

test("test reset and republish cannot resurrect a URL", async () => {
  const { t, organizer, tournamentId: main } = await broadcastFixture();
  const organizationId = await t.run(
    async (ctx) => (await ctx.db.get(main))!.organizationId,
  );
  const { lifecycle, testing } = api.tournaments;
  const tournamentId = await organizer.mutation(testing.createTestTournament, {
    organizationId,
    dummyPlayerCount: 4,
    autoStart: true,
  });
  const event = { tournamentId };
  await expect(
    organizer.mutation(broadcast.enable, { ...event, expected: null }),
  ).rejects.toThrow("public tournaments");
  await organizer.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "public",
  });
  const { sourceId } = await organizer.mutation(broadcast.enable, {
    ...event,
    expected: null,
  });
  const { source } = await organizer.query(broadcast.console, event);
  const input = { sourceKey: source!.sourceKey, nonce: "reset" };
  await t.run((ctx) => ctx.db.patch(sourceId, { program: { kind: "test" } }));
  expect(await t.query(broadcast.source, input)).toStrictEqual({
    kind: "test",
  });
  await organizer.mutation(testing.resetTestTournament, event);
  await organizer.mutation(lifecycle.publishTournament, event);
  expect(
    (await organizer.query(broadcast.console, event)).configuration,
  ).toBeNull();
  expect(await t.query(broadcast.source, input)).toStrictEqual({
    kind: "blank",
  });
  expect(await t.run((ctx) => ctx.db.get(sourceId))).toBeNull();
});
