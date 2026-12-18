import { expect, test } from "vitest";
import { formatEventDate } from "./format";

test("the join screen labels venue time across daylight saving changes", () => {
  for (const instant of ["2027-03-13T15:30Z", "2027-03-14T14:30Z"]) {
    expect(formatEventDate(Date.parse(instant), "America/New_York")).toMatch(
      /10:30 AM .*America\/New_York/,
    );
  }
});
