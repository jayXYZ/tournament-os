import {
  LONGEST_DAY_MS,
  onDemandHours,
  startsWithin,
} from "@paper-pairings/shared/event-start";
import { normalizeCity as cityKey } from "@paper-pairings/shared/venue";
import {
  paginationOptsValidator,
  paginationResultValidator,
} from "convex/server";
import { v, type Infer } from "convex/values";

import type { Doc, Id, TableNames } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import schema from "../schema";
import {
  tournamentFormatValidator,
  tournamentLifecycleValidator,
} from "../validators";
import { currentUserOrNull } from "./access";
import { playerFacingOrganizer } from "./organizationReview";
import { requirePageSize } from "./pagination";
import { participantForUser } from "./participants";
import { admissionOpen } from "./registrations";
import { seatsTaken } from "./seats";
import { splitSessionName } from "./series";
import { MAX_LISTING_NAME_LENGTH, tournamentSummary } from "./tournaments";
import { effectiveSaleEnd } from "./ticketTypes";
import { queueBusy } from "./waitlist";

const search = v.object({
  paginationOpts: paginationOptsValidator,
  from: v.optional(v.number()),
  to: v.optional(v.number()),
  city: v.optional(v.string()),
  q: v.optional(v.string()),
});
export const tournamentSearch = search.extend({
  formats: v.optional(v.array(tournamentFormatValidator)),
});
export const playerSearch = tournamentSearch.extend({
  lifecycles: v.optional(v.array(tournamentLifecycleValidator)),
});
export const conventionSearch = search;
// Midnight today, for the viewer. A public list holds every event from then on
// that hasn't started, so one running late stays joinable, and one nobody
// starts leaves at the end of its day. Everything else that takes an event off
// the list is a write, so the list stays live without a ticking clock.
export const publicWindow = { today: v.number() };

type Search = Infer<typeof tournamentSearch>;
type PublicWindow = { today: number };
type Organization = {
  organizationId: Id<"organizations">;
  lifecycle: Doc<"tournaments">["lifecycle"];
};

const eventFields = [
  "name",
  "publicCode",
  "lifecycle",
  "startDate",
  "venue",
  "timeZone",
  "playerCapacity",
  "isTestEvent",
] as const;
const tournamentRow = schema.tables.tournaments.validator
  .pick(
    ...eventFields,
    "onDemand",
    "format",
    "conventionId",
    "registration",
    "registrationOpensAt",
  )
  .extend({ _id: v.id("tournaments"), registeredCount: v.number() });
const conventionRow = schema.tables.conventions.validator
  .pick(...eventFields, "endDate")
  .extend({ _id: v.id("conventions"), registeredCount: v.number() });
const organizer = { organizationName: v.union(v.string(), v.null()) };
export const tournamentPage = paginationResultValidator(tournamentRow);
export const conventionPage = paginationResultValidator(conventionRow);
export const publicTournamentPage = paginationResultValidator(
  tournamentRow.extend({
    ...organizer,
    // What a list groups an event's sessions by, and calls the group.
    series: v.optional(v.object({ publicCode: v.string(), name: v.string() })),
    inviteOnly: v.optional(v.boolean()),
    automaticWaitlist: v.optional(v.boolean()),
    // Whether a new entry would wait, which a count of seats taken can't say.
    queueBusy: v.boolean(),
    registrationRequiresApproval: v.boolean(),
  }),
);
export const publicConventionPage = paginationResultValidator(
  conventionRow.extend({
    ...organizer,
    registrationRequiresApproval: v.optional(v.boolean()),
    // When the badges with places left are on sale, for the client's clock.
    sales: v.array(
      v.object({ opensAt: v.optional(v.number()), closesAt: v.number() }),
    ),
  }),
);
export const playerPage = paginationResultValidator(
  v.object({
    ...organizer,
    // Public listings hold only approved organizers. A player can also have
    // private events of an unreviewed one.
    organizerReviewed: v.boolean(),
    suspended: v.boolean(),
    tournament: tournamentRow,
    registration: schema.tables.tournamentRegistrations.validator
      .pick("entryStatus", "participationStatus", "awaitingReview")
      .extend({ _id: v.id("tournamentRegistrations") }),
  }),
);

