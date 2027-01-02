import { expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { parseEntrants } from "./model/entrantCsv";
import { createEntryOrder } from "./model/payments";
import { participantRegistrations } from "./model/registrations";
import { seatsTaken, takeSeats } from "./model/seats";
import {
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
  wholeDay,
} from "./specHelpers";
import {
  createConvexTest,
  expectStandingsMatchOracle,
} from "./specHelpers.runtime";

const {
  entrantImport: imports,
  registrations,
  lifecycle,
  rounds,
} = api.tournaments;
const header = "name,email\r\n";
async function event(playerCount = 2) {
  const t = createConvexTest(true);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "CSV",
    playerCount,
    autoPublishPairings: false,
  });
  const owner = t.withIdentity(organizerIdentity);
  const args = { tournamentId };
  const preview = (csv: string) =>
    owner.query(imports.preview, { ...args, csv });
  const confirm = (csv: string, token: string, reason?: string) =>
    owner.mutation(imports.confirm, { ...args, csv, token, reason });
  const field = () =>
    t.run((ctx) => participantRegistrations(ctx, tournamentId));
  return { t, owner, args, preview, confirm, field, registrationIds };
}

test("UTF-8 BOM, CRLF, blank lines, escaped quotes, multiline records and malformed quotes", () => {
  const { records: rows } = parseEntrants(
    '\uFEFF"Name", Email\r\n\r\n"García, ""Jo""",\r\n"A\nB",x@test.dev\rC"x,\n"D"oops,\n"E,',
  );
  expect(rows).toMatchObject([
    { line: 3, name: 'García, "Jo"', email: "" },
    { line: 4, name: "A\nB", email: "x@test.dev" },
    { line: 6, error: expect.stringContaining("Unexpected") },
    { line: 7, error: expect.stringContaining("Unexpected") },
    { line: 8, error: expect.stringContaining("Unclosed") },
  ]);
  for (const invalid of [
    "",
    header,
    "email,name\nb,a",
    "name,email,extra\nA,B,C",
    header + "A,\n".repeat(101),
    header + "é".repeat(33000),
  ])
    expect(() => parseEntrants(invalid)).toThrow();
});

test("both endpoints require organizer access and the exact reviewed file", async () => {
  const { t, args, preview, confirm, field } = await event();
  const csv = header + "Kai,";
  const { token } = await preview(csv);
  for (const caller of [t, t.withIdentity(playerIdentity(1))]) {
    await expect(
      caller.query(imports.preview, { ...args, csv }),
    ).rejects.toThrow();
    await expect(
      caller.mutation(imports.confirm, { ...args, csv, token }),
    ).rejects.toThrow();
  }
  await expect(confirm(header + "Other,", token)).rejects.toThrow("changed");
  expect(await field()).toHaveLength(2);
});

test("errors prevent partial enrollment and duplicates never consume capacity", async () => {
  const { owner, args, preview, confirm, field } = await event();
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    playerCapacity: 3,
  });
  const csv =
    header +
    'One,\nONE,\n,player1@example.test\nTwo,\n,\nMissing\nBad,abc@\nemail@example.test,\n"Two\nlines",\nExtra,,x';
  const { rows, token } = await preview(csv);
  expect(rows.map((r) => r.status)).toEqual([
    "ready",
    "duplicate",
    "duplicate",
    ...Array(7).fill("error"),
  ]);
  expect(rows[3].detail).toContain("seat");
  expect(rows.at(-1)?.line).toBe(12);
  await expect(confirm(csv, token)).rejects.toThrow("Fix errors");
  expect(await field()).toHaveLength(2);
});

