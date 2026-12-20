import assert from "node:assert/strict";
import { api } from "../packages/backend/convex/_generated/api.js";

const { lifecycle, registrations, rounds, timer, player } = api.tournaments;

export async function seedLife(client, organizationId, event, code, viewer) {
  const staff = client("Staff");
  const second = {
    tournamentId: await staff.mutation(lifecycle.createTournamentWithPhases, {
      organizationId,
      name: "Second Cup",
      format: "standard",
      playerCapacity: 4,
      startDate: Date.now() + 3600000,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 2 }],
    }),
  };
  await staff.mutation(lifecycle.publishTournament, second);
  for (const name of ["Player1", "Player2", "Player3", "Player4"]) {
    await client(name).mutation(registrations.registerSelf, second);
  }
  const roundId = await staff.mutation(rounds.startTournament, second);
  await staff.mutation(rounds.publishPairings, { roundId });
  await staff.mutation(timer.startTimer, { ...second, durationMs: 3600000 });
  const secondCode = (await staff.query(rounds.getPairingsBoard, second))
    .tournament.publicCode;
  const match = async () => {
    const seat = await viewer.query(player.getMyCurrentMatch, event);
    assert.equal(seat.kind, "match");
    return seat.match;
  };
  const matchId = (await match())._id;
  const clock = async () =>
    (await staff.query(rounds.getPairingsBoard, event)).tournament.roundTimer;
  const settings = (ownerId) => viewer.query(api.push.settings, { ownerId });

  async function command(cmd, counts) {
    if (cmd === "start" || cmd === "restart")
      await staff.mutation(timer.startTimer, {
        ...event,
        durationMs: cmd === "start" ? 600000 : 60000,
      });
    if (cmd === "extend")
      await staff.mutation(timer.setMatchTimeExtension, {
        matchId,
        minutes: 1,
      });
    if (cmd === "pause") await staff.mutation(timer.pauseTimer, event);
    if (cmd === "resume") await staff.mutation(timer.resumeTimer, event);
    if (cmd === "expire") {
      const { endsAt } = await clock();
      await staff.mutation(timer.adjustTimer, {
        ...event,
        deltaMs: Date.now() - endsAt - 65000,
      });
    }
    const [base, seat, account, a, b, devices] = await Promise.all([
      clock(),
      match(),
      settings(),
      settings(event.tournamentId),
      settings(second.tournamentId),
      viewer.query(api.push.devices, {}),
    ]);
    const remaining =
      base?.kind === "paused" ? base.remainingMs : base?.endsAt - Date.now();
    const extra = seat.timeExtension?.extensionMs ?? 0;
    assert.equal(seat._id, matchId);
    assert.equal(devices.length, 0);
    assert.equal(account.settings.enabled, false);
    console.log({
      clock: base?.kind,
      baseMs: remaining,
      extra,
      playerMs: remaining + extra,
      account: account.settings.inApp,
      first: a.effective.inApp,
      second: b.effective.inApp,
    });
    if (cmd === "override" || cmd === "defaults" || cmd === "verify") {
      const saved = cmd !== "override";
      const reset = cmd === "verify";
      assert.equal(account.configured, saved);
      assert.equal(account.settings.inApp.pairing, true);
      assert.equal(account.settings.inApp.round, saved);
      assert.equal(b.limits, undefined);
      assert.deepEqual(b.effective, account.effective);
      assert.equal(a.limits?.inApp.pairing, reset ? undefined : false);
      assert.deepEqual(a.effective.inApp, {
        ...account.effective.inApp,
        pairing: reset,
      });
      if (reset) assert.equal(a.limits, undefined);
      assert.equal(counts.accepted, reset ? 3 : saved ? 2 : 1);
      assert.equal(counts.mutations, counts.accepted);
      assert.equal(counts.realtimeWrites, 0);
      console.log("Verified", cmd, counts.accepted);
    }
  }
  return { code, secondCode, command };
}
