/// <reference types="vite/client" />

import type { TestConvex } from "convex-test";
import { expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { UserError } from "./model/errors";
import schema from "./schema";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  rejection,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

const ACTIVE_MEMBER_REFUSAL =
  "That email belongs to an active member of this organization";

async function membershipOf(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
  userId: Id<"users">,
) {
  return await t.run(async (ctx) =>
    ctx.db
      .query("organizationMemberships")
      .withIndex("by_organizationId_and_userId", (q) =>
        q.eq("organizationId", organizationId).eq("userId", userId),
      )
      .unique(),
  );
}

async function invitationsOf(
  t: TestConvex<typeof schema>,
  organizationId: Id<"organizations">,
) {
  return await t
    .withIdentity(organizerIdentity)
    .query(api.organizations.listInvitations, { organizationId });
}

async function expectRefusal(call: Promise<unknown>, message: string) {
  const error = await rejection(call);
  expect(error).toBeInstanceOf(UserError);
  expect((error as UserError).data).toBe(message);
}

test("re-inviting the sole owner's address as staff is refused and the owner stays owner", async () => {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);

  // The same address in another spelling: inviteMember normalizes it.
  await expectRefusal(
    owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email: "  Organizer@Example.TEST ",
      role: "staff",
    }),
    ACTIVE_MEMBER_REFUSAL,
  );
  await owner.mutation(api.users.upsertMe, {});

  expect(await membershipOf(t, organizationId, userId)).toMatchObject({
    role: "owner",
    status: "active",
  });
  expect(await invitationsOf(t, organizationId)).toEqual([]);
});

test("a stale invitation to the owner's new address cannot demote the last owner", async () => {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);

  // No membership carries this address yet, so issuance cannot tell it
  // apart from a stranger's: the owner's provider email is about to move
  // here. Acceptance must catch it.
  const { invitationId } = await owner.mutation(
    api.organizations.inviteMember,
    {
      organizationId,
      email: "Owner-New@example.test",
      role: "staff",
    },
  );

  await t
    .withIdentity({ ...organizerIdentity, email: "owner-new@example.test" })
    .mutation(api.users.upsertMe, {});

  expect(await membershipOf(t, organizationId, userId)).toMatchObject({
    role: "owner",
    status: "active",
  });
  const invitations = await invitationsOf(t, organizationId);
  expect(invitations).toHaveLength(1);
  expect(invitations[0]).toMatchObject({
    _id: invitationId,
    status: "expired",
    role: "staff",
  });
});

test("an active admin or staff member's role cannot be changed by invitation", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const admin = t.withIdentity(playerIdentity(1));
  const staff = t.withIdentity(playerIdentity(2));

  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: playerIdentity(1).email,
    role: "admin",
  });
  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: playerIdentity(2).email,
    role: "staff",
  });
  const adminId = await admin.mutation(api.users.upsertMe, {});
  const staffId = await staff.mutation(api.users.upsertMe, {});

  // Neither a demotion nor a promotion goes through an invitation, whoever
  // issues it.
  await expectRefusal(
    owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email: playerIdentity(1).email.toUpperCase(),
      role: "staff",
    }),
    ACTIVE_MEMBER_REFUSAL,
  );
  await expectRefusal(
    admin.mutation(api.organizations.inviteMember, {
      organizationId,
      email: ` ${playerIdentity(2).email} `,
      role: "admin",
    }),
    ACTIVE_MEMBER_REFUSAL,
  );

  // Stale path: the admin's provider email moves to an address that was
  // invited as staff; signing in leaves the admin an admin.
  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: "admin-new@example.test",
    role: "staff",
  });
  await t
    .withIdentity({ ...playerIdentity(1), email: "admin-new@example.test" })
    .mutation(api.users.upsertMe, {});

  expect(await membershipOf(t, organizationId, adminId)).toMatchObject({
    role: "admin",
    status: "active",
  });
  expect(await membershipOf(t, organizationId, staffId)).toMatchObject({
    role: "staff",
    status: "active",
  });
  const stale = (await invitationsOf(t, organizationId)).find(
    (invitation) => invitation.email === "admin-new@example.test",
  );
  expect(stale).toMatchObject({ status: "expired" });
});

