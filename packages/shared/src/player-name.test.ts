import { expect, test } from "vitest";
import {
  isEmailShaped,
  listedName,
  parsePlayerNames,
  usernameKey,
} from "./player-name";

const draft = {
  username: " Night_Fall ",
  firstName: " Mary  Jane ",
  lastName: "O’Neil-Núñez",
  listedAs: "username" as const,
};

function errors(change: Partial<Parameters<typeof parsePlayerNames>[0]>) {
  const result = parsePlayerNames({ ...draft, ...change });
  return "errors" in result ? Object.keys(result.errors) : [];
}

test("tidies names and lists the chosen one", () => {
  const result = parsePlayerNames(draft);
  if (!("names" in result)) throw new Error("Expected valid names");
  expect(result.names).toEqual({
    username: "Night_Fall",
    firstName: "Mary Jane",
    lastName: "O’Neil-Núñez",
    listedAs: "username",
  });
  expect(listedName(result.names)).toBe("Night_Fall");
  expect(listedName({ ...result.names, listedAs: "realName" })).toBe(
    "Mary Jane O’Neil-Núñez",
  );
  expect(usernameKey(" Night_Fall ")).toBe("night_fall");
});

test.each([
  "",
  "ab",
  "a".repeat(21),
  "_abc",
  "a b c",
  "a@b.co",
  "naïve",
  "BYE",
])("refuses the username %j", (username) =>
  expect(errors({ username })).toEqual(["username"]),
);

test.each(["", "  ", "a".repeat(41), "a@b", "12", "Ja\u202ene", "Ja\nne"])(
  "refuses the real name %j",
  (firstName) => expect(errors({ firstName })).toEqual(["firstName"]),
);

test("requires a listing choice and reports every problem at once", () => {
  expect(errors({ listedAs: undefined })).toEqual(["listedAs"]);
  expect(
    errors({ username: "", firstName: "", lastName: "", listedAs: undefined }),
  ).toEqual(["username", "firstName", "lastName", "listedAs"]);
});

test.each([
  ["a@b", true],
  ["sam@example.com", true],
  ["Sam (sam@example.com)", true],
  ["@sam", false],
  ["Sam @", false],
  ["Sam Lee", false],
])("reads %j as an email address: %s", (name, expected) =>
  expect(isEmailShaped(name)).toBe(expected),
);
