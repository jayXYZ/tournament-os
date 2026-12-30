import { describe, expect, test } from "vitest";

import { phaseDrafts, podSizes, tableSeatPositions } from "./draft";

test.each([
  [2, [2]],
  [5, [5]],
  [8, [8]],
  [9, [9]],
  [10, [10]],
  [11, [6, 5]],
  [12, [6, 6]],
  [14, [8, 6]],
  [16, [8, 8]],
  [17, [8, 9]],
  [18, [10, 8]],
  [20, [8, 6, 6]],
  [25, [8, 8, 9]],
  [26, [10, 8, 8]],
  [28, [8, 8, 6, 6]],
  [33, [8, 8, 8, 9]],
])("%i players split into pods of %j", (players, sizes) => {
  expect(podSizes(players)).toEqual(sizes);
});

test("pods hold the whole field and only an odd field has an odd pod", () => {
  for (let players = 2; players <= 512; players += 1) {
    const sizes = podSizes(players);
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(players);
    expect(sizes.filter((size) => size % 2 === 1)).toHaveLength(players % 2);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(10);
    if (players > 11) expect(Math.min(...sizes)).toBeGreaterThanOrEqual(6);
  }
});

test("only draft events draft, and later phases can keep their decks", () => {
  expect(phaseDrafts({ format: "draft" }, { phaseOrder: 1 })).toBe(true);
  expect(phaseDrafts({ format: "draft" }, { phaseOrder: 2 })).toBe(true);
  expect(
    phaseDrafts({ format: "draft" }, { phaseOrder: 2, keepDecks: true }),
  ).toBe(false);
  expect(
    phaseDrafts({ format: "draft" }, { phaseOrder: 1, keepDecks: true }),
  ).toBe(true);
  expect(phaseDrafts({ format: "standard" }, { phaseOrder: 1 })).toBe(false);
});

describe("table seats", () => {
  test("put the viewer at the bottom", () => {
    const seats = tableSeatPositions(8, 5);
    expect(seats[4].x).toBeCloseTo(0);
    expect(seats[4].y).toBeCloseTo(1);
    // The seat four away sits directly opposite.
    expect(seats[0].y).toBeCloseTo(-1);
  });

  test("run clockwise, so the next seat is on the viewer's left", () => {
    const seats = tableSeatPositions(8, 1);
    expect(seats[1].x).toBeLessThan(0);
    expect(seats[7].x).toBeGreaterThan(0);
  });
});
