import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const {
  lifecycle,
  registrationFields: privacy,
  registrations: roster,
  eventStaff,
  rounds,
} = api.tournaments;
const required = { publisher: "required", eligibility: "required" } as const;
const answers = { publisherId: "SYN-0042", eligible: true };
async function setup(
  fields: Doc<"tournaments">["registrationFields"] | null = required,
  approval = false,
  isTestEvent = false,
) {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const other = t.withIdentity(playerIdentity(2));
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Synthetic qualifier",
      isTestEvent,
      format: "standard",
      playerCapacity: 16,
      startDate: Date.UTC(2027, 2, 1, 12),
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  const event = { tournamentId };
  if (fields) {
    const config = {
      ...event,
      registrationFields: { expected: null, next: fields },
      registrationRequiresApproval: approval,
    };
    await owner.mutation(lifecycle.updateTournamentSetup, config);
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, config),
    ).rejects.toThrow("changed");
  }
  await owner.mutation(lifecycle.publishTournament, event);
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, event);
  const records = () =>
    t.run((ctx) =>
      ctx.db
        .query("registrationAnswers")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(20),
    );
  return { t, owner, player, other, event, tournament, records };
}

test("fields default off and freeze at publication, optional fields allow omission but never arbitrary data", async () => {
  const { owner, event, player, records } = await setup(null);
  await expect(
    owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      registrationFields: { expected: null, next: required },
    }),
  ).rejects.toThrow("locked");
  await expect(
    player.mutation(roster.registerSelf, { ...event, answers }),
  ).rejects.toThrow("does not collect");
  await player.mutation(roster.registerSelf, event);
  expect(await records()).toEqual([]);
  const optional = await setup({ publisher: "optional", eligibility: "off" });
  for (const publisherId of [
    "",
    "@example.test",
    "a".repeat(33),
    "2001-01-02",
    "=cmd",
  ]) {
    await expect(
      optional.player.mutation(roster.registerSelf, {
        ...optional.event,
        answers: { publisherId },
      }),
    ).rejects.toThrow("publisher ID");
  }
  await expect(
    optional.player.mutation(roster.registerSelf, {
      ...optional.event,
      answers,
    }),
  ).rejects.toThrow("does not collect");
  await optional.player.mutation(roster.registerSelf, optional.event);
  expect(await optional.records()).toEqual([]);
});

