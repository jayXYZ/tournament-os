import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { recovery } from "./recovery.mjs";
import { approveOrganization, isolated, privateStandings } from "./local.mjs";

const { rounds, registrations, lifecycle, publicResults } = api.tournaments;
const now = () => performance.now();
const ms = (start) => Math.round(now() - start);
const width = 8;
// Keep the local write-rate window separate from transaction limits.
// Never pause between calls within a registration or scoring burst.
async function settle() {
  if (process.argv.includes("--paced")) await sleep(4000);
}

async function measure(label, work) {
  const start = now();
  try {
    return await work();
  } finally {
    console.log(label, ms(start));
  }
}

// Independent HTTP clients avoid the SDK's per-client mutation queue.
// Report the first pass separately. Only retry explicit backend refusals.
async function burst(label, items, work, concurrency = width) {
  const durations = [],
    failures = [],
    results = [];
  const start = now();
  for (let i = 0; i < items.length; i += concurrency) {
    await Promise.all(
      items.slice(i, i + concurrency).map(async (item, j) => {
        const sent = now();
        try {
          results[i + j] = await work(item, j);
        } catch (error) {
          if (!String(error).includes("OptimisticConcurrencyControlFailure"))
            throw error;
          failures.push(i + j);
        }
        durations.push(ms(sent));
      }),
    );
  }
  durations.sort((a, b) => a - b);
  console.log(label, {
    calls: items.length,
    concurrency,
    total: ms(start),
    p95: durations[Math.ceil(items.length * 0.95) - 1],
    failed: failures.length,
  });
  if (failures.length) {
    process.exitCode = 1;
    console.log("OptimisticConcurrencyControlFailure", failures.length);
    await measure("serial recovery", async () => {
      for (const index of failures) {
        results[index] = await work(items[index], 0);
      }
    });
  }
  return results;
}

function checkSeats(rows, ids, fixed) {
  const players = rows.flatMap((row) => row.players.map((p) => p.playerId));
  assert.equal(players.length, ids.length);
  assert.deepEqual(new Set(players), new Set(ids));
  const tables = new Set();
  for (const { match, players } of rows) {
    if (players[0].isBye) {
      assert.equal(players.length, 1);
      assert.equal(match.tableNumber, undefined);
      continue;
    }
    assert.equal(players.length, 2);
    assert.ok(match.tableNumber > 0 && !tables.has(match.tableNumber));
    tables.add(match.tableNumber);
    if (players.some((p) => p.playerId === fixed))
      assert.equal(match.tableNumber, 37);
  }
}

function score({ match, players: [a, b] }) {
  return {
    matchId: match._id,
    playerOneRegistrationId: a.playerId,
    playerTwoRegistrationId: b.playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
    expectedResultRevisionId: null,
  };
}

// A failed transaction is evidence, not a pass. Preserve the failure exit
// status while checking rollback and exercising the remaining independent paths.
async function attempt(label, work) {
  try {
    return await measure(label, work);
  } catch (error) {
    if (
      !String(error).includes("Too many reads in a single function execution")
    )
      throw error;
    console.error(label, String(error));
    process.exitCode = 1;
    return undefined;
  }
}

function draw(rows) {
  return rows.map(({ match, players }) => [
    match.tableNumber,
    ...players.map((p) => p.playerId),
  ]);
}

