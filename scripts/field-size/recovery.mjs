import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { api } from "../../packages/backend/convex/_generated/api.js";
const { rounds, registrations, player, adjudication, publicResults } =
  api.tournaments;

// Only 2–0 wins and at most two rounds. Every percentage before averaging
// is exactly 33, 50 or 100 hundredths. OMW and OGW are identical here.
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
        33,
        (100 * (opponent.wins - opponent.byes)) / opponent.opponents.length,
      );
    });
    s.omw = feeds.length ? feeds.reduce((a, b) => a + b) / feeds.length : 33;
    s.gwp = Math.max(33, (100 * s.wins) / history.length);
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
  extra,
  roster,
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
  async function release(n) {
    if (!reviewStandings) return;
    await reviewStandings.assertVisibleStandings(n - 1);
    await reviewStandings.approve(
      roundIds[n - 1],
      n,
      null,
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
    if (frozen) await reviewStandings.assertVisibleStandings(n);
    const visible = frozen ? null : await posted();
    if (!frozen) {
      assert.equal(visible.roundNumber, n);
      assert.equal(visible.rows.length, expected.length);
    }
    assert.equal(staff.length, expected.length);
    for (const [i, s] of expected.entries()) {
      const row = staff[i].standing;
      assert.equal(row.playerId, s.id);
      assert.deepEqual(row.opponentIds, s.opponents);
      assert.equal(row.byeCount, s.byes);
      assert.equal(row.gameWins, s.wins * 2);
      assert.equal(row.gameLosses, (n - s.wins) * 2);
      for (const r of visible ? [row, visible.rows[i]] : [row]) {
        assert.equal(r.rank, i + 1);
        assert.equal(r.matchPoints, s.wins * 3);
        assert.equal(r.matchLosses, n - s.wins);
        assert.equal(r.opponentMatchWinPct, s.omw / 100);
        assert.equal(r.opponentGameWinPct, s.omw / 100);
        assert.equal(r.gameWinPct, s.gwp / 100);
      }
      if (visible) assert.equal(visible.rows[i].name, s.name);
      for (const r of visible ? [staff[i], visible.rows[i]] : [staff[i]])
        assert.equal(
          r.registrationStatus,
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
  let drainAt;
  // In this isolated event at most four full draws can coexist, counting
  // the regenerated one. Inspect only the discarded IDs.
  async function checkCleanup() {
    if (!pendingData || field.length <= 1024) return;
    const stale = new Set(
      removed.flatMap((rows) => rows.map((r) => r.match._id)),
    );
    function counts() {
      return [
        "tournamentMatches",
        "tournamentMatchPlayers",
        "matchResultRevisions",
      ].map(
        (table) =>
          pendingData(table, 8192).filter((row) =>
            stale.has(row.tournamentMatchId ?? row._id),
          ).length,
      );
    }
    const before = counts();
    assert.deepEqual(before, [
      0,
      removed.flat().reduce((n, row) => n + row.players.length, 0),
      removed.flat().filter((row) => row.match.currentResultRevisionId).length,
    ]);
    console.log("pending matches, seats, revisions", before);
    await sleep(Math.max(0, drainAt - Date.now()));
    assert.deepEqual(counts(), [0, 0, 0]);
    console.log("cleanup verified");
  }
  async function rewind(n) {
    await settle();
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
      if (n > 1) await verify(n - 1, true);
      else assert.equal(await posted(), null);
      console.log("rollback verified");
      return false;
    }
    removed.push(history[n - 1]);
    drainAt = Date.now() + 33000;
    assert.equal(result, roundIds[n - 2] ?? null);
    const state = await board();
    assert.equal(state.field.confirmed, field.length);
    assert.equal(
      state.field.active,
      field.length - dropped.size - Number(!!dq),
    );
    assert(!state.phases[0].rounds.some((r) => r._id === roundIds[n - 1]));
    if (n > 1) {
      assert.equal((await current())._id, result);
      assert.equal((await current()).roundStatus, "in_progress");
      assert.deepEqual(await standings(result), []);
    } else assert.equal(state.tournament.lifecycle, "registration");
    if (n > 2) await verify(n - 2, true);
    else if (reviewStandings) await reviewStandings.assertVisibleStandings(0);
    else assert.equal(await posted(), null);
    return true;
  }
  const automatic = probe === "--automatic";
  const count = automatic ? 1 : 2;
  let ranking;
  for (let i = 0; i < count; i++) {
    const id =
      i === 0
        ? await owner.mutation(rounds.startTournament, event)
        : await advance("advance");
    const rows = await seats(id);
    checkSeats(rows, ids, ids[0]);
    if (automatic) {
      await owner.mutation(rounds.publishPairings, { roundId: id });
      const clients = new Map(ids.map((id, i) => [id, entrants[i]]));
      const losers = rows.flatMap((r) => r.players.slice(1));
      await burst("concessions", losers, async ({ playerId }) => {
        const client = clients.get(playerId);
        const review = await client.query(player.getMyCurrentMatch, event);
        await client.mutation(player.dropSelf, {
          ...event,
          expectedDropToken: review.dropToken,
        });
        dropped.add(playerId);
      });
    } else await publishAndScore(id, rows);
    history.push(await seats(id));
    roundIds.push(id);
    if (automatic)
      for (const { match, players } of history[0])
        assert.equal(
          match.currentResultKind,
          players.length === 1 ? "bye" : "concession",
        );
    await settle();
    await measure("complete", () =>
      owner.mutation(rounds.completeRound, { roundId: id }),
    );
    await release(i + 1);
    ranking = await verify(i + 1);
  }
  const held = await advance("held");
  roundIds.push(held);
  if (automatic) {
    history.push(await seats(held));
    checkSeats(
      history[1],
      ids.filter((id) => !dropped.has(id)),
      ids[0],
    );
    if ((await rewind(2)) && (await rewind(1))) {
      for (const id of [ids.find((id) => !dropped.has(id)), [...dropped][0]]) {
        const c = entrants[ids.indexOf(id)];
        assert.deepEqual(await c.query(player.getMyMatchHistory, event), []);
        assert.equal(
          (await c.query(player.getMyCurrentMatch, event)).kind,
          "not_started",
        );
      }
      await checkCleanup();
      await reviewStandings?.assertVisibleStandings(0);
    }
    return;
  }
  await settle();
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
      extra.mutation(registrations.registerSelf, event),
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
  history.push(await seats(held));
  checkSeats(history[2], ids, ids[0]);
  await verify(2, true);
  if (!(await rewind(3))) return;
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
  const entrant = entrants[ids.findIndex((id) => id !== dq)];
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
    (await entrant.query(player.getLatestStandings, event)).rows.map(
      (r) => r.name,
    ),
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
  await checkCleanup();
  await reviewStandings?.assertVisibleStandings(2);
  assert.deepEqual(await seats(regenerated), rows);
  console.log("regeneration verified", probe, ranking.length);
}
