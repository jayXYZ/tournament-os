import { describe, expect, it } from "vitest";

import {
  DEFAULT_BEST_OF,
  bestOfOptions,
  gameWinsEntryError,
  isBestOf,
  matchDrawError,
  maxGameWinsGiven,
  requiredGameWins,
} from "./match-structure";

describe("isBestOf", () => {
  it("accepts exactly the supported structures", () => {
    expect(bestOfOptions).toEqual([1, 3, 5]);
    expect(isBestOf(DEFAULT_BEST_OF)).toBe(true);
    for (const value of [0, 2, 4, 6, 7, 1.5, -3, Number.NaN]) {
      expect(isBestOf(value)).toBe(false);
    }
  });
});

describe("requiredGameWins", () => {
  it("is first-to-⌈X/2⌉", () => {
    expect(requiredGameWins(1)).toBe(1);
    expect(requiredGameWins(3)).toBe(2);
    expect(requiredGameWins(5)).toBe(3);
  });
});

describe("maxGameWinsGiven", () => {
  it("caps a side at the required wins while the other side is behind", () => {
    expect(maxGameWinsGiven(3, 0)).toBe(2);
    expect(maxGameWinsGiven(3, 1)).toBe(2);
    expect(maxGameWinsGiven(5, 2)).toBe(3);
    expect(maxGameWinsGiven(1, 0)).toBe(1);
  });

  it("keeps non-drawn games within the match length", () => {
    expect(maxGameWinsGiven(3, 2)).toBe(1);
    expect(maxGameWinsGiven(1, 1)).toBe(0);
    expect(maxGameWinsGiven(5, 3)).toBe(2);
  });

  it("bounds wins independently of draws", () => {
    for (const bestOf of bestOfOptions) {
      const required = requiredGameWins(bestOf);
      for (let other = 0; other <= required; other += 1) {
        const max = maxGameWinsGiven(bestOf, other);
        for (let wins = 0; wins <= max; wins += 1) {
          expect(gameWinsEntryError(bestOf, wins, other, 1)).toBeNull();
        }
        expect(gameWinsEntryError(bestOf, max + 1, other)).not.toBeNull();
      }
    }
  });
});

describe("gameWinsEntryError", () => {
  it("accepts complete and time-shortened results", () => {
    expect(gameWinsEntryError(3, 2, 0)).toBeNull();
    expect(gameWinsEntryError(3, 2, 1)).toBeNull();
    expect(gameWinsEntryError(3, 1, 0)).toBeNull();
    expect(gameWinsEntryError(3, 1, 1)).toBeNull();
    expect(gameWinsEntryError(3, 0, 0, 1)).toBeNull();
    expect(gameWinsEntryError(1, 1, 0)).toBeNull();
    expect(gameWinsEntryError(1, 0, 0, 1)).toBeNull();
    expect(gameWinsEntryError(5, 3, 2)).toBeNull();
    expect(gameWinsEntryError(5, 2, 2)).toBeNull();
  });

  it.each(bestOfOptions)("requires a game even in best-of-%i", (bestOf) => {
    expect(gameWinsEntryError(bestOf, 0, 0)).toMatch(/at least one/);
    expect(gameWinsEntryError(bestOf, 0, 0, 0)).toMatch(/at least one/);
    expect(gameWinsEntryError(bestOf, 0, 0, 3)).toBeNull();
  });

  it("rejects non-integer or negative wins", () => {
    expect(gameWinsEntryError(3, 1.5, 0)).toMatch(/whole number/);
    expect(gameWinsEntryError(3, -1, 0)).toMatch(/whole number/);
    expect(gameWinsEntryError(3, 0, Number.NaN)).toMatch(/whole number/);
  });

  it("rejects wins beyond the required count", () => {
    expect(gameWinsEntryError(3, 3, 0)).toMatch(/won at 2 game wins/);
    expect(gameWinsEntryError(1, 2, 0)).toMatch(/won at 1 game win/);
    expect(gameWinsEntryError(5, 4, 0)).toMatch(/won at 3 game wins/);
  });

  it("rejects totals beyond the match length", () => {
    expect(gameWinsEntryError(3, 2, 2)).toMatch(/total at most 3/);
    expect(gameWinsEntryError(1, 1, 1)).toMatch(/total at most 1/);
    expect(gameWinsEntryError(5, 3, 3)).toMatch(/total at most 5/);
  });

  it("bounds drawn games at the flat cap without counting them toward X", () => {
    expect(gameWinsEntryError(3, 1, 1, 1)).toBeNull();
    expect(gameWinsEntryError(1, 0, 0, 2)).toBeNull();
    expect(gameWinsEntryError(3, 2, 1, 3)).toBeNull();
    expect(gameWinsEntryError(3, 0, 0, 4)).toMatch(/at most 3 drawn games/);
    expect(gameWinsEntryError(3, 0, 0, -1)).toMatch(/whole number/);
    expect(gameWinsEntryError(3, 0, 0, 1.5)).toMatch(/whole number/);
  });
});

describe("matchDrawError", () => {
  it("passes decisive scorelines and any scoreline where draws are allowed", () => {
    expect(matchDrawError(true, 1, 1)).toBeNull();
    expect(matchDrawError(true, 0, 0)).toBeNull();
    expect(matchDrawError(false, 2, 1)).toBeNull();
    expect(matchDrawError(false, 0, 1)).toBeNull();
  });

  it("rejects equal game wins when draws are forbidden, 0–0 included", () => {
    expect(matchDrawError(false, 1, 1)).toBe(
      "Single-elimination matches cannot end in a draw",
    );
    expect(matchDrawError(false, 0, 0)).toBe(
      "Single-elimination matches cannot end in a draw",
    );
  });
});
