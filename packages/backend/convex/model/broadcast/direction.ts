import type { Infer } from "convex/values";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { permission, staging } from "../../broadcastValues";
import { userError } from "../errors";
import { currentProducer, producer, type SourceArgs } from "./access";
import {
  candidateView,
  cleared,
  resolveAssignment,
  roundForPicker,
  selectTable,
  stageAssignment,
  type Selection,
} from "./assignments";
import { recordDecision } from "./audit";
import { released } from "./control";
import { project, references } from "./projection";

type Edit = SourceArgs & { draftRevision: number };
type Pick = Edit & { selection: Selection };
type Choice = Doc<"broadcastProductions">["draft"];

// The Pairings route only needs a mark and the versions it can act on.
// Keep the key and all live observations in the producer console.
export async function marker(
  ctx: QueryCtx,
  { tournamentId }: { tournamentId: Id<"tournaments"> },
) {
  const { tournament, source, production, unavailable } = await producer(
    ctx,
    tournamentId,
  );
  if (unavailable || !source || !production) return null;
  const round = await roundForPicker(ctx, tournament);
  if (!round) return null;
  const candidate = await candidateView(ctx, tournament, production.candidate);
  return {
    sourceId: source._id,
    candidateRevision: production.candidateRevision,
    roundId: round.roundId,
    pairingRevision: round.pairingRevision,
    rewindRevision: round.rewindRevision,
    marked: candidate?.valid ? candidate.selection.matchId : null,
  };
}

function checkDraft(production: Doc<"broadcastProductions">, args: Edit) {
  if (production.draftRevision !== args.draftRevision)
    throw userError("Preview changed. Review the latest selection.");
}

async function editing(ctx: MutationCtx, args: Edit) {
  const scope = await currentProducer(ctx, args);
  checkDraft(scope.production, args);
  return scope;
}

export async function markCandidate(
  ctx: MutationCtx,
  args: SourceArgs & { selection: Selection; candidateRevision: number },
) {
  const { tournament, production } = await currentProducer(ctx, args);
  if (production.candidateRevision !== args.candidateRevision)
    throw userError("The coverage candidate changed. Review it again.");
  const table = await selectTable(ctx, tournament, args.selection, true);
  const candidateRevision = production.candidateRevision + 1;
  await ctx.db.patch(production._id, {
    candidate: table.binding,
    candidateRevision,
  });
  return { candidateRevision };
}

export async function stageMatch(ctx: MutationCtx, args: Pick) {
  const { tournament, production } = await editing(ctx, args);
  const table = await selectTable(ctx, tournament, args.selection, false);
  const assignment = await stageAssignment(ctx, production, table);
  const draftRevision = production.draftRevision + 1;
  const assignmentId = assignment._id;
  await ctx.db.patch(production._id, {
    draftRevision,
    draft: {
      kind: "match",
      assignmentId,
      appearanceRevision: assignment.appearanceRevision,
      ...assignment.presentation,
      event: tournament.name,
      round: table.round.roundName,
    },
  });
  return { draftRevision, assignmentId };
}

type Review = Edit & {
  assignmentId: Id<"broadcastAssignments">;
  appearanceRevision: number;
  permissionA: Infer<typeof permission>;
  permissionB: Infer<typeof permission>;
};

export async function reviewAppearance(ctx: MutationCtx, args: Review) {
  const { user, production, source, tournament } = await currentProducer(
    ctx,
    args,
  );
  const { assignmentId, permissionA, permissionB } = args;
  const draft = production.draft;
  const previewed = references(draft, assignmentId);
  const live = references(source.program, assignmentId);
  const controlled = production.controlledId === assignmentId;
  const bound = await resolveAssignment(
    ctx,
    tournament,
    production,
    assignmentId,
  );
  if (!bound) throw userError("This match is no longer selected.");
  const { assignment } = bound;
  if (args.appearanceRevision !== assignment.appearanceRevision)
    throw userError("The players’ permissions changed. Review them again.");
  if (
    (!permissionA.appear && permissionA.showName) ||
    (!permissionB.appear && permissionB.showName)
  )
    throw userError("Ask for permission to appear before showing a name.");
  const changes = [
    { before: assignment.permissionA, after: permissionA },
    { before: assignment.permissionB, after: permissionB },
  ];
  if (
    changes.every(
      ({ before, after }) =>
        before.appear === after.appear && before.showName === after.showName,
    )
  )
    throw userError("These permissions are already saved.");
  // A withdrawal is an emergency action, even when the producer has staged
  // the next match. Expanding permission always requires the current preview.
  if (
    changes.some(
      ({ before, after }) =>
        (!before.appear && after.appear) ||
        (!before.showName && after.showName),
    )
  ) {
    if (!previewed) throw userError("Stage the match before approving it.");
    checkDraft(production, args);
  }
  const appearanceRevision = assignment.appearanceRevision + 1;
  // Keep intentional name omissions when the other player's consent changes.
  const presentation = {
    ...assignment.presentation,
    nameA:
      permissionA.showName &&
      (!assignment.permissionA.showName || assignment.presentation.nameA),
    nameB:
      permissionB.showName &&
      (!assignment.permissionB.showName || assignment.presentation.nameB),
  };
  await ctx.db.patch(assignmentId, {
    presentation,
    permissionA,
    permissionB,
    appearanceRevision,
  });
  const withdrawn = changes.some(
    ({ before, after }) =>
      (before.appear && !after.appear) || (before.showName && !after.showName),
  );
  if (live && "assignmentId" in source.program) {
    if (withdrawn) await blankProgram(ctx, source);
    else {
      // A broader clearance permits the current, more restrictive frame to
      // stay up. Only Take may put the newly approved name on air.
      await ctx.db.patch(source._id, {
        program: { ...source.program, appearanceRevision },
        programRevision: source.programRevision + 1,
      });
    }
  }
  if (controlled && withdrawn) {
    await ctx.db.patch(assignmentId, released(assignment));
    await ctx.db.patch(production._id, {
      controlledId: undefined,
      controlRevision: production.controlRevision + 1,
    });
  }
  if (previewed && "assignmentId" in draft) {
    await ctx.db.patch(production._id, {
      draftRevision: production.draftRevision + 1,
      draft: {
        ...draft,
        appearanceRevision,
        ...presentation,
      },
    });
  }
  await recordDecision(
    ctx,
    user,
    args.tournamentId,
    withdrawn ? "withdrawn" : "approved",
    assignment,
  );
  return { appearanceRevision };
}

