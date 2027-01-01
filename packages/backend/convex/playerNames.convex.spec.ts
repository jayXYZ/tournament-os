/// <reference types="vite/client" />

import { isEmailShaped } from "@paper-pairings/shared/player-name";
import { expect, test } from "vitest";
import type { FunctionArgs } from "convex/server";
import { api } from "./_generated/api";
import { USERNAME_TAKEN } from "./model/users";
import {
  labeledPairings,
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  rejection,
  seedTournamentWithPlayers,
  storeEmailName,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { rounds, publicResults, player, registrations, entrantImport } =
  api.tournaments;

type Names = FunctionArgs<typeof api.users.savePlayerNames>;
const names = (change: Partial<Names> = {}): Names => ({
  username: "Nightfall",
  firstName: "Jane",
  lastName: "Doe",
  listedAs: "username",
  ...change,
});

test("setup is due until the player chooses names, which later sign-ins keep", async () => {
  const t = createConvexTest();
  const viewer = t.withIdentity(playerIdentity(1));
  expect(await t.query(api.users.needsPlayerNames, {})).toBe(false);
  // Due before the account is filed, so the apps can wait to file it.
  expect(await viewer.query(api.users.needsPlayerNames, {})).toBe(true);
  await viewer.mutation(api.users.upsertMe, {});
  expect(await viewer.query(api.users.needsPlayerNames, {})).toBe(true);

  await viewer.mutation(api.users.savePlayerNames, names());
  expect(await viewer.query(api.users.needsPlayerNames, {})).toBe(false);
  await t
    .withIdentity({ ...playerIdentity(1), name: "Provider Name" })
    .mutation(api.users.upsertMe, {});
  expect(await viewer.query(api.users.me, {})).toMatchObject({
    name: "Nightfall",
    playerNames: names(),
  });

  await viewer.mutation(
    api.users.savePlayerNames,
    names({ listedAs: "realName" }),
  );
  expect((await viewer.query(api.users.me, {}))?.name).toBe("Jane Doe");
});

test.each(["before", "after"])(
  "a seat enrolled %s setup is claimed under the chosen name",
  async (enrolled) => {
    const t = createConvexTest(true);
    const identity = { ...playerIdentity(9), emailVerified: true };
    const viewer = t.withIdentity(identity);
    const setUp = () => viewer.mutation(api.users.savePlayerNames, names());
    if (enrolled === "after") await setUp();
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Claimed seat",
      playerCount: 1,
    });
    const registrationId = await t
      .withIdentity(organizerIdentity)
      .mutation(registrations.enrollPlayer, {
        tournamentId,
        email: identity.email,
      });
    if (enrolled === "before") await setUp();
    // The apps run the sign-in once setup is done.
    await viewer.mutation(api.users.upsertMe, {});
    const me = await viewer.query(api.users.me, {});
    const seat = await t.run(async (ctx) => {
      const row = (await ctx.db.get(
        "tournamentRegistrations",
        registrationId,
      ))!;
      return {
        ...row,
        holder: await ctx.db.get("participants", row.participantId),
      };
    });
    expect(seat).toMatchObject({
      playerName: "Nightfall",
      organizerLabel: "Jane Doe (Nightfall)",
      holder: { userId: me!._id },
    });
  },
);

test("setup files an account whose provider supplies no name", async () => {
  const t = createConvexTest();
  const { name: _name, ...identity } = playerIdentity(1);
  const viewer = t.withIdentity(identity);
  expect(await viewer.query(api.users.needsPlayerNames, {})).toBe(true);
  await viewer.mutation(api.users.savePlayerNames, names());
  expect((await viewer.query(api.users.me, {}))?.name).toBe("Nightfall");
  await viewer.mutation(api.users.upsertMe, {});
});

test("usernames are unique regardless of case and are freed by a change", async () => {
  const t = createConvexTest();
  const first = t.withIdentity(playerIdentity(1));
  const second = t.withIdentity(playerIdentity(2));
  await first.mutation(api.users.savePlayerNames, names());
  // Keeping or recapitalizing your own username is not a conflict.
  await first.mutation(
    api.users.savePlayerNames,
    names({ username: "NightFall" }),
  );
  expect(
    await rejection(
      second.mutation(
        api.users.savePlayerNames,
        names({ username: "nightfall" }),
      ),
    ),
  ).toMatchObject({ data: USERNAME_TAKEN });
  expect(await second.query(api.users.me, {})).toBeNull();

  await first.mutation(api.users.savePlayerNames, names({ username: "Dawn" }));
  await second.mutation(
    api.users.savePlayerNames,
    names({ username: "nightfall" }),
  );
});

