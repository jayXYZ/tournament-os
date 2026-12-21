import {
  gameWinsEntryError,
  requiredGameWins,
  type BestOf,
} from "@paper-pairings/shared/match-structure";
import type { Infer } from "convex/values";
import type { MutationCtx } from "../../_generated/server";
import type { command } from "../../broadcastValues";
import { userError } from "../errors";
import type { Assignment } from "./assignments";
import { recordDecision } from "./audit";
import { controllerAccess } from "./control";

type Command = Infer<typeof command>;
type Operation = Command["operation"];
type Score = Assignment["observed"];

// Explicit field order makes retries independent of client serialization order.
function payload(op: Operation) {
  switch (op.kind) {
    case "life":
      return JSON.stringify([op.kind, op.seatId, op.delta]);
    case "win":
      return JSON.stringify([op.kind, op.seatId]);
    case "draw":
    case "undo":
      return op.kind;
    case "orient":
      return JSON.stringify([op.kind, op.seatId, op.orientationRevision]);
    case "correct": {
      const { lifeA, lifeB, winsA, winsB, draws } = op.values;
      return JSON.stringify([op.kind, lifeA, lifeB, winsA, winsB, draws]);
    }
  }
}

function verify(score: Score, bestOf: BestOf) {
  const { lifeA, lifeB, winsA, winsB, draws } = score;
  if (!Number.isSafeInteger(lifeA) || !Number.isSafeInteger(lifeB))
    throw userError("Life totals must be whole numbers in range.");
  if (winsA === 0 && winsB === 0 && draws === 0) return;
  const issue = gameWinsEntryError(bestOf, winsA, winsB, draws);
  if (issue) throw userError(issue);
}

function finished(score: Score, bestOf: BestOf) {
  return Math.max(score.winsA, score.winsB) >= requiredGameWins(bestOf);
}

function apply(assignment: Assignment, op: Operation, bestOf: BestOf) {
  const { observed: before, gameGeneration, undo, seatA, seatB } = assignment;
  if ("seatId" in op && op.seatId !== seatA && op.seatId !== seatB)
    throw userError("Choose a player at this table.");
  if (op.kind === "orient") {
    if (assignment.writer?.kind !== "coverage")
      throw userError("Set camera left in Preview.");
    if (op.orientationRevision !== assignment.orientationRevision)
      throw userError("Camera left changed. Check the seats again.");
    return { proposedLeft: op.seatId, gameGeneration };
  }
  if (op.kind === "undo") {
    const group = undo.at(-1);
    if (!group) throw userError("There is no change to undo.");
    return {
      undo: undo.slice(0, -1),
      observed: group.before,
      gameGeneration: gameGeneration + Number(group.kind !== "life"),
    };
  }
  const boundary = op.kind !== "life";
  const after = { ...before };
  if (op.kind === "correct") {
    if (assignment.writer?.kind !== "desk")
      throw userError("Only the desk can correct the score.");
    Object.assign(after, op.values);
  } else {
    if (finished(before, bestOf))
      throw userError(
        "Observed play has finished. Undo or correct the score first.",
      );
    if (op.kind === "life") {
      if (!Number.isSafeInteger(op.delta) || op.delta === 0)
        throw userError("Use a nonzero whole number for life.");
      after[op.seatId === seatA ? "lifeA" : "lifeB"] += op.delta;
    } else {
      if (op.kind === "draw") after.draws++;
      else after[op.seatId === seatA ? "winsA" : "winsB"]++;
      if (!finished(after, bestOf)) after.lifeA = after.lifeB = 20;
    }
  }
  verify(after, bestOf);
  return {
    observed: after,
    undo: [...undo.slice(-19), { before, kind: op.kind }],
    gameGeneration: gameGeneration + Number(boundary),
  };
}

export async function observe(ctx: MutationCtx, args: Command) {
  const access = await controllerAccess(ctx, args.context);
  const {
    controlRevision,
    assignmentId,
    writerToken,
    writerGeneration,
    gameGeneration,
    observationRevision,
    commandId,
    operation,
  } = args;
  if (
    !access ||
    access.production.controlRevision !== controlRevision ||
    access.assignment._id !== assignmentId ||
    access.assignment.writerGeneration !== writerGeneration ||
    access.assignment.writer?.token !== writerToken
  )
    throw userError("This controller is no longer active.");
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(commandId))
    throw userError("Invalid command identifier.");
  const { assignment, table } = access;
  const { last } = assignment;
  const normalized = payload(operation);
  if (
    last?.writerGeneration === writerGeneration &&
    last.acknowledgement.commandId === commandId
  ) {
    if (
      last.observationRevision !== observationRevision ||
      last.gameGeneration !== gameGeneration ||
      normalized !== last.payload
    )
      throw userError("That command was already used for another change.");
    return last.acknowledgement;
  }
  if (
    assignment.gameGeneration !== gameGeneration ||
    assignment.observationRevision !== observationRevision
  )
    throw userError("The game or score changed. Check the current totals.");
  const changes = apply(assignment, operation, table.phase.bestOf);
  const acknowledgement = {
    commandId,
    observationRevision: observationRevision + 1,
    gameGeneration: changes.gameGeneration,
  };
  await ctx.db.patch(assignmentId, {
    ...changes,
    observationRevision: acknowledgement.observationRevision,
    last: {
      writerGeneration,
      observationRevision,
      gameGeneration,
      payload: normalized,
      acknowledgement,
    },
  });
  if (operation.kind === "correct")
    await recordDecision(
      ctx,
      access.user,
      assignment.tournamentId,
      "corrected",
      assignment,
    );
  return acknowledgement;
}
