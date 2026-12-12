import { useEffect, useState } from "react";
import {
  useMutation,
  useQuery,
  usePaginatedQuery,
  type PaginatedQueryReference,
  type PaginatedQueryArgs,
} from "convex/react";

import { api } from "@paper-pairings/backend/convex/_generated/api";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";

import { useAuthedQueryArgs } from "./auth-readiness";
import { useStableQuery } from "./use-stable-query";

// Each app provides its own ConvexProviderWithAuth; these hooks only assume a
// Convex client is in context. Pass `null` while the tournament id is unknown
// (e.g. before the route param resolves) to skip the subscription.
//
// Every query here that resolves the viewer server-side (all but
// useFeePreview) routes through useAuthedQueryArgs (see auth-readiness.ts):
// they stay skipped — `undefined`, the loading state — until Convex has
// validated the token, and never run unauthenticated to return a false
// "not registered" / "no data".

function useTournamentQueryArgs(tournamentId: Id<"tournaments"> | null) {
  return useAuthedQueryArgs(tournamentId ? { tournamentId } : null);
}

export function useMyCurrentMatch(tournamentId: Id<"tournaments"> | null) {
  return useQuery(
    api.tournaments.player.getMyCurrentMatch,
    useTournamentQueryArgs(tournamentId),
  );
}

export function useMyMatchHistory(tournamentId: Id<"tournaments"> | null) {
  return useQuery(
    api.tournaments.player.getMyMatchHistory,
    useTournamentQueryArgs(tournamentId),
  );
}

export function useLatestStandings(tournamentId: Id<"tournaments"> | null) {
  return useQuery(
    api.tournaments.player.getLatestStandings,
    useTournamentQueryArgs(tournamentId),
  );
}

// A `null` result always means the server really found no registration row —
// during the token-lag window callers see `undefined` (loading) instead, so
// no page can misread the window as "not registered".
export function useMyRegistration(tournamentId: Id<"tournaments"> | null) {
  return useQuery(
    api.tournaments.registrations.getMyRegistration,
    useTournamentQueryArgs(tournamentId),
  );
}

// A substring, multi-format, or joined filter may miss an entire page.
// Look ahead through sparse windows, but bound automatic subscriptions
// even for a search that never matches. The cursor remains available.
const EVENT_PAGE_SIZE = 25;
const EMPTY_PAGE_LOOKAHEAD = 5;

export function useEventPages<Query extends PaginatedQueryReference>(
  query: Query,
  args: PaginatedQueryArgs<Query> | "skip",
) {
  const { results, status, loadMore } = usePaginatedQuery(query, args, {
    initialNumItems: EVENT_PAGE_SIZE,
  });
  const key = JSON.stringify(args);
  const [lookahead, setLookahead] = useState({
    key,
    before: 0,
    remaining: EMPTY_PAGE_LOOKAHEAD,
  });
  if (lookahead.key !== key) {
    setLookahead({ key, before: 0, remaining: EMPTY_PAGE_LOOKAHEAD });
  }
  // Convex concatenates windows. After an explicit click, look past
  // empty windows even when earlier pages already had matches.
  const seeking =
    results.length === lookahead.before &&
    status === "CanLoadMore" &&
    lookahead.remaining > 0;
  useEffect(() => {
    if (seeking) {
      setLookahead((current) => ({
        ...current,
        remaining: current.remaining - 1,
      }));
      loadMore(EVENT_PAGE_SIZE);
    }
  }, [key, seeking, loadMore]);
  return {
    results,
    status:
      seeking || status === "LoadingMore"
        ? results.length === 0
          ? ("LoadingFirstPage" as const)
          : ("LoadingMore" as const)
        : status,
    loadMore: () => {
      setLookahead({
        key,
        before: results.length,
        remaining: EMPTY_PAGE_LOOKAHEAD,
      });
      loadMore(EVENT_PAGE_SIZE);
    },
  };
}

export function useMyTournaments(
  filters: PaginatedQueryArgs<
    typeof api.tournaments.registrations.listMyTournaments
  > = {},
) {
  return useEventPages(
    api.tournaments.registrations.listMyTournaments,
    useAuthedQueryArgs(filters),
  );
}

export function useMyDecklist(
  tournamentId: Id<"tournaments"> | null,
  now: number,
) {
  return useStableQuery(
    api.tournaments.decklists.getMyDecklist,
    useAuthedQueryArgs(tournamentId ? { tournamentId, now } : null),
  );
}

// Like useMyRegistration, a `null` badge means the server found no badge row.
export function useMyBadge(conventionId: Id<"conventions"> | null) {
  return useQuery(
    api.conventions.registrations.getMyBadge,
    useAuthedQueryArgs(conventionId ? { conventionId } : null),
  );
}

// An unauthenticated read answers `repeatDropFeesKept: false`, which would
// hide the repeat-refund warning from a player it applies to, so these wait
// for auth like the rest.
export function useMyRefundFlag(tournamentId: Id<"tournaments"> | null) {
  return useQuery(
    api.payments.queries.getMyRefundFlag,
    useTournamentQueryArgs(tournamentId),
  );
}

export function useMyBadgeRefundFlag(conventionId: Id<"conventions"> | null) {
  return useQuery(
    api.payments.queries.getMyBadgeRefundFlag,
    useAuthedQueryArgs(conventionId ? { conventionId } : null),
  );
}

export function useReportResult() {
  return useMutation(api.tournaments.player.reportMyMatchResult);
}

export function useDropSelf() {
  return useMutation(api.tournaments.player.dropSelf);
}

export function useRegisterSelf() {
  return useMutation(api.tournaments.registrations.registerSelf);
}

export function useCancelMyRegistration() {
  return useMutation(api.tournaments.registrations.cancelMyRegistration);
}

// The viewer's latest entry order on a paid event. `now` is the app's
// client clock (useClientClock, rounded up: the cancel outcome reads as a
// promise), and the result is held across its ticks. Pass a null
// tournament id on a free event to skip it.
export function useMyEntryOrder(
  tournamentId: Id<"tournaments"> | null,
  now: number,
) {
  return useStableQuery(
    api.payments.queries.getMyEntryOrder,
    useAuthedQueryArgs(tournamentId ? { tournamentId, now } : null),
  );
}

// What a player pays for an entry fee, fees included. Public fee policy, so
// no auth gate. Pass null on a free event to skip it.
export function useFeePreview(entryFeeCents: number | null) {
  return useQuery(
    api.payments.queries.getFeePreview,
    entryFeeCents ? { entryFeeCents } : "skip",
  );
}
