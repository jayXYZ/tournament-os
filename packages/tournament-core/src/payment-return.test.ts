import { expect, test } from "vitest";
import { paymentAppLink, paymentReturnState } from "./payment-return";

test("no entry verdict before both server reads settle", () => {
  expect(paymentReturnState(undefined, true)).toBe("loading");
  expect(paymentReturnState({ status: "paid" }, undefined)).toBe("loading");
  expect(paymentReturnState(null, true)).toBe("missing");
  expect(paymentReturnState({ status: "paid" }, false)).toBe("unconfirmed");
  expect(paymentReturnState({ status: "paid" }, true)).toBe("confirmed");
  expect(paymentReturnState({ status: "authorized" }, false)).toBe("loading");
  expect(paymentReturnState({ status: "authorized" }, true)).toBe("held");
  expect(paymentReturnState({ status: "failed" }, true)).toBe("unpaid");
  expect(paymentReturnState({ status: "failed" }, false)).toBe("incomplete");
});

test.each([
  ["awaiting_payment", "awaiting"],
  ["requires_payment", "required"],
  ["expired", "incomplete"],
  ["canceled", "incomplete"],
  ["refunded", "refunded"],
  ["partially_refunded", "partially_refunded"],
  ["disputed", "disputed"],
] as const)(
  "a seat alone never turns %s into payment confirmation",
  (status, state) => {
    expect(paymentReturnState({ status }, true)).toBe(state);
    expect(paymentReturnState({ status }, false)).toBe(state);
  },
);

test("the app link admits only a public event code and a public attempt UUID", () => {
  const attempt = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  for (const code of [
    "ABC1234567",
    "A/B123",
    "A?B123",
    "ABC123#other",
    "ABC123/..",
  ]) {
    expect(paymentAppLink(code, attempt, false)).toBeNull();
  }
  expect(paymentAppLink("ABC123", attempt + "&invite=hidden", true)).toBeNull();
  expect(paymentAppLink("ABC123", "cs_test_fake", false)).toBeNull();
});
