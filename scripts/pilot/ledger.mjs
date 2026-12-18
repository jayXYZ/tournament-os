import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { api } from "../../packages/backend/convex/_generated/api.js";

export function ledger(ids, owner) {
  const number = (p) => ids.indexOf(p.playerId) + 1;
  // Descending fixed tiebreak order. Swap entries 1 and 7 to put Alpha at table 2.
  const order = [7, 2, 3, 4, 5, 6, 1, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  const rounds = [],
    roundIds = [];
  const pair = (players) => players.map(number).sort((a, b) => a - b);
  function rank(dq, count = rounds.length) {
    return JSON.parse(
      execFileSync("python3", ["scripts/pilot/ranks.py"], {
        input: JSON.stringify({ rounds: rounds.slice(0, count), order, dq }),
      }),
    );
  }
  function review(rows, drops = []) {
    const eligible = (
      rounds.length ? rank().map((r) => r[0]) : order.slice(0, 16)
    ).filter((n) => !drops.includes(n));
    const field = rows.flatMap((r) => pair(r.players));
    assert.deepEqual(
      field.toSorted((a, b) => a - b),
      eligible.toSorted((a, b) => a - b),
    );
    const previous = rounds.flat();
    const byes = previous.filter((r) => !r[2]).map((r) => r[1]);
    const expected =
      eligible.length % 2
        ? eligible.findLast((n) => !byes.includes(n))
        : undefined;
    assert.equal(rows.length, Math.ceil(field.length / 2));
    for (const { players } of rows) {
      const [a, b] = pair(players);
      if (!b) assert.equal(a, expected);
      else
        assert(
          !previous.some((r) => r[1] === a && r[2] === b),
          "Repeated opponents",
        );
    }
    console.log(
      "review",
      rounds.length + 1,
      "bye",
      expected,
      rows.map((r) => pair(r.players).join("-")).join(" "),
    );
  }
  async function check(roundId, dq) {
    const standings = await owner.query(
      api.tournaments.rounds.listRoundStandings,
      { roundId },
    );
    const actual = standings.map(({ standing: s }) => [
      number(s),
      s.rank,
      s.matchWins,
      s.matchLosses,
      s.matchDraws,
      s.matchPoints,
      s.opponentMatchWinPct,
      s.gameWinPct,
      s.opponentGameWinPct,
    ]);
    const expected = rank(dq, roundIds.indexOf(roundId) + 1);
    assert.deepEqual(actual, expected);
    return expected;
  }
  async function save(roundId, rows, dq) {
    const records = rows.map(({ match, players }) => {
      const [a, b] = players.toSorted((x, y) => number(x) - number(y));
      assert(match.currentResultRevisionId);
      if (b) {
        assert.equal(a.gameDraws, b.gameDraws);
        assert.equal(a.gameLosses, b.gameWins);
        assert.equal(b.gameLosses, a.gameWins);
      } else assert(a.isBye && a.gameWins === 2);
      return [
        match.tableNumber ?? 0,
        number(a),
        b ? number(b) : null,
        a.gameWins,
        a.gameLosses,
        a.gameDraws ?? 0,
      ];
    });
    rounds.push(records);
    roundIds.push(roundId);
    console.log("scores", JSON.stringify(records));
    return check(roundId, dq);
  }
  return {
    review,
    save,
    check,
    pair,
    number,
    roundIds,
    records: rounds,
    undo: () => {
      roundIds.pop();
      rounds.pop();
    },
  };
}