test("only the holder can share, revoke and erase, and only current owners can see the shared record", async () => {
  const { t, owner, player, other, event, tournament, records } = await setup();
  const registrationId = await player.mutation(roster.registerSelf, {
    ...event,
    answers,
  });
  const target = { registrationId };
  const mine = await player.query(privacy.mine, target);
  expect(mine).toMatchObject({ shared: false, answers });
  const version = { ...target, answerId: mine!.answerId, revision: 0 };
  await other.mutation(api.users.upsertMe, {});
  for (const client of [t, other, owner]) {
    expect(await client.query(privacy.mine, target)).toBeNull();
    expect(await client.query(privacy.shared, target)).toBeNull();
    await expect(
      client.mutation(privacy.decide, { ...version, decision: "share" }),
    ).rejects.toThrow();
  }
  await player.mutation(privacy.decide, { ...version, decision: "share" });
  expect(await owner.query(privacy.shared, target)).toEqual(answers);
  expect(await other.query(privacy.shared, target)).toBeNull();
  for (const [index, role] of (
    ["judge", "scorekeeper", "coverage"] as const
  ).entries()) {
    const visitor = t.withIdentity(playerIdentity(index + 3));
    await visitor.mutation(api.users.upsertMe, {});
    const code = await visitor.mutation(eventStaff.issueCode, {});
    await owner.mutation(eventStaff.assign, { ...event, code, role });
    expect(await visitor.query(privacy.shared, target)).toBeNull();
    expect(await visitor.query(privacy.mine, target)).toBeNull();
  }
  const paginationOpts = { numItems: 10, cursor: null };
  const results = [
    await t.query(lifecycle.getPublicTournament, {
      publicCode: tournament.publicCode,
    }),
    await player.query(roster.getMyRegistration, event),
    await owner.query(roster.listRegistrationPage, {
      ...event,
      paginationOpts,
    }),
    await owner.query(roster.searchRegistrations, {
      ...event,
      search: "Player",
    }),
    await t.run((ctx) => ctx.db.query("tournamentAuditEvents").take(20)),
    await t.run((ctx) => ctx.db.get(registrationId)),
  ];
  expect(JSON.stringify(results)).not.toMatch(/SYN-0042|eligible"|answerId/);
  await rawSeed(
    t,
    "Simulate immediate owner demotion between subscription updates",
    async (ctx) => {
      const member = await ctx.db
        .query("organizationMemberships")
        .withIndex("by_organizationId", (q) =>
          q.eq("organizationId", tournament.organizationId),
        )
        .first();
      await ctx.db.patch(member!._id, { role: "staff" });
    },
  );
  expect(await owner.query(privacy.shared, target)).toBeNull();
  await player.mutation(privacy.decide, {
    ...version,
    revision: 1,
    decision: "withdraw",
  });
  await expect(
    player.mutation(privacy.decide, { ...version, decision: "share" }),
  ).rejects.toThrow("changed");
  expect(await player.query(privacy.mine, target)).toMatchObject({
    shared: false,
  });
  await player.mutation(privacy.decide, {
    ...version,
    revision: 2,
    decision: "delete",
  });
  expect(await records()).toEqual([]);
  expect(await player.query(roster.getMyRegistration, event)).toMatchObject({
    entryStatus: "confirmed",
  });
});

test("review keeps one filing, rejected and cancelled seats require fresh answers without inheriting consent", async () => {
  const { t, owner, event, player, records } = await setup(required, true);
  await expect(player.mutation(roster.registerSelf, event)).rejects.toThrow(
    "publisher ID",
  );
  await expect(
    player.mutation(roster.registerSelf, {
      ...event,
      answers: { ...answers, eligible: false },
    }),
  ).rejects.toThrow("eligibility");
  const registrationId = await player.mutation(roster.registerSelf, {
    ...event,
    answers,
  });
  const target = { registrationId };
  const mine = await player.query(privacy.mine, target);
  const choice = {
    ...target,
    answerId: mine!.answerId,
    revision: 0,
    decision: "share" as const,
  };
  await player.mutation(privacy.decide, choice);
  await owner.mutation(roster.waitlistRegistration, target);
  await owner.mutation(roster.approveRegistration, target);
  expect(await owner.query(privacy.shared, target)).toEqual(answers);
  await owner.mutation(roster.rejectRegistration, target);
  expect(await records()).toEqual([]);
  await expect(
    owner.mutation(roster.approveRegistration, target),
  ).rejects.toThrow("publisher ID");
  await owner.mutation(roster.approveRegistration, { ...target, answers });
  expect(await owner.query(privacy.shared, target)).toBeNull();
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  expect(await records()).toEqual([]);
  await expect(
    owner.mutation(roster.reinstateRegistration, target),
  ).rejects.toThrow("publisher ID");
  await expect(player.mutation(roster.registerSelf, event)).rejects.toThrow(
    "publisher ID",
  );
  expect(
    await player.mutation(roster.registerSelf, { ...event, answers }),
  ).toBe(registrationId);
  await expect(player.mutation(privacy.decide, choice)).rejects.toThrow(
    "changed",
  );
  await t.mutation(internal.tournaments.registrationFields.expire, {
    answerId: choice.answerId,
  });
  expect(await player.query(privacy.mine, target)).toMatchObject({
    shared: false,
  });
});

test("staff enrollment, claim and late admission enforce intake without consenting or overwriting", async () => {
  const { owner, event, player, records } = await setup();
  const guest = { ...event, displayName: "Synthetic guest" };
  const email = { ...event, email: playerIdentity(1).email };
  await expect(owner.mutation(roster.addGuest, guest)).rejects.toThrow(
    "publisher ID",
  );
  await expect(owner.mutation(roster.enrollPlayer, email)).rejects.toThrow(
    "publisher ID",
  );
  const registrationId = await owner.mutation(roster.enrollPlayer, {
    ...email,
    answers,
  });
  await owner.mutation(roster.addGuest, { ...guest, answers });
  expect(
    await player.mutation(roster.registerSelf, {
      ...event,
      answers: { ...answers, publisherId: "OTHER" },
    }),
  ).toBe(registrationId);
  expect(await player.query(privacy.mine, { registrationId })).toMatchObject({
    answers,
    shared: false,
  });
  await owner.mutation(rounds.startTournament, event);
  const late = { ...event, player: { displayName: "Late guest" } };
  await expect(owner.query(roster.previewLateEntry, late)).rejects.toThrow(
    "publisher ID",
  );
  const valid = { ...event, player: { ...late.player, answers } };
  const expected = await owner.query(roster.previewLateEntry, valid);
  expect(JSON.stringify(expected)).not.toContain(answers.publisherId);
  await expect(
    owner.mutation(roster.admitLatePlayer, {
      ...late,
      expected,
      reason: "Delay",
    }),
  ).rejects.toThrow("publisher ID");
  await owner.mutation(roster.admitLatePlayer, {
    ...valid,
    expected,
    reason: "Delay",
  });
  expect((await records()).map((row) => row.shared)).toEqual([
    false,
    false,
    false,
  ]);
});

test("a copy takes policy only and terminal events hide answers before archive cleanup", async () => {
  const { t, owner, event, player, records } = await setup();
  const registrationId = await player.mutation(roster.registerSelf, {
    ...event,
    answers,
  });
  const { revision } = await owner.query(
    lifecycle.previewTournamentCopy,
    event,
  );
  const copy = await owner.mutation(lifecycle.cloneTournament, {
    ...event,
    revision,
    date: "2027-03-08",
    decklistDeadline: null,
    refundDeadline: null,
  });
  expect(
    (await t.run((ctx) => ctx.db.get(copy.tournamentId)))?.registrationFields,
  ).toEqual(required);
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").take(10)),
  ).toHaveLength(1);
  await owner.mutation(lifecycle.cancelTournament, event);
  expect(await player.query(privacy.mine, { registrationId })).toBeNull();
  await t.mutation(internal.tournaments.lifecycle.archiveEntries, event);
  expect(await records()).toEqual([]);
});

