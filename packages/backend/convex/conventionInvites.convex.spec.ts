/// <reference types="vite/client" />
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  insertLinkedParticipant,
  organizerIdentity,
  playerIdentity,
  seedOrganizer,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";
import type { TestConvex } from "convex-test";
import type schema from "./schema";

// A private convention's invite link (CONTEXT.md "Invite Link",
// conventions/invites.ts): what the code opens (the page, its public events,
// its tickets, first-time badge entry), what it never opens or overrides, who
// may manage it, and what rotation and disabling end. The paid path is in
// conventionPayments.convex.spec.ts.

const START = Date.UTC(2027, 7, 6, 16, 0, 0);
const END = Date.UTC(2027, 7, 8, 23, 0, 0);
const WRONG_CODE = "0000000000";
const NOT_OPEN = "Convention registration is not open";
const LOCKED = "Convention settings are locked once it is over";
type T = TestConvex<typeof schema>;

// Before the convention, whose end is the default ticket-sale deadline.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: START - 30 * 24 * 3600 * 1000 });
});
afterEach(() => {
  vi.useRealTimers();
});

async function seedPrivateConvention(
  t: T,
  options: { capacity?: number; publish?: boolean; name?: string } = {},
) {
  const { organizationId } = await seedOrganizer(t);
  return await addPrivateConvention(t, organizationId, options);
}

async function addPrivateConvention(
  t: T,
  organizationId: Id<"organizations">,
  options: { capacity?: number; publish?: boolean; name?: string } = {},
) {
  const organizer = t.withIdentity(organizerIdentity);
  const conventionId: Id<"conventions"> = await organizer.mutation(
    api.conventions.lifecycle.createConvention,
    {
      organizationId,
      name: options.name ?? "Winter Gathering",
      startDate: START,
      endDate: END,
      playerCapacity: options.capacity ?? 100,
    },
  );
  await setVisibility(t, conventionId, "private");
  if (options.publish !== false) {
    await publish(t, conventionId);
  }
  const [ticket] = await organizer.query(
    api.conventions.ticketTypes.listTicketTypesForOrganizer,
    { conventionId, now: Date.now() },
  );
  const publicCode = (await t.run((ctx) =>
    ctx.db.get("conventions", conventionId),
  ))!.publicCode;
  return { organizationId, conventionId, publicCode, ticketTypeId: ticket._id };
}

async function setVisibility(
  t: T,
  conventionId: Id<"conventions">,
  visibility: "public" | "private",
) {
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.lifecycle.updateConventionVisibility, {
      conventionId,
      visibility,
    });
}

async function publish(t: T, conventionId: Id<"conventions">) {
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.lifecycle.publishConvention, { conventionId });
}

function manage(t: T, conventionId: Id<"conventions">) {
  const organizer = t.withIdentity(organizerIdentity);
  const args = { conventionId };
  return {
    get: () => organizer.query(api.conventions.invites.getInviteLink, args),
    create: () =>
      organizer.mutation(api.conventions.invites.createInviteLink, args),
    regenerate: () =>
      organizer.mutation(api.conventions.invites.regenerateInviteLink, args),
    disable: () =>
      organizer.mutation(api.conventions.invites.disableInviteLink, args),
  };
}

async function player(t: T, n: number) {
  await t.run((ctx) =>
    ctx.db.insert("users", {
      tokenIdentifier: playerIdentity(n).tokenIdentifier,
      publicCode: 100 + n,
      email: playerIdentity(n).email,
      name: playerIdentity(n).name,
      updatedAt: Date.now(),
    }),
  );
  return t.withIdentity(playerIdentity(n));
}

// Everything the public convention page reads, as one viewer sees it.
async function readPage(
  viewer: Pick<T, "query">,
  convention: { conventionId: Id<"conventions">; publicCode: string },
  inviteCode?: string,
) {
  const { conventionId, publicCode } = convention;
  const page = await viewer.query(
    api.conventions.lifecycle.getPublicConvention,
    { publicCode, inviteCode },
  );
  const tickets = await viewer.query(
    api.conventions.ticketTypes.listPublicTicketTypes,
    { conventionId, inviteCode, now: Date.now() },
  );
  const events = await viewer.query(
    api.conventions.events.listPublicChildEvents,
    {
      conventionId,
      inviteCode,
      paginationOpts: { numItems: 50, cursor: null },
    },
  );
  return {
    name: page?.convention.name ?? null,
    invited: page?.invited ?? null,
    tickets: tickets.map((ticket) => ticket.name),
    events: events.page.map((event) => event.name),
  };
}
const HIDDEN = { name: null, invited: null, tickets: [], events: [] };

