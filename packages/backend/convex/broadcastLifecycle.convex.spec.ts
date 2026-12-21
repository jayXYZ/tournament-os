import { expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { adjudicate } from "./adjudicationFixtures.runtime";
import { pairedBroadcast, broadcast as b } from "./broadcastHelpers.runtime";
import { createConvexTest } from "./specHelpers.runtime";
import {
  organizerIdentity,
  seedOrganizer,
  playerIdentity,
  playOutCurrentRound,
} from "./specHelpers";

const { rounds, timer, lifecycle } = api.tournaments;
const paginationOpts = { cursor: null, numItems: 8 };

async function live(final = false) {
  const f = await pairedBroadcast({
    phases: [
      {
        phaseOrder: 1,
        phaseRoundMode: "fixed",
        phaseTotalRounds: final ? 1 : 3,
      },
    ],
  });
  await f.stage();
  const row = await f.approve();
  await f.take();
  const { match, players } = (await f.rows())[0];
  const a = players.find((p) => p._id === row.seatA)!;
  const second = players.find((p) => p._id === row.seatB)!;
  const record = (winsA = 2, winsB = 1, gameDraws = 0) =>
    f.organizer.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: second.playerId,
      playerTwoRegistrationId: a.playerId,
      playerOneGameWins: winsB,
      playerTwoGameWins: winsA,
      gameDraws,
      note: "Private correction note",
    });
  const history = () =>
    f.organizer.query(b.reviewedTables, { ...f.event, paginationOpts });
  const review = async () => {
    const previous = (await history()).page.find(
      (item) => item.assignmentId === row.assignmentId,
    )!;
    return {
      kind: "result" as const,
      assignmentId: row.assignmentId,
      ...previous.presentation,
      resultRevisionId: previous.official!.resultRevisionId,
    };
  };
  const stageResult = async (swap = false) => {
    const choice = await review();
    return f.organizer.mutation(b.stageGraphic, {
      ...(await f.edit()),
      choice: swap ? { ...choice, cameraLeft: row.seatB } : choice,
    });
  };
  return { ...f, row, match, a, second, record, stageResult, review, history };
}

test("only the selected round's public clock anchors reach the graphic, with no match extension", async () => {
  vi.useFakeTimers();
  try {
    const f = await live();
    const { organizer, event } = f;
    const writer = await f.takeOver();
    await writer.send({ kind: "life", seatId: f.row.seatA, delta: -5 });
    const state = await writer.view();
    const original = await f.read();
    expect(original).not.toHaveProperty("clock");
    const now = Date.now();
    await organizer.mutation(timer.startTimer, { ...event, durationMs: 60000 });
    await organizer.mutation(timer.setMatchTimeExtension, {
      matchId: f.match._id,
      minutes: 10,
      reason: "Private extension reason",
    });
    expect(await f.read()).toStrictEqual({
      ...original,
      clock: { kind: "running", endsAt: now + 60000 },
    });
    vi.setSystemTime(now + 65000);
    await organizer.mutation(timer.pauseTimer, event);
    expect(await f.read()).toStrictEqual({
      ...original,
      clock: { kind: "paused", remainingMs: -5000 },
    });
    await organizer.mutation(timer.adjustTimer, { ...event, deltaMs: 120000 });
    expect(await f.read()).toStrictEqual({
      ...original,
      clock: { kind: "paused", remainingMs: 115000 },
    });
    await organizer.mutation(timer.resumeTimer, event);
    expect(await f.read()).toStrictEqual({
      ...original,
      clock: { kind: "running", endsAt: now + 180000 },
    });
    await organizer.mutation(timer.startTimer, { ...event, durationMs: 90000 });
    expect(await f.read()).toStrictEqual({
      ...original,
      clock: { kind: "running", endsAt: now + 155000 },
    });
    await organizer.mutation(timer.clearTimer, event);
    expect(await f.read()).toStrictEqual(original);
    expect(await writer.view()).toStrictEqual(state);
  } finally {
    vi.useRealTimers();
  }
});

