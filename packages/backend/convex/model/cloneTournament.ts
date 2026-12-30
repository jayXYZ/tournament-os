import { v, type Infer } from "convex/values";
import moment from "moment-timezone";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  attachTournamentToConvention,
  requireConventionOrganizerAccess,
} from "./conventions";
import { decklistSettingsPatch } from "./decklists";
import { userError } from "./errors";
import { requireTournamentFee, requireRefundDeadline } from "./payments";
import { phasesInOrder } from "./phases";
import {
  createTournament,
  requireOrganizerAccess,
  requireTournament,
} from "./tournaments";
import { limitsAdmission } from "./series";
import { project, storedDoc } from "./views";

// Allowlist only configuration. In particular, a running clock, attendance
// lock and resolved dynamic round counts belong to this run alone.
export const policies = storedDoc("tournaments").pick(
  "autoPublishPairings",
  "startingTable",
  "checkInEnabled",
  "registrationRequiresApproval",
  "inviteOnly",
  "automaticWaitlist",
  "registrationFields",
  "pairingsAudience",
  "standingsAudience",
  "reviewStandings",
  "decklistAudience",
  "decklistPublication",
  "roundDurationMs",
  "buildDurationMs",
  "reminderMinutes",
  "entryFeeCents",
  "detailsMarkdown",
);
export const basics = storedDoc("tournaments").pick(
  "organizationId",
  "name",
  "timeZone",
  "playerCapacity",
  "format",
  "isTestEvent",
  "visibility",
  "decklistRequired",
  "enforceDecklistLegality",
);
const phaseSettings = storedDoc("tournamentPhases").pick(
  "phaseType",
  "phaseOrder",
  "phaseRoundMode",
  "bestOf",
  "phaseCutoff",
  "playerMeeting",
  "keepDecks",
  "phaseName",
  "powerPairFinalRound",
);

// The phases as creation takes them: a dynamic round count resolved for this
// run's field is left out.
export async function copiedPhases(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
) {
  return (await phasesInOrder(ctx, tournamentId)).map((phase) => ({
    ...project(phaseSettings, phase),
    phaseTotalRounds:
      phase.phaseRoundMode === "fixed"
        ? (phase.phaseTotalRounds ?? undefined)
        : undefined,
  }));
}

// Creation supplies defaults for names and Swiss power pairing. Preserve
// any explicit overrides without rewriting the usual generated values.
export async function restorePhaseOverrides(
  ctx: MutationCtx,
  phases: Awaited<ReturnType<typeof copiedPhases>>,
  phaseIds: Id<"tournamentPhases">[],
) {
  for (const [index, phase] of phases.entries()) {
    if (
      phase.phaseName === `Phase ${phase.phaseOrder}` &&
      phase.powerPairFinalRound ===
        (phase.phaseType === "swiss" ? true : undefined)
    )
      continue;
    await ctx.db.patch("tournamentPhases", phaseIds[index], {
      phaseName: phase.phaseName,
      powerPairFinalRound: phase.powerPairFinalRound,
    });
  }
}

async function sourceSettings(ctx: QueryCtx, tournamentId: Id<"tournaments">) {
  const { tournament, user } = await requireOrganizerAccess(ctx, tournamentId);
  const phases = await copiedPhases(ctx, tournamentId);
  const settings = project(basics, tournament);
  const options = project(policies, tournament);
  const series =
    tournament.onDemand && tournament.seriesId && !limitsAdmission(tournament)
      ? await ctx.db.get("eventSeries", tournament.seriesId)
      : null;
  const repeats = !!series?.repeats;
  // Compare exactly the settings reviewed, even for two edits in one ms.
  // Registrations, timers and play progressing don't invalidate the form.
  const snapshot = JSON.stringify([
    tournamentId,
    settings,
    options,
    phases,
    tournament.venueId,
    tournament.venue,
    tournament.conventionId,
    // Starting an on-demand source changes nothing the copy would use.
    tournament.onDemand !== undefined,
    tournament.onDemand?.opensAt ?? tournament.startDate,
    tournament.decklistDeadline,
    tournament.refundDeadline,
    repeats,
  ]);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(snapshot),
  );
  const revision = btoa(String.fromCharCode(...new Uint8Array(digest)));
  return { tournament, user, settings, options, phases, repeats, revision };
}

const localFormat = "YYYY-MM-DDTHH:mm:ss.SSS";
function wallTime(timestamp: number, zone: string) {
  return moment.tz(timestamp, zone).format(localFormat);
}

// Moment's default parser silently moves gaps and picks the first occurrence
// of a fold. Round-trip each possible zone offset and require one match.
function resolveWallTime(value: string, zone: string, label: string) {
  if (value.length !== localFormat.length)
    throw userError(`Enter a valid ${label} in ${zone}.`);
  const wall = moment.utc(value, localFormat, true);
  const rules = moment.tz.zone(zone);
  if (
    !rules ||
    !wall.isValid() ||
    wall.format(localFormat) !== value ||
    wall.year() < 1
  )
    throw userError(`Enter a valid ${label} in ${zone}.`);
  const candidates = [...new Set(rules.offsets)]
    .map((offset) => wall.valueOf() + Math.round(offset * 60_000))
    .filter((instant) => wallTime(instant, zone) === value);
  if (candidates.length !== 1)
    throw userError(
      `The ${label} is skipped or repeated in ${zone}. ` +
        (label === "start time"
          ? "Choose another date."
          : "Choose another date or time."),
    );
  return candidates[0];
}

