import { ConvexError } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import { env, type QueryCtx } from "../_generated/server";
import { currentUserOrNull, getActiveMembership } from "./access";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./batching";
import { storedOutcomeForPlayer } from "./matchResults";
import {
  participantForUser,
  publicIdentityForRegistration,
} from "./participants";
import { latestCompletedRound } from "./phases";
import { releasedRound } from "./publicResults";
import { parseUserPublicCode } from "./publicCodes";
import { resultsAudience } from "./publication";
import { registrationForParticipant } from "./registrations";
import {
  playerSeatHistory,
  isPairingsVisibleToPlayers,
  isPubliclyViewable,
} from "./tournaments";

// The web UI currently asks for 10 results at a time, but pagination arguments
// are public API input and cannot be trusted to preserve that bound. Keep result
// enrichment (tournament, phases, rounds, and standings reads) comfortably
// below transaction limits even when a caller requests an enormous page.
export const MAX_PROFILE_RESULTS_PAGE_SIZE = 50;

// getPublicPlayerResults tops up hidden rows server-side: it keeps walking the
// registrations index past rows the viewer can't see until the page is full.
// This caps how many raw index rows one request may examine, because every raw
// row costs a tournament read (plus membership/registration checks for
// non-public events) and a viewer-hidden stretch can be arbitrarily long.
// Hitting the cap with nothing visible returns an empty page with
// isDone: false and a cursor advanced past every examined row, so each retry
// makes budget-sized progress instead of dead-ending. Worst case per request:
// up to 4 indexed reads per raw row plus full enrichment for at most
// MAX_PROFILE_RESULTS_PAGE_SIZE visible rows — comfortably inside Convex's
// 16k-document query read limit.
export const PROFILE_RESULTS_RAW_READ_BUDGET = 300;

// getPublicPlayerResults pages with an explicit index position instead of
// ctx.db's .paginate() cursor: Convex allows only one .paginate() call per
// query, so a server-side top-up loop has to seek the index itself. The
// position is the (tournamentStartDate, _creationTime) of the last raw row
// examined — _creationTime is the index's implicit final column and unique
// within a table, so the pair totally orders one user's confirmed rows.
//
// The position ships to clients ENCRYPTED. The last examined row is often one
// the viewer is not allowed to see (a private tournament, mid-scan through a
// hidden stretch), and a plaintext cursor would hand any profile viewer that
// concealed row's exact start date and creation time — metadata that can
// place the player at a specific private event. Native paginate cursors get
// the equivalent protection from the Convex backend itself (they are
// keybroker-encrypted server-side), so an explicit cursor has to supply it
// here: AES-256-GCM over the JSON payload, with a NONCE DERIVED from the
// plaintext by HMAC (SIV-style) rather than drawn from randomness, because
// Convex queries must be deterministic — the same position always produces
// the same cursor bytes, and reactive re-runs return identical results. The
// determinism trade-off is standard for SIV: equal positions yield equal
// cursors, revealing only repetition, never contents. GCM's auth tag doubles
// as the integrity check, so tampered bytes fail decryption and fall into the
// InvalidCursor handshake below.
export type ProfileResultsCursorPosition = {
  startDate: number;
  creationTime: number;
};

const PROFILE_RESULTS_CURSOR_PREFIX = "profileResults.v2.";
const PROFILE_RESULTS_CURSOR_NONCE_BYTES = 12;

// Key material comes from the deployment's Convex environment
// (`npx convex env set PROFILE_RESULTS_CURSOR_KEY <random secret>`); set it in
// production. Rotating it invalidates outstanding cursors, which clients
// recover from via the InvalidCursor reset — no worse than a session ending.
// Without the env var, keys derive from a constant baked into the deployed
// source: still opaque to app clients (they can never read deployed function
// source), but not a real secret for anyone with repo access, so it is a
// dev/test fallback only, not security for production data.
const PROFILE_RESULTS_CURSOR_DEV_FALLBACK_SECRET =
  "dev-only-fallback--set-PROFILE_RESULTS_CURSOR_KEY-in-production";

