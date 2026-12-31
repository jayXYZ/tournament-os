import { expect, test } from "vitest";
import { orderAt } from "./cancel-outcome";

const cutoff = 1_000_000;
const at = (
  now: number,
  cancelOutcomes: Parameters<typeof orderAt>[0]["cancelOutcomes"],
) => orderAt({ orderId: "order", cancelOutcomes }, now);

test("the outcome changes just after the refund cutoff", () => {
  const terms = { before: "full_refund", after: "no_refund", cutoff };
  expect(at(cutoff - 1, terms).cancelOutcome).toBe("full_refund");
  expect(at(cutoff, terms).cancelOutcome).toBe("full_refund");
  expect(at(cutoff + 1, terms)).toEqual({
    orderId: "order",
    cancelOutcome: "no_refund",
  });
});

test("an order without a cutoff keeps its outcome, and one holding no money has none", () => {
  const always = { before: "hold_released", after: "hold_released" };
  expect(at(Infinity, always).cancelOutcome).toBe("hold_released");
  expect(at(cutoff, null).cancelOutcome).toBeNull();
});
