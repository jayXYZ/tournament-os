import { ConvexHttpClient } from "convex/browser";
import { useConvex } from "convex/react";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import { ConvexError } from "convex/values";
import { useEffect, useRef } from "react";

import { api } from "@paper-pairings/backend/convex/_generated/api";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";

import { usePlayerToken } from "./convex-clerk-auth";
import { playerFetch } from "./player-fetch";
import { reportAction } from "./player-view";

type Seat = {
  tournamentId: Id<"tournaments">;
  registrationId: Id<"tournamentRegistrations">;
};

const player = api.tournaments.player;
const decks = api.tournaments.decklists;

// Realtime mutations can queue while disconnected and replay on reconnect.
// These decisions are only valid now. Use one authenticated HTTP client per
// attempt and a fresh server read (including on retry after a lost response).
// The mutation still checks the precondition in its own transaction.
function usePlayerWrite(timeoutMs = 20_000) {
  const convex = useConvex();
  const token = usePlayerToken();
  const busy = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return async <Result>(
    prepare: (client: ConvexHttpClient) => Promise<() => Promise<Result>>,
  ) => {
    const observed = convex.connectionState().connectionCount;
    if (busy.current) throw new Error("Already submitting.");
    busy.current = true;
    const controller = new AbortController();
    // Clerk token retrieval has no abort signal. Race every stage against
    // one deadline so a late token can never resume a timed-out attempt.
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timeout = setTimeout(() => {
        reject(
          new Error(
            "Request timed out. Check the latest event before retrying.",
          ),
        );
        controller.abort();
      }, timeoutMs);
    });
    try {
      if (!mounted.current || !convex.connectionState().isWebSocketConnected) {
        throw new Error(
          "Reconnect and review the latest event before trying again.",
        );
      }
      const auth = await Promise.race([token().catch(() => null), expired]);
      if (!auth) throw new Error("Sign in again before submitting.");
      if (!mounted.current)
        throw new Error(
          "Event disconnected. Review the latest state and try again.",
        );
      const client = new ConvexHttpClient(convex.url, {
        auth,
        logger: false,
        fetch: (url, options) =>
          playerFetch(url, { ...options, signal: controller.signal }),
      });
      const send = await Promise.race([
        prepare(client).catch((error: unknown) => {
          if (error instanceof ConvexError) throw error;
          throw new Error(
            "Could not refresh the event. Check your connection and try again.",
          );
        }),
        expired,
      ]);
      if (
        !mounted.current ||
        controller.signal.aborted ||
        convex.connectionState().connectionCount !== observed ||
        !convex.connectionState().isWebSocketConnected
      ) {
        throw new Error(
          "Event disconnected. Review the latest state and try again.",
        );
      }
      try {
        return await Promise.race([send(), expired]);
      } catch (error) {
        if (error instanceof ConvexError) throw error;
        throw new Error(
          "Could not confirm the change. Check the latest event before retrying.",
        );
      }
    } finally {
      clearTimeout(timeout);
      busy.current = false;
    }
  };
}

export function useReportResult({ tournamentId, registrationId }: Seat) {
  const write = usePlayerWrite();
  return (args: FunctionArgs<typeof player.reportMyMatchResult>) =>
    write(async (client) => {
      const view = await client.query(player.getMyCurrentMatch, {
        tournamentId,
      });
      if (
        view.myRegistrationId !== registrationId ||
        reportAction(view)?.matchId !== args.matchId
      ) {
        throw new ConvexError("Your match changed. Check the latest result.");
      }
      return () =>
        client.mutation(player.reportMyMatchResult, args, { skipQueue: true });
    });
}

export function useDropSelf() {
  const write = usePlayerWrite();
  return (args: FunctionArgs<typeof player.dropSelf>) =>
    write(async (client) => {
      const view = await client.query(player.getMyCurrentMatch, {
        tournamentId: args.tournamentId,
      });
      if (view.dropToken !== args.expectedDropToken) {
        throw new ConvexError(
          "Your event changed. Review your current status before dropping.",
        );
      }
      return () => client.mutation(player.dropSelf, args, { skipQueue: true });
    });
}

export function useSubmitMyDecklist(registrationId: Seat["registrationId"]) {
  const write = usePlayerWrite();
  return (args: FunctionArgs<typeof decks.submitMyDecklist>) =>
    write(async (client) => {
      const saved = await client.query(decks.getMyDecklist, {
        tournamentId: args.tournamentId,
        now: Date.now(),
      });
      if (
        saved?.registrationId !== registrationId ||
        saved.revision !== args.expectedRevision
      ) {
        throw new ConvexError(
          "Decklist changed. Review the latest saved version.",
        );
      }
      if (!saved.submissionOpen)
        throw new ConvexError("Decklist submission is closed.");
      return () =>
        client.mutation(decks.submitMyDecklist, args, { skipQueue: true });
    });
}

async function requireViewer(client: ConvexHttpClient, subject: string | null) {
  if (
    !subject ||
    (await client.query(api.users.viewerSubject, { observation: 0 })) !==
      subject
  )
    throw new ConvexError(
      "Your session changed. Check your account and try again.",
    );
  return subject;
}

// Never queue a payment for reconnect. The request can outlive the screen
// while the token and viewer are being checked, so recheck focus at send.
export function useLiveEntryCheckout(subject: string | null) {
  const write = usePlayerWrite();
  const checkout = api.payments.checkout.createEntryCheckout;
  return (
    args: Omit<FunctionArgs<typeof checkout>, "returnTo" | "expectedSubject">,
    active: () => boolean,
  ) =>
    write(async (client) => {
      const expectedSubject = await requireViewer(client, subject);
      return () => {
        if (!active()) throw new Error("Checkout closed.");
        return client.action(checkout, {
          ...args,
          returnTo: "app",
          expectedSubject,
        });
      };
    });
}

// Negative keys keep one-shot observations separate from the native root's
// positive reconnect counter. The HTTP response alone does not advance the
// socket, so wait for the active subscriptions before unlocking the form.
let afterWrite = 0;

// An observation is bound to the writer's account, grant, private token,
// game and revision in the mutation itself. The controller waits for the
// corresponding subscription acknowledgement. Extra viewer queries on
// either side would add two serial round trips to each life change.
export function useBroadcastObservation() {
  const write = usePlayerWrite(7_500);
  const observe = api.tournaments.broadcast.observe;
  return (args: FunctionArgs<typeof observe>, active: () => boolean) =>
    write(async (client) => () => {
      if (!active()) throw new Error("Control closed.");
      return client.mutation(observe, args, { skipQueue: true });
    });
}

// Native consent and preference changes must not join the realtime client's
// retry queue. Check the token belongs to the viewer who opened this form.
export function useLivePlayerWrite(subject: string | null, timeoutMs?: number) {
  const write = usePlayerWrite(timeoutMs);
  const convex = useConvex();
  return <M extends FunctionReference<"mutation">>(
    mutation: M,
    args: FunctionArgs<M>,
    active?: () => boolean,
  ): Promise<FunctionReturnType<M>> =>
    write(async (client) => {
      await requireViewer(client, subject);
      return async () => {
        // A live control can close or be replaced during the viewer check.
        if (active && !active()) throw new Error("Control closed.");
        const result = await client.mutation(mutation, args, {
          skipQueue: true,
        });
        const viewer = await convex.query(api.users.viewerSubject, {
          observation: --afterWrite,
        });
        if (viewer !== subject)
          throw new ConvexError(
            "Your session changed. Check your account before retrying.",
          );
        return result;
      };
    });
}

export type LivePlayerWrite = ReturnType<typeof useLivePlayerWrite>;