type ProfileResultsCursorKeys = {
  encryptionKey: CryptoKey;
  nonceKey: CryptoKey;
};

// CryptoKey derivation is pure (secret in, keys out), so the per-secret cache
// is just memoization; module state may or may not survive between executions
// and correctness never depends on it.
const cursorKeyCache = new Map<string, Promise<ProfileResultsCursorKeys>>();

function profileResultsCursorKeys(): Promise<ProfileResultsCursorKeys> {
  const secret =
    env.PROFILE_RESULTS_CURSOR_KEY ||
    PROFILE_RESULTS_CURSOR_DEV_FALLBACK_SECRET;
  let keys = cursorKeyCache.get(secret);
  if (keys === undefined) {
    keys = deriveProfileResultsCursorKeys(secret);
    cursorKeyCache.set(secret, keys);
  }
  return keys;
}

async function deriveProfileResultsCursorKeys(
  secret: string,
): Promise<ProfileResultsCursorKeys> {
  const encoder = new TextEncoder();
  // Domain-separated SHA-256 stretches one secret into two independent
  // 256-bit keys: one for AES-GCM, one for the HMAC that derives nonces.
  const encryptionKeyBytes = await crypto.subtle.digest(
    { name: "SHA-256" },
    encoder.encode(`${secret}|profileResultsCursor.encrypt`),
  );
  const nonceKeyBytes = await crypto.subtle.digest(
    { name: "SHA-256" },
    encoder.encode(`${secret}|profileResultsCursor.nonce`),
  );
  const [encryptionKey, nonceKey] = await Promise.all([
    crypto.subtle.importKey(
      "raw",
      encryptionKeyBytes,
      { name: "AES-GCM" },
      false,
      ["encrypt", "decrypt"],
    ),
    crypto.subtle.importKey(
      "raw",
      nonceKeyBytes,
      { name: "HMAC", hash: { name: "SHA-256" } },
      false,
      ["sign"],
    ),
  ]);
  return { encryptionKey, nonceKey };
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

// Throws on non-base64url input; callers treat any throw as a bad cursor.
function fromBase64Url(encoded: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9_-]*$/.test(encoded)) {
    throw new Error("not base64url");
  }
  const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

export async function encodeProfileResultsCursor(
  position: ProfileResultsCursorPosition,
): Promise<string> {
  const { encryptionKey, nonceKey } = await profileResultsCursorKeys();
  const plaintext = new TextEncoder().encode(
    JSON.stringify([position.startDate, position.creationTime]),
  );
  const nonce = new Uint8Array(
    await crypto.subtle.sign({ name: "HMAC" }, nonceKey, plaintext),
  ).subarray(0, PROFILE_RESULTS_CURSOR_NONCE_BYTES);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce },
      encryptionKey,
      plaintext,
    ),
  );
  const packed = new Uint8Array(nonce.length + ciphertext.length);
  packed.set(nonce, 0);
  packed.set(ciphertext, nonce.length);
  return PROFILE_RESULTS_CURSOR_PREFIX + toBase64Url(packed);
}

