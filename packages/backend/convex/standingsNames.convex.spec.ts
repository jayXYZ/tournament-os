import { expect, test } from "vitest";
import { api } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  playOutCurrentRound,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const { eventStaff, lifecycle, player, publicResults, rounds } =
  api.tournaments;

test.each(["event", "registered"] as const)(
  "%s results redact display names even for staff and confirmed viewers",
  async (audience) => {
    const t = createConvexTest(true);
    const owner = t.withIdentity(organizerIdentity);
    const names = ["alias@club", "Mira @ Club", "@handle", "Fourth"];
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Audience check",
      playerCount: names.length,
      playerNames: names,
      autoPublishPairings: false,
    });
    const event = { tournamentId };
    const { tournament } = await owner.query(
      lifecycle.getTournamentSetup,
      event,
    );
    const page = { publicCode: tournament.publicCode };
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      standingsAudience: audience,
      pairingsAudience: audience,
    });
    const member = t.withIdentity(playerIdentity(10));
    await owner.mutation(api.organizations.inviteMember, {
      organizationId: tournament.organizationId,
      email: playerIdentity(10).email,
      role: "staff",
    });
    await member.mutation(api.users.upsertMe, {});
    const visitor = t.withIdentity(playerIdentity(11));
    await visitor.mutation(api.users.upsertMe, {});
    await owner.mutation(eventStaff.assign, {
      ...event,
      role: "judge",
      code: await visitor.mutation(eventStaff.issueCode, {}),
    });
    const {
      page: [{ link }],
    } = await visitor.query(eventStaff.mine, {
      paginationOpts: { cursor: null, numItems: 1 },
    });
    const entrant = t.withIdentity(playerIdentity(1));
    const first = await owner.mutation(rounds.startTournament, event);
    await playOutCurrentRound(t, tournamentId);
    const roundId = await owner.mutation(rounds.generateNextRound, event);
    const standings = { roundId: first };
    for (const staff of [owner, member]) {
      expect(
        (await staff.query(rounds.listRoundStandings, standings))
          .map((r) => r.playerName)
          .sort(),
      ).toEqual([...names].sort());
      expect(
        (await staff.query(rounds.listRoundPairings, { roundId }))
          .flatMap((r) => r.players.map((p) => p.playerName))
          .sort(),
      ).toEqual([...names].sort());
    }
    for (const viewer of [visitor, entrant, t]) {
      await expect(
        viewer.query(rounds.listRoundStandings, standings),
      ).rejects.toThrow();
      await expect(
        viewer.query(rounds.listRoundPairings, { roundId }),
      ).rejects.toThrow();
    }
    for (const viewer of [owner, member, visitor, t]) {
      await expect(
        viewer.query(player.getLatestStandings, event),
      ).rejects.toThrow();
    }
    expect((await visitor.query(eventStaff.board, { link }))?.round).toBeNull();
    for (const released of [false, true]) {
      if (released) await owner.mutation(rounds.publishPairings, { roundId });
      const registered = await entrant.query(player.getLatestStandings, event);
      expect(registered?.rows.filter((r) => r.isMe).map((r) => r.name)).toEqual(
        ["alias@club"],
      );
      expect(registered?.rows.map((r) => r.name).sort()).toEqual(
        [...names].sort(),
      );
      expect(JSON.stringify(registered)).not.toContain("@example.test");
      for (const viewer of [owner, member, visitor, entrant, t]) {
        const visible = await viewer.query(
          publicResults.getPublicStandings,
          page,
        );
        const matches = await viewer.query(publicResults.getPublicMatches, {
          ...page,
          roundId,
        });
        if (audience === "registered" && viewer !== entrant) {
          expect(visible).toBeNull();
          expect(matches).toBeNull();
          continue;
        }
        expect(visible?.standings?.rows.map((r) => r.name).sort()).toEqual([
          "@handle",
          "Fourth",
          null,
          null,
        ]);
        expect(matches?.round?.roundId).toBe(released ? roundId : first);
        expect(
          matches?.matches.flatMap((m) => m.players.map((p) => p.name)).sort(),
        ).toEqual(["@handle", "Fourth", null, null]);
        expect(JSON.stringify([matches, visible])).not.toMatch(
          /alias@club|Mira @ Club|@example.test|isMe|organizerLabel/,
        );
      }
    }
    const board = await visitor.query(eventStaff.board, { link });
    expect(
      board?.round?.tables
        .flatMap((row) => row.players.map((p) => p.name))
        .sort(),
    ).toEqual(["@handle", "Fourth", "Unnamed player", "Unnamed player"]);
  },
);

