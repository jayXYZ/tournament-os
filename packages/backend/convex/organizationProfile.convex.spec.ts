/// <reference types="vite/client" />
import { afterEach, expect, test, vi } from "vitest";
import * as profileImage from "@paper-pairings/shared/organization-profile-image";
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

afterEach(() => {
  vi.restoreAllMocks();
});

// convex-test records an upload's size but not its MIME type. Supply the type
// and let the real validator judge the rest.
function uploadsReportType(type: string) {
  const validate = profileImage.validateOrganizationProfileImageDetails;
  vi.spyOn(
    profileImage,
    "validateOrganizationProfileImageDetails",
  ).mockImplementation((details) => validate({ ...details, type }));
}

async function seedProfile() {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const store = (bytes: number) =>
    t.run((ctx) => ctx.storage.store(new Blob([new Uint8Array(bytes)])));
  const read = () =>
    t.run((ctx) => ctx.db.get("organizations", organizationId));
  return { t, owner, organizationId, store, read };
}

test("owners and admins change the organization profile; staff and outsiders cannot", async () => {
  uploadsReportType("image/png");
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
  const profileImageStorageId = await store(1_000);
  for (const caller of [staff, outsider]) {
    await expect(
      caller.mutation(organizations.generateProfileImageUploadUrl, {
        organizationId,
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      caller.mutation(organizations.updateProfileImage, {
        organizationId,
        profileImageStorageId,
      }),
    ).rejects.toThrow("Unauthorized");
    await expect(
      caller.mutation(organizations.updateProfile, {
        organizationId,
        name: "Renamed",
      }),
    ).rejects.toThrow("Unauthorized");
  }
  expect(await read()).toEqual(before);

  for (const [index, caller] of [owner, admin].entries()) {
    expect(
      await caller.mutation(organizations.generateProfileImageUploadUrl, {
        organizationId,
      }),
    ).toEqual(expect.any(String));
    const storageId = await store(2_000 + index);
    await caller.mutation(organizations.updateProfileImage, {
      organizationId,
      profileImageStorageId: storageId,
    });
    const name = `Renamed ${index}`;
    await caller.mutation(organizations.updateProfile, {
      organizationId,
      name,
    });
    expect(await read()).toMatchObject({
      name,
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
  uploadsReportType("image/png");
  const current = await store(1_000);
  await attach(current);

  await expect(
    attach(await store(profileImage.MAX_ORGANIZATION_PROFILE_IMAGE_BYTES + 1)),
  ).rejects.toThrow("Profile pictures must be 2 MB or smaller.");

  const deleted = await store(1_000);
  await t.run((ctx) => ctx.storage.delete(deleted));
  await expect(attach(deleted)).rejects.toThrow("Uploaded image was not found");

  // With nothing supplying one, this upload has no recorded type.
  vi.restoreAllMocks();
  await expect(attach(await store(1_000))).rejects.toThrow(
    "Upload a PNG, JPEG, or WebP image.",
  );
  expect((await read())?.profileImageStorageId).toBe(current);
});