// Bad cursors — hand-edited, tampered, minted under a rotated key, or a stale
// tab holding one from before this format existed — throw the InvalidCursor
// handshake that convex/react's usePaginatedQuery recognizes (by ConvexError
// data shape and by message substring) and answers by resetting pagination
// from the first page, the same recovery a corrupt native paginate cursor
// gets. GCM authentication makes the check exhaustive: only cursors this
// deployment minted decrypt at all.
export async function decodeProfileResultsCursor(
  cursor: string,
): Promise<ProfileResultsCursorPosition> {
  if (cursor.startsWith(PROFILE_RESULTS_CURSOR_PREFIX)) {
    try {
      const packed = fromBase64Url(
        cursor.slice(PROFILE_RESULTS_CURSOR_PREFIX.length),
      );
      const nonce = packed.subarray(0, PROFILE_RESULTS_CURSOR_NONCE_BYTES);
      const ciphertext = packed.subarray(PROFILE_RESULTS_CURSOR_NONCE_BYTES);
      const { encryptionKey } = await profileResultsCursorKeys();
      const plaintext = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: nonce },
        encryptionKey,
        ciphertext,
      );
      const parsed: unknown = JSON.parse(new TextDecoder().decode(plaintext));
      if (
        Array.isArray(parsed) &&
        parsed.length === 2 &&
        typeof parsed[0] === "number" &&
        Number.isFinite(parsed[0]) &&
        typeof parsed[1] === "number" &&
        Number.isFinite(parsed[1])
      ) {
        return { startDate: parsed[0], creationTime: parsed[1] };
      }
    } catch {
      // Fall through to the InvalidCursor throw below.
    }
  }
  throw new ConvexError({
    isConvexSystemError: true,
    paginationError: "InvalidCursor",
    message: "InvalidCursor: malformed player results cursor",
  });
}

// Raw index rows strictly after `position` in profile-history order
// (tournamentStartDate desc, then _creationTime desc). A composite-key seek
// needs up to two ranges: the remainder of the cursor row's start date, then
// strictly older start dates. Returning fewer than `limit` rows means the
// index has no rows past the ones returned.
export async function takeConfirmedRegistrationsAfter(
  ctx: QueryCtx,
  participantId: Id<"participants">,
  position: ProfileResultsCursorPosition | null,
  limit: number,
) {
  if (position === null) {
    return await ctx.db
      .query("tournamentRegistrations")
      .withIndex(
        "by_participantId_and_entryStatus_and_tournamentStartDate",
        (q) =>
          q.eq("participantId", participantId).eq("entryStatus", "confirmed"),
      )
      .order("desc")
      .take(limit);
  }
  const sameStartDate = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_participantId_and_entryStatus_and_tournamentStartDate",
      (q) =>
        q
          .eq("participantId", participantId)
          .eq("entryStatus", "confirmed")
          .eq("tournamentStartDate", position.startDate)
          .lt("_creationTime", position.creationTime),
    )
    .order("desc")
    .take(limit);
  if (sameStartDate.length >= limit) {
    return sameStartDate;
  }
  const olderStartDates = await ctx.db
    .query("tournamentRegistrations")
    .withIndex(
      "by_participantId_and_entryStatus_and_tournamentStartDate",
      (q) =>
        q
          .eq("participantId", participantId)
          .eq("entryStatus", "confirmed")
          .lt("tournamentStartDate", position.startDate),
    )
    .order("desc")
    .take(limit - sameStartDate.length);
  return [...sameStartDate, ...olderStartDates];
}

// Every public profile query authorizes through this single gate so
// enforcement never depends on what the client already fetched. Returns null
// for unknown/malformed codes and for private profiles viewed by anyone but
// their owner — the two cases are deliberately indistinguishable to callers.
export async function resolvePublicPlayer(
  ctx: QueryCtx,
  rawPublicCode: string,
) {
  const publicCode = parseUserPublicCode(rawPublicCode);
  if (publicCode === null) {
    return null;
  }

  const user = await ctx.db
    .query("users")
    .withIndex("by_publicCode", (q) => q.eq("publicCode", publicCode))
    .unique();
  if (!user) {
    return null;
  }

  const viewer = await currentUserOrNull(ctx);
  const isOwner = viewer?._id === user._id;
  // A missing visibility (legacy/test rows) is treated as public; only an
  // explicit "private" hides the profile. Owners always resolve their own
  // profile so they can preview what they've hidden.
  if (user.profileVisibility === "private" && !isOwner) {
    return null;
  }

  return { user, viewer, isOwner };
}

