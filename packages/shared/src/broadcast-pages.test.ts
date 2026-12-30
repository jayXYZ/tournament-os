import { expect, test } from "vitest";

import { timedPage } from "./broadcast-pages";

test("timed pages follow the clock and start over after the last", () => {
  const timer = { seconds: 10, startedAt: 50_000 };
  const at = (now: number) => timedPage(timer, 3, now);
  expect([50_000, 59_999, 60_000, 79_999, 80_000].map(at)).toEqual([
    0, 0, 1, 2, 0,
  ]);
  expect(at(1000)).toBe(0);
  expect(timedPage(timer, 1, 999_999)).toBe(0);
});
