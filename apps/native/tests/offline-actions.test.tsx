import type { PlayerTournamentEvent } from "@paper-pairings/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import JoinScreen from "@/app/(tabs)/(home)/join/[code]";
import { JoinEventView } from "@/components/join-event-view";
import NotificationsScreen from "@/app/(tabs)/(settings)/notifications";

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  write: vi.fn(),
  show: vi.fn(),
  open: vi.fn(),
  handoff: vi.fn(),
  settings: vi.fn(),
  notificationCode: vi.fn(),
  access: vi.fn(),
  resolve: vi.fn(),
  params: vi.fn(),
  dismissTo: vi.fn(),
  setOptions: vi.fn(),
}));
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: mocks.connection,
}));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("@clerk/expo", () => ({ useAuth: () => ({ userId: "a" }) }));
vi.mock("@/lib/tab-tournament", () => ({
  useNotificationTournament: mocks.notificationCode,
  usePublishTabTournament: () => {},
}));
vi.mock("@/lib/tab-spacing", () => ({ useTabScrollInset: () => 0 }));
vi.mock("@/lib/notification-device", () => ({
  permission: async () => "allowed",
  binding: async () => null,
}));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useRouter: () => ({ dismissTo: mocks.dismissTo }),
  useNavigation: () => ({ setOptions: mocks.setOptions }),
  useLocalSearchParams: mocks.params,
}));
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
  useJoinCode: mocks.resolve,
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
  mocks.notificationCode.mockReturnValue("ABC123");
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

test("failed join reads recover on retry or a new code without registering", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const show = () => act(() => root.render(<JoinScreen />));
  try {
    mocks.params.mockReturnValue({ code: "ABC123" });
    mocks.resolve.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    show();
    expect(document.body.textContent).toContain(
      "Couldn’t check this event code",
    );
    expect(document.body.textContent).not.toMatch(
      /private diagnostic|Code not found/,
    );
    mocks.resolve.mockReturnValue({ state: "loading" });
    act(() => button("Retry").click());
    expect(document.body.textContent).toContain("Checking event code");
    mocks.resolve.mockReturnValue({ state: "resolved", publicCode: "ABC123" });
    mocks.access.mockReturnValue({ state: "loading", event });
    show();
    expect(document.body.textContent).toContain("Checking your registration");
    expect(document.body.textContent).not.toContain("Register for this event");
    mocks.access.mockReturnValue({
      state: "notRegistered",
      event,
      registration: { entryStatus: "cancelled" },
    });
    show();
    expect(document.body.textContent).toContain(
      "previous registration was cancelled",
    );
    expect(button("Register for this event")).toBeTruthy();
    mocks.access.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    show();
    expect(mocks.setOptions).toHaveBeenLastCalledWith({ title: "Join event" });
    expect(document.body.textContent).not.toMatch(
      /Fixture|Register for this event|private diagnostic/,
    );
    mocks.params.mockReturnValue({ code: "DEF456" });
    mocks.resolve.mockReturnValue({ state: "notFound" });
    show();
    expect(document.body.textContent).toContain("Code not found");
    act(() => button("Back to tournaments").click());
    expect(mocks.dismissTo).toHaveBeenCalledExactlyOnceWith("/");
    expect(mocks.write).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});

test("a failed device list leaves account preferences intact and distinguishes pending from empty on retry", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.notificationCode.mockReturnValue(undefined);
    const all = {
      pairing: true,
      round: true,
      reminder: true,
      tournament: true,
    };
    const settings = {
      configured: true,
      settings: { zone: "UTC", enabled: true, inApp: all, push: all },
    };
    const devices = vi.fn().mockImplementation(() => {
      throw new Error("private device diagnostic");
    });
    mocks.settings.mockImplementation((_query, args) =>
      "installation" in args ? devices() : settings,
    );
    const show = () => act(async () => root.render(<NotificationsScreen />));
    await show();
    expect(document.body.textContent).toContain("Couldn’t load your devices");
    expect(document.body.textContent).not.toContain(
      "private device diagnostic",
    );
    const toggle = () =>
      document.querySelector<HTMLInputElement>("input[type=checkbox]")!;
    act(() => toggle().click());
    devices.mockReturnValue(undefined);
    await act(async () => button("Retry").click());
    expect(document.body.textContent).toContain("Loading devices");
    expect(document.body.textContent).not.toContain("No devices connected");
    devices.mockReturnValue([]);
    await show();
    expect(document.body.textContent).toContain("No devices connected");
    expect(toggle().checked).toBe(false);
    expect(mocks.write).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});
