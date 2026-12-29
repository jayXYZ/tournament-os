/// <reference types="vite/client" />
import { expect, test } from "vitest";

import { api } from "./_generated/api";
import { UserError } from "./model/errors";
import {
  organizerIdentity,
  playerIdentity,
  rejection,
  seedOrganizer,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

test("archive refusal leaves registration open and the tournament manageable until closure", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedTournamentWithPlayers(t, {
    name: "Open Cup",
    playerCount: 2,
  });
  const owner = t.withIdentity(organizerIdentity);
  const [workspace] = await owner.query(api.organizations.listMine, {});
  const organizationId = workspace.organization._id;
  const archive = () =>
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    });
  const error = await rejection(archive());
  expect(error).toBeInstanceOf(UserError);
  expect(error).toMatchObject({
    data: expect.stringContaining("Finish or cancel the tournament “Open Cup”"),
  });
  expect(await owner.query(api.organizations.listMine, {})).toEqual([
    workspace,
  ]);
  expect(
    await owner.query(api.organizations.getById, { organizationId }),
  ).toEqual(workspace);

  const third = t.withIdentity(playerIdentity(3));
  await third.mutation(api.tournaments.registrations.registerSelf, {
    tournamentId,
  });
  expect(
    await third.query(api.tournaments.registrations.getMyRegistration, {
      tournamentId,
    }),
  ).toMatchObject({ entryStatus: "confirmed" });
  expect(
    await owner.query(api.tournaments.lifecycle.getTournamentSetup, {
      tournamentId,
    }),
  ).toMatchObject({ tournament: { confirmedRegistrationCount: 3 } });
  await owner.mutation(api.tournaments.rounds.startTournament, {
    tournamentId,
  });
  await expect(archive()).rejects.toThrow("Finish or cancel the tournament");
  await owner.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  await archive();
  expect(await owner.query(api.organizations.listMine, {})).toEqual([]);
  await expect(
    owner.query(api.organizations.getById, { organizationId }),
  ).rejects.toThrow("Organization not found");
  await expect(
    t
      .withIdentity(playerIdentity(4))
      .mutation(api.tournaments.registrations.registerSelf, { tournamentId }),
  ).rejects.toThrow("not open for registration");
  expect(
    await third.query(api.tournaments.registrations.getMyRegistration, {
      tournamentId,
    }),
  ).toMatchObject({ entryStatus: "confirmed" });
});

test("a rejected archive keeps review and waitlist decisions available until registration ends", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await owner.mutation(
    api.tournaments.lifecycle.createTournament,
    {
      organizationId,
      name: "Approval Cup",
      startDate: Date.now(),
      playerCapacity: 8,
      format: "modern",
    },
  );
  await owner.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    registrationRequiresApproval: true,
  });
  await owner.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  const player = t.withIdentity(playerIdentity(1));
  const registrationId = await player.mutation(
    api.tournaments.registrations.registerSelf,
    { tournamentId },
  );
  const archive = () =>
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    });
  await expect(archive()).rejects.toThrow("Approval Cup");
  expect(
    await owner.query(api.tournaments.registrations.getPendingReviewCount, {
      tournamentId,
    }),
  ).toMatchObject({ count: 1 });
  await owner.mutation(api.tournaments.registrations.waitlistRegistration, {
    registrationId,
  });
  await expect(archive()).rejects.toThrow("Approval Cup");
  await owner.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId,
  });
  expect(
    await player.query(api.tournaments.registrations.getMyRegistration, {
      tournamentId,
    }),
  ).toMatchObject({ entryStatus: "confirmed" });
  await t
    .withIdentity(playerIdentity(2))
    .mutation(api.tournaments.registrations.registerSelf, { tournamentId });
  await owner.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  // The second application is now historical. No decision remains available.
  expect(
    await owner.query(api.tournaments.registrations.getPendingReviewCount, {
      tournamentId,
    }),
  ).toMatchObject({ count: 0 });
  await archive();
});

test("conventions and their children close independently, and stale clients cannot create new events after archive", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const archive = () =>
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "Test Org",
    });
  const startDate = Date.now();
  const createConvention = () =>
    owner.mutation(api.conventions.lifecycle.createConvention, {
      organizationId,
      name: "Winter Gathering",
      startDate,
      endDate: startDate + 86_400_000,
      playerCapacity: 100,
    });
  const conventionId = await createConvention();
  await expect(archive()).rejects.toThrow("Finish or cancel the convention");
  await owner.mutation(api.conventions.lifecycle.publishConvention, {
    conventionId,
  });
  await expect(archive()).rejects.toThrow("Winter Gathering");
  const tournamentId = await owner.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name: "Side Cup",
      startDate,
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await owner.mutation(api.conventions.lifecycle.completeConvention, {
    conventionId,
  });
  await expect(archive()).rejects.toThrow("Side Cup");
  await owner.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  await expect(archive()).rejects.toThrow("Side Cup");
  await owner.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  await archive();
  await expect(createConvention()).rejects.toThrow("Organization not found");
  await expect(
    owner.mutation(api.tournaments.testing.createTestTournament, {
      organizationId,
    }),
  ).rejects.toThrow("Organization not found");
});

