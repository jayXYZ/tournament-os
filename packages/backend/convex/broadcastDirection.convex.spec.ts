import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { broadcast as b, pairedBroadcast } from "./broadcastHelpers.runtime";
import { playerIdentity } from "./specHelpers";

const { rounds } = api.tournaments;
const yes = { appear: true, showName: true };
const anonymous = { appear: true, showName: false };
const no = { appear: false, showName: false };

test("a held mark cannot release a draw, follow a table move, or send anything to a helper or source", async () => {
  const f = await pairedBroadcast({ autoPublishPairings: false });
  const { organizer, read, roundId, desk, edit } = f;
  const { visitor, link } = await f.visit();
  const first = await f.selection();
  const other = await f.selection(1);
  const args = { ...(await f.markArgs()), selection: first };
  await organizer.mutation(b.markCandidate, args);
  expect(await organizer.query(b.marker, f.event)).toMatchObject({
    marked: first.matchId,
  });
  expect((await desk()).candidate).toMatchObject({
    selection: first,
    valid: true,
  });
  expect((await desk()).round?.published).toBe(false);
  await expect(
    organizer.mutation(b.stageMatch, { ...(await edit()), selection: first }),
  ).rejects.toThrow("Publish");
  expect(await read()).toStrictEqual({ kind: "blank" });
  expect(
    JSON.stringify(
      await visitor.query(api.tournaments.eventStaff.board, { link }),
    ),
  ).not.toContain(first.matchId);
  await expect(visitor.query(b.marker, f.event)).rejects.toThrow();
  await organizer.mutation(rounds.changeTable, {
    roundId,
    matchId: first.matchId,
    from: first.table,
    to: other.table,
    expectedOccupant: other.matchId,
    expectedRevision: first.pairingRevision,
  });
  expect((await desk()).candidate?.valid).toBe(false);
  expect((await organizer.query(b.marker, f.event))?.marked).toBeNull();
  await expect(
    organizer.mutation(b.markCandidate, {
      ...(await f.markArgs()),
      selection: first,
    }),
  ).rejects.toThrow();
  const changed = await f.selection(1);
  expect(changed.matchId).toBe(first.matchId);
  await organizer.mutation(b.markCandidate, {
    ...(await f.markArgs()),
    selection: changed,
  });
  await organizer.mutation(rounds.publishPairings, { roundId });
  expect((await desk()).candidate?.selection).toStrictEqual(changed);
  expect((await f.stage(1)).table).toBe(other.table);
  expect(await read()).toStrictEqual({ kind: "blank" });
});

test("one clearance cannot release a table and withholding a name is independent of appearance", async () => {
  const f = await pairedBroadcast();
  const assignment = await f.stage();
  await expect(f.take()).rejects.toThrow("both players");
  await f.approve(yes, no);
  await expect(f.take()).rejects.toThrow("both players");
  await f.approve(yes, anonymous);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await f.take();
  const expected = {
    kind: "match",
    event: "Open invitational",
    round: assignment.round,
    table: assignment.table,
    bestOf: 3,
    theme: { palette: "mint" },
    left: { name: assignment.labelA, life: 20, wins: 0 },
    right: { name: "Player B", life: 20, wins: 0 },
    draws: 0,
  };
  for (const viewer of [
    f.t,
    f.organizer,
    f.t.withIdentity(playerIdentity(1)),
  ]) {
    expect(await viewer.query(b.source, f.input)).toStrictEqual(expected);
  }
  await expect(
    f.organizer.mutation(b.stageGraphic, {
      ...(await f.edit()),
      choice: {
        kind: "match",
        assignmentId: assignment.assignmentId,
        cameraLeft: assignment.seatA,
        nameA: true,
        nameB: true,
        palette: "mint",
      },
    }),
  ).rejects.toThrow("Name display");
  const again = await f.stage();
  expect(again.assignmentId).toBe(assignment.assignmentId);
  expect(again.permissionB).toStrictEqual(anonymous);
});

