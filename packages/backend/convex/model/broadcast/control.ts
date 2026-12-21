import type { Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type {
  controllerContext,
  controlVersion,
  staffContext,
} from "../../broadcastValues";
import { currentUserOrNull, getActiveMembership } from "../access";
import { generateCode } from "../codes";
import { userError } from "../errors";
import { coverageHelper, staffAccess } from "../eventStaff";
import {
  currentProducer,
  forTournament,
  sourceFor,
  unavailable,
  type SourceArgs,
} from "./access";
import {
  assignmentView,
  cleared,
  labels,
  resolveAssignment,
  type Assignment,
  type Bound,
} from "./assignments";
import { recordDecision } from "./audit";
import { references } from "./projection";

type Production = Doc<"broadcastProductions">;
type Tournament = Doc<"tournaments">;
type Context = Infer<typeof controllerContext>;
type Target = SourceArgs & {
  assignmentId: Assignment["_id"];
  controlRevision: number;
};
type SelectControl = Target & { appearanceRevision: number };
type Writer = NonNullable<Assignment["writer"]>;

function changed(): never {
  throw userError("Control changed. Review the current operator and table.");
}

async function eligible(
  ctx: QueryCtx,
  tournament: Tournament,
  production: Production,
  id: Assignment["_id"],
) {
  const bound = await resolveAssignment(ctx, tournament, production, id);
  return bound && bound.table.trackable && cleared(bound.assignment)
    ? bound
    : null;
}

async function selection(
  ctx: MutationCtx,
  args: SelectControl,
  admin: boolean,
) {
  const access = await currentProducer(ctx, args, { admin });
  const { production, source, tournament } = access;
  if (production.controlRevision !== args.controlRevision) changed();
  if (
    production.controlledId !== args.assignmentId &&
    !references(production.draft, args.assignmentId) &&
    !references(source.program, args.assignmentId)
  )
    changed();
  const bound = await eligible(ctx, tournament, production, args.assignmentId);
  if (!bound || bound.assignment.appearanceRevision !== args.appearanceRevision)
    throw userError("Select a released match with both appearances approved.");
  return { ...access, assignment: bound.assignment };
}

export function released(assignment: Assignment) {
  return {
    writer: undefined,
    staffId: undefined,
    proposedLeft: undefined,
    writerGeneration: assignment.writerGeneration + 1,
  };
}

async function replace(
  ctx: MutationCtx,
  production: Production,
  assignment: Assignment,
  next: { staffId?: Id<"eventStaff">; writer?: Writer } | null,
) {
  const previousId = production.controlledId;
  if (previousId && previousId !== assignment._id) {
    const previous = await ctx.db.get(previousId);
    if (
      previous &&
      previous.productionId === production._id &&
      previous.tournamentId === production.tournamentId
    )
      await ctx.db.patch(previousId, released(previous));
  }
  const controlRevision = production.controlRevision + 1;
  const reset = released(assignment);
  await ctx.db.patch(assignment._id, { ...reset, ...next });
  await ctx.db.patch(production._id, {
    controlledId: next ? assignment._id : undefined,
    controlRevision,
  });
  return {
    controlRevision,
    assignmentId: assignment._id,
    writerGeneration: reset.writerGeneration,
  };
}

export async function grantOperator(
  ctx: MutationCtx,
  args: SelectControl & { staffId: Id<"eventStaff"> },
) {
  const { user, production, assignment } = await selection(ctx, args, true);
  const helper = await coverageHelper(ctx, args.tournamentId, args.staffId);
  if (!helper) throw userError("Choose a current visiting Coverage helper.");
  const granted = await replace(ctx, production, assignment, {
    staffId: args.staffId,
  });
  await recordDecision(ctx, user, args.tournamentId, "granted", assignment);
  return granted;
}

export async function revokeOperator(ctx: MutationCtx, args: Target) {
  const { production, user } = await currentProducer(ctx, args, {
    admin: true,
    emergency: true,
  });
  if (
    production.controlRevision !== args.controlRevision ||
    production.controlledId !== args.assignmentId
  )
    changed();
  // Revocation still works after a withdrawal, result, staff removal or Rewind.
  const assignment = await ctx.db.get(args.assignmentId);
  if (
    !assignment ||
    assignment.productionId !== production._id ||
    assignment.tournamentId !== args.tournamentId
  )
    changed();
  const revoked = await replace(ctx, production, assignment, null);
  await recordDecision(ctx, user, args.tournamentId, "revoked", assignment);
  return revoked;
}

export async function takeOver(ctx: MutationCtx, args: SelectControl) {
  const { production, assignment, user, membership } = await selection(
    ctx,
    args,
    false,
  );
  const writerToken = generateCode(32);
  const version = await replace(ctx, production, assignment, {
    writer: {
      kind: "desk",
      userId: user._id,
      membershipId: membership._id,
      membershipVersion: membership.updatedAt,
      token: writerToken,
    },
  });
  await recordDecision(ctx, user, args.tournamentId, "takeover", assignment);
  return { ...version, writerToken };
}

async function deskActor(ctx: QueryCtx, tournamentId: Id<"tournaments">) {
  const user = await currentUserOrNull(ctx);
  if (!user) return null;
  const tournament = await ctx.db.get(tournamentId);
  if (!tournament) return null;
  const membership = await getActiveMembership(
    ctx,
    tournament.organizationId,
    user._id,
  );
  return membership ? { user, tournament, membership } : null;
}

function deskWriter(
  writer: Writer | undefined,
  membership: Doc<"organizationMemberships"> | null,
) {
  return (
    writer?.kind === "desk" &&
    writer.membershipId === membership?._id &&
    writer.membershipVersion === membership.updatedAt &&
    writer.userId === membership.userId
  );
}

// Read the grant, caller, publication and exact occupants again inside each
// transaction. A link or token by itself never confers access.
export async function controllerAccess(ctx: QueryCtx, context: Context) {
  const actor =
    context.kind === "staff"
      ? await staffAccess(ctx, context.link)
      : await deskActor(ctx, context.tournamentId);
  if (!actor || unavailable(actor.tournament)) return null;
  const { tournament, user } = actor;
  const production = await forTournament(ctx, tournament._id);
  if (!production?.controlledId) return null;
  const organization = await ctx.db.get(tournament.organizationId);
  if (
    organization?.status !== "active" ||
    production.archiveEpoch !== (organization.broadcastEpoch ?? 0)
  )
    return null;
  const source = await sourceFor(ctx, production);
  if (!source) return null;
  const bound = await eligible(
    ctx,
    tournament,
    production,
    production.controlledId,
  );
  if (!bound) return null;
  const { writer, staffId } = bound.assignment;
  if ("staffId" in actor) {
    if (actor.role !== "coverage" || actor.staffId !== staffId) return null;
    if (
      writer &&
      (writer.kind !== "coverage" ||
        writer.staffId !== actor.staffId ||
        writer.userId !== user._id)
    )
      return null;
  } else if (!deskWriter(writer, actor.membership)) return null;
  return { user, tournament, production, source, ...bound };
}

export async function claimController(
  ctx: MutationCtx,
  args: Infer<typeof controlVersion> & { context: Infer<typeof staffContext> },
) {
  const access = await controllerAccess(ctx, args.context);
  if (!access) changed();
  const { production, assignment, user } = access;
  const { staffId } = assignment;
  if (
    !staffId ||
    assignment.writer ||
    production.controlRevision !== args.controlRevision ||
    assignment._id !== args.assignmentId ||
    assignment.writerGeneration !== args.writerGeneration
  )
    changed();
  const writerToken = generateCode(32);
  const version = await replace(ctx, production, assignment, {
    staffId,
    writer: {
      kind: "coverage",
      staffId,
      userId: user._id,
      token: writerToken,
    },
  });
  return { ...version, writerToken };
}

export async function controller(
  ctx: QueryCtx,
  { context }: { context: Context; nonce: string },
) {
  const access = await controllerAccess(ctx, context);
  if (!access) return null;
  const { assignment, production, source, tournament, table } = access;
  const {
    seatA,
    seatB,
    writerGeneration,
    gameGeneration,
    observationRevision,
    orientationRevision,
    observed,
    proposedLeft,
  } = assignment;
  const { program } = source;
  return {
    event: tournament.name,
    round: table.round.roundName,
    table: assignment.table,
    bestOf: table.phase.bestOf,
    ...labels(
      table,
      assignment.permissionA.showName,
      assignment.permissionB.showName,
    ),
    assignmentId: assignment._id,
    seatA,
    seatB,
    observed,
    canUndo: assignment.undo.length > 0,
    undoKind: assignment.undo.at(-1)?.kind,
    cameraLeft:
      program.kind === "match" && program.assignmentId === assignment._id
        ? program.cameraLeft
        : undefined,
    proposedLeft,
    orientationRevision,
    controlRevision: production.controlRevision,
    writerGeneration,
    gameGeneration,
    observationRevision,
    claimed: !!assignment.writer,
    lastAcknowledgement:
      assignment.last?.writerGeneration === writerGeneration
        ? assignment.last.acknowledgement
        : undefined,
  };
}

async function currentOperator(
  ctx: QueryCtx,
  tournament: Tournament,
  { assignment }: Bound,
) {
  const { staffId, writer } = assignment;
  if (staffId) return await coverageHelper(ctx, tournament._id, staffId);
  if (writer?.kind !== "desk") return null;
  const membership = await getActiveMembership(
    ctx,
    tournament.organizationId,
    writer.userId,
  );
  return deskWriter(writer, membership)
    ? await ctx.db.get(writer.userId)
    : null;
}

export async function controlStatus(
  ctx: QueryCtx,
  tournament: Tournament,
  production: Production,
) {
  const assignmentId = production.controlledId;
  if (!assignmentId) return null;
  const bound = unavailable(tournament)
    ? null
    : await resolveAssignment(ctx, tournament, production, assignmentId);
  const helper =
    bound?.table.trackable && cleared(bound.assignment)
      ? await currentOperator(ctx, tournament, bound)
      : null;
  // A stale pairing no longer resolves, but the producer still needs to
  // identify the grant they are about to revoke.
  const row = bound?.assignment ?? (await ctx.db.get(assignmentId));
  if (
    !row ||
    row.tournamentId !== tournament._id ||
    row.productionId !== production._id ||
    row.generation !== production.generation
  )
    return null;
  const { staffId, writer, proposedLeft } = row;
  return {
    assignmentId,
    assignment: bound ? assignmentView(bound) : null,
    role: staffId ? ("coverage" as const) : ("desk" as const),
    status: !helper
      ? ("unavailable" as const)
      : writer
        ? ("active" as const)
        : ("granted" as const),
    operatorName: helper?.name,
    staffId,
    proposedLeft: helper ? proposedLeft : undefined,
  };
}
