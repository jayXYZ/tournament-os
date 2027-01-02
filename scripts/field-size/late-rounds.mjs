import assert from "node:assert/strict";
import { loadavg } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { isolated } from "./local.mjs";
import { costs, logMetrics, organizer, scoreRound } from "./steps.mjs";

// Play a full field deep into Swiss. Every player's stored history lists their
// opponents, so each round reads and folds more than the last.
const { values } = parseArgs({
  options: {
    size: { type: "string", default: "2048" },
    // 11 is the default length for 2,048 players and 16 the longest phase.
    rounds: { type: "string", default: "11" },
  },
});
const size = Number(values.size);
const total = Number(values.rounds);
assert([17, 128, 2048].includes(size));
assert(Number.isInteger(total) && total >= 2 && total <= 16);

const { rounds, testing, publicResults } = api.tournaments;
// One round writes about 9 MiB against a local limit of 4 MiB a second.
const settle = () => sleep(size === 2048 ? 2000 : 100);
const pairKey = (a, b) => [a, b].sort().join("/");

async function rehearse({ client, functionLogs, histories }) {
  const { owner, organizationId } = await organizer(client);
  const event = {
    tournamentId: await owner.mutation(testing.createTestTournament, {
      organizationId,
      dummyPlayerCount: size,
      roundsToGenerate: total,
      seed: 99,
      autoStart: true,
    }),
  };
  const { tournament } = await owner.query(rounds.getPairingsBoard, event);
  const page = { publicCode: tournament.publicCode };
  await settle();

  const { cost, print } = costs(functionLogs);
  const opponents = new Map();
  const met = new Set();
  let repeats = 0;
  let roundId = (await owner.query(rounds.getCurrentRound, event))._id;
  const seats = async () =>
    (await owner.query(rounds.listRoundPairings, { roundId })).map((row) =>
      row.players.map((player) => player.playerId),
    );
  const generate = (number, label) =>
    cost(label, number, "rounds:generateNextRound", () =>
      owner.mutation(rounds.generateNextRound, event),
    );
  const complete = (number, label) =>
    cost(label, number, "rounds:completeRound", () =>
      owner.mutation(rounds.completeRound, { roundId }),
    );

  async function play(number) {
    if (number > 1) {
      roundId = await generate(number, "pair");
      await settle();
    }
    let draw = await seats();
    // Before the last round is played, undo it the way a mistake at the
    // venue would be. Pairing it again must give the same draw.
    if (number === total) {
      const held = draw;
      const reopened = await cost(
        "rewind",
        number,
        "rounds:rewindLatestRound",
        () => owner.mutation(rounds.rewindLatestRound, event),
      );
      await settle();
      assert.equal(
        (await owner.query(rounds.getCurrentRound, event))._id,
        reopened,
      );
      roundId = reopened;
      await complete(number - 1, "complete again");
      await settle();
      roundId = await generate(number, "pair again");
      await settle();
      draw = await seats();
      assert.deepEqual(draw, held);
    }

    const seated = draw.flat();
    assert.equal(seated.length, size);
    assert.equal(new Set(seated).size, size);
    for (const [a, b] of draw) {
      for (const id of [a, b])
        if (id && !opponents.has(id)) opponents.set(id, []);
      if (!b) continue;
      const key = pairKey(a, b);
      if (met.has(key)) repeats++;
      met.add(key);
      opponents.get(a).push(b);
      opponents.get(b).push(a);
    }

    await scoreRound(owner, event.tournamentId, roundId);
    await settle();
    await complete(number, "complete");
    await settle();

    const standings = await cost(
      "staff standings",
      number,
      "rounds:listRoundStandings",
      () => owner.query(rounds.listRoundStandings, { roundId }),
    );
    assert.equal(standings.length, size);
    const played = histories(roundId);
    let previous = Infinity;
    for (const [i, { standing }] of standings.entries()) {
      assert.equal(standing.rank, i + 1);
      assert(standing.matchPoints <= previous);
      previous = standing.matchPoints;
      const { opponentIds } = played.get(standing.playerId);
      assert.deepEqual(opponentIds, opponents.get(standing.playerId));
    }
    const posted = await cost(
      "public standings",
      number,
      "publicResults:getPublicStandings",
      () => client().query(publicResults.getPublicStandings, page),
    );
    assert.equal(posted.standings.roundNumber, number);
    assert.equal(posted.standings.rows.length, size);
    console.log("round", number, "verified, load", loadavg()[0].toFixed(1));
  }

  // A long run that fails late still shows what the rounds before it cost.
  try {
    for (let number = 1; number <= total; number++) await play(number);
  } finally {
    print();
  }
  // A fresh opponent exists for everyone this early, so a repeat is a bug.
  if (size > total * 4) assert.equal(repeats, 0);
  console.log("verified", {
    size,
    rounds: total,
    repeats,
    node: process.version,
  });
}

await isolated(rehearse, { instrument: logMetrics, quiet: true });