export function canViewHistory({
  user,
  isOwner,
}: {
  user: Doc<"users">;
  isOwner: boolean;
}) {
  return isOwner || user.historyVisibility !== "private";
}

// Share identity and membership lookups across every batch on one page.
// The public/default path doesn't need either. Cache in-flight promises so
// concurrent gates share the first read too.
export function profileReader(viewer: Doc<"users"> | null) {
  return {
    viewer,
    participant: undefined as ReturnType<typeof participantForUser> | undefined,
    membershipCache: new Map<Id<"organizations">, Promise<boolean>>(),
  };
}

// Profiles must not distribute unlisted codes. Private and unlisted events
// require the viewer's own confirmed seat or an active org membership.
// Only the seat grants registered-only results.
async function profileAudience(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  reader: ReturnType<typeof profileReader>,
) {
  const { viewer, membershipCache } = reader;
  const listed =
    tournament.visibility === "public" && isPubliclyViewable(tournament);
  const audience = resultsAudience(tournament, false);
  if (listed && audience.pairings && audience.standings) return audience;
  if (viewer) {
    reader.participant ??= participantForUser(ctx, viewer._id);
    const participant = await reader.participant;
    if (
      participant &&
      (await registrationForParticipant(ctx, tournament._id, participant._id))
        ?.entryStatus === "confirmed"
    ) {
      return resultsAudience(tournament, true);
    }
  }
  if (!audience.pairings && !audience.standings) return null;
  if (listed) return audience;
  if (!viewer || tournament.suspended) return null;

  let isMember = membershipCache.get(tournament.organizationId);
  if (isMember === undefined) {
    isMember = getActiveMembership(
      ctx,
      tournament.organizationId,
      viewer._id,
    ).then((membership) => membership !== null);
    membershipCache.set(tournament.organizationId, isMember);
  }
  return (await isMember) ? audience : null;
}

// A registration contributes to a profile's history only when its tournament
// finished, is a real event, the player had a confirmed entry (dropped,
// eliminated, and disqualified players are still public record), and the
// viewer could open the tournament page themselves.
export async function qualifyingCompletedTournament(
  ctx: QueryCtx,
  registration: Doc<"tournamentRegistrations">,
  reader: ReturnType<typeof profileReader>,
) {
  if (registration.entryStatus !== "confirmed") {
    return null;
  }
  const tournament = await ctx.db.get("tournaments", registration.tournamentId);
  if (
    !tournament ||
    tournament.format === "registration only" ||
    tournament.lifecycle !== "completed" ||
    tournament.isTestEvent
  ) {
    return null;
  }
  const audience = await profileAudience(ctx, tournament, reader);
  return audience && { tournament, audience };
}

// Profiles share the release boundary but read only the subject's row. With
// staff review the status is the one they had at approval, so a held final
// can't show who won. Otherwise the caller reads it from the registration.
// A DQ keeps its record without a place. A held final can leave an
// earlier round visible, which must not be labelled as final.
export async function profileStanding(
  ctx: QueryCtx,
  tournament: Doc<"tournaments">,
  registrationId: Id<"tournamentRegistrations">,
) {
  const latestCompleted = tournament.reviewStandings
    ? (await releasedRound(ctx, tournament))?.round
    : await latestCompletedRound(ctx, tournament._id);
  if (!latestCompleted) {
    return null;
  }
  const standing = await ctx.db
    .query("roundStandings")
    .withIndex("by_tournamentRoundId_and_playerId", (q) =>
      q
        .eq("tournamentRoundId", latestCompleted._id)
        .eq("playerId", registrationId),
    )
    .unique();
  if (tournament.reviewStandings) {
    const row = standing?.released;
    if (!row) return null;
    return {
      provisionalRound: latestCompleted.standingsRelease?.final
        ? undefined
        : latestCompleted.roundNumber,
      registrationStatus: row.registrationStatus,
      rank: row.registrationStatus === "disqualified" ? null : row.rank,
      matchPoints: row.matchPoints,
      matchWins: row.matchWins,
      matchLosses: row.matchLosses,
      matchDraws: row.matchDraws,
    };
  }
  if (!standing) {
    return null;
  }
  return {
    rank: standing.disqualified ? null : standing.rank,
    matchPoints: standing.matchPoints,
    matchWins: standing.matchWins,
    matchLosses: standing.matchLosses,
    matchDraws: standing.matchDraws,
  };
}

