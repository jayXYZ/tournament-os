import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import type { BroadcastGraphic } from "../../broadcastValues";
import {
  assignmentView,
  cleared,
  labels,
  resolveAssignment,
  type Bound,
} from "./assignments";
import { unavailable } from "./access";

const blank = { kind: "blank" } as const;

export async function source(
  ctx: QueryCtx,
  { sourceKey }: { sourceKey: string; nonce: string },
): Promise<BroadcastGraphic> {
  if (!/^[0-9A-HJKMNP-TV-Z]{32}$/.test(sourceKey)) return blank;
  const rows = await ctx.db
    .query("broadcastSources")
    .withIndex("by_sourceKey", (q) => q.eq("sourceKey", sourceKey))
    .take(2);
  if (rows.length !== 1) return blank;
  const current = rows[0];
  const production = await ctx.db.get(current.productionId);
  if (
    !production ||
    production.sourceId !== current._id ||
    production.tournamentId !== current.tournamentId
  )
    return blank;
  const tournament = await ctx.db.get(current.tournamentId);
  if (!tournament || unavailable(tournament)) return blank;
  const org = await ctx.db.get(tournament.organizationId);
  if (
    !org ||
    org.status !== "active" ||
    (org.broadcastEpoch ?? 0) !== production.archiveEpoch
  )
    return blank;
  const { graphic } = await project(
    ctx,
    { tournament, organization: org, production },
    current.program,
  );
  return graphic;
}

type Choice = Doc<"broadcastProductions">["draft"];
type Scope = {
  tournament: Doc<"tournaments">;
  organization: Doc<"organizations">;
  production: Doc<"broadcastProductions">;
};
export function references(
  choice: Choice,
  id: Doc<"broadcastAssignments">["_id"],
) {
  return "assignmentId" in choice && choice.assignmentId === id;
}

type Projection = {
  graphic: BroadcastGraphic;
  issue: string | null;
  bound: Bound | null;
};
export async function project(
  ctx: QueryCtx,
  scope: Scope,
  choice: Choice,
): Promise<Projection> {
  const { tournament, production, organization } = scope;
  if (
    choice.kind === "blank" ||
    unavailable(tournament) ||
    production.archiveEpoch !== (organization.broadcastEpoch ?? 0)
  ) {
    return { graphic: blank, issue: null, bound: null };
  }
  if (choice.kind === "test")
    return { graphic: { kind: "test" }, issue: null, bound: null };
  const bound = await resolveAssignment(
    ctx,
    tournament,
    production,
    choice.assignmentId,
  );
  const invalid = (issue: string): Projection => ({
    graphic: blank,
    bound,
    issue,
  });
  if (!bound)
    return invalid("This pairing changed. Select a released table again.");
  const { assignment, table } = bound;
  const { seatA, seatB, permissionA, permissionB, observed } = assignment;
  if (!cleared(assignment))
    return invalid("Confirm both players are willing to appear.");
  if (
    assignment.appearanceRevision !== choice.appearanceRevision ||
    (choice.nameA && !permissionA.showName) ||
    (choice.nameB && !permissionB.showName)
  )
    return invalid("Player permissions changed. Review the names again.");
  if (choice.cameraLeft !== seatA && choice.cameraLeft !== seatB)
    return invalid("Confirm the camera orientation again.");
  const { labelA, labelB } = labels(table, choice.nameA, choice.nameB);
  const logoUrl =
    choice.logoId && choice.logoId === organization.profileImageStorageId
      ? await ctx.storage.getUrl(choice.logoId)
      : null;
  const base = {
    event: choice.event,
    round: choice.round,
    table: assignment.table,
    theme: { palette: choice.palette, ...(logoUrl ? { logoUrl } : {}) },
  };
  const first = choice.cameraLeft === seatA;
  if (choice.kind === "result") {
    const { official } = table;
    if (!official || official.resultRevisionId !== choice.resultRevisionId)
      return invalid("The official result changed. Review it again.");
    const graphic: BroadcastGraphic = {
      kind: "result",
      ...base,
      left: first ? labelA : labelB,
      right: first ? labelB : labelA,
      outcome:
        official.kind === "complete"
          ? { kind: "complete" }
          : {
              kind: "played",
              leftWins: first ? official.winsA : official.winsB,
              rightWins: first ? official.winsB : official.winsA,
              draws: official.draws,
            },
    };
    return { graphic, issue: null, bound };
  }
  if (!table.trackable && !table.official)
    return invalid("This match is no longer available.");
  const timer = tournament.roundTimer;
  const clock =
    table.trackable && timer?.roundId === table.round._id
      ? timer.kind === "running"
        ? { kind: timer.kind, endsAt: timer.endsAt }
        : { kind: timer.kind, remainingMs: timer.remainingMs }
      : undefined;
  const a = { name: labelA, life: observed.lifeA, wins: observed.winsA };
  const b = { name: labelB, life: observed.lifeB, wins: observed.winsB };
  const graphic: BroadcastGraphic = {
    kind: "match",
    ...base,
    bestOf: table.phase.bestOf,
    draws: observed.draws,
    ...(clock ? { clock } : {}),
    left: first ? a : b,
    right: first ? b : a,
  };
  return { graphic, issue: null, bound };
}

export async function deskGraphic(ctx: QueryCtx, scope: Scope, choice: Choice) {
  const { graphic, issue, bound } = await project(ctx, scope, choice);
  return {
    choice,
    graphic,
    issue,
    assignment: bound ? assignmentView(bound) : null,
  };
}
