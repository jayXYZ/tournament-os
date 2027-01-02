import { checkSheet, finalSheets } from "./paper.mjs";
import { audit, exercise } from "./staff.mjs";
import { browse, print } from "./browser.mjs";
import { expect } from "@playwright/test";
import assert from "node:assert/strict";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { local } from "./local.mjs";
import { prepare, preview, table } from "./event.mjs";
import { live } from "./live.mjs";
import { recover } from "./recover.mjs";
const {
  lifecycle,
  rounds,
  registrations: roster,
  publicResults,
  conduct,
} = api.tournaments;
let backup;
await local(async (env) => {
  const fixture = await prepare(env);
  const {
    admin,
    owner,
    staff,
    organizationId,
    event,
    publicCode,
    ids,
    first,
    book,
    score,
    seats,
    status,
    absent,
    flag,
    next,
    publish,
    complete,
    rewind,
    drop,
    spectator,
  } = fixture;
  await browse(env, async (open) => {
    const { base, alpha, manager, swapped, late, read, facts } = await live(
      env,
      open,
      fixture,
    );
    // Recover the missing slip, correct the no-show and retain the separate drop.
    await flag(first, table(swapped, 1));
    assert(table(await seats(first), 1).match.tableEmpty);
    await absent(table(swapped, 2), [16], true);
    const noShow = table(await seats(first), 2);
    assert.equal(noShow.match.currentResultKind, "no_show");
    await score(noShow, 1, 2);
    assert.equal(await status(16), "dropped");
    await score(table(swapped, 3), 0, 0, 3);
    for (let i = 4; i <= 8; i++) await score(table(swapped, i));
    await assert.rejects(complete(first), /All matches need results/);
    await score(table(swapped, 1), 0, 2);
    await complete(first);
    const original = await seats(first);
    await book.save(first, original);
    const miss = (
      await owner.query(rounds.listRoundStandings, { roundId: first })
    ).find((s) => s.standing.playerId === late.registrationId);
    assert.partialDeepStrictEqual(miss.standing, {
      matchPoints: 0,
      matchLosses: 1,
    });
    // Staff standings leave game totals on the server.
    assert.partialDeepStrictEqual(
      env.histories(first).get(late.registrationId),
      { gameWins: 0, gameLosses: 2 },
    );
    const old = table(original, 1);
    const stale = new Set();
    async function draw(drops) {
      const id = await next();
      const rows = await seats(id);
      book.review(rows, drops);
      assert(rows.every((r) => !stale.has(r.match._id) && !r.match.tableEmpty));
      rows.forEach((r) => stale.add(r.match._id));
      assert.notEqual(
        (
          await spectator.query(publicResults.getPublicMatches, {
            publicCode,
            roundId: id,
          })
        ).round?.roundId,
        id,
      );
      return { id, rows };
    }
    const discarded = await draw([16]);
    await assert.rejects(score(old, 2, 0), /active round/);
    await publish(discarded.id);
    await flag(discarded.id, table(discarded.rows, 1));
    assert(table(await seats(discarded.id), 1).match.tableEmpty);
    await rewind();
    assert.deepEqual(await seats(first), original);
    book.undo();
    await score(old, 2, 0);
    await complete(first);
    const corrected = await seats(first);
    await book.save(first, corrected);

    // Withdraw and reinstate one guest around an unscored odd-field draw.
    await drop();
    const odd = await draw([15, 16]);
    const publicPage = await open(null, "/tournaments/" + publicCode);
    const visible = publicPage.getByRole("region", {
      name: "Pairings and standings",
    });
    await expect(visible.getByText("1 of 1 round")).toBeVisible();
    await publicPage.waitForFunction(() => window.connected());
    await publicPage.context().setOffline(true);
    await publicPage.evaluate(() => window.disconnect());
    await publicPage.waitForFunction(() => !window.connected());
    await publish(odd.id);
    // A separate signed-out reader must already see the new round while
    // the disconnected tab still has the previous one.
    const published = await spectator.query(publicResults.getPublicMatches, {
      publicCode,
      roundId: odd.id,
    });
    assert.equal(published.round?.roundId, odd.id);
    await expect(visible.getByText("1 of 1 round")).toBeVisible();
    assert.equal(await publicPage.evaluate(() => window.connected()), false);
    await publicPage.context().setOffline(false);
    await publicPage.waitForFunction(() => window.connected());
    await expect(visible.getByText("2 of 2 rounds")).toBeVisible();
    await expect(
      visible.getByRole("listitem").filter({ hasText: "Late" }),
    ).toContainText("Bye");
    await rewind();
    assert.deepEqual(await seats(first), corrected);
    const reviewed = (await fixture.rosterPage()).find(
      (row) => row.registration._id === ids[14],
    );
    await admin.mutation(roster.reinstateRegistration, {
      registrationId: ids[14],
      expectedRevision: reviewed.registration.admissionRevision,
      expectedReinstateVersion: reviewed.reinstateVersion,
      expectedEffect: "reinstate",
    });
    assert.equal(await status(15), "active");
    await complete(first);
    await book.check(first);
    let ranks, doubleLoss;
    for (let i = 2; i <= 5; i++) {
      const { id, rows } = await draw(i === 2 ? [16] : [15, 16]);
      await publish(id);
      if (i === 2) {
        assert(
          rows.some(
            (r) =>
              r.players.length === 2 &&
              r.players.some((p) => p.playerName === "Late"),
          ),
        );
        await score(table(rows, 1));
        await assert.rejects(rewind(), /after a match result/);
        await assert.rejects(score(table(corrected, 1)), /active round/);
        const double = table(rows, 2);
        await absent(double, book.pair(double.players), false);
        const award = table(await seats(id), 2);
        doubleLoss = award;
        assert.equal(award.match.currentResultKind, "no_show");
        for (const seat of award.players)
          assert.partialDeepStrictEqual(seat, {
            gameWins: 0,
            gameLosses: 0,
            matchPointsEarned: 0,
          });
        for (const n of book.pair(double.players))
          assert.equal(await status(n), "active");
      }
      for (const row of rows)
        if (row.players.length === 2 && (i !== 2 || row.match.tableNumber > 2))
          await score(row, 2, row.match.tableNumber % 2);
      await complete(id);
      ranks = await book.save(id, await seats(id));
      if (i === 2) await drop();
    }

    // Check bracket positions from Swiss seeds, then follow the winners.
    let bracket = ranks
      .map((r) => r[0])
      .filter((n) => ![15, 16].includes(n))
      .slice(0, 8);
    bracket = [0, 7, 3, 4, 1, 6, 2, 5].map((i) => bracket[i]);
    // This fixture must exercise Alpha's advancement by DQ against entry 9.
    assert.deepEqual(bracket.slice(0, 2), [1, 9]);
    const dq = bracket[1];
    console.log("bracket", bracket);
    let final, dqMatch;
    for (let i = 6; i <= 8; i++) {
      const id = await next();
      const draw = (await seats(id)).sort(
        (a, b) => a.match.bracketSeat - b.match.bracketSeat,
      );
      assert.equal(draw.length, bracket.length / 2);
      for (const [j, row] of draw.entries())
        assert.deepEqual(
          book.pair(row.players),
          bracket.slice(j * 2, j * 2 + 2).sort((a, b) => a - b),
        );
      if (i === 6) {
        await expect(visible.getByText("5 of 5 rounds")).toBeVisible();
        await expect(alpha.getByText(/pairings pending/i)).toBeVisible();
        for (const [role, format] of [
          ["Owner", "By table"],
          ["Admin", "By last name"],
          ["StaffA", "Result slips"],
        ]) {
          const page = await open(role, base + "/pairings");
          const pdf = await print(page, format);
          checkSheet(pdf, format, draw, book.number);
          await page.close();
        }
      }
      await publish(id);
      await expect(visible.getByText(i + " of " + i + " rounds")).toBeVisible();
      const winners = [];
      for (const row of draw) {
        const [one, two] = book.pair(row.players);
        const item = visible
          .getByRole("listitem")
          .filter({ hasText: row.players[0].playerName });
        await expect(item).toContainText(row.players[1].playerName);
        assert.equal(
          (await item.innerText()).trim().split(/\s/)[0],
          String(row.match.tableNumber),
        );
        if (i === 6 && two === dq) {
          await expect(
            alpha
              .locator("[data-slot=card-title]")
              .filter({ hasText: "Guest09" }),
          ).toContainText("Table 1");
          const registrationId = ids[dq - 1];
          const apply = await preview(admin, {
            kind: "dq",
            registrationId,
            reason: "Fixture",
          });
          await admin.mutation(conduct.record, {
            ...event,
            registrationId,
            facts,
            matchId: row.match._id,
            penalty: { apply },
          });
          assert.equal(await status(dq), "disqualified");
        } else await score(row);
        winners.push(one);
      }
      bracket = winners;
      await complete(id);
      const saved = await seats(id);
      if (i === 6) {
        dqMatch = table(saved, 1).match;
        const dqSeat = table(saved, 1).players.find(
          (p) => p.playerId === ids[dq - 1],
        );
        assert.partialDeepStrictEqual(dqSeat, {
          gameWins: 0,
          gameLosses: 2,
          matchPointsEarned: 0,
        });
      }
      ranks = await book.save(id, saved, dq);
      final = saved[0];
    }
    await owner.mutation(lifecycle.completeTournament, event);
    await assert.rejects(rewind(), /in-progress tournament/);
    await assert.rejects(score(final), /not in progress/);
    await manager.goto(base + "/standings");
    await finalSheets(visible, manager, ranks);
    const journal = await audit(owner, event);
    const events = journal.map((r) => r.event);
    assert(!JSON.stringify(events).includes(facts.ruling));
    const ofType = (type) => events.filter((e) => e.type === type);
    for (const [type, count] of Object.entries({
      conduct_updated: 2,
      player_disqualified: 1,
      match_lost_to_disqualification: 1,
      round_rewound: 2,
      table_status_changed: 2,
      match_no_show: 2,
      tournament_completed: 1,
    }))
      assert.equal(ofType(type).length, count, type);
    assert.deepEqual(
      ofType("round_rewound").map((e) => [e.removedRoundId, e.reopenedRoundId]),
      [
        [discarded.id, first],
        [odd.id, first],
      ],
    );
    const [absence, double] = ofType("match_no_show");
    assert.deepEqual(absence.dropped, [ids[15]]);
    assert.deepEqual(double.dropped, []);
    assert.equal(double.matchId, doubleLoss.match._id);
    assert.equal(double.revisionId, doubleLoss.match.currentResultRevisionId);
    assert.deepEqual(
      double.players.map((p) => p.registrationId).sort(),
      doubleLoss.players.map((p) => p.playerId).sort(),
    );
    const decision = journal.find(
      (r) => r.event.type === "player_disqualified",
    );
    const [loss] = ofType("match_lost_to_disqualification");
    assert.equal(decision.event.reason, "Formal disqualification");
    for (const e of [decision.event, loss]) {
      assert.equal(e.player.registrationId, ids[dq - 1]);
      assert.equal(e.matchId, dqMatch._id);
    }
    assert.equal(loss.revisionId, dqMatch.currentResultRevisionId);
    const edits = ofType("match_result_recorded").filter(
      (e) => e.previousResult,
    );
    assert.deepEqual(
      edits.map((e) => [
        e.tableNumber,
        e.previousResult[0].gameWins,
        e.result[0].gameWins,
      ]),
      [
        [2, 2, 1],
        [1, 0, 2],
      ],
    );
    assert.equal((await read(admin)).page.length, 1);
    const penalty = await admin.mutation(conduct.history, {
      ...event,
      registrationId: ids[dq - 1],
      paginationOpts: { numItems: 10, cursor: null },
    });
    assert.deepEqual(penalty.page[0].outcome, {
      kind: "dq",
      dqReason: "Fixture",
      auditEventId: decision._id,
      revisionId: loss.revisionId,
    });
    for (const id of book.roundIds) await book.check(id, dq);
    backup = { records: book.records, dq };
    for (const page of [alpha, publicPage, manager]) await page.close();
    await exercise(open, owner, staff, organizationId);
  });
});
// The original process and its entire database have been removed.
await local(async (env) => recover(await prepare(env), backup));