test("early applications survive months of review, waitlisting and postponement, then expire even if abandoned", async () => {
  vi.useFakeTimers();
  try {
    const day = 86400000;
    const start = Date.UTC(2027, 2, 1, 12);
    vi.setSystemTime(start - 180 * day);
    const { t, event, player, owner, records } = await setup(required, true);
    const registrationId = await player.mutation(roster.registerSelf, {
      ...event,
      answers,
    });
    const target = { registrationId };
    const mine = await player.query(privacy.mine, target);
    await player.mutation(privacy.decide, {
      ...target,
      answerId: mine!.answerId,
      revision: 0,
      decision: "share",
    });
    async function advance(days: number) {
      await vi.advanceTimersByTimeAsync(days * day);
      await t.finishInProgressScheduledFunctions();
    }
    await advance(60);
    await owner.mutation(roster.waitlistRegistration, target);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: start + 30 * day,
    });
    await advance(150);
    expect(await owner.query(privacy.shared, target)).toEqual(answers);
    await owner.mutation(roster.approveRegistration, target);
    expect(await player.query(privacy.mine, target)).toMatchObject({
      answers,
      shared: true,
    });
    await advance(8);
    expect(await records()).toEqual([]);
    expect(await player.query(roster.getMyRegistration, event)).toMatchObject({
      entryStatus: "confirmed",
    });
  } finally {
    vi.useRealTimers();
  }
});