test("archive checks membership and typed confirmation before revealing blockers and stays scoped to one organization", async () => {
  const t = createConvexTest();
  await seedTournamentWithPlayers(t, { name: "Other Cup", playerCount: 1 });
  const owner = t.withIdentity(organizerIdentity);
  const [workspace] = await owner.query(api.organizations.listMine, {});
  const organizationId = workspace.organization._id;
  await expect(
    t
      .withIdentity(playerIdentity(1))
      .mutation(api.organizations.archiveOrganization, {
        organizationId,
        confirmationName: "Test Org",
      }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    owner.mutation(api.organizations.archiveOrganization, {
      organizationId,
      confirmationName: "wrong",
    }),
  ).rejects.toThrow("Type the organization name");
  const other = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Empty" },
  );
  await owner.mutation(api.organizations.archiveOrganization, {
    ...other,
    confirmationName: " Empty ",
  });
  expect(await owner.query(api.organizations.listMine, {})).toEqual([
    workspace,
  ]);
});

test("only owners can see the blocker and archive after closing a draft", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const staff = t.withIdentity(playerIdentity(1));
  const admin = t.withIdentity(playerIdentity(2));
  for (const [n, role] of [
    [1, "staff"],
    [2, "admin"],
  ] as const) {
    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email: playerIdentity(n).email,
      role,
    });
    await t.withIdentity(playerIdentity(n)).mutation(api.users.upsertMe, {});
  }
  const tournamentId = await owner.mutation(
    api.tournaments.lifecycle.createTournament,
    {
      organizationId,
      name: "Draft Cup",
      startDate: Date.now(),
      playerCapacity: 8,
      format: "modern",
    },
  );
  const args = { organizationId, confirmationName: "Test Org" };
  await expect(
    staff.query(api.organizations.getArchiveBlocker, { organizationId }),
  ).rejects.toThrow("Unauthorized");
  await expect(
    staff.mutation(api.organizations.archiveOrganization, args),
  ).rejects.toThrow("Unauthorized");
  await expect(
    admin.query(api.organizations.getArchiveBlocker, { organizationId }),
  ).rejects.toThrow("Unauthorized");
  const blocker = await owner.query(api.organizations.getArchiveBlocker, {
    organizationId,
  });
  expect(blocker).toMatchObject({ kind: "tournament", name: "Draft Cup" });
  expect(
    await admin.query(api.tournaments.lifecycle.getManagedTournament, {
      publicCode: blocker!.publicCode,
    }),
  ).toMatchObject({ tournament: { _id: tournamentId } });
  await expect(
    owner.mutation(api.organizations.archiveOrganization, args),
  ).rejects.toThrow("Draft Cup");
  await admin.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  expect(
    await owner.query(api.organizations.getArchiveBlocker, { organizationId }),
  ).toBeNull();
  await expect(
    admin.mutation(api.organizations.archiveOrganization, args),
  ).rejects.toThrow("Unauthorized");
  await owner.mutation(api.organizations.archiveOrganization, args);
});

test("accepting an invitation during archive cannot grant access to private history", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const invitee = t.withIdentity(playerIdentity(1));
  const { invitationId } = await owner.mutation(
    api.organizations.inviteMember,
    { organizationId, email: playerIdentity(1).email, role: "admin" },
  );
  const tournamentId = await owner.mutation(
    api.tournaments.lifecycle.createTournament,
    {
      organizationId,
      name: "Private Cup",
      startDate: Date.now(),
      playerCapacity: 8,
      format: "modern",
    },
  );
  await owner.mutation(api.tournaments.lifecycle.updateTournamentVisibility, {
    tournamentId,
    visibility: "private",
  });
  await owner.mutation(api.tournaments.lifecycle.cancelTournament, {
    tournamentId,
  });
  const {
    tournament: { publicCode },
  } = await owner.query(api.tournaments.lifecycle.getTournamentSetup, {
    tournamentId,
  });
  await owner.mutation(api.organizations.archiveOrganization, {
    organizationId,
    confirmationName: "Test Org",
  });
  await invitee.mutation(api.users.upsertMe, {});
  expect(
    await t.run((ctx) => ctx.db.get("organizationInvitations", invitationId)),
  ).toMatchObject({
    status: "expired",
  });
  expect(
    await invitee.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode,
    }),
  ).toBeNull();
  expect(
    await owner.query(api.tournaments.lifecycle.getPublicTournament, {
      publicCode,
    }),
  ).toBeTruthy();
});
