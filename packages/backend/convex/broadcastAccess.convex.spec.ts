import { expect, test } from "vitest";
import {
  broadcast,
  broadcastFixture,
  pairedBroadcast,
  startBroadcast,
} from "./broadcastHelpers.runtime";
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

test("only an admin can assign or revoke a visiting Coverage writer and a removed member loses the desk", async () => {
  const f = await pairedBroadcast();
  const p = await f.phone();
  const judge = await f.visit("judge", 98);
  const keeper = await f.visit("scorekeeper", 97);
  await f.stage();
  const row = await f.approve();
  await f.take();
  for (const { staffId } of [judge, keeper])
    await expect(
      f.organizer.mutation(broadcast.grantOperator, {
        ...(await f.controlArgs()),
        staffId,
      }),
    ).rejects.toThrow("Coverage");
  const membership = await f.ownerMembership();
  await f.t.run((ctx) => ctx.db.patch(membership, { role: "staff" }));
  await expect(p.grant()).rejects.toThrow("Unauthorized");
  const writer = await f.takeOver();
  const cmd = await writer.command({
    kind: "life",
    seatId: row.seatB,
    delta: -8,
  });
  const release = {
    ...f.target,
    assignmentId: row.assignmentId,
    controlRevision: writer.session.controlRevision,
  };
  await expect(
    f.organizer.mutation(broadcast.revokeOperator, release),
  ).rejects.toThrow("Unauthorized");
  await f.t.run((ctx) => ctx.db.patch(membership, { status: "inactive" }));
  expect(await writer.view()).toBeNull();
  await expect(f.organizer.mutation(broadcast.observe, cmd)).rejects.toThrow(
    "active",
  );
  await f.t.run((ctx) =>
    ctx.db.patch(membership, {
      status: "active",
      role: "admin",
      updatedAt: 1234,
    }),
  );
  await expect(f.organizer.mutation(broadcast.observe, cmd)).rejects.toThrow(
    "active",
  );
  await p.grant();
  const phone = await p.claim();
  await phone.send({ kind: "life", seatId: row.seatA, delta: -3 });
  await expect(
    f.organizer.mutation(broadcast.revokeOperator, release),
  ).rejects.toThrow("changed");
  await f.organizer.mutation(broadcast.revokeOperator, {
    ...release,
    controlRevision: phone.session.controlRevision,
  });
  expect(await p.view()).toBeNull();
  expect(await f.read()).toMatchObject({ left: { life: 17 } });
  expect((await (await f.takeOver()).view())?.observed.lifeA).toBe(17);
});

test("reissuing the same role cannot restore an old grant or acknowledge a previous session's input", async () => {
  const f = await pairedBroadcast();
  const p = await f.phone();
  await f.stage();
  await f.approve();
  await p.grant();
  const old = await p.claim();
  const ack = await old.command({ kind: "draw" });
  await old.actor.mutation(broadcast.observe, ack);
  const pending = await old.command({ kind: "undo" });
  await f.organizer.mutation(api.tournaments.eventStaff.revoke, {
    ...f.event,
    assignmentId: p.staffId,
  });
  const fresh = await f.phone();
  expect(fresh.link).not.toBe(p.link);
  expect(await old.view()).toBeNull();
  expect(await fresh.view()).toBeNull();
  expect((await f.desk()).control?.status).toBe("unavailable");
  await expect(p.grant()).rejects.toThrow("Coverage");
  await fresh.grant();
  const next = await fresh.claim();
  for (const cmd of [pending, ack]) {
    await expect(old.actor.mutation(broadcast.observe, cmd)).rejects.toThrow(
      "active",
    );
    await expect(
      old.actor.mutation(broadcast.observe, { ...cmd, context: fresh.context }),
    ).rejects.toThrow("active");
  }
  expect((await next.view())?.observed.draws).toBe(1);
});

