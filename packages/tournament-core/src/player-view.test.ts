import { expect, test } from "vitest";

import {
  describeCurrentMatch,
  describeDropConfirmation,
  describeHeaderBadge,
  describeResultPreview,
  myMatchTimeExtension,
  reportAction,
} from "./player-view.ts";
import type { MyActiveMatch, MyCurrentMatch } from "./types.ts";

// The union carries branded Id types from the generated api, so fixtures are
// built as plain shapes and cast — the presenter only reads fields.
const base = {
  tournament: { name: "Test Open", lifecycle: "in_progress" },
  myRegistrationStatus: "active",
  myRegistrationId: "reg-me",
};

const round = {
  roundNumber: 2,
  roundName: "Round 2",
  roundStatus: "in_progress",
  isFinalRound: false,
};

function currentMatch(shape: Record<string, unknown>): MyCurrentMatch {
  return { ...base, ...shape } as unknown as MyCurrentMatch;
}

function activeMatch(overrides: {
  match?: Record<string, unknown>;
  me?: Record<string, unknown>;
  opponent?: Record<string, unknown> | null;
  round?: Record<string, unknown>;
}): MyActiveMatch {
  return currentMatch({
    kind: "match",
    round: { ...round, ...overrides.round },
    match: {
      _id: "match-1",
      tableNumber: 4,
      matchStatus: "completed",
      reportedByRegistrationId: null,
      currentResultKind: "played",
      bestOf: 3,
      allowDraws: true,
      timeExtension: null,
      ...overrides.match,
    },
    me: {
      registrationId: "reg-me",
      gameWins: 2,
      gameLosses: 1,
      gameDraws: 0,
      isBye: false,
      outcome: "win",
      ...overrides.me,
    },
    opponent:
      overrides.opponent === undefined
        ? { registrationId: "reg-them", name: "Alice", avatarUrl: null }
        : overrides.opponent,
  }) as MyActiveMatch;
}

test("undefined describes as loading", () => {
  expect(describeCurrentMatch(undefined)).toEqual({ kind: "loading" });
});

test("waiting states describe as status with the wait copy", () => {
  const waiting = (lifecycle: "upcoming" | "in_progress") =>
    describeCurrentMatch(
      currentMatch({
        kind: "not_started",
        tournament: { ...base.tournament, lifecycle },
      }),
    );
  expect(waiting("upcoming")).toEqual({
    kind: "status",
    icon: "hourglass",
    title: "Waiting for round one",
    body: "Pairings will appear here as soon as the organizer starts the tournament.",
  });
  // A draft event whose first round was rewound.
  expect(waiting("in_progress")).toMatchObject({
    title: "Waiting for round one",
    body: "The organizer is preparing pairings. They will appear here once published.",
  });
  expect(
    describeCurrentMatch(currentMatch({ kind: "pairings_pending", round })),
  ).toMatchObject({
    kind: "status",
    title: "Round 2 pairings pending",
  });
});

test("between rounds copy sends the final round to standings", () => {
  const ongoing = describeCurrentMatch(
    currentMatch({ kind: "between_rounds", round }),
  );
  expect(ongoing).toMatchObject({
    kind: "status",
    title: "Round 2 complete",
    body: "Hang tight — the organizer is preparing the next round's pairings.",
  });
  const final = describeCurrentMatch(
    currentMatch({
      kind: "between_rounds",
      round: { ...round, isFinalRound: true },
    }),
  );
  expect(final).toMatchObject({
    body: "That was the final round. Check Standings for released results.",
  });
});

test("a late player sees their first eligible round without a reporting action", () => {
  const view = currentMatch({ kind: "no_match", round, firstEligibleRound: 3 });
  expect(describeCurrentMatch(view)).toMatchObject({
    kind: "status",
    title: "Missed round",
    body: expect.stringContaining("from round 3"),
  });
  expect(reportAction(view)).toBeNull();
});

test("a player who missed the cut can see why they have no match", () => {
  expect(
    describeCurrentMatch(
      currentMatch({
        kind: "no_match",
        myRegistrationStatus: "eliminated",
        round,
      }),
    ),
  ).toMatchObject({
    kind: "status",
    body: "You have been eliminated, so you are no longer paired.",
  });
});

