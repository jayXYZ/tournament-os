import { ledger } from "./ledger.mjs";
import assert from "node:assert/strict";
import { api } from "../../packages/backend/convex/_generated/api.js";
const { lifecycle, registrations: roster, decklists, rounds } = api.tournaments;
const { adjudication } = api.tournaments;
const table = (rows, n) => rows.find((r) => r.match.tableNumber === n);
async function preview(client, decision) {
  const target =
    decision.kind === "dq"
      ? { registrationId: decision.registrationId }
      : { matchId: decision.matchId };
  return {
    decision,
    expectedReviewToken: (await client.query(adjudication.preview, { target }))
      .reviewToken,
  };
}

// Set up the same field in the rehearsal and in the empty recovery database.
export async function prepare(env) {
  const { actor, approve, seed } = env;
  const [owner, admin, staff, second, other, a, b] = [
    "Owner",
    "Admin",
    "StaffA",
    "StaffB",
    "Other",
    "Alpha",
    "Bravo",
  ].map(actor);
  async function org(name, members) {
    const { organizationId } = await owner.mutation(
      api.organizations.createOrganizerOrganization,
      { name },
    );
    await approve(organizationId);
    for (const name of members)
      await owner.mutation(api.organizations.inviteMember, {
        organizationId,
        email: name.toLowerCase() + "@field.invalid",
        role: name === "Admin" ? "admin" : "staff",
      });
    return organizationId;
  }
  const organizationId = await org("Local Pilot", [
    "Admin",
    "StaffA",
    "StaffB",
  ]);
  const sibling = await org("Second Club", ["StaffB", "Other"]);
  for (const client of [admin, staff, second, other, a, b])
    await client.mutation(api.users.upsertMe, {});

  for (const [client, orgs] of [
    [second, [organizationId, sibling]],
    [other, [sibling]],
  ]) {
    const grants = await client.query(api.organizations.listMine, {});
    assert.deepEqual(
      grants.map((r) => r.membership.organizationId).sort(),
      orgs.sort(),
    );
    assert(grants.every((r) => r.membership.role === "staff"));
  }
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Pilot Standard",
      format: "standard",
      playerCapacity: 20,
      startDate: Date.now() + 3600000,
      phases: [
        {
          phaseOrder: 1,
          phaseRoundMode: "fixed",
          phaseTotalRounds: 5,
          phaseCutoff: { kind: "top_X_players", playerCount: 8 },
        },
        {
          phaseOrder: 2,
          phaseType: "single_elimination",
          phaseRoundMode: "dynamic",
        },
      ],
    },
  );
  const event = { tournamentId };
  await admin.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    decklistRequired: true,
  });
  await owner.mutation(lifecycle.updatePairingsAutoPublish, {
    ...event,
    autoPublishPairings: false,
  });
  await staff.mutation(roster.setCheckInEnabled, { ...event, enabled: true });
  await owner.mutation(lifecycle.publishTournament, event);
  const ids = [];
  for (const client of [a, b, second])
    ids.push(await client.mutation(roster.registerSelf, event));
  for (let i = 4; i <= 16; i++)
    ids.push(
      await owner.mutation(roster.addGuest, {
        ...event,
        displayName: "Guest" + String(i).padStart(2, "0"),
      }),
    );
  await seed({ ...event, ids });
  const cards = { maindeck: [{ name: "Island", quantity: 60 }], sideboard: [] };
  const submit = (client, boards) =>
    client.mutation(decklists.submitMyDecklist, {
      ...event,
      expectedRevision: 0,
      ...boards,
    });
  await assert.rejects(
    submit(a, { ...cards, maindeck: [{ name: "Island", quantity: 59 }] }),
    /minimum/,
  );
  await assert.rejects(
    submit(a, { ...cards, sideboard: [{ name: "Black Lotus", quantity: 1 }] }),
    (e) => e.data?.code === "DECKLIST_REFUSED" && e.data.status === "illegal",
  );
  async function verify(client, revision) {
    const { decklist } = await client.query(decklists.getMyDecklist, {
      ...event,
      now: Date.now(),
    });
    assert.partialDeepStrictEqual(decklist.verdict, {
      status: "legal",
      format: "standard",
      revision,
      enforceDecklistLegality: true,
      dataVersion: "test-1",
    });
    assert.equal(decklist.sideboard.length, revision - 1);
  }
  for (const client of [a, b]) {
    await submit(client, cards);
    await verify(client, 1);
  }
  await staff.mutation(decklists.correctDecklist, {
    ...cards,
    sideboard: [{ name: "Forest", quantity: 1 }],
    registrationId: ids[0],
    expectedRevision: 1,
    reason: "Paper correction",
  });
  await verify(a, 2);
  await staff.mutation(decklists.setDecklistException, {
    registrationId: ids[2],
    expectedRevision: 0,
    exception: "paper",
  });
  const attend = (client, i, decision = { kind: "checked_in" }) =>
    client.mutation(roster.setAttendance, {
      ...event,
      registrationId: ids[i],
      expectedRevision: 0,
      decision,
    });
  for (let i = 0; i < 15; i++)
    await attend([owner, admin, staff, second][i % 4], i);
  const start = () => owner.mutation(rounds.startTournament, event);
  await assert.rejects(start(), /awaiting check-in/);
  await attend(admin, 15, { kind: "override", reason: "Delayed arrival" });
  const first = await start();
  const seats = (roundId) => owner.query(rounds.listRoundPairings, { roundId });
  const rows = await seats(first);
  const book = ledger(ids, owner);
  book.review(rows);
  const {
    tournament: { publicCode },
  } = await owner.query(rounds.getPairingsBoard, event);
  console.log("event", publicCode);
  const matchId = table(rows, 2).match._id;
  const spectator = actor();
  const publish = (roundId) =>
    owner.mutation(rounds.publishPairings, { roundId });
  const rosterPage = async () =>
    (
      await admin.query(roster.listRegistrationPage, {
        ...event,
        paginationOpts: { numItems: 50, cursor: null },
      })
    ).page;
  const status = async (i) =>
    (await rosterPage()).find((r) => r.registration._id === ids[i - 1])
      .registration.participationStatus;
  const board = () => owner.query(rounds.getPairingsBoard, event);
  const complete = (roundId) =>
    owner.mutation(rounds.completeRound, { roundId });
  const rewind = () => owner.mutation(rounds.rewindLatestRound, event);
  const next = async () => {
    const { advanceTarget } = await board();
    await owner.mutation(rounds.advance, {
      ...event,
      expectedTarget: advanceTarget,
    });
    return (await owner.query(rounds.getCurrentRound, event))._id;
  };
  const score = ({ match, players }, x = 2, y = 1, gameDraws = 0) => {
    const [left, right] = book.pair(players);
    return admin.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: ids[left - 1],
      playerTwoRegistrationId: ids[right - 1],
      playerOneGameWins: x,
      playerTwoGameWins: y,
      gameDraws,
      expectedResultRevisionId: match.currentResultRevisionId ?? null,
    });
  };
  const flag = (roundId, row) =>
    admin.mutation(rounds.setTableEmpty, {
      roundId,
      matchId: row.match._id,
      expectedRevision: 0,
      empty: true,
    });
  const absent = async (row, numbers, drop) =>
    staff.mutation(
      adjudication.record,
      await preview(staff, {
        kind: "no_show",
        matchId: row.match._id,
        absent: numbers.map((n) => ({ registrationId: ids[n - 1], drop })),
      }),
    );
  const drop = async () => {
    const registrationId = ids[14];
    const { dropToken } = (await rosterPage()).find(
      (r) => r.registration._id === registrationId,
    );
    const review = await admin.query(roster.getDropReview, {
      registrationId,
      expectedDropToken: dropToken,
    });
    await admin.mutation(roster.dropRegistration, {
      registrationId,
      expectedDropToken: review.dropToken,
    });
    assert.equal(await status(15), "dropped");
  };

  async function swap() {
    await admin.mutation(rounds.changeTable, {
      roundId: first,
      matchId,
      from: 2,
      to: 1,
      expectedOccupant: table(rows, 1).match._id,
      expectedRevision: 0,
    });
    const swapped = await seats(first);
    book.review(swapped);
    for (const n of [1, 2]) {
      const before = table(rows, n),
        after = table(swapped, 3 - n);
      assert.equal(before.match._id, after.match._id);
      assert.deepEqual(before.players, after.players);
    }

    return swapped;
  }
  async function admit() {
    const candidate = { ...event, player: { displayName: "Late" } };
    const late = await owner.mutation(roster.admitLatePlayer, {
      ...candidate,
      reason: "Delay",
      expected: await owner.query(roster.previewLateEntry, candidate),
    });
    assert.equal(late.firstEligibleRound, 2);
    ids.push(late.registrationId);
    await seed({ ...event, ids });

    return late;
  }
  return {
    first,
    ids,
    owner,
    staff,
    second,
    admin,
    other,
    a,
    organizationId,
    sibling,
    event,
    publicCode,
    book,
    matchId,
    spectator,
    rosterPage,
    seats,
    publish,
    status,
    complete,
    rewind,
    next,
    score,
    flag,
    absent,
    drop,
    swap,
    admit,
  };
}
export { table, preview };
