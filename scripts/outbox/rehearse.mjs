import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { expect } from "@playwright/test";
import { api, internal } from "../../packages/backend/convex/_generated/api.js";
import { browse, print } from "../pilot/browser.mjs";
import { local } from "../pilot/local.mjs";

const {
  decklists,
  lifecycle,
  player,
  publicResults,
  registrations,
  rounds,
  timer,
} = api.tournaments;
const { push } = api;
const { outbox, fixture } = internal;
const minute = 60000;
const names = ["Alpha", "Bravo", "Charlie", "Delta"];
const email = (name) => name.toLowerCase() + "@field.invalid";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const boards = (name) => ({
  maindeck: [{ name, quantity: 60 }],
  sideboard: [],
});

async function until(read, label, ms = 15000) {
  const end = performance.now() + ms;
  for (;;) {
    const value = await read();
    if (value) return value;
    if (performance.now() > end) throw Error("Timed out: " + label);
    await sleep(100);
  }
}

// Staff, the four players and the outsider all use signed test tokens and
// public functions. Internal ones seed the draw, read the invitation and log,
// and run the operator controls in outbox.ts.
async function setup(env, organizationId, name, invite) {
  const { actor, system } = env;
  const owner = actor("Owner");
  const staff = actor("Staff");
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name,
      format: "standard",
      playerCapacity: 8,
      startDate: Date.now() + 3600000,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 2 }],
    },
  );
  const event = { tournamentId };
  await owner.mutation(lifecycle.updatePairingsAutoPublish, {
    ...event,
    autoPublishPairings: false,
  });
  await actor("Admin").mutation(lifecycle.updateTournamentSetup, {
    ...event,
    pairingsAudience: "registered",
    decklistRequired: true,
  });
  await staff.mutation(push.schedule, { ...event, minutes: 2 });
  await owner.mutation(lifecycle.publishTournament, event);
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, event);
  const page = { publicCode: tournament.publicCode };

  const players = names.map((n) => actor(n));
  let personalInvitation;
  if (invite) {
    await staff.mutation(api.personalInvitations.send, {
      ...event,
      email: email("Delta"),
    });
    personalInvitation = await until(
      () =>
        system.query(fixture.invitation, { ...event, email: email("Delta") }),
      "captured invitation",
    );
    const outsider = actor("Echo");
    await outsider.mutation(api.users.upsertMe, {});
    assert.equal(
      await outsider.mutation(lifecycle.openPersonalInvitation, {
        reference: personalInvitation,
      }),
      null,
    );
    await assert.rejects(
      outsider.mutation(registrations.registerSelf, {
        ...event,
        personalInvitation,
      }),
      /invitation is unavailable/,
    );
    await players[3].mutation(api.users.upsertMe, {});
    const opened = await players[3].mutation(lifecycle.openPersonalInvitation, {
      reference: personalInvitation,
    });
    assert.equal(opened.event.registeredCount, 0);
  }
  const ids = [];
  for (const p of players)
    ids.push(
      await p.mutation(registrations.registerSelf, {
        ...event,
        ...(p === players[3] && { personalInvitation }),
      }),
    );
  await system.mutation(fixture.seed, { ...event, ids });
  for (const [i, p] of players.entries()) {
    if (i < 3)
      await p.mutation(decklists.submitMyDecklist, {
        ...event,
        expectedRevision: 0,
        ...boards("Island"),
      });
  }
  await players[0].mutation(decklists.submitMyDecklist, {
    ...event,
    expectedRevision: 1,
    ...boards("Forest"),
  });
  await staff.mutation(decklists.setDecklistException, {
    registrationId: ids[3],
    expectedRevision: 0,
    exception: "paper",
  });
  const read = () =>
    system.query(fixture.log, { ownerId: tournamentId, now: Date.now() });
  return {
    ...env,
    event,
    ids,
    owner,
    staff,
    page,
    players,
    spectator: actor(),
    outsider: actor("Echo"),
    log: read,
    // Wait for the ordinary scheduler, never a manual pump, to finish due work.
    settled: () =>
      until(async () => {
        const log = await read();
        return !log.busy && log;
      }, "outbox to settle"),
    route: (i, response) =>
      system.mutation(outbox.configureCapture, {
        registrationId: ids[i],
        enabled: true,
        response,
      }),
    tables: (roundId) => staff.query(rounds.listRoundPairings, { roundId }),
    publish: (roundId) => staff.mutation(rounds.publishPairings, { roundId }),
  };
}

