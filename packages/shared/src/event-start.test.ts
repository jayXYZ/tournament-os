import { expect, test } from "vitest";
import { startsWithin } from "./event-start";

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
