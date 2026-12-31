import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { cutoffQualifiers } from "./model/cutoffs";
import { profileStanding } from "./model/playerResults";
import type { Doc } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  reviewReinstatement,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const {
  lifecycle,
  entrantImport: imports,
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
  phaseTotalRounds = 3,
) {
  const t = createConvexTest(true);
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
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds }],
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
  async function filingVersion() {
    const { page } = await owner.query(roster.listRegistrationPage, {
      ...event,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(page).toHaveLength(1);
    expect(page[0].filingVersion).toBeTypeOf("number");
    return page[0].filingVersion!;
  }
  return { t, owner, player, other, event, tournament, records, filingVersion };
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
    await t.run((ctx) => ctx.db.get("tournamentRegistrations", registrationId)),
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
      await ctx.db.patch("organizationMemberships", member!._id, {
        role: "staff",
      });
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
  const { t, owner, event, player, records, filingVersion } = await setup(
    required,
    true,
  );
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
  ).rejects.toThrow("Review the rejection");
  const reversal = { ...target, filingVersion: await filingVersion() };
  await expect(
    owner.mutation(roster.approveRegistration, { ...reversal, answers: {} }),
  ).rejects.toThrow("publisher ID");
  await owner.mutation(roster.approveRegistration, { ...reversal, answers });
  expect(await owner.query(privacy.shared, target)).toBeNull();
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  expect(await records()).toEqual([]);
  const restore = {
    ...target,
    filingVersion: await filingVersion(),
    expectedRevision: (await player.query(roster.getMyRegistration, event))!
      .admissionRevision,
  };
  await expect(
    owner.mutation(roster.reinstateRegistration, { ...restore, answers: {} }),
  ).rejects.toThrow("publisher ID");
  await owner.mutation(roster.reinstateRegistration, { ...restore, answers });
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  const reentry = {
    ...event,
    expectedRevision: (await player.query(roster.getMyRegistration, event))!
      .admissionRevision,
  };
  await expect(
    owner.mutation(roster.reinstateRegistration, {
      ...restore,
      expectedRevision: reentry.expectedRevision,
      answers,
    }),
  ).rejects.toThrow("Review the cancellation");
  expect(await records()).toEqual([]);
  await expect(player.mutation(roster.registerSelf, reentry)).rejects.toThrow(
    "publisher ID",
  );
  expect(
    await player.mutation(roster.registerSelf, { ...reentry, answers }),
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
    (await t.run((ctx) => ctx.db.get("tournaments", copy.tournamentId)))
      ?.registrationFields,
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

test("exhausting sharing grants cannot block revocation or deletion", async () => {
  const { player, event, records } = await setup();
  const registrationId = await player.mutation(roster.registerSelf, {
    ...event,
    answers,
  });
  const answerId = (await records())[0]._id;
  const decide = (
    revision: number,
    decision: "share" | "withdraw" | "delete",
  ) =>
    player.mutation(privacy.decide, {
      registrationId,
      answerId,
      revision,
      decision,
    });
  await expect(decide(0, "withdraw")).rejects.toThrow("changed");
  for (let revision = 0; revision < 40; revision += 2) {
    await decide(revision, "share");
    await decide(revision + 1, "withdraw");
  }
  await expect(decide(40, "share")).rejects.toMatchObject({
    data: { kind: "RateLimited", name: "shareRegistration" },
  });
  await decide(40, "delete");
  expect(await records()).toEqual([]);
});

test("stale approval cannot reverse rejection when every field is optional", async () => {
  const { owner, player, event, records, filingVersion } = await setup(
    { publisher: "off", eligibility: "optional" },
    true,
  );
  const registrationId = await player.mutation(roster.registerSelf, event);
  const target = { registrationId };
  await owner.mutation(roster.rejectRegistration, target);
  await expect(
    owner.mutation(roster.approveRegistration, target),
  ).rejects.toThrow("Review the rejection");
  expect(
    (await player.query(roster.getMyRegistration, event))?.entryStatus,
  ).toBe("rejected");
  const reviewed = { ...target, filingVersion: await filingVersion() };
  await owner.mutation(roster.approveRegistration, {
    ...reviewed,
    answers: {},
  });
  expect(
    (await player.query(roster.getMyRegistration, event))?.entryStatus,
  ).toBe("confirmed");
  expect(await records()).toEqual([]);
  await owner.mutation(roster.rejectRegistration, target);
  const replacement = { ...target, filingVersion: await filingVersion() };
  expect(replacement.filingVersion).not.toBe(reviewed.filingVersion);
  await expect(
    owner.mutation(roster.approveRegistration, {
      ...reviewed,
      answers: { eligible: true },
    }),
  ).rejects.toThrow("Review the rejection");
  expect(await records()).toEqual([]);
  await owner.mutation(roster.approveRegistration, {
    ...replacement,
    answers: { eligible: true },
  });
  expect(await records()).toHaveLength(1);
});

test.each([true, false])(
  "blind deletion does not disclose optional eligibility through Claim, supplied=%s",
  async (supplied) => {
    const { owner, player, event, records } = await setup({
      publisher: "off",
      eligibility: "optional",
    });
    const enrollment = {
      ...event,
      email: playerIdentity(1).email,
      answers: supplied ? { eligible: true } : {},
    };
    const registrationId = await owner.mutation(
      roster.enrollPlayer,
      enrollment,
    );
    const target = { registrationId };
    const token = await owner.query(privacy.removable, target);
    expect(token).toBeTruthy();
    await player.mutation(roster.registerSelf, { ...event, claimOnly: true });
    expect(await owner.query(privacy.removable, target)).toBe(token);
    expect(await owner.query(privacy.shared, target)).toBeNull();
    const record = await player.query(privacy.mine, target);
    expect(!!record).toBe(supplied);
    if (record)
      await player.mutation(privacy.decide, {
        ...target,
        answerId: record.answerId,
        revision: record.revision,
        decision: "delete",
      });
    expect(await owner.query(privacy.removable, target)).toBe(token);
    expect(await records()).toEqual([]);
    const erase = { ...target, token: token! };
    await owner.mutation(privacy.removeStaffAnswers, erase);
    expect(await owner.query(privacy.removable, target)).toBeNull();
    await cancelRegistrationAsPlayer(player, event.tournamentId);
    expect(
      await owner.mutation(roster.enrollPlayer, {
        ...enrollment,
        expectedRevision: (await player.query(roster.getMyRegistration, event))!
          .admissionRevision,
        answers: { eligible: true },
      }),
    ).toBe(registrationId);
    expect(await owner.query(privacy.removable, target)).not.toBe(token);
    await expect(
      owner.mutation(privacy.removeStaffAnswers, erase),
    ).rejects.toThrow("no longer");
    expect(await records()).toHaveLength(1);
  },
);

test("an owner can erase a guest filing on request without seeing its values or affecting admission", async () => {
  const { owner, other, player, records, event } = await setup();
  const registrationId = await owner.mutation(roster.addGuest, {
    ...event,
    displayName: "Guest",
    answers,
  });
  const target = { registrationId };
  const token = await owner.query(privacy.removable, target);
  expect(token).toBeTruthy();
  expect(await owner.query(privacy.shared, target)).toBeNull();
  await other.mutation(api.users.upsertMe, {});
  expect(await other.query(privacy.removable, target)).toBeNull();
  const args = { ...target, token: token! };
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
    await player.mutation(roster.registerSelf, {
      ...event,
      answers,
      expectedRevision: (await player.query(roster.getMyRegistration, event))!
        .admissionRevision,
    });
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

const csvHeader = "name,email,eligibility,publisher_id\r\n";
test.each([false, true])(
  "CSV maps private answers and enforces atomic review and replay, late=%s",
  async (late) => {
    const { t, owner, player, event, records } = await setup();
    const preview = (csv: string) =>
      owner.query(imports.preview, { ...event, csv });
    const confirm = (csv: string, token: string) =>
      owner.mutation(imports.confirm, {
        ...event,
        csv,
        token,
        reason: late ? "Delay" : undefined,
      });
    if (late) {
      for (let i = 0; i < 4; i++)
        await owner.mutation(roster.addGuest, {
          ...event,
          displayName: "Original " + i,
          answers: { ...answers, publisherId: "SYN-OLD" + i },
        });
      await owner.mutation(rounds.startTournament, event);
      await playOutCurrentRound(t, event.tournamentId);
    }
    const baseline = await records();
    const invalid =
      csvHeader +
      [
        "Good,,yes,SYN-ONE",
        "No ID,,yes,",
        "Missing,,,SYN-TWO",
        "Invalid,,not-confirmed,SYN-THREE",
        "Wrong,,yes,SYN@FOUR",
        "Repeat,,yes,SYN-ONE",
        "Shifted,SYN-FIVE,yes",
        "Extra,,yes,SYN-SIX,consent",
        "Hidden,SYN-SEVEN,yes,",
      ].join("\r\n");
    const blocked = await preview(invalid);
    expect(blocked.columns).toEqual(["eligibility", "publisher_id"]);
    expect(blocked.rows.map((r) => r.status)).toEqual([
      "ready",
      ...Array(8).fill("error"),
    ]);
    expect(blocked.rows[1].detail).toContain("publisher ID");
    expect(blocked.rows[2].detail).toContain("eligibility");
    expect(blocked.rows[5].detail).toContain("line 2");
    expect(JSON.stringify(blocked)).not.toMatch(
      /SYN[-@]|not-confirmed|consent/,
    );
    await expect(confirm(invalid, blocked.token)).rejects.toThrow("Fix errors");
    const omitted = "name,email\nNo answers,";
    const missing = await preview(omitted);
    expect(missing.rows[0].status).toBe("error");
    await expect(confirm(omitted, missing.token)).rejects.toThrow("Fix errors");
    expect(await records()).toEqual(baseline);

    const csv =
      csvHeader +
      '"Guest, River",player1@example.test,YES,SYN-007\nAnother,,yes,SYN-008\nRepeated,PLAYER1@example.test,yes,SYN-009';
    const review = await preview(csv);
    expect(review.rows.map((r) => r.status)).toEqual([
      "ready",
      "ready",
      "duplicate",
    ]);
    expect(JSON.stringify(review)).not.toMatch(/SYN-|YES|shared/);
    expect(Boolean(review.late)).toBe(late);
    expect(await records()).toEqual(baseline);
    await expect(
      confirm(csv.replace("SYN-007", "SYN-999"), review.token),
    ).rejects.toThrow("changed");
    expect(await confirm(csv, review.token)).toBe(2);
    await expect(confirm(csv, review.token)).rejects.toThrow("changed");
    const imported = (await records()).slice(baseline.length);
    expect(imported.map((r) => r.answers.publisherId)).toEqual([
      "SYN-007",
      "SYN-008",
    ]);
    expect(
      imported.every((r) => r.answers.eligible && !r.shared && r.staffFiled),
    ).toBe(true);
    const registrationId = imported[0].registrationId;
    const target = { registrationId };
    const seat = await t.run((ctx) =>
      ctx.db.get("tournamentRegistrations", registrationId),
    );
    expect(seat?.entryFeeExempt).toBe(true);
    expect(seat?.lateEntry?.roundIds.length).toBe(late ? 1 : undefined);
    expect(await owner.query(privacy.shared, target)).toBeNull();
    // No cross-file ID lookup, even for the organization owner. A duplicate
    // identity must still pass required-field checks before being skipped.
    const probe = await preview(
      csvHeader + "Unrelated,,yes,SYN-007\nAnother,,yes,",
    );
    expect(probe.rows.map((r) => r.status)).toEqual(["ready", "error"]);
    expect(probe.rows[1].detail).toContain("publisher ID");
    await player.mutation(api.users.upsertMe, {});
    const mine = await player.query(privacy.mine, target);
    expect(mine).toMatchObject({
      shared: false,
      answers: { publisherId: "SYN-007", eligible: true },
    });
    await player.mutation(privacy.decide, {
      ...target,
      answerId: mine!.answerId,
      revision: 0,
      decision: "share",
    });
    const replay = csv.replace("SYN-007", "SYN-888");
    const again = await preview(replay);
    expect(again.rows.every((r) => r.status === "duplicate")).toBe(true);
    await expect(confirm(replay, again.token)).rejects.toThrow("Fix errors");
    expect(await owner.query(privacy.shared, target)).toEqual(mine!.answers);
    const paginationOpts = { numItems: 30, cursor: null };
    const surfaces = [
      await owner.query(roster.listRegistrationPage, {
        ...event,
        paginationOpts,
      }),
      await owner.query(api.tournaments.auditLog.listAuditEvents, {
        ...event,
        paginationOpts,
      }),
      await t.run((ctx) => ctx.db.query("domainEvents").take(30)),
      await t.run((ctx) => ctx.db.query("roundStandings").take(30)),
      await owner.query(lifecycle.previewTournamentCopy, event),
    ];
    expect(JSON.stringify(surfaces)).not.toMatch(
      /SYN-|publisherId|staffFiled|answerId/,
    );
    const { revision, registrationFields } = await owner.query(
      lifecycle.previewTournamentCopy,
      event,
    );
    expect(registrationFields).toEqual(required);
    const copy = await owner.mutation(lifecycle.cloneTournament, {
      ...event,
      revision,
      date: "2027-03-08",
      decklistDeadline: null,
      refundDeadline: null,
    });
    const draft = await t.run((ctx) =>
      ctx.db.get("tournaments", copy.tournamentId),
    );
    expect(draft).toMatchObject({
      registrationFields: required,
      confirmedRegistrationCount: 0,
    });
    expect(
      await t.run((ctx) =>
        ctx.db
          .query("registrationAnswers")
          .withIndex("by_tournamentId", (q) =>
            q.eq("tournamentId", copy.tournamentId),
          )
          .first(),
      ),
    ).toBeNull();
  },
);

test("CSV rejects sharing, disabled and repeated headers, permits optional omission and resets consent on reuse", async () => {
  const { owner, event, records, player } = await setup({
    publisher: "optional",
    eligibility: "off",
  });
  const preview = (csv: string) =>
    owner.query(imports.preview, { ...event, csv });
  for (const extra of [
    "sharing",
    "consent",
    "eligibility",
    "publisher_id,publisher_id",
    "birthdate",
    "document",
  ]) {
    await expect(
      preview("name,email," + extra + "\nWrong,,yes"),
    ).rejects.toThrow();
  }
  const legacy = "name,email\nName only,";
  expect(
    await owner.mutation(imports.confirm, {
      ...event,
      csv: legacy,
      token: (await preview(legacy)).token,
    }),
  ).toBe(1);
  expect(await records()).toEqual([]);
  const registrationId = await player.mutation(roster.registerSelf, {
    ...event,
    answers: { publisherId: "SYN-BEFORE" },
  });
  const mine = await player.query(privacy.mine, { registrationId });
  await player.mutation(privacy.decide, {
    registrationId,
    answerId: mine!.answerId,
    revision: 0,
    decision: "share",
  });
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  const csv =
    "name,email,Publisher_ID\n,player1@example.test,SYN-AFTER\nGuest,,";
  const reviewed = await preview(csv);
  expect(reviewed.rows[0].detail).toContain("Reuse cancelled");
  expect(
    await owner.mutation(imports.confirm, {
      ...event,
      csv,
      token: reviewed.token,
    }),
  ).toBe(2);
  expect(await player.query(privacy.mine, { registrationId })).toMatchObject({
    shared: false,
    answers: { publisherId: "SYN-AFTER" },
  });
  expect(await owner.query(privacy.shared, { registrationId })).toBeNull();
  expect(await records()).toHaveLength(1);
});

test("100 configured CSV admissions stay within transaction limits", async () => {
  const { t, owner, event } = await setup();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    playerCapacity: 100,
  });
  const csv =
    csvHeader +
    Array.from(
      { length: 100 },
      (_, i) => `Entrant ${i},player${i}@example.test,yes,SYN-${i}`,
    ).join("\n");
  const { token } = await owner.query(imports.preview, { ...event, csv });
  expect(await owner.mutation(imports.confirm, { ...event, csv, token })).toBe(
    100,
  );
  expect(
    await t.run((ctx) => ctx.db.query("registrationAnswers").take(101)),
  ).toHaveLength(100);
});

test("Claim links an existing filing only, preserves revocation and cannot revive a released seat", async () => {
  const { t, owner, event, tournament, records } = await setup();
  const identity = { ...playerIdentity(1), emailVerified: true };
  const player = t.withIdentity(identity);
  const claim = { ...event, claimOnly: true };
  const { publicCode } = tournament;
  const page = (client: typeof player) =>
    client.query(lifecycle.getPublicTournament, { publicCode });
  await expect(
    player.mutation(roster.registerSelf, { ...claim, answers }),
  ).rejects.toThrow("no longer available");
  expect(await records()).toEqual([]);
  const registrationId = await owner.mutation(roster.enrollPlayer, {
    ...event,
    email: identity.email,
    answers,
  });
  const target = { registrationId };
  const [filing] = await records();
  const unverified = t.withIdentity({ ...identity, emailVerified: false });
  await unverified.mutation(api.users.upsertMe, {});
  expect((await page(unverified))?.joinAccess.canClaim).toBe(false);
  await expect(unverified.mutation(roster.registerSelf, claim)).rejects.toThrow(
    "no longer available",
  );
  expect(await unverified.query(privacy.mine, target)).toBeNull();
  const before = await page(player);
  expect(before?.joinAccess.canClaim).toBe(true);
  expect(JSON.stringify(before)).not.toMatch(
    /SYN-0042|publisherId|eligible"|answerId/,
  );
  expect(await player.mutation(roster.registerSelf, claim)).toBe(
    registrationId,
  );
  expect(await owner.query(privacy.shared, target)).toBeNull();
  expect(await player.query(privacy.mine, target)).toEqual({
    answers,
    answerId: filing._id,
    revision: 0,
    shared: false,
  });
  const version = { ...target, answerId: filing._id };
  await player.mutation(privacy.decide, {
    ...version,
    revision: 0,
    decision: "share",
  });
  expect(await owner.query(privacy.shared, target)).toEqual(answers);
  await player.mutation(privacy.decide, {
    ...version,
    revision: 1,
    decision: "withdraw",
  });
  for (const args of [
    claim,
    event,
    { ...claim, answers: { publisherId: "STALE" } },
  ]) {
    await player.mutation(api.users.upsertMe, {});
    expect(await player.mutation(roster.registerSelf, args)).toBe(
      registrationId,
    );
  }
  expect(await records()).toEqual([{ ...filing, revision: 2, shared: false }]);
  expect(await owner.query(privacy.shared, target)).toBeNull();
  await player.mutation(privacy.decide, {
    ...version,
    revision: 2,
    decision: "delete",
  });
  expect(await player.mutation(roster.registerSelf, claim)).toBe(
    registrationId,
  );
  expect(await records()).toEqual([]);
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  const released = await t.run((ctx) =>
    ctx.db.get("tournamentRegistrations", registrationId),
  );
  expect(released?.claimedGuestSeat).toBeUndefined();
  expect(released?.intakeChecked).toBeUndefined();
  expect(released?.factVersion).toBe(2);
  await expect(
    player.mutation(roster.registerSelf, { ...claim, answers }),
  ).rejects.toThrow("no longer available");
  const reentry = { ...event, expectedRevision: released?.admissionRevision };
  await expect(player.mutation(roster.registerSelf, reentry)).rejects.toThrow(
    "publisher ID",
  );
  await expect(
    player.mutation(roster.registerSelf, {
      ...reentry,
      answers: { publisherId: "SYN-NEW" },
    }),
  ).rejects.toThrow("eligibility");
  const fresh = { ...answers, publisherId: "SYN-NEW" };
  expect(
    await player.mutation(roster.registerSelf, { ...reentry, answers: fresh }),
  ).toBe(registrationId);
  expect(await player.query(privacy.mine, target)).toMatchObject({
    answers: fresh,
    revision: 0,
    shared: false,
  });
  await expect(player.mutation(roster.registerSelf, claim)).rejects.toThrow(
    "no longer available",
  );
  await expect(
    player.mutation(privacy.decide, {
      ...version,
      revision: 0,
      decision: "share",
    }),
  ).rejects.toThrow("changed");
  expect(await owner.query(privacy.shared, target)).toBeNull();
});

test("an optional CSV admission with no answers stays empty through sign-in and stale registration retries", async () => {
  const { owner, player, records, event } = await setup({
    publisher: "optional",
    eligibility: "optional",
  });
  const file = { ...event, csv: "name,email\n,player1@example.test" };
  const { token } = await owner.query(imports.preview, file);
  await owner.mutation(imports.confirm, { ...file, token });
  await player.mutation(api.users.upsertMe, {});
  const seat = await player.query(roster.getMyRegistration, event);
  expect(seat?.entryStatus).toBe("confirmed");
  const registrationId = seat!._id;
  await player.mutation(api.users.upsertMe, {});
  expect(
    await player.mutation(roster.registerSelf, { ...event, claimOnly: true }),
  ).toBe(registrationId);
  expect(
    await player.mutation(roster.registerSelf, { ...event, answers }),
  ).toBe(registrationId);
  expect(await player.query(privacy.mine, { registrationId })).toBeNull();
  expect(await owner.query(privacy.shared, { registrationId })).toBeNull();
  expect(await records()).toEqual([]);
  expect((await owner.query(imports.preview, file)).rows[0].status).toBe(
    "duplicate",
  );
});

test("approved standings keep ranks private until release while CSV claims, names and rewind follow the current seat", async () => {
  const { t, owner, player, other, event, tournament, records } = await setup();
  const { publicResults, player: entrant } = api.tournaments;
  const page = { publicCode: tournament.publicCode };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
    standingsAudience: "event",
    pairingsAudience: "event",
  });
  await owner.mutation(lifecycle.updatePairingsAutoPublish, {
    ...event,
    autoPublishPairings: false,
  });
  const load = async (rows: string[], late = false) => {
    const file = { ...event, csv: csvHeader + rows.join("\n") };
    const review = await owner.query(imports.preview, file);
    expect(review.rows.every((r) => r.status === "ready")).toBe(true);
    expect(
      await owner.mutation(imports.confirm, {
        ...file,
        token: review.token,
        reason: late ? "Transit delay" : undefined,
      }),
    ).toBe(rows.length);
    expect(
      (await owner.query(imports.preview, file)).rows.every(
        (r) => r.status === "duplicate",
      ),
    ).toBe(true);
  };
  await load([
    ",player1@example.test,yes,SYN-ONE",
    "Event alias,player2@example.test,yes,SYN-TWO",
    "River,,yes,SYN-THREE",
    "Morgan,,yes,SYN-FOUR",
  ]);
  const [one, two] = await records();
  const target = { registrationId: one.registrationId };
  const claim = { ...event, claimOnly: true };
  expect(await player.mutation(roster.registerSelf, claim)).toBe(
    one.registrationId,
  );
  const version = { ...target, answerId: one._id };
  await player.mutation(privacy.decide, {
    ...version,
    revision: 0,
    decision: "share",
  });
  expect(await owner.query(privacy.shared, target)).toEqual(one.answers);
  const standings = async () =>
    (await t.query(publicResults.getPublicStandings, page))?.standings;
  const mine = () => player.query(entrant.getLatestStandings, event);

  const first = await owner.mutation(rounds.startTournament, event);
  // The same owner can see a shared filing, but the F2 prize sheet must
  // depend only on the released standings, even while that grant is active.
  type Scope = "round" | "phase" | "final";
  const sheet = (roundId: typeof first, scope: Scope, expectedToken?: string) =>
    owner.query(rounds.getStandingsCsv, {
      ...event,
      roundId,
      scope,
      expectedToken,
      requestKey: "qualifier",
    });
  const download = async (
    roundId: typeof first,
    count: number,
    scope: Scope = "round",
  ) => {
    const preview = await sheet(roundId, scope);
    expect(preview?.count).toBe(count);
    expect(preview).not.toHaveProperty("rows");
    const result = await sheet(roundId, scope, preview!.token);
    expect(result?.rows).toHaveLength(count);
    for (const row of result!.rows!) {
      expect(Object.keys(row).sort()).toEqual([
        "gameWinPct",
        "matchDraws",
        "matchLosses",
        "matchPoints",
        "matchWins",
        "opponentGameWinPct",
        "opponentMatchWinPct",
        "player",
        "rank",
      ]);
    }
    expect(JSON.stringify([preview, result])).not.toMatch(
      /SYN-|publisherId|eligible"|staffFiled|staffFilingToken|answerId|intakeChecked|shared"|@example.test|Late alias|Event alias/,
    );
    return result!;
  };
  const preview = (roundId: typeof first) =>
    owner.query(rounds.previewStandings, { roundId });
  const release = (roundId: typeof first, expectedToken: string) =>
    owner.mutation(rounds.releaseStandings, { roundId, expectedToken });
  await playOutCurrentRound(t, event.tournamentId);
  const held = (await preview(first))!;
  expect(held.rows).toHaveLength(4);
  expect(await sheet(first, "round")).toBeNull();
  expect(await standings()).toBeNull();
  expect(await mine()).toBeNull();
  await other.mutation(api.users.upsertMe, {});
  expect(await other.mutation(roster.registerSelf, claim)).toBe(
    two.registrationId,
  );
  expect(await other.query(entrant.getLatestStandings, event)).toBeNull();
  expect(await other.query(privacy.mine, target)).toBeNull();
  expect(
    await owner.query(privacy.shared, { registrationId: two.registrationId }),
  ).toBeNull();
  // The Claim replaced the imported name staff had reviewed.
  await expect(release(first, held.token)).rejects.toThrow("changed");
  const claimed = (await preview(first))!;
  expect(claimed.rows).toEqual(
    held.rows.map((row) =>
      row.name === "Event alias" ? { ...row, name: "Player 2" } : row,
    ),
  );
  await release(first, claimed.token);
  const initialSheet = await download(first, 4);
  expect(await owner.query(privacy.shared, target)).toEqual(one.answers);
  const approved = (await standings())!;
  expect(approved.rows).toEqual(claimed.rows);
  expect(
    (await other.query(entrant.getLatestStandings, event))?.rows.find(
      (r) => r.isMe,
    )?.name,
  ).toBe("Player 2");

  // Importing two late rows must leave the published four-player table intact.
  const second = await owner.mutation(rounds.generateNextRound, event);
  await playOutCurrentRound(t, event.tournamentId);
  const old = (await preview(second))!;
  await load(
    ["Late alias,player3@example.test,yes,SYN-FIVE", "Lane,,yes,SYN-SIX"],
    true,
  );
  expect(await standings()).toEqual(approved);
  expect(await sheet(first, "round", initialSheet.token)).toEqual(initialSheet);
  expect(await sheet(second, "round")).toBeNull();
  await expect(release(second, old.token)).rejects.toThrow("changed");
  const late = t.withIdentity({
    ...playerIdentity(3),
    name: "Late account",
  });
  const lateId = await late.mutation(roster.registerSelf, claim);
  expect(
    await late.query(privacy.mine, { registrationId: lateId }),
  ).toMatchObject({ shared: false, answers: { publisherId: "SYN-FIVE" } });
  const frozen = await late.query(entrant.getLatestStandings, event);
  expect(frozen?.roundNumber).toBe(1);
  expect(frozen?.rows).toHaveLength(4);
  expect(frozen?.rows.some((r) => r.isMe)).toBe(false);

  // Account names follow sign-in, whether staff named the claimed entry
  // before play or during it.
  const beforeRename = (await preview(second))!;
  const renamed = t.withIdentity({
    ...playerIdentity(1),
    name: "Current name",
  });
  await renamed.mutation(api.users.upsertMe, {});
  await t
    .withIdentity({ ...playerIdentity(2), name: "Second name" })
    .mutation(api.users.upsertMe, {});
  await expect(release(second, beforeRename.token)).rejects.toThrow("changed");
  const current: Record<string, string> = {
    "Player 1": "Current name",
    "Player 2": "Second name",
  };
  const expected = approved.rows.map((row) => ({
    ...row,
    name: current[row.name!] ?? row.name,
  }));
  expect((await standings())?.rows).toEqual(expected);
  const revised = (await preview(second))!;
  expect(revised.rows).toHaveLength(6);
  expect(revised.rows.map((row) => row.name).sort()).toEqual([
    "Current name",
    "Lane",
    "Late account",
    "Morgan",
    "River",
    "Second name",
  ]);
  await release(second, revised.token);
  const releasedSheet = await download(second, 6);
  expect(
    releasedSheet.rows!.map((row) => row.player.replace(/ #\d+$/, "")),
  ).toEqual(revised.rows.map((row) => row.name));
  expect((await standings())?.rows).toEqual(revised.rows);

  // Reopening round two promotes round one and revokes the newer approval.
  const third = await owner.mutation(rounds.generateNextRound, event);
  expect(
    (await t.query(publicResults.getPublicMatches, { ...page, roundId: third }))
      ?.round?.roundId,
  ).toBe(second);
  await renamed.mutation(privacy.decide, {
    ...version,
    revision: 1,
    decision: "withdraw",
  });
  expect(await sheet(second, "round", releasedSheet.token)).toEqual(
    releasedSheet,
  );
  // The historical round keeps its stored names until rewind promotes
  // it. Promotion refreshes the account stamp without changing scores.
  const historicalSheet = await download(first, 4);
  expect(historicalSheet.rows).toEqual(initialSheet.rows);
  expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(second);
  expect(await sheet(second, "round", releasedSheet.token)).toBeNull();
  expect(await sheet(first, "round", historicalSheet.token)).toBeNull();
  const earlier = await download(first, 4);
  expect(earlier.rows).toEqual(
    historicalSheet.rows!.map((row) => ({
      ...row,
      player: row.player.replace(/^Player [12](?= #)/, (n) => current[n]),
    })),
  );
  expect(earlier.rows!.map((row) => row.player)).toContainEqual(
    expect.stringMatching(/^Current name #\d+$/),
  );
  expect(await standings()).toEqual({ ...approved, rows: expected });
  expect((await mine())?.roundNumber).toBe(1);
  expect((await mine())?.rows.find((row) => row.isMe)?.name).toBe(
    "Current name",
  );
  expect(
    await owner.query(rounds.listRoundStandings, { roundId: second }),
  ).toEqual([]);
  const live = await owner.query(rounds.listRoundStandings, { roundId: first });
  expect(live).toHaveLength(6);
  expect(live.map((row) => row.playerName)).toContain("Current name");
  const historical = await t.query(publicResults.getPublicMatches, {
    ...page,
    roundId: first,
  });
  expect(
    historical?.matches.flatMap((m) => m.players.map((p) => p.name)).sort(),
  ).toEqual(["Event alias", "Morgan", "Player 1", "River"]);
  await owner.mutation(rounds.completeRound, { roundId: second });
  expect(await sheet(second, "round")).toBeNull();
  await expect(release(second, revised.token)).rejects.toThrow("changed");
  expect((await standings())?.rows).toEqual(expected);
  expect(await owner.query(privacy.shared, target)).toBeNull();
  expect(await renamed.query(privacy.mine, target)).toMatchObject({
    shared: false,
    revision: 2,
    answers: one.answers,
  });
  const paper = await owner.query(rounds.getRoundPrint, {
    ...event,
    roundId: second,
    kind: "standings",
    requestKey: "preview",
  });
  expect(paper?.kind).toBe("standings");
  const replacement = await preview(second);
  expect(replacement?.rows).toHaveLength(6);

  // Competitive dropout keeps the seat and filing. The late player's
  // status and record are absent from the four-player approved snapshot.
  await organizerDrop(owner, lateId);
  await expect(
    owner.mutation(roster.reinstateRegistration, {
      ...(await reviewReinstatement(owner, lateId)),
      answers,
    }),
  ).rejects.toThrow("does not collect");
  expect(
    await t.run((ctx) => ctx.db.get("tournamentRegistrations", lateId)),
  ).toMatchObject({
    intakeChecked: true,
    claimedGuestSeat: true,
    factVersion: 3,
    participationStatus: "dropped",
  });
  expect(
    await late.query(privacy.mine, { registrationId: lateId }),
  ).toMatchObject({ shared: false, answers: { publisherId: "SYN-FIVE" } });
  const finalRound = await owner.mutation(rounds.generateNextRound, event);
  await playOutCurrentRound(t, event.tournamentId);
  await owner.mutation(lifecycle.completeTournament, event);
  expect(await late.query(privacy.mine, { registrationId: lateId })).toBeNull();
  const profile = (
    await late.query(api.users.getPublicPlayerResults, {
      publicCode: String((await late.query(api.users.me, {}))!.publicCode),
      paginationOpts: { cursor: null, numItems: 5 },
    })
  ).page[0];
  expect(profile?.registrationStatus).toBeNull();
  expect(profile).not.toHaveProperty("finalRank");
  expect(profile).not.toHaveProperty("matchPoints");
  expect((await standings())?.rows).toEqual(expected);
  const surfaces = [
    replacement,
    profile,
    held,
    approved,
    frozen,
    revised,
    historical,
    live,
    paper,
    await mine(),
    await t.run((ctx) => ctx.db.query("roundStandings").take(20)),
    await t.run((ctx) => ctx.db.query("domainEvents").take(60)),
  ];
  expect(JSON.stringify(surfaces)).not.toMatch(
    /SYN-|publisherId|eligible"|staffFiled|answerId|intakeChecked|@example.test|Late alias/,
  );
  expect(await sheet(finalRound, "final")).toBeNull();
  const finalReview = (await preview(finalRound))!;
  await release(finalRound, finalReview.token);
  const phaseSheet = await download(finalRound, 6, "phase");
  const finalSheet = await download(finalRound, 6, "final");
  expect(finalSheet.rows).toEqual(phaseSheet.rows);
  expect(await renamed.query(privacy.mine, target)).toBeNull();
});

test("Swiss rewind skips an unapproved round and keeps CSV filings through deferred cleanup", async () => {
  vi.useFakeTimers();
  try {
    const day = 86400000;
    vi.setSystemTime(Date.UTC(2027, 2, 1, 12) - 180 * day);
    const { t, owner, event, tournament, player, other } = await setup(
      required,
      false,
      false,
      4,
    );
    const { publicResults, player: entrant } = api.tournaments;
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      playerCapacity: 1026,
      reviewStandings: true,
    });
    const importRows = async (rows: string[], reason?: string) => {
      const file = { ...event, csv: csvHeader + rows.join("\n") };
      const { token } = await owner.query(imports.preview, file);
      expect(
        await owner.mutation(imports.confirm, { ...file, token, reason }),
      ).toBe(rows.length);
      return { ...file, token, reason };
    };
    const early = await importRows([",player1@example.test,yes,SYN-EARLY"]);
    const claim = { ...event, claimOnly: true };
    const registrationId = await player.mutation(roster.registerSelf, claim);
    const target = { registrationId };
    const filing = (await player.query(privacy.mine, target))!;
    expect(filing.answers.publisherId).toBe("SYN-EARLY");
    await vi.advanceTimersByTimeAsync(179 * day);
    await t.finishInProgressScheduledFunctions();
    expect(await player.query(privacy.mine, target)).toEqual(filing);

    // Keep within the enrollment bucket and file cap. Swiss seat cleanup
    // is deferred above 512 players. Snapshots are retained above 1,024.
    for (let base = 1; base <= 1023; base += 100) {
      await vi.advanceTimersByTimeAsync(11 * 60000);
      await importRows(
        Array.from(
          { length: Math.min(100, 1024 - base) },
          (_, i) => "Guest " + (base + i) + ",,yes,SYN-" + (base + i),
        ),
      );
    }
    const first = await owner.mutation(rounds.startTournament, event);
    const finish = () => playOutCurrentRound(t, event.tournamentId);
    const next = () => owner.mutation(rounds.generateNextRound, event);
    const preview = (roundId: typeof first) =>
      owner.query(rounds.previewStandings, { roundId });
    const release = (roundId: typeof first, expectedToken: string) =>
      owner.mutation(rounds.releaseStandings, { roundId, expectedToken });
    const mine = () => player.query(entrant.getLatestStandings, event);
    await finish();
    await release(first, (await preview(first))!.token);
    const approved = (await mine())!;
    expect(approved.rows).toHaveLength(1024);
    const second = await next();
    await finish();
    const stale = (await preview(second))!;
    const late = await importRows(
      ["Desk alias,player2@example.test,yes,SYN-LATE", "Walk up,,yes,SYN-WALK"],
      "Transit delay",
    );
    await expect(release(second, stale.token)).rejects.toThrow("changed");
    const lateTarget = {
      registrationId: await other.mutation(roster.registerSelf, claim),
    };
    const lateFiling = await other.query(privacy.mine, lateTarget);
    expect(lateFiling).toMatchObject({
      answers: { publisherId: "SYN-LATE" },
      shared: false,
    });
    expect(await mine()).toEqual(approved);
    const third = await next();
    await finish();
    const reviewed = (await preview(third))!;
    await release(third, reviewed.token);
    const fourth = await next();
    await t
      .withIdentity({ ...playerIdentity(1), name: "Current" })
      .mutation(api.users.upsertMe, {});
    await t
      .withIdentity({ ...playerIdentity(2), name: "Account only" })
      .mutation(api.users.upsertMe, {});
    const retiredSeat = () =>
      t.run((ctx) =>
        ctx.db
          .query("tournamentMatchPlayers")
          .withIndex(
            "by_tournamentRoundId_and_tournamentMatchId_and_playerId",
            (q) => q.eq("tournamentRoundId", fourth),
          )
          .first(),
      );
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(third);
    expect(await retiredSeat()).not.toBeNull();
    expect((await mine())?.rows.find((r) => r.isMe)?.name).toBe("Current");
    // A second rename must reach the promoted round, even with the newer
    // invalid snapshot still present and the old seat waiting for deletion.
    const renamed = t.withIdentity({
      ...playerIdentity(1),
      name: "After rewind",
    });
    await renamed.mutation(api.users.upsertMe, {});
    const rows = approved.rows.map((row) =>
      row.isMe ? { ...row, name: "After rewind" } : row,
    );
    const checkReplays = async () => {
      for (const input of [early, late]) {
        await expect(owner.mutation(imports.confirm, input)).rejects.toThrow(
          "changed",
        );
      }
      const replay = await owner.query(imports.preview, {
        ...event,
        csv: late.csv,
      });
      expect(replay.rows.map((r) => r.status)).toEqual([
        "duplicate",
        "duplicate",
      ]);
      await expect(
        t.withIdentity(playerIdentity(3)).mutation(roster.registerSelf, claim),
      ).rejects.toThrow("no longer available");
      expect(await renamed.mutation(roster.registerSelf, claim)).toBe(
        registrationId,
      );
    };
    const checkFirstRelease = async () => {
      expect(await mine()).toEqual({ ...approved, rows });
      const visible = await t.query(publicResults.getPublicStandings, {
        publicCode: tournament.publicCode,
      });
      expect(visible?.standings?.rows).toEqual(
        rows.map(({ isMe: _isMe, ...row }) => row),
      );
      expect(await renamed.query(privacy.mine, target)).toEqual(filing);
      expect(await other.query(privacy.mine, lateTarget)).toEqual(lateFiling);
      expect(await owner.query(privacy.shared, lateTarget)).toBeNull();
    };
    await checkFirstRelease();
    await checkReplays();
    expect(await retiredSeat()).not.toBeNull();
    const promoted = (await preview(second))!;
    expect(promoted.rows).toHaveLength(1026);
    expect(promoted.rows.some((row) => row.name === "After rewind")).toBe(true);
    expect(promoted.rows.some((row) => row.name === "Account only")).toBe(true);
    expect(JSON.stringify([reviewed, promoted, rows])).not.toMatch(
      /SYN-|publisherId|eligible"|staffFiled|answerId|Desk alias/,
    );
    await owner.mutation(rounds.completeRound, { roundId: third });
    await expect(release(third, reviewed.token)).rejects.toThrow("changed");
    // The newest competitive table determines a cut independently of the
    // earlier release used on profiles. Retired seats contribute no matches.
    const current = (await preview(third))!;
    const checkDerivedResults = async () => {
      const topEight = await t.run(async (ctx) =>
        (
          await cutoffQualifiers(ctx, event.tournamentId, third, {
            kind: "top_X_players",
            playerCount: 8,
          })
        ).map((entry) => entry.playerName),
      );
      expect(topEight).toEqual(current.rows.slice(0, 8).map((row) => row.name));
      const lateProfile = await t.run(async (ctx) =>
        profileStanding(
          ctx,
          (await ctx.db.get("tournaments", event.tournamentId))!,
          lateTarget.registrationId,
        ),
      );
      expect(lateProfile).toBeNull();
      const history = await other.query(entrant.getMyMatchHistory, event);
      expect(history.map((row) => row.roundNumber)).toEqual([1, 2, 3]);
      expect(
        history.filter((row) => row.missedRound).map((row) => row.roundNumber),
      ).toEqual([1, 2]);
      expect(JSON.stringify([topEight, history, current])).not.toMatch(
        /SYN-|publisherId|eligible"|staffFiled|answerId|Desk alias/,
      );
    };
    await checkDerivedResults();
    expect(await retiredSeat()).not.toBeNull();
    // Only run due cleanup jobs. Advancing the entire scheduler would also
    // reach the independent deletion deadlines for private answers.
    await vi.advanceTimersByTimeAsync(1000);
    await t.finishInProgressScheduledFunctions();
    expect(await retiredSeat()).toBeNull();
    await checkFirstRelease();
    await checkReplays();
    await checkDerivedResults();
    expect(await preview(third)).toEqual(current);
    await release(third, current.token);
    expect((await mine())?.rows).toHaveLength(1026);
    expect(await renamed.query(privacy.mine, target)).toEqual(filing);
    expect(
      await t.run(async (ctx) => {
        const filings = await ctx.db
          .query("registrationAnswers")
          .withIndex("by_tournamentId", (q) =>
            q.eq("tournamentId", event.tournamentId),
          )
          .take(1027);
        return {
          count: filings.length,
          unique: new Set(filings.map((f) => f.registrationId)).size,
          shared: filings.some((f) => f.shared),
        };
      }),
    ).toEqual({ count: 1026, unique: 1026, shared: false });
  } finally {
    vi.useRealTimers();
  }
}, 120000);

test.each([false, true])(
  "a delayed filing cannot restore erased answers after withdrawal (approval %s)",
  async (approval) => {
    const { player, owner, event, records } = await setup(required, approval);
    const initial = { ...event, answers };
    const id = await player.mutation(roster.registerSelf, initial);
    const entry = async () =>
      (await player.query(roster.getMyRegistration, event))!;
    await cancelRegistrationAsPlayer(player, event.tournamentId);
    const first = await entry();
    await expect(player.mutation(roster.registerSelf, initial)).rejects.toThrow(
      "changed",
    );
    const enrollment = { ...initial, email: playerIdentity(1).email };
    await expect(
      owner.mutation(roster.enrollPlayer, enrollment),
    ).rejects.toThrow("Re-enroll");
    expect(await records()).toEqual([]);
    expect(await entry()).toEqual(first);
    const reviewed = { ...initial, expectedRevision: first.admissionRevision };
    expect(await player.mutation(roster.registerSelf, reviewed)).toBe(id);
    await cancelRegistrationAsPlayer(player, event.tournamentId);
    await expect(
      player.mutation(roster.registerSelf, reviewed),
    ).rejects.toThrow("changed");
    expect(await records()).toEqual([]);
    const {
      page: [row],
    } = await owner.query(roster.listRegistrationPage, {
      ...event,
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(row.canReenrollByEmail).toBe(true);
    // Restoring would seat them without the fresh answers this asks for.
    expect(row.canRestore).toBeUndefined();
    expect(
      await owner.mutation(roster.enrollPlayer, {
        ...enrollment,
        expectedRevision: row.registration.admissionRevision,
      }),
    ).toBe(id);
  },
);

test("a newly claimed cancelled Guest requires the withdrawal seen in the join preview", async () => {
  const { player, owner, event, tournament, records } = await setup();
  const id = await owner.mutation(roster.enrollPlayer, {
    ...event,
    answers,
    email: playerIdentity(1).email,
  });
  await organizerDrop(owner, id);
  await expect(
    player.mutation(roster.registerSelf, { ...event, answers }),
  ).rejects.toThrow("changed");
  expect(await records()).toEqual([]);
  const page = await player.query(lifecycle.getPublicTournament, {
    publicCode: tournament.publicCode,
  });
  const expectedCancelledFiling = page!.joinAccess.cancelledGuestFiling;
  expect(expectedCancelledFiling).toBeTruthy();
  expect(
    await player.mutation(roster.registerSelf, {
      ...event,
      answers,
      expectedCancelledFiling,
    }),
  ).toBe(id);
});

test("a delayed staff enrollment cannot refile a qualifier after Claim and an address change", async () => {
  const { t, owner, player, event, records } = await setup();
  const email = playerIdentity(1).email;
  const initial = { ...event, email, answers };
  await owner.mutation(roster.enrollPlayer, initial);
  await player.mutation(roster.registerSelf, { ...event, claimOnly: true });
  await cancelRegistrationAsPlayer(player, event.tournamentId);
  const moved = t.withIdentity({
    ...playerIdentity(1),
    email: "moved@example.test",
  });
  await moved.mutation(api.users.upsertMe, {});
  await expect(owner.mutation(roster.enrollPlayer, initial)).rejects.toThrow(
    "previously",
  );
  const preview = await owner.query(imports.preview, {
    ...event,
    csv: `name,email,eligibility,publisher_id\n,${email},yes,SYN-OLD`,
  });
  expect(preview.rows[0].status).toBe("duplicate");
  expect(await records()).toEqual([]);
});
