import { expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import * as registrationModel from "./model/registrations";
import {
  organizerReinstate,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
  playOutCurrentRound,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const {
  registrations: roster,
  lifecycle,
  rounds,
  playerMeeting,
} = api.tournaments;
const arrival = { kind: "checked_in" } as const;
const include = { kind: "override", reason: "Delayed train" } as const;

async function event(
  playerCount = 2,
  phases?: Parameters<typeof seedTournamentWithPlayers>[1]["phases"],
) {
  const t = createConvexTest();
  const { tournamentId, registrationIds: ids } =
    await seedTournamentWithPlayers(t, { name: "Door", playerCount, phases });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  const configure = (enabled: boolean, confirmDisable = false) =>
    owner.mutation(roster.setCheckInEnabled, {
      ...args,
      enabled,
      confirmDisable,
    });
  const record = (
    registrationId: Id<"tournamentRegistrations">,
    decision: NonNullable<
      Doc<"tournamentRegistrations">["attendance"]
    > | null = arrival,
    expectedRevision = 0,
  ) =>
    owner.mutation(roster.setAttendance, {
      ...args,
      registrationId,
      expectedRevision,
      decision,
    });
  const summary = () => owner.query(roster.getAttendance, args);
  const board = () => owner.query(rounds.getPairingsBoard, args);
  const start = () => owner.mutation(rounds.startTournament, args);
  const events = async () =>
    (
      await owner.query(api.tournaments.auditLog.listAuditEvents, {
        ...args,
        paginationOpts: { numItems: 100, cursor: null },
      })
    ).page.filter((row) => row.event.type === "attendance_changed");
  return {
    t,
    owner,
    args,
    ids,
    record,
    configure,
    summary,
    board,
    start,
    events,
  };
}

test("16 of 17 block meeting and direct start, then promotion after seating blocks pairing alone", async () => {
  const { t, owner, args, ids, record, configure, summary, board, start } =
    await event(17, [
      { phaseOrder: 1, phaseRoundMode: "dynamic", playerMeeting: true },
    ]);
  expect((await board()).nextStep).toMatchObject({ ready: true });
  await configure(true);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    playerCapacity: 18,
    registrationRequiresApproval: true,
  });
  const registrationId = await t
    .withIdentity(playerIdentity(18))
    .mutation(roster.registerSelf, args);
  await expect(record(registrationId)).rejects.toThrow("active player");
  await owner.mutation(roster.waitlistRegistration, { registrationId });
  await expect(record(registrationId)).rejects.toThrow("active player");
  for (const id of ids.slice(1)) await record(id);
  expect(await summary()).toMatchObject({
    checkedIn: 16,
    included: 0,
    awaiting: 1,
  });
  const pending = await board();
  expect(pending.awaitingCheckIn).toBe(1);
  expect(pending.nextStep).toMatchObject({
    ready: false,
    reason: "1 player is awaiting check-in",
  });
  const phase = { phaseId: pending.phases[0].phase._id };
  const meet = () => owner.mutation(playerMeeting.startPlayerMeeting, phase);
  await expect(meet()).rejects.toThrow("awaiting check-in");
  await expect(start()).rejects.toThrow("awaiting check-in");
  await record(ids[0], include);
  expect(await summary()).toMatchObject({
    checkedIn: 16,
    included: 1,
    awaiting: 0,
  });
  await meet();
  await expect(configure(false, true)).rejects.toThrow(
    "before the first meeting",
  );
  const seats = () => owner.query(playerMeeting.listPlayerMeetingSeats, phase);
  const snapshot = await seats();
  await owner.mutation(roster.approveRegistration, { registrationId });
  expect((await board()).nextStep).toMatchObject({
    kind: "startTournament",
    ready: false,
    reason: "1 player is awaiting check-in",
  });
  await expect(start()).rejects.toThrow("awaiting check-in");
  await record(registrationId);
  await record(ids[0], arrival, 1);
  expect(await seats()).toEqual(snapshot);
  await start();
  await expect(record(ids[0], null, 2)).rejects.toThrow("closed");
});

