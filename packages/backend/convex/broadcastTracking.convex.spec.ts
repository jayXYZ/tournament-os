import { expect, test } from "vitest";
import {
  requiredGameWins,
  type BestOf,
} from "@paper-pairings/shared/match-structure";
import { broadcast as b, pairedBroadcast } from "./broadcastHelpers.runtime";
import { api } from "./_generated/api";
import { playerIdentity } from "./specHelpers";

const start = { lifeA: 20, lifeB: 20, winsA: 0, winsB: 0, draws: 0 };
const yes = { appear: true, showName: true };
const anonymous = { appear: true, showName: false };
const no = { appear: false, showName: false };
async function ready(bestOf: BestOf = 3) {
  const f = await pairedBroadcast({
    phases: [
      { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3, bestOf },
    ],
  });
  await f.stage();
  const row = await f.approve();
  await f.take();
  return { ...f, row, a: row.seatA, b: row.seatB };
}

test("a Coverage role alone cannot claim control, and the phone sees only the approved table", async () => {
  const f = await pairedBroadcast();
  const p = await f.phone();
  expect(await p.view()).toBeNull();
  const row = await f.stage();
  await expect(p.grant()).rejects.toThrow("both appearances");
  await f.approve(yes, no);
  await expect(f.takeOver()).rejects.toThrow("both appearances");
  await f.approve(anonymous, yes);
  const grant = await p.grant();
  const first = await p.view();
  expect(first).toStrictEqual({
    ...grant,
    claimed: false,
    event: "Open invitational",
    round: row.round,
    table: row.table,
    bestOf: 3,
    seatA: row.seatA,
    seatB: row.seatB,
    labelA: "Player A",
    labelB: row.labelB,
    observed: start,
    canUndo: false,
    observationRevision: 0,
    gameGeneration: 0,
    orientationRevision: 0,
  });
  expect((await f.desk()).control).toMatchObject({
    status: "granted",
    role: "coverage",
    staffId: p.staffId,
  });
  const claim = { ...grant, context: p.context };
  for (const viewer of [
    f.t,
    f.organizer,
    f.t.withIdentity(playerIdentity(1)),
    f.t.withIdentity(playerIdentity(77)),
  ]) {
    expect(
      await viewer.query(b.controller, { context: p.context, nonce: "new" }),
    ).toBeNull();
    await expect(viewer.mutation(b.claimController, claim)).rejects.toThrow();
  }
  const replies = await Promise.allSettled([
    p.visitor.mutation(b.claimController, claim),
    p.visitor.mutation(b.claimController, claim),
  ]);
  expect(replies.map((r) => r.status).sort()).toEqual([
    "fulfilled",
    "rejected",
  ]);
  const issued = replies.find((r) => r.status === "fulfilled")!.value;
  expect(issued.writerToken).toMatch(/^[A-Z0-9]{32}$/);
  const current = await p.view();
  expect(current).toMatchObject({ claimed: true });
  expect(
    JSON.stringify([current, await f.desk(), await f.read()]),
  ).not.toContain(issued.writerToken);
  expect((await f.desk()).control).toMatchObject({ status: "active" });
  await expect(p.claim()).rejects.toThrow("Control changed");
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("life below zero, one accepted retry and no automatic result or reset", async () => {
  const f = await ready();
  const d = await f.takeOver();
  const before = await f.rows();
  await d.send({ kind: "life", seatId: f.a, delta: -20 });
  expect(await f.read()).toMatchObject({ left: { life: 0, wins: 0 } });
  const cmd = await d.command({ kind: "life", seatId: f.a, delta: -4 });
  const ack = await d.actor.mutation(b.observe, cmd);
  expect(ack).toStrictEqual({
    commandId: cmd.commandId,
    observationRevision: 2,
    gameGeneration: 0,
  });
  expect(await d.actor.mutation(b.observe, cmd)).toStrictEqual(ack);
  expect((await d.view())?.lastAcknowledgement).toStrictEqual(ack);
  await expect(
    d.actor.mutation(b.observe, {
      ...cmd,
      operation: { kind: "life", seatId: f.a, delta: -5 },
    }),
  ).rejects.toThrow("already used");
  await expect(
    d.actor.mutation(b.observe, { ...cmd, writerToken: "impostor" }),
  ).rejects.toThrow("active");
  await expect(
    d.actor.mutation(b.observe, { ...cmd, commandId: "different" }),
  ).rejects.toThrow("changed");
  await d.send({ kind: "life", seatId: f.b, delta: 103 });
  await expect(d.actor.mutation(b.observe, cmd)).rejects.toThrow("changed");
  expect(await f.read()).toMatchObject({
    left: { life: -4 },
    right: { life: 123 },
    draws: 0,
  });
  expect(await f.rows()).toStrictEqual(before);
});

test.each([1, 3, 5] as const)(
  "best of %i preserves final life, fences each boundary and can undo it",
  async (bestOf) => {
    const f = await ready(bestOf);
    const d = await f.takeOver();
    for (let i = 1; i <= requiredGameWins(bestOf); i++) {
      await d.send({ kind: "life", seatId: f.a, delta: -11 });
      await d.send({ kind: "life", seatId: f.b, delta: -23 });
      const delayed = await d.command({ kind: "life", seatId: f.b, delta: -2 });
      const win = await d.command({ kind: "win", seatId: f.a });
      const ack = await d.actor.mutation(b.observe, win);
      expect(ack.gameGeneration).toBe(i);
      expect(await d.actor.mutation(b.observe, win)).toStrictEqual(ack);
      await expect(d.actor.mutation(b.observe, delayed)).rejects.toThrow(
        "changed",
      );
      const final = i === requiredGameWins(bestOf);
      expect((await d.view())?.observed).toStrictEqual({
        ...start,
        lifeA: final ? 9 : 20,
        lifeB: final ? -3 : 20,
        winsA: i,
      });
    }
    await expect(
      d.send({ kind: "life", seatId: f.a, delta: -1 }),
    ).rejects.toThrow("finished");
    await expect(d.send({ kind: "win", seatId: f.b })).rejects.toThrow(
      "finished",
    );
    await expect(d.send({ kind: "draw" })).rejects.toThrow("finished");
    const undo = await d.send({ kind: "undo" });
    expect(undo.gameGeneration).toBe(requiredGameWins(bestOf) + 1);
    expect((await d.view())?.observed).toStrictEqual({
      ...start,
      winsA: requiredGameWins(bestOf) - 1,
      lifeA: 9,
      lifeB: -3,
    });
    expect(
      (await f.rows()).every((row) => row.match.matchStatus === "upcoming"),
    ).toBe(true);
  },
);

test("draws reset life and never rewind the game generation, even on Undo", async () => {
  const f = await ready();
  const d = await f.takeOver();
  await d.send({ kind: "life", seatId: f.a, delta: -5 });
  const late = await d.command({ kind: "life", seatId: f.a, delta: -3 });
  await d.send({ kind: "draw" });
  expect((await d.view())?.observed).toStrictEqual({ ...start, draws: 1 });
  const undo = await d.send({ kind: "undo" });
  expect(undo.gameGeneration).toBe(2);
  expect((await d.view())?.observed).toStrictEqual({ ...start, lifeA: 15 });
  await expect(
    d.actor.mutation(b.observe, {
      ...late,
      observationRevision: undo.observationRevision,
    }),
  ).rejects.toThrow("changed");
  for (let i = 0; i < 3; i++) await d.send({ kind: "draw" });
  await expect(d.send({ kind: "draw" })).rejects.toThrow("at most 3");
  expect((await d.view())?.observed).toStrictEqual({ ...start, draws: 3 });
});

test("desk correction, revising an observed finish and bounded undo groups", async () => {
  const f = await ready();
  const d = await f.takeOver();
  for (let i = 0; i < 21; i++)
    await d.send({ kind: "life", seatId: f.a, delta: -2 });
  for (let i = 0; i < 20; i++) await d.send({ kind: "undo" });
  await expect(d.send({ kind: "undo" })).rejects.toThrow("no change");
  expect(await d.view()).toMatchObject({
    canUndo: false,
    observationRevision: 41,
    gameGeneration: 0,
    observed: { ...start, lifeA: 18 },
  });
  const result = { lifeA: 2, lifeB: -3, winsA: 2, winsB: 1, draws: 2 };
  const one = await d.send({ kind: "correct", values: result });
  expect(one.gameGeneration).toBe(1);
  expect((await d.view())?.observed).toStrictEqual(result);
  await expect(
    d.send({ kind: "life", seatId: f.b, delta: 2 }),
  ).rejects.toThrow();
  await d.send({ kind: "correct", values: start });
  expect((await d.view())?.observed).toStrictEqual(start);
  const undo = await d.send({ kind: "undo" });
  expect(undo.gameGeneration).toBe(3);
  expect((await d.view())?.observed).toStrictEqual(result);
});

test("malformed, out of range, cross-seat and impossible changes do not consume a revision", async () => {
  const f = await ready();
  const d = await f.takeOver();
  const other = await f.stage(1);
  for (const delta of [0, NaN, Infinity, 0.5, Number.MAX_SAFE_INTEGER])
    await expect(
      d.send({ kind: "life", seatId: f.a, delta }),
    ).rejects.toThrow();
  for (const bad of [
    { winsA: -1 },
    { lifeB: Infinity },
    { lifeA: 2.5 },
    { winsA: 2, winsB: 2 },
    { winsA: 3 },
    { draws: 4 },
    { draws: 0.5 },
  ])
    await expect(
      d.send({ kind: "correct", values: { ...start, ...bad } }),
    ).rejects.toThrow();
  await expect(d.send({ kind: "win", seatId: other.seatB })).rejects.toThrow(
    "at this table",
  );
  await expect(
    d.actor.mutation(b.observe, await d.command({ kind: "draw" }, "")),
  ).rejects.toThrow("identifier");
  expect(await d.view()).toMatchObject({
    observationRevision: 0,
    gameGeneration: 0,
    observed: start,
  });
});

test("the official result puts an immediate stop to life edits, including duplicate acknowledgements", async () => {
  const f = await ready();
  const d = await f.takeOver();
  const life = await d.command({ kind: "life", seatId: f.a, delta: -6 });
  await d.actor.mutation(b.observe, life);
  const win = await d.command({ kind: "win", seatId: f.a });
  const { match, players } = (await f.rows())[0];
  await f.organizer.mutation(api.tournaments.rounds.recordMatchResult, {
    matchId: match._id,
    playerOneRegistrationId: players[0].playerId,
    playerTwoRegistrationId: players[1].playerId,
    playerOneGameWins: 1,
    playerTwoGameWins: 2,
  });
  expect(await d.view()).toBeNull();
  for (const cmd of [life, win])
    await expect(d.actor.mutation(b.observe, cmd)).rejects.toThrow("active");
  await expect(f.takeOver()).rejects.toThrow();
  expect(await f.read()).toMatchObject({
    kind: "match",
    left: { life: 14, wins: 0 },
  });
});

test("a camera proposal cannot change the score, broadcast orientation or consent", async () => {
  const f = await ready();
  const p = await f.phone();
  await p.grant();
  const w = await p.claim();
  await w.send({ kind: "life", seatId: f.a, delta: -3 });
  await w.send({ kind: "life", seatId: f.b, delta: -11 });
  const orientationRevision = (await p.view())!.orientationRevision;
  await w.send({ kind: "orient", seatId: f.b, orientationRevision });
  expect((await f.desk()).control?.proposedLeft).toBe(f.b);
  expect(await f.read()).toMatchObject({
    left: { life: 17 },
    right: { life: 9 },
  });
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: {
      kind: "match",
      assignmentId: f.row.assignmentId,
      cameraLeft: f.b,
      palette: "mint",
      nameA: true,
      nameB: true,
    },
  });
  expect(await p.view()).toMatchObject({ cameraLeft: f.a, proposedLeft: f.b });
  const pending = await f.takeArgs();
  await w.send({ kind: "life", seatId: f.a, delta: -1 });
  const delayed = await w.command({
    kind: "orient",
    seatId: f.a,
    orientationRevision,
  });
  await f.organizer.mutation(b.take, pending);
  expect(await f.read()).toMatchObject({
    left: { life: 9 },
    right: { life: 16 },
  });
  expect((await p.view())?.proposedLeft).toBeUndefined();
  expect((await p.view())?.cameraLeft).toBe(f.b);
  await expect(w.actor.mutation(b.observe, delayed)).rejects.toThrow(
    "Camera left changed",
  );
  await w.send({ kind: "undo" });
  expect(await f.read()).toMatchObject({
    left: { life: 9 },
    right: { life: 17 },
  });
  await expect(w.send({ kind: "correct", values: start })).rejects.toThrow(
    "desk",
  );
});