async function tournamentRowSummary(ctx: QueryCtx, event: Doc<"tournaments">) {
  return {
    ...tournamentSummary(event),
    registeredCount: await seatsTaken(ctx, event._id),
  };
}

async function conventionSummary(ctx: QueryCtx, event: Doc<"conventions">) {
  const { name, publicCode, startDate, playerCapacity, isTestEvent } = event;
  return {
    _id: event._id,
    lifecycle: event.lifecycle,
    endDate: event.endDate,
    timeZone: event.timeZone,
    venue: event.venue,
    name,
    publicCode,
    startDate,
    playerCapacity,
    isTestEvent,
    registeredCount: await seatsTaken(ctx, event._id),
  };
}

// Rows on a page often share an organizer, a convention or a series. Reads each
// of those once per page, however many rows name it.
export type PageReads = ReturnType<typeof pageReads>;
export function pageReads(ctx: QueryCtx) {
  const reads = new Map<string, Promise<unknown>>();
  return <Table extends TableNames>(table: Table, id: Id<Table>) => {
    let read = reads.get(id);
    if (!read) {
      read = ctx.db.get(table, id);
      reads.set(id, read);
    }
    return read as Promise<Doc<Table> | null>;
  };
}

async function organizationName(read: PageReads, id: Id<"organizations">) {
  return playerFacingOrganizer(await read("organizations", id))
    .organizationName;
}

// A single-format chip selects a contiguous index range. A union of
// formats and case-insensitive substring search aren't contiguous. Apply
// those predicates inside each bounded window and always forward the
// underlying cursor, even when the entire window misses.
function matches(event: { name: string }, args: Search) {
  return !args.q || event.name.toLowerCase().includes(args.q.toLowerCase());
}

function matchesTournament(event: Doc<"tournaments">, args: Search) {
  return (
    matches(event, args) &&
    (!args.formats?.length || args.formats.includes(event.format))
  );
}

// A reactive endCursor can cover more rows than the initial target.
// Preserve cursor/split metadata and any stricter client read budget.
// Cap the range before joining organizations or registrations.
export function pageOptions(
  { paginationOpts }: Pick<Search, "paginationOpts">,
  largest = 25,
) {
  requirePageSize(paginationOpts.numItems, largest);
  return {
    ...paginationOpts,
    maximumRowsRead: Math.min(64, paginationOpts.maximumRowsRead ?? 64),
    maximumBytesRead: Math.min(
      4_000_000,
      paginationOpts.maximumBytesRead ?? 4_000_000,
    ),
  };
}

// Inclusive bounds match the web date chip. A public search cannot move the
// lower bound backwards by supplying an earlier date.
function bounds(args: Search, today = -Infinity) {
  return {
    from: Math.max(args.from ?? -Infinity, today),
    to: args.to ?? Infinity,
  };
}

// Lowercasing can expand a name (e.g. dotted I). Longer queries cannot
// match even an expanded name. Avoid walking pages for impossible ranges.
function noMatches(args: Search, from: number, to: number) {
  return (
    (args.city?.length ?? 0) > 500 ||
    from > to ||
    (args.q?.length ?? 0) > 2 * MAX_LISTING_NAME_LENGTH
  );
}
function emptyPage() {
  return { page: [], continueCursor: "", isDone: true };
}