test("guest claims preserve a seat, overrides cannot supply names, and neither attendance nor reasons reach players", async () => {
  const { t, owner, args, record, configure, summary, board, start } =
    await event(0);
  await configure(true);
  const guest = await owner.mutation(roster.addGuest, {
    ...args,
    displayName: playerIdentity(1).name,
  });
  const enrolled = await owner.mutation(roster.enrollPlayer, {
    ...args,
    email: playerIdentity(1).email,
  });
  await record(guest);
  await expect(record(enrolled, { ...include, reason: "  " })).rejects.toThrow(
    "reason",
  );
  await record(enrolled, include);
  await expect(start()).rejects.toThrow("needs a name");
  const player = t.withIdentity(playerIdentity(1));
  await player.mutation(api.users.upsertMe, {});
  expect(await summary()).toMatchObject({
    checkedIn: 1,
    included: 1,
    awaiting: 0,
  });
  const mine = await player.query(roster.getMyRegistration, args);
  expect(mine?._id).toBe(enrolled);
  expect(mine).not.toHaveProperty("attendance");
  const { tournament } = await board();
  const page = await player.query(lifecycle.getPublicTournament, {
    publicCode: tournament.publicCode,
  });
  expect(page?.tournament).toBeDefined();
  expect(page?.tournament).not.toHaveProperty("checkInEnabled");
  expect(JSON.stringify([page, mine])).not.toContain(include.reason);
  const matches = await owner.query(roster.searchRegistrations, {
    ...args,
    search: playerIdentity(1).name,
  });
  expect(matches.map((row) => row.registration._id).sort()).toEqual(
    [guest, enrolled].sort(),
  );
  await expect(player.query(roster.getAttendance, args)).rejects.toThrow(
    "Unauthorized",
  );
  await start();
});

test("disable keeps decisions, disallow stale undo even after an ABA change, invalidate on seat exit", async () => {
  const { t, owner, args, ids, record, configure, summary, events } =
    await event();
  const [id, rejected] = ids;
  await configure(true);
  await record(id);
  await record(id);
  await expect(configure(false)).rejects.toThrow("Confirm");
  await configure(false, true);
  await expect(record(rejected)).rejects.toThrow("closed");
  await configure(true);
  expect(await summary()).toMatchObject({ checkedIn: 1, awaiting: 1 });
  await record(id, null, 1);
  await record(id, null, 1);
  await record(id, include, 2);
  await expect(record(id, null, 1)).rejects.toThrow("changed");
  await record(id, arrival, 3);
  await expect(record(id, null, 1)).rejects.toThrow("changed");
  expect(await events()).toHaveLength(4);
  await owner.mutation(roster.rejectRegistration, { registrationId: rejected });
  await expect(record(rejected)).rejects.toThrow("active player");
  await organizerDrop(owner, id);
  const journal = await owner.query(api.tournaments.auditLog.listAuditEvents, {
    ...args,
    paginationOpts: { numItems: 10, cursor: null },
  });
  expect(journal.page[0].event).toMatchObject({
    type: "registration_cancelled",
    voidedAttendance: "checked_in",
  });
  await expect(record(id)).rejects.toThrow("active player");
  expect(
    await t.withIdentity(playerIdentity(1)).mutation(roster.registerSelf, args),
  ).toBe(id);
  expect(await summary()).toMatchObject({
    checkedIn: 0,
    included: 0,
    awaiting: 1,
  });
  await expect(record(id, include, 4)).rejects.toThrow("changed");
  await record(id, include, 5);
  await owner.mutation(lifecycle.cancelTournament, args);
  await expect(record(id, null, 6)).rejects.toThrow("closed");
});

test("totals read the roster only where staff can see them", async () => {
  const { t, args, ids, record, configure, summary, start } = await event();
  const scans = async () => {
    const reads = vi.spyOn(registrationModel, "activeRegistrations");
    try {
      const totals = await summary();
      return { totals, scans: reads.mock.calls.length };
    } finally {
      reads.mockRestore();
    }
  };
  const off = { checkInEnabled: false, checkedIn: 0, awaiting: 0 };

  // Check-in was never turned on.
  expect(await scans()).toMatchObject({ totals: off, scans: 0 });
  // Turned on and off again before anyone checked in.
  await configure(true);
  await configure(false);
  expect(await scans()).toMatchObject({ totals: off, scans: 0 });
  await configure(true);
  await record(ids[0]);
  expect(await scans()).toMatchObject({
    totals: { checkInEnabled: true, checkedIn: 1, awaiting: 1 },
    scans: 1,
  });
  // Turned off again: the kept decisions stay visible until play starts.
  await configure(false, true);
  expect(await scans()).toMatchObject({
    totals: { ...off, checkedIn: 1, awaiting: 1, canConfigure: true },
    scans: 1,
  });
  await start();
  expect(await scans()).toMatchObject({
    totals: { ...off, canConfigure: false },
    scans: 0,
  });
  await playOutCurrentRound(t, args.tournamentId);
  expect((await scans()).scans).toBe(0);
});

