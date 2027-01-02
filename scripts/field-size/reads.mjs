import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { approveOrganization, isolated, privateStandings } from "./local.mjs";

// Only instrument the disposable copy. Keep argument/return validation and
// measure the actual adapters, including their normal authorization paths.
function instrument(dir) {
  function replace(file, target, replacement) {
    const path = dir + "/" + file;
    const source = readFileSync(path, "utf8");
    assert.equal(source.split(target).length, 2, file);
    writeFileSync(path, source.replace(target, replacement));
  }
  replace(
    "_generated/server.js",
    "export const query = queryGeneric;",
    `
    export const query = spec => queryGeneric({
      ...spec,
      async handler(ctx, args) {
        const result = await spec.handler(ctx, args);
        const metrics = await ctx.meta.getTransactionMetrics();
        console.log("read", JSON.stringify(Object.fromEntries(
          Object.entries(metrics).map(([k, v]) => [k, v.used])
        )));
        return result;
      }
    });
  `,
  );
  replace(
    "model/tournaments.ts",
    "const matches = await roundMatches(ctx, roundId);",
    `
    const matches = await roundMatches(ctx, roundId);
    const before = await ctx.meta.getTransactionMetrics();
  `,
  );
  replace(
    "model/tournaments.ts",
    "if (rows.length > MAX_TOURNAMENT_PLAYERS)",
    `
    const after = await ctx.meta.getTransactionMetrics();
    console.log("match players", JSON.stringify(Object.fromEntries(
      Object.entries(after).map(([k, v]) => [k, v.used - before[k].used])
    )));
    if (rows.length > MAX_TOURNAMENT_PLAYERS)
  `,
  );
}

const review = process.argv.includes("--review-standings");
const size = Number(process.argv[2] ?? 2048);
assert([16, 2048].includes(size));
const { lifecycle, registrations, player, publicResults, rounds } =
  api.tournaments;

async function readField({ client }) {
  const owner = client("Staff"),
    visitor = client();
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Local Field" },
  );
  await approveOrganization(owner, organizationId);
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Standings",
      format: "standard",
      playerCapacity: size,
      startDate: Date.now() + 3600000,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  const event = { tournamentId };
  if (review)
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      reviewStandings: true,
    });
  await owner.mutation(lifecycle.publishTournament, event);
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, event);
  const page = { publicCode: tournament.publicCode };
  // Single-flight writes avoid measuring registration contention or live fan-out.
  for (let i = 0; i < size; i++) {
    await client("Seat" + i).mutation(registrations.registerSelf, event);
    if ((i + 1) % 512 === 0) console.log("registered", i + 1);
  }
  const entrant = client("Seat1");
  const approvals = new Map();
  const approve = async (roundId) => {
    const preview = await owner.query(rounds.previewStandings, { roundId });
    await owner.mutation(rounds.releaseStandings, {
      roundId,
      expectedToken: preview.token,
    });
    approvals.set(
      preview.roundNumber,
      preview.rows.map((row) =>
        row.name === "Seat0" ? { ...row, name: "Renamed" } : row,
      ),
    );
    await pause();
  };
  const standings = async (number) => {
    const posted = (await visitor.query(publicResults.getPublicStandings, page))
      .standings;
    const mine = await privateStandings(entrant, event);
    for (const view of [posted, mine]) {
      assert.equal(view.roundNumber, number);
      assert.equal(view.rows.length, size);
      assert(view.rows.some((r) => r.name === "Renamed"));
      assert(!view.rows.some((r) => r.name === "Seat0"));
    }
    const own = await entrant.query(player.getMyStanding, event);
    assert.equal(own.version, mine.version);
    assert.equal(mine.rows.find((r) => r.rank === own.rank).name, "Seat1");
    assert.deepEqual(mine, posted);
    if (review) assert.deepEqual(posted.rows, approvals.get(number));
  };
  const pause = () => sleep(size === 2048 ? 4000 : 0);
  await pause();
  const first = await owner.mutation(rounds.startTournament, event);
  let second;
  for (const n of [1, 2]) {
    const roundId =
      n === 1 ? first : await owner.mutation(rounds.generateNextRound, event);
    console.log("held round", n);
    const pairs = await owner.query(rounds.listRoundPairings, { roundId });
    assert.equal(
      new Set(pairs.flatMap((m) => m.players.map((p) => p.playerId))).size,
      size,
    );
    const held = await visitor.query(publicResults.getPublicMatches, {
      ...page,
      roundId,
    });
    assert.equal(held.round?.roundId, n === 1 ? undefined : first);
    await owner.mutation(rounds.publishPairings, { roundId });
    const shown = await visitor.query(publicResults.getPublicMatches, page);
    assert.equal(shown.matches.length, size / 2);
    // What one reported result makes each client read again.
    console.log("one slice of round", n);
    const part = Math.min(64, size / 2);
    assert.equal(
      (await owner.query(rounds.listRoundPairings, { roundId, slice: 0 }))
        .length,
      part,
    );
    assert.equal(
      (
        await visitor.query(publicResults.getPublicMatches, {
          ...page,
          slice: 0,
        })
      ).matches.length,
      part,
    );
    await pause();
    for (const {
      match,
      players: [a, b],
    } of pairs) {
      await owner.mutation(rounds.recordMatchResult, {
        matchId: match._id,
        playerOneRegistrationId: a.playerId,
        playerTwoRegistrationId: b.playerId,
        playerOneGameWins: 2,
        playerTwoGameWins: 0,
        expectedResultRevisionId: null,
      });
    }
    await pause();
    await owner.mutation(rounds.completeRound, { roundId });
    await pause();
    if (n === 2) second = roundId;
    else if (review) await approve(first);
  }
  await owner.mutation(rounds.generateNextRound, event);
  await client("Seat0", "Renamed").mutation(api.users.upsertMe, {});
  if (review) {
    console.log("approved first round while second round standings are held");
    await standings(1);
    await approve(second);
  }
  console.log("held third round");
  await standings(2);
  await pause();
  await owner.mutation(rounds.rewindLatestRound, event);
  console.log("promoted first round");
  await standings(1);
  const staff = await owner.query(rounds.listRoundStandings, {
    roundId: first,
  });
  assert(staff.some((r) => r.playerName === "Renamed"));
  console.log("one chunk of staff standings");
  assert.deepEqual(
    await owner.query(rounds.listRoundStandings, { roundId: first, chunk: 0 }),
    staff.slice(0, 256),
  );
  const history = await visitor.query(publicResults.getPublicMatches, page);
  assert.equal(history.round.roundNumber, 2);
  assert(
    history.matches.some((m) => m.players.some((p) => p.name === "Seat0")),
  );
  assert.equal(
    (await entrant.query(player.getMyMatchHistory, event)).length,
    2,
  );
  console.log("verified standings and pairing history", size);
}

await isolated(readField, { instrument });
