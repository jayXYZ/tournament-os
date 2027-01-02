/// <reference types="vite/client" />

// Write-side transitions for the entry-status state machine (see CONTEXT.md
// "Entry Status" and model/roster.ts): the organizer review verbs — approve,
// reject, waitlist — and the player's own withdrawal through cancelEntry,
// alongside the register/cancel/restore paths that already exist. The
// admission-mode tests at the bottom cover the production way in
// (registerSelf filing a pending application when the tournament requires
// approval); the verb-focused tests above seed applications directly via
// ctx.db — the same shape registerSelf writes: an entry status, the
// review-queue flag on a pending one, and no participation status — so
// each transition is pinned independently of the filing path.
import { effectiveRegistrationStatus } from "@paper-pairings/shared/registration-status";
import type { TestConvex } from "convex-test";
import { expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { TournamentAuditEvent } from "./model/auditLog";
import { UserError } from "./model/errors";
import { registrationNameStamp } from "./model/registrations";
import schema from "./schema";
import type { RegistrationFilter } from "./validators";
import {
  organizerDrop,
  insertLinkedParticipant,
  organizerIdentity,
  playerIdentity,
  rejection,
  seedOrganizer,
  tournamentState,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

test("an organizer approves a pending application into a confirmed seat", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const registrationId = await seedApplication(t, tournamentId, 1, "pending");

  await organizer.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId,
  });

  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "confirmed",
    participationStatus: "active",
  });
  expect(await confirmedCount(t, tournamentId)).toBe(1);
  const approved = await auditEventsOfType(
    t,
    tournamentId,
    "registration_approved",
  );
  expect(approved).toHaveLength(1);
  expect(approved[0].actorRole).toBe("organizer");
  expect(approved[0].event.previousEntryStatus).toBe("pending");

  // A confirmed seat has nothing left to approve or waitlist.
  await expect(
    organizer.mutation(api.tournaments.registrations.approveRegistration, {
      registrationId,
    }),
  ).rejects.toThrow("Registration cannot be approved in its current state");
  await expect(
    organizer.mutation(api.tournaments.registrations.waitlistRegistration, {
      registrationId,
    }),
  ).rejects.toThrow("Registration cannot be waitlisted in its current state");
});

test("approving an application takes a seat, so capacity applies", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, { playerCapacity: 2 });
  const organizer = t.withIdentity(organizerIdentity);
  await registerPlayer(t, tournamentId, 1);
  await registerPlayer(t, tournamentId, 2);
  const applicationId = await seedApplication(t, tournamentId, 3, "pending");

  // A refusal written for the organizer travels as ConvexError data: prod
  // deployments redact a plain Error's message to "Server Error".
  const refusal = await rejection(
    organizer.mutation(api.tournaments.registrations.approveRegistration, {
      registrationId: applicationId,
    }),
  );
  expect(refusal).toBeInstanceOf(UserError);
  expect(refusal).toMatchObject({ data: "Tournament is at capacity" });
  // The refused approval left the application untouched.
  expect(await getRegistration(t, applicationId)).toMatchObject({
    entryStatus: "pending",
  });
  expect(await confirmedCount(t, tournamentId)).toBe(2);

  // The roster row composes the same capacity rule, so the menu never
  // offers the approval the verb just refused; parking or declining the
  // application takes no seat and stays available.
  const fullRows = await organizerRegistrationRows(t, tournamentId);
  expect(
    fullRows.find((row) => row.registration._id === applicationId),
  ).toMatchObject({
    approveEffect: null,
    waitlistEffect: "waitlist",
    rejectEffect: "decline",
  });

  // A freed seat reopens the approve action — the row and the verb move
  // together.
  await t
    .withIdentity(playerIdentity(2))
    .mutation(api.tournaments.registrations.cancelMyRegistration, {
      tournamentId,
    });
  const rows = await organizerRegistrationRows(t, tournamentId);
  expect(
    rows.find((row) => row.registration._id === applicationId),
  ).toMatchObject({ approveEffect: "pending" });
});