test("bracket-first rewind reviews current seats only", async () => {
  const { owner, args, ids, record, configure, summary, start } = await event(
    4,
    [
      {
        phaseOrder: 1,
        phaseType: "single_elimination",
        phaseRoundMode: "dynamic",
      },
    ],
  );
  await configure(true);
  await expect(start()).rejects.toThrow("4 players");
  for (const id of ids) await record(id);
  await start();
  await owner.mutation(rounds.rewindLatestRound, args);
  const late = await owner.mutation(roster.addGuest, {
    ...args,
    displayName: "Late guest",
  });
  expect(await summary()).toMatchObject({
    checkedIn: 4,
    awaiting: 1,
    canRecord: true,
    canConfigure: false,
  });
  await expect(start()).rejects.toThrow("1 player");
  await record(late);
  await start();
});

test("later phases don't repeat check-in", async () => {
  const { t, owner, args, ids, record, configure, start, board } = await event(
    4,
    [
      { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 },
      { phaseOrder: 2, phaseRoundMode: "dynamic", playerMeeting: true },
    ],
  );
  await configure(true);
  for (const id of ids) await record(id);
  await start();
  await playOutCurrentRound(t, args.tournamentId);
  const { nextStep, phases } = await board();
  expect(nextStep).toMatchObject({ kind: "startPlayerMeeting", ready: true });
  await owner.mutation(playerMeeting.startPlayerMeeting, {
    phaseId: phases[1].phase._id,
  });
  await owner.mutation(rounds.generateNextRound, args);
});

test("awaiting list and search find the oldest active entrant beyond page one", async () => {
  const { owner, args, ids, record, configure } = await event(101);
  await configure(true);
  const paginationOpts = { numItems: 100, cursor: null };
  const page = await owner.query(roster.listRegistrationPage, {
    ...args,
    paginationOpts,
  });
  expect(page.page.map((row) => row.registration._id)).not.toContain(ids[0]);
  const filter = "awaiting_check_in" as const;
  const tag = ids[0].slice(0, 8);
  const tagged = await owner.query(roster.searchRegistrations, {
    ...args,
    search: "#" + tag,
    filter,
  });
  expect(tagged.map((row) => row.registration._id).sort()).toEqual(
    ids.filter((id) => id.startsWith(tag)).sort(),
  );
  expect(tagged.length).toBeLessThan(ids.length);
  const first = await owner.query(roster.listRegistrationPage, {
    ...args,
    paginationOpts,
    filter,
  });
  const last = await owner.query(roster.listRegistrationPage, {
    ...args,
    paginationOpts: { ...paginationOpts, cursor: first.continueCursor },
    filter,
  });
  expect(last.page.map((row) => row.registration._id)).toEqual([ids[0]]);
  for (const id of ids.slice(1)) await record(id);
  const waiting = await owner.query(roster.listRegistrationPage, {
    ...args,
    paginationOpts,
    filter,
  });
  expect(waiting.page.map((row) => row.registration._id)).toEqual([ids[0]]);
  for (const search of ["Player", "#" + ids[0].slice(0, 8)]) {
    const matches = await owner.query(roster.searchRegistrations, {
      ...args,
      filter,
      search,
    });
    expect(matches.map((row) => row.registration._id)).toEqual([ids[0]]);
  }
});

