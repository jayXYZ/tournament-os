import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Webhook } from "standardwebhooks";
import { api, internal } from "./_generated/api";
import { createConvexTest } from "./specHelpers.runtime";
import {
  approveOrganization,
  organizerIdentity,
  playerIdentity as testIdentity,
  playOutCurrentRound,
  rawSeed,
  seedOrganizer,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { deliverySlots } from "./model/delivery";
import { sendEmail } from "./invitationEmail";

function playerIdentity(number: number) {
  return { ...testIdentity(number), emailVerified: true };
}

const invites = api.personalInvitations;
const staff = api.organizations;
const { lifecycle, registrations, rounds } = api.tournaments;
const jobs = internal.outbox;
const address = playerIdentity(9).email;
const paginationOpts = { cursor: null, numItems: 10 };
const origin = "https://app.example.test";
const secret = "whsec_" + btoa("test-only");
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("INVITATION_MAIL_MODE", "capture");
  vi.stubEnv("WEB_APP_ORIGIN", origin);
  vi.stubGlobal(
    "fetch",
    vi.fn().mockRejectedValue(new Error("No network in tests")),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function fixture(count = 0) {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Private <Cup>",
    playerCount: count,
  });
  const owner = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(9));
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    tournamentId,
    visibility: "private",
  });
  const { organizationId, publicCode } = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!;
  const list = async () =>
    (await owner.query(invites.list, { tournamentId, paginationOpts })).page;
  const deliveries = () =>
    t.run(async (ctx) =>
      (await ctx.db.query("deliveries").take(50)).filter(
        (d) => d.channel === "email",
      ),
    );
  const read = async () => {
    const [invitation] = await t.run((ctx) =>
      ctx.db.query("personalInvitations").take(2),
    );
    return {
      reference: invitation.reference!,
      revision: { id: invitation._id, version: invitation.version },
      entry: { tournamentId, personalInvitation: invitation.reference! },
      invitation,
    };
  };
  const send = async () => {
    await owner.mutation(invites.send, {
      tournamentId,
      email: "  " + address.toUpperCase() + " ",
    });
    return read();
  };
  return {
    t,
    owner,
    player,
    tournamentId,
    publicCode,
    registrationIds,
    organizationId,
    list,
    read,
    send,
    deliveries,
  };
}

test("a link stops working at registration's closing time, before the closing job runs", async () => {
  const { owner, player, tournamentId, send } = await fixture();
  const { reference, revision, entry } = await send();
  const closesAt = Date.now() + 60_000;
  await owner.mutation(lifecycle.updateTournamentSetup, {
    tournamentId,
    startDate: closesAt,
    registrationClosesAt: closesAt,
  });
  expect(
    await player.mutation(lifecycle.openPersonalInvitation, { reference }),
  ).not.toBeNull();
  vi.setSystemTime(closesAt);
  expect(
    await player.mutation(lifecycle.openPersonalInvitation, { reference }),
  ).toBeNull();
  await expect(
    player.mutation(registrations.registerSelf, entry),
  ).rejects.toThrow("invitation is unavailable");
  await expect(owner.mutation(invites.resend, revision)).rejects.toThrow(
    "Open registration before sending",
  );
});

