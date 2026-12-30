import { requiredGameWins } from "@paper-pairings/shared/match-structure";
import { formatTimeExtension } from "@paper-pairings/shared/timer-utils";
import { list } from "./bottom-bar";
import type { ClockData } from "./clock";
import type { CardData, DataOf, MatchData } from "./data";
import type {
  TemplateField,
  TemplateKind,
} from "@paper-pairings/shared/broadcast-look";

type Match = NonNullable<MatchData["match"]>;
export type TemplateData = {
  [TKind in TemplateKind]: { kind: TKind; data: DataOf<TKind> };
}[TemplateKind];

type Content = {
  text: Partial<Record<TemplateField, string | null>>;
  clock?: ClockData;
  games?: { wins: number; left: number; right: number };
  card?: CardData["card"];
};

export const roundText = ({ extensionMs, round }: Match) =>
  extensionMs ? `${round} ${formatTimeExtension(extensionMs)}` : round;

function playerText(side: "left" | "right", player: Match["players"][number]) {
  const { deck, life, name, record } = player;
  return {
    [`${side}Name`]: name,
    [`${side}Deck`]: deck,
    [`${side}Record`]: record,
    // Mirrored, as in the built-in overlay.
    [`${side}DeckAndRecord`]: (side === "left"
      ? [deck, record]
      : [record, deck]
    )
      .filter(Boolean)
      .join(" | "),
    [`${side}Life`]: String(life),
  };
}

const commentatorText = (
  people: Array<{ name: string; detail?: string | null }>,
) =>
  Object.fromEntries([
    ["commentators", list(people.map(({ name }) => name))],
    ...people.flatMap(({ detail, name }, index) => [
      [`commentator${index + 1}`, name],
      [`detail${index + 1}`, detail],
    ]),
  ]);

// What each field says now. Null when the built-in overlay would be blank too:
// no commentators, no clock or no card.
export function templateContent({ data, kind }: TemplateData): Content | null {
  switch (kind) {
    case "match": {
      const { commentators, event, match } = data;
      const people = commentators.map((name) => ({ name }));
      const text = { event, ...commentatorText(people) };
      if (!match) return { text };
      const [left, right] = match.players;
      return {
        text: {
          ...text,
          round: roundText(match),
          ...playerText("left", left),
          ...playerText("right", right),
        },
        clock: match.clock,
        games: {
          wins: requiredGameWins(match.bestOf),
          left: left.gamesWon,
          right: right.gamesWon,
        },
      };
    }
    case "commentary": {
      const { commentators, event, round } = data;
      if (commentators.length === 0) return null;
      return { text: { event, round, ...commentatorText(commentators) } };
    }
    case "timer":
      return data.clock && { text: { round: data.label }, clock: data.clock };
    case "card":
      return (
        data.card && { text: { cardName: data.card.name }, card: data.card }
      );
  }
}