test("an organizer parks a pending application on the waitlist and later promotes it", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const registrationId = await seedApplication(t, tournamentId, 1, "pending");

  await organizer.mutation(api.tournaments.registrations.waitlistRegistration, {
    registrationId,
  });
  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "waitlisted",
  });
  // The waitlist holds no seat.
  expect(await confirmedCount(t, tournamentId)).toBe(0);
  expect(
    await auditEventsOfType(t, tournamentId, "registration_waitlisted"),
  ).toHaveLength(1);

  // Waitlisting is pending-only — an already-waitlisted row has nowhere to go.
  await expect(
    organizer.mutation(api.tournaments.registrations.waitlistRegistration, {
      registrationId,
    }),
  ).rejects.toThrow("Registration cannot be waitlisted in its current state");

  // Approval doubles as manual waitlist promotion.
  await organizer.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId,
  });
  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "confirmed",
    participationStatus: "active",
  });
  expect(await confirmedCount(t, tournamentId)).toBe(1);
  const approved = await auditEventsOfType(
    t,
    tournamentId,
    "registration_approved",
  );
  expect(approved).toHaveLength(1);
  expect(approved[0].event.previousEntryStatus).toBe("waitlisted");
});

test("a declined application blocks re-registration until an organizer approves it again", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const registrationId = await seedApplication(t, tournamentId, 1, "pending");

  await organizer.mutation(api.tournaments.registrations.rejectRegistration, {
    registrationId,
  });
  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "rejected",
  });
  expect(await confirmedCount(t, tournamentId)).toBe(0);
  const rejected = await auditEventsOfType(
    t,
    tournamentId,
    "registration_rejected",
  );
  expect(rejected).toHaveLength(1);
  expect(rejected[0].event.previousEntryStatus).toBe("pending");

  // The rejection stands against the player's own re-registration...
  await expect(
    t
      .withIdentity(playerIdentity(1))
      .mutation(api.tournaments.registrations.registerSelf, { tournamentId }),
  ).rejects.toThrow("Your registration was declined");
  // ...and rejecting again is a no-op state, not a second decision.
  await expect(
    organizer.mutation(api.tournaments.registrations.rejectRegistration, {
      registrationId,
    }),
  ).rejects.toThrow("Registration cannot be rejected in its current state");

  // approveEntry is the sanctioned reversal.
  await organizer.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId,
  });
  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "confirmed",
    participationStatus: "active",
  });
  expect(await confirmedCount(t, tournamentId)).toBe(1);
});

test("rejecting a confirmed player releases the seat and bars re-entry", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const registrationId = await registerPlayer(t, tournamentId, 1);
  expect(await confirmedCount(t, tournamentId)).toBe(1);

  await organizer.mutation(api.tournaments.registrations.rejectRegistration, {
    registrationId,
  });

  const row = await getRegistration(t, registrationId);
  expect(row).toMatchObject({ entryStatus: "rejected" });
  // A rejected entry carries no competitive state.
  expect(row?.participationStatus).toBeUndefined();
  expect(await confirmedCount(t, tournamentId)).toBe(0);
  const rejected = await auditEventsOfType(
    t,
    tournamentId,
    "registration_rejected",
  );
  expect(rejected).toHaveLength(1);
  expect(rejected[0].event.previousEntryStatus).toBe("confirmed");

  await expect(
    t
      .withIdentity(playerIdentity(1))
      .mutation(api.tournaments.registrations.registerSelf, { tournamentId }),
  ).rejects.toThrow("Your registration was declined");
});