test("a player report freezes observations without the clock, and a producer must take each exact official revision", async () => {
  const f = await live();
  const writer = await f.takeOver();
  await writer.send({ kind: "life", seatId: f.row.seatA, delta: -7 });
  const observed = await f.read();
  await f.organizer.mutation(timer.startTimer, f.event);
  expect(await f.read()).toHaveProperty("clock");
  const actor = f.t.withIdentity(
    playerIdentity(f.registrationIds.indexOf(f.a.playerId) + 1),
  );
  await actor.mutation(api.tournaments.player.reportMyMatchResult, {
    matchId: f.match._id,
    myGameWins: 1,
    opponentGameWins: 2,
    gameDraws: 1,
  });
  expect(await writer.view()).toBeNull();
  expect(await f.read()).toStrictEqual(observed);
  const state = await f.desk();
  expect(state.program.assignment).toMatchObject({
    discrepancy: true,
    official: { kind: "played", winsA: 1, winsB: 2, draws: 1 },
  });
  await f.stageResult(true);
  const expected = {
    kind: "result",
    event: "Open invitational",
    table: f.row.table,
    round: f.row.round,
    theme: { palette: "mint" },
    left: f.row.labelB,
    right: f.row.labelA,
    outcome: { kind: "played", leftWins: 2, rightWins: 1, draws: 1 },
  };
  expect((await f.desk()).preview.graphic).toStrictEqual(expected);
  expect(await f.read()).toStrictEqual(observed);
  await f.take();
  expect(await f.read()).toStrictEqual(expected);
  expect(await f.organizer.query(b.source, f.input)).toStrictEqual(expected);
  const stale = await f.review();
  const delayed = await f.takeArgs();
  await f.record(2, 0, 2);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  expect((await f.desk()).preview.issue).toContain("official result changed");
  await expect(f.organizer.mutation(b.take, delayed)).rejects.toThrow(
    "official result changed",
  );
  await expect(
    f.organizer.mutation(b.stageGraphic, {
      ...(await f.edit()),
      choice: stale,
    }),
  ).rejects.toThrow("official result changed");
  await f.stageResult();
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await f.take();
  expect(await f.read()).toStrictEqual({
    ...expected,
    outcome: { kind: "played", leftWins: 0, rightWins: 2, draws: 2 },
  });
  // Even a correction with identical counts has a different revision.
  await f.record(2, 0, 2);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("awards show only a neutral result, with no loss, points, explanation or synthetic game score", async () => {
  const f = await live();
  await adjudicate(f.organizer, {
    kind: "forfeit",
    matchId: f.match._id,
    registrationId: f.second.playerId,
  });
  expect((await f.desk()).preview.assignment?.official?.kind).toBe("complete");
  await f.stageResult();
  await f.take();
  const expected = {
    kind: "result",
    event: "Open invitational",
    round: f.row.round,
    table: f.row.table,
    theme: { palette: "mint" },
    left: f.row.labelA,
    right: f.row.labelB,
    outcome: { kind: "complete" },
  };
  expect(await f.read()).toStrictEqual(expected);
  expect(await f.organizer.query(b.source, f.input)).toStrictEqual(expected);
});

test("a Ghost Match, even after reopening, needs a different assignment, grant and fresh approval", async () => {
  const f = await live();
  const p = await f.phone();
  await p.grant();
  const writer = await p.claim();
  const cmd = await writer.command({ kind: "win", seatId: f.row.seatA });
  const matchId = f.match._id;
  await f.organizer.mutation(rounds.setTableEmpty, {
    matchId,
    roundId: f.roundId,
    expectedRevision: 0,
    empty: true,
    note: "Back in 5",
  });
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  expect(await f.history()).toMatchObject({ page: [] });
  await f.organizer.mutation(rounds.setTableEmpty, {
    matchId,
    roundId: f.roundId,
    expectedRevision: 1,
    empty: false,
  });
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  const next = await f.stage();
  expect(next.assignmentId).not.toBe(f.row.assignmentId);
  expect(next.permissionA.appear).toBe(false);
  await f.approve();
  await f.take();
  expect(await p.view()).toBeNull();
  await expect(p.visitor.mutation(b.observe, cmd)).rejects.toThrow("active");
});

test("released scores remain selectable across rounds but never borrow the new clock or survive Rewind", async () => {
  const f = await live();
  await f.record();
  await playOutCurrentRound(f.t, f.tournamentId);
  const next = await f.organizer.mutation(rounds.generateNextRound, f.event);
  await f.organizer.mutation(timer.startTimer, f.event);
  expect(await f.read()).not.toHaveProperty("clock");
  await f.stage();
  const second = await f.approve();
  const nextWriter = await f.takeOver();
  const pending = await nextWriter.command({
    kind: "life",
    seatId: second.seatA,
    delta: 1,
  });
  await f.stageResult();
  await f.take();
  expect(await f.read()).toMatchObject({ kind: "result", round: f.row.round });
  await f.organizer.mutation(timer.clearTimer, f.event);
  const reopened = await f.organizer.mutation(
    rounds.rewindLatestRound,
    f.event,
  );
  expect(reopened).toBe(f.roundId);
  expect((await f.rows())[0].match._id).toBe(f.match._id);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  expect((await f.history()).page).toHaveLength(0);
  await expect(f.take()).rejects.toThrow();
  await expect(f.organizer.mutation(b.observe, pending)).rejects.toThrow();
  await playOutCurrentRound(f.t, f.tournamentId);
  const regenerated = await f.organizer.mutation(
    rounds.generateNextRound,
    f.event,
  );
  expect(regenerated).not.toBe(next);
  const newRow = await f.stage();
  expect(newRow.assignmentId).not.toBe(second.assignmentId);
  expect(newRow.permissionB.appear).toBe(false);
  expect(await nextWriter.view()).toBeNull();
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("completion ends visiting access and keeps approved result recaps available to producers", async () => {
  const f = await live(true);
  const p = await f.phone();
  await p.grant();
  await p.claim();
  await playOutCurrentRound(f.t, f.tournamentId);
  await f.organizer.mutation(lifecycle.completeTournament, f.event);
  expect(await p.view()).toBeNull();
  expect(await f.t.run((ctx) => ctx.db.get(p.staffId))).toBeNull();
  await f.stageResult();
  await f.take();
  expect(await f.read()).toMatchObject({ kind: "result", round: f.row.round });
  await f.organizer.mutation(b.clear, f.target);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("a cloned competition starts without a production or approvals", async () => {
  const f = await live();
  const { revision } = await f.organizer.query(
    lifecycle.previewTournamentCopy,
    f.event,
  );
  const { tournamentId } = await f.organizer.mutation(
    lifecycle.cloneTournament,
    {
      ...f.event,
      revision,
      date: "2030-01-13",
      decklistDeadline: null,
      refundDeadline: null,
    },
  );
  expect(await f.organizer.query(b.console, { tournamentId })).toMatchObject({
    source: null,
    configuration: null,
    control: null,
  });
  expect(
    (
      await f.organizer.query(b.reviewedTables, {
        tournamentId,
        paginationOpts,
      })
    ).page,
  ).toEqual([]);
  expect((await f.read()).kind).toBe("match");
});

test("a live side swap expires a conflicting camera confirmation and any in-flight replacement", async () => {
  const f = await live();
  const operator = await f.phone();
  await operator.grant();
  const writer = await operator.claim();
  const orientationRevision = (await writer.view())!.orientationRevision;
  const confirm = {
    kind: "orient" as const,
    seatId: f.row.seatA,
    orientationRevision,
  };
  await writer.send({ ...confirm, seatId: f.row.seatB });
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: {
      kind: "match",
      ...f.row.presentation,
      assignmentId: f.row.assignmentId,
      palette: "mono",
    },
  });
  await f.take();
  expect(await writer.view()).toMatchObject({
    proposedLeft: f.row.seatB,
    orientationRevision,
  });
  await writer.send(confirm);
  const stale = await writer.command(confirm);
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: {
      kind: "match",
      ...f.row.presentation,
      assignmentId: f.row.assignmentId,
      cameraLeft: f.row.seatB,
    },
  });
  await f.take();
  expect((await writer.view())?.proposedLeft).toBeUndefined();
  await expect(writer.actor.mutation(b.observe, stale)).rejects.toThrow(
    "Camera left changed",
  );
});

test("an ineligible or changed result cannot be used to read unrelated revisions", async () => {
  const f = await live();
  await f.record();
  await f.stageResult();
  await f.take();
  const other = (await f.rows())[1];
  await f.organizer.mutation(rounds.recordMatchResult, {
    matchId: other.match._id,
    playerOneRegistrationId: other.players[0].playerId,
    playerTwoRegistrationId: other.players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  });
  const revision = (await f.rows())[1].match.currentResultRevisionId!;
  await f.t.run((ctx) =>
    ctx.db.patch(f.match._id, { currentResultRevisionId: revision }),
  );
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  expect((await f.history()).page).toHaveLength(0);
  await expect(f.take()).rejects.toThrow();
});

test("the event journal records desk decisions once, without private links, tokens or routine observations", async () => {
  const f = await live();
  const operator = await f.phone();
  await operator.grant();
  const writer = await operator.claim();
  await writer.send({ kind: "life", seatId: f.row.seatA, delta: -2 });
  await writer.send({ kind: "win", seatId: f.row.seatB });
  await writer.send({ kind: "undo" });
  await f.organizer.mutation(b.revokeOperator, {
    ...f.target,
    assignmentId: f.row.assignmentId,
    controlRevision: writer.session.controlRevision,
  });
  const desk = await f.takeOver();
  const command = await desk.command({
    kind: "correct",
    values: { lifeA: 3, lifeB: -1, winsA: 1, winsB: 1, draws: 0 },
  });
  const ack = await f.organizer.mutation(b.observe, command);
  expect(await f.organizer.mutation(b.observe, command)).toStrictEqual(ack);
  await expect(
    f.organizer.mutation(b.observe, {
      ...command,
      operation: { kind: "draw" },
    }),
  ).rejects.toThrow();
  await f.record();
  await f.stageResult();
  const take = await f.takeArgs();
  await f.organizer.mutation(b.take, take);
  await expect(f.organizer.mutation(b.take, take)).rejects.toThrow();
  await f.approve(
    { appear: false, showName: false },
    { appear: true, showName: true },
  );
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: { kind: "test" },
  });
  await f.take();
  const first = await f.organizer.mutation(b.clear, f.target);
  expect(await f.organizer.mutation(b.clear, f.target)).toStrictEqual({
    programRevision: first.programRevision + 1,
  });
  const rotated = await f.organizer.mutation(b.rotateSource, f.target);
  const newKey = (await f.desk()).source!.sourceKey;
  await f.organizer.mutation(b.disable, {
    ...f.event,
    sourceId: rotated.sourceId,
  });
  const { page } = await f.organizer.query(
    api.tournaments.auditLog.listAuditEvents,
    { ...f.event, paginationOpts: { cursor: null, numItems: 50 } },
  );
  const events = page
    .flatMap((row) =>
      row.event.type === "broadcast_changed" ? [row.event] : [],
    )
    .reverse();
  expect(events.map((e) => e.action)).toStrictEqual([
    "enabled",
    "approved",
    "take_match",
    "granted",
    "revoked",
    "takeover",
    "corrected",
    "take_result",
    "withdrawn",
    "take_test",
    "cleared",
    "rotated",
    "disabled",
  ]);
  for (const event of events.slice(1, 9))
    expect(event).toMatchObject({
      roundId: f.roundId,
      tableNumber: f.row.table,
      roundName: f.row.round,
    });
  for (const secret of [
    f.input.sourceKey,
    newKey,
    operator.link,
    writer.session.writerToken,
    desk.session.writerToken,
    command.commandId,
  ])
    expect(JSON.stringify(page)).not.toContain(secret);
  for (const log of page.filter((r) => r.event.type === "broadcast_changed")) {
    expect(log.actorRole).toBe("organizer");
    expect(log.actorUserId).toBeDefined();
    expect(log._creationTime).toBeGreaterThan(0);
  }
});

