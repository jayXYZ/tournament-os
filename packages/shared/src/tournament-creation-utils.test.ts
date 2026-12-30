import assert from "node:assert/strict";
import { test } from "vitest";

import {
  addTournamentCreationPhase,
  canMoveTournamentCreationPhase,
  canRemoveTournamentCreationPhase,
  createDefaultTournamentCreationPhase,
  moveTournamentCreationPhase,
  powerPairsFinalRound,
  removeTournamentCreationPhase,
  setTournamentCreationPhaseType,
  toTournamentCreationPhasePayload,
  type TournamentCreationPhaseForm,
} from "./tournament-creation-utils.ts";

// A phase newly put in front of a playoff gets the default top-8 cut
// pre-filled in place of its untouched "none" (see withPlayoffCutDefaults);
// an explicit "No cut" on a phase already feeding the playoff is kept.
function withDefaultPlayoffCut(phase: TournamentCreationPhaseForm) {
  return {
    ...phase,
    phaseCutoffKind: "top_X_players" as const,
    phaseCutoffValue: "8",
  };
}

test("createDefaultTournamentCreationPhase creates a dynamic Swiss phase", () => {
  assert.deepEqual(createDefaultTournamentCreationPhase("phase-1"), {
    id: "phase-1",
    phaseType: "swiss",
    phaseRoundMode: "dynamic",
    phaseTotalRounds: "3",
    bestOf: "3",
    phaseCutoffKind: "none",
    phaseCutoffValue: "8",
    powerPairFinalRound: true,
    playerMeeting: false,
    keepDecks: false,
  });
});

test("addTournamentCreationPhase appends a dynamic phase", () => {
  const phases = [createDefaultTournamentCreationPhase("phase-1")];

  assert.deepEqual(addTournamentCreationPhase(phases, "phase-2"), [
    createDefaultTournamentCreationPhase("phase-1"),
    createDefaultTournamentCreationPhase("phase-2"),
  ]);
});

test("addTournamentCreationPhase inserts a Swiss phase before a playoff", () => {
  const swiss = createDefaultTournamentCreationPhase("phase-1");
  const playoff = {
    ...createDefaultTournamentCreationPhase("playoff"),
    phaseType: "single_elimination" as const,
  };

  assert.deepEqual(addTournamentCreationPhase([swiss, playoff], "phase-2"), [
    swiss,
    withDefaultPlayoffCut(createDefaultTournamentCreationPhase("phase-2")),
    playoff,
  ]);
});

test("moveTournamentCreationPhase reorders Swiss phases without moving a playoff", () => {
  const phaseOne = createDefaultTournamentCreationPhase("phase-1");
  const phaseTwo = createDefaultTournamentCreationPhase("phase-2");
  const playoff = {
    ...createDefaultTournamentCreationPhase("playoff"),
    phaseType: "single_elimination" as const,
  };
  const phases = [phaseOne, phaseTwo, playoff];

  assert.equal(canMoveTournamentCreationPhase(phases, "phase-1", 1), true);
  assert.deepEqual(moveTournamentCreationPhase(phases, "phase-1", 1), [
    phaseTwo,
    withDefaultPlayoffCut(phaseOne),
    playoff,
  ]);
  assert.equal(canMoveTournamentCreationPhase(phases, "phase-2", 1), false);
  assert.equal(canMoveTournamentCreationPhase(phases, "playoff", -1), false);
});

test("removeTournamentCreationPhase keeps at least one phase", () => {
  const onlyPhase = [createDefaultTournamentCreationPhase("phase-1")];
  const twoPhases = addTournamentCreationPhase(onlyPhase, "phase-2");
  const swissAndPlayoff = [
    createDefaultTournamentCreationPhase("phase-1"),
    {
      ...createDefaultTournamentCreationPhase("playoff"),
      phaseType: "single_elimination" as const,
    },
  ];

  assert.equal(canRemoveTournamentCreationPhase(onlyPhase, "phase-1"), false);
  assert.deepEqual(
    removeTournamentCreationPhase(onlyPhase, "phase-1"),
    onlyPhase,
  );
  assert.deepEqual(removeTournamentCreationPhase(twoPhases, "phase-1"), [
    createDefaultTournamentCreationPhase("phase-2"),
  ]);
  // Removing the Swiss feeder leaves a bracket-only tournament, which is a
  // valid shape: the bracket seeds from the tournament's random seed.
  assert.equal(
    canRemoveTournamentCreationPhase(swissAndPlayoff, "phase-1"),
    true,
  );
  assert.deepEqual(removeTournamentCreationPhase(swissAndPlayoff, "phase-1"), [
    swissAndPlayoff[1],
  ]);
  assert.equal(
    canRemoveTournamentCreationPhase(swissAndPlayoff, "playoff"),
    true,
  );
  assert.deepEqual(removeTournamentCreationPhase(swissAndPlayoff, "playoff"), [
    createDefaultTournamentCreationPhase("phase-1"),
  ]);
});