test("rejecting a confirmed row with a preserved drop is refused, keeping the record", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const registrationId = await registerPlayer(t, tournamentId, 1);
  // A round-one rewind preserves a drop into the reopened registration
  // lifecycle (see registrationDropEffect); stamp the row the way one leaves
  // it.
  await t.run(async (ctx) => {
    await ctx.db.patch("tournamentRegistrations", registrationId, {
      participationStatus: "dropped",
    });
  });

  // A rejection's reversal (approveEntry) re-admits to active play, so
  // rejecting this row would flatten the preserved drop on a round trip —
  // the arm is closed for non-active players.
  await expect(
    organizer.mutation(api.tournaments.registrations.rejectRegistration, {
      registrationId,
    }),
  ).rejects.toThrow("Registration cannot be rejected in its current state");
  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "confirmed",
    participationStatus: "dropped",
  });
  expect(await confirmedCount(t, tournamentId)).toBe(1);

  // The sanctioned removal instead: cancelling releases the held seat, and
  // rejecting the cancelled row still bars re-entry.
  await organizerDrop(organizer, registrationId);
  await organizer.mutation(api.tournaments.registrations.rejectRegistration, {
    registrationId,
  });
  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "rejected",
  });
  expect(await confirmedCount(t, tournamentId)).toBe(0);
});

test("rejecting a cancelled row closes the standing invitation into a private event", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const player = t.withIdentity(playerIdentity(1));
  const registrationId = await registerPlayer(t, tournamentId, 1);
  await player.mutation(api.tournaments.registrations.cancelMyRegistration, {
    tournamentId,
  });
  await organizer.mutation(
    api.tournaments.lifecycle.updateTournamentVisibility,
    {
      tournamentId,
      visibility: "private",
    },
  );

  // The cancelled row is the standing invitation back in (see registerSelf) —
  // exactly what rejecting it must revoke.
  await organizer.mutation(api.tournaments.registrations.rejectRegistration, {
    registrationId,
  });

  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "rejected",
  });
  // The cancellation already released the seat; the bar releases nothing.
  expect(await confirmedCount(t, tournamentId)).toBe(0);
  const rejected = await auditEventsOfType(
    t,
    tournamentId,
    "registration_rejected",
  );
  expect(rejected).toHaveLength(1);
  expect(rejected[0].event.previousEntryStatus).toBe("cancelled");
  await expect(
    player.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    }),
  ).rejects.toThrow("Your registration was declined");
});

test("a player withdraws their own application without touching the seat count", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  await registerPlayer(t, tournamentId, 1);
  const pendingId = await seedApplication(t, tournamentId, 2, "pending");
  const waitlistedId = await seedApplication(t, tournamentId, 3, "waitlisted");

  for (const [playerNumber, registrationId] of [
    [2, pendingId],
    [3, waitlistedId],
  ] as const) {
    await t
      .withIdentity(playerIdentity(playerNumber))
      .mutation(api.tournaments.registrations.cancelMyRegistration, {
        tournamentId,
      });
    expect(await getRegistration(t, registrationId)).toMatchObject({
      entryStatus: "cancelled",
    });
  }
  // Neither application held a seat, so only player 1's remains counted.
  expect(await confirmedCount(t, tournamentId)).toBe(1);
  const cancelled = await auditEventsOfType(
    t,
    tournamentId,
    "registration_cancelled",
  );
  expect(cancelled).toHaveLength(2);
  expect(cancelled.every((row) => row.actorRole === "player")).toBe(true);
});

