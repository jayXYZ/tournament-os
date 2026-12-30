import { describe, expect, it } from "vitest";

import { describeSession, type SeriesSession } from "./series.ts";

const day = { opensAt: 1000, closesAt: 2000 };
const session: SeriesSession = {
  _id: "session" as SeriesSession["_id"],
  name: "Pod #2",
  publicCode: "7KQ2MX",
  format: "draft",
  lifecycle: "registration",
  startDate: day.closesAt,
  onDemand: day,
  timeZone: "UTC",
  playerCapacity: 8,
  registeredCount: 3,
  entryStatus: undefined,
  canClaim: false,
};

describe("describeSession", () => {
  it.each<[string, Partial<SeriesSession>, number, string, string | null]>([
    ["has room", {}, 1500, "open", null],
    ["is full", { registeredCount: 8 }, 1500, "other", "Full"],
    ["is for a later day", {}, 500, "other", "Not open yet"],
    ["is past its day", {}, 2500, "other", "Registration closed"],
    ["is drafting", { draftStarted: true }, 1500, "other", null],
    ["is under way", { lifecycle: "in_progress" }, 1500, "other", null],
    [
      "holds the viewer's seat",
      { entryStatus: "confirmed", registeredCount: 8 },
      1500,
      "mine",
      "You’re registered",
    ],
    [
      "is one the viewer is playing",
      { entryStatus: "confirmed", lifecycle: "in_progress" },
      1500,
      "mine",
      "You’re registered",
    ],
    [
      "has the viewer's application",
      { entryStatus: "pending" },
      1500,
      "mine",
      "Application sent",
    ],
    [
      "has a seat to claim",
      { canClaim: true, registeredCount: 8 },
      1500,
      "mine",
      "A seat is saved for you",
    ],
    [
      "is one the viewer left",
      { entryStatus: "cancelled" },
      1500,
      "open",
      null,
    ],
    [
      "is one the viewer finished",
      { entryStatus: "confirmed", lifecycle: "completed" },
      1500,
      "other",
      null,
    ],
  ])("a session that %s", (_, change, now, group, note) => {
    expect(describeSession({ ...session, ...change }, now)).toEqual({
      group,
      note,
    });
  });
});
