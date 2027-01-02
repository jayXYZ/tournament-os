import {
  boardCardCount,
  cardNameKey,
  boardsEqual,
  normalizeBoard,
  parseDecklist,
  type Boards,
  MAX_RAW_TEXT_LENGTH,
} from "@paper-pairings/shared/decklist";
import { unstartedOnDemandHours } from "@paper-pairings/shared/event-start";
import {
  isCatalogDelayed,
  isConstructed,
} from "@paper-pairings/shared/decklist-coverage";
import {
  checkDecklist,
  flaggedStatus,
  reviewFlag,
} from "@paper-pairings/shared/decklist-legality";
import { internal } from "../_generated/api";
import { catalogFor, currentRelease, submittedKeys } from "../cardCatalog";
import type { PaginationOptions } from "convex/server";
import { requirePageSize } from "./pagination";
import { MAX_DECK_NAME_LENGTH } from "@paper-pairings/shared/decklist-limits";
import { ConvexError, v, type Infer } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { auditPlayerRef, logAuditEvent } from "./auditLog";
import { decklistCardEntryValidator, decklistVerdict } from "../validators";
import { mintUniqueCode } from "./codes";
import { currentUserOrNull } from "./access";
import { participantForUser, requireParticipant } from "./participants";
import {
  activeRegistrations,
  registrationOrganizerLabel,
} from "./registrations";
import { userError } from "./errors";
import { phaseByOrder } from "./phases";
import { project, storedDoc } from "./views";

const submittedCard = decklistCardEntryValidator.pick("name", "quantity");
const decklistFields = [
  "_id",
  "_creationTime",
  "registrationId",
  "tournamentId",
  "updatedAt",
  "deckName",
  "companion",
  "rawText",
  "verdict",
] as const;
const boards = {
  maindeck: v.array(submittedCard),
  sideboard: v.array(submittedCard),
};
export const submittedDecklist = storedDoc("tournamentDecklists")
  .pick(...decklistFields, "corrected")
  .extend(boards);
// Reuse only the current player-visible title, cards and declaration.
// The correction flag labels the choice and is never submitted with the copy.
export const reusableDecklist = submittedDecklist.pick(
  "deckName",
  "maindeck",
  "sideboard",
  "companion",
  "corrected",
);
export const originalDecklist = storedDoc("tournamentDecklistOriginals")
  .pick(...decklistFields)
  .extend(boards);

export function projectedBoards(
  list: Pick<Doc<"tournamentDecklists">, "maindeck" | "sideboard">,
) {
  return {
    maindeck: list.maindeck.map((card) => project(submittedCard, card)),
    sideboard: list.sideboard.map((card) => project(submittedCard, card)),
  };
}

export type DecklistCardEntry = Infer<typeof decklistCardEntryValidator>;

function canonicalBoard(label: string, entries: DecklistCardEntry[]) {
  const result = normalizeBoard(label, entries);
  if (result.error !== undefined) throw userError(result.error);
  return result.entries;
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

const decklistCodeLength = 16;

export async function registrationByDecklistCode(
  ctx: QueryCtx,
  tournamentId: Tournament["_id"],
  code: string,
) {
  if (code.length !== decklistCodeLength) return null;
  return await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_decklistCode", (q) =>
      q.eq("tournamentId", tournamentId).eq("decklistCode", code),
    )
    .unique();
}

function activeEntry(registration: Registration) {
  return (
    registration.entryStatus === "confirmed" &&
    registration.participationStatus === "active"
  );
}

// Lists close when round one is paired. Players register the deck they drafted
// before then, so a draft event takes them while it is already under way.
// Rewinding round one opens them again but never moves an absolute cutoff.
// Queries take a clock for display only. Writes always use transaction time.
async function submissionOpen(
  ctx: QueryCtx,
  tournament: Tournament,
  registration: Registration,
  now: number,
) {
  return (
    tournament.decklistRequired &&
    !tournament.suspended &&
    (tournament.decklistDeadline === undefined ||
      now < tournament.decklistDeadline) &&
    activeEntry(registration) &&
    !registration.decklistException &&
    (tournament.lifecycle === "upcoming" ||
      (tournament.lifecycle === "in_progress" &&
        tournament.format === "draft" &&
        (await phaseByOrder(ctx, tournament._id, 1))?.phaseCurrentRound ===
          undefined))
  );
}