test("a dropped player sees dropped copy, never a promise of pairings", () => {
  expect(
    describeCurrentMatch(
      currentMatch({
        kind: "no_match",
        myRegistrationStatus: "dropped",
        round,
      }),
    ),
  ).toMatchObject({
    body: "You have dropped from this tournament, so you are no longer paired.",
  });
  expect(
    describeCurrentMatch(
      currentMatch({
        kind: "player_meeting",
        myRegistrationStatus: "dropped",
        meeting: { phaseName: "Phase 1", tableNumber: 1, seatmateName: null },
      }),
    ),
  ).toMatchObject({ kind: "status", title: "No seat for the player meeting" });
  // Dropping during the first draft, before any round exists.
  expect(
    describeCurrentMatch(
      currentMatch({ kind: "not_started", myRegistrationStatus: "dropped" }),
    ),
  ).toMatchObject({ kind: "status", title: "Dropped" });
});

test("a disqualified player gets no seat, no pairing promise, and a badge saying so", () => {
  expect(
    describeCurrentMatch(
      currentMatch({
        kind: "player_meeting",
        myRegistrationStatus: "disqualified",
        meeting: { phaseName: "Phase 2", tableNumber: 1, seatmateName: "Bob" },
      }),
    ),
  ).toMatchObject({
    kind: "status",
    title: "No seat for the player meeting",
    body: "You have been disqualified from this tournament, so you are no longer seated.",
  });
  expect(
    describeCurrentMatch(
      currentMatch({
        kind: "no_match",
        myRegistrationStatus: "disqualified",
        round,
      }),
    ),
  ).toMatchObject({
    body: "You have been disqualified from this tournament, so you are no longer paired.",
  });
  expect(
    describeHeaderBadge(
      currentMatch({
        kind: "match",
        myRegistrationStatus: "disqualified",
        tournament: { ...base.tournament, lifecycle: "completed" },
        round,
      }),
    ),
  ).toEqual({ label: "Disqualified", tone: "destructive" });
});

test("a meeting seat describes as a card with table and seatmate", () => {
  const seated = describeCurrentMatch(
    currentMatch({
      kind: "player_meeting",
      meeting: { phaseName: "Phase 1", tableNumber: 3, seatmateName: "Bob" },
    }),
  );
  expect(seated).toMatchObject({
    kind: "card",
    label: "Player meeting",
    title: "Table 3",
    subtitle: "with Bob",
    action: null,
  });
  const unseated = describeCurrentMatch(
    currentMatch({
      kind: "player_meeting",
      meeting: { phaseName: "Phase 1", tableNumber: null, seatmateName: null },
    }),
  );
  expect(unseated).toMatchObject({
    title: "See the organizer for your seat",
    subtitle: null,
  });
});

test("a bye shows the award and offers no reporting", () => {
  const description = describeCurrentMatch(
    activeMatch({ me: { isBye: true }, opponent: null }),
  );
  expect(description).toMatchObject({
    kind: "card",
    title: "You have a bye",
    scoreline: null,
    action: null,
  });
});

test("an upcoming match carries the report action payload", () => {
  const description = describeCurrentMatch(
    activeMatch({
      match: { matchStatus: "upcoming", currentResultKind: null },
      me: { gameWins: null, gameLosses: null, gameDraws: null, outcome: null },
    }),
  );
  expect(description).toMatchObject({
    kind: "card",
    label: "Round 2",
    title: "Table 4",
    subtitle: "vs Alice",
    action: {
      kind: "report",
      matchId: "match-1",
      bestOf: 3,
      allowDraws: true,
      opponentName: "Alice",
    },
  });
});

test("reportAction carries the phase's draw rule to the entry controls", () => {
  expect(
    reportAction(
      activeMatch({ match: { matchStatus: "upcoming", allowDraws: false } }),
    ),
  ).toMatchObject({ kind: "report", allowDraws: false });
});

test("a suspended event shows the pairing without a way to report", () => {
  const view = {
    ...activeMatch({ match: { matchStatus: "upcoming" } }),
    dropWouldConcede: true,
    tournament: {
      name: "Test Open",
      lifecycle: "in_progress",
      suspended: true,
    },
  } as MyActiveMatch;
  expect(reportAction(view)).toBeNull();
  expect(describeCurrentMatch(view)).toMatchObject({
    kind: "card",
    body: null,
    action: null,
  });
  expect(describeDropConfirmation(view)).toContain("cannot be reported");
});

