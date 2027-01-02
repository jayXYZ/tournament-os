import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fixtureRelease, fixtureRows } from "../../shared/src/decklist.fixture";
import { cardEntries } from "./model/scryfall";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { sendEmail } from "./invitationEmail";
import { defaults } from "./model/push";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const {
  decklists,
  lifecycle,
  player,
  publicResults,
  registrations,
  rounds,
  timer,
} = api.tournaments;
const { push, personalInvitations } = api;
const jobs = internal.outbox;
const minute = 60000;
const start = Date.parse("2026-12-17T15:00:00Z");
const boards = (name: string) => ({
  maindeck: [{ name, quantity: 60 }],
  sideboard: [],
});
const network = vi.fn().mockRejectedValue(new Error("Capture only"));
beforeEach(() => {
  network.mockClear();
  vi.useFakeTimers();
  vi.setSystemTime(start);
  vi.stubGlobal("fetch", network);
  vi.stubEnv("EXPO_ACCESS_TOKEN", "");
  vi.stubEnv("PUSH_ENVIRONMENT", "");
  vi.stubEnv("WEB_APP_ORIGIN", "https://app.example.test");
  vi.stubEnv("INVITATION_MAIL_MODE", "off");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  expect(network).not.toHaveBeenCalled();
});

async function field() {
  const t = createConvexTest(true);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Publication rehearsal",
    playerCount: 0,
    autoPublishPairings: false,
    phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 2 }],
  });
  const event = { tournamentId };
  const owner = t.withIdentity(organizerIdentity);
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, event);
  const page = { publicCode: tournament.publicCode };
  const account = (n: number) =>
    t.withIdentity({ ...playerIdentity(n), emailVerified: true });
  const member = async (n: number, role: "admin" | "staff") => {
    await owner.mutation(api.organizations.inviteMember, {
      organizationId: tournament.organizationId,
      email: playerIdentity(n).email,
      role,
    });
    const actor = account(n);
    await actor.mutation(api.users.upsertMe, {});
    return actor;
  };
  const admin = await member(6, "admin");
  const staff = await member(7, "staff");
  await admin.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    pairingsAudience: "registered",
    decklistRequired: true,
  });
  await admin.mutation(push.schedule, { ...event, minutes: 2 });

  vi.stubEnv("INVITATION_MAIL_MODE", "capture");
  await staff.mutation(personalInvitations.send, {
    ...event,
    email: playerIdentity(4).email,
  });
  const invitation = await t.run((ctx) =>
    ctx.db.query("personalInvitations").unique(),
  );
  const reference = invitation!.reference!;
  await t.mutation(jobs.pump, {});
  const mail = { id: invitation!.deliveryId!, attempt: 1 };
  const request = await t.mutation(jobs.begin, mail);
  expect(request).toMatchObject({
    mode: "capture",
    to: playerIdentity(4).email,
  });
  if (!request || !("to" in request)) throw new Error("Missing invitation");
  await t.mutation(jobs.finish, {
    ...mail,
    ...(await sendEmail(request, mail.attempt)),
  });
  const outsider = account(5);
  await outsider.mutation(api.users.upsertMe, {});
  const players = [1, 2, 3, 4].map(account);
  const [a, b, , d] = players;
  expect(
    await outsider.mutation(lifecycle.openPersonalInvitation, { reference }),
  ).toBeNull();
  const entry = { ...event, personalInvitation: reference };
  await expect(
    outsider.mutation(registrations.registerSelf, entry),
  ).rejects.toThrow(/invitation is unavailable/);
  expect(
    await d.mutation(lifecycle.openPersonalInvitation, { reference }),
  ).toMatchObject({ event: { registeredCount: 0 } });
  const ids: Id<"tournamentRegistrations">[] = [];
  for (const p of players)
    ids.push(
      await p.mutation(registrations.registerSelf, p === d ? entry : event),
    );
  await rawSeed(
    t,
    "Pin the Swiss shuffle and tiebreaks to seat A with B. Use the offline card fixture.",
    async (ctx) => {
      await ctx.db.patch("tournaments", tournamentId, { seed: 1 });
      for (const [i, id] of ids.entries())
        await ctx.db.patch("tournamentRegistrations", id, {
          tiebreakRandom: i + 1,
        });
      await ctx.db.insert("cardReleases", {
        version: fixtureRelease.version,
        generation: 1,
        source: "fixture",
        counts: [],
        updatedAt: Date.now(),
      });
      for (const entry of cardEntries(fixtureRows))
        await ctx.db.insert("cardEntries", { ...entry, generation: 1 });
    },
  );
  for (const p of players.slice(0, 3))
    await p.mutation(decklists.submitMyDecklist, {
      ...event,
      expectedRevision: 0,
      ...boards("Island"),
    });
  await a.mutation(decklists.submitMyDecklist, {
    ...event,
    expectedRevision: 1,
    ...boards("Forest"),
  });
  await staff.mutation(decklists.setDecklistException, {
    registrationId: ids[3],
    expectedRevision: 0,
    exception: "paper",
  });
  for (const p of players) {
    const enabled = p === a || p === b;
    const channels = { ...defaults.push, reminder: enabled };
    await p.mutation(push.save, {
      settings: { ...defaults, enabled, inApp: channels, push: channels },
    });
  }
  for (const [i, p] of [a, a, b].entries())
    await p.mutation(push.register, {
      installation: "12345678-abcd-4040-a111-12345678901" + i,
      permission: "allowed",
      subject: p === a ? "player-1" : "player-2",
      token: "ExpoPushToken[synthetic" + i + "]",
      platform: "ios",
      environment: "development",
      prefer: true,
    });
  const devices = await a.query(push.devices, {});
  expect(devices).toHaveLength(2);
  const preferred = devices.find((device) => device.preferred)!.id;
  const deliveries = async () =>
    (await t.run((ctx) => ctx.db.query("deliveries").take(30))).filter(
      (row) => row.channel === "push",
    );
  const attempts = () =>
    t.run((ctx) => ctx.db.query("deliveryAttempts").take(30));
  // Pause the scheduler. Run only due pages and workers, including replays.
  async function prepare() {
    for (const page of await t.run((ctx) =>
      ctx.db.query("outboxConsumers").take(20),
    ))
      await t.mutation(jobs.fanOut, { id: page._id });
    await t.mutation(jobs.pump, {});
    const leases = (await deliveries())
      .filter((row) => row.state === "leased")
      .map((row) => ({ id: row._id, attempt: row.attempt }));
    return t.mutation(jobs.beginPush, { leases });
  }
  async function send(
    notice: "tournament" | "pairing" | "reminder",
    mode: "accept" | "fail B" | "retry B" = "accept",
  ) {
    const ready = await prepare();
    const rows = await deliveries();
    const retry = mode === "retry B";
    const recipients = [];
    for (const item of ready) {
      const row = rows.find((r) => r._id === item.key)!;
      expect(row).toMatchObject({
        notice,
        simulated: true,
        attempt: retry ? 2 : 1,
      });
      expect(item.token).toBeUndefined();
      expect(item.preview?.reference).toBe(row.reference);
      const viewer = row.registrationId === ids[0] ? a : b;
      const target = await viewer.query(push.resolve, {
        reference: item.preview!.reference,
      });
      if (row.registrationId === ids[0])
        expect(row.installationId).toBe(preferred);
      if (notice === "tournament") {
        expect(item.preview?.body).toBe(
          "Tournament started. Waiting for pairings.",
        );
        expect(item.table).toBeNull();
        expect(target).toMatchObject({
          kind: "tournament",
          code: page.publicCode,
        });
        expect(target).not.toHaveProperty("matchId");
      } else {
        const view = await viewer.query(player.getMyCurrentMatch, event);
        expect(view).toMatchObject({
          kind: "match",
          match: { _id: row.matchId, tableNumber: item.table },
        });
        expect(target).toMatchObject({
          kind: notice === "reminder" ? "report" : "match",
          matchId: row.matchId,
        });
      }
      recipients.push(row.registrationId);
    }
    expect(recipients.sort()).toEqual(ids.slice(retry ? 1 : 0, 2).sort());
    await t.mutation(jobs.finishPush, {
      results: ready.map(({ key, attempt }) => ({
        id: key,
        attempt,
        response:
          mode === "fail B" &&
          rows.find((r) => r._id === key)?.registrationId === ids[1]
            ? ("temporary" as const)
            : ("accepted" as const),
      })),
    });
    return ready;
  }
  async function expectOnlyInvitation() {
    expect(
      await t.run(async (ctx) =>
        (await ctx.db.query("deliveries").take(30)).filter(
          (d) => d.channel === "email",
        ),
      ),
    ).toMatchObject([{ _id: mail.id, state: "accepted", handoffs: 1 }]);
  }
  const lists = () => t.query(publicResults.listPublicDecklists, page);
  const standings = async () =>
    (await t.query(publicResults.getPublicStandings, page))?.standings;
  async function audience(roundId: Id<"tournamentRounds">) {
    for (const viewer of [t, outsider])
      expect(
        await viewer.query(publicResults.getPublicMatches, {
          ...page,
          roundId,
        }),
      ).toBeNull();
  }
  for (const registrationId of ids.slice(0, 3)) {
    expect(
      await admin.query(decklists.getDecklistForRegistration, {
        registrationId,
        now: Date.now(),
      }),
    ).toMatchObject({ check: { format: "standard", status: "legal" } });
  }
  const first = await staff.mutation(rounds.startTournament, event);
  return {
    t,
    event,
    admin,
    staff,
    page,
    players,
    a,
    b,
    ids,
    deliveries,
    attempts,
    prepare,
    send,
    lists,
    standings,
    audience,
    first,
    preferred,
    expectOnlyInvitation,
  };
}