const outcomes = (row) => row.attempts.map((a) => a.outcome);
const alias = (ids, row) => names[ids.indexOf(row.registrationId)];
function rowsFor(log, ids, notice, roundId) {
  return log.pushes
    .filter((d) => d.notice === notice && d.roundId === roundId)
    .sort(
      (a, b) => ids.indexOf(a.registrationId) - ids.indexOf(b.registrationId),
    );
}
function recipients(log, ids, notice, roundId) {
  return rowsFor(log, ids, notice, roundId).map((d) => alias(ids, d));
}

// Assert what each audience can read for a round the server is holding.
// Before the first release nothing is listed. Later the last release stays.
async function checkHeld(ctx, roundId, released, lifecycle = "in_progress") {
  const { players, spectator, outsider, page, event } = ctx;
  const board = released
    ? (await ctx.tables(released)).map((t) => t.match._id)
    : [];
  for (const p of players) {
    const view = await p.query(player.getMyCurrentMatch, event);
    assert.equal(view.kind, "pairings_pending");
    assert.equal(view.tournament.lifecycle, lifecycle);
    assert.equal(view.match ?? view.opponent, undefined);
    const { phases, round, matches } = await p.query(
      publicResults.getPublicMatches,
      { ...page, roundId },
    );
    const shown = released ? [released] : [];
    assert.deepEqual(
      phases.flatMap((phase) => phase.rounds.map((r) => r.roundId)),
      shown,
    );
    assert.equal(round?.roundId, released);
    assert.deepEqual(matches.map((m) => m.matchId).sort(), board.toSorted());
    const history = await p.query(player.getMyMatchHistory, event);
    assert.deepEqual(
      history.map((row) => row.roundNumber),
      released ? [1] : [],
    );
    await assert.rejects(
      p.query(rounds.getPairingsBoard, event),
      /Unauthorized/,
    );
  }
  await checkRestricted(ctx, roundId);
  assert.equal(
    await spectator.query(publicResults.listPublicDecklists, page),
    null,
  );
  assert.equal(
    await outsider.query(publicResults.listPublicDecklists, page),
    null,
  );
}
async function checkRestricted({ spectator, outsider, page }, roundId) {
  for (const viewer of [spectator, outsider])
    assert.equal(
      await viewer.query(publicResults.getPublicMatches, { ...page, roundId }),
      null,
    );
}
const ranks = async (viewer, page) =>
  (await viewer.query(publicResults.getPublicStandings, page))?.standings;

// The spectator and all four players see the same round-one records.
async function checkRoundOne(
  { spectator, players, page, event, ids },
  winners,
) {
  const standings = await ranks(spectator, page);
  assert.equal(standings.roundNumber, 1);
  assert.deepEqual(
    Object.fromEntries(
      standings.rows.map((r) => [r.name, [r.matchPoints, r.matchWins]]),
    ),
    Object.fromEntries(
      names.map((n, i) => [n, winners.includes(ids[i]) ? [3, 1] : [0, 0]]),
    ),
  );
  const records = (rows) =>
    rows.map((r) => [r.rank, r.name, r.matchPoints, r.matchWins]);
  for (const [i, p] of players.entries()) {
    assert.deepEqual(await ranks(p, page), standings);
    // Player View reads its own endpoint.
    const own = await p.query(player.getLatestStandings, event);
    assert.equal(own.roundNumber, 1);
    assert.deepEqual(records(own.rows), records(standings.rows));
    assert.deepEqual(
      own.rows.filter((r) => r.isMe).map((r) => r.name),
      [names[i]],
    );
  }
}

// Each alert must name its own recipient's match and table.
function checkAssigned(ctx, rows, tables, preferred) {
  assert.deepEqual(
    rows.map((d) => [d.registrationId, d.matchId]),
    ctx.ids.slice(0, 2).map((id) => [id, seatOf(tables, id).match._id]),
  );
  for (const d of rows)
    for (const a of d.attempts.filter((a) => a.handoffAt !== undefined))
      assert.equal(a.table, seatOf(tables, d.registrationId).match.tableNumber);
  assert.equal(rows[0].attempts[0].installationId, preferred);
}