async function addChild(
  t: T,
  conventionId: Id<"conventions">,
  name: string,
  visibility: "public" | "unlisted" | "private",
  options: { publish?: boolean } = {},
) {
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId = await organizer.mutation(
    api.conventions.events.createTournamentForConvention,
    {
      conventionId,
      name,
      playerCapacity: 8,
      format: "modern",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  if (options.publish !== false) {
    await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
      tournamentId,
    });
  }
  await organizer.mutation(
    api.tournaments.lifecycle.updateTournamentVisibility,
    { tournamentId, visibility },
  );
  const publicCode = (await t.run((ctx) =>
    ctx.db.get("tournaments", tournamentId),
  ))!.publicCode;
  return { tournamentId, publicCode };
}

test("the live code opens a private convention to a visitor, who signs in and takes a badge", async () => {
  const t = createConvexTest();
  const convention = await seedPrivateConvention(t);
  const { conventionId, ticketTypeId } = convention;
  await addChild(t, conventionId, "Main Event", "public");
  const code = await manage(t, conventionId).create();
  const visitor = await player(t, 1);
  const register = (inviteCode?: string) =>
    visitor.mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId,
      inviteCode,
    });

  // The public code alone, a wrong code, and a malformed one open nothing,
  // signed in or out, and register nobody.
  for (const bad of [undefined, WRONG_CODE, "not a code", ""]) {
    expect(await readPage(t, convention, bad)).toEqual(HIDDEN);
    expect(await readPage(visitor, convention, bad)).toEqual(HIDDEN);
    await expect(register(bad)).rejects.toThrow(NOT_OPEN);
  }

  const open = {
    name: "Winter Gathering",
    invited: true,
    tickets: ["General admission"],
    events: ["Main Event"],
  };
  expect(await readPage(t, convention, code)).toEqual(open);
  // As it reads when typed by hand from a dashed, lowercase copy.
  const typed = `${code.slice(0, 5)}-${code.slice(5)}`.toLowerCase();
  expect(await readPage(t, convention, typed)).toEqual(open);

  // Signed out, the code still registers nobody.
  await expect(
    t.mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId,
      inviteCode: code,
    }),
  ).rejects.toThrow("Not authenticated");

  await register(code);
  expect(
    (
      await visitor.query(api.conventions.registrations.getMyBadge, {
        conventionId,
      })
    )?.entryStatus,
  ).toBe("confirmed");
  // The badge now opens the page by itself.
  expect(await readPage(visitor, convention)).toEqual({
    ...open,
    invited: false,
  });
});

test("rotating and disabling end every earlier copy, and badge holders keep access", async () => {
  const t = createConvexTest();
  const convention = await seedPrivateConvention(t);
  const { conventionId, ticketTypeId } = convention;
  const link = manage(t, conventionId);
  const first = await link.create();
  const holder = await player(t, 1);
  const stranger = await player(t, 2);
  await holder.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId, inviteCode: first },
  );
  const expectDead = async (inviteCode: string) => {
    expect(await readPage(stranger, convention, inviteCode)).toEqual(HIDDEN);
    await expect(
      stranger.mutation(
        api.conventions.registrations.registerSelfForConvention,
        { conventionId, ticketTypeId, inviteCode },
      ),
    ).rejects.toThrow(NOT_OPEN);
  };

  const second = await link.regenerate();
  expect(second).not.toBe(first);
  expect(await link.get()).toEqual({ code: second });
  await expectDead(first);
  expect((await readPage(stranger, convention, second)).invited).toBe(true);

  await link.disable();
  expect(await link.get()).toBeNull();
  await expectDead(second);
  // Disabling twice is harmless, and re-enabling never revives an old code.
  await link.disable();
  const third = await link.create();
  await expectDead(first);
  await expectDead(second);
  await link.disable();
  await expectDead(third);

  // The holder's stale URL still opens, on the badge rather than the code.
  expect(await readPage(holder, convention, first)).toMatchObject({
    name: "Winter Gathering",
    invited: false,
  });
  const badge = await holder.query(api.conventions.registrations.getMyBadge, {
    conventionId,
  });
  expect(badge?.entryStatus).toBe("confirmed");
});

