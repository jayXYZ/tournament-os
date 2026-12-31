import { expect, test, vi } from "vitest";
import * as matchResults from "./model/matchResults";
import * as waitlist from "./model/waitlist";
import type { FunctionReturnType } from "convex/server";
import { api, internal } from "./_generated/api";
import {
  approveOrganization,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const {
  registrations: roster,
  rounds,
  lifecycle,
  eventStaff,
} = api.tournaments;
const paginationOpts = { numItems: 100, cursor: null };

function change(
  row: FunctionReturnType<typeof roster.listRegistrationPage>["page"][number],
  favorite = true,
) {
  return {
    tournamentId: row.registration.tournamentId,
    registrationId: row.registration._id,
    expectedParticipantId: row.registration.participantId,
    expectedMembershipId: row.favoriteMembershipId,
    favorite,
  };
}

async function setup() {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Friday",
    playerNames: ["Alex", "Alex"],
    playerCount: 2,
  });
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, {
    tournamentId,
  });
  const list = { tournamentId, paginationOpts };
  const { page } = await owner.query(roster.listRegistrationPage, list);
  const selected = page.find(
    (row) => row.registration._id === registrationIds[0],
  )!;
  async function next(organizationId = tournament.organizationId) {
    const id = await owner.mutation(lifecycle.createTournament, {
      organizationId,
      name: "Saturday",
      startDate: Date.now(),
      playerCapacity: 16,
      format: "modern",
    });
    await owner.mutation(lifecycle.publishTournament, { tournamentId: id });
    return id;
  }
  return { t, owner, tournament, tournamentId, list, selected, next };
}

test("one participant across events and renames, separate scopes for organizations, no roster side effects", async () => {
  const { t, owner, tournamentId, list, selected, next } = await setup();
  const write = change(selected);
  await owner.mutation(roster.setPlayerFavorite, write);
  await owner.mutation(roster.setPlayerFavorite, write);
  const { page } = await owner.query(roster.listRegistrationPage, {
    ...list,
    favorites: {},
  });
  expect(page).toEqual([{ ...selected, favorite: true }]);
  expect(
    (
      await owner.query(roster.searchRegistrations, {
        tournamentId,
        search: "Alex",
      })
    )
      .map((row) => row.favorite)
      .sort(),
  ).toEqual([false, true]);
  const sibling = await next();
  const elsewhere = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Elsewhere" },
  );
  await approveOrganization(t, elsewhere.organizationId);
  const other = await next(elsewhere.organizationId);
  const player = t.withIdentity({
    ...playerIdentity(1),
    name: "New Name",
    email: "new@example.test",
  });
  for (const event of [sibling, other]) {
    const registrationId = await player.mutation(roster.registerSelf, {
      tournamentId: event,
    });
    expect(registrationId).not.toBe(write.registrationId);
    const [row] = await owner.query(roster.searchRegistrations, {
      tournamentId: event,
      search: "New",
    });
    expect(row.favorite).toBe(event === sibling);
    expect(row.registration.participantId).toBe(write.expectedParticipantId);
    await expect(
      owner.mutation(roster.setPlayerFavorite, { ...write, registrationId }),
    ).rejects.toThrow("roster or your access changed");
  }
  const [again] = await owner.query(roster.searchRegistrations, {
    tournamentId: sibling,
    search: "New",
  });
  await owner.mutation(roster.setPlayerFavorite, change(again, false));
  expect(
    (await owner.query(roster.listRegistrationPage, { ...list, favorites: {} }))
      .page,
  ).toEqual([]);
});

