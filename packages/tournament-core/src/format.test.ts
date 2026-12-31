import { expect, test } from "vitest";

import {
  formatGameScoreline,
  matchResultKindLabel,
  standingStatusLabel,
} from "./format.ts";

test("a drop or DQ outranks any playoff state", () => {
  expect(
    standingStatusLabel({
      registrationStatus: "dropped",
      playoffStatus: "active",
    }),
  ).toBe("Dropped");
  expect(
    standingStatusLabel({
      registrationStatus: "disqualified",
      playoffStatus: "eliminated",
      eliminatedInRoundNumber: 2,
    }),
  ).toBe("DQ");
});

test("playoff states label active players", () => {
  expect(
    standingStatusLabel({
      registrationStatus: "active",
      playoffStatus: "champion",
    }),
  ).toBe("Champion");
  expect(
    standingStatusLabel({
      registrationStatus: "active",
      playoffStatus: "active",
    }),
  ).toBe("Still active");
  expect(
    standingStatusLabel({ registrationStatus: "active", playoffStatus: "cut" }),
  ).toBe("Missed cut");
});

test("a row without a registration status shows playoff results alone", () => {
  expect(standingStatusLabel({ playoffStatus: "champion" })).toBe("Champion");
  expect(standingStatusLabel({ playoffStatus: "cut" })).toBe("Missed cut");
  expect(
    standingStatusLabel({
      playoffStatus: "eliminated",
      eliminatedInRoundNumber: 17,
    }),
  ).toBe("Eliminated R17");
  expect(standingStatusLabel({ playoffStatus: "not_started" })).toBeNull();
});

test("a playoff elimination includes the round when known", () => {
  expect(
    standingStatusLabel({
      registrationStatus: "active",
      playoffStatus: "eliminated",
      eliminatedInRoundNumber: 5,
    }),
  ).toBe("Eliminated R5");
  expect(
    standingStatusLabel({
      registrationStatus: "active",
      playoffStatus: "eliminated",
    }),
  ).toBe("Eliminated");
  expect(
    standingStatusLabel({
      registrationStatus: "active",
      playoffStatus: "eliminated",
      eliminatedInRoundNumber: null,
    }),
  ).toBe("Eliminated");
});

test("a playoff cut outranks an eliminated registration", () => {
  expect(
    standingStatusLabel({
      registrationStatus: "eliminated",
      playoffStatus: "cut",
    }),
  ).toBe("Missed cut");
});

test("an eliminated registration shows through when there is no playoff state", () => {
  expect(standingStatusLabel({ registrationStatus: "eliminated" })).toBe(
    "Eliminated",
  );
  expect(
    standingStatusLabel({
      registrationStatus: "eliminated",
      playoffStatus: "not_started",
    }),
  ).toBe("Eliminated");
});

test("active and unknown players get no marker", () => {
  expect(standingStatusLabel({ registrationStatus: "active" })).toBeNull();
  expect(
    standingStatusLabel({
      registrationStatus: "active",
      playoffStatus: "not_started",
    }),
  ).toBeNull();
  expect(
    standingStatusLabel({ registrationStatus: null, playoffStatus: null }),
  ).toBeNull();
  expect(standingStatusLabel({ registrationStatus: undefined })).toBeNull();
});

test("awarded result kinds the pairing does not already name get a marker", () => {
  expect(matchResultKindLabel("concession")).toBe("Conceded");
  expect(matchResultKindLabel("forfeit")).toBe("Forfeit");
  expect(matchResultKindLabel("no_show")).toBe("No show");
  expect(matchResultKindLabel("dq")).toBe("DQ");
});

test("played, bye, and missing results get no marker", () => {
  expect(matchResultKindLabel("played")).toBeNull();
  // A bye is already named by its opponent-less pairing on every surface,
  // so a marker beside the scoreline would just repeat it.
  expect(matchResultKindLabel("bye")).toBeNull();
  expect(matchResultKindLabel(null)).toBeNull();
  expect(matchResultKindLabel(undefined)).toBeNull();
});

test("only a loss with no games played is a double loss", () => {
  expect(formatGameScoreline(0, 0, 0, "loss")).toBe("Double loss");
  expect(formatGameScoreline(0, 0, 1, "draw")).toBe("0–0–1");
  expect(formatGameScoreline(0, 2, 0, "loss")).toBe("0–2");
  expect(formatGameScoreline(0, 0, 0, "pending")).toBe("0–0");
});
