import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import type { FunctionArgs } from "convex/server";

import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  cancelRegistrationAsPlayer,
  organizerIdentity,
  playOutCurrentRound,
  playerIdentity,
  reviewAndDrop,
  reviewRosterRow,
  seedOrganizer,
  wholeDay,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Registration is stored apart from the lifecycle (CONTEXT.md "Registration",
// ADR 0005): who opens and closes it, what starting and undoing do to it, and
// what an upcoming event still allows while it is closed.

const {
  adjudication,
  conduct,
  draft,
  entrantImport,
  lifecycle,
  registrations,
  rounds,
} = api.tournaments;
const HOUR = 60 * 60 * 1000;
const NOW = Date.parse("2027-03-01T12:00Z");
const START = NOW + 72 * HOUR;
const OPENS = NOW + 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

async function setup(
  options: {
    format?: "standard" | "draft";
    onDemand?: boolean;
    playerCapacity?: number;
    publish?: boolean;
    players?: number;
    settings?: {
      automaticWaitlist?: boolean;
      registrationRequiresApproval?: boolean;
    };
  } = {},
) {
  const { format = "standard", players = 0 } = options;
  const t = createConvexTest();
  const { organizationId } = await seedOrganizer(t);
  const owner = t.withIdentity(organizerIdentity);
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Friday Night",
      ...(options.onDemand
        ? { onDemand: wholeDay(NOW) }
        : { startDate: START }),
      playerCapacity: options.playerCapacity ?? 8,
      format,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  const event = { tournamentId };
  if (options.settings)
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      ...options.settings,
    });
  const publish = (registration?: Choice) =>
    owner.mutation(lifecycle.publishTournament, { ...event, registration });
  if (options.publish !== false) await publish();
  const player = (n: number) => t.withIdentity(playerIdentity(n));
  const join = (n: number) =>
    player(n).mutation(registrations.registerSelf, event);
  for (let n = 1; n <= players; n++) await join(n);
  const set = (registration: Choice) =>
    owner.mutation(lifecycle.setRegistration, { ...event, registration });
  const read = async (id = tournamentId) => {
    const row = (await t.run((ctx) => ctx.db.get("tournaments", id)))!;
    return [row.lifecycle, row.registration, row.registrationOpensAt];
  };
  const board = () => owner.query(rounds.getPairingsBoard, event);
  const advance = async () =>
    owner.mutation(rounds.advance, {
      ...event,
      expectedTarget: (await board()).advanceTarget,
    });
  const undoDraft = async () => {
    const { tournament, phases } = await board();
    return owner.mutation(draft.undoDraft, {
      phaseId: phases[0].phase._id,
      expectedRevision: tournament.progressionRevision ?? 0,
    });
  };
  const rewind = () => owner.mutation(rounds.rewindLatestRound, event);
  // Runs the jobs due at `time` and what they queue.
  const reach = async (time: number) => {
    vi.advanceTimersByTime(Math.max(0, time - Date.now()));
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(1);
      await t.finishInProgressScheduledFunctions();
    }
  };
  const openings = (opensAt: number) =>
    t.mutation(internal.tournaments.lifecycle.openScheduledRegistration, {
      ...event,
      opensAt,
    });
  const changes = () =>
    t.run(async (ctx) =>
      (
        await ctx.db
          .query("tournamentAuditEvents")
          .withIndex("by_tournamentId", (q) =>
            q.eq("tournamentId", tournamentId),
          )
          .take(100)
      ).flatMap(({ event: change, actorRole }) =>
        change.type === "registration_changed"
          ? [[actorRole, change.registration, change.opensAt ?? null]]
          : [],
      ),
    );
  const status = async (n: number) =>
    (await player(n).query(registrations.getMyRegistration, event))
      ?.entryStatus;
  return {
    t,
    owner,
    organizationId,
    event,
    publish,
    player,
    join,
    set,
    read,
    board,
    advance,
    undoDraft,
    rewind,
    reach,
    openings,
    changes,
    status,
  };
}