// One player's per-round results for a tournament, restricted to rounds whose
// pairings were published. Shared by the player's own history view and the
// public profile so the two surfaces cannot drift.
export async function matchLogForRegistration(
  ctx: QueryCtx,
  tournamentId: Id<"tournaments">,
  registrationId: Id<"tournamentRegistrations">,
) {
  const playerRows = await playerSeatHistory(ctx, tournamentId, registrationId);

  const historyRows = await mapAsyncInBatches(
    playerRows,
    DATABASE_IO_BATCH_SIZE,
    async ({ playerRow, match }) => {
      const round = await ctx.db.get(
        "tournamentRounds",
        match.tournamentRoundId,
      );
      if (!round || !isPairingsVisibleToPlayers(round)) {
        return null;
      }

      // Opponent names read through the participant identity (not the
      // denormalized playerName) so an account without a name never leaks its
      // email here; a guest shows their organizer-provided display name.
      const opponentName = playerRow.opponentPlayerId
        ? (await publicIdentityForRegistration(ctx, playerRow.opponentPlayerId))
            .name
        : null;

      return {
        roundNumber: round.roundNumber,
        roundName: round.roundName,
        opponentName,
        isBye: playerRow.isBye,
        myGameWins: playerRow.gameWins ?? null,
        myGameLosses: playerRow.gameLosses ?? null,
        myGameDraws: playerRow.gameDraws ?? null,
        resultKind: match.currentResultKind ?? null,
        result: await matchResultForRow(ctx, match, playerRow.playerId),
      };
    },
  );
  const history: Array<
    NonNullable<(typeof historyRows)[number]> & { missedRound?: true }
  > = historyRows.filter((row): row is NonNullable<typeof row> => row !== null);

  const registration = await ctx.db.get(
    "tournamentRegistrations",
    registrationId,
  );
  if (registration?.tournamentId === tournamentId && registration.lateEntry) {
    for (const roundId of registration.lateEntry.roundIds) {
      const round = await ctx.db.get("tournamentRounds", roundId);
      if (!round || !isPairingsVisibleToPlayers(round)) continue;
      history.push({
        roundNumber: round.roundNumber,
        roundName: round.roundName,
        opponentName: null,
        isBye: false,
        missedRound: true,
        myGameWins: 0,
        myGameLosses: registration.lateEntry.gameLossesPerRound,
        myGameDraws: 0,
        resultKind: null,
        result: "loss",
      });
    }
  }
  // Round numbers are global across phases, so this orders the whole
  // tournament's history.
  history.sort((left, right) => left.roundNumber - right.roundNumber);
  return history;
}

// A history row's result label: pending until the match completes, then the
// player's stored outcome — the same revision line the Player View's match
// card reads, so the two surfaces cannot disagree about an awarded result or
// a double loss. One revision read per completed row, bounded by
// MAX_MATCHES_PER_PLAYER like the loop's other per-row lookups. A completed
// match without a revision is structurally unreachable (the result writer
// completes the match and sets the pointer in one operation), so the
// fallback is only honest typing.
async function matchResultForRow(
  ctx: QueryCtx,
  match: Doc<"tournamentMatches">,
  registrationId: Id<"tournamentRegistrations">,
) {
  if (match.matchStatus !== "completed") {
    return "pending" as const;
  }
  return (
    (await storedOutcomeForPlayer(ctx, match, registrationId)) ??
    ("pending" as const)
  );
}
