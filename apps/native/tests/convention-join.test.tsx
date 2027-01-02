import { getFunctionName, type FunctionReference } from "convex/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PlayerTournamentEvent } from "@paper-pairings/core";
import { JoinEventView } from "@/components/join-event-view";

const { register, open, connection } = vi.hoisted(() => ({
  register: vi.fn(),
  open: vi.fn(),
  connection: vi.fn(),
}));
vi.mock("@/lib/player-connection", () => ({ usePlayerConnection: connection }));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useRouter: () => ({ dismissTo: vi.fn() }),
}));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: open }));
vi.mock("@/lib/web-links", () => ({
  webConventionUrl: () => null,
  webEventUrl: () => "https://app.example.test/tournaments/ABC123",
}));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));
vi.mock("@/components/sign-in-button", () => ({ SignInButton: () => null }));
vi.mock("@/components/toast", () => ({
  Toast: () => null,
  useToast: () => ({ show: vi.fn() }),
}));
vi.mock("@/lib/client-clock", () => ({ useClientClock: () => 0 }));
vi.mock("@/components/public-decklists", () => ({
  PublicDecklists: () => null,
}));
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useMySeat: () => null,
  useMissedCheckIn: () => null,
  useMyEntryOrder: () => null,
  useFeePreview: () => null,
}));
vi.mock("@paper-pairings/core/player-writes", () => ({
  useLivePlayerWrite:
    (subject: string) =>
    (mutation: FunctionReference<"mutation">, args: unknown) => {
      expect(subject).toBe("a");
      expect(getFunctionName(mutation)).toBe(
        "tournaments/registrations:registerSelf",
      );
      return register(args);
    },
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  connection.mockReturnValue({ live: true, scope: "session", subject: "a" });
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
test.each([
  [false, false, "Register for this event"],
  [true, true, "Request to register"],
  [true, false, "Pay on the web"],
] as const)(
  "schedule warning leaves paid=%s approval=%s action available",
  async (paid, approval, label) => {
    const event: PlayerTournamentEvent = {
      tournament: {
        _id: "event" as PlayerTournamentEvent["tournament"]["_id"],
        name: "Draft",
        publicCode: "ABC123",
        format: "draft",
        startDate: 0,
        timeZone: "UTC",
        visibility: "public",
        lifecycle: "upcoming",
        registration: "open",
        playerCapacity: 16,
        isTestEvent: false,
        registrationRequiresApproval: approval,
        entryFeeCents: paid ? 1000 : undefined,
        decklistRequired: false,
      },
      publication: { pairings: true, standings: true, standingsOpen: true },
      registeredCount: 0,
      organizationName: null,
      organizerReviewed: true,
      suspended: false,
      series: null,
      badgeGate: null,
      joinAccess: { invited: false, canClaim: false },
      convention: {
        publicCode: "SUMCON",
        name: "Weekend",
        scheduleWarning: "same_start",
      },
    };
    act(() =>
      root.render(<JoinEventView event={event} signedIn registration={null} />),
    );
    expect(document.body.textContent).toContain("starts at the same time");
    const show = (details: PlayerTournamentEvent) =>
      act(() =>
        root.render(
          <JoinEventView event={details} signedIn registration={null} />,
        ),
      );
    for (const [scope, status] of [
      ["session", "offline"],
      ["session", "checking"],
      [null, "unverified"],
    ]) {
      connection.mockReturnValue({
        live: false,
        scope,
        status,
        subject: scope ? "a" : "b",
      });
      show(event);
      expect(document.body.textContent).toContain("Back to tournaments");
      expect(document.body.textContent).not.toMatch(
        /Schedule conflict|Weekend|Draft|Pay on the web/,
      );
    }
    connection.mockReturnValue({ live: true, scope: "other", subject: "b" });
    show({ ...event, convention: null });
    expect(document.body.textContent).not.toMatch(/Schedule conflict|Weekend/);
    connection.mockReturnValue({ live: true, scope: "session", subject: "a" });
    show(event);
    expect(document.body.textContent).toContain("starts at the same time");
    const find = () =>
      Array.from(document.querySelectorAll<HTMLElement>("[role=button]")).find(
        (el) => el.textContent === label,
      );
    if (paid && !approval) {
      // Back from the background, this offer hasn't been checked again yet.
      connection.mockReturnValue({
        live: true,
        rechecking: true,
        scope: "session",
        subject: "a",
      });
      show({ ...event });
      await act(async () => find()!.click());
      expect(open).not.toHaveBeenCalled();
      connection.mockReturnValue({
        live: true,
        scope: "session",
        subject: "a",
      });
      show({ ...event });
    }
    const action = find();
    await act(async () => action!.click());
    if (paid && !approval) {
      expect(open).toHaveBeenCalledWith(
        "https://app.example.test/tournaments/ABC123",
      );
      expect(register).not.toHaveBeenCalled();
    } else {
      expect(register).toHaveBeenCalledWith({
        tournamentId: "event",
        inviteCode: undefined,
      });
      expect(open).not.toHaveBeenCalled();
    }
  },
);
