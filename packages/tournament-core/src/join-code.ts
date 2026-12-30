import { useQuery } from "convex/react";

import { api } from "@paper-pairings/backend/convex/_generated/api";

import { useViewerAuthGate } from "./auth-readiness";
import type { AppAuthSnapshot, ViewerAuthGate } from "./auth-readiness";

// Why a code or link has nothing to show yet, or at all.
export type Unopened =
  | { state: "loading" }
  // Unknown, malformed, revoked, hidden, and pre-publication codes alike:
  // the server answers each one the same way, so the screen can't say which.
  | { state: "notFound" }
  // A provider user Convex could not verify, and the code opened nothing for
  // them: a private event they hold a row in resolves only for a verified
  // identity, so the null is not yet known to be a bad code. The screen
  // offers the gate's recovery (restart the handshake, or sign out).
  | { state: "unverified" }
  // A signed-out viewer, and the code opened nothing. A private event's
  // public code resolves only for viewers it admits, so the code is not
  // known to be wrong: the screen offers sign-in, after which the code may
  // open the event.
  | { state: "signInToView" };

export type JoinCodeResolution =
  | Unopened
  // The event the code opens, plus the invite code when it was one, which
  // the event lookup and registerSelf both need on a private event.
  | { state: "resolved"; publicCode: string; inviteCode?: string }
  // A series (CONTEXT.md "Series"), whose page lists its sessions.
  | { state: "series"; seriesCode: string; inviteCode?: string };

// Resolves the code from a /join/<code> link (CONTEXT.md "Join QR") through
// resolveJoinCode. A public code for a private event resolves only for
// viewers who could open its page, so, as in usePlayerTournamentAccess, a
// null answer waits on the viewer auth gate before it may read as not found:
// through the provider's own loading, Convex's token validation and its
// grace period, and — once the gate gives up on the identity — as
// `unverified` rather than a wrong code. For a signed-out viewer it reads as
// `signInToView`, since signing in may open it. A code that resolves does so for
// anyone: it waits only for the provider to finish loading, never on
// Convex's verdict.
export function useJoinCode(
  code: string,
  appAuth: AppAuthSnapshot,
): JoinCodeResolution {
  const gate = useViewerAuthGate(appAuth);
  const resolved = useQuery(api.tournaments.invites.resolveJoinCode, {
    code,
  });
  if (appAuth.loading || !resolved) return unopened(resolved, gate);
  return "seriesCode" in resolved
    ? { state: "series", ...resolved }
    : { state: "resolved", ...resolved };
}

// What a missing answer (undefined while it loads) means for this viewer.
export function unopened(answer: unknown, gate: ViewerAuthGate): Unopened {
  if (answer !== null || gate === "pending") return { state: "loading" };
  switch (gate) {
    case "unverified":
      return { state: "unverified" };
    case "signedOut":
      return { state: "signInToView" };
    default:
      return { state: "notFound" };
  }
}