test("pre-start enrollment preserves privacy, names, fee exemption and check-in review through claim", async () => {
  const { owner, args, preview, confirm, field, t } = await event(0);
  await owner.mutation(registrations.setCheckInEnabled, {
    ...args,
    enabled: true,
    confirmDisable: false,
  });
  await rawSeed(
    t,
    "Simulate a paid approval event without a Stripe account",
    async (ctx) => {
      await ctx.db.patch("tournaments", args.tournamentId, {
        entryFeeCents: 2000,
        registrationRequiresApproval: true,
      });
    },
  );
  const csv =
    header +
    '  Jo  Lee ,\n"Kelly, Ren",PLAYER3@example.test\n,player4@example.test\n,player3@example.test\njo lee,';
  const reviewed = await preview(csv);
  const claimant = t.withIdentity(playerIdentity(4));
  await claimant.mutation(api.users.upsertMe, {});
  expect(await preview(csv)).toEqual(reviewed);
  expect(reviewed.rows.map((r) => r.status)).toEqual([
    "ready",
    "ready",
    "ready",
    "duplicate",
    "duplicate",
  ]);
  expect(reviewed.rows[2].detail).toContain("Awaiting player details");
  expect(await field()).toHaveLength(0);
  expect(await confirm(csv, reviewed.token)).toBe(3);
  const players = await field();
  expect(players.map((p) => p.playerName)).toEqual([
    "Jo  Lee",
    "Kelly, Ren",
    undefined,
  ]);
  for (const p of players) {
    expect(p).toMatchObject({
      entryFeeExempt: true,
      participationStatus: "active",
    });
    expect(p.attendance).toBeUndefined();
    expect(
      (await t.run((ctx) => ctx.db.get("participants", p.participantId)))
        ?.userId,
    ).toBeUndefined();
  }
  expect(
    await t.run((ctx) => ctx.db.query("paymentOrders").first()),
  ).toBeNull();
  await claimant.mutation(api.users.upsertMe, {});
  await t.withIdentity(playerIdentity(3)).mutation(api.users.upsertMe, {});
  expect((await field()).map((p) => p.playerName)).toEqual([
    "Jo  Lee",
    "Player 3",
    "Player 4",
  ]);
  await expect(owner.mutation(rounds.startTournament, args)).rejects.toThrow(
    "awaiting check-in",
  );
  await t
    .withIdentity({ ...playerIdentity(4), email: "changed@example.test" })
    .mutation(api.users.upsertMe, {});
  expect((await preview(csv)).rows.every((r) => r.status === "duplicate")).toBe(
    true,
  );
});

test("competing previews, replay and fresh imports cannot duplicate a name-only guest", async () => {
  const { preview, confirm, field, owner, args } = await event();
  const csv = header + "Zoë,";
  const { token } = await preview(csv);
  const results = await Promise.allSettled([
    confirm(csv, token),
    confirm(csv, token),
  ]);
  expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  await expect(confirm(csv, token)).rejects.toThrow("changed");
  const again = await preview(header + " ZOE\u0308 ,");
  expect(again.rows[0].status).toBe("duplicate");
  await expect(confirm(header + " ZOE\u0308 ,", again.token)).rejects.toThrow();
  expect(await field()).toHaveLength(3);
  const next = header + "New,";
  const before = await preview(next);
  await owner.mutation(registrations.addGuest, {
    ...args,
    displayName: "Unrelated",
  });
  await expect(confirm(next, before.token)).rejects.toThrow("changed");
});

test("a confirmation for a reused seat cannot undo a later cancellation", async () => {
  const { owner, registrationIds, preview, confirm, field } = await event();
  const csv = header + ",player1@example.test";
  await organizerDrop(owner, registrationIds[0]);
  const first = await preview(csv);
  expect(await confirm(csv, first.token)).toBe(1);
  await organizerDrop(owner, registrationIds[0]);
  const second = await preview(csv);
  expect(second.rows).toEqual(first.rows);
  expect(second.seatsRemaining).toBe(first.seatsRemaining);
  await expect(confirm(csv, first.token)).rejects.toThrow("changed");
  expect(await field()).toHaveLength(1);
  expect(await confirm(csv, second.token)).toBe(1);
  expect((await field()).map((entry) => entry._id)).toContain(
    registrationIds[0],
  );
});

