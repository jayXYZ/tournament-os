import { expect, test } from "vitest";
import { isOnSale } from "./ticket-sales";

const ticket = { salesOpen: true, saleStartDate: 1000, saleEndDate: 2000 };

test("a sale runs from its start through its end", () => {
  expect([999, 1000, 2000, 2001].map((now) => isOnSale(ticket, now))).toEqual([
    false,
    true,
    true,
    false,
  ]);
});

test.each([null, undefined])(
  "a sale with no start (%s) is already running",
  (saleStartDate) => {
    expect(isOnSale({ ...ticket, saleStartDate }, 0)).toBe(true);
    expect(isOnSale({ ...ticket, saleStartDate }, 2001)).toBe(false);
  },
);

test("nothing is on sale while its convention isn't selling", () => {
  expect(isOnSale({ ...ticket, salesOpen: false }, 1500)).toBe(false);
});
