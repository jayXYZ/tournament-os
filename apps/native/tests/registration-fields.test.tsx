import { getFunctionName, type FunctionReference } from "convex/server";
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => ({ live: true, scope: "fixture", subject: "a" }),
}));
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import type { PlayerTournamentEvent } from "@paper-pairings/core";
import { JoinEventView } from "@/components/join-event-view";

const state = vi.hoisted(() => ({
  register: vi.fn(),
  mine: vi.fn(),
  decide: vi.fn(),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: state.mine,
}));
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useMySeat: () => null,
  useMissedCheckIn: () => null,
  useFeePreview: () => null,
  useMyEntryOrder: () => null,
}));
vi.mock("@paper-pairings/core/player-writes", () => ({
  useLivePlayerWrite:
    () => (mutation: FunctionReference<"mutation">, args: unknown) => {
      const name = getFunctionName(mutation);
      if (name === "tournaments/registrations:registerSelf")
        return state.register(args);
      if (name === "tournaments/registrationFields:decide")
        return state.decide(args);
      throw new Error("Unexpected write " + name);
    },
}));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: vi.fn() }));
vi.mock("@/components/public-decklists", () => ({
  PublicDecklists: () => null,
}));
vi.mock("@/components/sign-in-button", () => ({ SignInButton: () => null }));
vi.mock("@/components/toast", () => ({
  Toast: () => null,
  useToast: () => ({ show: vi.fn() }),
}));
vi.mock("@/lib/client-clock", () => ({ useClientClock: () => 0 }));

test("native join collects only configured answers and requires a distinct sharing or deletion decision", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const event = {
    tournament: {
      _id: "event",
      publicCode: "SYN001",
      name: "Synthetic",
      format: "modern",
      startDate: 0,
      timeZone: "UTC",
      lifecycle: "upcoming",
      registration: "open",
      playerCapacity: 8,
      registrationFields: { publisher: "off", eligibility: "required" },
      registrationRequiresApproval: true,
    },
    registeredCount: 0,
    publication: {},
    joinAccess: { invited: false, canClaim: false },
    series: null,
    badgeGate: null,
  } as unknown as PlayerTournamentEvent;
  const click = async (label: string) => {
    const button = Array.from(
      container.querySelectorAll<HTMLElement>('[role="button"],button'),
    ).find((node) => node.textContent === label);
    if (!button) throw new Error("Missing button " + label);
    await act(async () => button.click());
  };
  try {
    act(() =>
      root.render(<JoinEventView event={event} signedIn registration={null} />),
    );
    expect(container.querySelector("input")).toBeNull();
    act(() =>
      container.querySelector<HTMLElement>('[role="checkbox"]')!.click(),
    );
    await click("Request to register");
    expect(state.register).toHaveBeenCalledWith({
      tournamentId: "event",
      answers: { eligible: true },
    });
    expect(state.decide).not.toHaveBeenCalled();
    state.mine.mockReturnValue({
      answerId: "answer",
      revision: 4,
      answers: { eligible: true },
      shared: true,
    });
    const registration = {
      _id: "entry",
      entryStatus: "pending",
      awaitingReview: true,
    } as const;
    act(() =>
      root.render(
        <JoinEventView
          event={event}
          signedIn
          registration={
            registration as unknown as NonNullable<
              Parameters<typeof JoinEventView>[0]["registration"]
            >
          }
        />,
      ),
    );
    await click("My registration details");
    await click("Stop sharing");
    expect(state.decide).toHaveBeenCalledWith({
      registrationId: "entry",
      answerId: "answer",
      revision: 4,
      decision: "withdraw",
    });
    await click("Delete answers");
    expect(state.decide).toHaveBeenCalledTimes(1);
    await click("Confirm deletion");
    expect(state.decide).toHaveBeenLastCalledWith({
      registrationId: "entry",
      answerId: "answer",
      revision: 4,
      decision: "delete",
    });
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});