test("an owner can erase a guest filing on request without seeing its values or affecting admission", async () => {
  const { owner, other, player, records, event } = await setup();
  const registrationId = await owner.mutation(roster.addGuest, {
    ...event,
    displayName: "Guest",
    answers,
  });
  const target = { registrationId };
  const answerId = await owner.query(privacy.removable, target);
  expect(answerId).toBeTruthy();
  expect(await owner.query(privacy.shared, target)).toBeNull();
  await other.mutation(api.users.upsertMe, {});
  expect(await other.query(privacy.removable, target)).toBeNull();
  const args = { ...target, answerId: answerId! };
  await expect(
    other.mutation(privacy.removeStaffAnswers, args),
  ).rejects.toThrow();
  await owner.mutation(privacy.removeStaffAnswers, args);
  await expect(
    owner.mutation(privacy.removeStaffAnswers, args),
  ).rejects.toThrow();
  expect(await records()).toEqual([]);
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, event);
  expect(tournament.confirmedRegistrationCount).toBe(1);
  const self = await player.mutation(roster.registerSelf, {
    ...event,
    answers,
  });
  expect(
    await owner.query(privacy.removable, { registrationId: self }),
  ).toBeNull();
});

test("withdrawal erases a shared application immediately and the one-year cap survives indefinite postponement", async () => {
  vi.useFakeTimers();
  try {
    const day = 86400000;
    const { owner, t, player, event, records } = await setup(required, true);
    const registrationId = await player.mutation(roster.registerSelf, {
      ...event,
      answers,
    });
    const target = { registrationId };
    const mine = await player.query(privacy.mine, target);
    await player.mutation(privacy.decide, {
      ...target,
      answerId: mine!.answerId,
      revision: 0,
      decision: "share",
    });
    await cancelRegistrationAsPlayer(player, event.tournamentId);
    expect(await owner.query(privacy.shared, target)).toBeNull();
    expect(await records()).toEqual([]);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: Date.now() + 500 * day,
    });
    await player.mutation(roster.registerSelf, { ...event, answers });
    await vi.advanceTimersByTimeAsync(364 * day);
    await t.finishInProgressScheduledFunctions();
    expect(await records()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2 * day);
    await t.finishInProgressScheduledFunctions();
    expect(await records()).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("completion hides and purges shared answers even while the entry stays in results", async () => {
  const { owner, event, player, t, records } = await setup();
  const registrationId = await player.mutation(roster.registerSelf, {
    ...event,
    answers,
  });
  const target = { registrationId };
  const record = await player.query(privacy.mine, target);
  await player.mutation(privacy.decide, {
    ...target,
    answerId: record!.answerId,
    revision: 0,
    decision: "share",
  });
  for (let n = 1; n <= 3; n++)
    await owner.mutation(roster.addGuest, {
      ...event,
      displayName: "Synthetic " + n,
      answers,
    });
  await owner.mutation(rounds.startTournament, event);
  for (let n = 1; n <= 3; n++) {
    if (n > 1) await owner.mutation(rounds.generateNextRound, event);
    await playOutCurrentRound(t, event.tournamentId);
  }
  expect(await owner.query(privacy.shared, target)).toEqual(answers);
  await owner.mutation(lifecycle.completeTournament, event);
  expect(await owner.query(privacy.shared, target)).toBeNull();
  expect(await player.query(privacy.mine, target)).toBeNull();
  await t.mutation(internal.tournaments.lifecycle.archiveEntries, event);
  expect(await records()).toEqual([]);
  expect(await player.query(roster.getMyRegistration, event)).toMatchObject({
    entryStatus: "confirmed",
  });
});

test("test player generation cannot bypass required fields, and hard deletion removes the side table", async () => {
  const { owner, event, player, records } = await setup(required, false, true);
  await expect(
    owner.mutation(api.tournaments.testing.seedTestPlayers, {
      ...event,
      count: 1,
    }),
  ).rejects.toThrow("individually");
  await player.mutation(roster.registerSelf, { ...event, answers });
  expect(await records()).toHaveLength(1);
  await owner.mutation(lifecycle.deleteTournament, event);
  expect(await records()).toEqual([]);
});
