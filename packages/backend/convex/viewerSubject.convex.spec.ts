import { expect, test } from "vitest";
import { api } from "./_generated/api";
import { playerIdentity } from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

test("a reconnect observation identifies only its caller without creating a profile", async () => {
  const t = createConvexTest();
  const args = { observation: 2 };
  for (const n of [1, 2]) {
    const identity = playerIdentity(n);
    const viewer = t.withIdentity(identity);
    expect(await viewer.query(api.users.viewerSubject, args)).toBe(
      identity.subject,
    );
    expect(await viewer.query(api.users.me, {})).toBeNull();
  }
  expect(await t.query(api.users.viewerSubject, args)).toBeNull();
});