test.each(["admin", "staff"] as const)(
  "%s can resolve attendance and start, and loses access immediately on revocation",
  async (role) => {
    const { t, owner, args, ids, board, events } = await event();
    const { organizationId } = (await board()).tournament;
    const staff = t.withIdentity(playerIdentity(9));
    const userId = await staff.mutation(api.users.upsertMe, {});
    const membershipId = await rawSeed(
      t,
      "Provide an active teammate without sending an invitation",
      (ctx) =>
        ctx.db.insert("organizationMemberships", {
          organizationId,
          userId,
          role,
          status: "active",
          updatedAt: Date.now(),
        }),
    );
    const otherId = await owner.mutation(lifecycle.createTournamentWithPhases, {
      organizationId,
      name: "Other",
      startDate: Date.now(),
      playerCapacity: 16,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    });
    await staff.mutation(roster.setCheckInEnabled, { ...args, enabled: true });
    await staff.mutation(roster.setCheckInEnabled, {
      tournamentId: otherId,
      enabled: true,
    });
    await staff.mutation(lifecycle.publishTournament, {
      tournamentId: otherId,
    });
    const write = {
      ...args,
      registrationId: ids[0],
      expectedRevision: 0,
      decision: include,
    };
    await expect(
      staff.mutation(roster.setAttendance, { ...write, tournamentId: otherId }),
    ).rejects.toThrow("active player");
    await staff.mutation(roster.setAttendance, write);
    expect((await events())[0]).toMatchObject({
      actorUserId: userId,
      actorName: playerIdentity(9).name,
      _creationTime: expect.any(Number),
      event: {
        player: { registrationId: ids[0] },
        previous: null,
        decision: include,
      },
    });
    await staff.mutation(roster.setAttendance, {
      ...write,
      expectedRevision: 1,
      decision: null,
    });
    await staff.mutation(roster.setAttendance, {
      ...write,
      expectedRevision: 2,
      decision: arrival,
    });
    await staff.mutation(roster.setAttendance, {
      ...write,
      registrationId: ids[1],
    });
    await rawSeed(t, "Simulate revocation in another session", (ctx) =>
      ctx.db.patch("organizationMemberships", membershipId, {
        status: "inactive",
      }),
    );
    await expect(
      staff.mutation(roster.setAttendance, {
        ...write,
        expectedRevision: 3,
        decision: null,
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(staff.mutation(rounds.startTournament, args)).rejects.toThrow(
      "Unauthorized",
    );
    await expect(staff.query(roster.getAttendance, args)).rejects.toThrow(
      "Unauthorized",
    );
    await rawSeed(t, "Reactivate the same membership", (ctx) =>
      ctx.db.patch("organizationMemberships", membershipId, {
        status: "active",
      }),
    );
    await staff.mutation(rounds.startTournament, args);
    expect(await events()).toHaveLength(4);
  },
);

test("racing staff and start commit a single decision and never pair an unresolved field", async () => {
  const { t, args, ids, record, configure, start, summary, events, board } =
    await event();
  const { organizationId } = (await board()).tournament;
  const teammate = t.withIdentity(playerIdentity(42));
  const userId = await teammate.mutation(api.users.upsertMe, {});
  await rawSeed(t, "Second staff member at the door", (ctx) =>
    ctx.db.insert("organizationMemberships", {
      organizationId,
      userId,
      role: "staff",
      status: "active",
      updatedAt: Date.now(),
    }),
  );
  await configure(true);
  await record(ids[0]);
  const outcomes = await Promise.allSettled([
    record(ids[1]),
    teammate.mutation(roster.setAttendance, {
      ...args,
      registrationId: ids[1],
      expectedRevision: 0,
      decision: include,
    }),
    start(),
  ]);
  expect(
    outcomes.slice(0, 2).filter((result) => result.status === "fulfilled"),
  ).toHaveLength(1);
  if (outcomes[2].status === "rejected") {
    expect(String(outcomes[2].reason)).toContain("awaiting check-in");
    await start();
  }
  const totals = await summary();
  expect(totals.canRecord).toBe(false);
  expect(totals.checkedIn + totals.included).toBe(2);
  expect(totals.awaiting).toBe(0);
  expect(await events()).toHaveLength(2);
});

test("the field at start stays frozen until rewind and reinstatement requires a fresh decision", async () => {
  const { owner, args, ids, configure, summary, record, start } =
    await event(4);
  await configure(true);
  for (const id of ids) await record(id);
  await start();
  const registrationId = ids[0];
  await organizerDrop(owner, registrationId);
  expect(await summary()).toMatchObject({
    checkedIn: 4,
    awaiting: 0,
    frozenAtStart: true,
  });
  await owner.mutation(rounds.rewindLatestRound, args);
  await organizerReinstate(owner, registrationId);
  expect(await summary()).toMatchObject({
    checkedIn: 3,
    awaiting: 1,
    frozenAtStart: false,
  });
  await expect(start()).rejects.toThrow("awaiting check-in");
  await record(registrationId, include, 2);
  await start();
});
