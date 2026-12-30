import {
  createDefaultTournamentCreationPhase,
  toTournamentCreationPhasePayload,
  type CompetitiveFormat,
  type TournamentCreationPhaseForm,
} from "./tournament-creation-utils";

export type TournamentStructureId =
  | "draft"
  | "swiss"
  | "swiss_top_8"
  | "two_day";

export type TournamentStructure = {
  id: TournamentStructureId;
  name: string;
  description: string;
  // A starting capacity. Draft is one pod, so it fixes both the
  // size and the format. The others leave them to the organizer.
  playerCapacity: string;
  phases: TournamentCreationPhaseForm[];
};

const phase = (
  order: number,
  settings: Partial<TournamentCreationPhaseForm> = {},
): TournamentCreationPhaseForm => ({
  ...createDefaultTournamentCreationPhase(`phase-${order}`),
  ...settings,
});
const topEight = {
  phaseCutoffKind: "top_X_players",
  phaseCutoffValue: "8",
} as const;
const playoff = { phaseType: "single_elimination" } as const;
const rounds = (count: number) =>
  ({ phaseRoundMode: "fixed", phaseTotalRounds: String(count) }) as const;

// The structures an organizer can pick without opening the phase editor.
// Each is an ordinary set of phases, so Advanced can change any of it.
export const tournamentStructures: readonly TournamentStructure[] = [
  {
    id: "draft",
    name: "Draft",
    description: "One pod of 8 players. 3 Swiss rounds within the pod.",
    playerCapacity: "8",
    // Dynamic, so a pod that starts short still gets the right length.
    phases: [phase(1)],
  },
  {
    id: "swiss",
    name: "Swiss only",
    description: "4 Swiss rounds with no playoff.",
    playerCapacity: "32",
    phases: [phase(1, rounds(4))],
  },
  {
    id: "swiss_top_8",
    name: "Swiss + Top 8",
    description:
      "Swiss rounds based on how many players start, with the last one power paired. Then a top 8 playoff.",
    playerCapacity: "32",
    phases: [phase(1, topEight), phase(2, playoff)],
  },
  {
    id: "two_day",
    name: "2-Day event",
    description:
      "9 Swiss rounds, then 6 more for players with 18 or more points, with the last one power paired. Then a top 8 playoff.",
    // Nine rounds is the dynamic length for a field this size.
    playerCapacity: "512",
    phases: [
      phase(1, {
        ...rounds(9),
        phaseCutoffKind: "X_points_or_more",
        phaseCutoffValue: "18",
        powerPairFinalRound: false,
      }),
      phase(2, { ...rounds(6), ...topEight }),
      phase(3, playoff),
    ],
  },
];

const payload = (phases: TournamentCreationPhaseForm[]) =>
  JSON.stringify(toTournamentCreationPhasePayload(phases));

// The structure these settings amount to, or undefined once Advanced has
// changed them into something not on the list.
export function matchingTournamentStructure(settings: {
  format: CompetitiveFormat;
  playerCapacity: string;
  phases: TournamentCreationPhaseForm[];
}): TournamentStructure | undefined {
  const drafts = settings.format === "draft";
  return tournamentStructures.find(
    (structure) =>
      (structure.id === "draft") === drafts &&
      (!drafts || settings.playerCapacity === structure.playerCapacity) &&
      payload(structure.phases) === payload(settings.phases),
  );
}