type Choice = "open" | "closed" | { opensAt: number };
const closed = (state: string) => [state, "closed", undefined];
const open = ["upcoming", "open", undefined];

describe("starting and undoing", () => {
  test("a non-draft event closes registration at round one and rewinds to upcoming", async () => {
    const { advance, rewind, read, join, set } = await setup({ players: 4 });
    expect(await read()).toEqual(open);
    await advance();
    expect(await read()).toEqual(closed("in_progress"));
    await expect(set("open")).rejects.toThrow("while the event is upcoming");

    await rewind();
    expect(await read()).toEqual(closed("upcoming"));
    await expect(join(5)).rejects.toThrow();
    await set("open");
    await join(5);
    await advance();
    expect(await read()).toEqual(closed("in_progress"));
  });

  test("seating a draft starts the event, and undoing it returns to upcoming", async () => {
    const { advance, undoDraft, read, board, join } = await setup({
      format: "draft",
      players: 8,
    });
    await advance();
    expect(await read()).toEqual(closed("in_progress"));
    expect((await board()).nextStep.kind).toBe("startDeckBuilding");
    await undoDraft();
    expect(await read()).toEqual(closed("upcoming"));
    await expect(join(9)).rejects.toThrow();
  });

  test("rewinding round one of a draft keeps the event in progress until the draft is undone", async () => {
    const { advance, rewind, undoDraft, read, board } = await setup({
      format: "draft",
      players: 8,
    });
    await advance();
    await advance();
    await advance();
    await rewind();
    expect(await read()).toEqual(closed("in_progress"));
    expect((await board()).nextStep.kind).toBe("startTournament");
    await undoDraft();
    expect(await read()).toEqual(closed("upcoming"));
  });

  test("starting discards a scheduled opening, and its job can't reopen an undone event", async () => {
    const { owner, event, advance, rewind, read, set, reach } = await setup();
    await set({ opensAt: OPENS });
    for (const displayName of ["Ana", "Ben"])
      await owner.mutation(registrations.addGuest, { ...event, displayName });
    await advance();
    expect(await read()).toEqual(closed("in_progress"));
    await rewind();
    await reach(OPENS);
    expect(await read()).toEqual(closed("upcoming"));
  });
});

describe("opening and closing by hand", () => {
  test("each change is recorded once, and only an organizer can make it", async () => {
    const { set, read, changes, player, event } = await setup();
    await expect(
      player(1).mutation(lifecycle.setRegistration, {
        ...event,
        registration: "closed",
      }),
    ).rejects.toThrow();
    await set("closed");
    await set("closed");
    expect(await read()).toEqual(closed("upcoming"));
    await set("open");
    expect(await read()).toEqual(open);
    expect(await changes()).toEqual([
      ["organizer", "closed", null],
      ["organizer", "open", null],
    ]);
  });

  test("an unpublished, cancelled, or registration-only event can't be changed this way", async () => {
    const unpublished = await setup({ publish: false });
    await expect(unpublished.set("open")).rejects.toThrow("upcoming");
    const { owner, organizationId, event, set, read } = await setup();
    await owner.mutation(lifecycle.cancelTournament, event);
    expect(await read()).toEqual(closed("cancelled"));
    await expect(set("open")).rejects.toThrow("upcoming");

    const only = {
      tournamentId: await owner.mutation(lifecycle.createRegistrationEvent, {
        organizationId,
        name: "Side event",
        startDate: START,
        playerCapacity: 8,
      }),
    };
    await owner.mutation(lifecycle.publishTournament, {
      ...only,
      registration: "closed",
    });
    const change = (registration: Choice) =>
      owner.mutation(lifecycle.setRegistration, { ...only, registration });
    await change("open");
    await expect(change("closed")).rejects.toThrow("completes this event");
    await owner.mutation(registrations.addGuest, {
      ...only,
      displayName: "Ana",
    });
    await owner.mutation(lifecycle.closeRegistration, {
      ...only,
      expectedCount: 1,
    });
    expect(await read(only.tournamentId)).toEqual(closed("completed"));
  });
});

