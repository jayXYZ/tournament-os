import { expect, test } from "vitest";

import { api } from "./_generated/api";
import {
  approveOrganization,
  organizerDrop,
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedOrganizer,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const {
  organizations,
  tournaments: { lifecycle, rounds, registrations, decklists },
} = api;
const draft = {
  name: "Cup",
  startDate: Date.UTC(2030, 0, 1),
  playerCapacity: 16,
  format: "modern" as const,
};

test.each(["owner", "admin", "staff"] as const)(
  "%s runs existing, private and child tournaments without assignments",
  async (role) => {
    const t = createConvexTest();
    const { tournamentId, registrationIds } = await seedTournamentWithPlayers(
      t,
      {
        name: "First",
        playerCount: 2,
        autoPublishPairings: false,
        phases: [
          { phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 2 },
        ],
      },
    );
    const owner = t.withIdentity(organizerIdentity);
    const [
      {
        organization: { _id: organizationId },
      },
    ] = await owner.query(organizations.listMine, {});
    const second = await owner.mutation(lifecycle.createTournament, {
      ...draft,
      organizationId,
    });
    const identity = role === "owner" ? organizerIdentity : playerIdentity(10);
    const member = t.withIdentity(identity);
    if (role !== "owner") {
      await owner.mutation(organizations.inviteMember, {
        organizationId,
        email: identity.email,
        role,
      });
      await member.mutation(api.users.upsertMe, {});
    }
    const { membership } = await member.query(organizations.getById, {
      organizationId,
    });
    expect(membership.role).toBe(role);
    await member.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: second,
      name: "Revised",
    });
    await member.mutation(lifecycle.deleteTournament, { tournamentId: second });
    expect(await t.run((ctx) => ctx.db.get("tournaments", second))).toBeNull();

    const privateId = await owner.mutation(lifecycle.createTournament, {
      ...draft,
      organizationId,
    });
    await owner.mutation(lifecycle.updateTournamentVisibility, {
      tournamentId: privateId,
      visibility: "private",
    });
    await member.mutation(lifecycle.publishTournament, {
      tournamentId: privateId,
    });
    const { tournament } = await member.query(lifecycle.getTournamentSetup, {
      tournamentId: privateId,
    });
    expect(tournament.visibility).toBe("private");
    expect(
      await member.query(lifecycle.getManagedTournament, {
        publicCode: tournament.publicCode,
      }),
    ).toMatchObject({ tournament: { _id: privateId } });
    await member.mutation(lifecycle.cancelTournament, {
      tournamentId: privateId,
    });
    const conventionId = await member.mutation(
      api.conventions.lifecycle.createConvention,
      {
        organizationId,
        name: "Festival",
        playerCapacity: 100,
        startDate: draft.startDate,
        endDate: draft.startDate + 86400000,
      },
    );
    const child = await member.mutation(
      api.conventions.events.createTournamentForConvention,
      {
        ...draft,
        conventionId,
        phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
      },
    );
    await member.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: child,
      name: "Side Cup",
    });
    expect(
      await member.query(lifecycle.getTournamentSetup, { tournamentId: child }),
    ).toMatchObject({ tournament: { conventionId, name: "Side Cup" } });

    await member.mutation(api.conventions.lifecycle.cancelConvention, {
      conventionId,
    });
    await member.mutation(api.conventions.lifecycle.deleteConvention, {
      conventionId,
    });
    expect(
      await t.run((ctx) => ctx.db.get("conventions", conventionId)),
    ).toBeNull();
    expect(
      await t.run((ctx) => ctx.db.get("tournaments", child)),
    ).toMatchObject({
      name: "Side Cup",
    });

    await member.mutation(lifecycle.updateTournamentSetup, {
      tournamentId: child,
      registrationRequiresApproval: true,
    });
    await member.mutation(lifecycle.publishTournament, { tournamentId: child });
    const applicant = await t
      .withIdentity(playerIdentity(3))
      .mutation(registrations.registerSelf, { tournamentId: child });
    await member.mutation(registrations.waitlistRegistration, {
      registrationId: applicant,
    });
    await member.mutation(registrations.approveRegistration, {
      registrationId: applicant,
    });

    // Resolve an absence and restore the seat before play.
    const seat = { registrationId: registrationIds[1] };
    await organizerDrop(member, seat.registrationId);
    await member.mutation(registrations.reinstateRegistration, seat);
    await member.mutation(lifecycle.updateTournamentSetup, {
      tournamentId,
      decklistRequired: true,
    });
    await t
      .withIdentity(playerIdentity(1))
      .mutation(decklists.submitMyDecklist, {
        tournamentId,
        maindeck: [{ name: "Island", quantity: 60 }],
        sideboard: [],
        expectedRevision: 0,
      });
    const roundId = await member.mutation(rounds.startTournament, {
      tournamentId,
    });
    await member.mutation(decklists.correctDecklist, {
      registrationId: registrationIds[0],
      reason: "Wrong land",
      maindeck: [{ name: "Forest", quantity: 60 }],
      sideboard: [],
      expectedRevision: 1,
    });
    // The organizer's print data is available before publication.
    expect(
      (await member.query(rounds.getCurrentRound, { tournamentId }))
        ?.pairingsPublishedAt,
    ).toBeUndefined();
    const [{ match, players }] = await member.query(rounds.listRoundPairings, {
      roundId,
    });
    await member.mutation(rounds.publishPairings, { roundId });
    await member.mutation(api.tournaments.timer.setMatchTimeExtension, {
      matchId: match._id,
      minutes: 5,
      reason: "Judge call",
    });
    await member.mutation(rounds.recordMatchResult, {
      matchId: match._id,
      playerOneRegistrationId: players[0].playerId,
      playerTwoRegistrationId: players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    });
    await member.mutation(rounds.completeRound, { roundId });
    await member.mutation(rounds.generateNextRound, { tournamentId });
    await member.mutation(rounds.rewindLatestRound, { tournamentId });
    expect(
      await member.query(rounds.getCurrentRound, { tournamentId }),
    ).toMatchObject({ _id: roundId });
    await member.mutation(rounds.completeRound, { roundId });
    const finalRound = await member.mutation(rounds.generateNextRound, {
      tournamentId,
    });
    const [final] = await member.query(rounds.listRoundPairings, {
      roundId: finalRound,
    });
    await member.mutation(rounds.recordMatchResult, {
      matchId: final.match._id,
      playerOneRegistrationId: final.players[0].playerId,
      playerTwoRegistrationId: final.players[1].playerId,
      playerOneGameWins: 2,
      playerTwoGameWins: 0,
    });
    await member.mutation(rounds.completeRound, { roundId: finalRound });
    await member.mutation(lifecycle.completeTournament, { tournamentId });
    const audit = await t.run((ctx) =>
      ctx.db
        .query("tournamentAuditEvents")
        .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
        .take(64),
    );
    for (const type of [
      "match_result_recorded",
      "round_rewound",
      "match_time_extension_changed",
      "tournament_completed",
    ]) {
      expect(audit).toContainEqual(
        expect.objectContaining({
          actorUserId: membership.userId,
          event: expect.objectContaining({ type }),
        }),
      );
    }
  },
);