async function publishAndScore({ live, page, roundId, rows, matches, staff }) {
  const owner = staff[0];
  let latest, liveError;
  const unsubscribe = live.onUpdate(
    publicResults.getPublicMatches,
    page,
    (value) => {
      latest = value;
    },
    (error) => {
      liveError = error;
    },
  );
  async function until(ready) {
    const start = now();
    while (!ready(latest)) {
      if (liveError) throw liveError;
      if (ms(start) > 30000) throw Error("Subscription timed out");
      await sleep(5);
    }
  }
  try {
    await until((v) => v !== undefined);
    assert(
      !latest.phases.some((p) => p.rounds.some((r) => r.roundId === roundId)),
    );
    await measure("publish to live", async () => {
      await owner.mutation(rounds.publishPairings, { roundId });
      await until((v) => v.round?.roundId === roundId);
    });
    assert.equal(latest.matches.length, rows.length);
    assert.doesNotMatch(
      JSON.stringify(latest),
      /fixedTable|playerId|@field.invalid/,
    );
    await settle();
    await burst("recordMatchResult", matches, (row, j) =>
      staff[j].mutation(rounds.recordMatchResult, score(row)),
    );
    await measure("live tail", () =>
      until((v) =>
        v.matches.every((m) => m.players.some((p) => p.gameWins === 2)),
      ),
    );
    const publicRows = new Map(latest.matches.map((m) => [m.matchId, m]));
    for (const { match, players } of rows) {
      const seen = publicRows.get(match._id);
      assert.equal(seen.tableNumber, match.tableNumber ?? null);
      assert.deepEqual(
        seen.players.map((p) => [p.name, p.gameWins]),
        players.map((p, i) => [p.playerName, i === 0 ? 2 : 0]),
      );
    }
  } finally {
    unsubscribe();
  }
}

const probes = [
  "--dq",
  "--late",
  "--manual-byes",
  "--bracket-drops",
  "--automatic",
  "--automatic-third",
].filter((flag) => process.argv.includes(flag));
assert(
  probes.length <= 1 &&
    (!probes.length ||
      !process.argv.some((a) => ["--browser", "--bracket-first"].includes(a))),
);
const probe = probes[0];
if (process.argv.includes("--serial-drops"))
  assert(
    ["--automatic", "--automatic-third", "--bracket-drops"].includes(probe),
  );
if (process.argv.includes("--delay-cleanup")) assert(probe);