test("guest identity follows reused participants only, never a matching name or replacement after claim", async () => {
  const { t, owner, tournamentId, list, next } = await setup();
  const email = playerIdentity(50).email;
  const guest = await owner.mutation(roster.enrollPlayer, {
    tournamentId,
    email,
  });
  const nameOnly = await owner.mutation(roster.addGuest, {
    tournamentId,
    displayName: "Alex",
  });
  const { page } = await owner.query(roster.listRegistrationPage, list);
  const write = change(page.find((row) => row.registration._id === guest)!);
  await owner.mutation(roster.setPlayerFavorite, write);
  await owner.mutation(
    roster.setPlayerFavorite,
    change(page.find((row) => row.registration._id === nameOnly)!),
  );
  const second = await next();
  const other = await owner.mutation(roster.enrollPlayer, {
    tournamentId: second,
    email,
  });
  await owner.mutation(roster.addGuest, {
    tournamentId: second,
    displayName: "Alex",
  });
  const filtered = { tournamentId: second, paginationOpts, favorites: {} };
  expect(
    (await owner.query(roster.listRegistrationPage, filtered)).page.map(
      (row) => row.registration._id,
    ),
  ).toEqual([other]);
  await t.withIdentity(playerIdentity(50)).mutation(api.users.upsertMe, {});
  await expect(owner.mutation(roster.setPlayerFavorite, write)).rejects.toThrow(
    "roster or your access changed",
  );
  expect(
    (await owner.query(roster.listRegistrationPage, filtered)).page,
  ).toEqual([]);
  expect(
    (
      await owner.query(roster.listRegistrationPage, { ...list, favorites: {} })
    ).page.map((row) => row.registration._id),
  ).toEqual([nameOnly]);
});

test("owner and staff never read or write each other's stars, including after a switch or revocation", async () => {
  const { t, owner, tournament, tournamentId, list, selected } = await setup();
  const staff = t.withIdentity(playerIdentity(10));
  const userId = await staff.mutation(api.users.upsertMe, {});
  const membershipId = await rawSeed(
    t,
    "Set up and revoke active staff during an open view",
    (ctx) =>
      ctx.db.insert("organizationMemberships", {
        userId,
        organizationId: tournament.organizationId,
        role: "staff",
        status: "active",
        updatedAt: Date.now(),
      }),
  );
  const write = change(selected);
  await owner.mutation(roster.setPlayerFavorite, write);
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  const filtered = { ...list, favorites: {} };
  expect(await owner.query(roster.roundFavorites, { roundId })).toEqual([
    write.registrationId,
  ]);
  expect(await staff.query(roster.roundFavorites, { roundId })).toEqual([]);
  expect(
    (await staff.query(roster.listRegistrationPage, filtered)).page,
  ).toEqual([]);
  expect(
    (
      await staff.query(roster.searchRegistrations, {
        tournamentId,
        search: "Alex",
      })
    ).every((row) => !row.favorite),
  ).toBe(true);
  await expect(staff.mutation(roster.setPlayerFavorite, write)).rejects.toThrow(
    "roster or your access changed",
  );
  const staffWrite = { ...write, expectedMembershipId: membershipId };
  await staff.mutation(roster.setPlayerFavorite, staffWrite);
  await owner.mutation(roster.setPlayerFavorite, { ...write, favorite: false });
  expect(await staff.query(roster.roundFavorites, { roundId })).toEqual([
    write.registrationId,
  ]);
  await rawSeed(t, "Revoke without closing the staff tab", (ctx) =>
    ctx.db.patch("organizationMemberships", membershipId, {
      status: "inactive",
    }),
  );
  await expect(staff.query(roster.roundFavorites, { roundId })).rejects.toThrow(
    "Unauthorized",
  );
  await expect(
    staff.query(roster.listRegistrationPage, filtered),
  ).rejects.toThrow("Unauthorized");
  await expect(
    staff.mutation(roster.setPlayerFavorite, staffWrite),
  ).rejects.toThrow("Unauthorized");
  await rawSeed(
    t,
    "Archive while the owner still has an active membership",
    (ctx) =>
      ctx.db.patch("organizations", tournament.organizationId, {
        status: "archived",
      }),
  );
  await expect(owner.query(roster.roundFavorites, { roundId })).rejects.toThrow(
    "Organization not found",
  );
  await expect(owner.mutation(roster.setPlayerFavorite, write)).rejects.toThrow(
    "Organization not found",
  );
});

