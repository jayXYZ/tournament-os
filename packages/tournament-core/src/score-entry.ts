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

// Each editor is keyed by match and structure. Only explicit counts
// (including a saved zero) persist across win changes. Deriving suggestions
// here keeps them out of the scoring rules.
export function useScoreEntry(
  bestOf: BestOf,
  allowDraws: boolean,
  saved?: GameScore,
) {
  const [first, setFirst] = useState(saved?.first ?? 0);
  const [second, setSecond] = useState(saved?.second ?? 0);
  const [draws, setDraws] = useState<number | null>(saved?.gameDraws ?? null);
  const [played, setPlayed] = useState(false);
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

  function edit(setValue: (value: number) => void) {
    return (value: number) => {
      setConfirming(false);
      setValue(value);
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
    setFirst: edit(setFirst),
    setSecond: edit(setSecond),
    setDraws: edit(setDraws),
    declineIntentional() {
      setConfirming(false);
      setPlayed(true);
    },
    chooseIntentional() {
      setPlayed(false);
      setConfirming(false);
      setDraws(null);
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
