import {
  scoreEntryError,
  type BestOf,
} from "@paper-pairings/shared/match-structure";
import { useState } from "react";

export type GameScore = {
  first: number;
  second: number;
  gameDraws: number;
};

export type ScoreDraft = {
  first: number;
  second: number;
  draws: number | null;
  played: boolean;
};

// Each editor is keyed by match and structure. Only explicit counts
// (including a saved zero) persist across win changes. Deriving suggestions
// here keeps them out of the scoring rules.
export function useScoreEntry(
  bestOf: BestOf,
  allowDraws: boolean,
  saved?: GameScore,
) {
  const [draft, setDraft] = useState<ScoreDraft>({
    first: saved?.first ?? 0,
    second: saved?.second ?? 0,
    draws: saved?.gameDraws ?? null,
    played: false,
  });
  return useControlledScoreEntry(bestOf, allowDraws, draft, (change) =>
    setDraft((current) => ({ ...current, ...change })),
  );
}

// Native keeps the unfinished counts above the query retry boundary.
// Confirmation belongs to the mounted editor and never survives a retry.
export function useControlledScoreEntry(
  bestOf: BestOf,
  allowDraws: boolean,
  { first, second, draws, played }: ScoreDraft,
  update: (change: Partial<ScoreDraft>) => void,
) {
  const [confirming, setConfirming] = useState(false);
  const winless = allowDraws && first === 0 && second === 0;
  const intentional = winless && !played && draws === null;
  const split = allowDraws && bestOf === 3 && first === 1 && second === 1;
  const gameDraws = draws ?? (intentional ? 3 : winless || split ? 1 : 0);
  const error = scoreEntryError(bestOf, allowDraws, first, second, gameDraws);
  const score = { first, second, gameDraws };
  const scoreline = `${first}–${second}–${gameDraws}`;
  const prompt =
    error === null && first === second
      ? drawPrompt(score, intentional, split)
      : null;

  function edit(field: "first" | "second" | "draws") {
    return (value: number) => {
      setConfirming(false);
      update({ [field]: value });
    };
  }

  return {
    score,
    scoreline,
    error,
    intentional,
    canChooseIntentional: winless && !intentional,
    suggestion:
      split && draws === null
        ? "Did a game end in a draw? We’ve suggested one. Choose zero if game three never started."
        : null,
    submitLabel: intentional ? "Submit intentional draw (0–0–3)" : null,
    setFirst: edit("first"),
    setSecond: edit("second"),
    setDraws: edit("draws"),
    declineIntentional() {
      setConfirming(false);
      update({ played: true });
    },
    chooseIntentional() {
      setConfirming(false);
      update({ played: false, draws: null });
    },
    confirmation: confirming ? prompt : null,
    dismiss() {
      setConfirming(false);
    },
    request(save: () => void) {
      if (error !== null || confirming) return;
      if (prompt) setConfirming(true);
      else save();
    },
    confirm(save: () => void) {
      if (!confirming || !prompt) return;
      setConfirming(false);
      save();
    },
  };
}

function drawPrompt(
  { first, gameDraws }: GameScore,
  intentional: boolean,
  split: boolean,
) {
  if (intentional) {
    return {
      title: "Did you agree to draw without playing any games?",
      description:
        "The match counts as a draw. Three drawn games affect both players’ tiebreakers.",
    };
  }
  if (first === 0 && gameDraws === 1) {
    return {
      title: "Did game one go to time and end in a draw?",
      description:
        "Confirm only after you’ve finished the end-of-match procedure, including extra turns.",
    };
  }
  if (first === 1 && gameDraws === 0) {
    return {
      title: "Did you split two games with no drawn game?",
      description: split
        ? "If game three was still unfinished after extra turns, record 1–1–1 instead."
        : "Count any game still unfinished after extra turns as drawn.",
    };
  }
  if (split && gameDraws === 1) {
    return {
      title: "Did a game end in a draw?",
      description:
        "An unfinished game after extra turns counts as drawn. If you only split two games, go back and set games drawn to zero.",
    };
  }
  return {
    title: "Confirm the drawn match",
    description: `Each player won ${first} ${first === 1 ? "game" : "games"}. ${gameDraws} ${gameDraws === 1 ? "game was" : "games were"} drawn.`,
  };
}