test("the final round is flagged in the card label", () => {
  const description = describeCurrentMatch(
    activeMatch({ round: { isFinalRound: true } }),
  );
  expect(description).toMatchObject({ label: "Round 2 · Final round" });
});

test("the scoreline reads the stored outcome, not the game counts", () => {
  // A double loss is indistinguishable from a draw by counts alone.
  const doubleLoss = describeCurrentMatch(
    activeMatch({ me: { gameWins: 0, gameLosses: 0, outcome: "loss" } }),
  );
  expect(doubleLoss).toMatchObject({ scoreline: "Double loss" });
  // A completed match missing its revision falls back to the counts.
  const fallback = describeCurrentMatch(
    activeMatch({ me: { gameWins: 1, gameLosses: 2, outcome: null } }),
  );
  expect(fallback).toMatchObject({ scoreline: "You lose 1–2" });
});

test("result provenance: concession outranks the reporter branches", () => {
  const conceded = describeCurrentMatch(
    activeMatch({
      match: { currentResultKind: "concession" },
      me: { gameWins: 0, gameLosses: 2, outcome: "loss" },
    }),
  );
  expect(conceded).toMatchObject({
    badge: { label: "You conceded", tone: "secondary" },
  });
  const opponentConceded = describeCurrentMatch(
    activeMatch({
      match: { currentResultKind: "concession" },
      me: { gameWins: 2, gameLosses: 0, outcome: "win" },
    }),
  );
  expect(opponentConceded).toMatchObject({
    badge: { label: "Opponent conceded", tone: "secondary" },
  });
});

test("result provenance: forfeits and no-shows name who the award was against", () => {
  const forfeited = describeCurrentMatch(
    activeMatch({
      match: { currentResultKind: "forfeit" },
      me: { gameWins: 0, gameLosses: 2, outcome: "loss" },
    }),
  );
  expect(forfeited).toMatchObject({
    scoreline: "You lose 0–2",
    badge: { label: "You forfeited", tone: "secondary" },
  });
  expect(
    describeCurrentMatch(
      activeMatch({
        match: { currentResultKind: "forfeit" },
        me: { gameWins: 2, gameLosses: 0, outcome: "win" },
      }),
    ),
  ).toMatchObject({ badge: { label: "Opponent forfeited" } });

  expect(
    describeCurrentMatch(
      activeMatch({
        match: { currentResultKind: "no_show" },
        me: { gameWins: 2, gameLosses: 0, outcome: "win" },
      }),
    ),
  ).toMatchObject({
    scoreline: "You win 2–0",
    badge: { label: "Opponent absent" },
  });
  expect(
    describeCurrentMatch(
      activeMatch({
        match: { currentResultKind: "no_show" },
        me: { gameWins: 0, gameLosses: 2, outcome: "loss" },
      }),
    ),
  ).toMatchObject({ badge: { label: "Marked absent" } });
});

test("result provenance: a disqualification's loss names it for both players", () => {
  expect(
    describeCurrentMatch(
      activeMatch({
        match: { currentResultKind: "dq" },
        me: { gameWins: 0, gameLosses: 2, outcome: "loss" },
      }),
    ),
  ).toMatchObject({
    scoreline: "You lose 0–2",
    badge: { label: "You were disqualified", tone: "secondary" },
  });
  expect(
    describeCurrentMatch(
      activeMatch({
        match: { currentResultKind: "dq" },
        me: { gameWins: 2, gameLosses: 0, outcome: "win" },
      }),
    ),
  ).toMatchObject({
    scoreline: "You win 2–0",
    badge: { label: "Opponent disqualified", tone: "secondary" },
    note: null,
  });
});

test("a double no-show reads as a loss for both players, never a 0–0 draw", () => {
  const doubleLoss = describeCurrentMatch(
    activeMatch({
      match: { currentResultKind: "no_show" },
      me: { gameWins: 0, gameLosses: 0, outcome: "loss" },
    }),
  );
  expect(doubleLoss).toMatchObject({
    scoreline: "Double loss",
    badge: { label: "Both players absent", tone: "secondary" },
  });
});

