import {
  reviewAfter,
  type Catalog,
} from "@paper-pairings/shared/decklist-coverage";
import { orderAt } from "@paper-pairings/shared/cancel-outcome";
import { onDemandStartLabel } from "@paper-pairings/shared/event-start";
import { markOwnRow } from "@paper-pairings/shared/standings";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  useConvex,
  useMutation,
  useQuery,
  useQuery_experimental as useObservation,
  usePaginatedQuery,
  type PaginatedQueryReference,
  type PaginatedQueryArgs,
  type PaginatedQueryItem,
} from "convex/react";

import { api } from "@paper-pairings/backend/convex/_generated/api";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";

import { useAuthedQueryArgs } from "./auth-readiness";
import type { PlayerTournamentEvent } from "./player-access";
import { webPreview } from "./card-preview";
import {
  CLIENT_CLOCK_RESOLUTION_MS,
  type SubscribeToWake,
} from "./client-clock";
import {
  isEnded,
  standingsAreFinal,
  useSettledQuery,
} from "./use-settled-query";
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

export function useMyCurrentMatch(
  tournamentId: Id<"tournaments"> | null,
  observation?: number,
) {
  return useQuery(
    api.tournaments.player.getMyCurrentMatch,
    useAuthedQueryArgs(tournamentId ? { tournamentId, observation } : null),
  );
}

// Every event the viewer is playing in, for the website's alerts. This is read
// on every page, so a failed read must report nothing instead of throwing and
// taking the page down.
export function useMyAlerts(observation: number) {
  const result = useObservation({
    query: api.tournaments.player.getMyAlerts,
    args: useAuthedQueryArgs({ observation }),
  });
  return result.status === "success" ? result.data : undefined;
}

export function useMyMatchHistory(tournamentId: Id<"tournaments"> | null) {
  return useQuery(
    api.tournaments.player.getMyMatchHistory,
    useTournamentQueryArgs(tournamentId),
  );
}

