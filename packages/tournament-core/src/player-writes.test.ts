// @vitest-environment jsdom
import { ConvexError } from "convex/values";
import { useEnsureUserRow } from "./ensure-user-row";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, test, vi, expect } from "vitest";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  useDropSelf,
  useLiveEntryCheckout,
  useLivePlayerWrite,
  useBroadcastObservation,
  useReportResult,
  useSubmitMyDecklist,
} from "./player-writes";

const connection = { isWebSocketConnected: true, connectionCount: 1 };
const observe = vi.fn();
const guest = vi.fn();
vi.mock("convex/react", () => ({
  useConvexAuth: () => ({
    isAuthenticated: connection.isWebSocketConnected,
    isLoading: false,
  }),
  useQuery: () => (connection.isWebSocketConnected ? guest() : undefined),
  useMutation: () => () => {
    throw new Error("Unexpected realtime mutation");
  },
  useConvex: () => ({
    url: "https://demo.convex.cloud",
    connectionState: () => connection,
    query: observe,
  }),
}));
const token = vi.fn();
vi.mock("./convex-clerk-auth", () => ({
  usePlayerToken: () => token,
}));

const tournamentId = "event" as Id<"tournaments">;
const registrationId = "seat" as Id<"tournamentRegistrations">;
let checkout: ReturnType<typeof useLiveEntryCheckout>;
let observation: ReturnType<typeof useBroadcastObservation>;
let write: ReturnType<typeof useLivePlayerWrite>;
let drop: ReturnType<typeof useDropSelf>;
let report: ReturnType<typeof useReportResult>;
let save: ReturnType<typeof useSubmitMyDecklist>;
function Probe() {
  checkout = useLiveEntryCheckout("player");
  observation = useBroadcastObservation();
  write = useLivePlayerWrite("player");
  drop = useDropSelf();
  report = useReportResult({ tournamentId, registrationId });
  save = useSubmitMyDecklist(registrationId);
  return null;
}

const request = vi.fn();
let root: Root;
beforeEach(() => {
  observe.mockReset();
  guest.mockReset().mockReturnValue(false);
  connection.connectionCount = 1;
  connection.isWebSocketConnected = true;
  request.mockReset();
  token.mockReset().mockResolvedValue("test");
  vi.stubGlobal("fetch", request);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.createElement("div"));
  act(() => root.render(createElement(Probe)));
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function respond(value: unknown) {
  request.mockResolvedValueOnce(Response.json({ status: "success", value }));
}

test("a lost drop response is never replayed, a manual retry checks the server first", async () => {
  const args = { tournamentId, expectedDropToken: "reviewed" };
  respond({ dropToken: "reviewed" });
  request.mockRejectedValueOnce(new Error("lost"));
  const first = drop(args);
  await expect(drop(args)).rejects.toThrow("Already submitting");
  await expect(first).rejects.toThrow("Could not confirm");
  respond({ myRegistrationStatus: "dropped" });
  await expect(drop(args)).rejects.toThrow("event changed");
  expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/api/query",
    "/api/mutation",
    "/api/query",
  ]);
});

test("a report made offline or for a replaced pairing cannot send", async () => {
  const args = {
    matchId: "match" as Id<"tournamentMatches">,
    myGameWins: 2,
    opponentGameWins: 1,
  };
  connection.isWebSocketConnected = false;
  await expect(report(args)).rejects.toThrow("Reconnect");
  expect(request).not.toHaveBeenCalled();
  connection.isWebSocketConnected = true;
  respond({ myRegistrationId: registrationId, kind: "pairings_pending" });
  await expect(report(args)).rejects.toThrow("match changed");
  expect(request).toHaveBeenCalledTimes(1);
});