test("cancelling the tournament closes both import steps", async () => {
  const { owner, args, preview, confirm, field } = await event(0);
  const csv = header + "Alex,";
  const { token } = await preview(csv);
  await owner.mutation(lifecycle.cancelTournament, args);
  await expect(preview(csv)).rejects.toThrow("CSV import is closed");
  await expect(confirm(csv, token)).rejects.toThrow("CSV import is closed");
  expect(await field()).toHaveLength(0);
});

test("held and completed rounds invalidate old reviews and apply one audited loss per missed round", async () => {
  const { owner, args, preview, confirm, field, t } = await event(4);
  const csv = header + "Alex,\nBea,bea@example.test";
  const before = await preview(csv);
  const first = await owner.mutation(rounds.startTournament, args);
  await expect(confirm(csv, before.token)).rejects.toThrow("changed");
  expect((await preview(header + ",no@example.test")).rows[0].status).toBe(
    "error",
  );
  const held = await preview(csv);
  expect(held.late?.rounds[0].state).toBe("held");
  await playOutCurrentRound(t, args.tournamentId);
  const second = await owner.mutation(rounds.generateNextRound, args);
  await expect(confirm(csv, held.token, "Traffic")).rejects.toThrow("changed");
  const { late, token } = await preview(csv);
  expect(late?.rounds.map((r) => r.state)).toEqual(["completed", "held"]);
  await expect(confirm(csv, token, "  ")).rejects.toThrow("reason");
  expect(await confirm(csv, token, "Traffic")).toBe(2);
  const lateRows = (await field()).slice(4);
  expect(lateRows.map((p) => p.lateEntry?.seatNumber)).toEqual([5, 6]);
  for (const p of lateRows)
    expect(p.lateEntry?.roundIds).toEqual([first, second]);
  const audit = await owner.query(api.tournaments.auditLog.listAuditEvents, {
    ...args,
    paginationOpts: { numItems: 100, cursor: null },
  });
  expect(
    audit.page.filter(
      ({ event }) =>
        event.type === "player_admitted_late" && event.reason === "Traffic",
    ),
  ).toHaveLength(2);
  await expectStandingsMatchOracle(t, args.tournamentId, first, 1, {
    assertRankOrder: true,
  });
  expect((await preview(csv)).rows.every((r) => r.status === "duplicate")).toBe(
    true,
  );
  await playOutCurrentRound(t, args.tournamentId);
  await owner.mutation(rounds.generateNextRound, args);
  await expect(preview(csv)).rejects.toThrow("closed");
});

test("late CSV keeps dropped and review entries out and blocks a batch on payment review", async () => {
  const { t, owner, args, registrationIds, preview, confirm, field } =
    await event(5);
  await organizerDrop(owner, registrationIds[0]);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    registrationRequiresApproval: true,
  });
  for (const number of [10, 11]) {
    const registrationId = await t
      .withIdentity(playerIdentity(number))
      .mutation(registrations.registerSelf, args);
    if (number === 10)
      await owner.mutation(registrations.waitlistRegistration, {
        registrationId,
      });
  }
  await owner.mutation(rounds.startTournament, args);
  await organizerDrop(owner, registrationIds[1]);
  await rawSeed(
    t,
    "Simulate an unresolved checkout on a cancelled entry without Stripe",
    async (ctx) => {
      await ctx.db.patch("tournaments", args.tournamentId, {
        entryFeeCents: 2000,
      });
      await createEntryOrder(ctx, {
        owner: {
          kind: "tournament",
          event: (await ctx.db.get("tournaments", args.tournamentId))!,
        },
        registration: (await ctx.db.get(
          "tournamentRegistrations",
          registrationIds[0],
        ))!,
        purpose: "registration",
      });
    },
  );
  const csv =
    header +
    "New,\n" +
    [2, 10, 11, 1]
      .map((n) => `Player ${n},${playerIdentity(n).email}`)
      .join("\n");
  const { rows, token } = await preview(csv);
  expect(rows).toMatchObject([
    { status: "ready" },
    { status: "duplicate", detail: expect.stringContaining("Reinstate") },
    { status: "duplicate", detail: expect.stringContaining("waitlisted") },
    { status: "duplicate", detail: expect.stringContaining("pending") },
    { status: "error", detail: expect.stringContaining("payment") },
  ]);
  await expect(confirm(csv, token, "Travel delay")).rejects.toThrow(
    "Fix errors",
  );
  expect(await field()).toHaveLength(4);
});