test("a lost response reconciles once, an invalid phone retires, and cancellation keeps the hold", async () => {
  const {
    t,
    staff,
    event,
    a,
    ids,
    deliveries,
    attempts,
    prepare,
    lists,
    audience,
    first,
    preferred,
    page,
    expectOnlyInvitation,
  } = await field();
  const ready = await prepare();
  expect(ready).toHaveLength(2);
  const rows = await deliveries();
  const invalid = rows.find((d) => d.registrationId === ids[0])!;
  const lost = rows.find((d) => d.registrationId === ids[1])!;
  expect(invalid.installationId).toBe(preferred);
  await t.mutation(jobs.finishPush, {
    results: [
      { id: invalid._id, attempt: 1, response: "permanent", invalid: true },
      { id: lost._id, attempt: 1, response: "uncertain" },
    ],
  });
  const phones = await a.query(push.devices, {});
  expect(phones.find((p) => p.id === preferred)?.available).toBe(false);
  expect(phones.find((p) => p.id !== preferred)?.available).toBe(true);
  expect(
    await t.run((ctx) => ctx.db.get("deliveries", lost._id)),
  ).toMatchObject({
    state: "parked",
  });
  for (let i = 0; i < 2; i++)
    await t.mutation(jobs.receipt, {
      id: lost._id,
      attempt: 1,
      confirmation: "confirmed",
    });
  expect(
    await t.run((ctx) => ctx.db.get("deliveries", lost._id)),
  ).toMatchObject({
    state: "accepted",
    confirmation: "confirmed",
    handoffs: 1,
  });
  expect(await t.mutation(jobs.retry, { id: invalid._id })).toBe(true);
  await staff.mutation(lifecycle.cancelTournament, event);
  expect(
    (await t.query(lifecycle.getPublicTournament, page))?.tournament.lifecycle,
  ).toBe("cancelled");
  expect(await prepare()).toEqual([]);
  expect(
    await t.run((ctx) => ctx.db.get("deliveries", invalid._id)),
  ).toMatchObject({
    state: "suppressed",
    suppression: "access",
  });
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  await expectOnlyInvitation();
  expect((await attempts()).filter((row) => row.handoffAt)).toHaveLength(3);
  expect(await lists()).toBeNull();
  await audience(first);
  expect(
    (await a.query(publicResults.getPublicMatches, { ...page, roundId: first }))
      ?.matches,
  ).toEqual([]);
  expect(await a.query(player.getMyMatchHistory, event)).toEqual([]);
});