// The standings with the viewer's own row marked. When anyone may read them,
// every player and the event page must use the same query and arguments, so
// Convex runs it once for all of them. Never add an invite code or a clock.
// A finished event's table is read once, so a player renamed after that shows
// under the new name the next time it opens. The viewer's own place stays live,
// so losing access still shows at once.
export function useLatestStandings({
  tournament,
  publication,
}: {
  tournament: Pick<
    PlayerTournamentEvent["tournament"],
    "_id" | "publicCode" | "lifecycle"
  >;
  publication: Pick<PlayerTournamentEvent["publication"], "standingsOpen">;
}) {
  const { publicCode } = tournament;
  const args = useTournamentQueryArgs(tournament._id);
  const open = publication.standingsOpen;
  const ended = isEnded(tournament.lifecycle);
  const shared = useSettledQuery(
    api.tournaments.publicResults.getPublicStandings,
    open ? { publicCode } : "skip",
    ended,
    (answer) =>
      answer !== null &&
      standingsAreFinal(tournament.lifecycle, answer.standings),
  );
  const restricted = useSettledQuery(
    api.tournaments.player.getLatestStandings,
    open ? "skip" : args,
    ended,
    // Null is an empty table here. A refusal throws.
    (standings) => standingsAreFinal(tournament.lifecycle, standings),
  );
  const own = useQuery(api.tournaments.player.getMyStanding, args);
  // A refusal here means the event has just closed to the public. Keep
  // loading until its page reports that and the other query takes over.
  const table = open ? shared?.standings : restricted;
  return useMemo(
    () =>
      table === undefined || own === undefined
        ? undefined
        : markOwnRow(table, own),
    [table, own],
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

// `prefetched` is a first page the server already read for the first arguments.
// It stands in until their live page arrives or the arguments change, and never
// again after that.
export function useEventPages<Query extends PaginatedQueryReference>(
  query: Query,
  args: PaginatedQueryArgs<Query> | "skip",
  prefetched?: { page: PaginatedQueryItem<Query>[]; isDone: boolean },
) {
  const { results, status, loadMore } = usePaginatedQuery(query, args, {
    initialNumItems: EVENT_PAGE_SIZE,
  });
  const key = JSON.stringify(args);
  const [standIn, setStandIn] = useState(prefetched && { key, ...prefetched });
  const loading = args !== "skip" && status === "LoadingFirstPage";
  if (standIn && (standIn.key !== key || !loading)) setStandIn(undefined);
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
  if (standIn?.key === key && loading) {
    return {
      results: standIn.page,
      status: standIn.isDone
        ? ("Exhausted" as const)
        : ("LoadingMore" as const),
      loadMore: () => {},
    };
  }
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

// Null filters skip the query.
export function useMyTournaments(
  filters: PaginatedQueryArgs<
    typeof api.tournaments.registrations.listMyTournaments
  > | null = {},
) {
  return useEventPages(
    api.tournaments.registrations.listMyTournaments,
    useAuthedQueryArgs(filters),
  );
}

const previewRetryDelays = [2000, 10000, 30000];

// Only public card data crosses the wire. Drafts stay local until submitted.
export function useCardCatalog(
  enabled = true,
  load = webPreview,
): Catalog | null {
  const client = useConvex();
  const release = useQuery(api.cardCatalog.latest, enabled ? {} : "skip");
  const contentHash = release?.contentHash;
  const [index, setIndex] = useState<{
    contentHash: string;
    cards: Catalog["cards"];
  }>();
  useEffect(() => {
    if (!contentHash) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = async (attempt: number) => {
      const cards = await load(contentHash, () =>
        client.query(api.cardCatalog.preview, { contentHash }),
      );
      if (!active) return;
      if (cards) setIndex({ contentHash, cards });
      else if (attempt < previewRetryDelays.length)
        timer = setTimeout(
          () => void request(attempt + 1),
          previewRetryDelays[attempt],
        );
    };
    void request(0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, contentHash, load]);
  return useMemo(() => {
    if (!release || !index || index.contentHash !== release.contentHash)
      return null;
    const { version, delayed, updatedAt } = release;
    return { version, delayed, updatedAt, cards: index.cards };
  }, [release, index]);
}

// Deadlines fall on minute boundaries. A release's export time and its
// nine-day expiry can land between ticks. Refine the app's minute clock to
// that instant and use the result for both the saved read and the local
// preview. It never runs ahead of the real time, so it cannot close a
// submission window early. The extra timer exists only in the minute that
// contains a boundary. Pass `updatedAt` when the view already has it, so its
// first render is right without waiting for the release query.
export function useDeckClock(
  minute: number,
  {
    enabled = true,
    updatedAt,
    subscribeToWake,
  }: {
    enabled?: boolean;
    updatedAt?: number;
    subscribeToWake?: SubscribeToWake;
  } = {},
) {
  const latest = useQuery(
    api.cardCatalog.latest,
    enabled && updatedAt === undefined ? {} : "skip",
  );
  const release = updatedAt ?? latest?.updatedAt;
  const boundary =
    release === undefined
      ? undefined
      : [release, release + reviewAfter].find(
          (at) => at > minute && at < minute + CLIENT_CLOCK_RESOLUTION_MS,
        );
  // Not memoized, so each render in a boundary minute re-arms the timer. A
  // device clock can step back even after the boundary has passed.
  const subscribe = (refresh: () => void) => {
    if (boundary === undefined) return () => {};
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A clock correction or coarse clock can leave a timer early. Wait out
    // whatever remains instead of the rest of the minute.
    const arm = () => {
      clearTimeout(timer);
      const remaining = boundary - Date.now();
      if (remaining > 0) timer = setTimeout(check, remaining + 1);
    };
    // Arm first. If the boundary passes in between, refresh sees it.
    const check = () => {
      arm();
      refresh();
    };
    arm();
    const unsubscribe = subscribeToWake?.(check);
    return () => {
      clearTimeout(timer);
      unsubscribe?.();
    };
  };
  return useSyncExternalStore(
    subscribe,
    () =>
      boundary !== undefined && Date.now() >= boundary ? boundary : minute,
    () => minute,
  );
}

// The server already tracks writes to the list, policy and release. Only
// crossing a freshness boundary needs a new query key as time passes.
export function useCatalogClock(clock: number, enabled = true) {
  const release = useQuery(api.cardCatalog.latest, enabled ? {} : "skip");
  if (release === undefined) return undefined;
  if (!release || clock < release.updatedAt) return 0;
  const expires = release.updatedAt + reviewAfter;
  return clock >= expires ? expires : release.updatedAt;
}

// The catalog clock is always <= the display clock. Close locally at the
// exact deadline even while a new check is loading. Writes use server time.
function atDeadline<
  T extends { submissionOpen: boolean; deadline?: number } | null | undefined,
>(view: T, clock: number): T {
  if (
    view?.submissionOpen &&
    view.deadline !== undefined &&
    clock >= view.deadline
  )
    return { ...view, submissionOpen: false };
  return view;
}

export function useMyDecklist(
  tournamentId: Id<"tournaments"> | null,
  clock: number,
) {
  const now = useCatalogClock(clock, !!tournamentId);
  const view = useStableQuery(
    api.tournaments.decklists.getMyDecklist,
    useAuthedQueryArgs(
      tournamentId && now !== undefined ? { tournamentId, now } : null,
    ),
  );
  return atDeadline(view, clock);
}

// The same list without its cards or a legality verdict, for a screen that
// shows only whether one is in. The server leaves the deadline to this clock,
// so time passing never repeats the read.
export function useMyDecklistStatus(
  tournamentId: Id<"tournaments"> | null,
  clock: number,
) {
  return atDeadline(
    useQuery(
      api.tournaments.decklists.getMyDecklistStatus,
      useTournamentQueryArgs(tournamentId),
    ),
    clock,
  );
}

// Mount only while choosing a source. The editor watches the live deadline
// and closes the picker. Keep its pagination clock stable in the meantime.
export function usePreviousDecklists(
  destinationId: Id<"tournamentRegistrations">,
) {
  const [now] = useState(Date.now);
  const [sourceId, select] = useState<Id<"tournamentRegistrations"> | null>(
    null,
  );
  const { results, status, loadMore } = useEventPages(
    api.tournaments.decklists.listMyPreviousDecklists,
    useAuthedQueryArgs({ destinationId, now }),
  );
  const source = useQuery(
    api.tournaments.decklists.getMyPreviousDecklist,
    useAuthedQueryArgs(sourceId ? { destinationId, now, sourceId } : null),
  );
  const choices = results.map((row) => ({
    id: row.registrationId,
    label: [
      row.deckName,
      row.tournamentName,
      row.format.charAt(0).toUpperCase() + row.format.slice(1),
      onDemandStartLabel({ ...row, onDemand: row.onDemandHours }, "short") ??
        new Date(row.startDate).toLocaleString(undefined, {
          timeZone: row.timeZone,
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "numeric",
          minute: "2-digit",
          timeZoneName: "short",
        }),
    ]
      .filter(Boolean)
      .join(" · "),
  }));
  // Parallel events can share a title, format and start time. Use the
  // registration reference from the receipt to distinguish those choices.
  const counts = new Map<string, number>();
  for (const { label } of choices)
    counts.set(label, (counts.get(label) ?? 0) + 1);
  for (const choice of choices) {
    if (counts.get(choice.label) !== 1)
      choice.label += " · #" + choice.id.slice(0, 8);
  }
  const selected = choices.find((choice) => choice.id === sourceId);
  // A withdrawn entry must be chosen again if it is later reinstated.
  if (sourceId && !selected) select(null);
  return {
    choices,
    status,
    loadMore,
    select,
    selected,
    source: selected ? source : undefined,
  };
}

export function useStaffDecklist(
  registrationId: Id<"tournamentRegistrations">,
  clock: number,
) {
  const now = useCatalogClock(clock);
  const view = useStableQuery(
    api.tournaments.decklists.getDecklistForRegistration,
    now === undefined ? "skip" : { registrationId, now },
  );
  return atDeadline(view, clock);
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

export function useRegisterSelf() {
  return useMutation(api.tournaments.registrations.registerSelf);
}

export function useCancelMyRegistration() {
  return useMutation(api.tournaments.registrations.cancelMyRegistration);
}

// The viewer's latest entry order on a paid event. `now` is the app's
// client clock (useClientClock, rounded up: the cancel outcome reads as a
// promise). It picks the outcome here and never reaches the server, so a tick
// repeats no read. Pass a null tournament id on a free event to skip it.
export function useMyEntryOrder(
  tournamentId: Id<"tournaments"> | null,
  now: number,
) {
  const order = useQuery(
    api.payments.queries.getMyEntryOrder,
    useTournamentQueryArgs(tournamentId),
  );
  return useMemo(() => order && orderAt(order, now), [order, now]);
}

export function useMyBadgeOrder(
  conventionId: Id<"conventions"> | null,
  now: number,
) {
  const order = useQuery(
    api.payments.queries.getMyBadgeOrder,
    useAuthedQueryArgs(conventionId ? { conventionId } : null),
  );
  return useMemo(() => order && orderAt(order, now), [order, now]);
}

// A payment order as either hook returns it, with the outcome for its clock.
export type EntryOrder = NonNullable<ReturnType<typeof useMyEntryOrder>>;

// What a player pays for an entry fee, fees included. Public fee policy, so
// no auth gate. Pass null on a free event to skip it.
export function useFeePreview(entryFeeCents: number | null) {
  return useQuery(
    api.payments.queries.getFeePreview,
    entryFeeCents ? { entryFeeCents } : "skip",
  );
}