test("the backend refuses invalid names and signed-out callers", async () => {
  const t = createConvexTest();
  await expect(t.mutation(api.users.savePlayerNames, names())).rejects.toThrow(
    "Not authenticated",
  );
  const viewer = t.withIdentity(playerIdentity(1));
  for (const change of [
    { username: "a@b.example" },
    { firstName: " " },
    { lastName: "jane@example.test" },
  ])
    await expect(
      viewer.mutation(api.users.savePlayerNames, names(change)),
    ).rejects.toThrow();
  expect(await viewer.query(api.users.me, {})).toBeNull();
});

test("pairings and standings show the listed name while organizers also see the real one", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const viewer = t.withIdentity(playerIdentity(1));
  const opponent = t.withIdentity(playerIdentity(2));
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Listed names",
    playerCount: 2,
  });
  await viewer.mutation(api.users.savePlayerNames, names());

  const roster = await owner.query(registrations.listRegistrationPage, {
    tournamentId,
    paginationOpts: { numItems: 10, cursor: null },
  });
  const label = "Jane Doe (Nightfall)";
  expect(roster.page.map((r) => r.playerName)).toContain(label);

  await owner.mutation(rounds.startTournament, { tournamentId });
  const round = (await owner.query(rounds.getCurrentRound, { tournamentId }))!;
  if (round.roundStatus === "upcoming" || !round.pairingsPublishedAt)
    await owner.mutation(rounds.publishPairings, { roundId: round._id });
  const match = await opponent.query(player.getMyCurrentMatch, {
    tournamentId,
  });
  expect(match).toMatchObject({ opponent: { name: "Nightfall" } });
  expect(JSON.stringify(match)).not.toContain("Jane");

  const me = (await viewer.query(api.users.me, {}))!;
  const profile = await t.query(api.users.getPublicPlayer, {
    publicCode: String(me.publicCode),
  });
  expect(profile?.name).toBe("Nightfall");
  expect(JSON.stringify(profile)).not.toContain("Jane");

  // The pairing itself carries the name other players see.
  const stored = await owner.query(rounds.listRoundPairings, {
    roundId: round._id,
  });
  expect(JSON.stringify(stored)).toContain("Nightfall");
  expect(JSON.stringify(stored)).not.toContain("Jane");
  await expect(
    opponent.query(rounds.listRoundPlayerLabels, { tournamentId }),
  ).rejects.toThrow("Unauthorized");
  const pairings = await labeledPairings(owner, tournamentId, round._id);
  const players = pairings[0].players;
  expect(players.map((p) => p.playerName)).toContain(label);
  const roundId = round._id;
  const matchId = pairings[0].match._id;
  const review = await owner.query(api.tournaments.adjudication.preview, {
    target: { matchId },
  });
  expect(review?.players.map((p) => p.name)).toContain(label);
  const check = await owner.query(api.tournaments.decklists.getTableDeckCheck, {
    matchId,
    roundId,
    tableNumber: pairings[0].match.tableNumber!,
    registrationIds: players.map((p) => p.playerId),
  });
  expect(check?.players.map((p) => p.playerName)).toContain(label);
  await expect(
    opponent.query(rounds.listRoundPairings, { roundId }),
  ).rejects.toThrow();
  const request = { tournamentId, roundId, requestKey: "names" };
  const paper = await owner.query(rounds.getRoundPrint, {
    ...request,
    kind: "pairings",
  });
  expect(JSON.stringify(paper)).toContain("Nightfall");
  expect(JSON.stringify(paper)).not.toContain("Jane");
  await owner.mutation(rounds.recordMatchResult, {
    matchId: pairings[0].match._id,
    playerOneRegistrationId: players[0].playerId,
    playerTwoRegistrationId: players[1].playerId,
    playerOneGameWins: 2,
    playerTwoGameWins: 0,
  });
  await owner.mutation(rounds.completeRound, { roundId: round._id });

  const audit = await t.run((ctx) =>
    ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .take(50),
  );
  const result = audit.find(
    (row) => row.event.type === "match_result_recorded",
  );
  expect(JSON.stringify(result?.event)).toContain(label);
  const managed = await owner.query(rounds.listRoundStandings, { roundId });
  expect(managed.map((r) => r.playerName)).toContain(label);
  const printed = await owner.query(rounds.getRoundPrint, {
    ...request,
    kind: "standings",
  });
  expect(JSON.stringify(printed)).toContain("Nightfall");
  expect(JSON.stringify(printed)).not.toContain("Jane");
  const csv = { ...request, scope: "round" as const };
  const preview = await owner.query(rounds.getStandingsCsv, csv);
  const download = await owner.query(rounds.getStandingsCsv, {
    ...csv,
    expectedToken: preview!.token,
  });
  expect(download?.rows?.map((r) => r.player)).toContain(label + " #1");
  const tournament = await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  );
  const standings = () =>
    t.query(publicResults.getPublicStandings, {
      publicCode: tournament!.publicCode,
    });
  const before = JSON.stringify(await standings());
  expect(before).toContain("Nightfall");
  expect(before).not.toContain("Jane");
  await viewer.mutation(
    api.users.savePlayerNames,
    names({ listedAs: "realName" }),
  );
  const updated = await labeledPairings(owner, tournamentId, roundId);
  expect(updated[0].players.map((p) => p.playerName)).toContain("Jane Doe");
  expect(
    await owner.query(rounds.getStandingsCsv, {
      ...csv,
      expectedToken: preview!.token,
    }),
  ).toBeNull();
  const after = JSON.stringify(await standings());
  expect(after).toContain("Jane Doe");
  expect(after).not.toContain("Nightfall");
});

