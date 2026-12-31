import { expect, test } from "vitest";
import { formatOnDemandHours, startsWithin } from "./event-start";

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