test("a refused alert resends once by hand, and cancelling a later hold keeps only released results", async () => {
  const {
    t,
    staff,
    event,
    page,
    players,
    a,
    ids,
    deliveries,
    attempts,
    prepare,
    send,
    lists,
    standings,
    audience,
    first,
    expectOnlyInvitation,
  } = await field();
  await send("tournament");
  const route = (response: "permanent" | "accepted") =>
    t.mutation(jobs.configureCapture, {
      registrationId: ids[0],
      enabled: true,
      response,
    });
  await route("permanent");
  await staff.mutation(rounds.publishPairings, { roundId: first });
  const finish = async () => {
    const ready = await prepare();
    await t.mutation(jobs.finishPush, {
      results: ready.map(({ key, attempt, response }) => ({
        id: key,
        attempt,
        response,
      })),
    });
    return ready.length;
  };
  expect(await finish()).toBe(2);
  const refused = (await deliveries()).find(
    (d) => d.registrationId === ids[0] && d.notice === "pairing",
  )!;
  expect(refused).toMatchObject({ state: "failed", handoffs: 1 });
  expect(await finish()).toBe(0);
  await route("accepted");
  expect(await t.mutation(jobs.retry, { id: refused._id })).toBe(true);
  expect(await finish()).toBe(1);
  expect(await t.mutation(jobs.retry, { id: refused._id })).toBe(false);
  expect(
    (await attempts())
      .filter((row) => row.deliveryId === refused._id)
      .map((row) => row.outcome),
  ).toEqual(["permanent", "accepted"]);

  for (const { match, players: seats } of await staff.query(
    rounds.listRoundPairings,
    { roundId: first },
  ))
    await staff.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: seats[0].playerId,
      playerTwoRegistrationId: seats[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    });
  await staff.mutation(rounds.completeRound, { roundId: first });
  const held = await staff.mutation(rounds.generateNextRound, event);
  const released = await standings();
  expect(released?.roundNumber).toBe(1);
  const link = { reference: refused.reference };
  expect(await a.query(push.resolve, link)).toMatchObject({
    kind: "history",
    round: 1,
  });
  await staff.mutation(lifecycle.cancelTournament, event);
  await expect(
    staff.mutation(rounds.publishPairings, { roundId: held }),
  ).rejects.toThrow(/not in progress/);
  for (const p of players) {
    const result = await p.query(publicResults.getPublicMatches, {
      ...page,
      roundId: held,
    });
    expect(result?.round?.roundId).toBe(first);
    expect(
      result?.phases.flatMap((phase) => phase.rounds.map((r) => r.roundId)),
    ).toEqual([first]);
    expect(await p.query(player.getMyMatchHistory, event)).toMatchObject([
      { roundNumber: 1 },
    ]);
    const pending = await p.query(player.getMyCurrentMatch, event);
    expect(pending).toMatchObject({
      kind: "pairings_pending",
      tournament: { lifecycle: "cancelled" },
    });
    expect(pending).not.toHaveProperty("match");
    expect(pending).not.toHaveProperty("opponent");
  }
  await audience(held);
  expect(await standings()).toEqual(released);
  expect(await lists()).toBeNull();
  expect(await a.query(push.resolve, link)).toBeNull();
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await deliveries()).toHaveLength(4);
  await expectOnlyInvitation();
});

