import assert from "node:assert/strict";
import { loadavg } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { isolated } from "./local.mjs";
import { costs, logMetrics, organizer, scoreRound } from "./steps.mjs";

// A full Booster Draft: seat every pod, undo it, seat it again, start deck
// building, then pair and play the three rounds inside the pods.
const { values } = parseArgs({
  options: { size: { type: "string", default: "2048" } },
});
const size = Number(values.size);
assert([16, 128, 2048].includes(size));
const pods = size / 8;

const { draft, lifecycle, rounds, testing } = api.tournaments;
// A full-field write can use up to two seconds of the local 4 MiB a second.
const settle = () => sleep(size === 2048 ? 3000 : 100);

async function rehearse({ client, functionLogs }) {
  const { owner, organizationId } = await organizer(client);
  const tournamentId = await owner.mutation(testing.createTestTournament, {
    organizationId,
    format: "draft",
    dummyPlayerCount: size,
    roundsToGenerate: 3,
    seed: 99,
  });
  const event = { tournamentId };
  await settle();
  await owner.mutation(lifecycle.publishTournament, event);
  await settle();
  const board = () => owner.query(rounds.getPairingsBoard, event);
  const phase = { phaseId: (await board()).phases[0].phase._id };
  const { cost, print } = costs(functionLogs);

  const seated = async (row) => {
    await cost("startDraft", row, "draft:startDraft", () =>
      owner.mutation(draft.startDraft, phase),
    );
    await settle();
    const { draftStatus, seats } = await cost(
      "listDraftSeats",
      row,
      "draft:listDraftSeats",
      () => owner.query(draft.listDraftSeats, phase),
    );
    assert.equal(draftStatus, "drafting");
    assert.equal(seats.length, size);
    assert.equal(new Set(seats.map((s) => s.registrationId)).size, size);
    assert.deepEqual(
      seats.map((s) => [s.podNumber, s.seatNumber]),
      Array.from({ length: size }, (_, i) => [
        Math.floor(i / 8) + 1,
        (i % 8) + 1,
      ]),
    );
    return seats.map((s) => s.registrationId);
  };
  const first = await seated("first");
  const { tournament } = await board();
  await cost("undoDraft", "first", "draft:undoDraft", () =>
    owner.mutation(draft.undoDraft, {
      ...phase,
      expectedRevision: tournament.progressionRevision ?? 0,
    }),
  );
  await settle();
  const undone = await board();
  assert.equal(undone.tournament.lifecycle, "upcoming");
  assert.equal(
    (await owner.query(draft.listDraftSeats, phase)).seats.length,
    0,
  );
  const seats = await seated("again");
  assert.deepEqual(seats, first);
  const podOf = new Map(seats.map((id, i) => [id, Math.floor(i / 8)]));
  const seatOf = new Map(seats.map((id, i) => [id, i % 8]));

  await cost("startDeckBuilding", "first", "draft:startDeckBuilding", () =>
    owner.mutation(draft.startDeckBuilding, phase),
  );
  const met = new Set();
  for (let number = 1; number <= 3; number++) {
    const roundId = await cost(
      "pair pods",
      number,
      number === 1 ? "rounds:startTournament" : "rounds:generateNextRound",
      () =>
        owner.mutation(
          number === 1 ? rounds.startTournament : rounds.generateNextRound,
          event,
        ),
    );
    const draw = (await owner.query(rounds.listRoundPairings, { roundId })).map(
      (row) => row.players.map((player) => player.playerId),
    );
    assert.equal(draw.length, size / 2);
    assert.equal(new Set(draw.flat()).size, size);
    for (const [a, b] of draw) {
      assert.equal(podOf.get(a), podOf.get(b));
      const key = [a, b].sort().join("/");
      assert(!met.has(key));
      met.add(key);
      // Round one crosses the table: seat 1 plays seat 5.
      if (number === 1)
        assert.equal(Math.abs(seatOf.get(a) - seatOf.get(b)), 4);
    }
    await settle();
    await scoreRound(owner, tournamentId, roundId);
    await settle();
    await cost("complete round", number, "rounds:completeRound", () =>
      owner.mutation(rounds.completeRound, { roundId }),
    );
    await settle();
    console.log("round", number, "verified, load", loadavg()[0].toFixed(1));
  }
  print();
  console.log("verified", { size, pods, node: process.version });
}

await isolated(rehearse, { instrument: logMetrics, quiet: true });
