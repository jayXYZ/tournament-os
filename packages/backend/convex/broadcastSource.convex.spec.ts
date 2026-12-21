import { api } from "./_generated/api";
import { expect, test } from "vitest";
import { broadcast, broadcastFixture } from "./broadcastHelpers.runtime";
import { playerIdentity } from "./specHelpers";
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
    await enable();
    expect(await read()).toStrictEqual({ kind: "blank" });
  },
);