describe("a scheduled opening", () => {
  test("opens at its time, recorded as the system's change", async () => {
    const { set, read, reach, join, changes } = await setup();
    await set({ opensAt: OPENS });
    expect(await read()).toEqual(["upcoming", "closed", OPENS]);
    await reach(OPENS - HOUR);
    await expect(join(1)).rejects.toThrow();
    await reach(OPENS);
    expect(await read()).toEqual(open);
    await join(1);
    expect(await changes()).toEqual([
      ["organizer", "closed", OPENS],
      ["system", "open", null],
    ]);
  });

  test("a changed or cleared time leaves a job that does nothing", async () => {
    const { set, read, reach, openings } = await setup();
    await set({ opensAt: OPENS });
    await set({ opensAt: OPENS + HOUR });
    await reach(OPENS);
    expect(await read()).toEqual(["upcoming", "closed", OPENS + HOUR]);
    await set("closed");
    await reach(OPENS + HOUR);
    expect(await read()).toEqual(closed("upcoming"));

    await set({ opensAt: OPENS + 2 * HOUR });
    await set("open");
    await set("closed");
    await openings(OPENS + 2 * HOUR);
    expect(await read()).toEqual(closed("upcoming"));
  });

  test("a time that has passed opens at once, and one after the start is refused", async () => {
    const { owner, event, set, read } = await setup();
    await set("closed");
    await expect(set({ opensAt: START + 1 })).rejects.toThrow(
      "can't open after the event starts",
    );
    await set({ opensAt: START });
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        ...event,
        startDate: START - HOUR,
      }),
    ).rejects.toThrow("can't open after the event starts");
    await owner.mutation(lifecycle.updateTournamentSetup, {
      ...event,
      startDate: START + HOUR,
    });
    expect(await read()).toEqual(["upcoming", "closed", START]);
    await set({ opensAt: NOW - HOUR });
    expect(await read()).toEqual(open);
  });

  test("on-demand events keep their hours instead", async () => {
    const { set, read } = await setup({ onDemand: true });
    await expect(set({ opensAt: NOW + HOUR })).rejects.toThrow("its hours");
    await set("closed");
    expect(await read()).toEqual(closed("upcoming"));
  });

  test("passes during a suspension, which still blocks entry until reinstatement", async () => {
    const { t, organizationId, set, read, reach, join } = await setup();
    await set({ opensAt: OPENS });
    await t.mutation(internal.organizationReviews.suspend, {
      organizationId,
      reviewer: "Operator",
      reason: "Checking",
    });
    await reach(OPENS);
    expect(await read()).toEqual(open);
    await t.mutation(internal.organizationReviews.copySuspension, {
      organizationId,
      table: "tournaments",
    });
    await expect(join(1)).rejects.toThrow();
    await t.mutation(internal.organizationReviews.reinstate, {
      organizationId,
      reviewer: "Operator",
    });
    await join(1);
  });
});

describe("publishing", () => {
  test.each([
    ["open by default", undefined, open],
    ["closed until opened by hand", "closed", closed("upcoming")],
    ["at a set time", { opensAt: OPENS }, ["upcoming", "closed", OPENS]],
    ["at a time that has passed", { opensAt: NOW - 1 }, open],
  ] as const)("%s", async (_, choice, expected) => {
    const { publish, read, reach } = await setup({ publish: false });
    expect(await read()).toEqual(closed("setup"));
    await publish(choice);
    expect(await read()).toEqual(expected);
    await reach(OPENS);
    expect(await read()).toEqual(
      choice === "closed" ? closed("upcoming") : open,
    );
  });

  test("a time after the start leaves the event unpublished", async () => {
    const { publish, read } = await setup({ publish: false });
    await expect(publish({ opensAt: START + HOUR })).rejects.toThrow(
      "can't open after the event starts",
    );
    expect(await read()).toEqual(closed("setup"));
  });

  test("a series takes one choice for every session, and an added time copies it", async () => {
    const { t, owner, event, publish, read, reach } = await setup({
      publish: false,
    });
    const addTime = (startDate: number) =>
      owner.mutation(api.series.addTimes, {
        ...event,
        startDates: [startDate],
      });
    const sessions = async () => {
      const rows = await t.run((ctx) => ctx.db.query("tournaments").take(10));
      return await Promise.all(rows.map(({ _id }) => read(_id)));
    };
    await addTime(START + HOUR);
    await publish({ opensAt: OPENS });
    await addTime(START + 2 * HOUR);
    expect(await sessions()).toEqual(
      Array.from({ length: 3 }, () => ["upcoming", "closed", OPENS]),
    );
    await reach(OPENS);
    expect(await sessions()).toEqual([open, open, open]);
  });
});