test("Preview can change labels, orientation and palette without changing the live selection", async () => {
  const f = await pairedBroadcast();
  const row = await f.stage();
  await f.approve();
  await f.take();
  const live = await f.read();
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: {
      kind: "match",
      assignmentId: row.assignmentId,
      cameraLeft: row.seatB,
      palette: "sunset",
      nameA: false,
      nameB: true,
    },
  });
  const state = await f.desk();
  expect(state.preview.graphic).toMatchObject({
    theme: { palette: "sunset" },
    left: { name: row.labelB },
    right: { name: "Player A" },
  });
  await f.stage();
  expect((await f.desk()).preview.graphic).toStrictEqual(state.preview.graphic);
  expect(state.program.graphic).toStrictEqual(live);
  expect(await f.read()).toStrictEqual(live);
  await f.take();
  expect(await f.read()).toStrictEqual(state.preview.graphic);
  await f.stage(1);
  expect(await f.read()).toStrictEqual(state.preview.graphic);
  await f.stage();
  expect((await f.desk()).preview.graphic).toStrictEqual(state.preview.graphic);
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: { kind: "test" },
  });
  expect(await f.read()).toStrictEqual(state.preview.graphic);
  await f.take();
  expect(await f.read()).toStrictEqual({ kind: "test" });
  await f.stage();
  expect((await f.desk()).preview.graphic).toStrictEqual(state.preview.graphic);
  expect(await f.read()).toStrictEqual({ kind: "test" });
});