export async function publicTournaments(
  ctx: QueryCtx,
  args: Search & PublicWindow,
) {
  const { from, to } = bounds(args, args.today);
  if (noMatches(args, from, to)) return emptyPage();
  const format = args.formats?.length === 1 ? args.formats[0] : undefined;
  const events = ctx.db.query("tournaments");
  const city = cityKey(args.city ?? "");
  const range = city
    ? events.withIndex(
        "by_visibility_and_lifecycle_and_cityKey_and_startDate",
        (q) =>
          q
            .eq("visibility", "public")
            .eq("lifecycle", "upcoming")
            .eq("cityKey", city)
            .gte("startDate", from)
            .lte("startDate", to),
      )
    : format
      ? events.withIndex(
          "by_visibility_and_lifecycle_and_format_and_startDate",
          (q) =>
            q
              .eq("visibility", "public")
              .eq("lifecycle", "upcoming")
              .eq("format", format)
              .gte("startDate", from)
              .lte("startDate", to),
        )
      : events.withIndex("by_visibility_and_lifecycle_and_startDate", (q) =>
          q
            .eq("visibility", "public")
            .eq("lifecycle", "upcoming")
            .gte("startDate", from)
            .lte("startDate", to),
        );
  const result = await range.paginate(pageOptions(args));
  return { ...result, page: await publicRows(ctx, result.page, args) };
}

// Every on-demand event still waiting to fill or end. The dated list holds
// these too, but under their last start, behind everything else before it. This
// one lets a schedule put them first.
export async function publicOnDemand(
  ctx: QueryCtx,
  args: Search & PublicWindow,
) {
  const { from, to } = bounds(args, args.today);
  if (noMatches(args, from, to)) return emptyPage();
  // One that opens by the last date asked for ends within a day of it.
  const last = to + LONGEST_DAY_MS;
  const city = cityKey(args.city ?? "");
  const events = ctx.db.query("tournaments");
  const range = city
    ? events.withIndex(
        "by_visibility_and_lifecycle_and_cityKey_and_onDemand_closesAt",
        (q) =>
          q
            .eq("visibility", "public")
            .eq("lifecycle", "upcoming")
            .eq("cityKey", city)
            .gte("onDemand.closesAt", from)
            .lte("onDemand.closesAt", last),
      )
    : events.withIndex(
        "by_visibility_and_lifecycle_and_onDemand_closesAt",
        (q) =>
          q
            .eq("visibility", "public")
            .eq("lifecycle", "upcoming")
            .gte("onDemand.closesAt", from)
            .lte("onDemand.closesAt", last),
      );
  const result = await range.paginate(pageOptions(args));
  return {
    ...result,
    page: await publicRows(
      ctx,
      result.page.filter(
        (event) =>
          onDemandHours(event) !== null && startsWithin(event, { from, to }),
      ),
      args,
    ),
  };
}

async function publicRows(
  ctx: QueryCtx,
  events: Doc<"tournaments">[],
  args: Search,
) {
  const read = pageReads(ctx);
  return await Promise.all(
    events
      .filter(
        (event) =>
          admissionOpen(event) &&
          // Nobody can join one from a list.
          !event.inviteOnly &&
          // Its line stands for it until it starts.
          !event.formingFrom &&
          matchesTournament(event, args),
      )
      .map(async (event) => {
        // A public child stays discoverable on its own without disclosing
        // the identity of a private, unlisted or unpublished parent.
        const parent = event.conventionId
          ? await read("conventions", event.conventionId)
          : null;
        return {
          ...(await publicListing(
            ctx,
            read,
            event,
            await organizationName(read, event.organizationId),
          )),
          conventionId:
            parent?.visibility === "public" &&
            parent.lifecycle === "registration"
              ? parent._id
              : undefined,
        };
      }),
  );
}

export async function publicListing(
  ctx: QueryCtx,
  read: PageReads,
  event: Doc<"tournaments">,
  organizer: string | null,
) {
  const series = event.seriesId && (await read("eventSeries", event.seriesId));
  const summary = await tournamentRowSummary(ctx, event);
  return {
    ...summary,
    conventionId: event.conventionId,
    organizationName: organizer,
    inviteOnly: event.inviteOnly,
    automaticWaitlist: event.automaticWaitlist,
    queueBusy:
      event.lifecycle === "upcoming" &&
      (await queueBusy(ctx, event, summary.registeredCount)),
    registrationRequiresApproval: event.registrationRequiresApproval,
    series: series
      ? {
          publicCode: series.publicCode,
          name: splitSessionName(event.name).base,
        }
      : undefined,
  };
}