const preview = storedDoc("tournaments").pick(
  "onDemand",
  "format",
  "registrationFields",
  "startingTable",
  "name",
  "timeZone",
  "venue",
  "visibility",
  "isTestEvent",
  "conventionId",
  "entryFeeCents",
  "decklistRequired",
);
export const clonePreview = preview.extend({
  revision: v.string(),
  repeats: v.boolean(),
  // For an on-demand event, only the date matters: the copy waits too.
  start: v.string(),
  decklistDeadline: v.union(v.string(), v.null()),
  refundDeadline: v.union(v.string(), v.null()),
});

export async function previewClone(
  ctx: QueryCtx,
  { tournamentId }: { tournamentId: Id<"tournaments"> },
) {
  const { tournament, repeats, revision } = await sourceSettings(
    ctx,
    tournamentId,
  );
  const local = (instant?: number) =>
    instant === undefined ? null : wallTime(instant, tournament.timeZone);
  return {
    ...project(preview, tournament),
    revision,
    repeats,
    start: wallTime(
      tournament.onDemand?.opensAt ?? tournament.startDate,
      tournament.timeZone,
    ),
    // Deadlines shift with the start time. Without one the copy has none.
    decklistDeadline: tournament.onDemand
      ? null
      : local(tournament.decklistDeadline),
    refundDeadline: local(tournament.refundDeadline),
  };
}

export const cloneArgs = v.object({
  tournamentId: v.id("tournaments"),
  revision: v.string(),
  date: v.string(),
  decklistDeadline: v.union(v.string(), v.null()),
  refundDeadline: v.union(v.string(), v.null()),
});

export async function cloneTournament(
  ctx: MutationCtx,
  args: Infer<typeof cloneArgs>,
) {
  const { tournament, user, settings, options, phases, repeats, revision } =
    await sourceSettings(ctx, args.tournamentId);
  if (revision !== args.revision)
    throw userError(
      "The source settings changed. Reopen the copy dialog to review them.",
    );
  const zone = settings.timeZone;
  const startDate = copyStart(tournament, args.date);
  // Copy only the scheduling and admission settings of a standalone event.
  // Never apply competition, payment, convention or free-text data to this draft.
  if (settings.format === "registration only") {
    if (args.decklistDeadline !== null || args.refundDeadline !== null)
      throw userError(
        "Registration-only events cannot have deadlines for decks or refunds.",
      );
    const { tournamentId } = await createTournament(ctx, {
      organizationId: settings.organizationId,
      name: settings.name,
      timeZone: zone,
      venue: tournament.venueId,
      playerCapacity: settings.playerCapacity,
      visibility: settings.visibility,
      startDate,
      format: "registration only",
      isTestEvent: false,
      decklistRequired: false,
      phases: [],
    });
    const draft = await checkVenue(ctx, tournamentId, tournament.venue);
    await ctx.db.patch("tournaments", tournamentId, {
      registrationRequiresApproval: tournament.registrationRequiresApproval,
      registrationFields: tournament.registrationFields,
      inviteOnly: tournament.inviteOnly,
      automaticWaitlist: tournament.automaticWaitlist,
    });
    return { tournamentId, publicCode: draft.publicCode };
  }
  const decklistDeadline =
    args.decklistDeadline === null
      ? null
      : resolveWallTime(args.decklistDeadline, zone, "decklist deadline");
  const refundDeadline =
    args.refundDeadline === null
      ? undefined
      : resolveWallTime(args.refundDeadline, zone, "refund deadline");

  if (options.entryFeeCents !== undefined)
    await requireTournamentFee(ctx, tournament, options.entryFeeCents);
  if (refundDeadline !== undefined) {
    if (!options.entryFeeCents)
      throw userError("Set an entry fee before setting a refund deadline");
    requireRefundDeadline(refundDeadline, {
      startDate,
      onDemand: tournament.onDemand,
    });
  }

  const { tournamentId, phaseIds } = await createTournament(ctx, {
    ...settings,
    startDate,
    onDemand: tournament.onDemand !== undefined,
    repeats,
    venue: tournament.venueId,
    phases,
  });
  const draft = await checkVenue(ctx, tournamentId, tournament.venue);
  await ctx.db.patch("tournaments", tournamentId, {
    ...options,
    refundDeadline,
    ...(await decklistSettingsPatch(ctx, draft, user, { decklistDeadline })),
  });
  await restorePhaseOverrides(ctx, phases, phaseIds);
  if (tournament.conventionId) {
    const { convention } = await requireConventionOrganizerAccess(
      ctx,
      tournament.conventionId,
    );
    if (convention.isTestEvent !== draft.isTestEvent)
      throw userError(
        "The event and convention must have the same test status.",
      );
    await attachTournamentToConvention(ctx, {
      convention,
      tournament: draft,
      actor: user,
    });
  }
  return { tournamentId, publicCode: draft.publicCode };
}

// The copy's start. An on-demand source makes an on-demand copy, which can
// run on the same day.
function copyStart(tournament: Doc<"tournaments">, date: string) {
  const zone = tournament.timeZone;
  if (tournament.onDemand)
    return resolveWallTime(`${date}T12:00:00.000`, zone, "day");
  const original = wallTime(tournament.startDate, zone);
  if (date === original.slice(0, 10))
    throw userError("Choose a different date for the copy.");
  return resolveWallTime(date + original.slice(10), zone, "start time");
}

async function checkVenue(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  venue: Doc<"tournaments">["venue"],
) {
  const draft = await requireTournament(ctx, tournamentId);
  if (JSON.stringify(draft.venue) !== JSON.stringify(venue))
    throw userError(
      "The saved venue changed. Review the source venue before copying.",
    );
  return draft;
}