test("management follows the organization, including invitation reads and revocation", async () => {
  const t = createConvexTest();
  const owner = t.withIdentity(organizerIdentity);
  const member = t.withIdentity(playerIdentity(1));
  const a = await owner.mutation(organizations.createOrganizerOrganization, {
    name: "Org A",
  });
  const b = await owner.mutation(organizations.createOrganizerOrganization, {
    name: "Org B",
  });
  for (const { organizationId } of [a, b])
    await approveOrganization(t, organizationId);
  expect((await owner.query(organizations.getById, a)).membership.role).toBe(
    "owner",
  );
  await owner.mutation(organizations.inviteMember, {
    ...a,
    email: playerIdentity(1).email,
    role: "admin",
  });
  await owner.mutation(organizations.inviteMember, {
    ...b,
    email: playerIdentity(1).email,
    role: "staff",
  });
  await member.mutation(api.users.upsertMe, {});
  await member.mutation(organizations.updateProfile, { ...a, name: "New A" });
  expect(
    (await owner.query(organizations.getById, a)).organization,
  ).toMatchObject({ name: "Org A", pendingName: "New A" });
  const paginationOpts = { numItems: 1, cursor: null };
  for (const role of ["admin", "staff"] as const) {
    const invite = { email: playerIdentity(2).email, role };
    const pending = await member.mutation(organizations.inviteMember, {
      ...a,
      ...invite,
    });
    expect(
      (
        await member.query(organizations.listInvitations, {
          ...a,
          paginationOpts,
        })
      ).page,
    ).toContainEqual(
      expect.objectContaining({
        _id: pending.invitationId,
        status: "pending",
        role,
      }),
    );
    await member.mutation(organizations.revokeInvitation, pending);
    const other = await owner.mutation(organizations.inviteMember, {
      ...b,
      ...invite,
    });
    await expect(
      member.mutation(organizations.revokeInvitation, other),
    ).rejects.toThrow("Unauthorized");
    await expect(
      member.mutation(organizations.inviteMember, { ...b, ...invite }),
    ).rejects.toThrow("Unauthorized");
    await owner.mutation(organizations.revokeInvitation, other);
  }
  await expect(
    member.mutation(organizations.inviteMember, {
      ...a,
      email: playerIdentity(3).email,
      // @ts-expect-error A direct caller can send a role outside the client type.
      role: "owner",
    }),
  ).rejects.toThrow();
  await expect(
    member.query(organizations.listInvitations, { ...b, paginationOpts }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    member.query(organizations.listMembers, { ...b, paginationOpts }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    member.mutation(organizations.generateProfileImageUploadUrl, b),
  ).rejects.toThrow("Unauthorized");
  await expect(
    member.mutation(organizations.updateProfile, { ...b, name: "New B" }),
  ).rejects.toThrow("Unauthorized");
  const tournamentId = await owner.mutation(lifecycle.createTournament, {
    ...draft,
    ...b,
  });
  await member.mutation(lifecycle.updateTournamentSetup, {
    tournamentId,
    name: "Staff event",
  });
  await expect(
    member.query(api.payments.payouts.getTournamentPayout, { tournamentId }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    member.action(api.payments.payouts.retryPayout, { tournamentId }),
  ).rejects.toThrow("Unauthorized");
  const conventionId = await member.mutation(
    api.conventions.lifecycle.createConvention,
    {
      ...b,
      name: "Org B",
      playerCapacity: 50,
      startDate: draft.startDate,
      endDate: draft.startDate + 86400000,
    },
  );
  await expect(
    member.query(api.payments.payouts.getConventionPayout, { conventionId }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    member.action(api.payments.payouts.retryPayout, { conventionId }),
  ).rejects.toThrow("Unauthorized");
});

test("inactive, pending and unrelated users cannot reuse organizer links or open forms, but retain player access", async () => {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Open",
    playerCount: 2,
  });
  const owner = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const {
    tournament: { publicCode, organizationId },
  } = await owner.query(lifecycle.getTournamentSetup, { tournamentId });
  const roundId = await owner.mutation(rounds.startTournament, {
    tournamentId,
  });
  const [{ match }] = await owner.query(rounds.listRoundPairings, { roundId });
  const denied = async () => {
    expect(
      await player.query(lifecycle.getManagedTournament, { publicCode }),
    ).toBeNull();
    await expect(
      player.query(lifecycle.getTournamentSetup, { tournamentId }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      player.mutation(lifecycle.cancelTournament, { tournamentId }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      player.query(rounds.listRoundPairings, { roundId }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      player.mutation(rounds.breakPairing, { matchId: match._id }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      player.mutation(registrations.dropRegistration, {
        expectedDropToken: "invalid",
        registrationId: registrationIds[1],
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      player.mutation(organizations.updateProfile, {
        organizationId,
        name: "Stale",
      }),
    ).rejects.toThrow("Unauthorized");
  };
  await denied();
  await owner.mutation(organizations.inviteMember, {
    organizationId,
    email: playerIdentity(1).email,
    role: "admin",
  });
  await denied();
  await t
    .withIdentity({ ...playerIdentity(1), emailVerified: false })
    .mutation(api.users.upsertMe, {});
  await denied();
  await player.mutation(api.users.upsertMe, {});
  const { membership } = await player.query(organizations.getById, {
    organizationId,
  });
  expect(
    await player.query(lifecycle.getManagedTournament, { publicCode }),
  ).toBeTruthy();
  const other = await owner.mutation(
    organizations.createOrganizerOrganization,
    { name: "Other" },
  );
  const swapped = await owner.mutation(lifecycle.createTournament, {
    ...other,
    ...draft,
  });
  await expect(
    player.mutation(lifecycle.deleteTournament, { tournamentId: swapped }),
  ).rejects.toThrow("Unauthorized");
  for (const status of ["inactive", "pending"] as const) {
    await rawSeed(t, "No membership status mutation exists", (ctx) =>
      ctx.db.patch("organizationMemberships", membership._id, { status }),
    );
    await denied();
    expect(await player.query(organizations.listMine, {})).toEqual([]);
  }
  expect(
    await player.query(registrations.getMyRegistration, { tournamentId }),
  ).toMatchObject({ entryStatus: "confirmed" });
  expect(
    await player.query(lifecycle.getPublicTournament, { publicCode }),
  ).toBeTruthy();
});

test("Staff see ordinary activity without recovery details and keep only their badge access on removal", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const member = t.withIdentity(playerIdentity(1));
  const { conventions } = api;
  const conventionId = await owner.mutation(
    conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Festival",
      startDate: draft.startDate,
      endDate: draft.startDate + 86_400_000,
      playerCapacity: 100,
    },
  );
  await owner.mutation(conventions.lifecycle.publishConvention, {
    conventionId,
  });
  const [ticket] = await owner.query(
    conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  const badge = await member.mutation(
    conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId: ticket._id },
  );
  await owner.mutation(conventions.lifecycle.updateConventionVisibility, {
    conventionId,
    visibility: "private",
  });
  const tournamentId = await owner.mutation(
    conventions.events.createTournamentForConvention,
    {
      ...draft,
      conventionId,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  const { publicCode } = await t.run(
    async (ctx) => (await ctx.db.get("conventions", conventionId))!,
  );
  const childCode = await t.run(
    async (ctx) => (await ctx.db.get("tournaments", tournamentId))!.publicCode,
  );
  await owner.mutation(organizations.inviteMember, {
    organizationId,
    role: "staff",
    email: playerIdentity(1).email,
  });
  await member.mutation(api.users.upsertMe, {});
  const { membership } = await member.query(organizations.getById, {
    organizationId,
  });
  expect(
    await member.query(conventions.lifecycle.getManagedConvention, {
      publicCode,
    }),
  ).toBeTruthy();
  expect(
    await member.query(lifecycle.getManagedTournament, {
      publicCode: childCode,
    }),
  ).toBeTruthy();

  await rawSeed(
    t,
    "Simulate payment provider audit outcomes without external calls",
    async (ctx) => {
      const actor = { actorRole: "system" as const, actorName: null };
      await ctx.db.insert("conventionAuditEvents", {
        ...actor,
        conventionId,
        event: {
          type: "refund_stalled",
          player: { registrationId: badge, playerName: "Badge holder" },
          amountCents: 2250,
        },
      });
      await ctx.db.insert("tournamentAuditEvents", {
        ...actor,
        tournamentId,
        event: { type: "payout_sent", netCents: 9000 },
      });
    },
  );
  const paginationOpts = { cursor: null, numItems: 10 };
  const activity = async (viewer: typeof member) => ({
    convention: (
      await viewer.query(conventions.auditLog.listAuditEvents, {
        conventionId,
        paginationOpts,
      })
    ).page.map((row) => row.event),
    tournament: (
      await viewer.query(api.tournaments.auditLog.listAuditEvents, {
        tournamentId,
        paginationOpts,
      })
    ).page.map((row) => row.event),
    recent: (
      await viewer.query(api.tournaments.auditLog.listRecentAuditEvents, {
        tournamentId,
      })
    ).map((row) => row.event),
  });
  const staff = await activity(member);
  expect(staff.recent).toEqual(staff.tournament.slice(0, 6));
  expect(staff.convention[0]).toEqual({ type: "payment_activity" });
  expect(staff.tournament[0]).toEqual({ type: "payment_activity" });
  expect(staff.convention).toContainEqual(
    expect.objectContaining({ type: "badge_registered" }),
  );
  const full = await activity(owner);
  expect(full.recent).toEqual(full.tournament.slice(0, 6));
  expect(full.convention[0]).toMatchObject({
    type: "refund_stalled",
    amountCents: 2250,
  });
  expect(full.tournament[0]).toEqual({ type: "payout_sent", netCents: 9000 });
  await rawSeed(t, "No membership removal mutation exists", (ctx) =>
    ctx.db.patch("organizationMemberships", membership._id, {
      status: "inactive",
    }),
  );
  expect(
    await member.query(conventions.lifecycle.getManagedConvention, {
      publicCode,
    }),
  ).toBeNull();
  expect(
    await member.query(lifecycle.getManagedTournament, {
      publicCode: childCode,
    }),
  ).toBeNull();
  await expect(
    member.mutation(conventions.lifecycle.cancelConvention, { conventionId }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    member.mutation(lifecycle.deleteTournament, { tournamentId }),
  ).rejects.toThrow("Unauthorized");
  expect(
    await member.query(conventions.registrations.getMyBadge, { conventionId }),
  ).toMatchObject({ _id: badge });
  expect(
    await member.query(conventions.lifecycle.getPublicConvention, {
      publicCode,
    }),
  ).toBeTruthy();
});