test("CSV import recognizes the real name of an entrant listed by username", async () => {
  const t = createConvexTest(true);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Namesakes",
    playerCount: 2,
  });
  await t
    .withIdentity(playerIdentity(1))
    .mutation(api.users.savePlayerNames, names());
  const preview = await t
    .withIdentity(organizerIdentity)
    .query(entrantImport.preview, {
      tournamentId,
      csv: "name,email\nJane Doe,\nNightfall,\n",
    });
  expect(preview.rows.map((row) => row.status)).toEqual([
    "duplicate",
    "duplicate",
  ]);
});

test("a seat drawn before the Claim keeps the typed name for players while organizers see the account", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Meeting",
    playerCount: 1,
    phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic", playerMeeting: true }],
  });
  const identity = { ...playerIdentity(2), emailVerified: true };
  const viewer = t.withIdentity(identity);
  const registrationId = await owner.mutation(registrations.enrollPlayer, {
    tournamentId,
    email: identity.email,
  });
  await owner.mutation(registrations.continueAsGuest, {
    registrationId,
    displayName: "Desk alias",
  });
  const { phases } = await owner.query(rounds.getPairingsBoard, {
    tournamentId,
  });
  const phase = { phaseId: phases[0].phase._id };
  const meeting = api.tournaments.playerMeeting;
  await owner.mutation(meeting.startPlayerMeeting, phase);
  const seat = async () =>
    (await owner.query(meeting.listPlayerMeetingSeats, phase)).seats.find(
      (s) => s.registrationId === registrationId,
    );
  expect((await seat())?.playerName).toBe("Desk alias");
  await viewer.mutation(api.users.savePlayerNames, names());
  expect((await seat())?.playerName).toBe("Jane Doe (Nightfall)");
  await viewer.mutation(api.users.savePlayerNames, names({ lastName: "Roe" }));
  expect((await seat())?.playerName).toBe("Jane Roe (Nightfall)");
  const other = await t
    .withIdentity(playerIdentity(1))
    .query(player.getMyCurrentMatch, { tournamentId });
  expect(JSON.stringify(other)).toContain("Desk alias");
  expect(JSON.stringify(other)).not.toContain("Jane");
});

