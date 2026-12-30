import { expect, test } from "vitest";

import { applyTrackerAction, type TrackerAction } from "./live-game";

const player = (registrationId: string, life = 20, gamesWon = 0) => ({
  registrationId,
  life,
  gamesWon,
});
const start = { gameNumber: 1, players: [player("a"), player("b")] };
const life = (change: number): TrackerAction<string> => ({
  kind: "life",
  changes: [{ registrationId: "a", change }],
});
const won: TrackerAction<string> = { kind: "finish", winner: "a" };

test("a tracker action changes only the game it was meant for", () => {
  const hit = applyTrackerAction(start, 3, 1, life(-4))!;
  expect(hit.players).toEqual([player("a", 16), player("b")]);
  const next = applyTrackerAction(hit, 3, 1, won)!;
  expect(next).toEqual({
    gameNumber: 2,
    players: [player("a", 20, 1), player("b")],
  });
  expect(applyTrackerAction(next, 3, 1, life(-4))).toBeNull();
  expect(applyTrackerAction(next, 3, 1, won)).toBeNull();
});

test("the deciding game keeps its totals and takes no more changes", () => {
  const hit = applyTrackerAction(start, 1, 1, life(-4))!;
  const over = applyTrackerAction(hit, 1, 1, won)!;
  expect(over).toEqual({
    gameNumber: 1,
    players: [player("a", 16, 1), player("b")],
  });
  expect(applyTrackerAction(over, 1, 1, won)).toBeNull();
  expect(applyTrackerAction(over, 1, 1, life(-1))).toBeNull();
});

test("a winner who is not in the match changes nothing", () => {
  const winner: TrackerAction<string> = { kind: "finish", winner: "c" };
  expect(applyTrackerAction(start, 3, 1, winner)).toBeNull();
});

test("a drawn game adds no win and life stays within three digits", () => {
  const drawn: TrackerAction<string> = { kind: "finish", winner: null };
  expect(applyTrackerAction(start, 3, 1, drawn)).toEqual({
    ...start,
    gameNumber: 2,
  });
  expect(applyTrackerAction(start, 3, 1, life(5000))!.players[0].life).toBe(
    999,
  );
  expect(applyTrackerAction(start, 3, 1, life(-5000))!.players[0].life).toBe(
    -99,
  );
});
