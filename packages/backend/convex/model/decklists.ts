import {
  MAX_CARD_NAME_LENGTH,
  MAX_DECK_NAME_LENGTH,
} from "@paper-pairings/shared/decklist-limits";
import { v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { auditPlayerRef, logAuditEvent } from "./auditLog";
import { decklistCardEntryValidator } from "../validators";
import { requireParticipant } from "./participants";
import {
  activeRegistrations,
  registrationOrganizerLabel,
} from "./registrations";
import { userError } from "./errors";
import { project, storedDoc } from "./views";

const submittedCard = decklistCardEntryValidator.pick("name", "quantity");
const decklistFields = [
  "_id",
  "_creationTime",
  "registrationId",
  "tournamentId",
  "updatedAt",
  "deckName",
  "rawText",
] as const;
const boards = {
  maindeck: v.array(submittedCard),
  sideboard: v.array(submittedCard),
};
export const submittedDecklist = storedDoc("tournamentDecklists")
  .pick(...decklistFields, "corrected")
  .extend(boards);
export const originalDecklist = storedDoc("tournamentDecklistOriginals")
  .pick(...decklistFields)
  .extend(boards);

function projectedBoards(
  list: Pick<Doc<"tournamentDecklists">, "maindeck" | "sideboard">,
) {
  return {
    maindeck: list.maindeck.map((card) => project(submittedCard, card)),
    sideboard: list.sideboard.map((card) => project(submittedCard, card)),
  };
}

export type DecklistCardEntry = Infer<typeof decklistCardEntryValidator>;

// Structural sanity bounds, not format legality: each is far beyond any real
// deck (even 240-card novelty builds) while keeping a hostile client from
// writing near-1MB documents. Format rules (60-card minimums, 4-of caps) are
// a human deck-check concern — see decklistCardEntryValidator. The two
// name-length caps live in @paper-pairings/shared (re-exported here) so client
// inputs cap entry at exactly the limit enforced below.
export const MAX_BOARD_ENTRIES = 500;
export const MAX_BOARD_CARDS = 5000;
export { MAX_CARD_NAME_LENGTH, MAX_DECK_NAME_LENGTH };
export const MAX_RAW_TEXT_LENGTH = 64 * 1024;

// Validates and canonicalizes one board's entries: names are trimmed and
// must be nonempty, quantities must be positive integers, and entries naming
// the same card (case-insensitively — client parsers disagree on casing) are
// merged into the first occurrence so readers can treat entries as unique by
// name. Order is otherwise preserved as submitted. `label` names the board in
// error messages shown to the player.
export function normalizeBoard(
  label: string,
  entries: DecklistCardEntry[],
): DecklistCardEntry[] {
  if (entries.length > MAX_BOARD_ENTRIES) {
    throw userError(`${label} has more than ${MAX_BOARD_ENTRIES} entries`);
  }
  const byNameKey = new Map<string, DecklistCardEntry>();
  let totalCards = 0;
  for (const entry of entries) {
    const name = entry.name.trim();
    if (name.length === 0) {
      throw userError(`${label} contains an entry with an empty card name`);
    }
    if (name.length > MAX_CARD_NAME_LENGTH) {
      throw userError(`${label} contains a card name that is too long`);
    }
    if (!Number.isInteger(entry.quantity) || entry.quantity < 1) {
      throw userError(
        `${label}: card quantities must be positive whole numbers`,
      );
    }
    totalCards += entry.quantity;
    const key = name.toLowerCase();
    const existing = byNameKey.get(key);
    if (existing) {
      existing.quantity += entry.quantity;
    } else {
      byNameKey.set(key, { name, quantity: entry.quantity });
    }
  }
  if (totalCards > MAX_BOARD_CARDS) {
    throw userError(`${label} has more than ${MAX_BOARD_CARDS} cards`);
  }
  return [...byNameKey.values()];
}

export function boardCardCount(entries: DecklistCardEntry[]): number {
  return entries.reduce((total, entry) => total + entry.quantity, 0);
}

// The registration's decklist, or null before one is submitted. The
// by_registrationId upsert in submitDecklist is the only writer, so
// .unique() doubles as the one-list-per-registration invariant check.
export async function decklistForRegistration(
  ctx: QueryCtx,
  registrationId: Id<"tournamentRegistrations">,
) {
  return await ctx.db
    .query("tournamentDecklists")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", registrationId),
    )
    .unique();
}

type Registration = Doc<"tournamentRegistrations">;
type Tournament = Doc<"tournaments">;

function activeEntry(registration: Registration) {
  return (
    registration.entryStatus === "confirmed" &&
    registration.participationStatus === "active"
  );
}