// Each completed event costs the re-stamp its own standings lookup.
test.each(["cancelled", "rejected", "completed"] as const)(
  "a long %s history leaves no live entry under the old name",
  async (history) => {
    const t = createConvexTest(true);
    const viewer = t.withIdentity(playerIdentity(1));
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      { name: "Long history", playerCount: 2 },
    );
    const [registrationId] = registrationIds;
    await t
      .withIdentity(organizerIdentity)
      .mutation(rounds.startTournament, { tournamentId });
    await playOutCurrentRound(t, tournamentId);
    await t.run(async (ctx) => {
      const { _id, _creationTime, ...entry } = (await ctx.db.get(
        "tournamentRegistrations",
        registrationId,
      ))!;
      const {
        _id: _t,
        _creationTime: _c,
        ...event
      } = (await ctx.db.get("tournaments", tournamentId))!;
      const past = await ctx.db.insert("tournaments", {
        ...event,
        publicCode: event.publicCode + "-past",
        lifecycle: "completed",
        registration: "closed",
      });
      const {
        _id: _s,
        _creationTime: _n,
        ...standing
      } = (await ctx.db
        .query("roundStandings")
        .withIndex("by_playerId", (q) => q.eq("playerId", registrationId))
        .first())!;
      for (let i = 1; i <= 1024; i++) {
        const playerId = await ctx.db.insert("tournamentRegistrations", {
          ...entry,
          tournamentId: past,
          tournamentStartDate: entry.tournamentStartDate - i,
          ...(history !== "completed" && {
            entryStatus: history,
            participationStatus: undefined,
          }),
        });
        await ctx.db.insert("roundStandings", { ...standing, playerId });
      }
    });
    await viewer.mutation(api.users.savePlayerNames, names());
    expect(
      await t.run((ctx) =>
        ctx.db.get("tournamentRegistrations", registrationId),
      ),
    ).toMatchObject({
      playerName: "Nightfall",
      organizerLabel: "Jane Doe (Nightfall)",
    });
  },
);

test("a late entry readmitted to an account keeps the player's own choice of name", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const identity = { ...playerIdentity(3), emailVerified: true };
  const viewer = t.withIdentity(identity);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Late",
    playerCount: 3,
  });
  await viewer.mutation(api.users.savePlayerNames, names());
  const mine = await viewer.query(registrations.getMyRegistration, {
    tournamentId,
  });
  await viewer.mutation(registrations.cancelMyRegistration, {
    tournamentId,
    expectedRevision: mine!.admissionRevision,
  });
  await owner.mutation(rounds.startTournament, { tournamentId });
  // The organizer sees the real name on the roster and may type it.
  const late = {
    tournamentId,
    player: { displayName: "Jane Doe", email: identity.email },
  };
  const label = "Jane Doe (Nightfall)";
  const expected = await owner.query(registrations.previewLateEntry, late);
  expect(expected).toMatchObject({
    reusedRegistrationId: mine!._id,
    accountName: label,
  });
  const admit = (preview: typeof expected) =>
    owner.mutation(registrations.admitLatePlayer, {
      ...late,
      reason: "Travel delay",
      expected: preview,
    });
  // A name changed since the review goes back to staff before anyone is seated.
  expect(
    await admit({ ...expected, accountName: "Jane Doe (Oldname)" }),
  ).toMatchObject({ kind: "changed", preview: { accountName: label } });
  expect(await admit(expected)).toMatchObject({ kind: "admitted" });
  const { entry, audit } = await t.run(async (ctx) => ({
    entry: await ctx.db.get("tournamentRegistrations", mine!._id),
    audit: await ctx.db
      .query("tournamentAuditEvents")
      .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
      .collect(),
  }));
  expect(entry).toMatchObject({
    playerName: "Nightfall",
    organizerLabel: label,
  });
  expect(
    JSON.stringify(
      audit.find((row) => row.event.type === "player_admitted_late"),
    ),
  ).toContain(label);
});

test("a late guest's typed name gives way to the account that claims the entry", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const identity = { ...playerIdentity(9), emailVerified: true };
  const viewer = t.withIdentity(identity);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Late guest",
    playerCount: 2,
  });
  // The email has an account, which the preview must not reveal.
  await viewer.mutation(api.users.savePlayerNames, names());
  await owner.mutation(rounds.startTournament, { tournamentId });
  const late = {
    tournamentId,
    player: { displayName: "Jane D", email: identity.email },
  };
  const expected = await owner.query(registrations.previewLateEntry, late);
  expect(expected.accountName).toBeUndefined();
  const admitted = await owner.mutation(registrations.admitLatePlayer, {
    ...late,
    reason: "Travel delay",
    expected,
  });
  if (admitted.kind !== "admitted") throw new Error("Preview changed");
  const entry = () =>
    t.run((ctx) =>
      ctx.db.get("tournamentRegistrations", admitted.registrationId),
    );
  expect(await entry()).toMatchObject({
    playerName: "Jane D",
    organizerLabel: "Jane D",
  });
  await viewer.mutation(api.users.upsertMe, {});
  expect(await entry()).toMatchObject({
    entryStatus: "confirmed",
    playerName: "Nightfall",
    organizerLabel: "Jane Doe (Nightfall)",
  });
});