async function rehearse(
  { client, live, url, initialRanking, roster, histories, pendingData },
  size,
) {
  const review = process.argv.includes("--review-standings");
  const bracketFirst = process.argv.includes("--bracket-first");
  const staff = Array.from({ length: width }, () => client("Staff"));
  const owner = staff[0],
    spectator = client();
  const opening =
    probe === "--late" || probe === "--manual-byes" ? size - 1 : size;
  const entrants = Array.from({ length: opening }, (_, i) =>
    client("Player" + String(i + 1).padStart(4, "0")),
  );
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Local Field" },
  );
  await approveOrganization(owner, organizationId);
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Field " + size,
      format: "standard",
      playerCapacity: size,
      startDate: Date.now() + 3600000,
      phases: bracketFirst
        ? [
            {
              phaseOrder: 1,
              phaseType: "single_elimination",
              phaseRoundMode: "dynamic",
            },
          ]
        : [
            {
              phaseOrder: 1,
              phaseRoundMode: "fixed",
              phaseTotalRounds: probe === "--bracket-drops" ? 2 : probe ? 4 : 3,
              phaseCutoff:
                probe === "--bracket-drops"
                  ? null
                  : { kind: "top_X_players", playerCount: 8 },
            },
            {
              phaseOrder: 2,
              phaseType: "single_elimination",
              phaseRoundMode: "dynamic",
            },
          ],
    },
  );
  const event = { tournamentId };
  if (review)
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      reviewStandings: true,
    });
  await owner.mutation(lifecycle.publishTournament, event);
  const ids = await burst(
    "registerSelf",
    entrants,
    (c) => c.mutation(registrations.registerSelf, event),
    process.argv.includes("--serial-registration") ? 1 : width,
  );
  assert.equal(new Set(ids).size, opening);
  const board = () => owner.query(rounds.getPairingsBoard, event);
  const { field, tournament } = await board();
  assert.equal(field.confirmed, opening);
  assert.equal(field.active, opening);
  if (opening === size)
    await assert.rejects(
      client("Extra").mutation(registrations.registerSelf, event),
      /at capacity/,
    );
  assert.equal(
    (await entrants[0].query(registrations.getMyRegistration, event))._id,
    ids[0],
  );
  const page = { publicCode: tournament.publicCode };
  assert.equal(
    await spectator.query(lifecycle.getManagedTournament, page),
    null,
  );
  await assert.rejects(
    entrants[0].query(rounds.getPairingsBoard, event),
    /Unauthorized/,
  );
  await owner.mutation(registrations.setFixedTable, {
    registrationId: ids[0],
    table: 37,
    expectedTable: null,
  });
  const opponents = new Map(ids.map((id) => [id, []]));
  const points = new Map(ids.map((id) => [id, 0]));
  const pairs = new Set(),
    byes = new Set();
  const current = () => owner.query(rounds.getCurrentRound, event);
  const seats = (roundId) => owner.query(rounds.listRoundPairings, { roundId });
  // In review mode the public and player feeds must agree with the last
  // approved preview, even if staff have since changed the live standings.
  const approvals = new Map();
  // These fixtures use unique account names. A rename updates the name
  // on every approval without changing any approved standings values.
  const renames = new Map();
  const currentName = (name) => renames.get(name) ?? name;
  async function assertVisibleStandings(number) {
    const posted = (
      await spectator.query(publicResults.getPublicStandings, page)
    ).standings;
    const mine = await privateStandings(entrants[0], event);
    if (number === 0) {
      assert.equal(posted, null);
      assert.equal(mine, null);
      return;
    }
    const approved = approvals.get(number);
    assert.equal(posted.roundNumber, number);
    assert.equal(posted.final, approved.final);
    const expected = approved.rows.map((row) => ({
      ...row,
      name: currentName(row.name),
    }));
    assert.deepEqual(posted.rows, expected);
    assert.equal(mine.roundNumber, number);
    // A disqualified viewer no longer holds a place after a new approval.
    const own = await entrants[0].query(
      api.tournaments.player.getMyStanding,
      event,
    );
    if (own) assert.equal(own.version, mine.version);
    assert.deepEqual(
      mine.rows.filter((r) => r.rank === own?.rank).map((r) => r.name),
      expected
        .filter((r) => r.name === currentName("Player0001"))
        .map((r) => r.name),
    );
    assert.deepEqual(mine, posted);
  }
  async function approve(roundId, number, final = false, ranked = size) {
    const preview = await measure("preview standings " + number, () =>
      owner.query(rounds.previewStandings, { roundId }),
    );
    assert.equal(preview.roundNumber, number);
    assert.equal(preview.final, final);
    assert.equal(preview.rows.length, ranked);
    const previous = approvals.get(number);
    if (previous)
      await assert.rejects(
        owner.mutation(rounds.releaseStandings, {
          roundId,
          expectedToken: previous.token,
        }),
        /Standings changed/,
      );
    await settle();
    await measure("release standings " + number, () =>
      owner.mutation(rounds.releaseStandings, {
        roundId,
        expectedToken: preview.token,
      }),
    );
    approvals.set(number, preview);
    await assertVisibleStandings(number);
    assert.equal(await owner.query(rounds.previewStandings, { roundId }), null);
  }
  if (probe)
    return recovery({
      probe,
      reviewStandings: review
        ? {
            approve,
            assertVisibleStandings,
            rename: (from, to) => renames.set(from, to),
          }
        : null,
      pendingData,
      client,
      roster,
      histories,
      ids,
      entrants,
      event,
      board,
      seats,
      current,
      owner,
      spectator,
      page,
      checkSeats,
      burst,
      settle,
      measure,
      attempt,
      publishAndScore: (roundId, rows) =>
        publishAndScore({
          live,
          page,
          roundId,
          rows,
          matches: rows.filter((r) => r.players.length === 2),
          staff,
        }),
    });
  let roundId;
  async function advance(label) {
    await settle();
    const { advanceTarget } = await board();
    const outcome = await attempt(label, () =>
      owner.mutation(rounds.advance, {
        ...event,
        expectedTarget: advanceTarget,
      }),
    );
    const next = await current();
    if (outcome === undefined) {
      assert.equal(next._id, roundId);
      assert.equal(next.roundStatus, "completed");
      assert.equal((await board()).field.active, size);
      return null;
    }
    assert.notEqual(next._id, roundId);
    return next._id;
  }
  if (bracketFirst) {
    const first = await owner.mutation(rounds.startTournament, event);
    roundId = first;
    const rows = await seats(first);
    checkSeats(rows, ids, ids[0]);
    const matches = rows.filter((r) => r.players.length === 2);
    await publishAndScore({ live, page, roundId: first, rows, matches, staff });
    async function complete(label) {
      await settle();
      await measure(label, () =>
        owner.mutation(rounds.completeRound, { roundId: first }),
      );
      const result = await owner.query(rounds.listRoundStandings, {
        roundId: first,
      });
      assert.equal(result.length, size);
      const winners = new Set(rows.map((r) => r.players[0].playerId));
      for (const row of result)
        assert.equal(
          row.registrationStatus,
          winners.has(row.standing.playerId) ? "active" : "eliminated",
        );
      return result.map((row) => row.standing.playerId);
    }
    // Every pairing sends one player on, including each opening bye.
    async function assertAdvanced() {
      const { standings } = await spectator.query(
        publicResults.getPublicStandings,
        page,
      );
      assert.equal(standings.rows.length, size);
      const winners = new Set(rows.map((r) => r.players[0].playerName));
      assert.equal(winners.size, rows.length);
      for (const [i, row] of standings.rows.entries()) {
        const advanced = winners.has(row.name);
        assert.equal(advanced, i < rows.length);
        assert.equal(row.playoffStatus, advanced ? "active" : "eliminated");
      }
    }
    const original = await complete("bracket completion");
    if (review) {
      await assertVisibleStandings(0);
      await approve(first, 1);
    }
    await assertAdvanced();
    const second = await advance("bracket advance");
    assert(second);
    const originalSeats = draw(await seats(second));
    await settle();
    assert.equal(
      await measure("bracket rewind", () =>
        owner.mutation(rounds.rewindLatestRound, event),
      ),
      first,
    );
    assert.equal((await board()).field.active, size);
    assert.equal(
      (await spectator.query(publicResults.getPublicStandings, page)).standings,
      null,
    );
    assert.deepEqual(await complete("bracket recompletion"), original);
    if (review) {
      await assertVisibleStandings(0);
      await approve(first, 1);
    }
    await assertAdvanced();
    const regenerated = await advance("bracket regeneration");
    assert(regenerated && regenerated !== second);
    assert.deepEqual(draw(await seats(regenerated)), originalSeats);
    console.log("bracket rewind and regeneration verified", size);
    return;
  }
  let ranking = size % 2 ? initialRanking() : [];
  for (let n = 1; n <= 3; n++) {
    console.log("Swiss", n);
    roundId =
      n === 1
        ? await measure("startTournament", () =>
            owner.mutation(rounds.startTournament, event),
          )
        : await advance("advance");
    assert(roundId);
    let rows = await seats(roundId);
    if (n === 3) {
      const original = roundId;
      await settle();
      const reopened = await attempt("held rewind", () =>
        owner.mutation(rounds.rewindLatestRound, event),
      );
      if (reopened !== undefined) {
        const previous = await current();
        assert.equal(previous._id, reopened);
        assert.equal(previous.roundNumber, 2);
        assert.equal(previous.roundStatus, "in_progress");
        if (review) await assertVisibleStandings(1);
        await settle();
        await owner.mutation(rounds.completeRound, { roundId: reopened });
        if (review) {
          await assertVisibleStandings(1);
          await approve(reopened, 2);
        }
        roundId = await advance("redraw");
        assert(roundId && roundId !== original);
      } else {
        assert.equal((await current())._id, original);
      }
      const refreshed = await seats(roundId);
      assert.deepEqual(draw(refreshed), draw(rows));
      rows = refreshed;
    }
    checkSeats(rows, ids, ids[0]);
    const matches = rows.filter((r) => !r.players[0].isBye);
    assert.equal(matches.length, Math.floor(size / 2));
    assert.equal(rows.length, Math.ceil(size / 2));
    for (const {
      players: [a, b],
    } of rows) {
      points.set(a.playerId, points.get(a.playerId) + 3);
      if (!b) {
        assert(!byes.has(a.playerId));
        assert.equal(
          a.playerId,
          ranking.findLast((id) => !byes.has(id)),
        );
        byes.add(a.playerId);
      } else {
        const key = [a.playerId, b.playerId].sort().join("/");
        assert(!pairs.has(key));
        pairs.add(key);
        opponents.get(a.playerId).push(b.playerId);
        opponents.get(b.playerId).push(a.playerId);
      }
    }
    await assert.rejects(
      entrants[0].mutation(rounds.recordMatchResult, score(matches[0])),
      /Unauthorized/,
    );
    await publishAndScore({ live, page, roundId, rows, matches, staff });
    await assert.rejects(
      owner.mutation(rounds.recordMatchResult, score(matches[0])),
      /result changed/i,
    );
    await settle();
    await measure("completeRound", () =>
      owner.mutation(rounds.completeRound, { roundId }),
    );
    const standings = await measure("listRoundStandings", () =>
      owner.query(rounds.listRoundStandings, { roundId }),
    );
    const played = histories(roundId);
    ranking = standings.map(({ standing: s }, i) => {
      const past = played.get(s.playerId);
      assert.equal(s.rank, i + 1);
      assert.equal(s.matchPoints, points.get(s.playerId));
      assert.deepEqual(past.opponentIds, opponents.get(s.playerId));
      assert.equal(past.gameWins, 2 * s.matchWins);
      assert.equal(past.gameLosses, 2 * s.matchLosses);
      assert.equal(past.byeCount, Number(byes.has(s.playerId)));
      return s.playerId;
    });
    assert.equal(ranking.length, size);
    assert.deepEqual(new Set(ranking), new Set(ids));
    if (review) {
      await assertVisibleStandings(n - 1);
      if (n < 3) await approve(roundId, n);
    }
  }
  console.log("pairs", pairs.size, "byes", byes.size);
  const cut = await advance("cut");
  if (cut) {
    const bracket = await seats(cut);
    checkSeats(bracket, ranking.slice(0, 8), ids[0]);
    assert.equal(bracket.length, 4);
    for (const {
      players: [a, b],
    } of bracket)
      assert.equal(
        ranking.indexOf(a.playerId) + ranking.indexOf(b.playerId),
        7,
      );
    if (review) {
      await assertVisibleStandings(2);
      await approve(roundId, 3);
      const matches = await spectator.query(publicResults.getPublicMatches, {
        ...page,
        roundId: cut,
      });
      assert(
        !matches.phases.some((p) => p.rounds.some((r) => r.roundId === cut)),
      );
      assert.notEqual(matches.round?.roundId, cut);
    }
    const held = await spectator.query(publicResults.getPublicStandings, page);
    assert.equal(held.standings.rows.length, size);
    assert(!/eliminated"|"cut"/.test(JSON.stringify(held)));
    assert.equal((await board()).field.active, 8);
    await settle();
    await measure("cut rewind", () =>
      owner.mutation(rounds.rewindLatestRound, event),
    );
    const reopened = await current();
    assert.equal(reopened._id, roundId);
    assert.equal(reopened.roundStatus, "in_progress");
    const restored = await board();
    assert.equal(restored.field.active, size);
    assert(!restored.phases.some((p) => p.rounds.some((r) => r._id === cut)));
    assert.equal(
      (await spectator.query(publicResults.getPublicStandings, page)).standings
        .roundNumber,
      2,
    );
    assert.equal(
      (await owner.query(rounds.listRoundStandings, { roundId })).length,
      0,
    );
    await settle();
    await measure("recomplete", () =>
      owner.mutation(rounds.completeRound, { roundId }),
    );
    if (review) await assertVisibleStandings(2);
    const regenerated = await advance("regenerate cut");
    assert(regenerated && regenerated !== cut);
    assert.deepEqual(draw(await seats(regenerated)), draw(bracket));
    if (review) await approve(roundId, 3);
    // The table is a snapshot of round three, so releasing the bracket shows
    // the cut to staff alone and leaves nothing to approve again.
    const before = await spectator.query(
      publicResults.getPublicStandings,
      page,
    );
    await owner.mutation(rounds.publishPairings, { roundId: regenerated });
    assert.deepEqual(
      await spectator.query(publicResults.getPublicStandings, page),
      before,
    );
    if (review)
      assert.equal(
        await owner.query(rounds.previewStandings, { roundId }),
        null,
      );
    const staffRows = await owner.query(rounds.listRoundStandings, { roundId });
    assert.equal(staffRows.length, size);
    assert(
      staffRows.every(
        (r, i) => r.registrationStatus === (i < 8 ? "active" : "eliminated"),
      ),
    );
    console.log("cut, rewind and regeneration verified", size);
  } else {
    const standings = await owner.query(rounds.listRoundStandings, { roundId });
    assert.deepEqual(
      standings.map((row) => row.standing.playerId),
      ranking,
    );
    assert(standings.every((row) => row.registrationStatus === "active"));
    assert.equal((await board()).phases[1].rounds.length, 0);
    console.log("failed cut rolled back", size);
  }
  if (process.argv.includes("--browser")) {
    const { browserCheck } = await import("./browser.mjs");
    await browserCheck(url, page.publicCode, size, cut ? 4 : 3);
  }
  if (!cut) return;

  // Finish the regenerated bracket. Players below the cut keep their Swiss
  // places even as opponents' playoff games affect displayed percentages.
  let remaining = ranking.slice(0, 8);
  let final;
  while (remaining.length > 1) {
    final = (await current())._id;
    const rows = await seats(final);
    checkSeats(rows, remaining, ids[0]);
    assert.equal(rows.length, remaining.length / 2);
    await burst("playoff scores", rows, (row, j) =>
      staff[j].mutation(rounds.recordMatchResult, score(row)),
    );
    remaining = rows.map((row) => row.players[0].playerId);
    await settle();
    await measure("playoff completion", () =>
      owner.mutation(rounds.completeRound, { roundId: final }),
    );
    if (remaining.length > 1) {
      const roundId = await advance("playoff advance");
      assert(roundId);
      await owner.mutation(rounds.publishPairings, { roundId });
    }
  }
  await settle();
  await measure("completeTournament", () =>
    owner.mutation(lifecycle.completeTournament, event),
  );
  assert.equal((await board()).tournament.lifecycle, "completed");
  const places = await owner.query(rounds.listRoundStandings, {
    roundId: final,
  });
  assert.equal(places[0].standing.playerId, remaining[0]);
  assert.equal(places[0].standing.playoffStatus, "champion");
  assert.deepEqual(
    places.slice(8).map((p) => p.standing.playerId),
    ranking.slice(8),
  );
  if (review) {
    await assertVisibleStandings(3);
    await approve(final, 6, true);
  }
  const posted = await spectator.query(publicResults.getPublicStandings, page);
  assert.deepEqual(
    posted.standings.rows.map((p) => p.name),
    places.map((p) => p.playerName),
  );
  console.log("completed and verified final places", size);
}

const sizes = [17, 128, 512, 2048];
const selected = process.argv
  .slice(2)
  .filter(
    (arg) =>
      arg !== "--serial-registration" &&
      arg !== "--serial-drops" &&
      arg !== "--review-standings" &&
      arg !== probe &&
      arg !== "--delay-cleanup" &&
      arg !== "--bracket-first" &&
      arg !== "--browser" &&
      arg !== "--metrics" &&
      arg !== "--paced",
  )
  .map(Number);
for (const size of selected.length ? selected : sizes) {
  if (process.exitCode === 130) break;
  assert(sizes.includes(size));
  console.log("field", size);
  try {
    await isolated((local) => rehearse(local, size));
  } catch (error) {
    console.error(error);
    if (process.exitCode === 130) break;
    process.exitCode = 1;
  }
}