test("entry review is organizer-only and closed outside the registration lifecycle", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const registrationId = await seedApplication(t, tournamentId, 1, "pending");

  // The applicant's own identity holds no organization membership, so every
  // review mutation refuses before reaching the verb — a player can never
  // decide their own (or anyone's) application.
  const outsider = t.withIdentity(playerIdentity(1));
  for (const mutationRef of [
    api.tournaments.registrations.approveRegistration,
    api.tournaments.registrations.rejectRegistration,
    api.tournaments.registrations.waitlistRegistration,
  ]) {
    await expect(
      outsider.mutation(mutationRef, { registrationId }),
    ).rejects.toThrow("Unauthorized");
  }

  // Admission decisions exist only while registration is open. The lifecycle
  // is stamped directly: the verbs read nothing else, and starting a real
  // event here would drag in pairing setup this test doesn't exercise.
  await t.run(async (ctx) => {
    await ctx.db.patch("tournaments", tournamentId, {
      lifecycle: "in_progress",
    });
  });
  const organizer = t.withIdentity(organizerIdentity);
  await expect(
    organizer.mutation(api.tournaments.registrations.approveRegistration, {
      registrationId,
    }),
  ).rejects.toThrow("Registration cannot be approved in its current state");
  await expect(
    organizer.mutation(api.tournaments.registrations.rejectRegistration, {
      registrationId,
    }),
  ).rejects.toThrow("Registration cannot be rejected in its current state");
  await expect(
    organizer.mutation(api.tournaments.registrations.waitlistRegistration, {
      registrationId,
    }),
  ).rejects.toThrow("Registration cannot be waitlisted in its current state");
  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "pending",
  });
});

test("registerSelf files a pending application when the tournament requires approval", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    registrationRequiresApproval: true,
  });

  await insertPlayerUser(t, 1);
  const player = t.withIdentity(playerIdentity(1));
  const registrationId = await player.mutation(
    api.tournaments.registrations.registerSelf,
    { tournamentId },
  );

  // An application, not a seat: pending, no competitive state, no count.
  const row = await getRegistration(t, registrationId);
  expect(row).toMatchObject({ entryStatus: "pending" });
  expect(row?.participationStatus).toBeUndefined();
  expect(await confirmedCount(t, tournamentId)).toBe(0);
  const requested = await auditEventsOfType(
    t,
    tournamentId,
    "registration_requested",
  );
  expect(requested).toHaveLength(1);
  expect(requested[0].actorRole).toBe("player");
  expect(
    await auditEventsOfType(t, tournamentId, "player_registered"),
  ).toHaveLength(0);

  // The player sees where they stand: their own registration query returns
  // the pending row, their home listing keeps the event findable, and a
  // second submission is refused as the live application it would duplicate.
  const myRegistration = await player.query(
    api.tournaments.registrations.getMyRegistration,
    { tournamentId },
  );
  expect(myRegistration).toMatchObject({ entryStatus: "pending" });
  const { page: listed } = await player.query(
    api.tournaments.registrations.listMyTournaments,
    { paginationOpts: { cursor: null, numItems: 25 } },
  );
  expect(listed).toHaveLength(1);
  expect(listed[0].registration._id).toBe(registrationId);
  await expect(
    player.mutation(api.tournaments.registrations.registerSelf, {
      tournamentId,
    }),
  ).rejects.toThrow("Your registration is pending review");

  // Approval turns the application into the seat registerSelf would have
  // taken directly in open admission.
  await organizer.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId,
  });
  expect(await getRegistration(t, registrationId)).toMatchObject({
    entryStatus: "confirmed",
    participationStatus: "active",
  });
  expect(await confirmedCount(t, tournamentId)).toBe(1);
});

test("re-registering a cancelled row under approval files a fresh application, not a seat", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const registrationId = await registerPlayer(t, tournamentId, 1);
  const player = t.withIdentity(playerIdentity(1));
  await player.mutation(api.tournaments.registrations.cancelMyRegistration, {
    tournamentId,
  });
  expect(await confirmedCount(t, tournamentId)).toBe(0);

  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    registrationRequiresApproval: true,
  });

  // The cancelled row is reused, but a released seat is no shortcut past
  // review: the entry re-enters as pending and takes no seat until approved.
  const reusedId = await player.mutation(
    api.tournaments.registrations.registerSelf,
    { tournamentId },
  );
  expect(reusedId).toBe(registrationId);
  const row = await getRegistration(t, registrationId);
  expect(row).toMatchObject({ entryStatus: "pending" });
  expect(row?.participationStatus).toBeUndefined();
  expect(await confirmedCount(t, tournamentId)).toBe(0);
});