const MAX_CONVENTION_ON_DEMAND = 100;

// As publicOnDemand, for one convention's page. Any past the limit are still
// in the page's own list, under their last start.
export async function conventionOnDemand(
  ctx: QueryCtx,
  conventionId: Id<"conventions">,
  now: number,
) {
  const events = await ctx.db
    .query("tournaments")
    .withIndex("by_conventionId_and_lifecycle_and_onDemand_closesAt", (q) =>
      q
        .eq("conventionId", conventionId)
        .eq("lifecycle", "upcoming")
        .gte("onDemand.closesAt", now),
    )
    .take(MAX_CONVENTION_ON_DEMAND);
  return events.filter((event) => onDemandHours(event) !== null);
}

export async function publicConventions(
  ctx: QueryCtx,
  args: Search & PublicWindow,
) {
  const { from, to } = bounds(args);
  if (noMatches(args, from, to)) return emptyPage();
  const events = ctx.db.query("conventions");
  const city = cityKey(args.city ?? "");
  // Badges can sell until a convention's last day, so it stays listed through
  // it. A date chip still describes its start. From today on, that also means
  // it hasn't ended, and the start index seeks straight to the dates.
  const range = city
    ? from >= args.today
      ? events.withIndex(
          "by_visibility_and_lifecycle_and_cityKey_and_startDate",
          (q) =>
            q
              .eq("visibility", "public")
              .eq("lifecycle", "registration")
              .eq("cityKey", city)
              .gte("startDate", from)
              .lte("startDate", to),
        )
      : events.withIndex(
          "by_visibility_and_lifecycle_and_cityKey_and_endDate",
          (q) =>
            q
              .eq("visibility", "public")
              .eq("lifecycle", "registration")
              .eq("cityKey", city)
              .gte("endDate", args.today),
        )
    : from >= args.today
      ? events.withIndex("by_visibility_and_lifecycle_and_startDate", (q) =>
          q
            .eq("visibility", "public")
            .eq("lifecycle", "registration")
            .gte("startDate", from)
            .lte("startDate", to),
        )
      : events.withIndex("by_visibility_and_lifecycle_and_endDate", (q) =>
          q
            .eq("visibility", "public")
            .eq("lifecycle", "registration")
            .gte("endDate", args.today),
        );
  const result = await range.paginate(pageOptions(args));
  const read = pageReads(ctx);
  return {
    ...result,
    page: await Promise.all(
      result.page
        .filter(
          (event) =>
            !event.suspended &&
            event.startDate >= from &&
            event.startDate <= to &&
            matches(event, args),
        )
        .map(async (event) => ({
          ...(await conventionSummary(ctx, event)),
          organizationName: await organizationName(read, event.organizationId),
          registrationRequiresApproval: event.registrationRequiresApproval,
          sales: event.availableTicketWindows.map((type) => ({
            opensAt: type.saleStartDate,
            closesAt: effectiveSaleEnd(type, event),
          })),
        })),
    ),
  };
}

