import { expect, test, vi } from "vitest";
import { list } from "./bottom-bar";
import { clockText } from "./clock";
import { reportError, withoutCodes } from "./report-error";
import { parseRoute } from "./route";

test("only an output link opens an output", () => {
  expect(parseRoute("/o/match/7Q4K9")).toEqual({
    kind: "match",
    code: "7Q4K9",
  });
  for (const kind of [
    "timer",
    "commentary",
    "standings",
    "bracket",
    "deck",
    "card",
  ])
    expect(parseRoute(`/o/${kind}/7Q4K9/`)?.kind).toBe(kind);
  for (const path of ["/", "/o/match/", "/o/page/7Q4K9", "/o/match/a/b"])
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
  const code = "7Q4K9M2XWB7Q4K9M2XWB";
  const event: Record<string, unknown> = {
    event_id: "0123456789abcdef0123456789abcdef",
    request: { url: `https://overlay.test/o/match/${code}?guides=1` },
    breadcrumbs: [
      { data: { to: `/o/timer/${code}`, key: `output:1:match:${code}` } },
      { message: encodeURIComponent(encodeURIComponent(`/o/match/${code}`)) },
      Object.freeze({ message: "unchanged" }),
    ],
    extra: { args: JSON.stringify({ code }, null, 1), code },
  };
  event.itself = event;
  withoutCodes(event);
  delete event.itself;
  expect(JSON.stringify(event)).not.toContain("M2XWB");
  expect(event.event_id).toBe("0123456789abcdef0123456789abcdef");
});

test("a failure that repeats is reported once, whatever its request number", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  reportError(new Error("[Request ID: 1a] Server Error"));
  reportError(new Error("[Request ID: 2b] Server Error"));
  expect(log).toHaveBeenCalledTimes(1);
  log.mockRestore();
});