test.each(["reset", "delete"])(
  "multi-pass %s removes production, credentials and all assignments",
  async (action) => {
    vi.useFakeTimers();
    try {
      const t = createConvexTest(true);
      const { organizationId } = await seedOrganizer(t);
      const owner = t.withIdentity(organizerIdentity);
      const tournamentId = await owner.mutation(
        api.tournaments.testing.createTestTournament,
        {
          organizationId,
          autoStart: true,
          dummyPlayerCount: 132,
          seed: 318,
        },
      );
      const event = { tournamentId };
      await owner.mutation(lifecycle.updateTournamentVisibility, {
        ...event,
        visibility: "public",
      });
      const { sourceId } = await owner.mutation(b.enable, {
        ...event,
        expected: null,
      });
      const target = { ...event, sourceId };
      const desk = await owner.query(b.console, event);
      const { roundId, published, pairingRevision, rewindRevision } =
        desk.round!;
      if (!published) await owner.mutation(rounds.publishPairings, { roundId });
      const tables = await owner.query(rounds.listRoundPairings, { roundId });
      let draftRevision = desk.draftRevision;
      for (const { match } of tables) {
        ({ draftRevision } = await owner.mutation(b.stageMatch, {
          ...target,
          draftRevision,
          selection: {
            table: match.tableNumber!,
            matchId: match._id,
            roundId,
            pairingRevision,
            rewindRevision,
          },
        }));
      }
      const { page, isDone, continueCursor } = await owner.query(
        b.reviewedTables,
        { ...event, paginationOpts },
      );
      expect(page).toHaveLength(8);
      expect(isDone).toBe(false);
      const more = await owner.query(b.reviewedTables, {
        ...event,
        paginationOpts: { ...paginationOpts, cursor: continueCursor },
      });
      expect(
        new Set([...page, ...more.page].map((entry) => entry.assignmentId))
          .size,
      ).toBe(16);
      const staged = await owner.mutation(b.stageGraphic, {
        ...target,
        draftRevision,
        choice: { kind: "test" },
      });
      await owner.mutation(b.take, {
        ...target,
        ...staged,
        programRevision: 0,
      });
      const read = () =>
        t.query(b.source, {
          sourceKey: desk.source!.sourceKey,
          nonce: "deletion",
        });
      const counts = () =>
        t.run(async (ctx) => {
          const sizes = [];
          for (const table of [
            "broadcastSources",
            "broadcastProductions",
            "broadcastAssignments",
          ] as const) {
            const rows = await ctx.db
              .query(table)
              .withIndex("by_tournamentId", (q) =>
                q.eq("tournamentId", tournamentId),
              )
              .take(100);
            sizes.push(rows.length);
          }
          return sizes;
        });
      expect(await read()).toStrictEqual({ kind: "test" });
      expect(await counts()).toStrictEqual([1, 1, 66]);
      if (action === "reset")
        await owner.mutation(
          api.tournaments.testing.resetTestTournament,
          event,
        );
      else await owner.mutation(lifecycle.deleteTournament, event);
      expect(await read()).toStrictEqual({ kind: "blank" });
      expect(await counts()).toStrictEqual([0, 0, 2]);
      await expect(
        owner.mutation(b.enable, { ...event, expected: null }),
      ).rejects.toThrow();
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      expect(await counts()).toStrictEqual([0, 0, 0]);
      if (action === "reset") {
        expect((await owner.query(b.console, event)).configuration).toBeNull();
        await owner.mutation(lifecycle.deleteTournament, event);
        await t.finishAllScheduledFunctions(vi.runAllTimers);
      }
      expect(await t.run((ctx) => ctx.db.get(tournamentId))).toBeNull();
      expect(await counts()).toStrictEqual([0, 0, 0]);
      expect(await read()).toStrictEqual({ kind: "blank" });
    } finally {
      vi.useRealTimers();
    }
  },
);