describe("an upcoming event with registration closed", () => {
  test("staff add, import, and approve players that can't register themselves", async () => {
    const { owner, event, join, set, status } = await setup({
      settings: { registrationRequiresApproval: true },
    });
    const applicant = await join(1);
    await set("closed");
    await expect(join(2)).rejects.toThrow();

    await owner.mutation(registrations.addGuest, {
      ...event,
      displayName: "Walk-in",
    });
    await owner.mutation(registrations.enrollPlayer, {
      ...event,
      email: playerIdentity(3).email,
    });
    const source = {
      ...event,
      csv: "name,email\nImported Player,imported@example.test",
    };
    const { token } = await owner.query(entrantImport.preview, source);
    await owner.mutation(entrantImport.confirm, { ...source, token });
    const row = await reviewRosterRow(owner, applicant);
    await owner.mutation(registrations.approveRegistration, {
      registrationId: applicant,
      expectedRevision: row.registration.admissionRevision,
    });
    expect(await status(1)).toBe("confirmed");
    const { tournament } = await owner.query(
      lifecycle.getTournamentSetup,
      event,
    );
    expect(tournament.confirmedRegistrationCount).toBe(4);
  });

  test("the waitlist pauses in order and resumes on reopening", async () => {
    const { owner, player, event, join, set, status, reach } = await setup({
      playerCapacity: 2,
      players: 2,
      settings: { automaticWaitlist: true },
    });
    await join(3);
    await join(4);
    const source = {
      ...event,
      csv: "name,email\nImported Player,imported@example.test",
    };
    const seats = async () =>
      (await owner.query(entrantImport.preview, source)).rows[0].status;
    await set("closed");
    await cancelRegistrationAsPlayer(player(1), event.tournamentId);
    await reach(NOW + HOUR);
    expect([await status(3), await status(4)]).toEqual([
      "waitlisted",
      "waitlisted",
    ]);
    // Staff can use the free seat, which the paused queue doesn't hold back.
    expect(await seats()).toBe("ready");
    await set("open");
    await reach(NOW + 2 * HOUR);
    expect([await status(3), await status(4)]).toEqual([
      "confirmed",
      "waitlisted",
    ]);
  });

  test("an application can join or pass the paused queue", async () => {
    const { owner, player, event, join, set, status } = await setup({
      playerCapacity: 2,
      settings: { registrationRequiresApproval: true, automaticWaitlist: true },
    });
    const ids: Id<"tournamentRegistrations">[] = [];
    for (let n = 1; n <= 5; n++) ids.push(await join(n));
    const review = async (
      verb: "approveRegistration" | "waitlistRegistration",
      n: number,
    ) => {
      const row = await reviewRosterRow(owner, ids[n - 1]);
      await owner.mutation(registrations[verb], {
        registrationId: ids[n - 1],
        expectedRevision: row.registration.admissionRevision,
      });
    };
    await review("approveRegistration", 1);
    await review("approveRegistration", 2);
    await review("waitlistRegistration", 3);
    await set("closed");
    await cancelRegistrationAsPlayer(player(1), event.tournamentId);
    expect(await reviewRosterRow(owner, ids[3])).toMatchObject({
      approveEffect: "pending",
      waitlistEffect: "waitlist",
    });
    await review("waitlistRegistration", 4);
    await review("approveRegistration", 5);
    expect([await status(3), await status(4), await status(5)]).toEqual([
      "waitlisted",
      "waitlisted",
      "confirmed",
    ]);
  });

  test("leaving is a cancellation, including after the start is undone", async () => {
    const { t, player, event, set, advance, rewind, status } = await setup({
      players: 5,
    });
    await set("closed");
    await cancelRegistrationAsPlayer(player(1), event.tournamentId);
    expect(await status(1)).toBe("cancelled");
    await advance();
    await expect(
      cancelRegistrationAsPlayer(player(2), event.tournamentId),
    ).rejects.toThrow("The event has started");
    await rewind();
    await cancelRegistrationAsPlayer(player(2), event.tournamentId);
    expect(await status(2)).toBe("cancelled");
    await advance();
    const leaver = (await player(3).query(
      registrations.getMyRegistration,
      event,
    ))!._id;
    await reviewAndDrop(player(3), event.tournamentId);
    expect(
      await t.run((ctx) => ctx.db.get("tournamentRegistrations", leaver)),
    ).toMatchObject({ participationStatus: "dropped" });
  });

  test("public lists keep the event and say when registration opens", async () => {
    const { t, event, set } = await setup();
    const listed = async () =>
      (
        await t.query(lifecycle.listPublic, {
          today: NOW,
          paginationOpts: { cursor: null, numItems: 10 },
        })
      ).page;
    await set({ opensAt: OPENS });
    expect(await listed()).toMatchObject([
      {
        _id: event.tournamentId,
        registration: "closed",
        registrationOpensAt: OPENS,
      },
    ]);
    await set("open");
    const [row] = await listed();
    expect(row).toMatchObject({ registration: "open" });
    expect(row.registrationOpensAt).toBeUndefined();
  });
});