test("Preview does not reassign the writer, but the next grant ends old access immediately", async () => {
  const f = await ready();
  const first = await f.phone();
  const second = await f.phone(98);
  await first.grant();
  const phone = await first.claim();
  const pending = await phone.command({ kind: "draw" });
  const next = await f.stage(1);
  await f.approve();
  expect((await first.view())?.assignmentId).toBe(f.row.assignmentId);
  await phone.send({ kind: "life", seatId: f.a, delta: -3 });
  await second.grant();
  expect(await first.view()).toBeNull();
  await expect(phone.actor.mutation(b.observe, pending)).rejects.toThrow(
    "active",
  );
  const replacement = await second.claim();
  expect(await replacement.view()).toMatchObject({
    assignmentId: next.assignmentId,
    observed: start,
  });
  await replacement.send({ kind: "life", seatId: next.seatA, delta: -5 });
  expect(await f.read()).toMatchObject({
    table: f.row.table,
    left: { life: 17 },
  });
  await f.take();
  expect(await f.read()).toMatchObject({
    table: next.table,
    left: { life: 15 },
  });
});

test("a lost response can be reconciled before desk recovery and no stale takeover or token can write", async () => {
  const f = await ready();
  const p = await f.phone();
  const stale = await f.controlArgs();
  await p.grant();
  const phone = await p.claim();
  await expect(f.organizer.mutation(b.takeOver, stale)).rejects.toThrow(
    "Control changed",
  );
  await phone.send({ kind: "win", seatId: f.a });
  const cmd = await phone.command({ kind: "life", seatId: f.b, delta: -8 });
  await phone.actor.mutation(b.observe, cmd);
  expect(
    (
      await phone.actor.query(b.controller, {
        context: p.context,
        nonce: "reconnected",
      })
    )?.lastAcknowledgement,
  ).toMatchObject({ commandId: cmd.commandId });
  const pending = await phone.command({ kind: "draw" });
  const desk = await f.takeOver();
  expect(desk.session.writerGeneration).toBeGreaterThan(
    phone.session.writerGeneration,
  );
  expect(await p.view()).toBeNull();
  for (const c of [cmd, pending])
    await expect(phone.actor.mutation(b.observe, c)).rejects.toThrow("active");
  expect((await desk.view())?.observed).toStrictEqual({
    ...start,
    winsA: 1,
    lifeB: 12,
  });
  const old = await desk.command({ kind: "draw" });
  const next = await f.takeOver();
  expect(next.session.writerToken).not.toBe(desk.session.writerToken);
  await expect(desk.actor.mutation(b.observe, old)).rejects.toThrow("active");
  await next.send({ kind: "life", seatId: f.a, delta: 3 });
  expect(await f.read()).toMatchObject({
    left: { life: 23, wins: 1 },
    right: { life: 12 },
  });
});

