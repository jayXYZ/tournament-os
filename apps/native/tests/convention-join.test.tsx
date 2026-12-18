import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { PlayerTournamentEvent } from "@paper-pairings/core";
import { JoinEventView } from "@/components/join-event-view";

const { register, open } = vi.hoisted(() => ({
  register: vi.fn(),
  open: vi.fn(),
}));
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
  useMyEntryOrder: () => null,
  useFeePreview: () => null,
  useRegisterSelf: () => register,
  useCancelMyRegistration: () => vi.fn(),
}));

let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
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
        lifecycle: "registration",
        playerCapacity: 16,
        isTestEvent: false,
        registrationRequiresApproval: approval,
        entryFeeCents: paid ? 1000 : undefined,
        decklistRequired: false,
      },
      publication: { pairings: true, standings: true },
      registeredCount: 0,
      organizationName: null,
      badgeGate: null,
      convention: {
        publicCode: "SUMCON",
        name: "Weekend",
        myBadgeCompsThisEvent: false,
        scheduleWarning: "same_start",
      },
    };
    act(() =>
      root.render(<JoinEventView event={event} signedIn registration={null} />),
    );
    expect(document.body.textContent).toContain("starts at the same time");
    const action = Array.from(
      document.querySelectorAll<HTMLElement>("[role=button]"),
    ).find((el) => el.textContent === label);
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