describe("a scheduled closing", () => {
  const CLOSES = NOW + 48 * HOUR;
  async function closing(
    options: Parameters<typeof setup>[0] = {},
    closesAt = CLOSES,
  ) {
    const event = await setup({ ...options, publish: false });
    const edit = (
      fields: Omit<
        FunctionArgs<typeof lifecycle.updateTournamentSetup>,
        "tournamentId"
      >,
    ) =>
      event.owner.mutation(lifecycle.updateTournamentSetup, {
        ...event.event,
        ...fields,
      });
    await edit({ registrationClosesAt: closesAt });
    if (options.publish !== false) await event.publish();
    const stored = async () =>
      (await event.t.run((ctx) =>
        ctx.db.get("tournaments", event.event.tournamentId),
      ))!.registrationClosesAt;
    return { ...event, edit, stored };
  }

  test("closes registration as an organizer would, and is logged as the system's", async () => {
    const { join, player, owner, event, reach, read, changes, status } =
      await closing({
        playerCapacity: 2,
        settings: { automaticWaitlist: true },
      });
    await join(1);
    await join(2);
    await join(3);
    await reach(CLOSES - 1000);
    expect(await read()).toEqual(open);
    await reach(CLOSES);
    expect(await read()).toEqual(closed("upcoming"));
    expect(await changes()).toEqual([["system", "closed", null]]);
    await expect(join(4)).rejects.toThrow();
    // The queue only pauses, and staff keep their own ways in.
    await cancelRegistrationAsPlayer(player(1), event.tournamentId);
    await reach(CLOSES + HOUR);
    expect(await status(3)).toBe("waitlisted");
    await owner.mutation(registrations.addGuest, {
      ...event,
      displayName: "Walk In",
    });
  });

  test("can be set on creation, standalone or at a convention", async () => {
    const { t, owner, organizationId, reach } = await setup();
    const { createConvention, publishConvention } = api.conventions.lifecycle;
    const conventionId = await owner.mutation(createConvention, {
      organizationId,
      name: "Spring weekend",
      startDate: NOW,
      endDate: START + 24 * HOUR,
      playerCapacity: 20,
    });
    await owner.mutation(publishConvention, { conventionId });
    const event = {
      name: "Main Event",
      startDate: START,
      registrationClosesAt: CLOSES,
      playerCapacity: 8,
      format: "standard" as const,
      phases: [{ phaseOrder: 1, phaseRoundMode: "dynamic" as const }],
    };
    const ids = [
      await owner.mutation(lifecycle.createTournamentWithPhases, {
        organizationId,
        ...event,
      }),
      await owner.mutation(
        api.conventions.events.createTournamentForConvention,
        { conventionId, ...event },
      ),
    ];
    for (const tournamentId of ids)
      await owner.mutation(lifecycle.publishTournament, { tournamentId });
    const states = () =>
      t.run((ctx) =>
        Promise.all(
          ids.map(
            async (id) => (await ctx.db.get("tournaments", id))!.registration,
          ),
        ),
      );
    expect(await states()).toEqual(["open", "open"]);
    await reach(CLOSES);
    expect(await states()).toEqual(["closed", "closed"]);
    await expect(
      owner.mutation(lifecycle.createTournamentWithPhases, {
        organizationId,
        ...event,
        registrationClosesAt: START + 1,
      }),
    ).rejects.toThrow("can't close after");
  });

  test("does nothing once moved or cleared", async () => {
    const moved = await closing();
    await moved.edit({ registrationClosesAt: CLOSES + HOUR });
    await moved.reach(CLOSES);
    expect(await moved.read()).toEqual(open);
    await moved.edit({ registrationClosesAt: null });
    await moved.reach(CLOSES + HOUR);
    expect(await moved.read()).toEqual(open);
  });

  test("does nothing once the event has started", async () => {
    const started = await closing();
    for (let n = 1; n <= 4; n++) await started.join(n);
    await started.advance();
    await started.reach(CLOSES);
    expect(await started.read()).toEqual(closed("in_progress"));
    expect(await started.changes()).toEqual([]);
  });

  test("reopening by hand afterwards sets it aside, and closing early doesn't", async () => {
    const { set, reach, read, stored } = await closing();
    await set("closed");
    await set("open");
    expect(await stored()).toBe(CLOSES);
    await reach(CLOSES);
    expect(await read()).toEqual(closed("upcoming"));
    expect(await stored()).toBe(CLOSES);
    await set("open");
    expect(await read()).toEqual(open);
    expect(await stored()).toBeUndefined();
  });

  test("follows a scheduled opening, and wins if that one runs late", async () => {
    const { set, reach, read, openings, t, event } = await closing();
    await expect(set({ opensAt: CLOSES })).rejects.toThrow(
      "open before it closes",
    );
    await set({ opensAt: OPENS });
    vi.setSystemTime(CLOSES);
    await t.mutation(
      internal.tournaments.lifecycle.closeScheduledRegistration,
      { ...event, closesAt: CLOSES },
    );
    await openings(OPENS);
    expect(await read()).toEqual(closed("upcoming"));
    await reach(CLOSES + 1);
    expect(await read()).toEqual(closed("upcoming"));
  });

  // Moves the clock without running the jobs that are due.
  test.each(["opening", "closing"])(
    "nobody enters once it has passed, even if the jobs run late, %s first",
    async (first) => {
      const { t, set, join, changes, read, event, openings } = await closing();
      await set({ opensAt: OPENS });
      vi.setSystemTime(CLOSES);
      const jobs = [
        () => openings(OPENS),
        () =>
          t.mutation(
            internal.tournaments.lifecycle.closeScheduledRegistration,
            { ...event, closesAt: CLOSES },
          ),
      ];
      for (const job of first === "opening" ? jobs : jobs.reverse()) {
        await job();
        expect(await read()).toEqual(closed("upcoming"));
        await expect(join(1)).rejects.toThrow("not open for registration");
      }
      expect(await changes()).toEqual([
        ["organizer", "closed", OPENS],
        ["system", "closed", null],
      ]);
    },
  );

  test("the clock alone stops sign-ups and the waitlist, and reopening restores them", async () => {
    const { t, join, player, event, set, status, read, stored } = await closing(
      { playerCapacity: 2, settings: { automaticWaitlist: true } },
    );
    await join(1);
    await join(2);
    await join(3);
    vi.setSystemTime(CLOSES);
    expect(await read()).toEqual(open);
    await expect(join(4)).rejects.toThrow("not open for registration");
    await cancelRegistrationAsPlayer(player(1), event.tournamentId);
    await t.mutation(internal.tournaments.registrations.advanceWaitlist, event);
    expect(await status(3)).toBe("waitlisted");
    await set("open");
    expect(await stored()).toBeUndefined();
    await t.mutation(internal.tournaments.registrations.advanceWaitlist, event);
    expect(await status(3)).toBe("confirmed");
  });

  test("moving, clearing or copying it before a late job runs leaves registration closed", async () => {
    for (const next of [CLOSES + HOUR, null]) {
      vi.setSystemTime(NOW);
      const { edit, join, read } = await closing();
      vi.setSystemTime(CLOSES);
      await edit({ registrationClosesAt: next });
      expect(await read()).toEqual(closed("upcoming"));
      await expect(join(1)).rejects.toThrow("not open for registration");
    }
    vi.setSystemTime(NOW);
    const { t, owner, event } = await closing();
    vi.setSystemTime(CLOSES);
    await owner.mutation(api.series.addTimes, {
      ...event,
      startDates: [START + 24 * HOUR],
    });
    expect(
      await t.run(async (ctx) =>
        (await ctx.db.query("tournaments").take(10)).map(
          ({ registration }) => registration,
        ),
      ),
    ).toEqual(["closed", "closed"]);
  });

  test("has to fall between now and the start", async () => {
    const { edit, stored, reach } = await closing();
    await expect(edit({ registrationClosesAt: START + 1 })).rejects.toThrow(
      "can't close after",
    );
    await expect(edit({ registrationClosesAt: NOW })).rejects.toThrow(
      "still to come",
    );
    await expect(edit({ startDate: CLOSES - 1 })).rejects.toThrow(
      "can't close after",
    );
    await edit({ startDate: CLOSES + HOUR, registrationClosesAt: CLOSES });
    await edit({ registrationClosesAt: CLOSES + HOUR });
    await reach(CLOSES + HOUR);
    // One that has passed never blocks another setting.
    await edit({ registrationClosesAt: CLOSES + HOUR, playerCapacity: 16 });
    expect(await stored()).toBe(CLOSES + HOUR);
  });

  test("one that has passed stops an event opening on publication", async () => {
    const { publish, edit, read, reach } = await closing({ publish: false });
    await reach(CLOSES);
    await expect(publish()).rejects.toThrow("closing time has passed");
    await expect(publish({ opensAt: CLOSES + HOUR })).rejects.toThrow(
      "closing time has passed",
    );
    await publish("closed");
    expect(await read()).toEqual(closed("upcoming"));
    await edit({ registrationClosesAt: null });
  });

  test("a draft long past its closing time can still be published closed", async () => {
    const { edit, publish, read } = await closing({ publish: false });
    const longAgo = Date.parse("2001-03-01T12:00Z");
    await edit({ startDate: longAgo, registrationClosesAt: longAgo });
    await publish("closed");
    expect(await read()).toEqual(closed("upcoming"));
  });

  test("on-demand and registration-only events refuse one", async () => {
    await expect(closing({ onDemand: true })).rejects.toThrow("its hours");
    const { owner, organizationId } = await setup();
    const tournamentId = await owner.mutation(
      lifecycle.createRegistrationEvent,
      {
        organizationId,
        name: "Sign-up sheet",
        startDate: START,
        playerCapacity: 8,
      },
    );
    await expect(
      owner.mutation(lifecycle.updateTournamentSetup, {
        tournamentId,
        registrationClosesAt: CLOSES,
      }),
    ).rejects.toThrow("can't be scheduled");
  });

  test("added times keep its distance from the start, and close too", async () => {
    const { t, owner, event, reach } = await closing();
    await owner.mutation(api.series.addTimes, {
      ...event,
      // The first would close an hour ago.
      startDates: [START - 49 * HOUR, START + 24 * HOUR],
    });
    const sessions = () =>
      t.run(async (ctx) =>
        (await ctx.db.query("tournaments").take(10)).map((session) => [
          session.startDate,
          session.registrationClosesAt ?? null,
          session.registration,
        ]),
      );
    expect(await sessions()).toEqual([
      [START, CLOSES, "open"],
      [START - 49 * HOUR, null, "open"],
      [START + 24 * HOUR, CLOSES + 24 * HOUR, "open"],
    ]);
    await reach(CLOSES + 24 * HOUR);
    expect((await sessions()).map(([, , state]) => state)).toEqual([
      "closed",
      "open",
      "closed",
    ]);
  });

  test("a copy takes the reviewed closing time, even one already used", async () => {
    const { t, owner, event, reach } = await closing();
    await reach(CLOSES);
    const preview = await owner.query(lifecycle.previewTournamentCopy, event);
    expect(preview.registrationClosesAt).toBe("2027-03-03T12:00:00.000");
    const { tournamentId } = await owner.mutation(lifecycle.cloneTournament, {
      ...event,
      revision: preview.revision,
      date: "2027-03-11",
      decklistDeadline: null,
      refundDeadline: null,
      registrationClosesAt: "2027-03-10T12:00:00.000",
    });
    const copy = await t.run((ctx) => ctx.db.get("tournaments", tournamentId));
    expect(copy!.registrationClosesAt).toBe(Date.parse("2027-03-10T12:00Z"));
  });
});

