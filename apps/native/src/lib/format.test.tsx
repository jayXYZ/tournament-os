import { expect, test, vi } from "vitest";
import { formatEventDate, formatEventStart } from "./format";

test("the join screen labels venue time across daylight saving changes", () => {
  for (const instant of ["2027-03-13T15:30Z", "2027-03-14T14:30Z"]) {
    expect(formatEventDate(Date.parse(instant), "America/New_York")).toMatch(
      /10:30 AM .*America\/New_York/,
    );
  }
});

test("an on-demand event shows its hours until it starts", () => {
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
  ).toMatch(/^On demand · Saturday, March 6, 2027, 12:00\sAM–11:59\sPM EST$/);
  // Starting replaces the start date and leaves the hours on the event.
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

test("cards in one time zone share a formatter", () => {
  const build = vi.spyOn(Intl, "DateTimeFormat");
  try {
    const at = Date.parse("2027-03-14T14:30Z");
    for (let i = 0; i < 3; i++) {
      expect(formatEventDate(at, "America/Denver")).toMatch(/8:30\sAM MDT/);
      expect(formatEventDate(at, "Europe/Paris")).toMatch(/3:30\sPM/);
    }
    expect(build).toHaveBeenCalledTimes(2);
  } finally {
    build.mockRestore();
  }
});
