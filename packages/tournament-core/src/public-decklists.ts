import { api } from "@paper-pairings/backend/convex/_generated/api";
import { boardCardCount } from "@paper-pairings/shared/decklist";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { MyCurrentMatch } from "./types";
import { useQuery } from "convex/react";
import { useEffect, useState } from "react";

export type DecklistReaderProps = {
  publicCode: string;
  inviteCode?: string;
  code?: string;
};

// Mount inside the open reader only. Keep the search while viewing a list,
// never hold on to a previous query's results during a change of access.
export function usePublicDecklists({
  publicCode,
  inviteCode,
  code,
}: DecklistReaderProps) {
  const [search, setSearch] = useState("");
  const [term, setTerm] = useState("");
  const pending = search.trim() !== term;
  useEffect(() => {
    if (!pending) return;
    const timeout = setTimeout(() => setTerm(search.trim()), 200);
    return () => clearTimeout(timeout);
  }, [search, pending]);

  // Keep the live, access-checked subscription during typing. Change it only
  // when the search settles, without caching any results in component state.
  const players = useQuery(
    api.tournaments.publicResults.listPublicDecklists,
    code ? "skip" : { publicCode, inviteCode, search: term },
  );
  const list = useQuery(
    api.tournaments.publicResults.getPublicDecklist,
    code ? { publicCode, inviteCode, code } : "skip",
  );
  const { boards, status: listStatus } = publishedDetail(list);
  const status = code
    ? listStatus
    : players === undefined
      ? "Loading decklists…"
      : players === null
        ? "Decklists are unavailable."
        : players.length
          ? `${players.length} ${players.length === 1 ? "decklist" : "decklists"}`
          : term
            ? "No matching players."
            : "No decklists to show.";
  const settled = code ? list !== undefined : !pending && players !== undefined;
  return { search, setSearch, players, boards, status, settled };
}

export type OpponentDecklistLink = FunctionArgs<
  typeof api.tournaments.player.getOpponentDecklist
>;

// Match cards can retain the previous pairing through a reconnect. Only a
// live observation may offer or keep open the opponent reader.
export function opponentDecklistLink(
  view: MyCurrentMatch | undefined,
  connected: boolean,
) {
  if (!connected || view?.kind !== "match" || view.me.isBye) return;
  const link = view.opponent?.decklist;
  return link?.matchId === view.match._id ? link : undefined;
}

export function useOpponentDecklist(link: OpponentDecklistLink) {
  const list = useQuery(api.tournaments.player.getOpponentDecklist, link);
  return publishedDetail(list);
}

function publishedDetail(
  list:
    | FunctionReturnType<typeof api.tournaments.publicResults.getPublicDecklist>
    | undefined,
) {
  const status =
    list === undefined
      ? "Loading decklist…"
      : list === null
        ? "This decklist is unavailable."
        : list.name;
  const boards = list
    ? [
        { title: "Maindeck", cards: list.maindeck },
        {
          title: "Sideboard",
          cards: list.sideboard,
          companion: list.companion,
        },
      ].map(({ title, cards, companion }) => ({
        companion,
        title,
        cards,
        total: boardCardCount(cards),
      }))
    : [];
  return { status, boards, settled: list !== undefined };
}