describe("staff work before round one", () => {
  async function drafting(steps: number) {
    const event = await setup({ format: "draft", players: 8 });
    for (let i = 0; i < steps; i++) await event.advance();
    const ids = (
      await event.owner.query(registrations.listRegistrationPage, {
        ...event.event,
        paginationOpts: { cursor: null, numItems: 10 },
      })
    ).page.map(({ registration }) => registration._id);
    return { ...event, ids };
  }
  const facts = {
    category: "procedure",
    severity: "minor",
    infraction: "Looked at a neighbour's picks",
    ruling: "Warning",
    remedy: "None",
  } as const;

  test.each([
    ["the draft", 1],
    ["deck building", 2],
  ])("a ruling and a disqualification stand during %s", async (_, steps) => {
    const { t, owner, event, ids, advance, undoDraft } = await drafting(steps);
    const participation = (id: Id<"tournamentRegistrations">) =>
      t.run(
        async (ctx) =>
          (await ctx.db.get("tournamentRegistrations", id))!
            .participationStatus,
      );
    const [warned, removed] = ids;
    await owner.mutation(conduct.record, {
      ...event,
      registrationId: warned,
      facts,
    });
    const target = { registrationId: removed };
    const review = await owner.query(adjudication.preview, { target });
    await owner.mutation(adjudication.record, {
      expectedReviewToken: review!.reviewToken,
      decision: {
        kind: "dq",
        registrationId: removed,
        reason: "Colluded during the draft",
      },
    });
    expect(await participation(removed)).toBe("disqualified");

    for (let i = steps; i < 3; i++) await advance();
    const round = await owner.query(rounds.getCurrentRound, event);
    const paired = (
      await owner.query(rounds.listRoundPairings, { roundId: round!._id })
    ).flatMap(({ players }) => players.map(({ playerId }) => playerId));
    expect(paired).toHaveLength(7);
    expect(paired).not.toContain(removed);

    // Seating started the event, so pairing round one logs only a round.
    const starts = await t.run(async (ctx) =>
      (await ctx.db.query("tournamentAuditEvents").take(100)).flatMap(
        ({ event: { type } }) =>
          ["draft_started", "tournament_started", "round_started"].includes(
            type,
          )
            ? [type]
            : [],
      ),
    );
    expect(starts).toEqual(["draft_started", "round_started"]);

    // The disqualification outlives undoing the draft it was given in.
    await owner.mutation(rounds.rewindLatestRound, event);
    await undoDraft();
    expect(await participation(removed)).toBe("disqualified");
    await advance();
    await advance();
    await advance();
    await playOutCurrentRound(t, event.tournamentId);
  });
});