test("reviewed tables stay private, and history cannot cross production generations", async () => {
  const f = await live();
  const p = await f.phone();
  await p.grant();
  const request = { ...f.event, paginationOpts };
  for (const viewer of [f.t, p.visitor, f.t.withIdentity(playerIdentity(1))]) {
    await expect(viewer.query(b.reviewedTables, request)).rejects.toThrow();
  }
  await expect(
    f.organizer.query(b.reviewedTables, {
      ...f.event,
      paginationOpts: { cursor: null, numItems: 2048 },
    }),
  ).rejects.toThrow();
  expect((await f.history()).page).toHaveLength(1);
  await f.organizer.mutation(b.disable, f.target);
  await f.enable();
  expect((await f.history()).page).toHaveLength(0);
});

test("an accurate observation does not raise a discrepancy and a result withdrawal still blanks the recap", async () => {
  const f = await live();
  const desk = await f.takeOver();
  await desk.send({
    kind: "correct",
    values: { winsA: 2, winsB: 1, draws: 1, lifeA: 5, lifeB: 0 },
  });
  await f.record(2, 1, 1);
  expect((await f.desk()).program.assignment?.discrepancy).toBe(false);
  await f.stageResult();
  await f.take();
  await f.approve(
    { appear: true, showName: false },
    { appear: true, showName: true },
  );
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await f.take();
  expect(await f.read()).toMatchObject({ kind: "result", left: "Player A" });
});