test("new name consent retains the phone and the anonymous program, withdrawal requires a fresh grant", async () => {
  const f = await pairedBroadcast();
  const p = await f.phone();
  const a = await f.stage();
  await f.approve(anonymous, yes);
  await f.take();
  await p.grant();
  const phone = await p.claim();
  await f.approve();
  await phone.send({ kind: "life", seatId: a.seatA, delta: -6 });
  expect(await f.read()).toMatchObject({
    left: { name: "Player A", life: 14 },
  });
  await f.take();
  const old = await phone.command({ kind: "draw" });
  await f.approve(anonymous, yes);
  expect(await p.view()).toBeNull();
  expect((await f.desk()).control).toBeNull();
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await f.approve();
  await f.take();
  expect(await p.view()).toBeNull();
  await p.grant();
  const fresh = await p.claim();
  await expect(phone.actor.mutation(b.observe, old)).rejects.toThrow("active");
  expect((await fresh.view())?.observed.lifeA).toBe(14);
  await f.approve(no, yes);
  expect(await p.view()).toBeNull();
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("a first Take preserves a conflicting proposal, a stale pairing preserves the grant identity", async () => {
  const f = await pairedBroadcast();
  const row = await f.stage();
  await f.approve();
  const p = await f.phone();
  await p.grant();
  const writer = await p.claim();
  await writer.send({
    kind: "orient",
    seatId: row.seatB,
    orientationRevision: 0,
  });
  await f.take();
  expect(await p.view()).toMatchObject({
    proposedLeft: row.seatB,
    cameraLeft: row.seatA,
  });
  await f.organizer.mutation(api.tournaments.rounds.setTableEmpty, {
    matchId: (await f.selection()).matchId,
    roundId: f.roundId,
    expectedRevision: 0,
    empty: true,
  });
  expect(await p.view()).toBeNull();
  expect((await f.desk()).control).toMatchObject({
    role: "coverage",
    staffId: p.staffId,
    status: "unavailable",
    assignment: null,
  });
});

test("rotation keeps the writer and undo history, disabling and re-enabling never revives them", async () => {
  const f = await ready();
  const desk = await f.takeOver();
  await desk.send({ kind: "correct", values: { ...start, winsA: 1 } });
  const p = await f.phone();
  await p.grant();
  const writer = await p.claim();
  expect(await writer.view()).toMatchObject({ undoKind: "correct" });
  const rotated = await f.organizer.mutation(b.rotateSource, f.target);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await writer.send({ kind: "life", seatId: f.a, delta: 39 });
  expect(await p.view()).toMatchObject({
    observed: { lifeA: 59, winsA: 1 },
    undoKind: "life",
  });
  const old = await writer.command({ kind: "draw" });
  await f.organizer.mutation(b.disable, {
    ...f.event,
    sourceId: rotated.sourceId,
  });
  expect(await p.view()).toBeNull();
  await f.enable();
  await expect(writer.actor.mutation(b.observe, old)).rejects.toThrow("active");
  expect(await p.view()).toBeNull();
});

test("life up to the exact integer limit remains reversible, overflow is refused", async () => {
  const f = await ready();
  const desk = await f.takeOver();
  await desk.send({
    kind: "correct",
    values: {
      ...start,
      lifeA: Number.MAX_SAFE_INTEGER,
      lifeB: Number.MIN_SAFE_INTEGER,
    },
  });
  expect(await f.read()).toMatchObject({
    left: { life: Number.MAX_SAFE_INTEGER },
    right: { life: Number.MIN_SAFE_INTEGER },
  });
  await expect(
    desk.send({ kind: "life", seatId: f.a, delta: 1 }),
  ).rejects.toThrow("in range");
  await desk.send({ kind: "undo" });
  expect((await desk.view())?.observed).toStrictEqual(start);
});

test.each(["clear", "rotate", "test"])(
  "returning after %s preserves a conflicting camera call until an on-air swap",
  async (interruption) => {
    const f = await ready();
    const p = await f.phone();
    await p.grant();
    const writer = await p.claim();
    if (interruption === "clear") await f.organizer.mutation(b.clear, f.target);
    else if (interruption === "rotate")
      await f.organizer.mutation(b.rotateSource, f.target);
    else {
      await f.organizer.mutation(b.stageGraphic, {
        ...(await f.edit()),
        choice: { kind: "test" },
      });
      await f.take();
    }
    expect((await p.view())?.cameraLeft).toBeUndefined();
    await writer.send({
      kind: "orient",
      seatId: f.a,
      orientationRevision: (await p.view())!.orientationRevision,
    });
    async function takeSide(cameraLeft: typeof f.a) {
      const { draftRevision, source } = await f.desk();
      const target = { ...f.event, sourceId: source!.sourceId };
      const draft = await f.organizer.mutation(b.stageGraphic, {
        ...target,
        draftRevision,
        choice: {
          kind: "match",
          assignmentId: f.row.assignmentId,
          cameraLeft,
          nameA: true,
          nameB: true,
          palette: "mint",
        },
      });
      await f.organizer.mutation(b.take, {
        ...target,
        ...draft,
        programRevision: source!.programRevision,
      });
    }
    await takeSide(f.b);
    expect(await p.view()).toMatchObject({
      cameraLeft: f.b,
      proposedLeft: f.a,
    });
    await takeSide(f.a);
    expect((await p.view())?.proposedLeft).toBeUndefined();
    expect((await p.view())?.cameraLeft).toBe(f.a);
  },
);