export async function stageGraphic(
  ctx: MutationCtx,
  args: Edit & { choice: Infer<typeof staging> },
) {
  const { production, organization, tournament } = await editing(ctx, args);
  const { choice } = args;
  let draft: Choice;
  if (choice.kind === "test") {
    draft = { kind: "test" };
  } else {
    const bound = await resolveAssignment(
      ctx,
      tournament,
      production,
      choice.assignmentId,
    );
    if (!bound)
      throw userError("This pairing changed. Review a released table.");
    if (
      choice.kind === "match" &&
      (!bound.table.trackable || !cleared(bound.assignment))
    )
      throw userError("Select an open, approved match.");
    if (
      choice.kind === "result" &&
      bound.table.official?.resultRevisionId !== choice.resultRevisionId
    )
      throw userError("The official result changed. Review it again.");
    const { assignment, table } = bound;
    if (
      choice.cameraLeft !== assignment.seatA &&
      choice.cameraLeft !== assignment.seatB
    )
      throw userError("Choose a seat at this table.");
    if (
      (choice.nameA && !assignment.permissionA.showName) ||
      (choice.nameB && !assignment.permissionB.showName)
    )
      throw userError("Name display has not been approved.");
    if (choice.logoId && choice.logoId !== organization.profileImageStorageId)
      throw userError("The organization image changed. Review it again.");
    const { cameraLeft, palette, logoId, nameA, nameB } = choice;
    await ctx.db.patch(assignment._id, {
      presentation: { cameraLeft, palette, logoId, nameA, nameB },
    });
    draft = {
      ...choice,
      event: tournament.name,
      round: table.round.roundName,
      appearanceRevision: assignment.appearanceRevision,
    };
  }
  const draftRevision = production.draftRevision + 1;
  await ctx.db.patch(production._id, { draft, draftRevision });
  return { draftRevision };
}

export async function take(
  ctx: MutationCtx,
  args: Edit & { programRevision: number },
) {
  const scope = await editing(ctx, args);
  const { source, production } = scope;
  if (args.programRevision !== source.programRevision)
    throw userError("The on-air graphic changed. Review it before taking.");
  const { issue, graphic, bound } = await project(ctx, scope, production.draft);
  if (issue || graphic.kind === "blank")
    throw userError(issue ?? "Stage a graphic first.");
  if (graphic.kind === "match" && !bound?.table.trackable)
    throw userError("The match has finished. Review its result.");
  const { draft } = production;
  // Clear, rotation and an intervening graphic all end a live orientation.
  // Only a swap of this same on-air match expires a conflicting proposal.
  const previousLeft =
    source.program.kind === "match" &&
    source.program.assignmentId === bound?.assignment._id
      ? source.program.cameraLeft
      : undefined;
  if (
    bound &&
    draft.kind === "match" &&
    (previousLeft !== draft.cameraLeft ||
      bound.assignment.proposedLeft === draft.cameraLeft)
  ) {
    await ctx.db.patch(bound.assignment._id, {
      proposedLeft:
        previousLeft === undefined &&
        bound.assignment.proposedLeft !== draft.cameraLeft
          ? bound.assignment.proposedLeft
          : undefined,
      orientationRevision: bound.assignment.orientationRevision + 1,
    });
  }
  const programRevision = source.programRevision + 1;
  await ctx.db.patch(source._id, {
    program: production.draft,
    programRevision,
  });
  await recordDecision(
    ctx,
    scope.user,
    args.tournamentId,
    draft.kind === "test"
      ? "take_test"
      : draft.kind === "result"
        ? "take_result"
        : "take_match",
    bound?.assignment,
  );
  return { programRevision };
}

async function blankProgram(ctx: MutationCtx, source: Doc<"broadcastSources">) {
  const programRevision = source.programRevision + 1;
  await ctx.db.patch(source._id, {
    program: { kind: "blank" },
    programRevision,
  });
  return { programRevision };
}

export async function clear(ctx: MutationCtx, args: SourceArgs) {
  const { source, user } = await currentProducer(ctx, args, {
    emergency: true,
  });
  const previous =
    "assignmentId" in source.program
      ? await ctx.db.get(source.program.assignmentId)
      : null;
  const cleared = await blankProgram(ctx, source);
  // A blank Clear still fences a racing Take. Only transitions belong in Activity.
  if (source.program.kind !== "blank")
    await recordDecision(ctx, user, args.tournamentId, "cleared", previous);
  return cleared;
}
