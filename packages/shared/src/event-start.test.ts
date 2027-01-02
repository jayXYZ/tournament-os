import { expect, test } from "vitest";
import {
  formatOnDemandHours,
  formatOpening,
  registrationClosing,
  registrationOpening,
  registrationStatus,
  startsWithin,
} from "./event-start";

// Saturday, March 6 2027 in Los Angeles, and that day and the next in London.
const losAngelesSaturday = {
  opensAt: Date.parse("2027-03-06T08:00Z"),
  closesAt: Date.parse("2027-03-07T08:00Z") - 1,
};
const londonDay = (day: string) => ({
  from: Date.parse(`${day}T00:00Z`),
  to: Date.parse(`${day}T24:00Z`) - 1,
});

test("an on-demand event matches every one of the viewer's days it touches", () => {
  const waiting = {
    startDate: losAngelesSaturday.closesAt,
    onDemand: losAngelesSaturday,
  };
  expect(startsWithin(waiting, londonDay("2027-03-05"))).toBe(false);
  expect(startsWithin(waiting, londonDay("2027-03-06"))).toBe(true);
  expect(startsWithin(waiting, londonDay("2027-03-07"))).toBe(true);
  expect(startsWithin(waiting, londonDay("2027-03-08"))).toBe(false);
  expect(startsWithin(waiting, {})).toBe(true);
});

test("an event with a start matches only that moment, on demand or not", () => {
  const started = {
    startDate: Date.parse("2027-03-06T20:00Z"),
    onDemand: losAngelesSaturday,
  };
  expect(startsWithin(started, londonDay("2027-03-06"))).toBe(true);
  expect(startsWithin(started, londonDay("2027-03-07"))).toBe(false);
  expect(
    startsWithin(
      { startDate: started.startDate },
      { from: started.startDate, to: started.startDate },
    ),
  ).toBe(true);
});

test("hours name one day, or both when they cross midnight", () => {
  const hours = (opensAt: string, closesAt: string) => ({
    opensAt: Date.parse(opensAt),
    closesAt: Date.parse(closesAt),
  });
  const plain = (text: string) => text.replaceAll("\u202f", " ");
  const daytime = hours("2027-03-06T18:00Z", "2027-03-07T04:00Z");
  const zone = "America/Los_Angeles";
  expect(plain(formatOnDemandHours(daytime, zone, "short"))).toBe(
    "Sat, Mar 6, 10:00 AM–8:00 PM",
  );
  expect(plain(formatOnDemandHours(daytime, zone, "long"))).toBe(
    "Saturday, March 6, 2027, 10:00 AM–8:00 PM PST",
  );
  // The same hours reach the next day in London.
  expect(plain(formatOnDemandHours(daytime, "Europe/London", "short"))).toBe(
    "Sat, Mar 6, 6:00 PM – Sun, Mar 7, 4:00 AM",
  );
});

test("registration opens by hand, at a scheduled time, or with an on-demand event's hours", () => {
  const event = { lifecycle: "upcoming", registration: "open" as const };
  const closed = { ...event, registration: "closed" as const };
  const scheduled = { ...closed, registrationOpensAt: 2000 };
  const onDemand = { opensAt: 2000, closesAt: 3000 };
  for (const [input, now, status, opensAt] of [
    [event, 1000, "open", null],
    [closed, 1000, "closed", null],
    [scheduled, 1000, "early", 2000],
    [{ ...event, onDemand }, 1000, "early", 2000],
    [{ ...event, onDemand }, 2500, "open", null],
    [{ ...event, onDemand }, 3001, "closed", null],
    // Closed by hand, whatever its hours say.
    [{ ...closed, onDemand }, 1000, "closed", null],
    [{ ...scheduled, lifecycle: "in_progress" }, 1000, "closed", null],
  ] as const) {
    expect(registrationStatus(input, now)).toBe(status);
    expect(registrationOpening(input, now)).toBe(opensAt);
  }
});

test("a closing time shows only while registration can still close", () => {
  const event = {
    lifecycle: "upcoming",
    registration: "open" as const,
    registrationClosesAt: 3000,
  };
  const closed = { ...event, registration: "closed" as const };
  expect(registrationClosing(event)).toBe(3000);
  expect(registrationClosing({ ...closed, registrationOpensAt: 2000 })).toBe(
    3000,
  );
  expect(registrationClosing(closed)).toBeNull();
  expect(registrationClosing({ ...closed, lifecycle: "setup" })).toBeNull();
  expect(
    registrationClosing({ ...event, registrationClosesAt: undefined }),
  ).toBeNull();
});

test("an opening time names its day and zone", () => {
  expect(
    formatOpening(
      Date.parse("2027-03-06T02:00Z"),
      "America/Los_Angeles",
    ).replaceAll("\u202f", " "),
  ).toBe("Friday, March 5, 2027 at 6:00 PM PST");
});