test("result provenance: reporter, then organizer fallback", () => {
  const mine = describeCurrentMatch(
    activeMatch({ match: { reportedByRegistrationId: "reg-me" } }),
  );
  expect(mine).toMatchObject({
    badge: { label: "Reported by you", tone: "outline" },
  });
  const theirs = describeCurrentMatch(
    activeMatch({ match: { reportedByRegistrationId: "reg-them" } }),
  );
  expect(theirs).toMatchObject({
    badge: { label: "Reported by opponent", tone: "outline" },
  });
  const organizer = describeCurrentMatch(activeMatch({}));
  expect(organizer).toMatchObject({
    badge: { label: "Recorded by organizer", tone: "secondary" },
    note: null,
  });
});

test("reportAction is null unless an upcoming two-sided match is unreported", () => {
  expect(reportAction(undefined)).toBeNull();
  expect(reportAction(currentMatch({ kind: "not_started" }))).toBeNull();
  expect(
    reportAction(activeMatch({ match: { matchStatus: "completed" } })),
  ).toBeNull();
  expect(
    reportAction(
      activeMatch({ match: { matchStatus: "upcoming" }, me: { isBye: true } }),
    ),
  ).toBeNull();
  expect(
    reportAction(
      activeMatch({ match: { matchStatus: "upcoming" }, opponent: null }),
    ),
  ).toMatchObject({ kind: "report", opponentName: "Opponent" });
});

test("the header badge ladder: dropped beats completed beats round state", () => {
  expect(describeHeaderBadge(undefined)).toBeNull();
  expect(
    describeHeaderBadge(
      currentMatch({
        kind: "match",
        myRegistrationStatus: "dropped",
        tournament: { ...base.tournament, lifecycle: "completed" },
        round,
      }),
    ),
  ).toEqual({ label: "Dropped", tone: "destructive" });
  expect(
    describeHeaderBadge(
      currentMatch({
        kind: "between_rounds",
        tournament: { ...base.tournament, lifecycle: "completed" },
        round,
      }),
    ),
  ).toEqual({ label: "Completed", tone: "secondary" });
  for (const [lifecycle, label] of [
    ["upcoming", "Not started"],
    ["in_progress", "Waiting for round one"],
  ] as const)
    expect(
      describeHeaderBadge(
        currentMatch({
          kind: "not_started",
          tournament: { ...base.tournament, lifecycle },
        }),
      )?.label,
    ).toBe(label);
  expect(describeHeaderBadge(activeMatch({}))).toEqual({
    label: "Round 2",
    tone: "default",
  });
  expect(
    describeHeaderBadge(
      currentMatch({
        kind: "player_meeting",
        meeting: { phaseName: "Phase 1", tableNumber: 1, seatmateName: null },
      }),
    ),
  ).toBeNull();
});

test("the drop confirmation warns from the server's concession fact", () => {
  const conceding = describeDropConfirmation(
    currentMatch({ kind: "match", dropWouldConcede: true, round }),
  );
  expect(conceding).toContain("concedes it");
  expect(conceding).toContain("report the real result first");
});

test("a pre-publish concession warns without the report nudge", () => {
  // Pairings are not visible yet, so the match cannot have been played and
  // there is nothing to report — but the drop still concedes it.
  const pending = describeDropConfirmation(
    currentMatch({ kind: "pairings_pending", dropWouldConcede: true, round }),
  );
  expect(pending).toContain("concedes it");
  expect(pending).not.toContain("report the real result first");
});

test("a drop with nothing to concede gets the plain confirmation", () => {
  const plain =
    "You will not be paired in any future rounds. Dropping cannot be undone from here; the organizer can reinstate you.";
  expect(
    describeDropConfirmation(
      currentMatch({ kind: "match", dropWouldConcede: false, round }),
    ),
  ).toBe(plain);
  expect(
    describeDropConfirmation(
      currentMatch({
        kind: "pairings_pending",
        dropWouldConcede: false,
        round,
      }),
    ),
  ).toBe(plain);
  expect(
    describeDropConfirmation(currentMatch({ kind: "between_rounds", round })),
  ).toBe(plain);
  expect(describeDropConfirmation(undefined)).toBe(plain);
});

test("the result preview names the winner from the reporter's seat", () => {
  expect(describeResultPreview(2, 1, 0, "Alice")).toBe("2–1–0 · You win");
  expect(describeResultPreview(1, 2, 0, "Alice")).toBe("1–2–0 · Alice wins");
  expect(describeResultPreview(1, 1, 0, "Alice")).toBe("1–1–0 · Draw");
  expect(describeResultPreview(1, 1, 1, "Alice")).toBe("1–1–1 · Draw");
});

