// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, test, vi, expect } from "vitest";
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  useDropSelf,
  useReportResult,
  useSubmitMyDecklist,
} from "./player-writes";

const connection = { isWebSocketConnected: true };
vi.mock("convex/react", () => ({
  useConvex: () => ({
    url: "https://demo.convex.cloud",
    connectionState: () => connection,
  }),
}));
const token = vi.fn();
vi.mock("./convex-clerk-auth", () => ({
  usePlayerToken: () => token,
}));

const tournamentId = "event" as Id<"tournaments">;
const registrationId = "seat" as Id<"tournamentRegistrations">;
let drop: ReturnType<typeof useDropSelf>;
let report: ReturnType<typeof useReportResult>;
let save: ReturnType<typeof useSubmitMyDecklist>;
function Probe() {
  drop = useDropSelf();
  report = useReportResult({ tournamentId, registrationId });
  save = useSubmitMyDecklist(registrationId);
  return null;
}

const request = vi.fn();
let root: Root;
beforeEach(() => {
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
