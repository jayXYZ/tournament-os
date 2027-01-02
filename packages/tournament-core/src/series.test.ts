import { describe, expect, it } from "vitest";

import { describeSession, type SeriesSession } from "./series.ts";

const day = { opensAt: 1000, closesAt: 2000 };
const session: SeriesSession = {
  _id: "session" as SeriesSession["_id"],
  name: "Pod #2",
  publicCode: "7KQ2MX",
  format: "draft",
  lifecycle: "upcoming",
  registration: "open",
  startDate: day.closesAt,
  onDemand: day,
  timeZone: "UTC",
  playerCapacity: 8,
  registeredCount: 3,
  entryStatus: undefined,
  participationStatus: undefined,
  awaitingReview: false,
  canClaim: false,
  queueBusy: false,
  forming: false,
  checkInBy: undefined,
  checkedIn: false,
  registrationRequiresApproval: false,
};

// A session with its own size. An on-demand event's line takes many more.
const full = { onDemand: undefined, registeredCount: 8 };

describe("describeSession", () => {
  it.each<[string, Partial<SeriesSession>, number, string, string | null]>([
    ["has room", {}, 1500, "open", null],
    ["is full", full, 1500, "other", "Full"],
    ["is for a later day", {}, 500, "other", "Not open yet"],
    ["is past its day", {}, 2500, "other", "Registration closed"],
    [
      "its organizer closed",
      { registration: "closed" },
      1500,
      "other",
      "Registration closed",
    ],
    [
      "opens at a set time",
      {
        registration: "closed",
        registrationOpensAt: Date.parse("2099-03-06T23:00Z"),
        timeZone: "America/New_York",
      },
      1500,
      "other",
      expect.stringMatching(
        /^Registration opens Friday, March 6, 2099 at 6:00\sPM EST$/,
      ) as string,
    ],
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
      { entryStatus: "pending", awaitingReview: true },
      1500,
      "mine",
      "Application sent",
    ],
    [
      "waits on the viewer's payment",
      { entryStatus: "pending" },
      1500,
      "mine",
      "Payment needed",
    ],
    [
      "queues players once full",
      { ...full, automaticWaitlist: true },
      1500,
      "open",
      "Waitlist open",
    ],
    [
      "holds its free seat for the queue",
      { automaticWaitlist: true, queueBusy: true },
      1500,
      "open",
      "Waitlist open",
    ],
    [
      "declined the viewer",
      { entryStatus: "rejected" },
      1500,
      "other",
      "Your registration was declined",
    ],
    [
      "takes applications once full",
      {
        ...full,
        automaticWaitlist: true,
        registrationRequiresApproval: true,
      },
      1500,
      "open",
      "Applications open",
    ],
    [
      "the viewer dropped from",
      {
        entryStatus: "confirmed",
        participationStatus: "dropped",
        lifecycle: "in_progress",
      },
      1500,
      "other",
      "You’re no longer playing",
    ],
    ["is invite only", { inviteOnly: true }, 1500, "other", "Invitation only"],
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
    expect(describeSession({ ...session, ...change }, now, false)).toEqual({
      group,
      note,
    });
  });

  it.each<[Partial<SeriesSession>, string, string | null]>([
    [{ entryStatus: "confirmed" }, "mine", "Suspended"],
    [{ entryStatus: "pending" }, "mine", "Suspended"],
    [{ entryStatus: "cancelled" }, "other", "Suspended"],
    [{ entryStatus: "confirmed", lifecycle: "completed" }, "other", null],
  ])("a suspended organizer's session %j", (change, group, note) => {
    expect(describeSession({ ...session, ...change }, 1500, true)).toEqual({
      group,
      note,
    });
  });
});
