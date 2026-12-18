import { expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerIdentity,
  playOutCurrentRound,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { rounds, registrations } = api.tournaments;

test.each([8, 10])(
  "phase two opens at round %i with every leader floating after the trailing group draws round-robin",
  async (size) => {
    const t = createConvexTest(true);
    const organizer = t.withIdentity(organizerIdentity);
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      {
        name: "Swiss after drops",
        playerCount: 3 * size,
        autoPublishPairings: false,
        phases: [
          {
            phaseOrder: 1,
            phaseRoundMode: "fixed",
            phaseTotalRounds: size - 1,
          },
          { phaseOrder: 2, phaseRoundMode: "fixed", phaseTotalRounds: 1 },
        ],
      },
    );
    const leaders = registrationIds.slice(0, size);
    const trailers = registrationIds.slice(size, 2 * size);
    const departing = registrationIds.slice(2 * size);

    // Build the audit histories through held pairing edits and real scores.
    // Rotate all but one trailing player to meet every other exactly once.
    const ring = [...trailers];
    for (let r = 0; r < size - 1; r++) {
      const roundId = await organizer.mutation(
        r === 0 ? rounds.startTournament : rounds.generateNextRound,
        { tournamentId },
      );
      for (const { match } of await organizer.query(rounds.listRoundPairings, {
        roundId,
      })) {
        await organizer.mutation(rounds.breakPairing, { matchId: match._id });
      }
      async function play(
        playerOneRegistrationId: Id<"tournamentRegistrations">,
        playerTwoRegistrationId: Id<"tournamentRegistrations">,
        result: "win" | "draw",
      ) {
        const players = { playerOneRegistrationId, playerTwoRegistrationId };
        const matchId = await organizer.mutation(rounds.pairPlayers, {
          roundId,
          ...players,
        });
        await organizer.mutation(rounds.recordMatchResult, {
          matchId,
          ...players,
          playerOneGameWins: result === "draw" ? 0 : 2,
          playerTwoGameWins: 0,
          gameDraws: result === "draw" ? 3 : 0,
        });
      }
      for (let i = 0; i < size; i++) {
        await play(leaders[i], departing[(i + r) % size], "win");
      }
      for (let i = 0; i < size / 2; i++) {
        await play(ring[i], ring[size - 1 - i], "draw");
      }
      ring.splice(1, 0, ring.pop()!);
      await organizer.mutation(rounds.completeRound, { roundId });
    }
    const last = await organizer.query(rounds.getCurrentRound, {
      tournamentId,
    });
    const standings = await organizer.query(rounds.listRoundStandings, {
      roundId: last!._id,
    });
    expect(standings).toHaveLength(3 * size);
    for (const { standing } of standings) {
      if (trailers.includes(standing.playerId)) {
        expect(standing.matchPoints).toBe(size - 1);
        expect(standing.opponentIds?.sort()).toEqual(
          trailers.filter((id) => id !== standing.playerId).sort(),
        );
      } else if (leaders.includes(standing.playerId)) {
        expect(standing.matchPoints).toBe(3 * (size - 1));
        const i = leaders.indexOf(standing.playerId);
        expect(standing.opponentIds?.sort()).toEqual(
          departing.filter((_, j) => j !== (i + size - 1) % size).sort(),
        );
      }
    }
    for (const registrationId of departing) {
      await organizer.mutation(registrations.dropRegistration, {
        registrationId,
      });
    }

    // Exercise the same reviewed transitions as the organizer board.
    const board = () =>
      organizer.query(rounds.getPairingsBoard, { tournamentId });
    const before = await board();
    expect(before.nextStep).toMatchObject({
      kind: "generateNextRound",
      ready: true,
    });
    await organizer.mutation(rounds.advance, {
      tournamentId,
      expectedTarget: before.advanceTarget,
    });
    const held = await board();
    const [round] = held.phases[1].rounds;
    expect(round.roundNumber).toBe(size);
    expect(round.pairingsPublishedAt).toBeUndefined();
    expect(held.nextStep).toMatchObject({
      kind: "publishPairings",
      ready: true,
    });
    const tables = await organizer.query(rounds.listRoundPairings, {
      roundId: round._id,
    });
    expect(tables).toHaveLength(size);
    const ids = tables.flatMap(({ players }) => players.map((p) => p.playerId));
    expect(ids.sort()).toEqual([...leaders, ...trailers].sort());
    for (const { players } of tables) {
      expect(players.filter((p) => leaders.includes(p.playerId))).toHaveLength(
        1,
      );
      expect(players.filter((p) => trailers.includes(p.playerId))).toHaveLength(
        1,
      );
    }
    await organizer.mutation(rounds.advance, {
      tournamentId,
      expectedTarget: held.advanceTarget,
    });
    expect(
      (await board()).phases[1].rounds[0].pairingsPublishedAt,
    ).toBeDefined();
  },
  30_000,
);

test.each([3, 7])(
  "with %i players, rewinding across phases preserves the bye, opponents and tables",
  async (playerCount) => {
    const t = createConvexTest(true);
    const organizer = t.withIdentity(organizerIdentity);
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      {
        name: "Small Swiss",
        tiebreak: "ascending",
        playerCount,
        phases: [1, 2].map((phaseOrder) => ({
          phaseOrder,
          phaseRoundMode: "fixed",
          phaseTotalRounds: 2,
        })),
      },
    );
    const byes = new Set<string>();
    const played = new Set<string>();
    let ranking = [...registrationIds].reverse();
    // With seven players at round three, every player has met at most
    // two of the other five after the bye. With three, round four must repeat.
    const total = playerCount === 3 ? 4 : 3;
    for (let n = 1; n <= total; n++) {
      let roundId = await organizer.mutation(
        n === 1 ? rounds.startTournament : rounds.generateNextRound,
        { tournamentId },
      );
      const tables = await organizer.query(rounds.listRoundPairings, {
        roundId,
      });
      if (n === 3) {
        const draw = (rows: typeof tables) =>
          rows.map(({ match, players }) => ({
            table: match.tableNumber,
            seats: players.map((p) => p.playerId),
          }));
        const reopened = await organizer.mutation(rounds.rewindLatestRound, {
          tournamentId,
        });
        await organizer.mutation(rounds.completeRound, { roundId: reopened! });
        const replacement = await organizer.mutation(rounds.generateNextRound, {
          tournamentId,
        });
        expect(replacement).not.toBe(roundId);
        expect(
          draw(
            await organizer.query(rounds.listRoundPairings, {
              roundId: replacement,
            }),
          ),
        ).toEqual(draw(tables));
        roundId = replacement;
      }
      const awarded = tables.flatMap(({ players }) =>
        players.filter((p) => p.isBye),
      );
      expect(awarded).toHaveLength(1);
      const bye = awarded[0].playerId;
      expect(bye).toBe(
        ranking.findLast((id) => !byes.has(id)) ?? ranking.at(-1),
      );
      byes.add(bye);
      const { pairKeys } = await playOutCurrentRound(t, tournamentId);
      expect(pairKeys).toHaveLength(Math.floor(playerCount / 2));
      for (const key of pairKeys) {
        expect(played.has(key)).toBe(n === 4);
        played.add(key);
      }
      ranking = (
        await organizer.query(rounds.listRoundStandings, { roundId })
      ).map(({ standing }) => standing.playerId);
    }
    expect(byes.size).toBe(3);
  },
);
