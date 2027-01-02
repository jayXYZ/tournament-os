import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { privateStandings } from "./local.mjs";
import { api } from "../../packages/backend/convex/_generated/api.js";
const { rounds, registrations, player, adjudication, publicResults } =
  api.tournaments;

// Only 2–0 wins and at most three rounds. 1,800 is divisible by
// 100 (the floor) and by 2 and 3 twice (records and their means).
// Exact integer keys suffice here. OMW and OGW are identical.
const scale = 1800,
  floor = 594;
function oracle(roster, history) {
  const stats = new Map(
    roster.map((r) => [
      r._id,
      {
        id: r._id,
        seed: r.tiebreakRandom,
        name: r.playerName,
        wins: 0,
        byes: 0,
        opponents: [],
      },
    ]),
  );
  for (const rows of history)
    for (const {
      players: [a, b],
    } of rows) {
      const winner = stats.get(a.playerId);
      winner.wins++;
      if (!b) winner.byes++;
      else {
        winner.opponents.push(b.playerId);
        stats.get(b.playerId).opponents.push(a.playerId);
      }
    }
  for (const s of stats.values()) {
    const feeds = s.opponents.map((id) => {
      const opponent = stats.get(id);
      return Math.max(
        floor,
        (scale * (opponent.wins - opponent.byes)) / opponent.opponents.length,
      );
    });
    s.omw = feeds.length ? feeds.reduce((a, b) => a + b) / feeds.length : floor;
    s.gwp = Math.max(floor, (scale * s.wins) / history.length);
  }
  return [...stats.values()].sort(
    (a, b) =>
      b.wins - a.wins ||
      b.omw - a.omw ||
      b.gwp - a.gwp ||
      b.seed - a.seed ||
      a.id.localeCompare(b.id),
  );
}