test("held publication through a corrected finish isolates retries, links and lists by release", async () => {
  const {
    t,
    event,
    admin,
    staff,
    page,
    players,
    a,
    b,
    ids,
    deliveries,
    attempts,
    prepare,
    send,
    lists,
    standings,
    audience,
    first,
    expectOnlyInvitation,
  } = await field();
  const read = (p = a) => p.query(player.getMyCurrentMatch, event);
  const history = () => a.query(player.getMyMatchHistory, event);
  const tables = (roundId: Id<"tournamentRounds">) =>
    staff.query(rounds.listRoundPairings, { roundId });
  const publish = (roundId: Id<"tournamentRounds">) =>
    staff.mutation(rounds.publishPairings, { roundId });
  const clock = () =>
    staff.mutation(timer.startTimer, { ...event, durationMs: minute });
  const report = (matchId: Id<"tournamentMatches">) =>
    a.mutation(player.reportMyMatchResult, {
      matchId,
      myGameWins: 2,
      opponentGameWins: 1,
    });
  expect(
    await staff.query(rounds.getRoundPrint, {
      ...event,
      roundId: first,
      kind: "pairings",
      requestKey: "backup",
    }),
  ).toMatchObject({ held: true, tables: [{}, {}] });
  const board = await tables(first);
  expect(
    await admin.query(rounds.listRoundPairings, { roundId: first }),
  ).toEqual(board);
  const phone = board.find((row) =>
    row.players.some((p) => p.playerId === ids[0]),
  )!;
  expect(phone.players.map((p) => p.playerId).sort()).toEqual(
    ids.slice(0, 2).sort(),
  );
  const slip = board.find((row) => row !== phone)!;
  const matchId = phone.match._id;
  for (const p of players) {
    const pending = await read(p);
    expect(pending).toMatchObject({
      kind: "pairings_pending",
      alerts: { inApp: { pairing: true } },
    });
    expect(JSON.stringify(pending)).not.toMatch(
      /"match"|"opponent"|"tableNumber"/,
    );
    expect(
      (
        await p.query(publicResults.getPublicMatches, {
          ...page,
          roundId: first,
        })
      )?.matches,
    ).toEqual([]);
  }
  await audience(first);
  expect(await history()).toEqual([]);
  expect(
    (await t.query(lifecycle.getPublicTournament, page))?.publication,
  ).toMatchObject({
    pairings: false,
    standings: true,
    decklists: { canView: false },
  });
  expect(await lists()).toBeNull();
  await expect(
    a.mutation(decklists.submitMyDecklist, {
      ...event,
      expectedRevision: 2,
      ...boards("Mountain"),
    }),
  ).rejects.toThrow(/closed/);
  await staff.mutation(decklists.correctDecklist, {
    registrationId: ids[0],
    expectedRevision: 2,
    reason: "Correction",
    ...boards("Mountain"),
  });
  expect(
    await admin.query(decklists.getDecklistForRegistration, {
      registrationId: ids[0],
      now: Date.now(),
    }),
  ).toMatchObject({ original: boards("Forest") });
  await send("tournament");

  // A double publication and reconnect must leave one assignment per account.
  await publish(first);
  await publish(first);
  await audience(first);
  await send("pairing", "fail B");
  vi.setSystemTime(start + 9999);
  expect(await prepare()).toEqual([]);
  vi.setSystemTime(start + 10000);
  await send("pairing", "retry B");
  expect(
    await a.query(player.getMyCurrentMatch, { ...event, observation: 2 }),
  ).toEqual(await read());
  for (const p of players)
    expect(await read(p)).toMatchObject({ kind: "match" });
  expect(await prepare()).toEqual([]);

  // The clock starts five minutes after publication. Only A and B need a result.
  vi.setSystemTime(start + 5 * minute);
  await clock();
  await staff.mutation(timer.setMatchTimeExtension, { matchId, minutes: 5 });
  const slipScore = {
    matchId: slip.match._id,
    playerOneRegistrationId: slip.players[0].playerId,
    playerTwoRegistrationId: slip.players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  };
  await staff.mutation(rounds.recordMatchResult, slipScore);
  const baseDue = start + 8 * minute;
  const adjustedDue = baseDue + 5 * minute;
  const deadlinePage = await t.run(async (ctx) =>
    (await ctx.db.query("outboxConsumers").take(20)).find(
      (job) => job.consumer === "result_deadline",
    ),
  );
  expect(deadlinePage?.dueAt).toBe(baseDue);
  vi.setSystemTime(baseDue);
  expect(await prepare()).toEqual([]);
  // The base deadline page schedules a keyed check for the extended table.
  const scheduled = await t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").take(100)).find(
      (job) =>
        job.name.endsWith("checkDeadline") &&
        job.scheduledTime === adjustedDue &&
        job.args[0].matchId === matchId,
    ),
  );
  const expected: unknown = scheduled?.args[0].expected;
  if (typeof expected !== "string")
    throw new Error("Missing adjusted deadline key");
  const check = () => t.mutation(jobs.checkDeadline, { matchId, expected });
  expect((await read()).alerts?.reminder).toBe(false);
  vi.setSystemTime(adjustedDue - 1);
  await check();
  expect(await prepare()).toEqual([]);
  vi.setSystemTime(adjustedDue);
  await check();
  await send("reminder");
  for (const p of [a, b]) expect((await read(p)).alerts?.reminder).toBe(true);
  await report(matchId);
  for (const p of [a, b]) expect((await read(p)).alerts?.reminder).toBe(false);
  await check();
  expect(await prepare()).toEqual([]);
  await staff.mutation(rounds.completeRound, { roundId: first });
  const second = await staff.mutation(rounds.generateNextRound, event);
  const original = await standings();
  expect(original?.roundNumber).toBe(1);
  expect(
    (await a.query(publicResults.getPublicStandings, page))?.standings,
  ).toEqual(original);
  expect(await history()).toHaveLength(1);
  expect(
    (
      await a.query(publicResults.getPublicMatches, {
        ...page,
        roundId: second,
      })
    )?.round?.roundId,
  ).toBe(first);
  expect(await lists()).toBeNull();
  expect(await prepare()).toEqual([]);

  // Rewind before B can retry. Check the deadline again after its old due time.
  await publish(second);
  const captured = await send("pairing", "fail B");
  const oldMatches = (await tables(second)).map((row) => row.match._id);
  const old = (await deliveries()).filter((d) => d.roundId === second);
  const accepted = old.find((d) => d.registrationId === ids[0])!;
  const retry = old.find((d) => d.registrationId === ids[1])!;
  // Ten seconds from the refusal itself, which followed the rest of the send.
  const refused = (await attempts()).find(
    (row) => row.deliveryId === retry._id,
  );
  expect(retry).toMatchObject({
    state: "ready",
    dueAt: refused!.finishedAt! + 10000,
  });
  const link = {
    reference: captured.find((item) => item.key === accepted._id)!.preview!
      .reference,
  };
  expect(await a.query(push.resolve, link)).toMatchObject({
    kind: "match",
    matchId: accepted.matchId,
  });
  expect(await b.query(push.resolve, link)).toBeNull();
  await clock();
  await staff.mutation(rounds.setTableEmpty, {
    roundId: second,
    matchId: accepted.matchId!,
    empty: true,
    expectedRevision: 0,
  });
  expect(
    (await tables(second)).find((row) => row.match._id === accepted.matchId)
      ?.match,
  ).toMatchObject({ tableEmpty: true, matchStatus: "upcoming" });
  await staff.mutation(rounds.rewindLatestRound, event);
  vi.setSystemTime(retry.dueAt!);
  expect(await prepare()).toEqual([]);
  expect(
    await t.run((ctx) => ctx.db.get("deliveries", retry._id)),
  ).toMatchObject({
    state: "suppressed",
    suppression: "assignment",
    handoffs: 1,
  });
  vi.setSystemTime(Date.now() + 4 * minute);
  for (const matchId of oldMatches)
    await t.mutation(jobs.checkDeadline, { matchId });
  expect(await prepare()).toEqual([]);
  expect(await a.query(push.resolve, link)).toBeNull();
  await expect(report(accepted.matchId!)).rejects.toThrow("Match not found");
  expect(await standings()).toBeNull();
  expect((await staff.query(rounds.getCurrentRound, event))?._id).toBe(first);

  await staff.mutation(rounds.recordMatchResult, {
    ...slipScore,
    playerOneGameWins: 0,
    playerTwoGameWins: 2,
    note: "Corrected slip",
  });
  await staff.mutation(rounds.completeRound, { roundId: first });
  // Review the correction while its replacement round is still private.
  const replacement = await staff.mutation(rounds.generateNextRound, event);
  expect(replacement).not.toBe(second);
  const corrected = await standings();
  expect(corrected?.roundNumber).toBe(1);
  expect(corrected).not.toEqual(original);
  expect(
    (await a.query(publicResults.getPublicStandings, page))?.standings,
  ).toEqual(corrected);
  for (const { match } of await tables(replacement)) {
    expect(oldMatches).not.toContain(match._id);
    expect(match.tableEmpty).toBeFalsy();
  }
  expect(await prepare()).toEqual([]);
  await publish(replacement);
  await send("pairing");
  expect(await a.query(push.resolve, link)).toBeNull();
  for (const { match, players: seats } of await tables(replacement)) {
    await staff.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: seats[0].playerId,
      playerTwoRegistrationId: seats[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    });
  }
  await staff.mutation(rounds.completeRound, { roundId: replacement });
  expect(await lists()).toBeNull();
  const codeBeforeFinish = await t.run(
    async (ctx) =>
      (await ctx.db.get("tournamentRegistrations", ids[0]))!.decklistCode!,
  );
  expect(
    await t.query(publicResults.getPublicDecklist, {
      ...page,
      code: codeBeforeFinish,
    }),
  ).toBeNull();
  await staff.mutation(lifecycle.completeTournament, event);
  await audience(replacement);
  expect(await history()).toHaveLength(2);
  const final = await staff.query(rounds.listRoundStandings, {
    roundId: replacement,
  });
  expect((await standings())?.rows.map((row) => [row.rank, row.name])).toEqual(
    final.map((row) => [row.standing.rank, row.playerName]),
  );
  const directory = await lists();
  expect(directory?.map((row) => row.name).sort()).toEqual([
    "Player 1",
    "Player 2",
    "Player 3",
  ]);
  const code = directory!.find((row) => row.name === "Player 1")!.code;
  expect(code).toBe(codeBeforeFinish);
  expect(
    await t.query(publicResults.getPublicDecklist, { ...page, code }),
  ).toEqual({ name: "Player 1", ...boards("Mountain") });
  // Replaying all remaining scheduled work must not produce another handoff.
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const pushes = await deliveries();
  const log = await attempts();
  expect(log).toHaveLength(13);
  const pushIds = new Set(pushes.map((d) => d._id));
  expect(
    log.filter(
      (row) => pushIds.has(row.deliveryId) && row.handoffAt !== undefined,
    ),
  ).toHaveLength(11);
  expect(
    log.filter((row) => row.deliveryId === retry._id).map((row) => row.outcome),
  ).toEqual(["temporary", "suppressed"]);
  const firstB = pushes.find(
    (d) =>
      d.registrationId === ids[1] &&
      d.roundId === first &&
      d.notice === "pairing",
  )!;
  expect(
    log
      .filter((row) => row.deliveryId === firstB._id)
      .map((row) => row.outcome),
  ).toEqual(["temporary", "accepted"]);
  for (const d of pushes.filter((d) => d._id !== retry._id)) {
    expect(
      log.filter(
        (row) => row.deliveryId === d._id && row.outcome === "accepted",
      ),
    ).toHaveLength(1);
  }
  expect(pushes).toHaveLength(10);
  expect(pushes.filter((d) => d.state === "accepted")).toHaveLength(9);
  await expectOnlyInvitation();
});