test("create answers an existing link and never rotates it", async () => {
  const t = createConvexTest();
  const { conventionId } = await seedPrivateConvention(t);
  const link = manage(t, conventionId);
  const code = await link.create();
  expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
  expect(await link.create()).toBe(code);
  expect(await link.get()).toEqual({ code });
});

test("only the organizing team manages the link, and staff need it for their own first badge", async () => {
  const t = createConvexTest();
  const convention = await seedPrivateConvention(t);
  const { organizationId, conventionId, ticketTypeId } = convention;
  const code = await manage(t, conventionId).create();
  const outsider = await player(t, 1);
  // A badge is not a management role.
  await outsider.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId, inviteCode: code },
  );
  const invites = api.conventions.invites;
  for (const viewer of [t, outsider]) {
    const refusal = viewer === t ? "Not authenticated" : "Unauthorized";
    await expect(
      viewer.query(invites.getInviteLink, { conventionId }),
    ).rejects.toThrow(refusal);
    for (const mutation of [
      invites.createInviteLink,
      invites.regenerateInviteLink,
      invites.disableInviteLink,
    ]) {
      await expect(viewer.mutation(mutation, { conventionId })).rejects.toThrow(
        refusal,
      );
    }
  }
  expect(await manage(t, conventionId).get()).toEqual({ code });

  const staff = await player(t, 2);
  const membershipId = await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_tokenIdentifier", (q) =>
        q.eq("tokenIdentifier", playerIdentity(2).tokenIdentifier),
      )
      .unique();
    return await ctx.db.insert("organizationMemberships", {
      organizationId,
      userId: user!._id,
      role: "staff",
      status: "active",
      updatedAt: Date.now(),
    });
  });
  expect(await staff.query(invites.getInviteLink, { conventionId })).toEqual({
    code,
  });
  // Staff can look without the code, but register under the players' rules.
  expect(await readPage(staff, convention)).toMatchObject({
    name: "Winter Gathering",
    invited: false,
  });
  await expect(
    staff.mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId,
    }),
  ).rejects.toThrow(NOT_OPEN);
  await t.run((ctx) => ctx.db.delete("organizationMemberships", membershipId));
  await expect(
    staff.query(invites.getInviteLink, { conventionId }),
  ).rejects.toThrow("Unauthorized");
});

test("the code opens its own convention only, never a private child event, and stays off /join", async () => {
  const t = createConvexTest();
  const convention = await seedPrivateConvention(t);
  const other = await addPrivateConvention(t, convention.organizationId, {
    name: "Other Gathering",
  });
  const code = await manage(t, convention.conventionId).create();
  await manage(t, other.conventionId).create();
  await addChild(t, convention.conventionId, "Open Event", "public");
  await addChild(t, convention.conventionId, "Quiet Event", "unlisted");
  await addChild(t, convention.conventionId, "Draft Event", "public", {
    publish: false,
  });
  const hidden = await addChild(
    t,
    convention.conventionId,
    "Secret Event",
    "private",
  );

  expect(await readPage(t, other, code)).toEqual(HIDDEN);
  const open = ["Open Event", "Quiet Event"];
  expect((await readPage(t, convention, code)).events).toEqual(open);

  // Neither the code nor the badge it leads to opens the private child.
  const visitor = await player(t, 1);
  await visitor.mutation(
    api.conventions.registrations.registerSelfForConvention,
    {
      conventionId: convention.conventionId,
      ticketTypeId: convention.ticketTypeId,
      inviteCode: code,
    },
  );
  for (const viewer of [t, visitor]) {
    expect(
      await viewer.query(api.tournaments.lifecycle.getPublicTournament, {
        publicCode: hidden.publicCode,
        inviteCode: code,
      }),
    ).toBeNull();
  }
  await expect(
    visitor.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId: hidden.tournamentId,
      inviteCode: code,
    }),
  ).rejects.toThrow("Tournament is not open for registration");
  expect((await readPage(visitor, convention)).events).toEqual(open);
  for (const joinCode of [code, convention.publicCode]) {
    expect(
      await visitor.query(api.tournaments.invites.resolveJoinCode, {
        code: joinCode,
      }),
    ).toBeNull();
  }
});

