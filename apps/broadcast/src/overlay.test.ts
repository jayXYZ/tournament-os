import { expect, test } from "vitest";
import { clockText } from "./clock";
import { list } from "./match-overlay";
import { withoutCodes } from "./report-error";
import { parseRoute } from "./route";

test("only an output link opens an output", () => {
  expect(parseRoute("/o/match/7Q4K9")).toEqual({
    kind: "match",
    code: "7Q4K9",
  });
  expect(parseRoute("/o/timer/7Q4K9/")?.kind).toBe("timer");
  for (const path of ["/", "/o/match/", "/o/deck/7Q4K9", "/o/match/a/b"])
    expect(parseRoute(path)).toBeNull();
});

test("the clock counts from its deadline and turns to overtime", () => {
  const running = { kind: "running", endsAt: 100_000 } as const;
  expect(clockText(running, 40_000)).toEqual({ text: "1:00", overtime: false });
  expect(clockText(running, 105_000).overtime).toBe(true);
  const paused = { kind: "paused", remainingMs: 90_000 } as const;
  expect(clockText(paused, 999_999).text).toBe("1:30");
});

test("commentators read as a sentence", () => {
  expect(list(["Ada"])).toBe("Ada");
  expect(list(["Ada", "Grace"])).toBe("Ada & Grace");
  expect(list(["Ada", "Grace", "Alan"])).toBe("Ada, Grace & Alan");
});

test("an error report never carries an output code", () => {
  const event = {
    request: { url: "https://overlay.test/o/match/SECRET99?guides=1" },
    breadcrumbs: [
      { data: { to: "/o/timer/SECRET99", key: "output:1:match:SECRET99" } },
    ],
    extra: { args: JSON.stringify({ code: "SECRET99" }), code: "SECRET99" },
  };
  expect(JSON.stringify(withoutCodes(event))).not.toContain("SECRET99");
});
