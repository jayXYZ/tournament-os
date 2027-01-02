import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { api, internal } from "../packages/backend/convex/_generated/api.js";

const { decklists, lifecycle } = api.tournaments;

// Let the disposable project's bundler load the shared TypeScript fixture.
export function instrumentDeck(dir) {
  writeFileSync(
    dir + "/fixture.ts",
    `
    import { internalQuery } from "./_generated/server";
    import { previewJson } from "../../../packages/shared/src/decklist-coverage";
    import {
      fixtureRelease,
      fixtureRows,
    } from "../../../packages/shared/src/decklist.fixture";
    import { cardEntries } from "./model/scryfall";
    export const catalog = internalQuery({
      args: {},
      handler: () => ({
        version: fixtureRelease.version,
        json: previewJson(fixtureRows),
        entries: cardEntries(fixtureRows),
      }),
    });
  `,
  );
}

async function publish(client) {
  const { version, json, entries } = await client.query(
    internal.fixture.catalog,
    {},
  );
  await client.mutation(internal.cardCatalog.publish, {
    version,
    generation: await client.mutation(internal.cardCatalog.stage, { entries }),
    updatedAt: Date.now(),
    source: "fixture",
    // Reuse the synthetic format counts from decklistLegality.convex.spec.ts
    // to meet the publisher's minimums for this small fixture.
    counts: [5459, 23003, 15371, 32427, 32445, 5375],
    contentHash: createHash("sha256").update(json).digest("hex"),
    gzip: new Uint8Array(gzipSync(json)).buffer,
  });
}

const island = { name: "Island", quantity: 60 };
const banned = { name: "Badgermole Cub", quantity: 1 };
const forest = { name: "Forest", quantity: 2 };
const other = { name: "Swamp", quantity: 61 };

export async function seedDeck(client, event, code) {
  const staff = client("Staff");
  const players = [client("Player1"), client("Player2")];
  const read = (player) =>
    player.query(decklists.getMyDecklist, { ...event, now: Date.now() });
  const current = () => Promise.all(players.map(read));
  const [first, second] = await current();
  assert.notEqual(first.registrationId, second.registrationId);
  for (const [i, boards] of [
    { maindeck: [island], sideboard: [banned, forest] },
    { maindeck: [other], sideboard: [] },
  ].entries()) {
    await players[i].mutation(decklists.submitMyDecklist, {
      ...event,
      ...boards,
      expectedRevision: 0,
      expectedRegistrationId: [first, second][i].registrationId,
    });
  }

  async function command(cmd) {
    if (cmd === "catalog") {
      const saved = await read(players[0]);
      assert.equal(saved.revision, 2);
      assert.equal(saved.decklist.verdict.status, "unverified");
      assert.deepEqual(saved.decklist.maindeck, [island]);
      assert.deepEqual(saved.decklist.sideboard, [banned]);
      await publish(client("Fixture"));
    }
    if (cmd === "correct")
      await staff.mutation(decklists.correctDecklist, {
        registrationId: first.registrationId,
        expectedRevision: 2,
        maindeck: [island],
        sideboard: [forest],
        reason: "Loopback correction",
      });
    const minute = Math.floor(Date.now() / 60000) * 60000;
    const settings = {
      deadline: { decklistDeadline: minute + 30 * 60000 },
      close: { decklistDeadline: minute - 60000 },
      relax: { enforceDecklistLegality: false },
      reopen: { decklistDeadline: null, enforceDecklistLegality: true },
    };
    if (cmd === "relax") {
      const saved = await read(players[0]);
      assert.equal(saved.revision, 3);
      assert.equal(saved.decklist.corrected, true);
      assert.deepEqual(saved.decklist.sideboard, [forest]);
    }
    if (Object.hasOwn(settings, cmd))
      await staff.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        ...settings[cmd],
      });
  }

  function verify([a, b], counts, interruptions, connections, requests) {
    assert.ok(
      interruptions[0]?.connections < interruptions[1]?.connections &&
        interruptions[1]?.connections < connections,
    );
    const readPath = "tournaments/decklists:getMyDecklist";
    const writePath = "tournaments/decklists:submitMyDecklist";
    assert.deepEqual(
      interruptions.map(({ fault, path, status }) => [fault, path, status]),
      [
        ["preflight", readPath, "success"],
        ["loss", writePath, "success"],
      ],
    );
    const preflight = [readPath, "success", undefined];
    const accepted = [writePath, "success", undefined];
    assert.deepEqual(requests, [
      preflight,
      preflight,
      accepted,
      preflight,
      [writePath, "error", "DECKLIST_REFUSED"],
      preflight,
      accepted,
    ]);
    assert.equal(counts.queries, 4);
    assert.equal(counts.mutations, 3);
    assert.equal(counts.accepted, 2);
    assert.equal(counts.realtimeWrites, 0);
    assert.equal(a.registrationId, first.registrationId);
    assert.equal(a.revision, 4);
    assert.equal(a.decklist.verdict.status, "illegal");
    assert.equal(a.enforceDecklistLegality, true);
    assert.equal(a.submissionOpen, true);
    assert.deepEqual(a.decklist.maindeck, [island]);
    assert.deepEqual(a.decklist.sideboard, [banned]);
    assert.equal(b.registrationId, second.registrationId);
    assert.equal(b.revision, 1);
    assert.deepEqual(b.decklist.maindeck, [other]);
    assert.deepEqual(b.decklist.sideboard, []);
    console.log(
      "Verified both registrations and two accepted saves without replay",
    );
  }
  return { code, current, command, verify };
}

export function deckStatus(views) {
  return views.map(
    ({
      registrationId,
      revision,
      decklist,
      check,
      dataVersion,
      enforceDecklistLegality,
      submissionOpen,
      deadline,
    }) => ({
      registrationId,
      revision,
      accepted: decklist.verdict.status,
      current: check.status,
      dataVersion,
      enforceDecklistLegality,
      submissionOpen,
      deadline,
      maindeck: decklist.maindeck,
      sideboard: decklist.sideboard,
      corrected: !!decklist.corrected,
    }),
  );
}