test.each([
  ["Continue as guest", "before"],
  ["Continue as guest", "after"],
  ["CSV", "before"],
  ["CSV", "after"],
] as const)(
  "a name typed through %s gives way to an account that claims %s pairings are published",
  async (route, when) => {
    const t = createConvexTest(true);
    const owner = t.withIdentity(organizerIdentity);
    const identity = { ...playerIdentity(9), emailVerified: true };
    const viewer = t.withIdentity(identity);
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Typed names",
      playerCount: 1,
    });
    // The email has an account, which staff must not learn before the Claim.
    await viewer.mutation(api.users.savePlayerNames, names());
    const typed = [
      ["Jane D", identity.email],
      ["Sam T", "sam@example.test"],
    ];
    if (route === "CSV") {
      const file = {
        tournamentId,
        csv: ["name,email", ...typed.map((row) => row.join(","))].join("\n"),
      };
      const preview = await owner.query(entrantImport.preview, file);
      expect(JSON.stringify(preview)).not.toMatch(/Nightfall|Doe|account/);
      await owner.mutation(entrantImport.confirm, {
        ...file,
        token: preview.token,
      });
    } else
      for (const [displayName, email] of typed) {
        const registrationId = await owner.mutation(
          registrations.enrollPlayer,
          { tournamentId, email },
        );
        await owner.mutation(registrations.continueAsGuest, {
          registrationId,
          displayName,
        });
      }
    await owner.mutation(registrations.addGuest, {
      tournamentId,
      displayName: "Walk-in",
    });
    const roster = async () =>
      (
        await owner.query(registrations.listRegistrationPage, {
          tournamentId,
          paginationOpts: { numItems: 10, cursor: null },
        })
      ).page
        .map((row) => row.playerName)
        .sort();
    const listed = () =>
      t.run(async (ctx) =>
        (await ctx.db.query("tournamentRegistrations").collect())
          .map((row) => row.playerName)
          .sort(),
      );
    const others = ["Player 1", "Sam T", "Walk-in"];
    expect(await roster()).toEqual(["Jane D", ...others]);

    const claim = () => viewer.mutation(api.users.upsertMe, {});
    if (when === "before") await claim();
    await owner.mutation(rounds.startTournament, { tournamentId });
    const round = (await owner.query(rounds.getCurrentRound, {
      tournamentId,
    }))!;
    if (round.roundStatus === "upcoming" || !round.pairingsPublishedAt)
      await owner.mutation(rounds.publishPairings, { roundId: round._id });
    if (when === "after") await claim();

    expect(await listed()).toEqual(["Nightfall", ...others]);
    const label = "Jane Doe (Nightfall)";
    expect(await roster()).toEqual([label, ...others]);

    // Published pairings keep the name they went out with. Organizers see
    // the account on them either way.
    const { publicCode } = (await t.run((ctx) =>
      ctx.db.get("tournaments", tournamentId),
    ))!;
    const published = await t.query(publicResults.getPublicMatches, {
      publicCode,
    });
    expect(
      published?.matches
        .flatMap((match) => match.players.map((p) => p.name))
        .sort(),
    ).toEqual([when === "after" ? "Jane D" : "Nightfall", ...others]);
    const pairings = await labeledPairings(owner, tournamentId, round._id);
    expect(
      pairings.flatMap((row) => row.players.map((p) => p.playerName)).sort(),
    ).toEqual([label, ...others]);

    await playOutCurrentRound(t, tournamentId);
    const standings = await t.query(publicResults.getPublicStandings, {
      publicCode,
    });
    expect(standings?.standings?.rows.map((row) => row.name).sort()).toEqual([
      "Nightfall",
      ...others,
    ]);
    const naming = await t.run(async (ctx) =>
      (
        await ctx.db
          .query("tournamentAuditEvents")
          .withIndex("by_tournamentId", (q) =>
            q.eq("tournamentId", tournamentId),
          )
          .collect()
      ).filter((row) => row.event.type === "player_named"),
    );
    expect(JSON.stringify(naming)).toContain("Jane D");
    expect(JSON.stringify(naming)).not.toMatch(/Nightfall|Doe/);
  },
);