test("a lost deck response or account change cannot overwrite another revision", async () => {
  const args = {
    tournamentId,
    expectedRevision: 1,
    maindeck: [{ name: "Forest", quantity: 60 }],
    sideboard: [],
  };
  const saved = { registrationId, submissionOpen: true, revision: 1 };
  respond(saved);
  request.mockRejectedValueOnce(new Error("lost"));
  await expect(save(args)).rejects.toThrow("Could not confirm");
  respond({ ...saved, revision: 2 });
  await expect(save(args)).rejects.toThrow("Decklist changed");
  respond({ ...saved, registrationId: "someone else" });
  await expect(save(args)).rejects.toThrow("Decklist changed");
  respond({ ...saved, submissionOpen: false });
  await expect(save(args)).rejects.toThrow("closed");
  expect(
    request.mock.calls.filter(([url]) => url.endsWith("/mutation")),
  ).toHaveLength(1);
});

test("a stalled session times out, frees the lock and never resumes the original drop", async () => {
  vi.useFakeTimers();
  const args = { tournamentId, expectedDropToken: "reviewed" };
  let late!: (value: string) => void;
  token.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      late = resolve;
    }),
  );
  const pending = expect(drop(args)).rejects.toThrow(/timed out/i);
  await vi.advanceTimersByTimeAsync(20000);
  await pending;
  late("old");
  await vi.advanceTimersByTimeAsync(1);
  expect(request).not.toHaveBeenCalled();
  respond({ dropToken: "reviewed" });
  respond(registrationId);
  await drop(args);
  expect(request).toHaveBeenCalledTimes(2);
});

test("native registration waits for the realtime read after server acceptance and rejects a changed subject", async () => {
  const join = () =>
    write(api.tournaments.registrations.registerSelf, { tournamentId });
  respond("other");
  await expect(join()).rejects.toThrow(/session changed/);
  expect(request).toHaveBeenCalledTimes(1);
  respond("player");
  respond(registrationId);
  let refresh!: (subject: string) => void;
  observe.mockReturnValue(
    new Promise<string>((resolve) => {
      refresh = resolve;
    }),
  );
  const accepted = vi.fn();
  const pending = join().then(accepted);
  await vi.waitFor(() => expect(observe).toHaveBeenCalledOnce());
  expect(accepted).not.toHaveBeenCalled();
  refresh("player");
  await pending;
  expect(accepted).toHaveBeenCalledWith(registrationId);
  expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/api/query",
    "/api/query",
    "/api/mutation",
  ]);
});

test("a reconnect between preflight and a decision never resumes that write", async () => {
  let answer!: (response: Response) => void;
  request.mockReturnValueOnce(
    new Promise<Response>((resolve) => {
      answer = resolve;
    }),
  );
  const pending = write(api.tournaments.registrations.cancelMyRegistration, {
    tournamentId,
  });
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  connection.connectionCount++;
  answer(Response.json({ status: "success", value: "player" }));
  await expect(pending).rejects.toThrow(/disconnected/);
  expect(request).toHaveBeenCalledOnce();
  expect(observe).not.toHaveBeenCalled();
});

test("a late token after sign-out cannot start a preference mutation", async () => {
  let release!: (token: string) => void;
  token.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      release = resolve;
    }),
  );
  respond("player");
  const pending = write(api.push.override, {
    ownerId: tournamentId,
    channels: null,
  });
  act(() => root.render(null));
  release("fixture");
  await expect(pending).rejects.toThrow(/disconnected/);
  expect(request).not.toHaveBeenCalled();
  expect(observe).not.toHaveBeenCalled();
});

test("registration privacy cannot queue offline or send a previous viewer’s decision after reconnect", async () => {
  const decide = () =>
    write(api.tournaments.registrationFields.decide, {
      registrationId,
      answerId: "answers" as Id<"registrationAnswers">,
      revision: 2,
      decision: "share",
    });
  connection.isWebSocketConnected = false;
  await expect(decide()).rejects.toThrow(/Reconnect/);
  expect(request).not.toHaveBeenCalled();
  connection.connectionCount++;
  connection.isWebSocketConnected = true;
  respond("different-viewer");
  await expect(decide()).rejects.toThrow(/session changed/);
  expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/api/query",
  ]);
  expect(observe).not.toHaveBeenCalled();
});