test("a lone phase can become a single-elimination bracket", () => {
  const onlyPhase = [createDefaultTournamentCreationPhase("phase-1")];
  const bracketOnly = setTournamentCreationPhaseType(
    onlyPhase,
    "phase-1",
    "single_elimination",
  );

  assert.deepEqual(bracketOnly, [
    {
      ...createDefaultTournamentCreationPhase("phase-1"),
      phaseType: "single_elimination",
      playerMeeting: false,
    },
  ]);
  // Adding a Swiss phase to a bracket-only tournament inserts it in front of
  // the playoff with the default top-8 cut pre-filled.
  assert.deepEqual(addTournamentCreationPhase(bracketOnly, "phase-2"), [
    withDefaultPlayoffCut(createDefaultTournamentCreationPhase("phase-2")),
    bracketOnly[0],
  ]);
});

test("toTournamentCreationPhasePayload sends contiguous phase orders", () => {
  const phases = [
    createDefaultTournamentCreationPhase("phase-1"),
    {
      ...createDefaultTournamentCreationPhase("phase-2"),
      phaseRoundMode: "fixed" as const,
      phaseTotalRounds: "5",
    },
  ];

  // playerMeeting stays absent when false, matching the backend's
  // absent-default field; a phase with a following phase states its "none"
  // cut as an explicit null.
  assert.deepEqual(toTournamentCreationPhasePayload(phases, "modern"), [
    {
      phaseOrder: 1,
      phaseType: "swiss",
      phaseRoundMode: "dynamic",
      bestOf: 3,
      phaseCutoff: null,
    },
    {
      phaseOrder: 2,
      phaseType: "swiss",
      phaseRoundMode: "fixed",
      phaseTotalRounds: 5,
      bestOf: 3,
    },
  ]);
});

test("toTournamentCreationPhasePayload emits playerMeeting only when enabled", () => {
  const phases = [
    { ...createDefaultTournamentCreationPhase("phase-1"), playerMeeting: true },
  ];

  assert.deepEqual(toTournamentCreationPhasePayload(phases, "modern"), [
    {
      phaseOrder: 1,
      phaseType: "swiss",
      phaseRoundMode: "dynamic",
      bestOf: 3,
      playerMeeting: true,
    },
  ]);
});

test("toTournamentCreationPhasePayload sends power pairing only when a Swiss phase turns it off", () => {
  const off = { powerPairFinalRound: false };
  const phases = [
    createDefaultTournamentCreationPhase("phase-1"),
    { ...createDefaultTournamentCreationPhase("phase-2"), ...off },
    {
      ...createDefaultTournamentCreationPhase("phase-3"),
      ...off,
      phaseType: "single_elimination" as const,
    },
  ];

  assert.deepEqual(
    toTournamentCreationPhasePayload(phases, "modern").map(
      (phase) => phase.powerPairFinalRound,
    ),
    [undefined, false, undefined],
  );
});

test("toTournamentCreationPhasePayload leaves out what the format doesn't use", () => {
  const everything = {
    playerMeeting: true,
    keepDecks: true,
    powerPairFinalRound: false,
  };
  const phases = [1, 2].map((order) => ({
    ...createDefaultTournamentCreationPhase(`phase-${order}`),
    ...everything,
  }));
  const sent = (format: "modern" | "sealed" | "draft") =>
    toTournamentCreationPhasePayload(phases, format).map((phase) =>
      Object.keys(everything).filter((key) => key in phase),
    );
  assert.deepEqual(sent("modern"), [
    ["playerMeeting", "powerPairFinalRound"],
    ["playerMeeting", "powerPairFinalRound"],
  ]);
  assert.deepEqual(sent("sealed"), [["playerMeeting"], ["playerMeeting"]]);
  // The first phase always drafts. The second keeps its decks, so it can meet.
  assert.deepEqual(sent("draft"), [[], ["playerMeeting", "keepDecks"]]);
});

test("only constructed events power-pair, on by default", () => {
  assert.equal(powerPairsFinalRound({ format: "modern" }, {}), true);
  const off = { powerPairFinalRound: false };
  assert.equal(powerPairsFinalRound({ format: "modern" }, off), false);
  const on = { powerPairFinalRound: true };
  for (const format of ["sealed", "draft"] as const)
    assert.equal(powerPairsFinalRound({ format }, on), false);
});

test("toTournamentCreationPhasePayload emits a cutoff only where one can apply", () => {
  const phases = [
    {
      ...createDefaultTournamentCreationPhase("phase-1"),
      phaseCutoffKind: "top_X_players" as const,
      phaseCutoffValue: "16",
    },
    {
      ...createDefaultTournamentCreationPhase("phase-2"),
      phaseCutoffKind: "X_points_or_more" as const,
      phaseCutoffValue: "9",
    },
  ];

  // Phase 2 is the final phase, so its configured cutoff is dropped rather
  // than sent to fail backend validation.
  assert.deepEqual(toTournamentCreationPhasePayload(phases, "modern"), [
    {
      phaseOrder: 1,
      phaseType: "swiss",
      phaseRoundMode: "dynamic",
      bestOf: 3,
      phaseCutoff: { kind: "top_X_players", playerCount: 16 },
    },
    { phaseOrder: 2, phaseType: "swiss", phaseRoundMode: "dynamic", bestOf: 3 },
  ]);
});

