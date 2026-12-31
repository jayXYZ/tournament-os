import { expect, test } from "vitest";
import { markOwnRow } from "./standings";

const table = {
  version: "2.20",
  roundNumber: 2,
  rows: [
    { rank: 1, name: "Sam Lee" },
    { rank: 2, name: "Sam Lee" },
  ],
};
const marks = (own: { version: string; rank: number } | null) =>
  markOwnRow(table, own)?.rows.map((row) => row.isMe);

test("marks one row by place, even when two players share a name", () => {
  expect(marks({ version: "2.20", rank: 2 })).toEqual([false, true]);
});

test("marks nobody without a place or when the two reads disagree", () => {
  expect(marks(null)).toEqual([false, false]);
  expect(marks({ version: "2.19", rank: 2 })).toEqual([false, false]);
  expect(marks({ version: "2.21", rank: 2 })).toEqual([false, false]);
});

test("keeps the rest of the table and passes on a missing one", () => {
  expect(markOwnRow(table, null)).toMatchObject({ roundNumber: 2 });
  expect(markOwnRow(null, { version: "2.20", rank: 1 })).toBeNull();
});