test("a full event refuses new applications like new registrations", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, { playerCapacity: 2 });
  await registerPlayer(t, tournamentId, 1);
  await registerPlayer(t, tournamentId, 2);
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    registrationRequiresApproval: true,
  });

  await insertPlayerUser(t, 3);
  await expect(
    t
      .withIdentity(playerIdentity(3))
      .mutation(api.tournaments.registrations.registerSelf, { tournamentId }),
  ).rejects.toThrow("Tournament is at capacity");
});

test("applications gate on confirmed seats, not on other applications", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, { playerCapacity: 2 });
  await registerPlayer(t, tournamentId, 1);
  const organizer = t.withIdentity(organizerIdentity);
  await organizer.mutation(api.tournaments.lifecycle.updateTournamentSetup, {
    tournamentId,
    registrationRequiresApproval: true,
  });

  // One seat left, two applications: both are accepted, because an
  // application holds no seat and pending rows never gate each other. The
  // seat binds where it is taken — approval — and ordered promotion of the
  // overflow is the waitlist-promotion item.
  for (const playerNumber of [2, 3] as const) {
    await insertPlayerUser(t, playerNumber);
    const filedId = await t
      .withIdentity(playerIdentity(playerNumber))
      .mutation(api.tournaments.registrations.registerSelf, { tournamentId });
    expect(await getRegistration(t, filedId)).toMatchObject({
      entryStatus: "pending",
    });
  }
  expect(await confirmedCount(t, tournamentId)).toBe(1);
});

test("the organizer roster filters by status, in the list and in search", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  // Two confirmed seats, then two applications and a waitlisted row, so an
  // unfiltered walk mixes every state and a pending filter has both rows to
  // find — and one confirmed row to leave out.
  await registerPlayer(t, tournamentId, 1);
  await registerPlayer(t, tournamentId, 2);
  const pendingIds = [
    await seedApplication(t, tournamentId, 3, "pending"),
    await seedApplication(t, tournamentId, 4, "pending"),
  ];
  const waitlistedId = await seedApplication(t, tournamentId, 5, "waitlisted");

  // Unfiltered: the whole history.
  expect(await organizerRegistrationRows(t, tournamentId)).toHaveLength(5);

  // Filtered to pending: exactly the applications awaiting review, newest
  // first, each carrying its approve projection so the queue acts in place.
  const pending = await organizerRegistrationRows(
    t,
    tournamentId,
    "awaiting_review",
  );
  expect(pending.map((row) => row.registration._id)).toEqual(
    [...pendingIds].reverse(),
  );
  expect(pending.every((row) => row.approveEffect === "pending")).toBe(true);

  const waitlisted = await organizerRegistrationRows(
    t,
    tournamentId,
    "waitlisted",
  );
  expect(waitlisted.map((row) => row.registration._id)).toEqual([waitlistedId]);

  // A participation status pins the confirmed prefix too: "active" is the
  // two seated players, and none of the applications.
  const active = await organizerRegistrationRows(t, tournamentId, "active");
  expect(
    active.map((row) => effectiveRegistrationStatus(row.registration)),
  ).toEqual(["active", "active"]);

  // Search composes with the filter: every seeded name matches "Player",
  // but under the pending filter only the applications come back.
  const searched = await organizer.query(
    api.tournaments.registrations.searchRegistrations,
    { tournamentId, search: "Player", filter: "awaiting_review" },
  );
  expect(new Set(searched.map((row) => row.registration._id))).toEqual(
    new Set(pendingIds),
  );
  const unfilteredSearch = await organizer.query(
    api.tournaments.registrations.searchRegistrations,
    { tournamentId, search: "Player" },
  );
  expect(unfilteredSearch).toHaveLength(5);

  // The filter tracks state changes: approving an application moves it out
  // of the pending queue, and deciding the last one empties the queue.
  await organizer.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId: pendingIds[0],
  });
  const afterApproval = await organizerRegistrationRows(
    t,
    tournamentId,
    "awaiting_review",
  );
  expect(afterApproval.map((row) => row.registration._id)).toEqual([
    pendingIds[1],
  ]);
  await organizer.mutation(api.tournaments.registrations.rejectRegistration, {
    registrationId: pendingIds[1],
  });
  expect(
    await organizerRegistrationRows(t, tournamentId, "awaiting_review"),
  ).toEqual([]);
  // The decided rows did not vanish — they moved to their new filters.
  expect(
    (await organizerRegistrationRows(t, tournamentId, "confirmed")).map(
      (row) => row.registration._id,
    ),
  ).toContain(pendingIds[0]);
  expect(
    (await organizerRegistrationRows(t, tournamentId, "rejected")).map(
      (row) => row.registration._id,
    ),
  ).toEqual([pendingIds[1]]);
});