test("no stars or new access for visitors, players or signed-out viewers", async () => {
  const { t, owner, tournamentId, list, selected, tournament } = await setup();
  const write = change(selected);
  await owner.mutation(roster.setPlayerFavorite, write);
  const visitors = [];
  for (const [index, role] of (
    ["judge", "coverage", "scorekeeper"] as const
  ).entries()) {
    const visitor = t.withIdentity(playerIdentity(index + 11));
    await visitor.mutation(api.users.upsertMe, {});
    const code = await visitor.mutation(eventStaff.issueCode, {});
    await owner.mutation(eventStaff.assign, { tournamentId, role, code });
    visitors.push(visitor);
  }
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  for (const viewer of [t, t.withIdentity(playerIdentity(1)), ...visitors]) {
    await expect(
      viewer.query(roster.roundFavorites, { roundId }),
    ).rejects.toThrow();
    await expect(
      viewer.query(roster.listRegistrationPage, { ...list, favorites: {} }),
    ).rejects.toThrow();
    await expect(
      viewer.mutation(roster.setPlayerFavorite, write),
    ).rejects.toThrow();
  }
  for (const visitor of visitors) {
    const {
      page: [{ link }],
    } = await visitor.query(eventStaff.mine, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    const board = await visitor.query(eventStaff.board, { link });
    expect(board?.round?.tables).toHaveLength(1);
    expect(JSON.stringify(board)).not.toMatch(/favorite|participantId/i);
  }
  const publicMatches = await t.query(
    api.tournaments.publicResults.getPublicMatches,
    { publicCode: tournament.publicCode, roundId },
  );
  expect(publicMatches?.matches).toHaveLength(1);
  expect(JSON.stringify(publicMatches)).not.toMatch(/favorite|participantId/i);
});

test("favorites search pages through empty windows, beyond ordinary search and registration limits", async () => {
  const { t, owner, tournamentId, selected, list } = await setup();
  const write = change(selected);
  await owner.mutation(roster.setPlayerFavorite, write);
  await owner.mutation(roster.setFixedTable, {
    registrationId: write.registrationId,
    expectedTable: null,
    table: 37,
  });
  await rawSeed(
    t,
    "A crowded name index with payment and review states independent of checkout, past one page of personal favorites",
    async (ctx) => {
      const { userId, organizationId } = (await ctx.db.get(
        "organizationMemberships",
        write.expectedMembershipId,
      ))!;
      for (let i = 0; i < 110; i++) {
        const participantId = await ctx.db.insert("participants", {
          displayName: "Alex",
          updatedAt: i,
        });
        await ctx.db.insert("tournamentRegistrations", {
          tournamentId,
          participantId,
          entryStatus: "pending",
          awaitingReview: true,
          playerName: "Alex",
          organizerLabel: "Alex",
          tournamentStartDate: selected.registration.tournamentStartDate,
          createdAt: i,
          updatedAt: i,
          tiebreakRandom: i,
        });
        await ctx.db.insert("organizerFavorites", {
          organizationId,
          userId,
          participantId,
        });
      }
      await ctx.db.patch("tournamentRegistrations", write.registrationId, {
        paymentStatus: "paid",
      });
    },
  );
  const first = await owner.query(roster.listRegistrationPage, list);
  expect(
    first.page.some((row) => row.registration._id === write.registrationId),
  ).toBe(false);
  const favoriteSearch = { ...list, favorites: { search: "Ale" } };
  const matches = await owner.query(
    roster.listRegistrationPage,
    favoriteSearch,
  );
  expect(matches.page).toHaveLength(100);
  const next = await owner.query(roster.listRegistrationPage, {
    ...favoriteSearch,
    paginationOpts: { ...paginationOpts, cursor: matches.continueCursor },
  });
  expect(next.page).toHaveLength(11);
  expect(next.isDone).toBe(true);
  const rows = [...matches.page, ...next.page];
  expect(new Set(rows.map((row) => row.registration._id)).size).toBe(111);
  expect(
    rows.find((row) => row.registration._id === write.registrationId),
  ).toMatchObject({
    favorite: true,
    canSetFixedTable: true,
    registration: { fixedTable: 37 },
  });
  const last = rows.at(-1)!;
  const lastTag = {
    ...list,
    favorites: { search: "#" + last.registration._id.slice(0, 8) },
  };
  // A tag is only meaningful for confirmed players, so put the target at
  // the far end regardless of how the database orders participant ids.
  await rawSeed(
    t,
    "Only the last indexed favorite matches both chips",
    async (ctx) => {
      await ctx.db.patch("tournamentRegistrations", write.registrationId, {
        paymentStatus: undefined,
      });
      await ctx.db.patch("tournamentRegistrations", last.registration._id, {
        entryStatus: "confirmed",
        participationStatus: "active",
        awaitingReview: undefined,
        paymentStatus: "paid",
      });
    },
  );
  const narrowed = {
    ...favoriteSearch,
    filter: "awaiting_check_in" as const,
    payment: ["paid" as const],
  };
  const empty = await owner.query(roster.listRegistrationPage, narrowed);
  expect(empty.page).toEqual([]);
  expect(empty.isDone).toBe(false);
  const pagination = { ...paginationOpts, cursor: empty.continueCursor };
  for (const query of [narrowed, lastTag]) {
    const page = await owner.query(roster.listRegistrationPage, {
      ...query,
      paginationOpts: pagination,
    });
    expect(page.page.map((row) => row.registration._id)).toEqual([
      last.registration._id,
    ]);
  }
  const review = await owner.query(roster.listRegistrationPage, {
    ...favoriteSearch,
    filter: "awaiting_review",
  });
  expect(review.page.length).toBeGreaterThan(0);
  expect(review.page.every((row) => row.registration.awaitingReview)).toBe(
    true,
  );
});

test("an empty favorites window skips queue state and live round scans", async () => {
  const { owner, tournamentId, list, selected } = await setup();
  await owner.mutation(roster.setPlayerFavorite, change(selected));
  await owner.mutation(rounds.startTournament, { tournamentId });
  const queue = vi.spyOn(waitlist, "queueBusy");
  const round = vi.spyOn(matchResults, "registrationsConcededByDrop");
  try {
    const empty = await owner.query(roster.listRegistrationPage, {
      ...list,
      favorites: { search: "Absent" },
    });
    expect(empty.page).toEqual([]);
    expect(queue).not.toHaveBeenCalled();
    expect(round).not.toHaveBeenCalled();
    const hit = await owner.query(roster.listRegistrationPage, {
      ...list,
      favorites: {},
    });
    expect(hit.page).toHaveLength(1);
    expect(queue).toHaveBeenCalledOnce();
    expect(round).toHaveBeenCalledOnce();
  } finally {
    round.mockRestore();
    queue.mockRestore();
  }
});

test("the confirmed field lookup switches to bounded batches beyond 255 favorites", async () => {
  const { t, owner, tournamentId, selected } = await setup();
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  const expected = await rawSeed(
    t,
    "Exercise the large-field read without generating a full round or simulating hundreds of accounts",
    async (ctx) => {
      const { userId, organizationId } = (await ctx.db.get(
        "organizationMemberships",
        selected.favoriteMembershipId,
      ))!;
      const ids = [];
      for (let i = 2; i < 2048; i++) {
        const participantId = await ctx.db.insert("participants", {
          displayName: "Guest",
          updatedAt: i,
        });
        const registrationId = await ctx.db.insert("tournamentRegistrations", {
          tournamentId,
          participantId,
          entryStatus: "confirmed",
          participationStatus: "active",
          playerName: "Guest",
          organizerLabel: "Guest",
          tournamentStartDate: selected.registration.tournamentStartDate,
          createdAt: i,
          updatedAt: i,
          tiebreakRandom: i,
        });
        if (i % 7 === 0 || i === 2047) {
          ids.push(registrationId);
          await ctx.db.insert("organizerFavorites", {
            organizationId,
            userId,
            participantId,
          });
        }
      }
      return ids;
    },
  );
  expect(
    new Set(await owner.query(roster.roundFavorites, { roundId })),
  ).toEqual(new Set(expected));
});

test("ordered favorites preserve automatic ticket priority, promotions and the full standalone export", async () => {
  const { t, owner, tournament, selected } = await setup();
  const tournamentId = await owner.mutation(lifecycle.createRegistrationEvent, {
    organizationId: tournament.organizationId,
    name: "Roster",
    playerCapacity: 2,
    startDate: Date.now(),
  });
  const event = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    automaticWaitlist: true,
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const player = (n: number) => t.withIdentity(playerIdentity(n));
  for (const n of [3, 4, 5, 2, 1])
    await player(n).mutation(roster.registerSelf, event);
  await owner.mutation(roster.setPlayerFavorite, change(selected));
  const queue = { ...event, filter: "waitlisted" as const, paginationOpts };
  const { page } = await owner.query(roster.listRegistrationPage, queue);
  expect(page.map((row) => row.registration.waitlistTicket)).toEqual([1, 2, 3]);
  expect(page.map((row) => row.favorite)).toEqual([false, false, true]);
  await owner.mutation(roster.setPlayerFavorite, change(page[1]));
  const filtered = { ...queue, favorites: { search: "Play" } };
  const tickets = (await owner.query(roster.listRegistrationPage, filtered))
    .page;
  expect(tickets.map((row) => row.registration.waitlistTicket)).toEqual([2, 3]);
  expect(
    tickets.every((row) => row.approveEffect === null && !row.canSetFixedTable),
  ).toBe(true);
  const first = await owner.query(roster.listRegistrationPage, {
    ...filtered,
    paginationOpts: { cursor: null, numItems: 1 },
  });
  expect(first.page).toEqual([]);
  expect(first.isDone).toBe(false);
  const second = await owner.query(roster.listRegistrationPage, {
    ...filtered,
    paginationOpts: { cursor: first.continueCursor, numItems: 1 },
  });
  expect(second.page.map((row) => row.registration.waitlistTicket)).toEqual([
    2,
  ]);
  const entry = (n: number) => player(n).query(roster.getMyRegistration, event);
  await player(3).mutation(roster.cancelMyRegistration, {
    ...event,
    expectedRevision: (await entry(3))!.admissionRevision,
  });
  await t.mutation(internal.tournaments.registrations.advanceWaitlist, event);
  expect(await entry(5)).toMatchObject({ entryStatus: "confirmed" });
  expect(await entry(2)).toMatchObject({
    entryStatus: "waitlisted",
    waitlistTicket: 2,
  });
  const csv = () => owner.mutation(roster.exportRoster, event);
  const expected = 'Row,Display name\r\n1,"Player 4"\r\n2,"Player 5"\r\n';
  expect(await csv()).toBe(expected);
  const confirmed = await owner.query(roster.listRegistrationPage, {
    ...event,
    filter: "confirmed",
    paginationOpts,
  });
  await owner.mutation(roster.setPlayerFavorite, change(confirmed.page[0]));
  expect(await csv()).toBe(expected);
});

test("closed roster Claim never transfers a guest star, CSV answers or sharing", async () => {
  const { t, owner, tournament } = await setup();
  const tournamentId = await owner.mutation(lifecycle.createRegistrationEvent, {
    organizationId: tournament.organizationId,
    name: "Closed",
    playerCapacity: 4,
    startDate: Date.now(),
  });
  const event = { tournamentId };
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    registrationFields: {
      expected: null,
      next: { publisher: "required", eligibility: "required" },
    },
  });
  await owner.mutation(lifecycle.publishTournament, event);
  const { entrantImport, registrationFields } = api.tournaments;
  const file = {
    ...event,
    csv: "name,email,eligibility,publisher_id\r\nAlias,player9@example.test,yes,PRIVATE-9",
  };
  const { token } = await owner.query(entrantImport.preview, file);
  await owner.mutation(entrantImport.confirm, { ...file, token });
  const list = { ...event, paginationOpts };
  const guest = change(
    (await owner.query(roster.listRegistrationPage, list)).page[0],
  );
  await owner.mutation(roster.setPlayerFavorite, guest);
  const starred = async () =>
    (await owner.query(roster.listRegistrationPage, { ...list, favorites: {} }))
      .page;
  expect(await starred()).toHaveLength(1);
  expect(JSON.stringify(await starred())).not.toMatch(
    /PRIVATE-9|csvEmailKey|emailKey|publisherId|eligible"/,
  );
  await expect(
    owner.mutation(lifecycle.closeRegistration, { ...event, expectedCount: 0 }),
  ).rejects.toThrow("confirmed count changed");
  await owner.mutation(lifecycle.closeRegistration, {
    ...event,
    expectedCount: 1,
  });
  const registrationId = await t
    .withIdentity({ ...playerIdentity(9), emailVerified: true })
    .mutation(roster.registerSelf, { ...event, claimOnly: true });
  expect(registrationId).toBe(guest.registrationId);
  const { tournament: closed } = await owner.query(
    lifecycle.getTournamentSetup,
    event,
  );
  expect(closed.confirmedRegistrationCount).toBe(1);
  expect(await starred()).toEqual([]);
  await expect(owner.mutation(roster.setPlayerFavorite, guest)).rejects.toThrow(
    "roster or your access changed",
  );
  expect(
    await owner.query(registrationFields.shared, { registrationId }),
  ).toBeNull();
  expect(await owner.mutation(roster.exportRoster, event)).toBe(
    'Row,Display name\r\n1,"Player 9"\r\n',
  );
});