test("app checkout verifies the HTTP viewer and foreground before one non-replayed action", async () => {
  const args = { tournamentId, expectedRevision: "offer" };
  const start = () => checkout(args, () => true);
  connection.isWebSocketConnected = false;
  await expect(start()).rejects.toThrow(/Reconnect/);
  expect(request).not.toHaveBeenCalled();
  connection.isWebSocketConnected = true;
  respond("other");
  await expect(start()).rejects.toThrow(/session changed/);
  respond("player");
  await expect(checkout(args, () => false)).rejects.toThrow();
  respond("player");
  request.mockRejectedValueOnce(new Error("lost"));
  await expect(start()).rejects.toThrow(/Could not confirm/);
  expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/api/query",
    "/api/query",
    "/api/query",
    "/api/action",
  ]);
  expect(JSON.parse(request.mock.calls.at(-1)![1].body)).toMatchObject({
    path: "payments/checkout:createEntryCheckout",
    args: [{ ...args, returnTo: "app", expectedSubject: "player" }],
  });
});

test("a connection change while checking the payment token cannot resume an old attempt", async () => {
  let release!: (value: string) => void;
  token.mockReturnValueOnce(
    new Promise<string>((resolve) => {
      release = resolve;
    }),
  );
  respond("player");
  const pending = checkout({ tournamentId }, () => true);
  connection.connectionCount++;
  release("stale");
  await expect(pending).rejects.toThrow(/disconnected/);
  expect(request.mock.calls.some(([url]) => url.endsWith("/action"))).toBe(
    false,
  );
});

test("HTTP keeps private intake separate from Claim and rejects a viewer swap after consent reaches the server", async () => {
  const register = api.tournaments.registrations.registerSelf;
  const admission = {
    tournamentId,
    inviteCode: "ABCDEFGHJK",
    expectedRevision: "revision-2",
    answers: { publisherId: "SYN-PRIVATE", eligible: true },
  };
  const claim = {
    tournamentId: "other-event" as Id<"tournaments">,
    inviteCode: "KJHGFEDCBA",
    claimOnly: true,
  };
  const consent = {
    registrationId,
    answerId: "answer" as Id<"registrationAnswers">,
    revision: 2,
    decision: "share" as const,
  };
  observe
    .mockResolvedValueOnce("player")
    .mockResolvedValueOnce("player")
    .mockResolvedValueOnce("new-viewer");
  respond("player");
  respond(registrationId);
  await write(register, admission);
  respond("player");
  respond("claimed-seat");
  await write(register, claim);
  respond("player");
  respond(null);
  await expect(
    write(api.tournaments.registrationFields.decide, consent),
  ).rejects.toThrow(/session changed/);

  const bodies = request.mock.calls.map(([, options]) =>
    JSON.parse(options.body),
  );
  const preflight = expect.objectContaining({ path: "users:viewerSubject" });
  expect(bodies).toEqual([
    preflight,
    expect.objectContaining({
      path: "tournaments/registrations:registerSelf",
      args: [admission],
    }),
    preflight,
    expect.objectContaining({
      path: "tournaments/registrations:registerSelf",
      args: [claim],
    }),
    preflight,
    expect.objectContaining({
      path: "tournaments/registrationFields:decide",
      args: [consent],
    }),
  ]);
  expect(JSON.stringify([bodies[0], ...bodies.slice(2)])).not.toContain(
    "SYN-PRIVATE",
  );
});

test("native automatic setup recovers once on a fresh verified socket and keeps a server refusal for manual retry", async () => {
  const setup = vi
    .fn()
    .mockRejectedValueOnce(new Error("transport"))
    .mockRejectedValueOnce(new ConvexError("Name required"));
  let result!: ReturnType<typeof useEnsureUserRow>;
  function Account({ live }: { live: boolean }) {
    result = useEnsureUserRow(setup, live, connection.connectionCount);
    return null;
  }
  async function render(live: boolean) {
    await act(async () => root.render(createElement(Account, { live })));
  }
  await render(true);
  await render(false);
  await render(true);
  expect(setup).toHaveBeenCalledOnce();
  connection.isWebSocketConnected = false;
  await render(false);
  connection.connectionCount++;
  connection.isWebSocketConnected = true;
  await render(false);
  expect(setup).toHaveBeenCalledOnce();
  await render(true);
  expect(setup).toHaveBeenCalledTimes(2);
  expect(result.failure).toContain("Name required");
  connection.isWebSocketConnected = false;
  await render(false);
  connection.connectionCount++;
  connection.isWebSocketConnected = true;
  await render(true);
  expect(setup).toHaveBeenCalledTimes(2);
  expect(result.failure).toContain("Name required");
});