// Every player can still read the last round, and history keeps only the
// corrected result and the replacement match.
async function checkFinal({ players, page, event, ids }, results) {
  const last = results.at(-1);
  for (const [i, p] of players.entries()) {
    const { round, matches } = await p.query(publicResults.getPublicMatches, {
      ...page,
      roundId: last.roundId,
    });
    assert.equal(round.roundId, last.roundId);
    assert.deepEqual(
      matches.map((m) => m.matchId).sort(),
      last.tables.map((t) => t.match._id).sort(),
    );
    const history = await p.query(player.getMyMatchHistory, event);
    assert.deepEqual(
      history.map((r) => [
        r.roundNumber,
        r.opponentName,
        r.result,
        r.myGameWins,
        r.myGameLosses,
      ]),
      results.map(({ tables, winners }, n) => {
        const won = winners.includes(ids[i]);
        return [
          n + 1,
          opponentOf(seatOf(tables, ids[i]), ids, ids[i]),
          won ? "win" : "loss",
          won ? 2 : 0,
          won ? 0 : 2,
        ];
      }),
    );
  }
}

async function score(ctx, table, wins, note) {
  await ctx.staff.mutation(rounds.recordMatchResult, {
    matchId: table.match._id,
    playerOneRegistrationId: table.players[0].playerId,
    playerTwoRegistrationId: table.players[1].playerId,
    playerOneGameWins: wins[0],
    playerTwoGameWins: wins[1],
    note,
  });
}

async function screens(open, { page }) {
  const play = "/tournaments/" + page.publicCode + "/play";
  async function phone(name, tab) {
    const p = await open(name, undefined, true);
    await p.setViewportSize({ width: 390, height: 844 });
    // Retain each distinct announcement, including ones that fade.
    await p.addInitScript(() => {
      window.announced = [];
      let last = "";
      new MutationObserver(() => {
        const text =
          document.querySelector('[role="status"][aria-atomic="true"].sr-only')
            ?.textContent ?? "";
        if (text !== last && text) window.announced.push(text);
        last = text;
      }).observe(document, {
        subtree: true,
        childList: true,
        characterData: true,
      });
    });
    await p.goto(play);
    await expect(p.getByText("Waiting for round one")).toBeVisible();
    if (tab) await button(p, tab).click();
    return p;
  }
  const [a, c, d, spectator] = await Promise.all([
    phone("Alpha"),
    phone("Charlie", "Standings"),
    phone("Delta"),
    open(null, "/tournaments/" + page.publicCode),
  ]);
  await expect(
    spectator.getByText(/Only registered players can see pairings/),
  ).toBeVisible();
  return { a, c, d, spectator };
}
const announced = (page) => page.evaluate(() => window.announced);
const toast = (page) => button(page, "View match");
const title = (page, table, opponent) =>
  page
    .locator('[data-slot="card-title"]')
    .filter({ hasText: new RegExp("Table " + table + "\\s*vs " + opponent) });
const seatOf = (tables, id) =>
  tables.find((t) => t.players.some((p) => p.playerId === id));
const opponentOf = (table, ids, id) =>
  names[ids.indexOf(table.players.find((p) => p.playerId !== id).playerId)];