test("new invitations still activate with the latest role they were refreshed to", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);

  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: "Player1@Example.test",
    role: "staff",
  });
  // A pending invitation is not a membership: re-inviting refreshes its
  // role rather than being refused.
  const { invitationId } = await owner.mutation(
    api.organizations.inviteMember,
    {
      organizationId,
      email: playerIdentity(1).email,
      role: "admin",
    },
  );
  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: playerIdentity(2).email,
    role: "staff",
  });

  const adminId = await t
    .withIdentity(playerIdentity(1))
    .mutation(api.users.upsertMe, {});
  const staffId = await t
    .withIdentity(playerIdentity(2))
    .mutation(api.users.upsertMe, {});

  expect(await membershipOf(t, organizationId, adminId)).toMatchObject({
    role: "admin",
    status: "active",
    email: playerIdentity(1).email,
  });
  expect(await membershipOf(t, organizationId, staffId)).toMatchObject({
    role: "staff",
    status: "active",
  });
  const invitations = await invitationsOf(t, organizationId);
  expect(invitations).toHaveLength(2);
  expect(invitations.find((row) => row._id === invitationId)).toMatchObject({
    status: "accepted",
    role: "admin",
  });
  expect(invitations.every((row) => row.status === "accepted")).toBe(true);
});

test("revoked history cannot hide a pending admin invitation when it is refreshed as staff", async () => {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  const email = playerIdentity(1).email;
  await t.run(async (ctx) => {
    for (let i = 0; i < 64; i++) {
      await ctx.db.insert("organizationInvitations", {
        organizationId,
        email,
        role: "staff",
        status: "revoked",
        invitedBy: userId,
        updatedAt: Date.now(),
      });
    }
  });
  const owner = t.withIdentity(organizerIdentity);
  const original = await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email,
    role: "admin",
  });
  const refreshed = await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: email.toUpperCase(),
    role: "staff",
  });
  const member = await t
    .withIdentity(playerIdentity(1))
    .mutation(api.users.upsertMe, {});
  expect(await membershipOf(t, organizationId, member)).toMatchObject({
    role: "staff",
    status: "active",
  });
  expect(refreshed.invitationId).toBe(original.invitationId);
});

test("an invitation reactivates an inactive membership with the invited role", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const former = t.withIdentity(playerIdentity(1));
  const formerId = await former.mutation(api.users.upsertMe, {});
  await rawSeed(
    t,
    "no public mutation deactivates a membership yet; a removed admin is the state a re-invite must restore",
    async (ctx) => {
      await ctx.db.insert("organizationMemberships", {
        organizationId,
        userId: formerId,
        email: playerIdentity(1).email,
        role: "admin",
        status: "inactive",
        updatedAt: Date.now(),
      });
    },
  );

  // An inactive membership is not an active role, so issuance allows it.
  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    email: playerIdentity(1).email,
    role: "staff",
  });
  await former.mutation(api.users.upsertMe, {});

  expect(await membershipOf(t, organizationId, formerId)).toMatchObject({
    role: "staff",
    status: "active",
  });
  expect((await invitationsOf(t, organizationId))[0]).toMatchObject({
    status: "accepted",
  });
});

test("issuance answers the same for unknown, registered, and other-organization addresses", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);

  // A registered account with no membership anywhere.
  await t.withIdentity(playerIdentity(1)).mutation(api.users.upsertMe, {});
  // The owner of a different organization.
  const otherOwner = t.withIdentity(playerIdentity(2));
  const { organizationId: otherOrganizationId } = await otherOwner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Other Org" },
  );

  for (const email of [
    "nobody@example.test",
    playerIdentity(1).email,
    playerIdentity(2).email,
  ]) {
    const result = await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email,
      role: "staff",
    });
    expect(Object.keys(result)).toEqual(["invitationId"]);
  }

  // The other organization's owner joins as staff here and stays owner
  // there: an invitation touches only its own organization.
  const otherOwnerId = await otherOwner.mutation(api.users.upsertMe, {});
  expect(await membershipOf(t, organizationId, otherOwnerId)).toMatchObject({
    role: "staff",
    status: "active",
  });
  expect(
    await membershipOf(t, otherOrganizationId, otherOwnerId),
  ).toMatchObject({ role: "owner", status: "active" });
});

