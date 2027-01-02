import { ConvexHttpClient } from "convex/browser";
import { useConvex } from "convex/react";
import type {
  FunctionArgs,
  FunctionReference,
  FunctionReturnType,
} from "convex/server";
import { ConvexError } from "convex/values";
import { useCallback, useEffect, useRef } from "react";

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
// attempt. The mutation checks its precondition in its own transaction.
// Most writes also read the server first, including on retry after a lost
// response.
function usePlayerWrite() {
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

  return useCallback(
    async <Result>(
      prepare: (
        client: ConvexHttpClient,
        auth: string,
      ) => Promise<() => Promise<Result>>,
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
        }, 20_000);
      });
      try {
        if (
          !mounted.current ||
          !convex.connectionState().isWebSocketConnected
        ) {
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
          prepare(client, auth).catch((error: unknown) => {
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
    },
    [convex, token],
  );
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

// No read first. The mutation checks the seat, revision and deadline in one
// transaction, so a retry after a lost response cannot overwrite a newer list.
export function useSubmitMyDecklist(registrationId: Seat["registrationId"]) {
  const write = usePlayerWrite();
  return (args: FunctionArgs<typeof decks.submitMyDecklist>) =>
    write(
      async (client) => () =>
        client.mutation(
          decks.submitMyDecklist,
          { ...args, expectedRegistrationId: registrationId },
          { skipQueue: true },
        ),
    );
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

// The user a Clerk token speaks for. The server verifies the token and acts
// for this same subject, so reading it here says who a write would be from.
function tokenSubject(token: string): unknown {
  try {
    const payload = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(
      atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "=")),
    ).sub;
  } catch {
    return null;
  }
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

// Native consent and preference changes must not join the realtime client's
// retry queue. Check the token belongs to the viewer who opened this form.
export function useLivePlayerWrite(subject: string | null) {
  const write = usePlayerWrite();
  const convex = useConvex();
  // Stable, because useEnsureUserRow runs an effect from it.
  return useCallback(
    <M extends FunctionReference<"mutation">>(
      mutation: M,
      args: FunctionArgs<M>,
    ): Promise<FunctionReturnType<M>> =>
      write(async (client, auth) => {
        if (!subject || tokenSubject(auth) !== subject)
          throw new ConvexError(
            "Your session changed. Check your account and try again.",
          );
        return async () => {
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
      }),
    [write, convex, subject],
  );
}

export type LivePlayerWrite = ReturnType<typeof useLivePlayerWrite>;