// Both reads bind the picker to the current player's open destination.
// A source need only be readable by its owner, even after play has ended.
async function reuseDestination(
  ctx: QueryCtx,
  id: Registration["_id"],
  now: number,
) {
  const user = await currentUserOrNull(ctx);
  const participant = user && (await participantForUser(ctx, user._id));
  if (!participant) return null;
  const entry = await ctx.db.get("tournamentRegistrations", id);
  if (entry?.participantId !== participant._id) return null;
  const event = await ctx.db.get("tournaments", entry.tournamentId);
  return event &&
    event.format !== "registration only" &&
    (await submissionOpen(ctx, event, entry, now))
    ? entry
    : null;
}

function reusableSource(destination: Registration, source: Registration) {
  return (
    source.participantId === destination.participantId &&
    source.tournamentId !== destination.tournamentId &&
    source.entryStatus === "confirmed" &&
    !!source.decklistId
  );
}

export async function previousDecklists(
  ctx: QueryCtx,
  destinationId: Registration["_id"],
  now: number,
  paginationOpts: PaginationOptions,
) {
  requirePageSize(paginationOpts.numItems, 25);
  const destination = await reuseDestination(ctx, destinationId, now);
  if (!destination) return { page: [], isDone: true, continueCursor: "" };
  // Page lightweight roster stamps. Fetch boards only for a selected entry.
  const result = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_participantId_and_entryStatus_and_tournamentStartDate",
      (q) =>
        q
          .eq("participantId", destination.participantId)
          .eq("entryStatus", "confirmed"),
    )
    .order("desc")
    .paginate(paginationOpts);
  const page = [];
  for (const source of result.page) {
    if (!reusableSource(destination, source)) continue;
    const event = await ctx.db.get("tournaments", source.tournamentId);
    if (!event || event.format === "registration only") continue;
    page.push({
      registrationId: source._id,
      deckName: source.deckName,
      tournamentName: event.name,
      format: event.format,
      startDate: event.startDate,
      onDemandHours: unstartedOnDemandHours(event) ?? undefined,
      timeZone: event.timeZone,
    });
  }
  return { ...result, page };
}

export async function previousDecklist(
  ctx: QueryCtx,
  destinationId: Registration["_id"],
  now: number,
  sourceId: Registration["_id"],
) {
  const destination = await reuseDestination(ctx, destinationId, now);
  if (!destination) return null;
  const source = await ctx.db.get("tournamentRegistrations", sourceId);
  if (!source || !reusableSource(destination, source)) return null;
  const event = await ctx.db.get("tournaments", source.tournamentId);
  if (!event || event.format === "registration only") return null;
  const list = await decklistForRegistration(ctx, sourceId);
  if (
    !list ||
    list._id !== source.decklistId ||
    list.tournamentId !== source.tournamentId
  )
    return null;
  return { ...project(reusableDecklist, list), ...projectedBoards(list) };
}