test("an invited visitor still needs the badge itself for a gated child event", async () => {
  const t = createConvexTest();
  const { conventionId, ticketTypeId } = await seedPrivateConvention(t);
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.lifecycle.updateConventionSetup, {
      conventionId,
      badgeRequiredForChildEvents: true,
    });
  const child = await addChild(t, conventionId, "Gated Event", "public");
  const code = await manage(t, conventionId).create();
  const visitor = await player(t, 1);
  const enter = () =>
    visitor.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId: child.tournamentId,
      inviteCode: code,
    });

  await expect(enter()).rejects.toThrow("requires a convention badge");
  // The child's page keeps the private parent unnamed until then.
  const page = await visitor.query(
    api.tournaments.lifecycle.getPublicTournament,
    { publicCode: child.publicCode, inviteCode: code },
  );
  expect(page).toMatchObject({ convention: null, badgeGate: "missing" });

  await visitor.mutation(
    api.conventions.registrations.registerSelfForConvention,
    { conventionId, ticketTypeId, inviteCode: code },
  );
  await enter();
});

test("the code overrides neither capacity, sale windows, nor a declined badge", async () => {
  const t = createConvexTest();
  const { conventionId, ticketTypeId } = await seedPrivateConvention(t, {
    capacity: 2,
  });
  const organizer = t.withIdentity(organizerIdentity);
  const code = await manage(t, conventionId).create();
  const register = (viewer: Pick<T, "mutation">) =>
    viewer.mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId,
      inviteCode: code,
    });
  const setTicket = (fields: { capacity?: number; saleEndDate?: number }) =>
    organizer.mutation(api.conventions.ticketTypes.updateTicketType, {
      ticketTypeId,
      name: "General admission",
      priceCents: 0,
      ...fields,
    });

  await register(await player(t, 1));
  const second = await player(t, 2);
  await setTicket({ capacity: 1 });
  await expect(register(second)).rejects.toThrow(/sold out/);
  await setTicket({ saleEndDate: Date.now() - 1000 });
  await expect(register(second)).rejects.toThrow(/sale/);
  await setTicket({});
  await register(second);
  await expect(register(await player(t, 3))).rejects.toThrow(
    "Convention badges are sold out",
  );

  // v1 flows never write "rejected", but the shared validator admits it.
  const declined = await player(t, 4);
  await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_tokenIdentifier", (q) =>
        q.eq("tokenIdentifier", playerIdentity(4).tokenIdentifier),
      )
      .unique();
    await ctx.db.insert("conventionRegistrations", {
      conventionId,
      participantId: await insertLinkedParticipant(ctx, user!._id),
      ticketTypeId,
      entryStatus: "rejected",
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
    await ctx.db.patch("conventions", conventionId, { playerCapacity: 10 });
  });
  await expect(register(declined)).rejects.toThrow("declined");
});

test("the code opens nothing before publication and registers nobody after completion", async () => {
  const t = createConvexTest();
  const convention = await seedPrivateConvention(t, { publish: false });
  const { conventionId, ticketTypeId } = convention;
  const code = await manage(t, conventionId).create();
  const visitor = await player(t, 1);
  const register = () =>
    visitor.mutation(api.conventions.registrations.registerSelfForConvention, {
      conventionId,
      ticketTypeId,
      inviteCode: code,
    });
  expect(await readPage(t, convention, code)).toEqual(HIDDEN);
  await expect(register()).rejects.toThrow(NOT_OPEN);

  await publish(t, conventionId);
  expect((await readPage(t, convention, code)).invited).toBe(true);

  await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.lifecycle.completeConvention, { conventionId });
  await expect(register()).rejects.toThrow(NOT_OPEN);
  // The page stays readable until the link is disabled, which stays possible.
  expect((await readPage(t, convention, code)).name).toBe("Winter Gathering");
  const link = manage(t, conventionId);
  await expect(link.regenerate()).rejects.toThrow(LOCKED);
  await link.disable();
  await expect(link.create()).rejects.toThrow(LOCKED);
  expect(await readPage(t, convention, code)).toEqual(HIDDEN);
});