// Round-one rewind restores registration but never moves an absolute cutoff.
// Queries take a clock for display only. Writes always use transaction time.
function submissionOpen(
  tournament: Tournament,
  registration: Registration,
  now: number,
) {
  return (
    tournament.decklistRequired &&
    tournament.lifecycle === "registration" &&
    (tournament.decklistDeadline === undefined ||
      now < tournament.decklistDeadline) &&
    activeEntry(registration) &&
    !registration.decklistException
  );
}

function staffEditable(tournament: Tournament, registration: Registration) {
  return (
    tournament.decklistRequired &&
    activeEntry(registration) &&
    (tournament.lifecycle === "registration" ||
      tournament.lifecycle === "in_progress")
  );
}

export async function getDecklist(
  ctx: QueryCtx,
  tournament: Tournament,
  registration: Registration,
  now: number,
) {
  const list = await decklistForRegistration(ctx, registration._id);
  return {
    registrationId: registration._id,
    decklist: list && {
      ...project(submittedDecklist, list),
      ...projectedBoards(list),
    },
    revision: registration.decklistRevision ?? 0,
    exception: registration.decklistException,
    deadline: tournament.decklistDeadline,
    submissionOpen: submissionOpen(tournament, registration, now),
  };
}

function originalForRegistration(
  ctx: QueryCtx,
  registrationId: Registration["_id"],
) {
  return ctx.db
    .query("tournamentDecklistOriginals")
    .withIndex("by_registrationId", (q) =>
      q.eq("registrationId", registrationId),
    )
    .unique();
}

export async function inspectDecklist(
  ctx: QueryCtx,
  tournament: Tournament,
  registration: Registration,
  now: number,
) {
  const participant = await requireParticipant(ctx, registration.participantId);
  const view = await getDecklist(ctx, tournament, registration, now);
  const original = view.decklist?.corrected
    ? await originalForRegistration(ctx, registration._id)
    : null;
  return {
    ...view,
    original: original && {
      ...project(originalDecklist, original),
      ...projectedBoards(original),
    },
    submissionOpen: view.submissionOpen && participant.userId !== undefined,
    staffEditable: staffEditable(tournament, registration),
    isGuest: participant.userId === undefined,
    playerName: registrationOrganizerLabel(registration),
  };
}

// The active field is capacity-bounded. Read its roster stamps so the queue
// spans every registration page without loading any card data.
export async function missingDecklists(ctx: QueryCtx, tournament: Tournament) {
  if (!tournament.decklistRequired) return [];
  const field = await activeRegistrations(ctx, tournament._id);
  return field
    .filter((row) => !row.decklistId && !row.decklistException)
    .map((row) => ({
      registrationId: row._id,
      playerName: registrationOrganizerLabel(row),
    }));
}

function requireRevision(registration: Registration, expectedRevision: number) {
  if ((registration.decklistRevision ?? 0) !== expectedRevision) {
    throw userError(
      "Decklist changed. Reopen it to review the latest version.",
    );
  }
}

type EntryAccess = {
  tournament: Tournament;
  registration: Registration;
  user: Doc<"users">;
};

export async function setDecklistException(
  ctx: MutationCtx,
  { tournament, registration, user }: EntryAccess,
  args: {
    exception: NonNullable<Registration["decklistException"]> | null;
    expectedRevision: number;
  },
) {
  if (!staffEditable(tournament, registration) || registration.decklistId) {
    throw userError(
      "Only active entries without a list can have a decklist exception",
    );
  }
  requireRevision(registration, args.expectedRevision);
  const previous = registration.decklistException;
  const exception = args.exception ?? previous;
  if (!exception) throw userError("No decklist exception to remove");
  if (previous && args.exception) {
    throw userError("Remove the existing exception before recording another");
  }
  if (
    args.exception === "guest" &&
    (await requireParticipant(ctx, registration.participantId)).userId
  ) {
    throw userError("Only a guest can receive a guest exception");
  }
  await ctx.db.patch(registration._id, {
    decklistException: args.exception ?? undefined,
    decklistRevision: args.expectedRevision + 1,
    updatedAt: Date.now(),
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "decklist_exception",
      player: auditPlayerRef(registration),
      exception,
      removed: args.exception === null,
    },
  });
}

