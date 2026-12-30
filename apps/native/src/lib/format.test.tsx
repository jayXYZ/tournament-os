import { expect, test } from "vitest";
import { formatEventDate, formatEventStart } from "./format";

test("the join screen labels venue time across daylight saving changes", () => {
  for (const instant of ["2027-03-13T15:30Z", "2027-03-14T14:30Z"]) {
    expect(formatEventDate(Date.parse(instant), "America/New_York")).toMatch(
      /10:30 AM .*America\/New_York/,
    );
  }
});

test("an on-demand event shows its day, never the time it could start by", () => {
  const event = {
    startDate: Date.parse("2027-03-07T04:59:59.999Z"),
    timeZone: "America/New_York",
  };
  expect(
    formatEventStart({
      ...event,
      onDemand: {
        opensAt: Date.parse("2027-03-06T05:00Z"),
        closesAt: event.startDate,
      },
    }),
  ).toBe("On demand · Saturday, March 6, 2027");
  // Starting replaces the start date and leaves the day on the event.
  expect(
    formatEventStart({
      ...event,
      startDate: Date.parse("2027-03-06T19:05Z"),
      onDemand: {
        opensAt: Date.parse("2027-03-06T05:00Z"),
        closesAt: event.startDate,
      },
    }),
  ).toMatch(/2:05 PM/);
});