test("a link is address-bound, independent of shared rotation, and confers no seat on open", async () => {
  const {
    t,
    owner,
    player,
    tournamentId,
    publicCode,
    list,
    send,
    read,
    deliveries,
  } = await fixture();
  vi.setSystemTime(Date.now() + 1000);
  const { reference, revision, entry } = await send();
  await expect(send()).rejects.toThrow("Invitation pending");
  expect(await deliveries()).toHaveLength(1);
  expect(await list()).toEqual([
    {
      _id: revision.id,
      version: 1,
      status: "pending",
      email: address,
      delivery: "queued",
      expiresAt: Date.now() + 7 * 86400000,
    },
  ]);
  const view = { reference };
  expect(await t.mutation(lifecycle.openPersonalInvitation, view)).toBeNull();
  for (const identity of [
    playerIdentity(8),
    { ...playerIdentity(9), emailVerified: false },
    { ...playerIdentity(9), emailVerified: undefined },
    { ...playerIdentity(9), email: undefined },
  ]) {
    const other = t.withIdentity(identity);
    expect(await other.query(invites.resolve, { reference })).toBeNull();
    expect(
      await other.mutation(lifecycle.openPersonalInvitation, view),
    ).toBeNull();
    await expect(
      other.mutation(registrations.registerSelf, entry),
    ).rejects.toThrow("invitation is unavailable");
  }
  expect(
    await player.query(invites.resolve, { reference: crypto.randomUUID() }),
  ).toBeNull();
  await owner.mutation(api.tournaments.invites.regenerateInviteLink, {
    tournamentId,
  });
  expect(await player.query(invites.resolve, { reference })).toMatchObject({
    kind: "check",
  });
  expect(
    await player.mutation(lifecycle.openPersonalInvitation, view),
  ).toMatchObject({
    event: {
      registeredCount: 0,
      tournament: { publicCode },
      joinAccess: { invited: true, canClaim: false },
    },
  });
  expect(await t.run((ctx) => ctx.db.query("participants").take(1))).toEqual(
    [],
  );
  await owner.mutation(invites.resend, revision);
  const current = await read();
  expect(current.reference).not.toBe(reference);
  await expect(owner.mutation(invites.revoke, revision)).rejects.toThrow(
    "changed",
  );
  expect(await player.query(invites.resolve, { reference })).toBeNull();
  await expect(
    player.mutation(registrations.registerSelf, entry),
  ).rejects.toThrow("invitation is unavailable");
  const registrationId = await player.mutation(
    registrations.registerSelf,
    current.entry,
  );
  expect(
    await player.query(invites.resolve, { reference: current.reference }),
  ).toEqual({ kind: "entry", publicCode });
  await expect(
    player.mutation(registrations.registerSelf, current.entry),
  ).rejects.toThrow("Registration changed");
  const held = await player.query(registrations.getMyRegistration, {
    tournamentId,
  });
  await expect(
    player.mutation(registrations.registerSelf, {
      ...current.entry,
      expectedRevision: held!.admissionRevision,
    }),
  ).rejects.toThrow(/already registered/i);
  await owner.mutation(invites.revoke, current.revision);
  expect(
    await player.query(invites.resolve, { reference: current.reference }),
  ).toEqual({ kind: "entry", publicCode });
  expect(
    await player.mutation(lifecycle.openPersonalInvitation, {
      reference: current.reference,
    }),
  ).toBeNull();
  expect(
    await player.query(registrations.getMyRegistration, { tournamentId }),
  ).toMatchObject({ _id: registrationId, entryStatus: "confirmed" });
  expect(
    await t.run((ctx) => ctx.db.query("tournamentRegistrations").take(2)),
  ).toHaveLength(1);
});

test("a personal invitation reveals only the viewer's Claim at capacity without a badge", async () => {
  const { t, owner, player, publicCode, tournamentId, organizationId, send } =
    await fixture(1);
  const { entry, reference } = await send();
  const id = await owner.mutation(registrations.enrollPlayer, {
    tournamentId,
    email: address,
  });
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Convention",
      startDate: Date.now(),
      endDate: Date.now() + 86400000,
      playerCapacity: 100,
    },
  );
  await rawSeed(
    t,
    "Isolate a full child event requiring a badge",
    async (ctx) => {
      await ctx.db.patch("conventions", conventionId, {
        badgeRequiredForChildEvents: true,
      });
      await ctx.db.patch("tournaments", tournamentId, {
        playerCapacity: 2,
        conventionId,
      });
    },
  );
  expect(
    await player.query(lifecycle.getPublicTournament, { publicCode }),
  ).toBeNull();
  expect(
    await player.mutation(lifecycle.openPersonalInvitation, { reference }),
  ).toMatchObject({
    event: {
      registeredCount: 2,
      badgeGate: "missing",
      joinAccess: { invited: true, canClaim: true },
    },
  });
  expect(
    await player.mutation(registrations.registerSelf, {
      ...entry,
      claimOnly: true,
    }),
  ).toBe(id);
  expect(
    await player.query(lifecycle.getPublicTournament, { publicCode }),
  ).toMatchObject({
    registeredCount: 2,
    joinAccess: { invited: false, canClaim: false },
  });
});