async function publication(ctx, open) {
  const { event, ids, staff, page, players, spectator, system, log, settled } =
    ctx;
  const [a, b] = players;
  const read = (p) => p.query(player.getMyCurrentMatch, event);
  const clockStart = async () =>
    (await staff.query(rounds.getPairingsBoard, event)).tournament.roundTimer
      .startedAt;
  for (const [i, p] of players.entries()) {
    const enabled = i < 2;
    const channels = {
      tournament: true,
      pairing: true,
      round: false,
      reminder: enabled,
    };
    await p.mutation(push.save, {
      settings: {
        enabled,
        detailed: false,
        zone: "UTC",
        quiet: null,
        inApp: channels,
        push: channels,
      },
    });
  }
  for (const [i, n] of [0, 0, 1].entries())
    await players[n].mutation(push.register, {
      installation: "12345678-abcd-4040-a111-12345678901" + i,
      permission: "allowed",
      subject: names[n],
      token: "ExpoPushToken[synthetic" + i + "]",
      platform: "ios",
      environment: "development",
      prefer: true,
    });
  const phones = await a.query(push.devices, {});
  assert.equal(phones.length, 2);
  const preferred = phones.find((d) => d.preferred).id;
  const ui = await screens(open, ctx);
  // Compare the whole log. A repeated send reuses its existing row.
  const unchanged = async ({ pushes }) =>
    assert.deepEqual((await settled()).pushes, pushes);

  // 1. Hold
  const first = await staff.mutation(rounds.startTournament, event);
  const board = await ctx.tables(first);
  assert.deepEqual(
    await ctx.actor("Admin").query(rounds.listRoundPairings, {
      roundId: first,
    }),
    board,
  );
  const own = seatOf(board, ids[0]);
  const slip = board.find((t) => t !== own);
  assert.equal(opponentOf(own, ids, ids[0]), "Bravo");
  await checkHeld(ctx, first);
  for (const p of players)
    assert.equal(
      (await p.query(publicResults.getPublicStandings, page)).standings,
      null,
    );
  // Wait for each page to reach the hold. Charlie's match panel is mounted
  // behind the Standings tab, so read hidden text too.
  const checkPages = async () => {
    for (const [p, marker, own] of [
      [ui.a, /Round 1 pairings pending/, "Alpha"],
      [ui.c, /Round 1 pairings pending/, "Charlie"],
      [ui.d, /Round 1 pairings pending/, "Delta"],
      [ui.spectator, "No standings yet"],
    ]) {
      await expect(p.getByText(marker)).toBeAttached();
      assert.doesNotMatch(
        await p.locator("body").textContent(),
        new RegExp(["Table \\d", ...names.filter((n) => n !== own)].join("|")),
      );
    }
  };
  await checkPages();
  const manager = await open(
    "Staff",
    "/admin/tournaments/" + page.publicCode + "/pairings",
  );
  const sheet = await print(manager, "By table");
  const slips = await print(manager, "Result slips");
  for (const { match, players: seats } of board) {
    const [one, two] = seats.map((p) => names[ids.indexOf(p.playerId)]);
    assert.match(
      sheet,
      new RegExp("^ *" + match.tableNumber + " +" + one + " .*" + two, "m"),
    );
    assert.match(
      slips,
      new RegExp(
        "Table " +
          match.tableNumber +
          " [^\\n]*\\s+" +
          one +
          "[^\\n]*\\s+" +
          two,
      ),
    );
  }
  await manager.close();
  await assert.rejects(
    a.mutation(decklists.submitMyDecklist, {
      ...event,
      expectedRevision: 2,
      ...boards("Mountain"),
    }),
    /closed/,
  );
  await staff.mutation(decklists.correctDecklist, {
    registrationId: ids[0],
    expectedRevision: 2,
    reason: "Correction",
    ...boards("Mountain"),
  });
  let state = await settled();
  assert.deepEqual(recipients(state, ids, "tournament", first), [
    "Alpha",
    "Bravo",
  ]);
  assert.equal(state.pushes.length, 2);
  for (const d of state.pushes) {
    assert.deepEqual(outcomes(d), ["accepted"]);
    assert.equal(d.attempts[0].table, null);
    const target = await players[ids.indexOf(d.registrationId)].query(
      push.resolve,
      { reference: d.reference },
    );
    assert.equal(target.kind, "tournament");
    assert.equal(target.matchId, undefined);
  }
  await checkPages();
  console.log("1 hold: two start notices, no assignment visible");

  // 2. Release. B uses the documented capture route to refuse once.
  await ctx.route(1, "temporary");
  const released = performance.now();
  await ctx.publish(first);
  await expect(title(ui.a, own.match.tableNumber, "Bravo")).toBeVisible();
  const shown = performance.now() - released;
  await ctx.publish(first);
  // The start notice used the same button, so match the assignment itself.
  await expect(
    toast(ui.c)
      .locator("..")
      .getByText("Round 1 · Table " + slip.match.tableNumber),
  ).toBeVisible();
  await expect(title(ui.d, slip.match.tableNumber, "Charlie")).toBeVisible();
  await expect(toast(ui.d)).toHaveCount(0);
  await checkRestricted(ctx, first);
  state = await settled();
  assert.deepEqual(
    rowsFor(state, ids, "pairing", first).map((d) => [d.state, outcomes(d)]),
    [
      ["accepted", ["accepted"]],
      ["ready", ["temporary"]],
    ],
  );
  await ctx.route(1, "accepted");
  // Drop A's socket away from the Match tab, where a replay would show.
  await button(ui.a, "Standings").click();
  // Count connections. Polling for the gap itself can miss it or stall on a
  // slow close handshake.
  const connections = await ui.a.evaluate(() => {
    const count = window.connections();
    window.disconnect();
    return count;
  });
  await ui.a.waitForFunction(
    (count) => window.connected() && window.connections() > count,
    connections,
    { timeout: 20000 },
  );
  await expect(toast(ui.c)).toHaveCount(0, { timeout: 8000 });
  await button(ui.c, "Match").click();
  await expect(title(ui.c, slip.match.tableNumber, "Delta")).toBeVisible();
  const accepted = (row) =>
    until(
      async () => {
        const current = (await log()).pushes.find((d) => d.id === row.id);
        return current.state === "accepted" && current;
      },
      "automatic retry",
      20000,
    );
  const firstB = rowsFor(state, ids, "pairing", first)[1];
  const retried = await accepted(firstB);
  assert.deepEqual(outcomes(retried), ["temporary", "accepted"]);
  const wait = retried.attempts[1].handoffAt - retried.attempts[0].finishedAt;
  assert(wait >= 10000, "Early retry");
  checkAssigned(
    ctx,
    rowsFor(await log(), ids, "pairing", first),
    board,
    preferred,
  );
  // Disconnecting clears the live region, so a replay would add an entry.
  assert.deepEqual(await announced(ui.a), [
    "Tournament started. Waiting for pairings.",
    "Round 1 · Table " + own.match.tableNumber,
  ]);
  await ui.a.getByRole("button", { name: "Match", exact: true }).click();
  console.log(
    "2 release: visible in",
    Math.round(shown),
    "ms, B retried in",
    wait,
    "ms",
  );

  // 3. Remind. Keep the runbook's one-minute clock, five-minute extension and
  // two-minute offset. Move the clock back so the extended time is 8 s away.
  const { matchId } = rowsFor(state, ids, "pairing", first)[0];
  assert.equal(matchId, own.match._id);
  await staff.mutation(timer.startTimer, { ...event, durationMs: minute });
  await staff.mutation(timer.setMatchTimeExtension, { matchId, minutes: 5 });
  await score(ctx, slip, [2, 0]);
  await staff.mutation(timer.adjustTimer, {
    ...event,
    startedAt: await clockStart(),
    deltaMs: 8000 - 8 * minute,
  });
  const { endsAt } = (await staff.query(rounds.getPairingsBoard, event))
    .tournament.roundTimer;
  const due = endsAt + 7 * minute;
  // The base deadline already passed. Only the extended table is still open.
  await sleep(2000);
  state = await settled();
  assert(Date.now() < due, "Setup overran the reminder");
  assert.deepEqual(recipients(state, ids, "reminder", first), []);
  await expect(ui.a.getByText(/still needs a result/)).toHaveCount(0);
  await until(
    async () => rowsFor(await log(), ids, "reminder", first).length,
    "adjusted reminder",
  );
  state = await settled();
  const reminders = rowsFor(state, ids, "reminder", first);
  assert.deepEqual(
    reminders.map((d) => [alias(ids, d), outcomes(d).join()]),
    [
      ["Alpha", "accepted"],
      ["Bravo", "accepted"],
    ],
  );
  assert(reminders.every((d) => d.attempts[0].handoffAt >= due));
  await expect(toast(ui.a)).toBeVisible();
  for (const p of [a, b]) assert.equal((await read(p)).alerts.reminder, true);
  assert.equal(state.pushes.length, 6);
  // Replay while the result is still missing, then again after the report.
  await system.mutation(outbox.checkDeadline, { matchId });
  await system.mutation(outbox.sweep, {});
  await unchanged(state);
  await button(ui.a, "Report result").click();
  const dialog = ui.a.getByRole("dialog");
  for (let i = 0; i < 2; i++)
    await button(dialog, "More game wins for You").click();
  await dialog.locator('button[type="submit"]').click();
  await expect(dialog).toBeHidden();
  for (const p of [a, b]) assert.equal((await read(p)).alerts.reminder, false);
  await system.mutation(outbox.checkDeadline, { matchId });
  await system.mutation(outbox.sweep, {});
  await unchanged(state);
  console.log(
    "3 remind: A and B once,",
    reminders[0].attempts[0].handoffAt - due,
    "ms after due",
  );

  // 4. Advance with round two held.
  await staff.mutation(rounds.completeRound, { roundId: first });
  const second = await staff.mutation(rounds.generateNextRound, event);
  await checkRoundOne(ctx, [ids[0], slip.players[0].playerId]);
  await checkHeld(ctx, second, first);
  await expect(ui.a.getByText(/Round 2 pairings pending/)).toBeVisible();
  await expect(ui.spectator.getByText("After Round 1")).toBeVisible();
  await unchanged(state);
  console.log("4 advance: round-one standings stay up, round two held");

  // 5. Interrupt with A's report form open and B's retry pending.
  await ctx.route(1, "temporary");
  await ctx.publish(second);
  state = await until(async () => {
    const s = await log();
    return (
      rowsFor(s, ids, "pairing", second).every((d) => d.attempts[0]?.outcome) &&
      rowsFor(s, ids, "pairing", second).length === 2 &&
      s
    );
  }, "round two handoffs");
  const [oldA, oldB] = rowsFor(state, ids, "pairing", second);
  assert.deepEqual([oldA.state, oldB.state], ["accepted", "ready"]);
  const refusedAt = oldB.attempts[0].finishedAt;
  await ctx.route(1, "accepted");
  const link = { reference: oldA.reference };
  const target = await a.query(push.resolve, link);
  assert.equal(target.kind, "match");
  assert.equal(target.matchId, oldA.matchId);
  assert.equal(await b.query(push.resolve, link), null);
  const old = await ctx.tables(second);
  checkAssigned(ctx, [oldA, oldB], old, preferred);
  await button(ui.a, "Report result").click();
  await button(dialog, "More game wins for You").click();
  await staff.mutation(rounds.setTableEmpty, {
    roundId: second,
    matchId: oldA.matchId,
    empty: true,
    expectedRevision: 0,
  });
  await staff.mutation(timer.startTimer, { ...event, durationMs: minute });
  await staff.mutation(timer.adjustTimer, {
    ...event,
    startedAt: await clockStart(),
    deltaMs: 1000 - 3 * minute,
  });
  // Both tables come due together. Bravo's is open, and Alpha's is flagged.
  await until(
    async () => rowsFor(await log(), ids, "reminder", second).length,
    "reminder at the open table",
  );
  state = await settled();
  assert.deepEqual(recipients(state, ids, "reminder", second), ["Bravo"]);
  assert.equal((await read(a)).alerts.reminder, false);
  assert.equal((await read(b)).alerts.reminder, true);
  const ghost = seatOf(await ctx.tables(second), ids[0]).match;
  assert(ghost.tableEmpty && ghost.matchStatus === "upcoming");

  // 6. Rewind before the retry comes due, with A's draft still open.
  await expect(dialog).toBeVisible();
  await staff.mutation(rounds.rewindLatestRound, event);
  assert(Date.now() < refusedAt + 10000, "Rewind overran the retry");
  await expect(dialog).toBeHidden();
  await expect(button(ui.a, "Report result")).toHaveCount(0);
  assert.equal(await a.query(push.resolve, link), null);
  await assert.rejects(
    a.mutation(player.reportMyMatchResult, {
      matchId: oldA.matchId,
      myGameWins: 2,
      opponentGameWins: 0,
    }),
    /Match not found/,
  );
  assert.equal(await ranks(spectator, page), null);
  await expect(ui.spectator.getByText("No standings yet")).toBeVisible();
  const stale = await until(
    async () => {
      const row = (await log()).pushes.find((d) => d.id === oldB.id);
      return row.state === "suppressed" && row;
    },
    "stale retry to be suppressed",
    15000,
  );
  assert.equal(stale.suppression, "assignment");
  assert.equal(stale.handoffs, 1);
  assert(Date.now() >= refusedAt + 10000);
  state = await settled();
  assert.equal(state.pushes.length, 9);
  for (const { match } of old)
    await system.mutation(outbox.checkDeadline, { matchId: match._id });
  const { pages } = await log();
  assert(
    pages.some((p) => p.consumer === "pairing_push" && p.roundId === second),
  );
  for (const { id } of pages) await system.mutation(outbox.fanOut, { id });
  await system.mutation(outbox.sweep, {});
  assert.equal(await system.mutation(outbox.retry, { id: oldB.id }), false);
  await unchanged(state);
  console.log(
    "5-6 interrupt and rewind: retry suppressed, link and form closed",
  );

  // 7. Replace. Change only the slip, then hold and release a new round two.
  await score(ctx, slip, [0, 2], "Corrected slip");
  await staff.mutation(rounds.completeRound, { roundId: first });
  const replacement = await staff.mutation(rounds.generateNextRound, event);
  assert.notEqual(replacement, second);
  await checkRoundOne(ctx, [ids[0], slip.players[1].playerId]);
  await checkHeld(ctx, replacement, first);
  const fresh = await ctx.tables(replacement);
  for (const { match } of fresh) {
    assert(!old.some((t) => t.match._id === match._id));
    assert(!match.tableEmpty);
  }
  await unchanged(state);
  await ctx.publish(replacement);
  const seat = seatOf(fresh, ids[0]);
  await expect(
    title(ui.a, seat.match.tableNumber, opponentOf(seat, ids, ids[0])),
  ).toBeVisible();
  await until(
    async () => rowsFor(await log(), ids, "pairing", replacement).length === 2,
    "replacement alerts",
  );
  state = await settled();
  const replaced = rowsFor(state, ids, "pairing", replacement);
  for (const p of [a, b]) assert.equal((await read(p)).alerts.reminder, false);
  checkAssigned(ctx, replaced, fresh, preferred);
  for (const d of replaced) assert.deepEqual(outcomes(d), ["accepted"]);
  assert.equal(await a.query(push.resolve, link), null);
  await button(ui.a, "Report result").click();
  // A carried-over win would enable this control.
  await expect(button(dialog, "Fewer game wins for You")).toBeDisabled();
  await ui.a.keyboard.press("Escape");
  console.log("7 replace: new matches, one alert each, blank form");

  // 8. Finish
  for (const table of fresh) await score(ctx, table, [2, 0]);
  await staff.mutation(rounds.completeRound, { roundId: replacement });
  assert.equal(
    await spectator.query(publicResults.listPublicDecklists, page),
    null,
  );
  await expect(button(ui.spectator, "Decklists")).toHaveCount(0);
  await staff.mutation(lifecycle.completeTournament, event);
  const final = await staff.query(rounds.listRoundStandings, {
    roundId: replacement,
  });
  assert.deepEqual(
    (await ranks(spectator, page)).rows.map((r) => [r.rank, r.name]),
    final.map((r) => [r.standing.rank, r.playerName]),
  );
  await expect(ui.spectator.getByText("Final standings")).toBeVisible();
  await checkRestricted(ctx, replacement);
  await checkFinal(ctx, [
    {
      roundId: first,
      tables: board,
      winners: [ids[0], slip.players[1].playerId],
    },
    {
      roundId: replacement,
      tables: fresh,
      winners: fresh.map((t) => t.players[0].playerId),
    },
  ]);
  await button(ui.spectator, "Decklists").click();
  const lists = ui.spectator.getByRole("dialog");
  for (const name of names)
    await expect(lists.getByRole("button", { name, exact: true })).toHaveCount(
      name === "Delta" ? 0 : 1,
    );
  await button(lists, "Alpha").click();
  await expect(lists.getByText("Mountain")).toBeVisible();
  await expect(lists.getByText(/Forest|Island/)).toHaveCount(0);

  await system.mutation(outbox.sweep, {});
  state = await settled();
  assert.deepEqual(state.failedJobs, []);
  assert.equal(state.pushes.length, 11);
  for (const d of state.pushes)
    assert.equal(
      outcomes(d).filter((o) => o === "accepted").length,
      d.id === oldB.id ? 0 : 1,
    );
  const handoffs = state.pushes
    .flatMap((d) => d.attempts)
    .filter((x) => x.handoffAt !== undefined).length;
  assert.equal(handoffs, 12);
  assert.deepEqual(state.mail, [{ state: "accepted", handoffs: 1 }]);
  // One table each for the discarded and replacement draws.
  const again = (tables, id) =>
    "Round 2 · Table " + seatOf(tables, id).match.tableNumber;
  const seen = (id, table, reminder) => [
    "Tournament started. Waiting for pairings.",
    "Round 1 · Table " + table,
    ...(reminder ? ["Your match still needs a result."] : []),
    again(old, id),
    again(fresh, id),
  ];
  assert.deepEqual(
    await announced(ui.a),
    seen(ids[0], own.match.tableNumber, true),
  );
  for (const [p, i] of [
    [ui.c, 2],
    [ui.d, 3],
  ])
    assert.deepEqual(await announced(p), seen(ids[i], slip.match.tableNumber));
  console.log(
    "8 finish: three lists,",
    handoffs,
    "handoffs, no duplicate acceptance",
  );
}