test.each([false, true])(
  "rename before rewind restores current standings and leaves pairing stamps intact (released %s)",
  async (released) => {
    const t = createConvexTest(true);
    const owner = t.withIdentity(organizerIdentity);
    const entrant = t.withIdentity(playerIdentity(3));
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Name rewind",
      playerCount: 4,
      autoPublishPairings: released,
      playerNames: ["Old", "old@club"],
    });
    const event = { tournamentId };
    const { tournament } = await owner.query(
      lifecycle.getTournamentSetup,
      event,
    );
    const page = { publicCode: tournament.publicCode };
    const first = await owner.mutation(rounds.startTournament, event);
    await playOutCurrentRound(t, tournamentId);
    const second = await owner.mutation(rounds.generateNextRound, event);
    await playOutCurrentRound(t, tournamentId);
    const third = await owner.mutation(rounds.generateNextRound, event);
    const changes = [
      [1, "new@club", null],
      [2, "New", "New"],
    ] as const;
    for (const [id, name] of changes)
      await t
        .withIdentity({ ...playerIdentity(id), name })
        .mutation(api.users.upsertMe, {});
    const staffNames = async (roundId: typeof first) =>
      (await owner.query(rounds.listRoundStandings, { roundId }))
        .map((r) => r.playerName)
        .sort();
    expect(await staffNames(first)).toEqual([
      "Old",
      "Player 3",
      "Player 4",
      "old@club",
    ]);
    const check = async (roundNumber: number, roundId: typeof first) => {
      const visible = (await t.query(publicResults.getPublicStandings, page))
        ?.standings;
      expect(visible?.roundNumber).toBe(roundNumber);
      expect(visible?.rows.map((r) => r.name).sort()).toEqual([
        "New",
        "Player 3",
        "Player 4",
        null,
      ]);
      const registered = await entrant.query(player.getLatestStandings, event);
      expect(registered?.roundNumber).toBe(roundNumber);
      const stored = ["New", "Player 3", "Player 4", "new@club"];
      expect(registered?.rows.map((r) => r.name).sort()).toEqual(stored);
      for (const [id, name, publicName] of changes) {
        const view = await t
          .withIdentity(playerIdentity(id))
          .query(player.getLatestStandings, event);
        const mine = view?.rows.find((row) => row.isMe);
        expect(mine?.name).toBe(name);
        expect(visible?.rows.find((row) => row.rank === mine?.rank)?.name).toBe(
          publicName,
        );
      }
      expect(await staffNames(roundId)).toEqual(stored);
      const sheet = await owner.query(rounds.getRoundPrint, {
        ...event,
        roundId,
        kind: "standings",
        requestKey: "preview",
      });
      if (sheet?.kind !== "standings") throw Error("Missing standings");
      expect(sheet.rows.map((r) => r.player.name).sort()).toEqual([
        "New",
        "Player 3",
        "Player 4",
        "Unnamed player",
      ]);
    };
    await check(2, second);
    expect(
      (
        await t.query(publicResults.getPublicMatches, {
          ...page,
          roundId: third,
        })
      )?.round?.roundId,
    ).toBe(released ? third : second);
    expect(await owner.mutation(rounds.rewindLatestRound, event)).toBe(second);
    await check(1, first);
    expect(await staffNames(second)).toEqual([]);
    for (const roundId of [first, second]) {
      const matches = await t.query(publicResults.getPublicMatches, {
        ...page,
        roundId,
      });
      expect(matches?.round?.roundId).toBe(roundId);
      expect(
        matches?.matches.flatMap((m) => m.players.map((p) => p.name)).sort(),
      ).toEqual(["Old", "Player 3", "Player 4", null]);
    }
    await owner.mutation(rounds.completeRound, { roundId: second });
    await check(2, second);
  },
);

