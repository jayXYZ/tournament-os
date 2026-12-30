import { FIELDS_BY_KIND } from "@paper-pairings/shared/broadcast-look";
import { expect, test } from "vitest";
import { list } from "./bottom-bar";
import { clockText } from "./clock";
import { templateContent } from "./template-content";
import type { TemplateData } from "./template-content";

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

const clock = { kind: "paused", remainingMs: 90_000 } as const;
const card = { name: "Fire // Ice", image: "fire" };
const person = (name: string) => ({ name, detail: `@${name}` });
const player = (name: string, deck: string | null) => ({
  name,
  deck,
  record: "5-1",
  life: 0,
  gamesWon: 1,
});
const full: Array<TemplateData> = [
  {
    kind: "match",
    data: {
      palette: "dark",
      event: "Regional",
      commentators: ["Ada", "Grace", "Alan", "Edsger"],
      match: {
        round: "Round 7",
        bestOf: 5,
        clock,
        extensionMs: 300_000,
        players: [player("Barbara", "Izzet Phoenix"), player("Donald", null)],
      },
    },
  },
  {
    kind: "commentary",
    data: {
      palette: "dark",
      layout: "bar",
      event: "Regional",
      round: "Round 7",
      commentators: ["Ada", "Grace", "Alan", "Edsger"].map(person),
    },
  },
  { kind: "timer", data: { palette: "dark", label: "Round 7", clock } },
  { kind: "card", data: { palette: "dark", card } },
];

test("every field the editor offers has something to show", () => {
  for (const shows of full) {
    const { clock: shown, text } = templateContent(shows)!;
    for (const field of FIELDS_BY_KIND[shows.kind])
      if (field === "clock") expect(shown).toEqual(clock);
      else if (field !== "text") expect(text, field).toHaveProperty(field);
  }
});

test("a match reads as the built-in overlay does", () => {
  const { games, text } = templateContent(full[0])!;
  expect(games).toEqual({ wins: 3, left: 1, right: 1 });
  expect(text).toMatchObject({
    round: "Round 7 +5 min",
    leftLife: "0",
    leftDeckAndRecord: "Izzet Phoenix | 5-1",
    rightDeck: null,
    rightDeckAndRecord: "5-1",
    commentators: "Ada, Grace, Alan & Edsger",
  });
});

test("a template is blank when the built-in overlay would be", () => {
  const [match, commentary] = full;
  expect(
    templateContent({
      ...commentary,
      data: { ...commentary.data, commentators: [] },
    } as TemplateData),
  ).toBeNull();
  expect(
    templateContent({
      kind: "timer",
      data: { palette: "dark", label: "Round 7", clock: null },
    }),
  ).toBeNull();
  expect(
    templateContent({ kind: "card", data: { palette: "dark", card: null } }),
  ).toBeNull();
  // The frame stays up between matches.
  expect(
    templateContent({
      ...match,
      data: { ...match.data, match: null },
    } as TemplateData)?.text.event,
  ).toBe("Regional");
});