test("full, badge-gated and rejected entries keep the usual decisions", async () => {
  const { t, owner, player, tournamentId, organizationId, send } =
    await fixture(2);
  const { entry } = await send();
  const revision = async () =>
    (await player.query(registrations.getMyRegistration, { tournamentId }))
      ?.admissionRevision;
  const register = async () =>
    player.mutation(registrations.registerSelf, {
      ...entry,
      expectedRevision: await revision(),
    });
  await owner.mutation(lifecycle.updateTournamentSetup, {
    tournamentId,
    playerCapacity: 2,
  });
  await expect(register()).rejects.toThrow(/full|capacity/i);
  const conventionId = await owner.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Convention",
      startDate: Date.now(),
      endDate: Date.now() + 86400000,
      playerCapacity: 100,
    },
  );
  await rawSeed(t, "Isolate badge gate from convention setup", async (ctx) => {
    await ctx.db.patch("conventions", conventionId, {
      badgeRequiredForChildEvents: true,
    });
    await ctx.db.patch("tournaments", tournamentId, {
      playerCapacity: 16,
      conventionId,
    });
  });
  await expect(register()).rejects.toThrow(/badge/);
  await rawSeed(t, "Release badge gate", (ctx) =>
    ctx.db.patch("tournaments", tournamentId, { conventionId: undefined }),
  );
  const registrationId = await register();
  await owner.mutation(registrations.rejectRegistration, {
    registrationId,
    expectedRevision: await revision(),
  });
  await expect(register()).rejects.toThrow(/declined/i);
});

