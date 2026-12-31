import type { api } from "@paper-pairings/backend/convex/_generated/api";
import type { FunctionReturnType } from "convex/server";

// What each overlay receives. Types only, so nothing here connects anywhere.
type Outputs = typeof api.broadcasts.outputs;
export type OutputKind = Exclude<keyof Outputs, "look" | "reportConnected">;
export type DataOf<TKind extends OutputKind> = NonNullable<
  FunctionReturnType<Outputs[TKind]>
>;
export type MatchData = DataOf<"match">;
export type TimerData = DataOf<"timer">;
export type CommentaryData = DataOf<"commentary">;
export type StandingsData = DataOf<"standings">;
export type BracketData = DataOf<"bracket">;
export type DeckData = DataOf<"deck">;
export type CardData = DataOf<"card">;
export type OutputData = DataOf<OutputKind>;
export type Look = NonNullable<FunctionReturnType<Outputs["look"]>>;
export type ThemeLook = Extract<Look, { kind: "theme" }>;