// A separate event covers a lost response, an operator retry and cancelling
// with a later round held.
async function failures(ctx) {
  const { event, ids, staff, page, players, spectator, system, log, settled } =
    ctx;
  const first = await staff.mutation(rounds.startTournament, event);
  await ctx.route(0, "permanent");
  await ctx.route(1, "uncertain");
  await ctx.publish(first);
  await until(async () => (await log()).pushes.length >= 4, "alerts");
  let state = await settled();
  let [refused, lost] = rowsFor(state, ids, "pairing", first);
  assert.deepEqual([refused.state, lost.state], ["failed", "parked"]);
  assert.equal(await system.mutation(outbox.retry, { id: lost.id }), false);
  const { samples } = await system.query(outbox.diagnostics, {
    now: Date.now(),
  });
  assert.deepEqual(
    samples.filter((d) => d.state !== "suppressed").map((d) => [d.id, d.state]),
    [
      [lost.id, "parked"],
      [refused.id, "failed"],
    ],
  );
  for (let i = 0; i < 2; i++)
    await system.mutation(outbox.receipt, {
      id: lost.id,
      attempt: 1,
      confirmation: "confirmed",
    });
  await ctx.route(0, "accepted");
  assert.equal(await system.mutation(outbox.retry, { id: refused.id }), true);
  await until(
    async () =>
      (await log()).pushes.find((d) => d.id === refused.id).state ===
      "accepted",
    "operator retry",
  );
  assert.equal(await system.mutation(outbox.retry, { id: refused.id }), false);
  state = await settled();
  [refused, lost] = rowsFor(state, ids, "pairing", first);
  assert.deepEqual(outcomes(refused), ["permanent", "accepted"]);
  assert.equal(lost.state, "accepted");
  assert.equal(lost.confirmation, "confirmed");
  assert.equal(lost.handoffs, 1);
  for (const table of await ctx.tables(first)) await score(ctx, table, [2, 0]);
  await staff.mutation(rounds.completeRound, { roundId: first });
  const held = await staff.mutation(rounds.generateNextRound, event);
  await staff.mutation(lifecycle.cancelTournament, event);
  assert.equal(
    (await spectator.query(lifecycle.getPublicTournament, page)).tournament
      .lifecycle,
    "cancelled",
  );
  await checkHeld(ctx, held, first, "cancelled");
  await system.mutation(outbox.sweep, {});
  state = await settled();
  assert.equal(state.pushes.length, 4);
  assert.deepEqual(state.mail, []);
  assert.deepEqual(state.failedJobs, []);
  console.log(
    "Failures: lost response, operator retry and cancelled hold passed",
  );
}