test("the private preview updates as badge rules and a badge change", async () => {
  const { t, owner, player, tournamentId, organizationId, send } =
    await fixture();
  const { reference } = await send();
  const { conventions } = api;
  const conventionId = await owner.mutation(
    conventions.lifecycle.createConvention,
    {
      organizationId,
      name: "Summer weekend",
      startDate: Date.now(),
      endDate: Date.now() + 86_400_000,
      playerCapacity: 20,
    },
  );
  await owner.mutation(conventions.lifecycle.publishConvention, {
    conventionId,
  });
  const [pass] = await owner.query(
    conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  await player.mutation(api.users.upsertMe, {});
  await rawSeed(t, "Attach the private event to the convention", (ctx) =>
    ctx.db.patch("tournaments", tournamentId, { conventionId }),
  );
  const state = () => player.query(invites.resolve, { reference });
  const preview = () =>
    player.mutation(lifecycle.openPersonalInvitation, { reference });
  const original = await state();
  await rawSeed(t, "Require a badge", (ctx) =>
    ctx.db.patch("conventions", conventionId, {
      badgeRequiredForChildEvents: true,
    }),
  );
  const gated = await state();
  expect(gated).not.toEqual(original);
  expect((await preview())?.event.badgeGate).toBe("missing");
  await player.mutation(conventions.registrations.registerSelfForConvention, {
    conventionId,
    ticketTypeId: pass._id,
  });
  const admitted = await state();
  expect(admitted).not.toEqual(gated);
  expect((await preview())?.event.badgeGate).toBeNull();
});

test("a pre-existing Guest seat is claimed, never duplicated", async () => {
  const { t, owner, player, tournamentId, send } = await fixture();
  const id = await owner.mutation(registrations.enrollPlayer, {
    tournamentId,
    email: address,
  });
  const { entry } = await send();
  expect(await player.mutation(registrations.registerSelf, entry)).toBe(id);
  expect(
    await t.run((ctx) => ctx.db.query("tournamentRegistrations").take(2)),
  ).toMatchObject([{ _id: id, entryFeeExempt: true }]);
});

test("a delayed expiration job cannot extend admission or retire a replacement", async () => {
  const { t, player, send, list } = await fixture();
  const { entry, revision, invitation } = await send();
  vi.setSystemTime(invitation.expiresAt);
  const target = { reference: invitation.reference };
  expect(
    await player.mutation(lifecycle.openPersonalInvitation, target),
  ).toBeNull();
  expect(await player.query(invites.resolve, target)).not.toHaveProperty(
    "publicCode",
  );
  await expect(
    player.mutation(registrations.registerSelf, entry),
  ).rejects.toThrow("invitation is unavailable");
  await t.mutation(internal.personalInvitations.expire, revision);
  expect(await list()).toMatchObject([{ status: "expired" }]);
  const replacement = await send();
  await t.mutation(internal.personalInvitations.expire, revision);
  expect(
    await player.query(invites.resolve, { reference: replacement.reference }),
  ).toBeTruthy();
});

test.each([true, false])(
  "rewind never restores a link and tournament play sends no email (push %s)",
  async (push) => {
    const { t, owner, player, tournamentId, send, deliveries } =
      await fixture(3);
    await owner.mutation(lifecycle.updateTournamentSetup, {
      tournamentId,
      registrationRequiresApproval: true,
    });
    const { entry, reference } = await send();
    const registrationId = await player.mutation(
      registrations.registerSelf,
      entry,
    );
    const reviewed = async () => ({
      registrationId,
      expectedRevision: (await player.query(registrations.getMyRegistration, {
        tournamentId,
      }))!.admissionRevision,
    });
    await owner.mutation(registrations.waitlistRegistration, await reviewed());
    await owner.mutation(registrations.approveRegistration, await reviewed());
    if (push)
      await t.mutation(jobs.configureCapture, {
        registrationId,
        enabled: true,
        response: "accepted",
      });
    await owner.mutation(rounds.startTournament, { tournamentId });
    await owner.mutation(rounds.rewindLatestRound, { tournamentId });
    expect(
      await player.mutation(lifecycle.openPersonalInvitation, { reference }),
    ).toBeNull();
    expect(await player.query(invites.resolve, { reference })).toMatchObject({
      kind: "entry",
    });
    await owner.mutation(rounds.startTournament, { tournamentId });
    await playOutCurrentRound(t, tournamentId);
    await owner.mutation(rounds.generateNextRound, { tournamentId });
    await playOutCurrentRound(t, tournamentId);
    expect(await deliveries()).toHaveLength(1);
  },
);

test("Staff can manage tournament invitations until role loss, never staff mail", async () => {
  const { t, owner, organizationId, tournamentId, read } = await fixture();
  const member = t.withIdentity(playerIdentity(1));
  const list = () =>
    member.query(invites.list, { tournamentId, paginationOpts });
  await owner.mutation(staff.inviteMember, {
    organizationId,
    email: playerIdentity(1).email,
    role: "staff",
  });
  await expect(list()).rejects.toThrow();
  await member.mutation(api.users.upsertMe, {});
  await member.mutation(invites.send, { tournamentId, email: address });
  const { revision } = await read();
  expect((await list()).page).toHaveLength(1);
  await expect(
    member.query(staff.listInvitations, { organizationId, paginationOpts }),
  ).rejects.toThrow();
  const { membership } = await member.query(staff.getById, { organizationId });
  await rawSeed(t, "simulate offboarding", (ctx) =>
    ctx.db.patch("organizationMemberships", membership._id, {
      status: "inactive",
    }),
  );
  await expect(list()).rejects.toThrow();
  await expect(member.mutation(invites.resend, revision)).rejects.toThrow();
  await expect(member.mutation(invites.revoke, revision)).rejects.toThrow();
});

test("staff role edits retire queued mail, only explicit resend uses the current role", async () => {
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const invite = { organizationId, email: address, role: "admin" as const };
  const { invitationId } = await owner.mutation(staff.inviteMember, invite);
  await owner.mutation(staff.inviteMember, invite);
  await owner.mutation(staff.inviteMember, { ...invite, role: "staff" });
  await t.mutation(jobs.pump, {});
  const deliveries = () => t.run((ctx) => ctx.db.query("deliveries").take(10));
  expect(await deliveries()).toHaveLength(1);
  expect(
    await t.mutation(jobs.begin, {
      id: (await deliveries())[0]._id,
      attempt: 1,
    }),
  ).toBeNull();
  await owner.mutation(staff.resendInvitation, { invitationId, role: "staff" });
  await t.mutation(jobs.pump, {});
  const request = await t.mutation(jobs.begin, {
    id: (await deliveries())[1]._id,
    attempt: 1,
  });
  expect(request).toMatchObject({
    to: address,
    text: expect.stringContaining("Test Org invited you to join as Staff"),
    html: expect.stringContaining('href="' + origin + '/admin"'),
  });
  for (const emailVerified of [undefined, false]) {
    await t
      .withIdentity({ ...playerIdentity(9), emailVerified })
      .mutation(api.users.upsertMe, {});
    expect(
      await t.run((ctx) => ctx.db.get("organizationInvitations", invitationId)),
    ).toMatchObject({
      status: "pending",
    });
  }
  await t.withIdentity(playerIdentity(9)).mutation(api.users.upsertMe, {});
  expect(
    await t.run((ctx) => ctx.db.get("organizationInvitations", invitationId)),
  ).toMatchObject({
    status: "accepted",
  });
  await expect(
    owner.mutation(staff.resendInvitation, { invitationId, role: "staff" }),
  ).rejects.toThrow();
});

test.each(["archive", "restore", "revoke", "accept"])(
  "staff %s suppresses a leased copy",
  async (action) => {
    const t = createConvexTest();
    const { organizationId } = await seedOrganizer(t);
    const owner = t.withIdentity(organizerIdentity);
    const invitation = await owner.mutation(staff.inviteMember, {
      organizationId,
      email: address,
      role: "admin",
    });
    await t.mutation(jobs.pump, {});
    if (action === "archive" || action === "restore")
      await owner.mutation(staff.archiveOrganization, {
        organizationId,
        confirmationName: "Test Org",
      });
    if (action === "restore") {
      await rawSeed(
        t,
        "simulate workspace restoration by a late charge",
        (ctx) =>
          ctx.db.patch("organizations", organizationId, { status: "active" }),
      );
      await t.withIdentity(playerIdentity(9)).mutation(api.users.upsertMe, {});
      expect(
        await t.run((ctx) =>
          ctx.db.get("organizationInvitations", invitation.invitationId),
        ),
      ).toMatchObject({ status: "expired" });
    }
    if (action === "revoke")
      await owner.mutation(staff.revokeInvitation, invitation);
    if (action === "accept")
      await t.withIdentity(playerIdentity(9)).mutation(api.users.upsertMe, {});
    const [delivery] = await t.run((ctx) => ctx.db.query("deliveries").take(1));
    expect(
      await t.mutation(jobs.begin, { id: delivery._id, attempt: 1 }),
    ).toBeNull();
  },
);

test.each(["revoke", "cancel"])(
  "a temporary refusal rechecks %s before retry",
  async (action) => {
    const { t, owner, send, tournamentId, deliveries } = await fixture();
    const { reference, revision } = await send();
    await t.mutation(jobs.pump, {});
    const id = (await deliveries())[0]._id;
    const request = await t.mutation(jobs.begin, { id, attempt: 1 });
    if (!request || !("to" in request)) throw new Error("Expected mail");
    expect(request.to).toBe(address);
    expect(request.subject).not.toContain("Private");
    expect(request.text).toContain(
      "View tournament: " + origin + "/invitation#" + reference,
    );
    expect(request.html).toContain("Private &lt;Cup&gt;");
    vi.setSystemTime(Date.now() + 1000);
    await t.mutation(jobs.finish, { id, attempt: 1, response: "temporary" });
    if (action === "revoke") await owner.mutation(invites.revoke, revision);
    else await owner.mutation(lifecycle.cancelTournament, { tournamentId });
    vi.setSystemTime(Date.now() + 60000);
    await t.mutation(jobs.pump, {});
    expect(await t.mutation(jobs.begin, { id, attempt: 2 })).toBeNull();
    expect(await deliveries()).toMatchObject([{ state: "suppressed" }]);
    const log = await t.run(async (ctx) =>
      JSON.stringify([
        await ctx.db.query("domainEvents").take(50),
        await ctx.db.query("deliveryAttempts").take(5),
        await ctx.db.query("tournamentAuditEvents").take(20),
      ]),
    );
    expect(log).not.toContain(reference);
    expect(log).not.toContain(address);
  },
);

test("a saturated invitation queue cannot consume pairing slots", async () => {
  const { t, owner, tournamentId, registrationIds, send, deliveries } =
    await fixture(2);
  await send();
  const [{ _id, _creationTime, ...mail }] = await deliveries();
  await rawSeed(
    t,
    "Simulate a backlog beyond the invitation rate limit",
    async (ctx) => {
      for (let i = 0; i < deliverySlots.email; i++)
        await ctx.db.insert("deliveries", mail);
    },
  );
  await t.mutation(jobs.pump, {});
  const leased = await deliveries();
  expect(leased.filter((d) => d.state === "leased")).toHaveLength(
    deliverySlots.email,
  );
  expect(leased.some((d) => d.state === "ready")).toBe(true);
  await t.mutation(jobs.configureCapture, {
    registrationId: registrationIds[0],
    enabled: true,
    response: "accepted",
  });
  await owner.mutation(rounds.startTournament, { tournamentId });
  for (const page of await t.run((ctx) =>
    ctx.db.query("outboxConsumers").take(5),
  ))
    await t.mutation(jobs.fanOut, { id: page._id });
  await t.mutation(jobs.pump, {});
  const push = await t.run((ctx) =>
    ctx.db
      .query("deliveries")
      .withIndex("by_channel_and_state_and_dueAt", (q) =>
        q.eq("channel", "push"),
      )
      .unique(),
  );
  expect(push?.state).toBe("leased");
  await t.action(jobs.dispatchPush, {
    leases: [{ id: push!._id, attempt: 1 }],
  });
  expect(
    await t.run((ctx) => ctx.db.get("deliveries", push!._id)),
  ).toMatchObject({
    state: "accepted",
  });
  expect(await deliveries()).toEqual(leased);
});

test("one pump leases a staff invitation and a pairing with independent retry schedules", async () => {
  const { t, owner, tournamentId, organizationId, registrationIds } =
    await fixture(2);
  await owner.mutation(staff.inviteMember, {
    organizationId,
    email: address,
    role: "staff",
  });
  await t.mutation(jobs.configureCapture, {
    registrationId: registrationIds[0],
    enabled: true,
    response: "temporary",
  });
  await owner.mutation(rounds.startTournament, { tournamentId });
  const pages = await t.run((ctx) => ctx.db.query("outboxConsumers").take(5));
  for (const page of pages) await t.mutation(jobs.fanOut, { id: page._id });
  await t.mutation(jobs.pump, {});
  const rows = () => t.run((ctx) => ctx.db.query("deliveries").take(3));
  const [mail, push] = await rows();
  expect(mail).toMatchObject({ channel: "email", state: "leased" });
  expect(push).toMatchObject({ channel: "push", state: "leased" });
  const lease = { id: mail._id, attempt: 1 };
  expect(await t.mutation(jobs.begin, lease)).toMatchObject({ to: address });
  vi.setSystemTime(Date.now() + 1000);
  const mailRefusedAt = Date.now();
  await t.mutation(jobs.finish, {
    ...lease,
    response: "temporary",
    retryAfterMs: 5000,
  });
  vi.setSystemTime(Date.now() + 1000);
  await t.action(jobs.dispatch, { id: push._id, attempt: 1 });
  expect(await rows()).toMatchObject([
    {
      state: "ready",
      dueAt: mailRefusedAt + 60000,
      retryNotBefore: mailRefusedAt + 5000,
    },
    {
      state: "ready",
      dueAt: Date.now() + 10000,
      retryNotBefore: Date.now() + 10000,
    },
  ]);
  vi.setSystemTime(Date.now() + 10000);
  await t.mutation(jobs.pump, {});
  expect(await rows()).toMatchObject([
    { state: "ready", attempt: 1 },
    { state: "leased", attempt: 2 },
  ]);
  expect(fetch).not.toHaveBeenCalled();
});

test.each(["map", "list"])(
  "simulated provider acceptance, signed permanent bounce and suppression with %s tags",
  async (shape) => {
    vi.stubEnv("INVITATION_MAIL_MODE", "resend");
    vi.stubEnv("INVITATION_MAIL_FROM", "sender@example.test");
    vi.stubEnv("RESEND_API_KEY", "test-only");
    vi.stubEnv("RESEND_WEBHOOK_SECRET", secret);
    const { t, owner, send, list, deliveries } = await fixture();
    const { revision } = await send();
    await t.mutation(jobs.pump, {});
    const id = (await deliveries())[0]._id;
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(Response.json({ id: "test-id" }));
    await t.action(jobs.dispatch, { id, attempt: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await list()).toMatchObject([{ delivery: "accepted" }]);
    // A Resend message ID must never reach the Expo receipt endpoint.
    expect(await t.query(jobs.pendingReceipt, { id, attempt: 1 })).toBeNull();
    await t.action(jobs.pollReceipt, { id, attempt: 1, poll: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await t.mutation(jobs.receipt, {
      id,
      attempt: 1,
      confirmation: "confirmed",
    });
    expect(
      await t.run((ctx) => ctx.db.query("deliveryAttempts").take(1)),
    ).toMatchObject([{ providerRef: "test-id" }]);
    const sent = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(sent.to).toEqual([address]);
    const body = JSON.stringify({
      type: "email.bounced",
      data: {
        email_id: "test-id",
        tags: shape === "map" ? { invitation: id, attempt: "1" } : sent.tags,
        bounce: { type: "Permanent" },
      },
    });
    const receive = (signature: string) =>
      t.fetch("/invitations/receipts", {
        method: "POST",
        body,
        headers: {
          "svix-id": "message",
          "svix-signature": signature,
          "svix-timestamp": String(Math.floor(Date.now() / 1000)),
        },
      });
    expect((await receive("invalid")).status).toBe(400);
    const signature = new Webhook(secret).sign("message", new Date(), body);
    expect((await receive(signature)).status).toBe(204);
    expect((await receive(signature)).status).toBe(204);
    expect(await list()).toMatchObject([{ delivery: "failed" }]);
    await owner.mutation(invites.resend, revision);
    await t.mutation(jobs.pump, {});
    await t.action(jobs.dispatch, {
      id: (await deliveries())[1]._id,
      attempt: 1,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(await list()).toMatchObject([{ delivery: "failed" }]);
  },
);

test.each(["resend", "capture"] as const)(
  "only provider acceptance resolves a parked %s invitation after lease expiry",
  async (mode) => {
    vi.stubEnv("INVITATION_MAIL_MODE", mode);
    const { t, send, deliveries } = await fixture();
    await send();
    await t.mutation(jobs.pump, {});
    const lease = { id: (await deliveries())[0]._id, attempt: 1 };
    expect(await t.mutation(jobs.begin, lease)).toMatchObject({
      mode,
      to: address,
    });
    vi.setSystemTime(Date.now() + 16000);
    await t.mutation(jobs.pump, {});
    expect(await deliveries()).toMatchObject([{ state: "parked" }]);
    await t.mutation(jobs.finish, { ...lease, response: "temporary" });
    expect(await deliveries()).toMatchObject([{ state: "parked" }]);
    await t.mutation(jobs.finish, {
      ...lease,
      response: "accepted",
      providerRef: mode === "resend" ? "late-mail-id" : undefined,
    });
    expect(await deliveries()).toMatchObject([
      { state: mode === "resend" ? "accepted" : "parked", attempt: 1 },
    ]);
    const scheduled = await t.run((ctx) =>
      ctx.db.system.query("_scheduled_functions").take(50),
    );
    expect(scheduled.some((job) => job.name.endsWith("pollReceipt"))).toBe(
      false,
    );
    expect(fetch).not.toHaveBeenCalled();
  },
);

test("uncertain handoff never retries automatically", async () => {
  const { t, send, deliveries, list } = await fixture();
  await send();
  await t.mutation(jobs.pump, {});
  const id = (await deliveries())[0]._id;
  const request = await t.mutation(jobs.begin, { id, attempt: 1 });
  if (!request || !("to" in request)) throw new Error("Expected mail");
  expect(await sendEmail(request, 1)).toEqual({ response: "accepted" });
  await t.mutation(jobs.finish, { id, attempt: 1, response: "uncertain" });
  expect(await t.mutation(jobs.retry, { id })).toBe(false);
  expect(await list()).toMatchObject([{ delivery: "uncertain" }]);
  expect(fetch).not.toHaveBeenCalled();
});

test("send and resend share a rate limit and only accept one mailbox", async () => {
  const { owner, send, read, tournamentId } = await fixture();
  await expect(
    owner.mutation(invites.send, {
      tournamentId,
      email: "one@example.test, two@example.test",
    }),
  ).rejects.toThrow("valid email");
  await send();
  await owner.mutation(invites.resend, (await read()).revision);
  await expect(
    owner.mutation(invites.resend, (await read()).revision),
  ).rejects.toThrow(/RateLimited/);
});

test("provider rate limit respects Retry-After and an ambiguous response parks", async () => {
  vi.stubEnv("INVITATION_MAIL_MODE", "resend");
  vi.stubEnv("INVITATION_MAIL_FROM", "sender@example.test");
  vi.stubEnv("RESEND_API_KEY", "test-only");
  vi.stubEnv("RESEND_WEBHOOK_SECRET", secret);
  const { t, send, deliveries } = await fixture();
  await send();
  await t.mutation(jobs.pump, {});
  const id = (await deliveries())[0]._id;
  vi.mocked(fetch).mockResolvedValueOnce(
    new Response("", { status: 429, headers: { "retry-after": "120" } }),
  );
  vi.setSystemTime(Date.now() + 1000);
  await t.action(jobs.dispatch, { id, attempt: 1 });
  expect(await deliveries()).toMatchObject([
    { state: "ready", dueAt: Date.now() + 120000 },
  ]);
  vi.setSystemTime(Date.now() + 120000);
  await t.mutation(jobs.pump, {});
  await t.action(jobs.dispatch, { id, attempt: 2 });
  expect(await deliveries()).toMatchObject([{ state: "parked" }]);
  expect(
    vi
      .mocked(fetch)
      .mock.calls.map(([, init]) =>
        new Headers(init?.headers).get("Idempotency-Key"),
      ),
  ).toEqual(["invitation/" + id + "/1", "invitation/" + id + "/2"]);
});

test("disabled mail creates no personal link and preserves manual staff activation", async () => {
  vi.stubEnv("INVITATION_MAIL_MODE", "");
  const { t, owner, organizationId, tournamentId, send, list } =
    await fixture();
  expect(await owner.query(invites.canSend, { tournamentId })).toBe(false);
  await expect(send()).rejects.toThrow(/not enabled/);
  expect(await list()).toEqual([]);
  const invitation = await owner.mutation(staff.inviteMember, {
    organizationId,
    email: address,
    role: "staff",
  });
  expect(
    (
      await owner.query(staff.listInvitations, {
        organizationId,
        paginationOpts,
      })
    ).page,
  ).toMatchObject([{ delivery: "disabled", canResend: false }]);
  expect(await t.run((ctx) => ctx.db.query("deliveries").take(1))).toEqual([]);
  await t
    .withIdentity({ ...playerIdentity(9), emailVerified: undefined })
    .mutation(api.users.upsertMe, {});
  expect(
    await t.run((ctx) =>
      ctx.db.get("organizationInvitations", invitation.invitationId),
    ),
  ).toMatchObject({ status: "accepted" });
});

test("older verified-only invites cannot hide a manual one beyond the sign-in batch", async () => {
  const t = createConvexTest();
  const { organizationId, userId } = await seedOrganizer(t);
  await rawSeed(
    t,
    "Fill the sign-in batch without exhausting organization creation limits",
    async (ctx) => {
      for (let i = 0; i < 64; i++) {
        const other = await ctx.db.insert("organizations", {
          name: "Other " + i,
          slug: "other-" + i,
          createdBy: userId,
          status: "active",
          reviewStatus: "approved",
          updatedAt: Date.now(),
        });
        await ctx.db.insert("organizationInvitations", {
          organizationId: other,
          email: address,
          requiresVerifiedEmail: true,
          role: "staff",
          status: "pending",
          invitedBy: userId,
          updatedAt: Date.now(),
        });
      }
    },
  );
  vi.stubEnv("INVITATION_MAIL_MODE", "");
  const { invitationId } = await t
    .withIdentity(organizerIdentity)
    .mutation(staff.inviteMember, {
      organizationId,
      email: address,
      role: "staff",
    });
  await t
    .withIdentity({ ...playerIdentity(9), emailVerified: undefined })
    .mutation(api.users.upsertMe, {});
  expect(
    await t.run((ctx) => ctx.db.get("organizationInvitations", invitationId)),
  ).toMatchObject({
    status: "accepted",
  });
  const memberships = await t
    .withIdentity(playerIdentity(9))
    .query(staff.listMine, {});
  expect(memberships.map((row) => row.organization._id)).toEqual([
    organizationId,
  ]);
});

test("recipient budget covers staff and player mail within each organization independently", async () => {
  const { t, owner, read, send, organizationId: firstOrg } = await fixture();
  await send();
  await owner.mutation(invites.resend, (await read()).revision);
  await expect(
    owner.mutation(staff.inviteMember, {
      organizationId: firstOrg,
      email: address.toUpperCase(),
      role: "staff",
    }),
  ).rejects.toThrow(/RateLimited/);
  const other = t.withIdentity(playerIdentity(2));
  const { organizationId } = await other.mutation(
    staff.createOrganizerOrganization,
    { name: "Another Org" },
  );
  await approveOrganization(t, organizationId);
  await expect(
    other.mutation(staff.inviteMember, {
      organizationId,
      email: address.toUpperCase(),
      role: "staff",
    }),
  ).resolves.toHaveProperty("invitationId");
});

test("paid personal template includes approval and fee requirements without price or staff details", async () => {
  const { t, send, tournamentId, deliveries } = await fixture();
  await rawSeed(t, "render paid template without any payment provider", (ctx) =>
    ctx.db.patch("tournaments", tournamentId, {
      entryFeeCents: 2500,
      registrationRequiresApproval: true,
    }),
  );
  const { reference, invitation } = await send();
  vi.setSystemTime(Date.now() + 3600000);
  await t.mutation(jobs.pump, {});
  const request = await t.mutation(jobs.begin, {
    id: (await deliveries())[0]._id,
    attempt: 1,
  });
  if (!request || !("text" in request)) throw new Error("Expected mail");
  expect(request.html).toContain(
    '<meta charset="utf-8"><title>' + request.subject + "</title>",
  );
  for (const body of [request.html, request.text]) {
    expect(body).toContain("Organizer approval is required.");
    expect(body).toContain("An entry fee applies.");
    expect(body).toContain(new Date(invitation.expiresAt).toUTCString());
    expect(body).toContain(origin + "/invitation#" + reference);
    expect(body).not.toContain("$25");
    expect(body).not.toContain(address);
  }
});