// Staff may correct a submitted list during play. They cannot create one
// after the cutoff or silently replace a newer player submission.
export async function submitDecklist(
  ctx: MutationCtx,
  { tournament, registration, user }: EntryAccess,
  args: {
    expectedRevision: number;
    deckName?: string;
    maindeck: DecklistCardEntry[];
    sideboard: DecklistCardEntry[];
    rawText?: string;
  },
  correction?: { reason: string },
): Promise<Id<"tournamentDecklists">> {
  if (!tournament.decklistRequired) {
    throw userError("This tournament does not collect decklists");
  }
  const correctionReason = correction?.reason.trim();
  if (correction) {
    if (!staffEditable(tournament, registration) || !registration.decklistId) {
      throw userError(
        "Only submitted lists for active players can be corrected",
      );
    }
    if (!correctionReason || correctionReason.length > 250) {
      throw userError("Enter a correction reason of up to 250 characters");
    }
  } else if (!submissionOpen(tournament, registration, Date.now())) {
    throw userError("Decklist submission is closed for this tournament");
  }
  requireRevision(registration, args.expectedRevision);

  const maindeck = normalizeBoard("Maindeck", args.maindeck);
  if (maindeck.length === 0) {
    throw userError("Maindeck cannot be empty");
  }
  const sideboard = normalizeBoard("Sideboard", args.sideboard);
  // An all-whitespace deck name reads as "left blank", not as a name.
  const deckName = args.deckName?.trim() || undefined;
  if (deckName !== undefined && deckName.length > MAX_DECK_NAME_LENGTH) {
    throw userError("Deck name is too long");
  }
  if (args.rawText !== undefined && args.rawText.length > MAX_RAW_TEXT_LENGTH) {
    throw userError("Decklist text is too long");
  }

  const existing = await decklistForRegistration(ctx, registration._id);
  // Preserve the player's statement through successive staff edits. A new
  // player submission supersedes it under the normal replacement policy.
  if (correction && !existing) throw userError("No submitted list to correct");
  if (existing && correction && !existing.corrected) {
    const {
      tournamentId,
      registrationId,
      deckName,
      maindeck,
      sideboard,
      rawText,
      updatedAt,
    } = existing;
    await ctx.db.insert("tournamentDecklistOriginals", {
      tournamentId,
      registrationId,
      deckName,
      maindeck,
      sideboard,
      rawText,
      updatedAt,
    });
  } else if (existing?.corrected && !correction) {
    const original = await originalForRegistration(ctx, registration._id);
    if (original) await ctx.db.delete(original._id);
  }
  const decklist = {
    corrected: correction ? (true as const) : undefined,
    tournamentId: tournament._id,
    registrationId: registration._id,
    deckName,
    maindeck,
    sideboard,
    rawText: args.rawText,
    updatedAt: Date.now(),
  };
  let decklistId: Id<"tournamentDecklists">;
  if (existing) {
    // replace, not patch: a resubmission is a complete statement of the
    // list, so optional fields omitted this time (deckName, rawText) clear
    // instead of surviving from the previous submission.
    await ctx.db.replace(existing._id, decklist);
    decklistId = existing._id;
  } else {
    decklistId = await ctx.db.insert("tournamentDecklists", decklist);
  }
  // Write the roster's denormalized copy through (see the schema comment on
  // tournamentRegistrations). deckName is patched even when undefined so a
  // resubmission that dropped the name clears the copy too.
  await ctx.db.patch(registration._id, {
    decklistId,
    decklistRevision: args.expectedRevision + 1,
    deckName,
    updatedAt: decklist.updatedAt,
  });
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: correction ? "organizer" : "player",
    event: {
      type: "decklist_submitted",
      correctionReason,
      player: auditPlayerRef(registration),
      maindeckCardCount: boardCardCount(maindeck),
      sideboardCardCount: boardCardCount(sideboard),
      isUpdate: existing !== null,
    },
  });
  return decklistId;
}

export async function decklistSettingsPatch(
  ctx: MutationCtx,
  tournament: Tournament,
  user: Doc<"users">,
  args: { decklistRequired?: boolean; decklistDeadline?: number | null },
) {
  // Independent of the advertised start time (e.g. a limited event's
  // player meeting). Actual start still closes submissions.
  if (args.decklistDeadline !== undefined && args.decklistDeadline !== null) {
    if (!(args.decklistRequired ?? tournament.decklistRequired)) {
      throw userError("Enable decklist collection before setting a deadline");
    }
    const deadline = args.decklistDeadline;
    if (
      !Number.isFinite(new Date(deadline).getTime()) ||
      deadline % 60_000 !== 0
    ) {
      throw userError("Enter a valid decklist deadline to the minute");
    }
  }
  const enabled = args.decklistRequired ?? tournament.decklistRequired;
  const decklistDeadline = !enabled
    ? undefined
    : args.decklistDeadline === undefined
      ? tournament.decklistDeadline
      : (args.decklistDeadline ?? undefined);
  if (
    enabled === tournament.decklistRequired &&
    decklistDeadline === tournament.decklistDeadline
  )
    return {};
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "decklist_settings_changed",
      wasEnabled: tournament.decklistRequired,
      enabled,
      previous: tournament.decklistDeadline ?? null,
      deadline: decklistDeadline ?? null,
    },
  });
  return { decklistRequired: enabled, decklistDeadline };
}