test.each([true, false])(
  "automatic setup checks whether a new Guest is still present (%s) after its active request",
  async (stillPresent) => {
    let finish!: () => void;
    const setup = vi
      .fn()
      .mockResolvedValue("user")
      .mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
    function Account() {
      useEnsureUserRow(setup, true, connection.connectionCount);
      return null;
    }
    const render = () => act(async () => root.render(createElement(Account)));
    await render();
    guest.mockReturnValue(true);
    await render();
    expect(setup).toHaveBeenCalledOnce();
    guest.mockReturnValue(stillPresent);
    await render();
    await act(async () => finish());
    await render();
    expect(setup).toHaveBeenCalledTimes(stillPresent ? 2 : 1);
  },
);

test.each(["transport", "refusal"])(
  "a Guest arriving during setup respects the retry policy after %s",
  async (failure) => {
    let fail!: (error: Error) => void;
    const setup = vi
      .fn()
      .mockResolvedValue("user")
      .mockReturnValueOnce(
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
      );
    let result!: ReturnType<typeof useEnsureUserRow>;
    function Account() {
      result = useEnsureUserRow(setup, true, connection.connectionCount);
      return null;
    }
    const render = () => act(async () => root.render(createElement(Account)));
    await render();
    guest.mockReturnValue(true);
    await render();
    await act(async () =>
      fail(
        failure === "transport"
          ? new Error("transport")
          : new ConvexError("Name required"),
      ),
    );
    await render();
    expect(setup).toHaveBeenCalledOnce();
    expect(result.failure).not.toBeNull();
    connection.connectionCount++;
    await render();
    if (failure === "refusal") {
      expect(setup).toHaveBeenCalledOnce();
      expect(result.failure).toContain("Name required");
      await act(async () => result.retry());
    }
    expect(setup).toHaveBeenCalledTimes(2);
    expect(result.failure).toBeNull();
  },
);

test("a hidden broadcast desk cannot Take after a delayed viewer check", async () => {
  respond("player");
  let visible = true;
  const pending = write(
    api.tournaments.broadcast.take,
    {
      tournamentId,
      sourceId: "source" as Id<"broadcastSources">,
      programRevision: 1,
      draftRevision: 2,
    },
    () => visible,
  );
  visible = false;
  await expect(pending).rejects.toThrow("Could not confirm");
  expect(request.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
    "/api/query",
  ]);
});

test("an observation is one bounded HTTP call and cannot outlive its writer", async () => {
  const args: Parameters<typeof observation>[0] = {
    context: { kind: "desk", tournamentId },
    assignmentId: "assignment" as Id<"broadcastAssignments">,
    writerToken: "claim",
    writerGeneration: 1,
    controlRevision: 1,
    observationRevision: 1,
    gameGeneration: 1,
    commandId: "first",
    operation: {
      kind: "life",
      seatId: "seat" as Id<"tournamentMatchPlayers">,
      delta: -1,
    },
  };
  const ack = { commandId: "first", observationRevision: 2, gameGeneration: 1 };
  respond(ack);
  await expect(observation(args, () => true)).resolves.toEqual(ack);
  await expect(observation(args, () => false)).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(1);
  expect(JSON.parse(request.mock.calls[0][1].body)).toMatchObject({
    path: "tournaments/broadcast:observe",
    args: [args],
  });
  expect(observe).not.toHaveBeenCalled();
  vi.useFakeTimers();
  let resume!: (jwt: string) => void;
  token.mockReturnValueOnce(
    new Promise((resolve) => {
      resume = resolve;
    }),
  );
  const timeout = expect(observation(args, () => true)).rejects.toThrow(
    "timed out",
  );
  await vi.advanceTimersByTimeAsync(7500);
  await timeout;
  resume("late");
  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(1);
});