test("a 100-row pre-start batch charges one enrollment per seat", async () => {
  const { t, owner, args, preview, confirm, field } = await event(0);
  const seats = () => t.run((ctx) => seatsTaken(ctx, args.tournamentId));
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    playerCapacity: 150,
  });
  const batch = (offset: number) =>
    header +
    Array.from(
      { length: 100 },
      (_, i) => `Guest ${i + offset},p${i + offset}@example.test`,
    ).join("\n");
  const csv = batch(0);
  expect(await confirm(csv, (await preview(csv)).token)).toBe(100);
  // Counted once for the whole file, after its last seat.
  expect(await seats()).toBe(100);
  const more = batch(100).split("\n").slice(0, 31).join("\n");
  const next = await preview(more);
  expect(next.seatsRemaining).toBe(50);
  await expect(confirm(more, next.token)).rejects.toMatchObject({
    data: { kind: "RateLimited", name: "enrollPlayer" },
  });
  expect((await preview(more)).seatsRemaining).toBe(50);
  expect(await seats()).toBe(100);
  expect(await field()).toHaveLength(100);
});

// Staff take seats from the first row on, so these players find every row but
// the last ones full. Each also asks whether the on-demand event is complete.
test.each(["name", "email"])(
  "100 players by %s fill the last seats of the largest event",
  async (by) => {
    vi.useFakeTimers();
    try {
      const { t, owner, args, preview, confirm } = await event(0);
      const { tournamentId } = args;
      await owner.mutation(lifecycle.updateTournamentSetup, {
        ...args,
        playerCapacity: 2048,
      });
      await rawSeed(
        t,
        "1,948 players take too long to register, and a scheduled event can't go on demand",
        async (ctx) => {
          await ctx.db.patch("tournaments", tournamentId, {
            onDemand: wholeDay(Date.now()),
          });
          await takeSeats(
            ctx,
            { _id: tournamentId, playerCapacity: 2048 },
            1948,
          );
        },
      );
      const csv =
        header +
        Array.from({ length: 100 }, (_, i) =>
          by === "name" ? `Guest ${i},` : `Guest ${i},p${i}@example.test`,
        ).join("\n");
      expect(await confirm(csv, (await preview(csv)).token)).toBe(100);
      expect(await t.run((ctx) => seatsTaken(ctx, tournamentId))).toBe(2048);
      expect((await preview(header + "One more,")).rows[0]).toMatchObject({
        status: "error",
      });
    } finally {
      vi.useRealTimers();
    }
  },
);

test("cancelled email seats are reused, pending entries stay pending and name-only cancellations require review", async () => {
  const { owner, args, registrationIds, preview, confirm, field, t } =
    await event();
  await organizerDrop(owner, registrationIds[0]);
  const guest = await owner.mutation(registrations.addGuest, {
    ...args,
    displayName: "Previous Guest",
  });
  await organizerDrop(owner, guest);
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...args,
    registrationRequiresApproval: true,
  });
  const pending = await t
    .withIdentity(playerIdentity(3))
    .mutation(registrations.registerSelf, args);
  const csv =
    header + ",player1@example.test\nPrevious Guest,\n,player3@example.test";
  const { rows, token } = await preview(csv);
  expect(rows.map((r) => r.status)).toEqual([
    "ready",
    "duplicate",
    "duplicate",
  ]);
  expect(rows[0].detail).toContain("cancelled");
  expect(await confirm(csv, token)).toBe(1);
  expect((await field()).map((p) => p._id)).toContain(registrationIds[0]);
  expect(
    (await t.run((ctx) => ctx.db.get("tournamentRegistrations", pending)))
      ?.entryStatus,
  ).toBe("pending");
});