// One cursor per selected lifecycle keeps running events independent
// of the volume and date distribution of completed history.
export async function organizationTournaments(
  ctx: QueryCtx,
  args: Search & Organization,
) {
  const { from, to } = bounds(args);
  if (noMatches(args, from, to)) return emptyPage();
  const format = args.formats?.length === 1 ? args.formats[0] : undefined;
  const events = ctx.db.query("tournaments");
  const city = cityKey(args.city ?? "");
  const range = city
    ? events.withIndex(
        "by_organizationId_and_lifecycle_and_cityKey_and_startDate",
        (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("lifecycle", args.lifecycle)
            .eq("cityKey", city)
            .gte("startDate", from)
            .lte("startDate", to),
      )
    : format
      ? events.withIndex(
          "by_organizationId_and_lifecycle_and_format_and_startDate",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("lifecycle", args.lifecycle)
              .eq("format", format)
              .gte("startDate", from)
              .lte("startDate", to),
        )
      : events.withIndex("by_organizationId_and_lifecycle_and_startDate", (q) =>
          q
            .eq("organizationId", args.organizationId)
            .eq("lifecycle", args.lifecycle)
            .gte("startDate", from)
            .lte("startDate", to),
        );
  const result = await range.order("desc").paginate(pageOptions(args));
  return {
    ...result,
    page: await Promise.all(
      result.page
        .filter((event) => matchesTournament(event, args))
        .map(async (event) => ({
          ...(await tournamentRowSummary(ctx, event)),
          conventionId: event.conventionId,
        })),
    ),
  };
}

export async function organizationConventions(
  ctx: QueryCtx,
  args: Infer<typeof search> & {
    organizationId: Id<"organizations">;
    lifecycle?: Doc<"conventions">["lifecycle"];
  },
) {
  const { from, to } = bounds(args);
  const { lifecycle, organizationId } = args;
  if (noMatches(args, from, to)) return emptyPage();
  const events = ctx.db.query("conventions");
  const city = cityKey(args.city ?? "");
  const range = city
    ? lifecycle
      ? events.withIndex(
          "by_organizationId_and_lifecycle_and_cityKey_and_startDate",
          (q) =>
            q
              .eq("organizationId", args.organizationId)
              .eq("lifecycle", lifecycle)
              .eq("cityKey", city)
              .gte("startDate", from)
              .lte("startDate", to),
        )
      : events.withIndex("by_organizationId_and_cityKey_and_startDate", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("cityKey", city)
            .gte("startDate", from)
            .lte("startDate", to),
        )
    : lifecycle
      ? events.withIndex("by_organizationId_and_lifecycle_and_startDate", (q) =>
          q
            .eq("organizationId", organizationId)
            .eq("lifecycle", lifecycle)
            .gte("startDate", from)
            .lte("startDate", to),
        )
      : events.withIndex("by_organizationId_and_startDate", (q) =>
          q
            .eq("organizationId", organizationId)
            .gte("startDate", from)
            .lte("startDate", to),
        );
  const result = await range.order("desc").paginate(pageOptions(args));
  return {
    ...result,
    page: await Promise.all(
      result.page
        .filter((event) => matches(event, args))
        .map((event) => conventionSummary(ctx, event)),
    ),
  };
}

export async function playerTournaments(
  ctx: QueryCtx,
  args: Infer<typeof playerSearch>,
) {
  const { from, to } = bounds(args);
  const user = await currentUserOrNull(ctx);
  const participant = user && (await participantForUser(ctx, user._id));
  if (!participant || noMatches(args, from, to)) return emptyPage();
  // The copied date orders the index, but may be stale during a batched
  // reschedule. Only the authoritative date below can exclude a match.
  const result = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_participantId_and_tournamentEnded_and_tournamentStartDate",
      (q) =>
        q.eq("participantId", participant._id).eq("tournamentEnded", undefined),
    )
    .paginate(pageOptions(args));
  // Keep every confirmed seat (even after a cut or drop) and open
  // applications. The tournament remains authoritative during archival.
  const read = pageReads(ctx);
  const rows = await Promise.all(
    result.page.map(async (registration) => {
      const { _id, entryStatus, participationStatus, awaitingReview } =
        registration;
      if (entryStatus === "cancelled" || entryStatus === "rejected") {
        return null;
      }
      const event = await ctx.db.get("tournaments", registration.tournamentId);
      if (
        !event ||
        (event.lifecycle !== "upcoming" && event.lifecycle !== "in_progress") ||
        (args.lifecycles?.length &&
          !args.lifecycles.includes(event.lifecycle)) ||
        !startsWithin(event, { from, to }) ||
        (args.city?.trim() && event.cityKey !== cityKey(args.city)) ||
        !matchesTournament(event, args)
      ) {
        return null;
      }
      return {
        registration: { _id, entryStatus, participationStatus, awaitingReview },
        tournament: await tournamentRowSummary(ctx, event),
        ...playerFacingOrganizer(
          await read("organizations", event.organizationId),
        ),
      };
    }),
  );
  return { ...result, page: rows.filter((row) => row !== null) };
}