test("a filtered list pages newest-first by cursor, whatever the participation status", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const confirmedIds = [
    await registerPlayer(t, tournamentId, 1),
    await registerPlayer(t, tournamentId, 2),
    await registerPlayer(t, tournamentId, 3),
  ];
  // The middle seat changes participation status. Were the filtered walk
  // keyed on participationStatus (as the roster's other index is), this row
  // would regroup to one end of the list instead of staying in its
  // registration slot. Stamped directly: a real drop before play would
  // cancel the entry (registrationDropEffect), leaving no confirmed row to
  // misplace.
  await t.run(async (ctx) => {
    await ctx.db.patch("tournamentRegistrations", confirmedIds[1], {
      participationStatus: "dropped",
    });
  });
  const newestFirst = [...confirmedIds].reverse();

  expect(
    (await organizerRegistrationRows(t, tournamentId, "confirmed")).map(
      (row) => row.registration._id,
    ),
  ).toEqual(newestFirst);

  // The same order survives a cursor walk one row at a time: each page picks
  // up exactly where the previous continueCursor left off, and the walk ends
  // where the rows do.
  const walked: Array<Id<"tournamentRegistrations">> = [];
  let cursor: string | null = null;
  for (let page = 0; page < 10; page += 1) {
    // Annotated so the cursor fed back in below doesn't make the page's
    // type circular.
    const result: {
      page: Array<{ registration: Doc<"tournamentRegistrations"> }>;
      isDone: boolean;
      continueCursor: string;
    } = await organizer.query(
      api.tournaments.registrations.listRegistrationPage,
      {
        tournamentId,
        filter: "confirmed",
        paginationOpts: { numItems: 1, cursor },
      },
    );
    walked.push(...result.page.map((row) => row.registration._id));
    if (result.isDone) {
      break;
    }
    cursor = result.continueCursor;
  }
  expect(walked).toEqual(newestFirst);

  // A page beyond the organizer list ceiling is refused rather than quietly
  // resized: paginationOpts must reach the walk unchanged.
  await expect(
    organizer.query(api.tournaments.registrations.listRegistrationPage, {
      tournamentId,
      paginationOpts: { numItems: 101, cursor: null },
    }),
  ).rejects.toThrow("Page size must be between 1 and 100");
});