test("cancelling a draft takes its prepared link with it", async () => {
  const t = createConvexTest();
  const convention = await seedPrivateConvention(t, { publish: false });
  const { conventionId } = convention;
  const link = manage(t, conventionId);
  const code = await link.create();
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.lifecycle.cancelConvention, { conventionId });
  expect(await readPage(t, convention, code)).toEqual(HIDDEN);
  expect(await link.get()).toBeNull();
  await expect(link.create()).rejects.toThrow(LOCKED);
});

test("a cancelled or removed badge still views and re-registers after the link is gone", async () => {
  const t = createConvexTest();
  const convention = await seedPrivateConvention(t);
  const { conventionId, ticketTypeId } = convention;
  const link = manage(t, conventionId);
  const inviteCode = await link.create();
  const badges = api.conventions.registrations;
  const quitter = await player(t, 1);
  const removed = await player(t, 2);
  const args = { conventionId, ticketTypeId };
  for (const viewer of [quitter, removed]) {
    await viewer.mutation(badges.registerSelfForConvention, {
      ...args,
      inviteCode,
    });
  }
  await quitter.mutation(badges.cancelMyBadge, { conventionId });
  const badge = await removed.query(badges.getMyBadge, { conventionId });
  await t
    .withIdentity(organizerIdentity)
    .mutation(badges.removeBadge, { registrationId: badge!._id });
  await link.disable();
  for (const viewer of [quitter, removed]) {
    expect((await readPage(viewer, convention)).name).toBe("Winter Gathering");
    await viewer.mutation(badges.registerSelfForConvention, args);
    expect(
      (await viewer.query(badges.getMyBadge, { conventionId }))?.entryStatus,
    ).toBe("confirmed");
  }
});

test("a link survives a spell as public, and deletion removes it in the first batch", async () => {
  const t = createConvexTest();
  const convention = await seedPrivateConvention(t);
  const { conventionId } = convention;
  const link = manage(t, conventionId);
  const code = await link.create();
  await setVisibility(t, conventionId, "public");
  expect(await readPage(t, convention)).toMatchObject({
    name: "Winter Gathering",
    invited: false,
  });
  await setVisibility(t, conventionId, "private");
  expect(await readPage(t, convention)).toEqual(HIDDEN);
  expect((await readPage(t, convention, code)).invited).toBe(true);

  // Enough history that deletion needs another batch: the convention document
  // is still there when the first one ends, and its link must not be.
  await t.run(async (ctx) => {
    const user = await ctx.db.query("users").first();
    for (let i = 0; i < 600; i += 1) {
      await ctx.db.insert("conventionAuditEvents", {
        conventionId,
        actorUserId: user!._id,
        actorName: "Organizer",
        actorRole: "organizer",
        event: { type: "convention_published" },
      });
    }
  });
  await t
    .withIdentity(organizerIdentity)
    .mutation(api.conventions.lifecycle.deleteConvention, { conventionId });
  expect(
    await t.run((ctx) => ctx.db.get("conventions", conventionId)),
  ).not.toBeNull();
  expect(await readPage(t, convention, code)).toEqual(HIDDEN);
  // Nor can a tab left open issue it another in between.
  await expect(link.create()).rejects.toThrow(LOCKED);
  await expect(link.regenerate()).rejects.toThrow(LOCKED);
  expect(
    await t.run((ctx) => ctx.db.query("conventionInvites").collect()),
  ).toEqual([]);
  await t.mutation(internal.conventions.lifecycle.continueDeleteConvention, {
    conventionId,
  });
  expect(
    await t.run((ctx) => ctx.db.get("conventions", conventionId)),
  ).toBeNull();
});
