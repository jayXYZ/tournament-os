import assert from "node:assert/strict";
import { test } from "vitest";

import {
  matchingTournamentStructure,
  tournamentStructures,
} from "./tournament-structures.ts";

test("a structure matches its own settings until a phase changes", () => {
  for (const structure of tournamentStructures) {
    const settings = {
      ...structure,
      format:
        structure.id === "draft" ? ("draft" as const) : ("modern" as const),
    };
    assert.equal(matchingTournamentStructure(settings), structure);
    const [first, ...rest] = structure.phases;
    assert.equal(
      matchingTournamentStructure({
        ...settings,
        phases: [
          { ...first, powerPairFinalRound: !first.powerPairFinalRound },
          ...rest,
        ],
      }),
      undefined,
    );
  }
});

test("only Draft fixes the format and capacity", () => {
  const [draft, swiss] = tournamentStructures;
  const match = (
    structure: typeof draft,
    format: "draft" | "sealed",
    playerCapacity: string,
  ) =>
    matchingTournamentStructure({ ...structure, format, playerCapacity })?.id;

  assert.equal(match(draft, "draft", "8"), "draft");
  assert.equal(match(draft, "draft", "16"), undefined);
  assert.equal(match(draft, "sealed", "8"), undefined);
  assert.equal(match(swiss, "sealed", "100"), "swiss");
  assert.equal(match(swiss, "draft", "32"), undefined);
});