function staffEditable(tournament: Tournament, registration: Registration) {
  return (
    tournament.decklistRequired &&
    activeEntry(registration) &&
    (tournament.lifecycle === "upcoming" ||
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
  return decklistView(ctx, tournament, registration, now, list);
}

// The cards a check looks up. In Limited that is only a declaration.
function checkedCards(tournament: Tournament, lists: Boards[]): Boards[] {
  return isConstructed(tournament.format)
    ? lists
    : lists.flatMap(({ companion }) =>
        companion
          ? { maindeck: [], sideboard: [{ name: companion, quantity: 1 }] }
          : [],
      );
}

async function decklistView(
  ctx: QueryCtx,
  tournament: Tournament,
  registration: Registration,
  now: number,
  list: Doc<"tournamentDecklists"> | null,
) {
  const catalog = await catalogFor(
    ctx,
    checkedCards(tournament, list ? [list] : []),
  );
  return {
    registrationId: registration._id,
    format: tournament.format,
    enforceDecklistLegality: tournament.enforceDecklistLegality,
    dataVersion: catalog?.version ?? "unavailable",
    check:
      list &&
      checkDecklist(list, tournament, list.verdict.revision, now, catalog),
    decklist: list && {
      ...project(submittedDecklist, list),
      ...projectedBoards(list),
    },
    revision: registration.decklistRevision ?? 0,
    exception: registration.decklistException,
    deadline: tournament.decklistDeadline,
    timeZone: tournament.timeZone,
    submissionOpen: await submissionOpen(ctx, tournament, registration, now),
  };
}

// What the player controller shows: whether a list is in and how large it is,
// never a legality verdict, so it reads no card data. It takes no clock
// either. `submissionOpen` leaves out the deadline, which the client applies
// from its own clock (useMyDecklistStatus). Writes check server time.
export async function decklistStatusView(
  ctx: QueryCtx,
  tournament: Tournament,
  registration: Registration,
) {
  const list = await decklistForRegistration(ctx, registration._id);
  return {
    registrationId: registration._id,
    decklist: list && {
      deckName: list.deckName,
      corrected: list.corrected,
      mainCount: boardCardCount(list.maindeck),
      sideCount: boardCardCount(list.sideboard),
    },
    submissionOpen: await submissionOpen(
      ctx,
      tournament,
      registration,
      -Infinity,
    ),
    exception: registration.decklistException,
    deadline: tournament.decklistDeadline,
    timeZone: tournament.timeZone,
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
  const list = await decklistForRegistration(ctx, registration._id);
  const view = await decklistView(ctx, tournament, registration, now, list);
  const original = view.decklist?.corrected
    ? await originalForRegistration(ctx, registration._id)
    : null;
  return {
    ...view,
    correctionReason: list?.correctionReason,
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

// Flags are stored, so this reads only flagged lists and no card data. Bound
// the bytes because a list may hold maximum-size boards and a full paste.
// Entries that have left the event are skipped, so a page can come up short.
export const REVIEW_PAGE_SIZE = 25;
const maxListBytes = 4 * 1024 * 1024;

export async function reviewDecklists(
  ctx: QueryCtx,
  tournament: Tournament,
  paginationOpts: PaginationOptions,
  now: number,
) {
  requirePageSize(paginationOpts.numItems, REVIEW_PAGE_SIZE);
  if (!tournament.decklistRequired)
    return { page: [], isDone: true, continueCursor: "" };
  const result = await ctx.db
    .query("tournamentDecklists")
    .withIndex("by_tournamentId_and_review", (q) =>
      q.eq("tournamentId", tournament._id).gt("review", undefined),
    )
    .paginate({ ...paginationOpts, maximumBytesRead: maxListBytes });
  const release = await currentRelease(ctx);
  const delayed = !release || isCatalogDelayed(release, now);
  const page = [];
  for (const list of result.page) {
    const registration = await ctx.db.get(
      "tournamentRegistrations",
      list.registrationId,
    );
    if (
      list.review &&
      registration &&
      registration.tournamentId === tournament._id &&
      activeEntry(registration)
    ) {
      page.push({
        registrationId: registration._id,
        playerName: registrationOrganizerLabel(registration),
        status: flaggedStatus(list.review, delayed),
        acceptedStatus: list.verdict.status,
        companion: list.companion,
      });
    }
  }
  return { ...result, page };
}

// Brings stored flags up to date after a format or catalog change. Each batch
// judges its lists by the format and catalog current in its own transaction,
// and so does every submission. Whatever order they commit in, the recheck
// started by the last change leaves every flag right. The event holds that
// recheck's ID until it finishes, so staff can see that flags may still change
// and an overtaken recheck can stop.
const recheckBatch = 25;
// A list has up to 1,000 distinct names and a transaction 4,096 index reads.
const smallRecheckBatch = 3;
const maxRecheckNames = 3000;

export async function startRecheck(
  ctx: MutationCtx,
  { _id, decklistRecheck = 0 }: Tournament,
) {
  const recheck = Math.max(Date.now(), decklistRecheck + 1);
  await ctx.db.patch("tournaments", _id, { decklistRecheck: recheck });
  await ctx.scheduler.runAfter(0, internal.tournaments.decklists.recheckLists, {
    tournamentId: _id,
    recheck,
    cursor: null,
  });
}

export async function recheckLists(
  ctx: MutationCtx,
  args: {
    tournamentId: Tournament["_id"];
    recheck: number;
    cursor: string | null;
    small?: boolean;
  },
) {
  const { tournamentId, recheck, cursor, small } = args;
  const tournament = await ctx.db.get("tournaments", tournamentId);
  if (tournament?.decklistRecheck !== recheck) return;
  const result = await ctx.db
    .query("tournamentDecklists")
    .withIndex("by_tournamentId", (q) => q.eq("tournamentId", tournamentId))
    .paginate({
      cursor,
      numItems: small ? smallRecheckBatch : recheckBatch,
      maximumBytesRead: maxListBytes,
    });
  const lists = checkedCards(tournament, result.page);
  const next = internal.tournaments.decklists.recheckLists;
  if (!small && submittedKeys(lists).size > maxRecheckNames) {
    await ctx.scheduler.runAfter(0, next, { ...args, small: true });
    return;
  }
  const catalog = await catalogFor(ctx, lists);
  for (const list of result.page) {
    const review = reviewFlag(list, tournament, catalog);
    if (review !== list.review)
      await ctx.db.patch("tournamentDecklists", list._id, { review });
  }
  if (result.isDone)
    await ctx.db.patch("tournaments", tournamentId, {
      decklistRecheck: undefined,
    });
  else
    await ctx.scheduler.runAfter(0, next, {
      tournamentId,
      recheck,
      cursor: result.continueCursor,
    });
}

// New card data can change any list still in use. Finished events keep their
// flags. An event that returns to upcoming behind this scan starts its own
// recheck. The release says so until the scan ends, because an event it has
// not reached yet does not know that its flags are old. To repair flags by
// hand, run tournaments/decklists:recheckActive without a generation.
export async function recheckActive(
  ctx: MutationCtx,
  args: {
    lifecycle: "upcoming" | "in_progress";
    cursor: string | null;
    generation?: number;
  },
) {
  const { lifecycle, cursor } = args;
  const release = await currentRelease(ctx);
  const generation = args.generation ?? release?.generation;
  // A newer release has its own scan.
  if (!release || release.generation !== generation) return;
  const result = await ctx.db
    .query("tournaments")
    .withIndex("by_lifecycle", (q) => q.eq("lifecycle", lifecycle))
    .paginate({ cursor, numItems: 100 });
  for (const tournament of result.page)
    if (tournament.format !== "registration only")
      await startRecheck(ctx, tournament);
  const next = result.isDone
    ? lifecycle === "upcoming"
      ? { lifecycle: "in_progress" as const, cursor: null, generation }
      : null
    : { lifecycle, cursor: result.continueCursor, generation };
  if (next)
    await ctx.scheduler.runAfter(
      0,
      internal.tournaments.decklists.recheckActive,
      next,
    );
  else
    await ctx.db.patch("cardReleases", release._id, { rechecking: undefined });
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
  await ctx.db.patch("tournamentRegistrations", registration._id, {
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
    companion?: string;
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
  } else if (
    !(await submissionOpen(ctx, tournament, registration, Date.now()))
  ) {
    throw userError("Decklist submission is closed for this tournament");
  }
  requireRevision(registration, args.expectedRevision);

  const maindeck = canonicalBoard("Maindeck", args.maindeck);
  if (maindeck.length === 0) {
    throw userError("Maindeck cannot be empty");
  }
  const sideboard = canonicalBoard("Sideboard", args.sideboard);
  const requested = args.companion?.trim().toLowerCase();
  const companion = sideboard.find(
    (entry) => entry.name.toLowerCase() === requested,
  )?.name;
  if (args.companion !== undefined && !companion)
    throw userError("Declare one copy of a sideboard card as Companion.");
  const submitted = { maindeck, sideboard, companion };
  // An all-whitespace deck name reads as "left blank", not as a name.
  const deckName = args.deckName?.trim() || undefined;
  if (deckName !== undefined && deckName.length > MAX_DECK_NAME_LENGTH) {
    throw userError("Deck name is too long");
  }
  if (args.rawText !== undefined && args.rawText.length > MAX_RAW_TEXT_LENGTH) {
    throw userError("Decklist text is too long");
  }

  // An imported Companion header may use a different alias from its
  // sideboard row. Load that spelling too before checking provenance.
  const header =
    args.rawText && companion
      ? parseDecklist(args.rawText).companion
      : undefined;
  const catalog = await catalogFor(ctx, [submitted], header);
  if (args.rawText !== undefined) {
    const parsed = parseDecklist(args.rawText, catalog?.cards);
    if (parsed.errors.length || !boardsEqual(parsed, submitted))
      throw userError(
        "Pasted text does not match the submitted cards. Preview it again.",
      );
  }
  const check = checkDecklist(
    submitted,
    tournament,
    args.expectedRevision + 1,
    Date.now(),
    catalog,
  );
  const verdict = project(decklistVerdict, check);
  if (
    !correction &&
    tournament.enforceDecklistLegality &&
    check.status === "illegal"
  ) {
    // No card names or source text in errors, which may be logged by clients.
    throw new ConvexError({
      code: "DECKLIST_REFUSED",
      ...verdict,
      rules: [...new Set(check.issues.map((issue) => issue.rule))],
    });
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
      rawText,
      verdict: originalVerdict,
      updatedAt,
    } = existing;
    await ctx.db.insert("tournamentDecklistOriginals", {
      tournamentId,
      registrationId,
      deckName,
      ...projectedBoards(existing),
      companion: existing.companion,
      rawText,
      verdict: originalVerdict,
      updatedAt,
    });
  } else if (existing?.corrected && !correction) {
    const original = await originalForRegistration(ctx, registration._id);
    if (original)
      await ctx.db.delete("tournamentDecklistOriginals", original._id);
  }
  // Freeze recognition alongside the accepted verdict. Limited pool checks
  // don't resolve names, and later catalog changes must never publish text
  // that was unrecognized when the player (or staff) saved it.
  function savedCard({ name, quantity }: DecklistCardEntry) {
    const row = catalog?.cards.get(cardNameKey(name));
    return { name, quantity, catalogName: row?.[3] ?? row?.[0] };
  }
  const decklist = {
    verdict,
    review: reviewFlag(submitted, tournament, catalog),
    correctionReason,
    corrected: correction ? (true as const) : undefined,
    tournamentId: tournament._id,
    registrationId: registration._id,
    deckName,
    maindeck: maindeck.map(savedCard),
    sideboard: sideboard.map(savedCard),
    companion,
    rawText: args.rawText,
    updatedAt: Date.now(),
  };
  let decklistId: Id<"tournamentDecklists">;
  if (existing) {
    // replace, not patch: a resubmission is a complete statement of the
    // list, so optional fields omitted this time (deckName, rawText) clear
    // instead of surviving from the previous submission.
    await ctx.db.replace("tournamentDecklists", existing._id, decklist);
    decklistId = existing._id;
  } else {
    decklistId = await ctx.db.insert("tournamentDecklists", decklist);
  }
  const eligible =
    verdict.status !== "illegal" &&
    decklist.maindeck.every((card) => card.catalogName) &&
    decklist.sideboard.every((card) => card.catalogName);
  const decklistCode = eligible
    ? (registration.decklistCode ??
      (await mintUniqueCode(
        decklistCodeLength,
        async (code) =>
          (await registrationByDecklistCode(ctx, tournament._id, code)) !==
          null,
      )))
    : undefined;

  // Write the roster's denormalized copy through (see the schema comment on
  // tournamentRegistrations). deckName is patched even when undefined so a
  // resubmission that dropped the name clears the copy too.
  await ctx.db.patch("tournamentRegistrations", registration._id, {
    decklistId,
    decklistCode,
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
      verdict,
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
  args: {
    format?: Tournament["format"];
    enforceDecklistLegality?: boolean;
    decklistRequired?: boolean;
    decklistDeadline?: number | null;
  },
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
  const enforced =
    args.enforceDecklistLegality ?? tournament.enforceDecklistLegality;
  const format = args.format ?? tournament.format;
  // A paused collection still rechecks retained lists. Only look for one
  // when a format change would otherwise have no decklist audit event.
  const policyChanged =
    enforced !== tournament.enforceDecklistLegality ||
    (format !== tournament.format &&
      (enabled ||
        tournament.decklistRequired ||
        (await ctx.db
          .query("tournamentDecklists")
          .withIndex("by_tournamentId", (q) =>
            q.eq("tournamentId", tournament._id),
          )
          .first()) !== null));
  if (policyChanged) {
    await logAuditEvent(ctx, {
      tournamentId: tournament._id,
      actor: user,
      actorRole: "organizer",
      event: {
        type: "decklist_policy_changed",
        enforced,
        format,
        previous: {
          enforced: tournament.enforceDecklistLegality,
          format: tournament.format,
        },
      },
    });
    // Enforcement decides what is refused, never whether a list is flagged.
    if (format !== tournament.format) await startRecheck(ctx, tournament);
  }
  const policy = policyChanged ? { enforceDecklistLegality: enforced } : {};
  if (
    enabled === tournament.decklistRequired &&
    decklistDeadline === tournament.decklistDeadline
  )
    return policy;
  await logAuditEvent(ctx, {
    tournamentId: tournament._id,
    actor: user,
    actorRole: "organizer",
    event: {
      type: "decklist_settings_changed",
      format,
      enforced,
      wasEnabled: tournament.decklistRequired,
      enabled,
      previous: tournament.decklistDeadline ?? null,
      deadline: decklistDeadline ?? null,
    },
  });
  return { ...policy, decklistRequired: enabled, decklistDeadline };
}