test("toTournamentCreationPhasePayload sends the cut feeding a playoff", () => {
  const phases = [
    {
      ...createDefaultTournamentCreationPhase("phase-1"),
      phaseCutoffKind: "top_X_players" as const,
      phaseCutoffValue: "4",
    },
    {
      ...createDefaultTournamentCreationPhase("playoff"),
      phaseType: "single_elimination" as const,
    },
  ];

  assert.deepEqual(toTournamentCreationPhasePayload(phases, "modern"), [
    {
      phaseOrder: 1,
      phaseType: "swiss",
      phaseRoundMode: "dynamic",
      bestOf: 3,
      phaseCutoff: { kind: "top_X_players", playerCount: 4 },
    },
    {
      phaseOrder: 2,
      phaseType: "single_elimination",
      phaseRoundMode: "dynamic",
      bestOf: 3,
    },
  ]);
});

test("toTournamentCreationPhasePayload sends an explicit no-cut feeding a playoff", () => {
  const phases = [
    createDefaultTournamentCreationPhase("phase-1"),
    {
      ...createDefaultTournamentCreationPhase("playoff"),
      phaseType: "single_elimination" as const,
    },
  ];

  // An omitted cut would be defaulted to top-8 by the backend, so a form
  // showing "No cut" must send the null explicitly.
  assert.deepEqual(toTournamentCreationPhasePayload(phases, "modern"), [
    {
      phaseOrder: 1,
      phaseType: "swiss",
      phaseRoundMode: "dynamic",
      bestOf: 3,
      phaseCutoff: null,
    },
    {
      phaseOrder: 2,
      phaseType: "single_elimination",
      phaseRoundMode: "dynamic",
      bestOf: 3,
    },
  ]);
});

test("an explicit no-cut on the playoff feeder survives unrelated structural edits", () => {
  const phaseOne = createDefaultTournamentCreationPhase("phase-1");
  const phaseTwo = createDefaultTournamentCreationPhase("phase-2");
  // Feeds the playoff and explicitly keeps "none" — the organizer's choice.
  const feeder = createDefaultTournamentCreationPhase("phase-3");
  const playoff = {
    ...createDefaultTournamentCreationPhase("playoff"),
    phaseType: "single_elimination" as const,
  };
  const phases = [phaseOne, phaseTwo, feeder, playoff];

  // Reordering the earlier Swiss phases leaves the feeder feeding the
  // playoff before and after, so its "none" is not upgraded to top-8.
  assert.deepEqual(moveTournamentCreationPhase(phases, "phase-1", 1), [
    phaseTwo,
    phaseOne,
    feeder,
    playoff,
  ]);
});

test("setTournamentCreationPhaseType defaults the feeding phase's cut to top-8", () => {
  const phases = [
    createDefaultTournamentCreationPhase("phase-1"),
    { ...createDefaultTournamentCreationPhase("phase-2"), playerMeeting: true },
  ];

  assert.deepEqual(
    setTournamentCreationPhaseType(phases, "phase-2", "single_elimination"),
    [
      withDefaultPlayoffCut(createDefaultTournamentCreationPhase("phase-1")),
      {
        ...createDefaultTournamentCreationPhase("phase-2"),
        phaseType: "single_elimination",
        playerMeeting: false,
      },
    ],
  );
});

// A bracket's round count resolves from its entering field at phase start,
// so the payload states the dynamic mode and no round count.
test("toTournamentCreationPhasePayload sends a single-elimination phase as dynamic", () => {
  const phase = {
    ...createDefaultTournamentCreationPhase("playoff"),
    phaseType: "single_elimination" as const,
  };

  assert.deepEqual(toTournamentCreationPhasePayload([phase], "modern"), [
    {
      phaseOrder: 1,
      phaseType: "single_elimination",
      phaseRoundMode: "dynamic",
      bestOf: 3,
    },
  ]);
});

test("toTournamentCreationPhasePayload sends keepDecks only for a later phase", () => {
  const keep = { keepDecks: true };
  const phases = [
    { ...createDefaultTournamentCreationPhase("phase-1"), ...keep },
    { ...createDefaultTournamentCreationPhase("phase-2"), ...keep },
    {
      ...createDefaultTournamentCreationPhase("phase-3"),
      phaseType: "single_elimination" as const,
      ...keep,
    },
  ];
  assert.deepEqual(
    toTournamentCreationPhasePayload(phases, "draft").map(
      (phase) => phase.keepDecks,
    ),
    [undefined, true, true],
  );
});