test("the pending-review count follows the queue and caps as a badge", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t, { playerCapacity: 200 });
  const organizer = t.withIdentity(organizerIdentity);
  const count = async () =>
    await organizer.query(api.tournaments.registrations.getPendingReviewCount, {
      tournamentId,
    });

  expect(await count()).toEqual({ count: 0, capped: false });

  // Only pending rows count: a confirmed seat and a waitlisted application
  // are not awaiting a decision.
  await registerPlayer(t, tournamentId, 1);
  await seedApplication(t, tournamentId, 2, "waitlisted");
  const pendingIds = [
    await seedApplication(t, tournamentId, 3, "pending"),
    await seedApplication(t, tournamentId, 4, "pending"),
  ];
  expect(await count()).toEqual({ count: 2, capped: false });

  // Deciding an application takes it off the count, either way.
  await organizer.mutation(api.tournaments.registrations.approveRegistration, {
    registrationId: pendingIds[0],
  });
  expect(await count()).toEqual({ count: 1, capped: false });
  await organizer.mutation(api.tournaments.registrations.rejectRegistration, {
    registrationId: pendingIds[1],
  });
  expect(await count()).toEqual({ count: 0, capped: false });

  // Past the badge cap the count stops at the cap and says so, reading at
  // most one row beyond it rather than the whole queue.
  await seedApplications(t, tournamentId, 100, 198, "pending");
  expect(await count()).toEqual({ count: 99, capped: false });
  await seedApplications(t, tournamentId, 199, 199, "pending");
  expect(await count()).toEqual({ count: 99, capped: true });

  // The count is organizer-only, like the roster it summarizes.
  await expect(
    t
      .withIdentity(playerIdentity(1))
      .query(api.tournaments.registrations.getPendingReviewCount, {
        tournamentId,
      }),
  ).rejects.toThrow("Unauthorized");
});

test("the pending-review count is zero once the tournament leaves registration", async () => {
  const t = createConvexTest();
  const { tournamentId } = await seedOpenTournament(t);
  const organizer = t.withIdentity(organizerIdentity);
  const count = async () =>
    await organizer.query(api.tournaments.registrations.getPendingReviewCount, {
      tournamentId,
    });
  const pendingId = await seedApplication(t, tournamentId, 1, "pending");
  expect(await count()).toEqual({ count: 1, capped: false });

  // The event starts with the application undecided (stamped directly, as
  // the lifecycle test above does). The row is still pending — and the
  // filter still lists it — but approve, reject, and waitlist are all gone,
  // so the badge stops advertising work the organizer cannot do.
  await t.run(async (ctx) => {
    await ctx.db.patch("tournaments", tournamentId, {
      lifecycle: "in_progress",
    });
  });
  expect(await count()).toEqual({ count: 0, capped: false });
  const listed = await organizerRegistrationRows(
    t,
    tournamentId,
    "awaiting_review",
  );
  expect(listed.map((row) => row.registration._id)).toEqual([pendingId]);
  expect(listed[0]).toMatchObject({
    approveEffect: null,
    rejectEffect: null,
    waitlistEffect: null,
  });
});

// A published tournament sitting in the "upcoming" lifecycle — the only
// lifecycle in which entry decisions exist.
async function seedOpenTournament(
  t: TestConvex<typeof schema>,
  options: { playerCapacity?: number } = {},
) {
  const { organizationId } = await seedOrganizer(t, 1000);
  const organizer = t.withIdentity(organizerIdentity);
  const tournamentId: Id<"tournaments"> = await organizer.mutation(
    api.tournaments.lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Entry Review Event",
      startDate: Date.now(),
      playerCapacity: options.playerCapacity ?? 8,
      format: "standard",
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" }],
    },
  );
  await organizer.mutation(api.tournaments.lifecycle.publishTournament, {
    tournamentId,
  });
  return { tournamentId, organizationId };
}

// Seeds the player's user and registers them through the real self-serve
// path, so the row and the seat counter are exactly what production writes.
async function registerPlayer(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  playerNumber: number,
): Promise<Id<"tournamentRegistrations">> {
  await insertPlayerUser(t, playerNumber);
  return await t
    .withIdentity(playerIdentity(playerNumber))
    .mutation(api.tournaments.registrations.registerSelf, { tournamentId });
}

// Seeds an application row — a registration in a review-flow entry state,
// carrying no participation status and holding no seat — the shape the
// future admission-mode flow will create.
async function seedApplication(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  playerNumber: number,
  entryStatus: "pending" | "waitlisted",
): Promise<Id<"tournamentRegistrations">> {
  const userId = await insertPlayerUser(t, playerNumber);
  return await t.run(async (ctx) => {
    const tournament = await ctx.db.get("tournaments", tournamentId);
    if (!tournament) {
      throw new Error("Tournament not found in test setup");
    }
    const participantId = await insertLinkedParticipant(ctx, userId);
    const now = Date.now();
    return await ctx.db.insert("tournamentRegistrations", {
      tournamentId,
      participantId,
      tournamentStartDate: tournament.startDate,
      entryStatus,
      ...(entryStatus === "pending" ? { awaitingReview: true as const } : {}),
      ...registrationNameStamp(playerIdentity(playerNumber)),
      createdAt: now,
      tiebreakRandom: playerNumber,
      updatedAt: now,
    });
  });
}

