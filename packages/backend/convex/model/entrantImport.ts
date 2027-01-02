import { entryLimit } from "@paper-pairings/shared/event-start";
import { queueMoving } from "./waitlist";
import { v, type Infer } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { RegistrationAnswers } from "../registrationValues";
import { validateAnswers } from "./registrationFields";
import { enforceRateLimit } from "../rateLimits";
import { parseEntrants, type CsvRecord } from "./entrantCsv";
import { UserError, userError } from "./errors";
import { requireEnrollmentName } from "./nameStamps";
import {
  latePreview,
  lateTerms,
  refreshLateStandings,
  requireLateReason,
  requireLateWindow,
  reviewLateEntry,
  seatLatePlayer,
} from "./lateEntry";
import { recipient } from "./invitationMail";
import { requireOnDemandOpen } from "./onDemand";
import {
  adjustConfirmedRegistrationCount,
  registrationKnownNames,
  requireRegistration,
} from "./registrations";
import {
  addGuest,
  continueAsGuest,
  enrollPlayerByEmail,
  enrollmentEmailKey,
  EnrollmentConflict,
  priorRosterEnrollment,
  requiresEmailReview,
  resolveEnrollmentEmail,
} from "./roster";
import type { TournamentAccess } from "./tournaments";
import { seatsTaken } from "./seats";

const MAX_IMPORT_HISTORY = 4096;

const row = v.object({
  line: v.number(),
  name: v.string(),
  email: v.string(),
  status: v.union(
    v.literal("ready"),
    v.literal("duplicate"),
    v.literal("error"),
  ),
  detail: v.string(),
});
export const importPreview = v.object({
  token: v.string(),
  columns: v.array(
    v.union(v.literal("publisher_id"), v.literal("eligibility")),
  ),
  seatsRemaining: v.number(),
  checkIn: v.boolean(),
  late: v.union(v.null(), latePreview.pick("gameLossesPerRound", "rounds")),
  rows: v.array(row),
});
type Admission = {
  answers: RegistrationAnswers;
  name: string;
  email: string;
  emailKey?: string;
  existing: Doc<"tournamentRegistrations"> | null;
  late?: Awaited<ReturnType<typeof reviewLateEntry>>;
};

async function digest(value: unknown) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}
function nameKey(name: string) {
  return name.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
}

function validate(record: CsvRecord, late: boolean) {
  if (record.error) throw userError(record.error);
  const { name, email } = record;
  if (!name && (!email || late))
    throw userError(
      late ? "Late entry requires a name." : "Enter a name or email.",
    );
  if (name) {
    requireEnrollmentName(name);
    if (name.includes("@") || /\p{Cc}/u.test(name))
      throw userError(
        "Use a single-line player name without an email address.",
      );
  }
  // Apply the same single-mailbox syntax used for organizer invitations.
  // No mail is sent and enrollment still owns identity resolution.
  const address = email ? recipient(email) : "";
  if (
    address.startsWith(".") ||
    address.includes("..") ||
    address.includes(".@")
  )
    throw userError("Enter a valid email address.");
  return { name, email: address };
}