export async function recovery({
  probe,
  reviewStandings,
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
  publishAndScore,
}) {
  let field = roster();
  assert.equal(field.length, ids.length);
  const dropped = new Set();
  let dq, late;
  const history = [],
    roundIds = [];
  const posted = async () =>
    (await spectator.query(publicResults.getPublicStandings, page)).standings;
  const standings = (roundId) =>
    owner.query(rounds.listRoundStandings, { roundId });
  // In the bracket probe leave Swiss round two under review. Reopening
  // the approved opener must skip it and fall back to round one.
  const bracket = probe === "--bracket-drops";
  const visibleRound = (n) => (bracket && n === 2 ? 1 : n);
  let heldPreview;
  async function release(n) {
    if (!reviewStandings) return;
    await reviewStandings.assertVisibleStandings(visibleRound(n - 1));
    if (bracket && n === 2) {
      heldPreview = await owner.query(rounds.previewStandings, {
        roundId: roundIds[1],
      });
      assert(heldPreview);
      return;
    }
    await reviewStandings.approve(
      roundIds[n - 1],
      n,
      false,
      field.length - Number(!!dq),
    );
  }
  async function verify(n, held = false) {
    const expected = oracle(field, history.slice(0, n)).filter(
      (s) => s.id !== dq,
    );
    const staff = await standings(roundIds[n - 1]);
    // A roster change can restack the staff table before approval. Compare
    // both reader feeds with the original approval throughout that interval.
    const frozen = held && reviewStandings;
    if (frozen) await reviewStandings.assertVisibleStandings(visibleRound(n));
    const visible = frozen ? null : await posted();
    if (!frozen) {
      assert.equal(visible.roundNumber, n);
      assert.equal(visible.rows.length, expected.length);
    }
    assert.equal(staff.length, expected.length);
    const played = histories(roundIds[n - 1]);
    for (const [i, s] of expected.entries()) {
      const row = staff[i].standing;
      const past = played.get(s.id);
      assert.equal(row.playerId, s.id);
      assert.deepEqual(past.opponentIds, s.opponents);
      assert.equal(past.byeCount, s.byes);
      assert.equal(past.gameWins, s.wins * 2);
      assert.equal(past.gameLosses, (n - s.wins) * 2);
      for (const r of visible ? [row, visible.rows[i]] : [row]) {
        assert.equal(r.rank, i + 1);
        assert.equal(r.matchPoints, s.wins * 3);
        assert.equal(r.matchLosses, n - s.wins);
        assert.equal(r.opponentMatchWinPct, s.omw / scale);
        assert.equal(r.opponentGameWinPct, s.omw / scale);
        assert.equal(r.gameWinPct, s.gwp / scale);
      }
      assert.equal(staff[i].playerName, s.name);
      if (visible) assert.equal(visible.rows[i].name, s.name);
      assert.equal(
        staff[i].registrationStatus,
        dropped.has(s.id) ? "dropped" : "active",
      );
    }
    console.log("verified ranks", n, expected.length);
    return expected;
  }
  async function advance(label) {
    await settle();
    const { advanceTarget } = await board();
    await measure(label, () =>
      owner.mutation(rounds.advance, {
        ...event,
        expectedTarget: advanceTarget,
      }),
    );
    const next = await current();
    assert.equal(next.pairingsPublishedAt, undefined);
    return next._id;
  }
  const removed = [];
  // Every version of a round's standings a rewind replaced or took away.
  const retired = [];
  let drainAt;
  // At most 8,192 seats, including two full Swiss draws, the full
  // bracket, its half-size successor and the half-size redraw. Standings can
  // hold twice that: each round's own and every version waiting for cleanup.
  async function checkCleanup() {
    if (!pendingData || field.length <= 512) return;
    const stale = new Set(
      removed.flatMap((rows) => rows.map((r) => r.match._id)),
    );
    const snapshots = new Set(retired.map((round) => round.standingsId));
    function counts() {
      return [
        ["tournamentMatches", 8192],
        ["tournamentMatchPlayers", 8192],
        ["matchResultRevisions", 8192],
        ["roundStandings", 16384],
        ["standingsHistories", 512],
        ["standingsSnapshots", 512],
      ].map(([table, bound]) => {
        const rows = pendingData(table, bound + 1);
        assert(
          rows.length <= bound,
          `${table} exceeds the cleanup probe bound`,
        );
        return rows.filter((row) =>
          table.startsWith("standings") || table === "roundStandings"
            ? snapshots.has(row.snapshotId ?? row._id)
            : stale.has(row.tournamentMatchId ?? row._id),
        ).length;
      });
    }
    const before = counts();
    assert.deepEqual(before, [
      probe === "--manual-byes" && ids.length > 1024 ? ids.length : 0,
      removed.flat().reduce((n, row) => n + row.players.length, 0),
      removed.flat().filter((row) => row.match.currentResultRevisionId).length,
      retired.reduce((n, round) => n + round.standingsCount, 0),
      before[4],
      retired.length,
    ]);
    // A round that stays completed can pass its histories to the new version.
    const chunks = (rounds) =>
      rounds.reduce((n, round) => n + Math.ceil(round.standingsCount / 128), 0);
    assert(before[4] >= chunks(retired.filter((round) => round.reopened)));
    assert(before[4] <= chunks(retired));
    console.log(
      "pending matches, seats, revisions, standings, histories, snapshots",
      before,
    );
    await sleep(Math.max(0, drainAt - Date.now()));
    assert.deepEqual(counts(), [0, 0, 0, 0, 0, 0]);
    console.log("cleanup verified");
  }
  function currentStandings() {
    const rows = pendingData?.("tournamentRounds", 64) ?? [];
    return rows.filter((round) => round.standingsId);
  }
  async function rewind(n) {
    await settle();
    const before = currentStandings();
    const result = await attempt("rewind " + n, () =>
      owner.mutation(rounds.rewindLatestRound, event),
    );
    if (result === undefined) {
      assert.equal((await current())._id, roundIds[n - 1]);
      assert.deepEqual(await seats(roundIds[n - 1]), history[n - 1]);
      if (late)
        assert.deepEqual(
          roster().find((r) => r._id === late).lateEntry.roundIds,
          roundIds,
        );
      if (bracket && n === 4) await verifyBracket();
      else if (n > 1) await verify(n - 1, true);
      else assert.equal(await posted(), null);
      console.log("rollback verified");
      return false;
    }
    removed.push(history[n - 1]);
    const after = new Map(
      currentStandings().map((round) => [round._id, round.standingsId]),
    );
    for (const round of before)
      if (after.get(round._id) !== round.standingsId)
        retired.push({ ...round, reopened: !after.has(round._id) });
    if (n > 1 && pendingData)
      assert(retired.some((r) => r.reopened && r._id === roundIds[n - 2]));
    drainAt = Date.now() + 33000;
    assert.equal(result, roundIds[n - 2] ?? null);
    const state = await board();
    assert.equal(state.field.confirmed, field.length);
    assert.equal(
      state.field.active,
      field.length - dropped.size - Number(!!dq),
    );
    assert(
      !state.phases.some((p) =>
        p.rounds.some((r) => r._id === roundIds[n - 1]),
      ),
    );
    if (n > 1) {
      assert.equal((await current())._id, result);
      assert.equal((await current()).roundStatus, "in_progress");
      assert.deepEqual(await standings(result), []);
    } else {
      assert.equal(state.tournament.lifecycle, "upcoming");
      assert.equal(state.tournament.registration, "closed");
    }
    if (n > 2) await verify(n - 2, true);
    else if (reviewStandings) await reviewStandings.assertVisibleStandings(0);
    else assert.equal(await posted(), null);
    return true;
  }
  const automatic =
    bracket || probe === "--automatic" || probe === "--automatic-third";
  const count =
    bracket || probe === "--automatic-third" ? 3 : automatic ? 1 : 2;
  async function verifyBracket() {
    const staff = await standings(roundIds[2]);
    const visible = await posted();
    assert.equal(visible.roundNumber, 3);
    assert.equal(staff.length, field.length);
    assert.equal(visible.rows.length, field.length);
    assert.deepEqual(
      new Set(staff.map((r) => r.standing.playerId)),
      new Set(ids),
    );
    for (const [i, row] of staff.entries()) {
      const status = dropped.has(row.standing.playerId) ? "dropped" : "active";
      assert.equal(
        status,
        i < field.length - dropped.size ? "active" : "dropped",
      );
      assert.equal(row.registrationStatus, status);
      assert.equal(visible.rows[i].name, row.playerName);
      assert.equal(visible.rows[i].rank, i + 1);
    }
  }
  let ranking;
  for (let i = 0; i < count; i++) {
    const id =
      i === 0
        ? await owner.mutation(rounds.startTournament, event)
        : await advance("advance");
    const rows = await seats(id);
    checkSeats(rows, ids, ids[0]);
    const concessions = automatic && i === count - 1;
    if (concessions) {
      await owner.mutation(rounds.publishPairings, { roundId: id });
      const clients = new Map(ids.map((id, i) => [id, entrants[i]]));
      const losers = rows.flatMap((r) => r.players.slice(1));
      await burst(
        "concessions",
        losers,
        async ({ playerId }) => {
          const client = clients.get(playerId);
          const review = await client.query(player.getMyCurrentMatch, event);
          await client.mutation(player.dropSelf, {
            ...event,
            expectedDropToken: review.dropToken,
          });
          dropped.add(playerId);
        },
        process.argv.includes("--serial-drops") ? 1 : undefined,
      );
    } else await publishAndScore(id, rows);
    history.push(await seats(id));
    roundIds.push(id);
    if (concessions)
      for (const { match, players } of history[i])
        assert.equal(
          match.currentResultKind,
          players.length === 1 ? "bye" : "concession",
        );
    await settle();
    await measure("complete", () =>
      owner.mutation(rounds.completeRound, { roundId: id }),
    );
    await release(i + 1);
    if (bracket && concessions) await verifyBracket();
    else ranking = await verify(i + 1, bracket && i === 1);
  }
  const held = await advance("held");
  roundIds.push(held);
  if (automatic) {
    history.push(await seats(held));
    checkSeats(
      history[count],
      ids.filter((id) => !dropped.has(id)),
      ids[0],
    );
    if ((await rewind(count + 1)) && (await rewind(count))) {
      for (const id of [ids.find((id) => !dropped.has(id)), [...dropped][0]]) {
        const c = entrants[ids.indexOf(id)];
        assert.deepEqual(
          (await c.query(player.getMyMatchHistory, event)).map(
            (row) => row.roundNumber,
          ),
          count === 1 ? [] : [1, 2],
        );
        assert.equal(
          (await c.query(player.getMyCurrentMatch, event)).kind,
          count === 1 ? "not_started" : "match",
        );
      }
      if (count === 3) {
        const active = field.find((r) => !dropped.has(r._id));
        await client(active.playerName, "Pending rename").mutation(
          api.users.upsertMe,
          {},
        );
        reviewStandings?.rename(active.playerName, "Pending rename");
        active.playerName = "Pending rename";
        await verify(1, true);
      }
      if (bracket) {
        const roundId = roundIds[1];
        await settle();
        await measure("recomplete", () =>
          owner.mutation(rounds.completeRound, { roundId }),
        );
        if (heldPreview) {
          await assert.rejects(
            owner.mutation(rounds.releaseStandings, {
              roundId,
              expectedToken: heldPreview.token,
            }),
            /Standings changed/,
          );
        }
        const survivors = (await verify(2, true)).filter(
          (r) => !dropped.has(r.id),
        );
        const fresh = await advance("regenerate bracket");
        assert.notEqual(fresh, roundIds[2]);
        const replacement = await seats(fresh);
        checkSeats(
          replacement,
          survivors.map((r) => r.id),
          ids[0],
        );
        // One winner per original bracket match leaves a power of two.
        // Every high seed must face its complementary low seed.
        const seeds = new Map(survivors.map((r, i) => [r.id, i + 1]));
        for (const {
          players: [a, b],
        } of replacement) {
          assert(b);
          assert.equal(
            seeds.get(a.playerId) + seeds.get(b.playerId),
            survivors.length + 1,
          );
        }
        assert.equal(
          replacement
            .flatMap((r) => r.players)
            .filter((p) => p.playerName === "Pending rename").length,
          1,
        );
        assert.deepEqual(await seats(roundId), history[1]);
        await checkCleanup();
        await verify(2, true);
        assert.deepEqual(await seats(fresh), replacement);
        return;
      }
      await checkCleanup();
      if (count === 3) await verify(1, true);
      else await reviewStandings?.assertVisibleStandings(0);
    }
    return;
  }
  await settle();
  if (probe === "--manual-byes") {
    const draw = await seats(held);
    checkSeats(draw, ids, ids[0]);
    // Each edit bumps the same pairing revision. Keep them serial.
    await measure("manual bye edits", async () => {
      for (const { match, players } of draw) {
        if (players.length === 1) continue;
        await owner.mutation(rounds.breakPairing, { matchId: match._id });
        for (const { playerId } of players)
          await owner.mutation(rounds.assignBye, {
            roundId: held,
            registrationId: playerId,
          });
      }
    });
    const byes = await seats(held);
    assert.equal(byes.length, ids.length);
    assert(byes.every((r) => r.match.currentResultKind === "bye"));
    await settle();
  }
  if (probe === "--dq") {
    dq = ranking[0].id;
    const target = { registrationId: dq };
    const review = await owner.query(adjudication.preview, { target });
    assert(review.held);
    const result = await measure("DQ", () =>
      owner.mutation(adjudication.record, {
        decision: { kind: "dq", ...target, reason: "Local DQ" },
        expectedReviewToken: review.reviewToken,
      }),
    );
    assert(result.revisionId);
    console.log(
      "DQ ranks",
      oracle(field, history.slice(0, 1)).findIndex((s) => s.id === dq) + 1,
      1,
    );
  } else {
    await assert.rejects(
      client("Extra").mutation(registrations.registerSelf, event),
      /not open for registration/,
    );
    const args = { ...event, player: { displayName: "Late Guest" } };
    const expected = await owner.query(registrations.previewLateEntry, args);
    assert.equal(expected.seatsRemaining, 1);
    assert.deepEqual(
      expected.rounds.map((r) => r.state),
      ["completed", "completed", "held"],
    );
    await assert.rejects(
      entrants[0].query(registrations.previewLateEntry, args),
      /Unauthorized/,
    );
    const result = await measure("admission", () =>
      owner.mutation(registrations.admitLatePlayer, {
        ...args,
        expected,
        reason: "Delayed",
      }),
    );
    assert.equal(result.kind, "admitted");
    assert.equal(result.firstEligibleRound, 4);
    late = result.registrationId;
    field = roster();
    assert.deepEqual(
      field.find((r) => r._id === late).lateEntry.roundIds,
      roundIds,
    );
    assert.equal(await owner.query(registrations.getLateEntrySeats, event), 0);
    await assert.rejects(
      owner.query(registrations.previewLateEntry, args),
      /at capacity/,
    );
  }
  // Rename a continuing player after round one stopped being latest.
  // The promoted standings must use the new name, but the old draws must not.
  const releaseTarget = (await board()).advanceTarget;
  const index = ids.findIndex((id) => id !== dq);
  const renamed = field.find((r) => r._id === ids[index]);
  const original = renamed.playerName;
  renamed.playerName = "Renamed";
  await client(original, renamed.playerName).mutation(api.users.upsertMe, {});
  reviewStandings?.rename(original, renamed.playerName);
  assert.equal((await board()).advanceTarget, releaseTarget);
  assert.equal(
    (await standings(roundIds[0])).find(
      (r) => r.standing.playerId === renamed._id,
    ).playerName,
    original,
  );
  history.push(await seats(held));
  checkSeats(history[2], ids, ids[0]);
  await verify(2, true);
  if (!(await rewind(3))) return;
  if (probe === "--manual-byes")
    await assert.rejects(
      owner.mutation(rounds.breakPairing, { matchId: history[2][0].match._id }),
      /Match not found/,
    );
  const promoted = await privateStandings(entrants[index], event);
  assert.equal(promoted.roundNumber, 1);
  const place = await entrants[index].query(player.getMyStanding, event);
  assert.equal(place.version, promoted.version);
  assert.equal(
    promoted.rows.find((r) => r.rank === place.rank).name,
    renamed.playerName,
  );
  assert.deepEqual(await seats(roundIds[1]), history[1]);
  if (late)
    assert.deepEqual(
      roster().find((r) => r._id === late).lateEntry.roundIds,
      roundIds.slice(0, 2),
    );
  await settle();
  await measure("recomplete", () =>
    owner.mutation(rounds.completeRound, { roundId: roundIds[1] }),
  );
  await release(2);
  ranking = await verify(2);
  const regenerated = await advance("regenerate");
  assert.notEqual(regenerated, held);
  await assert.rejects(
    owner.mutation(rounds.advance, { ...event, expectedTarget: releaseTarget }),
    /tournament changed/i,
  );
  const rows = await seats(regenerated);
  checkSeats(
    rows,
    ranking.map((s) => s.id),
    ids[0],
  );
  for (const {
    players: [a, b],
  } of rows) {
    if (b)
      assert(
        !ranking
          .find((s) => s.id === a.playerId)
          .opponents.includes(b.playerId),
      );
    else assert.equal(a.playerId, ranking.findLast((s) => !s.byes).id);
  }
  await verify(2);
  const entrant = entrants[index];
  assert.equal(
    (await entrant.query(player.getMyCurrentMatch, event)).kind,
    "pairings_pending",
  );
  assert.deepEqual(
    (await entrant.query(player.getMyMatchHistory, event)).map(
      (row) => row.roundNumber,
    ),
    [1, 2],
  );
  assert.deepEqual(
    (await privateStandings(entrant, event)).rows.map((r) => r.name),
    ranking.map((s) => s.name),
  );
  if (dq)
    assert.equal(
      (await entrants[ids.indexOf(dq)].query(player.getMyCurrentMatch, event))
        .kind,
      "no_match",
    );
  const published = await spectator.query(publicResults.getPublicMatches, page);
  assert.equal(published.round.roundId, roundIds[1]);
  const historicalNames = published.matches.flatMap((m) =>
    m.players.map((p) => p.name),
  );
  assert(historicalNames.includes(original));
  assert(!historicalNames.includes(renamed.playerName));
  assert.equal(
    rows.flatMap((r) => r.players).find((p) => p.playerId === renamed._id)
      .playerName,
    renamed.playerName,
  );
  console.log("verified renamed standings and historical pairings");
  await checkCleanup();
  await reviewStandings?.assertVisibleStandings(2);
  assert.deepEqual(await seats(regenerated), rows);
  console.log("regeneration verified", probe, ranking.length);
}
