import type { PlayerTournamentEvent } from "@paper-pairings/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JoinEventView } from "@/components/join-event-view";
import NotificationsScreen from "@/app/(tabs)/(settings)/notifications";

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  write: vi.fn(),
  show: vi.fn(),
  open: vi.fn(),
  handoff: vi.fn(),
  settings: vi.fn(),
  access: vi.fn(),
}));
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: mocks.connection,
}));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("@clerk/expo", () => ({ useAuth: () => ({ userId: "a" }) }));
vi.mock("@/lib/tab-tournament", () => ({
  useNotificationTournament: () => "ABC123",
}));
vi.mock("@/lib/tab-spacing", () => ({ useTabScrollInset: () => 0 }));
vi.mock("@/lib/notification-device", () => ({}));
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: mocks.handoff }));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));
vi.mock("@/lib/web-links", () => ({
  webEventUrl: () => "https://example.test",
  webConventionUrl: () => null,
}));
vi.mock("@/lib/client-clock", () => ({ useClientClock: () => 0 }));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
vi.mock("@/components/sign-in-button", () => ({ SignInButton: () => null }));
vi.mock("@/components/public-decklists", () => ({
  PublicDecklists: () => null,
}));
vi.mock("@/components/toast", () => ({
  Toast: () => null,
  useToast: () => ({ show: mocks.show }),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useQuery: mocks.settings,
  useMutation: () => () => {
    throw new Error("Unexpected realtime write");
  },
}));
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useViewerAuthGate: () => "ready",
  usePlayerTournamentAccess: mocks.access,
  useLivePlayerWrite: () => mocks.write,
  useMyEntryOrder: () => null,
  useFeePreview: () => null,
}));
const event: PlayerTournamentEvent = {
  tournament: {
    _id: "event" as PlayerTournamentEvent["tournament"]["_id"],
    name: "Fixture",
    publicCode: "ABC123",
    format: "modern",
    visibility: "public",
    lifecycle: "registration",
    startDate: 1,
    timeZone: "UTC",
    playerCapacity: 8,
    isTestEvent: false,
    decklistRequired: false,
    registrationRequiresApproval: false,
  },
  publication: { standings: false, pairings: false },
  registeredCount: 0,
  organizationName: null,
  convention: null,
  badgeGate: null,
};
let root: Root;
function network(live: boolean, scope: string | null = "session") {
  mocks.connection.mockReturnValue({
    scope,
    subject: "a",
    live,
    status: live ? "live" : "offline",
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  network(true);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});
function button(label: string) {
  const el = [...document.querySelectorAll<HTMLElement>("[role=button]")].find(
    (el) => el.textContent === label,
  );
  if (!el)
    throw new Error("Missing " + label + " in " + document.body.textContent);
  return el;
}
function join(paid = false) {
  act(() =>
    root.render(
      <JoinEventView
        event={
          paid
            ? {
                ...event,
                tournament: { ...event.tournament, entryFeeCents: 100 },
              }
            : event
        }
        signedIn
        registration={null}
        onOpenEvent={mocks.open}
      />,
    ),
  );
}
test("registration failures and late acceptance after leaving never navigate or claim success", async () => {
  join();
  mocks.write.mockRejectedValueOnce(new Error("Could not confirm"));
  await act(async () => button("Register for this event").click());
  expect(mocks.show).toHaveBeenCalledWith("Could not confirm", "destructive");
  expect(mocks.open).not.toHaveBeenCalled();
  let finish!: () => void;
  mocks.write.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await act(async () => button("Register for this event").click());
  act(() => root.render(null));
  await act(async () => finish());
  expect(mocks.open).not.toHaveBeenCalled();
  join();
  await act(async () => button("Register for this event").click());
  expect(mocks.open).toHaveBeenCalledOnce();
});
test("a payment handoff disappears offline and never launches on recovery", () => {
  join(true);
  expect(button("Pay on the web")).toBeTruthy();
  network(false);
  join(true);
  expect(document.body.textContent).not.toMatch(/Fixture|Pay on the web/);
  network(true);
  join(true);
  expect(button("Pay on the web")).toBeTruthy();
  expect(mocks.handoff).not.toHaveBeenCalled();
});
test("event notification edits survive a gap and refusal but end at loss of access", async () => {
  const show = () => act(() => root.render(<NotificationsScreen />));
  const seat = { state: "ready", event, registration: { _id: "seat" } };
  mocks.access.mockReturnValue(seat);
  const all = { pairing: true, round: true, reminder: true, tournament: true };
  mocks.settings.mockReturnValue({
    configured: true,
    settings: { zone: "UTC", enabled: true, inApp: all, push: all },
  });
  show();
  const toggle = () =>
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(toggle().checked).toBe(true);
  act(() => toggle().click());
  expect(toggle().checked).toBe(false);
  network(false);
  show();
  expect(document.body.textContent).not.toMatch(/Fixture|Save notifications/);
  expect(mocks.write).not.toHaveBeenCalled();
  network(true);
  show();
  expect(toggle().checked).toBe(false);
  mocks.write.mockRejectedValueOnce(new Error("Check the server"));
  await act(async () => button("Save notifications").click());
  expect(document.body.textContent).toContain("Check the server");
  expect(document.body.textContent).not.toContain("Notifications saved");
  expect(toggle().checked).toBe(false);
  mocks.access.mockReturnValue({ state: "notRegistered" });
  show();
  expect(document.body.textContent).toContain("Registration unavailable");
  mocks.access.mockReturnValue(seat);
  show();
  expect(toggle().checked).toBe(true);
});