test("a helper identified as a confirmed entrant cannot continue or receive a new grant", async () => {
  const f = await pairedBroadcast();
  const p = await f.phone();
  await f.stage();
  await f.approve();
  await p.grant();
  const writer = await p.claim();
  const cmd = await writer.command({ kind: "draw" });
  // Simulate a guest entrant being linked to the helper's account.
  await f.t.run(async (ctx) => {
    const registration = await ctx.db.get(f.registrationIds[0]);
    await ctx.db.patch(registration!.participantId, { userId: p.userId });
  });
  expect(await p.view()).toBeNull();
  await expect(p.visitor.mutation(broadcast.observe, cmd)).rejects.toThrow(
    "active",
  );
  await expect(p.grant()).rejects.toThrow("Coverage");
});

test.each([true, false])(
  "a visiting assignment never transfers across two events in one organization (convention siblings %s)",
  async (siblings) => {
    const fixture = await broadcastFixture();
    const { t, organizer } = fixture;
    const { organizationId, startDate } = (await t.run((ctx) =>
      ctx.db.get(fixture.tournamentId),
    ))!;
    const tournamentId = await organizer.mutation(
      api.tournaments.lifecycle.createTournamentWithPhases,
      {
        organizationId,
        name: "Second stage",
        playerCapacity: 16,
        startDate,
        format: "standard",
        phases: [
          { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 },
        ],
      },
    );
    if (siblings) {
      const conventionId = await organizer.mutation(
        api.conventions.lifecycle.createConvention,
        {
          organizationId,
          name: "Summer festival",
          startDate,
          endDate: startDate + 86400000,
          playerCapacity: 100,
        },
      );
      for (const child of [fixture.tournamentId, tournamentId]) {
        await organizer.mutation(api.conventions.events.attachTournament, {
          conventionId,
          tournamentId: child,
        });
      }
    }
    const f = await startBroadcast(fixture);
    const p = await f.phone();
    await f.stage();
    await f.approve();
    const code = await p.visitor.mutation(
      api.tournaments.eventStaff.issueCode,
      {},
    );
    const staffId = await f.organizer.mutation(
      api.tournaments.eventStaff.assign,
      { tournamentId, code, role: "coverage" },
    );
    await expect(
      f.organizer.mutation(broadcast.grantOperator, {
        ...(await f.controlArgs()),
        staffId,
      }),
    ).rejects.toThrow("Coverage");
    const link = await f.t.run(
      async (ctx) => (await ctx.db.get(staffId))!.link,
    );
    await p.grant();
    const session = await p.claim();
    const context = { kind: "staff" as const, link };
    expect(
      await p.visitor.query(broadcast.controller, { context, nonce: "other" }),
    ).toBeNull();
    const cmd = await session.command({ kind: "draw" });
    await expect(
      p.visitor.mutation(broadcast.observe, { ...cmd, context }),
    ).rejects.toThrow("active");
  },
);

test("an ineligible event keeps emergency revocation reachable without showing assignment details", async () => {
  const f = await pairedBroadcast();
  const row = await f.stage();
  await f.approve();
  await f.take();
  const p = await f.phone();
  await p.grant();
  const controller = await p.claim();
  const pending = await controller.command({ kind: "draw" });
  // Simulate an ineligible row before cleanup. Normal visibility changes
  // immediately retire the entire source, including the grant.
  await f.t.run((ctx) =>
    ctx.db.patch(f.tournamentId, { visibility: "unlisted" }),
  );
  const state = await f.desk();
  expect(state.unavailable).toBeTruthy();
  expect(state.control).toStrictEqual({
    assignmentId: row.assignmentId,
    role: "coverage",
    staffId: p.staffId,
    status: "unavailable",
    assignment: null,
  });
  expect(state.preview.assignment).toBeNull();
  expect(state.program.assignment).toBeNull();
  expect(await p.view()).toBeNull();
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await f.organizer.mutation(broadcast.revokeOperator, {
    ...f.event,
    sourceId: state.source!.sourceId,
    controlRevision: state.controlRevision,
    assignmentId: state.control!.assignmentId,
  });
  expect((await f.desk()).control).toBeNull();
  await f.t.run((ctx) =>
    ctx.db.patch(f.tournamentId, { visibility: "public" }),
  );
  await expect(p.visitor.mutation(broadcast.observe, pending)).rejects.toThrow(
    "active",
  );
});
