import { type PlayerNames, realName } from "@paper-pairings/shared/player-name";
import { latestStandingsRowFor } from "./latestStanding";
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { presentText } from "../validators";
import { userError } from "./errors";

// The registration name-stamp module: the denormalized name fields every
// registration row (tournament entry or convention badge) carries, the
// readiness rule built on them, and the one write that keeps a row's copies
// in step. Split out of model/registrations.ts because the participant
// module's Claim stamps the entries it moves, and the registration module
// reads participants — this module imports neither, so it sits beneath both.

// Only playerName travels to shared match, standings and meeting rows.
// Keep the account's real name on the entry for private organizer views
// and duplicate detection. The searchable label may also contain an
// enrollment email when there is no player name yet.
export type RegistrationNameStamp = {
  playerName: string | undefined;
  organizerLabel: string | undefined;
  accountRealName: string | undefined;
};

// The private label of an account: its real name, then a distinct listed one.
export function accountLabel(realName: string, listed: string | undefined) {
  return listed && listed !== realName ? `${realName} (${listed})` : realName;
}

function nameStamp(
  playerName: string | undefined,
  accountRealName?: string,
  email?: string,
): RegistrationNameStamp {
  return {
    playerName,
    accountRealName,
    organizerLabel: accountRealName
      ? accountLabel(accountRealName, playerName)
      : (playerName ?? presentText(email)),
  };
}

export function registrationNameStamp(identity: {
  name?: string;
  email?: string;
  playerNames?: PlayerNames;
}): RegistrationNameStamp {
  return nameStamp(
    presentText(identity.name),
    identity.playerNames && realName(identity.playerNames),
    identity.email,
  );
}

// A file may list either the public name or the real name.
export function registrationKnownNames(
  row: Partial<RegistrationNameStamp>,
): string[] {
  return [row.playerName, row.accountRealName].filter(
    (name): name is string => name !== undefined,
  );
}

// Organizer-only. Prefer the current account identity even on older rounds.
// Guests and accounts without setup retain their round snapshot. Never
// substitute an enrollment email on a score slip, payment or export.
export function organizerPlayerName(
  entry: Partial<RegistrationNameStamp> | null | undefined,
  snapshot: string | undefined = entry?.playerName,
) {
  return entry?.accountRealName
    ? (entry.organizerLabel ?? entry.accountRealName)
    : snapshot;
}

// Longest organizer-typed player name: the stamp is copied onto every
// standings row, match player, and seat the entry appears in.
export const MAX_ENROLLMENT_NAME_LENGTH = 80;

// The name an organizer types for an entry ("Add guest", "Continue as
// guest") or a Guest's badge: trimmed, present, and within the stamp's
// length — it is the player-safe stamp every player-facing row will carry.
export function requireEnrollmentName(raw: string): string {
  const displayName = presentText(raw);
  if (displayName === undefined) {
    throw userError("Enter the player's name");
  }
  if (displayName.length > MAX_ENROLLMENT_NAME_LENGTH) {
    throw userError(
      `Player name must be ${MAX_ENROLLMENT_NAME_LENGTH} characters or fewer`,
    );
  }
  return displayName;
}

// The organizer label of a registration or badge row already in hand: no
// read. Only organizer-gated readers may show the result.
export function registrationOrganizerLabel(row: {
  playerName?: string;
  organizerLabel?: string;
}): string | undefined {
  return row.organizerLabel ?? row.playerName;
}

// Whether an entry has a name play can use (CONTEXT.md "Awaiting Player
// Details"): the player-safe stamp is present. The one predicate behind the
// start and player-meeting gates, the organizer roster's readiness marker,
// and the "Continue as guest" offer, so they can never disagree. Only an
// entry enrolled by email that nobody has named yet lacks one, until the
// player next uses the app (the Claim stamps the account's name) or an
// organizer names them.
export function registrationHasUsableName<Row extends { playerName?: string }>(
  row: Row,
): row is Row & { playerName: string } {
  return row.playerName !== undefined;
}

// The entries among `registrations` that still await a usable name.
export function unnamedRegistrations<Row extends { playerName?: string }>(
  registrations: Row[],
): Row[] {
  return registrations.filter((row) => !registrationHasUsableName(row));
}

// The refusal play preparation gives while entrants await a name — the
// start and meeting gates throw it, and the organizer board shows it as the
// reason beside its blocked action.
export function playersAwaitingDetailsReason(count: number): string {
  return `${count} ${count === 1 ? "player needs" : "players need"} a name before play can start`;
}

export function nameStampIsStale(
  row: Partial<RegistrationNameStamp>,
  stamp: RegistrationNameStamp,
): boolean {
  return (
    row.playerName !== stamp.playerName ||
    row.organizerLabel !== stamp.organizerLabel ||
    row.accountRealName !== stamp.accountRealName
  );
}

// Rewrites one tournament registration's name stamps, and the player-safe
// copy on its row in its tournament's latest completed round — the row
// getLatestStandings reads. Match players and meeting seats are snapshots
// left alone: they carry the name as it stood when the round was paired or
// the meeting seated. A row whose stamps already match is skipped.
// Shared by the sign-in re-stamp, the Claim (which stamps a claimed entry
// from the account it now belongs to), and the organizer's naming of an
// entry for its event. `fields` rides along on the registration patch for
// the one caller that sets a flag beside the stamps (organizerNamed).
export async function restampRegistrationRow(
  ctx: MutationCtx,
  registration: Doc<"tournamentRegistrations">,
  stamp: RegistrationNameStamp,
  now: number,
  fields: Partial<Pick<Doc<"tournamentRegistrations">, "organizerNamed">> = {},
): Promise<void> {
  // A claimed guest keeps the event's public name, while the private
  // label follows the account. Cancellation can explicitly clear the alias.
  if (registration.organizerNamed && !Object.hasOwn(fields, "organizerNamed")) {
    stamp = nameStamp(registration.playerName, stamp.accountRealName);
  }
  if (nameStampIsStale(registration, stamp) || Object.keys(fields).length > 0) {
    await ctx.db.patch("tournamentRegistrations", registration._id, {
      ...stamp,
      ...fields,
      updatedAt: now,
    });
  }
  if (registration.entryStatus !== "confirmed") {
    return;
  }
  const standingsRow = await latestStandingsRowFor(ctx, registration._id);
  if (standingsRow && standingsRow.playerName !== stamp.playerName) {
    await ctx.db.patch("roundStandings", standingsRow._id, {
      playerName: stamp.playerName,
      updatedAt: now,
    });
  }
}
