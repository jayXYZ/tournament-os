import { readFileSync } from "node:fs";
import * as outputs from "@paper-pairings/backend/convex/broadcasts/outputs";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { clockText, followOutput, pageIndex } from "./own-page";

const convex = vi.hoisted(() => ({
  push: (_data: unknown) => {},
  fail: (_error: Error) => {},
  stop: vi.fn(),
  calls: [] as Array<unknown>,
}));
vi.mock("convex/browser", () => ({
  ConvexClient: class {
    onUpdate(
      _query: unknown,
      args: unknown,
      push: typeof convex.push,
      fail: typeof convex.fail,
    ) {
      Object.assign(convex, { push, fail });
      convex.calls.push(args);
      return convex.stop;
    }
  },
}));

beforeEach(() => {
  vi.useFakeTimers({ now: 100_000 });
  vi.stubGlobal("window", {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a page follows an output link", async () => {
  const onChange = vi.fn();
  for (const link of ["", "ABC", "https://overlay.test/o/other/ABC"])
    expect(() => followOutput(link, onChange)).toThrow("output link");
  const stop = followOutput("https://overlay.test/o/card/ABC123", onChange);
  expect(convex.calls).toEqual([{ code: "ABC123" }]);
  convex.push({ palette: "dark", card: null });
  convex.push(null);
  await Promise.resolve();
  // The palette is for the built-in looks, and is not part of the contract.
  expect(onChange.mock.calls).toEqual([[{ card: null }], [null]]);
  // Not even with what was already on its way.
  convex.push({ palette: "dark", card: null });
  stop();
  stop();
  await Promise.resolve();
  expect(onChange).toHaveBeenCalledTimes(2);
  expect(convex.stop).toHaveBeenCalledOnce();
});

test("clocks and pages follow the time", () => {
  expect(clockText(null)).toBe("");
  expect(clockText({ kind: "running", endsAt: 160_000 })).toBe("1:00");
  expect(clockText({ kind: "running", endsAt: 85_000 })).toBe("+0:15");
  expect(clockText({ kind: "paused", remainingMs: 90_000 })).toBe("1:30");
  expect(pageIndex(null, 1)).toBe(0);
  expect(pageIndex({ seconds: 10, startedAt: 0 }, 0)).toBe(0);
  expect(pageIndex({ seconds: 10, startedAt: 75_000 }, 2)).toBe(0);
  expect(pageIndex({ seconds: 10, startedAt: 85_000 }, 2)).toBe(1);
});

// A Convex validator as its function exports it.
type Shape =
  | {
      type: "object";
      value: Record<string, { fieldType: Shape; optional: boolean }>;
    }
  | { type: "array"; value: Shape }
  | { type: "union"; value: Array<Shape> }
  | { type: "literal"; value: unknown }
  | { type: "string" | "number" | "boolean" | "null" };

const variants = (shape: Shape): Array<Shape> =>
  shape.type === "union" ? shape.value.flatMap(variants) : [shape];

function typeName(shape: Shape): string {
  const names = variants(shape).map((variant) => {
    if (variant.type === "literal") return JSON.stringify(variant.value);
    if (variant.type !== "array") return variant.type;
    const item = typeName(variant.value);
    return item.includes("|") ? `(${item})[]` : `${item}[]`;
  });
  const last = (name: string) => Number(name === "null");
  return [...new Set(names)].sort((a, b) => last(a) - last(b)).join(" | ");
}

function fieldsOf(shape: Shape, path = ""): Array<[string, string]> {
  const fields = new Map<string, Array<Shape>>();
  return variants(shape)
    .flatMap((variant): Array<[string, string]> => {
      if (variant.type === "array") return fieldsOf(variant.value, `${path}[]`);
      if (variant.type === "object")
        for (const [name, { fieldType, optional }] of Object.entries(
          variant.value,
        )) {
          // The guide promises null, never a field that is missing.
          expect(optional, name).toBe(false);
          fields.set(name, [...(fields.get(name) ?? []), fieldType]);
        }
      return [];
    })
    .concat(
      [...fields].flatMap(([name, value]) => {
        const field: Shape = { type: "union", value };
        const at = path ? `${path}.${name}` : name;
        return [[at, typeName(field)] as [string, string]].concat(
          fieldsOf(field, at),
        );
      }),
    );
}

const guide = readFileSync(
  new URL("../../../docs/broadcast-own-page.md", import.meta.url),
  "utf8",
);
const { look: _look, reportConnected: _report, ...kinds } = outputs;

test("the guide has a table for every kind of output", () => {
  const fields = guide.split("\n## Fields\n")[1];
  const tables = fields
    .split("\n### ")
    .filter((section) => section.includes("| Field "))
    .map((section) => section.split("\n")[0]);
  expect(tables.sort()).toEqual(Object.keys(kinds).sort());
});

// Pages outside this repository read these fields. If this fails because one
// was removed or changed, bring it back: the guide promises notice first.
test.each(Object.entries(kinds))(
  "the guide lists what a %s output sends",
  (kind, output) => {
    const { exportReturns } = output as unknown as {
      exportReturns: () => string;
    };
    const sent = fieldsOf(JSON.parse(exportReturns()) as Shape).filter(
      ([name]) => name !== "palette",
    );
    const section = guide.split(`\n### ${kind}\n`)[1].split("\n### ")[0];
    const listed = [...section.matchAll(/^\| `(.+?)` +\| `(.+?)` +\|/gm)].map(
      ([, name, type]) => [name, type.replaceAll("\\|", "|")],
    );
    expect(Object.fromEntries(listed)).toEqual(Object.fromEntries(sent));
  },
);