const mailed = (mail) => mail.map((d) => d.handoffs);

async function rehearse(open, env) {
  const started = performance.now();
  const owner = env.actor("Owner");
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Local Capture" },
  );
  for (const [name, role] of [
    ["Admin", "admin"],
    ["Staff", "staff"],
  ]) {
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email: email(name),
      role,
    });
  }
  // Let both captures finish. Joining first could retire either one unsent.
  const joined = await until(async () => {
    const { mail } = await env.system.query(fixture.log, {
      ownerId: organizationId,
      now: Date.now(),
    });
    return mail.every((d) => d.state === "accepted") && mail;
  }, "staff invitations");
  assert.deepEqual(mailed(joined), [1, 1]);
  for (const name of ["Admin", "Staff"])
    await env.actor(name).mutation(api.users.upsertMe, {});
  await publication(
    await setup(env, organizationId, "Publication", true),
    open,
  );
  await failures(await setup(env, organizationId, "Failures", false));
  const { mail } = await env.system.query(fixture.log, {
    ownerId: organizationId,
    now: Date.now(),
  });
  assert.deepEqual(mailed(mail), [1, 1]);
  console.log(
    "Passed in",
    Math.round((performance.now() - started) / 1000),
    "s",
  );
}

console.log("Node", process.version);
await local((env) => browse(env, (open) => rehearse(open, env)), {
  delivery: true,
});