test.each(["completed", "cancelled"])(
  "%s standings follow later sign-ins while event matches keep the paired name",
  async (ending) => {
    const t = createConvexTest(true);
    const owner = t.withIdentity(organizerIdentity);
    const { tournamentId } = await seedTournamentWithPlayers(t, {
      name: "Final record",
      playerCount: 2,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 1 }],
    });
    const event = { tournamentId };
    const { tournament } = await owner.query(
      lifecycle.getTournamentSetup,
      event,
    );
    const page = { publicCode: tournament.publicCode };
    await owner.mutation(rounds.startTournament, event);
    await playOutCurrentRound(t, tournamentId);
    if (ending === "completed")
      await owner.mutation(lifecycle.completeTournament, event);
    else await owner.mutation(lifecycle.cancelTournament, event);

    const entrant = t.withIdentity({ ...playerIdentity(1), name: "After" });
    await entrant.mutation(api.users.upsertMe, {});
    expect(
      (await entrant.query(player.getLatestStandings, event))?.rows.find(
        (r) => r.isMe,
      )?.name,
    ).toBe("After");
    expect(
      (await t.query(publicResults.getPublicStandings, page))?.standings?.rows
        .map((r) => r.name)
        .sort(),
    ).toEqual(["After", "Player 2"]);
    expect(
      (await t.query(publicResults.getPublicMatches, page))?.matches[0].players
        .map((p) => p.name)
        .sort(),
    ).toEqual(["Player 1", "Player 2"]);
  },
);

test("a claimed entry keeps its organizer name through account rename and rewind", async () => {
  const t = createConvexTest(true);
  const owner = t.withIdentity(organizerIdentity);
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Event alias",
    playerCount: 3,
  });
  const event = { tournamentId };
  const { tournament } = await owner.query(lifecycle.getTournamentSetup, event);
  const identity = { ...playerIdentity(4), emailVerified: true };
  const registrationId = await owner.mutation(
    api.tournaments.registrations.enrollPlayer,
    {
      ...event,
      email: identity.email,
    },
  );
  await owner.mutation(api.tournaments.registrations.continueAsGuest, {
    registrationId,
    displayName: "Desk alias",
  });
  await t.withIdentity(identity).mutation(api.users.upsertMe, {});
  await owner.mutation(rounds.startTournament, event);
  await playOutCurrentRound(t, tournamentId);
  await owner.mutation(rounds.generateNextRound, event);
  await playOutCurrentRound(t, tournamentId);
  await owner.mutation(rounds.generateNextRound, event);
  const entrant = t.withIdentity({ ...identity, name: "Changed account" });
  await entrant.mutation(api.users.upsertMe, {});
  expect((await entrant.query(api.users.me, {}))?.name).toBe("Changed account");
  await owner.mutation(rounds.rewindLatestRound, event);
  const registered = await entrant.query(player.getLatestStandings, event);
  expect(registered?.roundNumber).toBe(1);
  const mine = registered?.rows.find((row) => row.isMe);
  expect(mine?.name).toBe("Desk alias");
  const posted = await t.query(publicResults.getPublicStandings, {
    publicCode: tournament.publicCode,
  });
  expect(
    posted?.standings?.rows.find((row) => row.rank === mine?.rank)?.name,
  ).toBe("Desk alias");
});
