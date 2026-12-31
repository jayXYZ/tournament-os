import { expect, test } from "vitest";
import { MAX_ORGANIZATION_PROFILE_IMAGE_BYTES } from "@paper-pairings/shared/organization-profile-image";
import { api } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Who may change an organization's public profile, and which uploads it
// accepts. The image rules themselves are tested in packages/shared.

const { organizations } = api;

async function seedProfile() {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const store = (type: string, bytes = 1_000) =>
    t.run((ctx) =>
      ctx.storage.store(new Blob([new Uint8Array(bytes)], { type })),
    );
  const read = () =>
    t.run((ctx) => ctx.db.get("organizations", organizationId));
  return { t, owner, organizationId, store, read };
}

test("owners and admins change the organization profile; staff and outsiders cannot", async () => {
  const { t, owner, organizationId, store, read } = await seedProfile();
  const member = async (playerNumber: number, role: "admin" | "staff") => {
    const identity = playerIdentity(playerNumber);
    await owner.mutation(organizations.inviteMember, {
      organizationId,
      email: identity.email,
      role,
    });
    const caller = t.withIdentity(identity);
    await caller.mutation(api.users.upsertMe, {});
    return caller;
  };
  const admin = await member(1, "admin");
  const staff = await member(2, "staff");
  const outsider = t.withIdentity(playerIdentity(3));
  await outsider.mutation(api.users.upsertMe, {});

  const before = await read();
  const profileImageStorageId = await store("image/png");
  for (const [caller, refusal] of [
    [staff, "Unauthorized"],
    [outsider, "Unauthorized"],
    [t, "Not authenticated"],
  ] as const) {
    await expect(
      caller.mutation(organizations.generateProfileImageUploadUrl, {
        organizationId,
      }),
    ).rejects.toThrow(refusal);
    await expect(
      caller.mutation(organizations.updateProfileImage, {
        organizationId,
        profileImageStorageId,
      }),
    ).rejects.toThrow(refusal);
    await expect(
      caller.mutation(organizations.updateProfile, {
        organizationId,
        name: "Renamed",
      }),
    ).rejects.toThrow(refusal);
  }
  expect(await read()).toEqual(before);

  for (const [index, caller] of [owner, admin].entries()) {
    expect(
      await caller.mutation(organizations.generateProfileImageUploadUrl, {
        organizationId,
      }),
    ).toEqual(expect.any(String));
    const storageId = await store(index === 0 ? "image/webp" : "image/jpeg");
    await caller.mutation(organizations.updateProfileImage, {
      organizationId,
      profileImageStorageId: storageId,
    });
    const name = `Renamed ${index}`;
    await caller.mutation(organizations.updateProfile, {
      organizationId,
      name,
    });
    // An approved organization keeps its name until the new one is reviewed.
    expect(await read()).toMatchObject({
      name: "Test Org",
      pendingName: name,
      profileImageStorageId: storageId,
    });
  }
});

test("a rejected or missing upload leaves the current profile image in place", async () => {
  const { owner, t, organizationId, store, read } = await seedProfile();
  const attach = (profileImageStorageId: Awaited<ReturnType<typeof store>>) =>
    owner.mutation(organizations.updateProfileImage, {
      organizationId,
      profileImageStorageId,
    });
  const current = await store("image/png");
  await attach(current);

  await expect(
    attach(await store("image/png", MAX_ORGANIZATION_PROFILE_IMAGE_BYTES + 1)),
  ).rejects.toThrow("Profile pictures must be 2 MB or smaller.");

  const deleted = await store("image/png");
  await t.run((ctx) => ctx.storage.delete(deleted));
  await expect(attach(deleted)).rejects.toThrow("Uploaded image was not found");

  // An unsupported type, then an upload that recorded none.
  for (const type of ["image/svg+xml", ""]) {
    await expect(attach(await store(type))).rejects.toThrow(
      "Upload a PNG, JPEG, or WebP image.",
    );
  }
  expect((await read())?.profileImageStorageId).toBe(current);
});