// seedApplication for a numbered range of players in one transaction — the
// volume the badge cap needs, without a round trip per row.
async function seedApplications(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  firstPlayerNumber: number,
  lastPlayerNumber: number,
  entryStatus: "pending" | "waitlisted",
): Promise<void> {
  await t.run(async (ctx) => {
    const tournament = await ctx.db.get("tournaments", tournamentId);
    if (!tournament) {
      throw new Error("Tournament not found in test setup");
    }
    for (
      let playerNumber = firstPlayerNumber;
      playerNumber <= lastPlayerNumber;
      playerNumber += 1
    ) {
      const identity = playerIdentity(playerNumber);
      const userId = await ctx.db.insert("users", {
        tokenIdentifier: identity.tokenIdentifier,
        publicCode: playerNumber,
        email: identity.email,
        name: identity.name,
        updatedAt: Date.now(),
      });
      const participantId = await insertLinkedParticipant(ctx, userId);
      const now = Date.now();
      await ctx.db.insert("tournamentRegistrations", {
        tournamentId,
        participantId,
        tournamentStartDate: tournament.startDate,
        entryStatus,
        ...(entryStatus === "pending" ? { awaitingReview: true as const } : {}),
        ...registrationNameStamp(identity),
        createdAt: now,
        tiebreakRandom: playerNumber,
        updatedAt: now,
      });
    }
  });
}

async function insertPlayerUser(
  t: TestConvex<typeof schema>,
  playerNumber: number,
): Promise<Id<"users">> {
  const identity = playerIdentity(playerNumber);
  return await t.run(async (ctx) => {
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      publicCode: playerNumber,
      email: identity.email,
      name: identity.name,
      updatedAt: Date.now(),
    });
  });
}

async function getRegistration(
  t: TestConvex<typeof schema>,
  registrationId: Id<"tournamentRegistrations">,
): Promise<Doc<"tournamentRegistrations"> | null> {
  return await t.run(
    async (ctx) => await ctx.db.get("tournamentRegistrations", registrationId),
  );
}

// The roster rows exactly as the organizer's Registrations tab receives
// them, review-action projections included — the whole history, or one
// slice of it (an entry status, or the review queue), as the tab's filter
// would ask.
async function organizerRegistrationRows(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  filter?: RegistrationFilter,
) {
  const page = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.registrations.listRegistrationPage, {
      tournamentId,
      filter,
      paginationOpts: { numItems: 100, cursor: null },
    });
  return page.page;
}

async function confirmedCount(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
): Promise<number> {
  const tournament = await t.run(
    async (ctx) => await tournamentState(ctx, tournamentId),
  );
  if (!tournament) {
    throw new Error("Tournament not found");
  }
  return tournament.confirmedRegistrationCount;
}

// Typed over the event union so callers read event-specific fields (e.g.
// previousEntryStatus) straight off the narrowed result.
async function auditEventsOfType<T extends TournamentAuditEvent["type"]>(
  t: TestConvex<typeof schema>,
  tournamentId: Id<"tournaments">,
  type: T,
) {
  const page = await t
    .withIdentity(organizerIdentity)
    .query(api.tournaments.auditLog.listAuditEvents, {
      tournamentId,
      paginationOpts: { numItems: 100, cursor: null },
    });
  return page.page.filter(
    (
      row,
    ): row is (typeof page.page)[number] & {
      event: Extract<TournamentAuditEvent, { type: T }>;
    } => row.event.type === type,
  );
}
