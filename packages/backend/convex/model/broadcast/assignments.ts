import type { Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { binding, tableSelection } from "../../broadcastValues";
import { resultFor, type Official } from "./results";
import { userError, UserError } from "../errors";
import { requireTableNumber, tableHasResult } from "../fixedTables";
import { currentPhaseOrNull } from "../phases";
import { publicPlayerName } from "../publicResults";
import {
  isTwoPlayerTable,
  matchPlayers,
  tableRegistrations,
} from "../tournaments";

export type Selection = Infer<typeof tableSelection>;
export type Binding = Infer<typeof binding>;
type Tournament = Doc<"tournaments">;
type Production = Doc<"broadcastProductions">;
export type Assignment = Doc<"broadcastAssignments">;
export type Table = {
  match: Doc<"tournamentMatches">;
  round: Doc<"tournamentRounds">;
  phase: Doc<"tournamentPhases">;
  a: Doc<"tournamentMatchPlayers">;
  b: Doc<"tournamentMatchPlayers">;
  binding: Binding;
  trackable: boolean;
  official: Official | null;
};

export async function roundForPicker(ctx: QueryCtx, tournament: Tournament) {
  if (tournament.lifecycle !== "in_progress") return null;
  const phase = await currentPhaseOrNull(ctx, tournament._id);
  if (!phase?.phaseCurrentRound || phase.phaseStatus !== "in_progress")
    return null;
  const current = await ctx.db.get(phase.phaseCurrentRound);
  if (
    !current ||
    current.tournamentId !== tournament._id ||
    current.tournamentPhaseId !== phase._id ||
    current.roundStatus !== "in_progress"
  )
    return null;
  return {
    roundId: current._id,
    label: current.roundName,
    published: current.pairingsPublishedAt !== undefined,
    pairingRevision: current.pairingRevision ?? 0,
    rewindRevision: tournament.standingsRewindRevision ?? 0,
  };
}

// Look up the exact reviewed round/table even when a later round exists.
// An input cannot silently follow a redraw or a change of table occupants.
async function tableAt(
  ctx: QueryCtx,
  tournament: Tournament,
  selection: Selection,
): Promise<Table | null> {
  if ((tournament.standingsRewindRevision ?? 0) !== selection.rewindRevision)
    return null;
  const round = await ctx.db.get(selection.roundId);
  if (
    !round ||
    round.tournamentId !== tournament._id ||
    (round.pairingRevision ?? 0) !== selection.pairingRevision ||
    (round.roundStatus !== "in_progress" && round.roundStatus !== "completed")
  )
    return null;
  const phase = await ctx.db.get(round.tournamentPhaseId);
  if (
    !phase ||
    phase.tournamentId !== tournament._id ||
    (phase.phaseStatus !== "in_progress" && phase.phaseStatus !== "completed")
  )
    return null;
  const matches = await ctx.db
    .query("tournamentMatches")
    .withIndex("by_tournamentRoundId_and_tableNumber", (q) =>
      q.eq("tournamentRoundId", round._id).eq("tableNumber", selection.table),
    )
    .take(2);
  const match = matches[0];
  if (
    matches.length !== 1 ||
    match._id !== selection.matchId ||
    match.tournamentId !== tournament._id ||
    match.tournamentPhaseId !== phase._id ||
    match.tableEmpty ||
    match.matchStatus === "cancelled"
  )
    return null;
  const players = await matchPlayers(ctx, match._id);
  if (
    !isTwoPlayerTable(match, players) ||
    players.some((seat) => seat.tournamentRoundId !== round._id)
  )
    return null;
  try {
    await tableRegistrations(ctx, match, players);
  } catch (error) {
    if (error instanceof UserError) return null;
    throw error;
  }
  const [a, b] = players;
  const binding = {
    roundId: round._id,
    matchId: match._id,
    table: selection.table,
    phaseId: phase._id,
    seatA: a._id,
    seatB: b._id,
    registrationA: a.playerId,
    registrationB: b.playerId,
    pairingRevision: selection.pairingRevision,
    rewindRevision: selection.rewindRevision,
    tableStatusRevision: match.tableStatusRevision ?? 0,
  };
  const hasResult = tableHasResult(match);
  const official = hasResult
    ? await resultFor(ctx, match, binding, phase)
    : null;
  if (hasResult && !official) return null;
  const trackable =
    tournament.lifecycle === "in_progress" &&
    phase.phaseStatus === "in_progress" &&
    phase.phaseCurrentRound === round._id &&
    round.roundStatus === "in_progress" &&
    !hasResult;
  return { match, round, phase, a, b, binding, trackable, official };
}

function sameSeats(current: Binding, reviewed: Binding) {
  return (
    current.seatA === reviewed.seatA &&
    current.seatB === reviewed.seatB &&
    current.registrationA === reviewed.registrationA &&
    current.registrationB === reviewed.registrationB &&
    current.phaseId === reviewed.phaseId &&
    current.tableStatusRevision === reviewed.tableStatusRevision
  );
}

export async function selectTable(
  ctx: QueryCtx,
  tournament: Tournament,
  selection: Selection,
  heldAllowed: boolean,
) {
  requireTableNumber(selection.table);
  const current = await roundForPicker(ctx, tournament);
  const row =
    current?.roundId === selection.roundId
      ? await tableAt(ctx, tournament, selection)
      : null;
  if (!row?.trackable)
    throw userError(
      "Review the current pairing. Only open two-player matches can be selected.",
    );
  if (!heldAllowed && row.round.pairingsPublishedAt === undefined)
    throw userError("Publish this round before staging a match.");
  return row;
}

export function labels(table: Table, nameA = true, nameB = true) {
  const first = nameA ? publicPlayerName(table.a.playerName)?.trim() : null;
  const second = nameB ? publicPlayerName(table.b.playerName)?.trim() : null;
  const labelA = first || "Player A";
  const labelB = second || "Player B";
  const key = (name: string) =>
    name.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
  if (key(labelA) === key(labelB))
    return { labelA: "Player A", labelB: "Player B" };
  return { labelA, labelB };
}

export async function candidateView(
  ctx: QueryCtx,
  tournament: Tournament,
  candidate: Binding | undefined,
) {
  if (!candidate) return null;
  const table = await tableAt(ctx, tournament, candidate);
  const {
    roundId,
    matchId,
    table: tableNumber,
    pairingRevision,
    rewindRevision,
  } = candidate;
  const selection = {
    roundId,
    matchId,
    table: tableNumber,
    pairingRevision,
    rewindRevision,
  };
  if (!table?.trackable || !sameSeats(table.binding, candidate))
    return { selection, valid: false, labelA: "", labelB: "" };
  return { selection, valid: true, ...labels(table) };
}

export type Bound = { assignment: Assignment; table: Table };

export async function resolveAssignment(
  ctx: QueryCtx,
  tournament: Tournament,
  production: Production,
  assignmentId: Id<"broadcastAssignments">,
): Promise<Bound | null> {
  const assignment = await ctx.db.get(assignmentId);
  if (
    !assignment ||
    assignment.tournamentId !== tournament._id ||
    production.tournamentId !== tournament._id ||
    assignment.productionId !== production._id ||
    assignment.generation !== production.generation
  )
    return null;
  const table = await tableAt(ctx, tournament, assignment);
  if (
    !table ||
    !sameSeats(table.binding, assignment) ||
    table.round.pairingsPublishedAt !== assignment.pairingsPublishedAt
  )
    return null;
  return { assignment, table };
}

export async function stageAssignment(
  ctx: MutationCtx,
  production: Production,
  table: Table,
) {
  const pairingsPublishedAt = table.round.pairingsPublishedAt;
  if (pairingsPublishedAt === undefined || !table.trackable)
    throw userError("Select a released, open match.");
  const prior = await ctx.db
    .query("broadcastAssignments")
    .withIndex("by_productionId_and_matchId", (q) =>
      q.eq("productionId", production._id).eq("matchId", table.match._id),
    )
    .order("desc")
    .first();
  const current = table.binding;
  if (
    prior &&
    prior.tournamentId === production.tournamentId &&
    prior.generation === production.generation &&
    prior.pairingsPublishedAt === pairingsPublishedAt &&
    prior.roundId === current.roundId &&
    prior.table === current.table &&
    prior.rewindRevision === current.rewindRevision &&
    prior.pairingRevision === current.pairingRevision &&
    sameSeats(current, prior)
  )
    return prior;
  const assignmentId = await ctx.db.insert("broadcastAssignments", {
    ...current,
    tournamentId: production.tournamentId,
    productionId: production._id,
    generation: production.generation,
    presentation: {
      cameraLeft: current.seatA,
      palette: "mint",
      nameA: false,
      nameB: false,
    },
    pairingsPublishedAt,
    permissionA: { appear: false, showName: false },
    permissionB: { appear: false, showName: false },
    appearanceRevision: 0,
    writerGeneration: 0,
    observationRevision: 0,
    gameGeneration: 0,
    orientationRevision: 0,
    undo: [],
    observed: { lifeA: 20, lifeB: 20, winsA: 0, winsB: 0, draws: 0 },
  });
  return (await ctx.db.get(assignmentId))!;
}

export function cleared(assignment: Assignment) {
  return assignment.permissionA.appear && assignment.permissionB.appear;
}

export function assignmentView({ assignment, table }: Bound) {
  const {
    seatA,
    seatB,
    table: number,
    permissionA,
    permissionB,
    appearanceRevision,
    observed,
  } = assignment;
  return {
    assignmentId: assignment._id,
    seatA,
    seatB,
    table: number,
    round: table.round.roundName,
    permissionA,
    permissionB,
    appearanceRevision,
    observed,
    bestOf: table.phase.bestOf,
    trackable: table.trackable,
    presentation: assignment.presentation,
    official: table.official,
    discrepancy:
      table.official?.kind === "played" &&
      (table.official.winsA !== observed.winsA ||
        table.official.winsB !== observed.winsB ||
        table.official.draws !== observed.draws),
    ...labels(table),
  };
}