export async function reviewImport(
  ctx: QueryCtx,
  { tournament, user }: TournamentAccess,
  csv: string,
) {
  if (tournament.pendingCleanup)
    throw userError("Wait for tournament cleanup to finish.");
  if (
    tournament.lifecycle !== "upcoming" &&
    tournament.lifecycle !== "in_progress"
  )
    throw userError("CSV import is closed for this tournament.");
  const { records, columns } = parseEntrants(
    csv,
    tournament.registrationFields,
  );
  const window =
    tournament.lifecycle === "upcoming"
      ? null
      : await requireLateWindow(ctx, tournament);
  const seatsRemaining =
    !window && (await queueMoving(ctx, tournament))
      ? 0
      : entryLimit(tournament) - (await seatsTaken(ctx, tournament._id));
  // Include cancelled and review rows. Never let a partial scan admit a
  // second name-only guest, even when two imports race.
  const history = await ctx.db
    .query("tournamentRegistrations")
    .withIndex("by_tournamentId_and_tournamentStartDate", (q) =>
      q.eq("tournamentId", tournament._id),
    )
    .take(MAX_IMPORT_HISTORY + 1);
  if (history.length > MAX_IMPORT_HISTORY)
    throw userError(
      "This event has too much registration history for CSV import. Enroll players individually.",
    );
  const names = new Map<string, Array<Doc<"tournamentRegistrations">>>();
  const priorEmails = new Map<string, Doc<"tournamentRegistrations">>();
  for (const entry of history) {
    for (const key of new Set(registrationKnownNames(entry).map(nameKey))) {
      const matches = names.get(key) ?? [];
      matches.push(entry);
      names.set(key, matches);
    }
    if (entry.csvEmailKey) priorEmails.set(entry.csvEmailKey, entry);
  }
  const fileEmails = new Map<string, number>();
  const fileNames = new Map<string, number>();
  const filePublisherIds = new Map<string, number>();
  const rows: Infer<typeof row>[] = [];
  const admissions: Admission[] = [];
  for (const record of records) {
    const { line } = record;
    const input = { line, name: "", email: "" };
    try {
      const { name, email } = validate(record, !!window);
      input.name = name;
      input.email = email;
      const answers = validateAnswers(tournament, record.answers);
      const key = nameKey(name);
      const first = fileEmails.get(email) ?? fileNames.get(key);
      if (email && !fileEmails.has(email)) fileEmails.set(email, line);
      if (key && !fileNames.has(key)) fileNames.set(key, line);
      if (first)
        throw new EnrollmentConflict(`Matches line ${first} in this file.`);
      const late = window
        ? await reviewLateEntry(
            ctx,
            tournament,
            { displayName: name, email: email || undefined, answers },
            window,
          )
        : undefined;
      const { existing } =
        late ??
        (email
          ? await resolveEnrollmentEmail(ctx, tournament, email)
          : { existing: null });
      const emailKey = email
        ? await enrollmentEmailKey(tournament._id, email)
        : undefined;
      if (emailKey && requiresEmailReview(tournament)) {
        const prior = await priorRosterEnrollment(
          ctx,
          tournament._id,
          emailKey,
        );
        if (prior && prior.registrationId !== existing?._id)
          throw new EnrollmentConflict(
            "Previously enrolled email. Review the existing registration.",
          );
        if (
          existing &&
          !prior &&
          (await ctx.db
            .query("rosterEnrollmentEmails")
            .withIndex("by_registrationId", (q) =>
              q.eq("registrationId", existing._id),
            )
            .first())
        )
          throw userError(
            "This registration used another email. Review it individually.",
          );
      }
      if (tournament.format !== "registration only") {
        const prior = emailKey ? priorEmails.get(emailKey) : undefined;
        if (prior && prior._id !== existing?._id)
          throw new EnrollmentConflict(
            "Previously imported email. Review the existing registration.",
          );
        if (existing?.csvEmailKey && existing.csvEmailKey !== emailKey)
          throw userError(
            "This registration was imported under another email. Review it individually.",
          );
      }
      if (names.get(key)?.some((entry) => entry._id !== existing?._id))
        throw new EnrollmentConflict(
          "Name matches a registration. Check namesakes individually.",
        );
      if (
        !late &&
        name &&
        existing?.playerName &&
        !registrationKnownNames(existing).some(
          (known) => nameKey(known) === key,
        )
      )
        throw userError(
          "Cancelled registration has a different name. Review it individually.",
        );
      if (admissions.length >= seatsRemaining)
        throw userError(
          "No seat available. Reduce the file or increase capacity.",
        );
      // Flag conflicting ready rows in this file only. Matching against
      // stored private answers would disclose them through preview.
      if (answers.publisherId) {
        const priorLine = filePublisherIds.get(answers.publisherId);
        if (priorLine)
          throw userError(
            `Publisher ID repeats line ${priorLine}. Check both entrants.`,
          );
        filePublisherIds.set(answers.publisherId, line);
      }
      admissions.push({ name, email, emailKey, existing, late, answers });
      const details = [
        existing ? "Reuse cancelled registration." : "",
        late?.preview.accountName
          ? `Uses their account name: ${late.preview.accountName}.`
          : "",
        !name && !existing?.playerName ? "Awaiting player details." : "",
        late?.preview.reviewDecklist ? "Review missing decklist." : "",
      ];
      rows.push({
        ...input,
        status: "ready",
        detail: details.filter(Boolean).join(" "),
      });
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      rows.push({
        ...input,
        status: error instanceof EnrollmentConflict ? "duplicate" : "error",
        detail: error.data,
      });
    }
  }
  const summary = {
    columns,
    rows,
    seatsRemaining,
    checkIn: !!tournament.checkInEnabled,
    late: window ? lateTerms(window) : null,
  };
  // Only reviewed consequences and event-local reuse affect the token.
  // An account or guest elsewhere must not change an organizer's preview.
  const token = await digest([
    tournament._id,
    user._id,
    tournament.registrationFields,
    csv,
    summary,
    // Re-admission followed by another cancellation can restore the same
    // seat count and row ID. Leaving active play advances attendanceRevision
    // even when check-in is off, invalidating the previous confirmation.
    admissions.map(({ existing }) =>
      existing
        ? [
            existing._id,
            existing.attendanceRevision ?? 0,
            existing.updatedAt,
            existing.admissionRevision,
          ]
        : null,
    ),
  ]);
  return { preview: { ...summary, token }, admissions, window };
}

export async function confirmImport(
  ctx: MutationCtx,
  access: TournamentAccess,
  args: { csv: string; token: string; reason?: string },
) {
  requireOnDemandOpen(access.tournament);
  const { preview, admissions, window } = await reviewImport(
    ctx,
    access,
    args.csv,
  );
  if (args.token !== preview.token)
    throw userError("The preview changed. Review the CSV again.");
  if (!admissions.length || preview.rows.some((r) => r.status === "error"))
    throw userError("Fix errors and include at least one new entrant.");
  const reason = window ? requireLateReason(args.reason ?? "") : "";
  await enforceRateLimit(ctx, "enrollPlayer", admissions.length);
  const { tournament, user: actor } = access;
  // The review found a seat for every row, so the batch takes them together.
  for (const [seated, admission] of admissions.entries()) {
    const { name, email, emailKey, late, answers, existing } = admission;
    const registrationId = late
      ? await seatLatePlayer(
          ctx,
          { tournament, user: actor },
          late,
          reason,
          seated,
        )
      : email
        ? await enrollPlayerByEmail(ctx, {
            tournament,
            actor,
            email,
            answers,
            expectedRevision: existing?.admissionRevision,
            deferSeatCount: true,
          })
        : await addGuest(ctx, {
            tournament,
            actor,
            displayName: name,
            answers,
            deferSeatCount: true,
          });
    if (emailKey && tournament.format !== "registration only")
      await ctx.db.patch("tournamentRegistrations", registrationId, {
        csvEmailKey: emailKey,
      });
    if (!late && name && email) {
      const registration = await requireRegistration(ctx, registrationId);
      if (!registration.playerName)
        await continueAsGuest(ctx, {
          tournament,
          registration,
          actor,
          displayName: name,
        });
    }
  }
  await adjustConfirmedRegistrationCount(ctx, tournament, admissions.length);
  if (window) await refreshLateStandings(ctx, tournament, window);
  return admissions.length;
}