test.each(["owner", "new holder"])(
  "a reassigned address is available as soon as the %s signs in",
  async (first) => {
    const t = createConvexTest();
    const { organizationId, userId } = await seedOrganizer(t);
    const owner = t.withIdentity({
      ...organizerIdentity,
      email: "new-owner-address@example.test",
    });
    const holder = t.withIdentity({
      ...playerIdentity(1),
      email: organizerIdentity.email,
    });
    await (first === "owner" ? owner : holder).mutation(api.users.upsertMe, {});

    await owner.mutation(api.organizations.inviteMember, {
      organizationId,
      email: organizerIdentity.email,
      role: "staff",
    });
    const holderId = await holder.mutation(api.users.upsertMe, {});
    await owner.mutation(api.users.upsertMe, {});
    const members = await owner.query(api.organizations.listMembers, {
      organizationId,
    });
    expect(members.find((member) => member.userId === userId)).toMatchObject({
      email: "new-owner-address@example.test",
      role: "owner",
    });
    expect(members.find((member) => member.userId === holderId)).toMatchObject({
      email: organizerIdentity.email,
      role: "staff",
    });
    await expectRefusal(
      owner.mutation(api.organizations.inviteMember, {
        organizationId,
        email: "new-owner-address@example.test",
        role: "staff",
      }),
      ACTIVE_MEMBER_REFUSAL,
    );
  },
);

test("pending staff invitations require the invited sign-in, and revocation prevents acceptance", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const admin = t.withIdentity(playerIdentity(1));
  const staff = t.withIdentity(playerIdentity(2));
  await owner.mutation(api.organizations.inviteMember, {
    organizationId,
    role: "admin",
    email: playerIdentity(1).email,
  });
  await admin.mutation(api.users.upsertMe, {});
  const invite = {
    organizationId,
    role: "staff" as const,
    email: playerIdentity(2).email,
  };
  const pending = await admin.mutation(api.organizations.inviteMember, invite);
  expect(pending).toEqual({ invitationId: expect.any(String) });
  const otherId = await t
    .withIdentity(playerIdentity(3))
    .mutation(api.users.upsertMe, {});
  expect(await membershipOf(t, organizationId, otherId)).toBeNull();
  expect(await invitationsOf(t, organizationId)).toMatchObject([
    { status: "accepted" },
    { status: "pending" },
  ]);
  await admin.mutation(api.organizations.revokeInvitation, pending);
  const staffId = await staff.mutation(api.users.upsertMe, {});
  expect(await membershipOf(t, organizationId, staffId)).toBeNull();
  await admin.mutation(api.organizations.inviteMember, invite);
  await staff.mutation(api.users.upsertMe, {});
  expect(await invitationsOf(t, organizationId)).toMatchObject([
    { status: "accepted" },
    { status: "revoked" },
    { status: "accepted" },
  ]);
  expect(await membershipOf(t, organizationId, staffId)).toMatchObject({
    role: "staff",
  });
  await expect(
    staff.mutation(api.organizations.inviteMember, {
      ...invite,
      email: playerIdentity(3).email,
    }),
  ).rejects.toThrow("Unauthorized");
  await admin.mutation(api.organizations.inviteMember, {
    organizationId,
    email: playerIdentity(3).email,
    role: "admin",
  });
  await t.withIdentity(playerIdentity(3)).mutation(api.users.upsertMe, {});
  expect(await membershipOf(t, organizationId, otherId)).toMatchObject({
    role: "admin",
  });
});
