import { writeFileSync } from "node:fs";
import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { adjudicate, currentPairings } from "./adjudicationFixtures.runtime";
import {
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedTournamentWithPlayers,
  playerStandings,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { rounds, player, registrations } = api.tournaments;

test("player history and standings follow publication, rewind and correction", async () => {
  const frames: unknown[] = [];
  const reason = "Staff only";
  async function event() {
    const t = createConvexTest(true);
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      {
        name: "Player parity",
        playerCount: 2,
        autoPublishPairings: false,
        tiebreak: "descending",
      },
    );
    const staff = t.withIdentity(organizerIdentity);
    const args = { tournamentId };
    const entrant = (n: number) => t.withIdentity(playerIdentity(n));
    const first = await staff.mutation(rounds.startTournament, args);
    const publish = (roundId: typeof first) =>
      staff.mutation(rounds.publishPairings, { roundId });
    const complete = () => playOutCurrentRound(t, tournamentId);
    const next = () => staff.mutation(rounds.generateNextRound, args);
    const rewind = () => staff.mutation(rounds.rewindLatestRound, args);
    async function capture(label: string, n = 1) {
      const me = entrant(n);
      const current = await me.query(player.getMyCurrentMatch, args);
      const history = await me.query(player.getMyMatchHistory, args);
      const standings = await playerStandings(me, args);
      const frame = { label, tournamentId, current, history, standings };
      expect(JSON.stringify(frame)).not.toMatch(/Staff only|@/);
      if (current.kind === "pairings_pending") {
        expect(current).not.toHaveProperty("match");
        expect(
          history.every((row) => row.roundNumber < current.round.roundNumber),
        ).toBe(true);
      }
      frames.push(frame);
      return frame;
    }
    return {
      t,
      staff,
      args,
      registrationIds,
      first,
      entrant,
      publish,
      complete,
      next,
      rewind,
      capture,
    };
  }
  const pending = await event();
  expect((await pending.capture("Held")).history).toEqual([]);
  await pending.publish(pending.first);
  expect((await pending.capture("Published")).history).toMatchObject([
    { result: "pending" },
  ]);

  const absence = await event();
  const [{ match }] = await currentPairings(
    absence.t,
    absence.args.tournamentId,
  );
  await adjudicate(absence.staff, {
    kind: "no_show",
    matchId: match._id,
    absent: absence.registrationIds.map((registrationId) => ({
      registrationId,
      drop: false,
    })),
  });
  const held = await absence.capture("Absent held");
  expect(held.history).toEqual([]);
  expect(held.standings).toBeNull();
  expect(held.current.kind).toBe("pairings_pending");
  await absence.publish(absence.first);
  await expect(absence.rewind()).rejects.toThrow("after a match result");
  expect((await absence.capture("Both absent")).history).toMatchObject([
    { result: "loss", myGameWins: 0, myGameLosses: 0 },
  ]);
  await absence.complete();
  const losses = await absence.capture("Scored");
  expect(losses.standings?.rows.map((r) => r.matchLosses)).toEqual([1, 1]);
  await absence.next();
  await absence.rewind();
  expect((await absence.capture("Reopened")).standings).toBeNull();
  await absence.staff.mutation(rounds.recordMatchResult, {
    matchId: match._id,
    playerOneRegistrationId: absence.registrationIds[0],
    playerTwoRegistrationId: absence.registrationIds[1],
    playerOneGameWins: 2,
    playerTwoGameWins: 1,
    note: reason,
  });
  expect((await absence.capture("Corrected")).history).toMatchObject([
    { result: "win" },
  ]);
  await absence.complete();
  expect((await absence.capture("Rescored")).standings?.rows[0]).toMatchObject({
    matchPoints: 3,
    isMe: true,
  });

  // Replay the same hold twice so we can check either legal continuation.
  for (const undo of [true, false]) {
    const lateEntry = await event();
    await lateEntry.publish(lateEntry.first);
    await lateEntry.complete();
    const second = await lateEntry.next();
    const guest = {
      displayName: "Late Guest",
      email: playerIdentity(50).email,
    };
    const expected = await lateEntry.staff.query(
      registrations.previewLateEntry,
      {
        ...lateEntry.args,
        player: guest,
      },
    );
    const admission = await lateEntry.staff.mutation(
      registrations.admitLatePlayer,
      {
        ...lateEntry.args,
        player: guest,
        expected,
        reason,
      },
    );
    expect(admission.kind).toBe("admitted");
    await lateEntry.entrant(50).mutation(api.users.upsertMe, {});
    if (undo) {
      expect((await lateEntry.capture("Late held", 50)).history).toMatchObject([
        { missedRound: true },
      ]);
      await lateEntry.capture("Before DQ");
    }
    await adjudicate(lateEntry.staff, {
      kind: "dq",
      registrationId: lateEntry.registrationIds[0],
      reason,
    });
    if (undo)
      expect((await lateEntry.capture("DQ held")).history).toHaveLength(1);
    await lateEntry.publish(second);
    if (undo) {
      expect(
        (await lateEntry.capture("Late released", 50)).history,
      ).toHaveLength(2);
      expect((await lateEntry.capture("DQ released")).history[1]).toMatchObject(
        {
          result: "loss",
          resultKind: "dq",
        },
      );
      await lateEntry.capture("Opponent", 2);
      await lateEntry.rewind();
      expect((await lateEntry.capture("Late rewind", 50)).history).toHaveLength(
        1,
      );
      const dq = await lateEntry.capture("DQ rewind");
      expect(dq.current.myRegistrationStatus).toBe("disqualified");
      expect(dq.history).toHaveLength(1);
    } else {
      await lateEntry.complete();
      expect(
        (await lateEntry.capture("Late scored", 50)).standings?.rows.find(
          (r) => r.isMe,
        )?.matchLosses,
      ).toBe(2);
      expect(
        (await lateEntry.capture("DQ scored")).standings?.rows.some(
          (r) => r.isMe,
        ),
      ).toBe(false);
    }
  }
  // Opt in only for a local replay. Normal test runs leave no files.
  // A flag for the Node test process, not a deployment variable.
  // eslint-disable-next-line @convex-dev/no-process-env
  if (process.env.PLAYER_PARITY === "1")
    writeFileSync(
      "../../apps/native/e2e/adjudication/frames.json",
      JSON.stringify(frames),
    );
});