test("myMatchTimeExtension reads the extension off a match view only", () => {
  const extension = { extensionMs: 300_000, overtimeCreditMs: 0 };
  expect(
    myMatchTimeExtension(
      activeMatch({
        match: { matchStatus: "in_progress", timeExtension: extension },
      }),
    ),
  ).toEqual(extension);
  expect(myMatchTimeExtension(activeMatch({}))).toBeNull();
  expect(
    myMatchTimeExtension(currentMatch({ kind: "between_rounds", round })),
  ).toBeNull();
  expect(myMatchTimeExtension(undefined)).toBeNull();
});

test.each(["completed", "cancelled"] as const)(
  "a %s event retains released results and stops offering play",
  (lifecycle) => {
    const tournament = { ...base.tournament, lifecycle };
    expect(
      describeCurrentMatch({ ...activeMatch({}), tournament }),
    ).toMatchObject({ kind: "card", scoreline: "You win 2–1", action: null });
    const unfinished = {
      ...activeMatch({ match: { matchStatus: "upcoming" } }),
      tournament,
    };
    expect(reportAction(unfinished)).toBeNull();
    expect(describeCurrentMatch(unfinished)).toMatchObject({
      kind: "status",
      title:
        lifecycle === "completed"
          ? "Tournament complete"
          : "Tournament cancelled",
    });
  },
);

test.each(["not_started", "between_rounds", "pairings_pending"])(
  "DQ takes precedence over a pairing promise in %s",
  (kind) => {
    const state = currentMatch({
      kind,
      round,
      tournament: {
        ...base.tournament,
        lifecycle: kind === "not_started" ? "upcoming" : "in_progress",
      },
      myRegistrationStatus: "disqualified",
    });
    expect(describeCurrentMatch(state)).toMatchObject({
      kind: "status",
      title: "Disqualified",
      body: expect.stringContaining("no longer eligible"),
    });
    expect(reportAction(state)).toBeNull();
  },
);

const pod = (
  stage: "drafting" | "building",
  seats: { name: string | null; left?: boolean }[],
  seatNumber = 1,
) =>
  currentMatch({
    kind: "draft",
    draft: {
      stage,
      phaseName: "Phase 1",
      podNumber: 2,
      seatNumber,
      seats: seats.map(({ name, left = false }, index) => ({
        seatNumber: index + 1,
        name,
        left,
      })),
    },
  });

test("a draft shows the pod, the seat, the table and who sits either side", () => {
  const four = [
    { name: "Ada" },
    { name: "Bo" },
    { name: "Cy" },
    { name: null },
  ];
  const drafting = pod("drafting", four);
  expect(describeCurrentMatch(drafting)).toMatchObject({
    kind: "draft",
    label: "Draft",
    title: "Pod 2 · Seat 1",
    // Seats run clockwise: the next number is on the left.
    subtitle: "Bo is on your left, Unnamed player on your right",
    table: {
      mySeat: 1,
      seats: [
        { seatNumber: 1, label: "Ada", left: false },
        { seatNumber: 2, label: "Bo", left: false },
        { seatNumber: 3, label: "Cy", left: false },
        { seatNumber: 4, label: "Unnamed player", left: false },
      ],
    },
  });
  expect(describeHeaderBadge(drafting)?.label).toBe("Drafting");

  const building = pod("building", four, 4);
  expect(describeCurrentMatch(building)).toMatchObject({
    label: "Deck building",
    title: "Pod 2 · Seat 4",
    subtitle: "Ada is on your left, Cy on your right",
  });
  expect(describeHeaderBadge(building)?.label).toBe("Deck building");
});

test("neighbours skip empty seats", () => {
  const gone = { name: "Bo", left: true };
  expect(
    describeCurrentMatch(
      pod("drafting", [{ name: "Ada" }, gone, { name: "Cy" }, { name: "Di" }]),
    ),
  ).toMatchObject({ subtitle: "Cy is on your left, Di on your right" });
  expect(
    describeCurrentMatch(
      pod("drafting", [{ name: "Ada" }, gone, { name: "Cy" }]),
    ),
  ).toMatchObject({ subtitle: "Cy is across from you" });
  expect(
    describeCurrentMatch(pod("drafting", [{ name: "Ada" }, gone])),
  ).toMatchObject({ subtitle: null });
});