test("withdrawal blanks the live assignment even after another preview, and reapproval needs a fresh Take", async () => {
  const f = await pairedBroadcast();
  await f.stage();
  const approved = await f.approve();
  await f.take();
  const before = await f.edit();
  const next = await f.stage(1);
  const withdrawal = {
    ...before,
    assignmentId: approved.assignmentId,
    appearanceRevision: approved.appearanceRevision,
    permissionA: no,
    permissionB: yes,
  };
  await f.organizer.mutation(b.reviewAppearance, withdrawal);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  expect((await f.desk()).preview.assignment?.assignmentId).toBe(
    next.assignmentId,
  );
  await expect(
    f.organizer.mutation(b.reviewAppearance, withdrawal),
  ).rejects.toThrow();
  await f.stage();
  await expect(f.take()).rejects.toThrow();
  await f.approve();
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await f.take();
  expect((await f.read()).kind).toBe("match");
  await f.approve(no, no);
  expect((await f.desk()).preview.graphic).toStrictEqual({ kind: "blank" });
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("stale editors, two Takes, Clear in either order, and an old source cannot override the desk", async () => {
  const f = await pairedBroadcast();
  const { organizer, target } = f;
  const edit = await f.edit();
  const mark = await f.selection();
  const marking = { ...(await f.markArgs()), selection: mark };
  await organizer.mutation(b.markCandidate, marking);
  await expect(organizer.mutation(b.markCandidate, marking)).rejects.toThrow(
    "candidate changed",
  );
  await f.stage(1);
  await expect(
    organizer.mutation(b.stageMatch, { ...edit, selection: mark }),
  ).rejects.toThrow("Preview changed");
  await f.stage();
  await f.approve();
  const request = await f.takeArgs();
  await organizer.mutation(b.markCandidate, {
    ...(await f.markArgs()),
    selection: await f.selection(1),
  });
  const responses = await Promise.allSettled([
    organizer.mutation(b.take, request),
    organizer.mutation(b.take, request),
  ]);
  expect(responses.map((r) => r.status).sort()).toEqual([
    "fulfilled",
    "rejected",
  ]);
  await organizer.mutation(b.clear, target);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  const delayed = await f.takeArgs();
  await organizer.mutation(b.clear, target);
  await expect(organizer.mutation(b.take, delayed)).rejects.toThrow("on-air");
  await f.take();
  const stale = await f.takeArgs();
  await organizer.mutation(b.rotateSource, target);
  await expect(organizer.mutation(b.clear, target)).rejects.toThrow(
    "source changed",
  );
  await expect(organizer.mutation(b.take, stale)).rejects.toThrow(
    "source changed",
  );
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test.each([
  ["Ada", "ada"],
  ["person@example.com", ""],
  ["Player B", "Player B"],
])("ambiguous or withheld labels stay seat-specific (%s)", async (a, bName) => {
  const f = await pairedBroadcast({ playerCount: 2 });
  const row = await f.stage();
  await f.t.run(async (ctx) => {
    await ctx.db.patch(row.seatA, { playerName: a });
    await ctx.db.patch(row.seatB, { playerName: bName });
  });
  await f.approve();
  await f.take();
  expect(await f.read()).toMatchObject({
    left: { name: "Player A" },
    right: { name: "Player B" },
  });
});

test("a replaced seat or an extra seat invalidates the assignment before another Take", async () => {
  const f = await pairedBroadcast();
  const row = await f.stage();
  await f.approve();
  await f.take();
  const extra = await f.t.run(async (ctx) => {
    const seat = (await ctx.db.get(row.seatA))!;
    return await ctx.db.insert("tournamentMatchPlayers", {
      tournamentRoundId: seat.tournamentRoundId,
      tournamentMatchId: seat.tournamentMatchId,
      playerId: seat.playerId,
      isBye: false,
      opponentPlayerId: seat.opponentPlayerId,
      updatedAt: Date.now(),
    });
  });
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await f.t.run((ctx) => ctx.db.delete(row.seatA));
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await expect(f.take()).rejects.toThrow();
  const replacement = await f.stage();
  expect(replacement.seatA).toEqual(extra);
  expect(replacement.assignmentId).not.toEqual(row.assignmentId);
  expect(replacement.permissionA).toStrictEqual(no);
});

test("a fixed table can't be displaced by a coverage request", async () => {
  const f = await pairedBroadcast({ autoPublishPairings: false });
  const first = await f.selection();
  const other = await f.selection(1);
  await f.organizer.mutation(b.markCandidate, {
    ...(await f.markArgs()),
    selection: first,
  });
  await f.organizer.mutation(api.tournaments.registrations.setFixedTable, {
    registrationId: (await f.rows())[1].players[0].playerId,
    table: first.table,
    expectedTable: null,
  });
  expect((await f.desk()).candidate?.valid).toBe(false);
  const fixed = await f.selection();
  expect(fixed.matchId).toBe(other.matchId);
  await expect(
    f.organizer.mutation(rounds.changeTable, {
      roundId: f.roundId,
      matchId: fixed.matchId,
      from: fixed.table,
      to: other.table,
      expectedOccupant: first.matchId,
      expectedRevision: fixed.pairingRevision,
    }),
  ).rejects.toThrow(/fixed/);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("a bye or another event's pairing can never be staged", async () => {
  const f = await pairedBroadcast({ playerCount: 5 });
  const bye = (await f.rows()).find((row) => row.players.some((p) => p.isBye))!;
  const selection = await f.selection();
  const forged = { ...selection, matchId: bye.match._id };
  await expect(
    f.organizer.mutation(b.stageMatch, {
      ...(await f.edit()),
      selection: forged,
    }),
  ).rejects.toThrow();
  const organizationId = await f.t.run(
    async (ctx) => (await ctx.db.get(f.tournamentId))!.organizationId,
  );
  const sibling = await f.organizer.mutation(
    api.tournaments.testing.createTestTournament,
    { organizationId, autoStart: true },
  );
  const round = await f.organizer.query(rounds.getCurrentRound, {
    tournamentId: sibling,
  });
  const row = (await f.rows(round!._id))[0];
  await expect(
    f.organizer.mutation(b.stageMatch, {
      ...(await f.edit()),
      selection: {
        ...selection,
        matchId: row.match._id,
        roundId: round!._id,
        table: row.match.tableNumber!,
      },
    }),
  ).rejects.toThrow();
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("reviewed art disappears on replacement without switching logos on air", async () => {
  const f = await pairedBroadcast();
  const row = await f.stage();
  await f.approve();
  const { id, first, other } = await f.t.run(async (ctx) => {
    const id = (await ctx.db.get(f.tournamentId))!.organizationId;
    const first = await ctx.storage.store(
      new Blob(["logo 1"], { type: "image/png" }),
    );
    const other = await ctx.storage.store(
      new Blob(["logo 2"], { type: "image/png" }),
    );
    await ctx.db.patch(id, { profileImageStorageId: first });
    return { id, first, other };
  });
  const choice = {
    kind: "match" as const,
    assignmentId: row.assignmentId,
    cameraLeft: row.seatA,
    nameA: true,
    nameB: true,
    palette: "mono" as const,
  };
  await expect(
    f.organizer.mutation(b.stageGraphic, {
      ...(await f.edit()),
      choice: { ...choice, logoId: other },
    }),
  ).rejects.toThrow("image changed");
  await f.organizer.mutation(b.stageGraphic, {
    ...(await f.edit()),
    choice: { ...choice, logoId: first },
  });
  await f.take();
  expect(await f.read()).toMatchObject({
    theme: { palette: "mono", logoUrl: expect.any(String) },
  });
  await f.t.run((ctx) => ctx.db.patch(id, { profileImageStorageId: other }));
  const live = await f.read();
  expect(live.kind === "match" && live.theme).toStrictEqual({
    palette: "mono",
  });
});

test("the approved projection contains only visible labels and counters even with private documents", async () => {
  const f = await pairedBroadcast({ playerCount: 2 });
  const row = await f.stage();
  await f.t.run(async (ctx) => {
    const seat = (await ctx.db.get(row.seatA))!;
    const event = (await ctx.db.get(f.tournamentId))!;
    await ctx.db.patch(row.seatA, { playerName: "private@player.test" });
    await ctx.db.patch(seat.tournamentMatchId, {
      timeExtension: {
        extensionMs: 60_000,
        overtimeCreditMs: 0,
        reason: "Private extension reason",
        setByUserId: event.createdBy,
        setAt: Date.now(),
      },
    });
    await ctx.db.insert("tournamentDecklists", {
      ...f.event,
      registrationId: seat.playerId,
      maindeck: [{ name: "Mountain", catalogName: "Mountain", quantity: 60 }],
      sideboard: [],
      rawText: "60 Mountain",
      corrected: true,
      correctionReason: "Internal staff note",
      deckName: "Hidden label",
      verdict: {
        revision: 1,
        format: "standard",
        enforceDecklistLegality: false,
        dataVersion: "local",
        status: "unverified",
      },
      updatedAt: Date.now(),
    });
    await ctx.db.patch(f.tournamentId, { decklistPublication: "private" });
  });
  await f.approve();
  await f.take();
  const expected = {
    kind: "match",
    event: "Open invitational",
    round: row.round,
    table: row.table,
    bestOf: 3,
    theme: { palette: "mint" },
    left: { name: "Player A", life: 20, wins: 0 },
    right: { name: row.labelB, life: 20, wins: 0 },
    draws: 0,
  };
  expect(await f.read()).toStrictEqual(expected);
  expect(await f.organizer.query(b.source, f.input)).toStrictEqual(expected);
});

test("a new production cannot reuse an approval, assignment, or camera orientation", async () => {
  const f = await pairedBroadcast();
  const a = await f.stage();
  await f.approve();
  await f.take();
  const other = await f.stage(1);
  await expect(
    f.organizer.mutation(b.stageGraphic, {
      ...(await f.edit()),
      choice: {
        kind: "match",
        assignmentId: a.assignmentId,
        cameraLeft: other.seatB,
        palette: "mint",
        nameA: true,
        nameB: true,
      },
    }),
  ).rejects.toThrow("seat");
  await f.organizer.mutation(b.disable, f.target);
  const next = await f.enable();
  const draftRevision = (await f.desk()).draftRevision;
  const args = { ...next.target, draftRevision };
  await expect(
    f.organizer.mutation(b.stageGraphic, {
      ...args,
      choice: {
        kind: "match",
        assignmentId: a.assignmentId,
        cameraLeft: a.seatB,
        palette: "mint",
        nameA: true,
        nameB: true,
      },
    }),
  ).rejects.toThrow();
  const staged = await f.organizer.mutation(b.stageMatch, {
    ...args,
    selection: await f.selection(),
  });
  expect(staged.assignmentId).not.toBe(a.assignmentId);
  expect((await f.desk()).preview.assignment?.permissionA).toStrictEqual(no);
  expect(await next.read()).toStrictEqual({ kind: "blank" });
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("permissions may be reduced off-screen but never expanded until the table is staged again", async () => {
  const f = await pairedBroadcast();
  await f.stage();
  const approved = await f.approve();
  const args = {
    ...(await f.edit()),
    assignmentId: approved.assignmentId,
    appearanceRevision: approved.appearanceRevision,
  };
  const next = await f.stage(1);
  const removed = await f.organizer.mutation(b.reviewAppearance, {
    ...args,
    permissionA: no,
    permissionB: yes,
  });
  await expect(
    f.organizer.mutation(b.reviewAppearance, {
      ...args,
      ...removed,
      permissionA: yes,
      permissionB: yes,
    }),
  ).rejects.toThrow("Stage the match");
  expect((await f.desk()).preview.assignment).toStrictEqual(next);
  expect((await f.stage()).permissionA).toStrictEqual(no);
  await expect(f.take()).rejects.toThrow("both players");
});

test("a finished match blocks both a new match preview and a delayed Take", async () => {
  const f = await pairedBroadcast();
  const selection = await f.selection();
  await f.stage();
  await f.approve();
  const take = await f.takeArgs();
  const { players } = (await f.rows()).find(
    (row) => row.match._id === selection.matchId,
  )!;
  await f.organizer.mutation(rounds.recordMatchResult, {
    matchId: selection.matchId,
    playerOneRegistrationId: players[0].playerId,
    playerTwoRegistrationId: players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  });
  await expect(f.organizer.mutation(b.take, take)).rejects.toThrow("finished");
  await expect(
    f.organizer.mutation(b.stageMatch, { ...(await f.edit()), selection }),
  ).rejects.toThrow();
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("organization Staff can produce a show, visiting Coverage cannot direct any of it", async () => {
  const f = await pairedBroadcast();
  const { visitor } = await f.visit();
  const membership = await f.ownerMembership();
  await f.t.run((ctx) => ctx.db.patch(membership, { role: "staff" }));
  const selection = await f.selection();
  const mark = { ...(await f.markArgs()), selection };
  await expect(visitor.mutation(b.markCandidate, mark)).rejects.toThrow();
  await f.organizer.mutation(b.markCandidate, mark);
  await expect(
    visitor.mutation(b.stageMatch, { ...(await f.edit()), selection }),
  ).rejects.toThrow();
  const { assignmentId, appearanceRevision } = await f.stage();
  await expect(
    visitor.mutation(b.reviewAppearance, {
      ...(await f.edit()),
      assignmentId,
      appearanceRevision,
      permissionA: yes,
      permissionB: yes,
    }),
  ).rejects.toThrow();
  await f.approve();
  const graphic = { ...(await f.edit()), choice: { kind: "test" as const } };
  await expect(visitor.mutation(b.stageGraphic, graphic)).rejects.toThrow();
  await f.organizer.mutation(b.stageGraphic, graphic);
  await expect(visitor.mutation(b.take, await f.takeArgs())).rejects.toThrow();
  await f.take();
  await expect(visitor.mutation(b.clear, f.target)).rejects.toThrow();
  expect(await f.read()).toStrictEqual({ kind: "test" });
  await f.organizer.mutation(b.clear, f.target);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
});

test("a Ghost Match cannot be marked or staged", async () => {
  const f = await pairedBroadcast();
  const selection = await f.selection();
  await f.organizer.mutation(rounds.setTableEmpty, {
    matchId: selection.matchId,
    roundId: f.roundId,
    expectedRevision: 0,
    empty: true,
  });
  await expect(
    f.organizer.mutation(b.markCandidate, {
      ...(await f.markArgs()),
      selection,
    }),
  ).rejects.toThrow();
  await expect(
    f.organizer.mutation(b.stageMatch, { ...(await f.edit()), selection }),
  ).rejects.toThrow();
});

test("a broader name permission leaves the live anonymous graphic unchanged until Take", async () => {
  const f = await pairedBroadcast();
  const row = await f.stage();
  await f.approve(anonymous, yes);
  await f.take();
  const live = await f.read();
  expect(live).toMatchObject({ left: { name: "Player A" } });
  await f.approve();
  expect(await f.read()).toStrictEqual(live);
  expect((await f.desk()).preview.graphic).toMatchObject({
    left: { name: row.labelA },
  });
  await f.take();
  expect(await f.read()).toMatchObject({ left: { name: row.labelA } });
  await f.approve(anonymous, yes);
  expect(await f.read()).toStrictEqual({ kind: "blank" });
  await f.stage(1);
  await f.stage();
  expect((await f.desk()).preview.graphic).toStrictEqual(live);
});

test.each(["clear", "withdraw"])(
  "returning after %s retains the camera side, theme and intentionally hidden name",
  async (action) => {
    const f = await pairedBroadcast();
    await f.stage();
    const a = await f.approve();
    await f.organizer.mutation(b.stageGraphic, {
      ...(await f.edit()),
      choice: {
        kind: "match",
        assignmentId: a.assignmentId,
        cameraLeft: a.seatB,
        nameA: false,
        nameB: true,
        palette: "sunset",
      },
    });
    await f.take();
    await f.stage(1);
    if (action === "clear") await f.organizer.mutation(b.clear, f.target);
    else
      await f.organizer.mutation(b.reviewAppearance, {
        ...(await f.edit()),
        assignmentId: a.assignmentId,
        appearanceRevision: a.appearanceRevision,
        permissionA: yes,
        permissionB: anonymous,
      });
    expect(await f.read()).toStrictEqual({ kind: "blank" });
    await f.stage();
    await f.take();
    expect(await f.read()).toMatchObject({
      left: { name: action === "clear" ? a.labelB : "Player B" },
      right: { name: "Player A" },
      theme: { palette: "sunset" },
    });
  },
);