test("private stars leave held standings, release approval and complete printed rankings independent", async () => {
  const { t, owner, tournamentId, selected, tournament } = await setup();
  const event = { tournamentId };
  const { publicResults, player } = api.tournaments;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    ...event,
    reviewStandings: true,
  });
  const roundId = await owner.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);
  const preview = () => owner.query(rounds.previewStandings, { roundId });
  const print = () =>
    owner.query(rounds.getRoundPrint, {
      ...event,
      roundId,
      kind: "standings",
      requestKey: "local",
    });
  const csv = (expectedToken?: string) =>
    owner.query(rounds.getStandingsCsv, {
      ...event,
      roundId,
      scope: "round",
      requestKey: crypto.randomUUID(),
      expectedToken,
    });
  const before = (await preview())!;
  const paper = await print();
  expect(paper).toMatchObject({
    kind: "standings",
    rows: [{ rank: 1 }, { rank: 2 }],
  });
  await owner.mutation(roster.setPlayerFavorite, change(selected));
  expect(await owner.query(roster.roundFavorites, { roundId })).toEqual([
    selected.registration._id,
  ]);
  expect(await csv()).toBeNull();
  expect(await print()).toEqual(paper);
  expect(await preview()).toEqual(before);
  const entrant = t.withIdentity(playerIdentity(1));
  const code = { publicCode: tournament.publicCode };
  for (const viewer of [owner, entrant, t]) {
    expect(
      (await viewer.query(publicResults.getPublicStandings, code))?.standings,
    ).toBeNull();
  }
  expect(await entrant.query(player.getLatestStandings, event)).toBeNull();
  await owner.mutation(rounds.releaseStandings, {
    roundId,
    expectedToken: before.token,
  });
  const released = await t.query(publicResults.getPublicStandings, code);
  expect(released?.standings?.rows).toEqual(before.rows);
  const snapshot = (await csv())!;
  expect(snapshot.count).toBe(2);
  const file = await csv(snapshot.token);
  expect(file?.rows?.map((row) => row.rank)).toEqual([1, 2]);
  await owner.mutation(roster.setPlayerFavorite, change(selected, false));
  expect(await csv(snapshot.token)).toEqual(file);
  expect(JSON.stringify([paper, before, released, file])).not.toMatch(
    /favorite|participantId/i,
  );
  await owner.mutation(rounds.generateNextRound, event);
  await owner.mutation(rounds.rewindLatestRound, event);
  expect(await csv(snapshot.token)).toBeNull();
  expect(
    (await t.query(publicResults.getPublicStandings, code))?.standings,
  ).toBeNull();
});