test("private CSVs withhold an address stored as a name until the Claim replaces it", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Aliases",
    playerCount: 0,
  });
  for (const [n, displayName] of [
    [1, "@night"],
    [2, "desk@example.test"],
  ] as const) {
    const registrationId = await owner.mutation(registrations.enrollPlayer, {
      tournamentId,
      email: playerIdentity(n).email,
    });
    if (isEmailShaped(displayName))
      await storeEmailName(t, registrationId, displayName);
    else
      await owner.mutation(registrations.continueAsGuest, {
        registrationId,
        displayName,
      });
  }
  await owner.mutation(rounds.startTournament, { tournamentId });
  const round = (await owner.query(rounds.getCurrentRound, { tournamentId }))!;
  await playOutCurrentRound(t, tournamentId);
  const csv = {
    tournamentId,
    roundId: round._id,
    requestKey: "aliases",
    scope: "round" as const,
  };
  const players = async () => {
    const preview = await owner.query(rounds.getStandingsCsv, csv);
    const sheet = await owner.query(rounds.getStandingsCsv, {
      ...csv,
      expectedToken: preview!.token,
    });
    return sheet?.rows?.map((row) => row.player).sort();
  };
  const claim = async () => {
    for (const [n, lastName] of [
      [1, "Doe"],
      [2, "Roe"],
    ] as const)
      await t
        .withIdentity({ ...playerIdentity(n), emailVerified: true })
        .mutation(
          api.users.savePlayerNames,
          names({ username: `night-${n}`, lastName }),
        );
  };
  expect(await players()).toEqual(["@night #1", "Unnamed player #2"]);
  const roster = () =>
    owner.mutation(registrations.exportRoster, { tournamentId });
  const asRosterEvent = (rosterEvent: boolean) =>
    t.run((ctx) =>
      ctx.db.patch("tournaments", tournamentId, {
        format: rosterEvent ? "registration only" : "standard",
        lifecycle: rosterEvent ? "completed" : "in_progress",
      }),
    );
  await asRosterEvent(true);
  expect(await roster()).toBe(
    'Row,Display name\r\n1,"\'@night"\r\n2,"Name withheld"\r\n',
  );
  await asRosterEvent(false);
  await claim();
  expect(await players()).toEqual([
    "Jane Doe (night-1) #1",
    "Jane Roe (night-2) #2",
  ]);
  await asRosterEvent(true);
  expect(await roster()).toBe(
    'Row,Display name\r\n1,"Jane Doe (night-1)"\r\n2,"Jane Roe (night-2)"\r\n',
  );
});

test.each(["restored", "re-enrolled", "approved"] as const)(
  "a cancelled entry a rename did not reach is %s under the current name",
  async (path) => {
    const t = createConvexTest(true);
    const owner = t.withIdentity(organizerIdentity);
    const identity = { ...playerIdentity(1), emailVerified: true };
    const viewer = t.withIdentity(identity);
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      { name: "Restored", playerCount: 2 },
    );
    const [registrationId] = registrationIds;
    const entry = () =>
      t.run((ctx) => ctx.db.get("tournamentRegistrations", registrationId));
    await viewer.mutation(
      api.users.savePlayerNames,
      names({ listedAs: "realName" }),
    );
    await viewer.mutation(registrations.cancelMyRegistration, {
      tournamentId,
      expectedRevision: (await entry())!.admissionRevision,
    });
    const { playerName, organizerLabel, accountRealName } = (await entry())!;
    expect(playerName).toBe("Jane Doe");
    await viewer.mutation(api.users.savePlayerNames, names());
    // As a rename leaves it when newer entries use up its bound.
    await t.run((ctx) =>
      ctx.db.patch("tournamentRegistrations", registrationId, {
        playerName,
        organizerLabel,
        accountRealName,
      }),
    );
    if (path === "approved") {
      await owner.mutation(registrations.rejectRegistration, {
        registrationId,
      });
      await owner.mutation(registrations.approveRegistration, {
        registrationId,
      });
    } else
      await (path === "restored"
        ? owner.mutation(registrations.reinstateRegistration, {
            registrationId,
          })
        : owner.mutation(registrations.enrollPlayer, {
            tournamentId,
            email: identity.email,
          }));
    const label = "Jane Doe (Nightfall)";
    expect(await entry()).toMatchObject({
      entryStatus: "confirmed",
      playerName: "Nightfall",
      organizerLabel: label,
    });
    const audit = await t.run((ctx) =>
      ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .order("desc")
        .first(),
    );
    expect(JSON.stringify(audit?.event)).toContain(label);
  },
);
