import { getFunctionName } from "convex/server";
import type { PlayerTournamentEvent } from "@paper-pairings/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import JoinScreen from "@/app/(tabs)/(home)/join/[code]";
import { JoinEventView } from "@/components/join-event-view";
import NotificationsScreen from "@/app/(tabs)/(settings)/notifications";

const mocks = vi.hoisted(() => ({
  connection: vi.fn(),
  notificationCode: vi.fn(),
  joinCode: vi.fn(),
  series: vi.fn(),
  push: vi.fn(),
  syncDevice: vi.fn(),
  viewer: vi.fn(),
  write: vi.fn(),
  show: vi.fn(),
  open: vi.fn(),
  handoff: vi.fn(),
  settings: vi.fn(),
  access: vi.fn(),
  params: vi.fn(),
  dismissTo: vi.fn(),
  setOptions: vi.fn(),
}));
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: mocks.connection,
}));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("@clerk/expo", () => ({ useAuth: mocks.viewer }));
vi.mock("@/lib/tab-tournament", () => ({
  useNotificationTournament: mocks.notificationCode,
  usePublishTabTournament: () => {},
}));
vi.mock("@/lib/tab-spacing", () => ({ useTabScrollInset: () => 0 }));
vi.mock("@/lib/notification-device", () => ({
  permission: async () => "allowed",
  binding: async () => null,
  syncDevice: mocks.syncDevice,
}));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useRouter: () => ({
    dismissTo: mocks.dismissTo,
    replace: mocks.open,
    push: mocks.push,
  }),
  useNavigation: () => ({
    getState: () => undefined,
    setOptions: mocks.setOptions,
  }),
  useLocalSearchParams: mocks.params,
}));
vi.mock("@/components/unverified-viewer-shell", () => ({
  UnverifiedViewerShell: () => null,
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
  useJoinCode: mocks.joinCode,
  useSeriesPage: mocks.series,
  useMyEntryOrder: () => null,
  useFeePreview: () => null,
  useMySeat: () => null,
  useMissedCheckIn: () => null,
}));
vi.mock("@paper-pairings/core/player-writes", () => ({
  useLivePlayerWrite: () => mocks.write,
}));
const event: PlayerTournamentEvent = {
  tournament: {
    _id: "event" as PlayerTournamentEvent["tournament"]["_id"],
    name: "Fixture",
    publicCode: "ABC123",
    format: "modern",
    visibility: "public",
    lifecycle: "upcoming",
    registration: "open",
    startDate: 1,
    timeZone: "UTC",
    playerCapacity: 8,
    isTestEvent: false,
    decklistRequired: false,
    registrationRequiresApproval: false,
  },
  publication: { standings: false, pairings: false, standingsOpen: false },
  registeredCount: 0,
  joinAccess: { invited: false, canClaim: false },
  organizationName: null,
  organizerReviewed: true,
  suspended: false,
  convention: null,
  series: null,
  badgeGate: null,
};
let root: Root;
function network(
  live: boolean,
  scope: string | null = "session",
  subject = "a",
) {
  mocks.viewer.mockReturnValue({ userId: subject });
  mocks.connection.mockReturnValue({
    scope,
    subject,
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
  mocks.params.mockReturnValue({ code: "ABCDEFGHJK" });
  mocks.joinCode.mockReturnValue({
    state: "resolved",
    publicCode: "ABC123",
    inviteCode: "ABCDEFGHJK",
  });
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
    settings: { enabled: true, inApp: all, push: all },
  });
  show();
  const toggle = () =>
    document.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(toggle().checked).toBe(true);
  act(() => toggle().click());
  expect(toggle().checked).toBe(false);
  network(false);
  mocks.access.mockReturnValueOnce({ state: "unverified", event: null });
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

test("a series code lists its sessions and opens the one chosen", () => {
  mocks.joinCode.mockReturnValue({
    state: "series",
    seriesCode: "PDS234",
    inviteCode: "ABCDEFGHJK",
  });
  const session = {
    _id: "one",
    name: "Pod",
    publicCode: "AAA234",
    format: "draft",
    lifecycle: "in_progress",
    startDate: 1,
    timeZone: "UTC",
    playerCapacity: 8,
    registeredCount: 8,
    canClaim: false,
    entryStatus: "confirmed",
  };
  const page = {
    name: "Pod",
    publicCode: "PDS234",
    organizationName: "Shop",
    organizerReviewed: true,
    suspended: false,
    sessions: [
      {
        ...session,
        _id: "two",
        name: "Pod #2",
        publicCode: "BBB234",
        lifecycle: "upcoming",
        registration: "open",
        registeredCount: 3,
        entryStatus: undefined,
      },
      session,
    ],
  };
  mocks.series.mockReturnValue({ state: "ready", page });
  const show = () => act(() => root.render(<JoinScreen />));
  show();
  expect(document.body.textContent).toMatch(
    /Your sessions.*You’re registered.*Open now.*Pod #2.*3 of 8 players/,
  );
  const next = [
    ...document.querySelectorAll<HTMLElement>("[role=button]"),
  ].find((el) => el.textContent?.startsWith("Pod #2"))!;
  act(() => next.click());
  expect(mocks.push).toHaveBeenCalledWith({
    pathname: "/tournaments/[code]",
    params: { code: "BBB234", invite: "ABCDEFGHJK" },
  });
  mocks.series.mockReturnValue({
    state: "ready",
    page: {
      ...page,
      organizationName: null,
      organizerReviewed: false,
      suspended: true,
      sessions: [session],
    },
  });
  show();
  expect(document.body.textContent).toMatch(
    /PodUnreviewed organizerYour sessions.*Suspended.*This event is suspended/,
  );
  mocks.series.mockReturnValue({ state: "ready", page });
  network(false);
  show();
  expect(document.body.textContent).not.toContain("Pod #2");
});

test("an on-demand event's code opens its line, not a list of sessions", () => {
  mocks.joinCode.mockReturnValue({ state: "series", seriesCode: "PDS234" });
  mocks.series.mockReturnValue({
    state: "ready",
    page: {
      name: "Fixture",
      publicCode: "PDS234",
      sessions: [],
      suspended: false,
      line: {
        publicCode: "ABC123",
        playerCapacity: 8,
        registeredCount: 3,
        place: null,
        checkInMinutes: null,
      },
    },
  });
  mocks.access.mockReturnValue({
    state: "notRegistered",
    registration: null,
    event: {
      ...event,
      series: { publicCode: "PDS234" },
      tournament: {
        ...event.tournament,
        onDemand: { opensAt: 0, closesAt: 1 },
      },
    },
  });
  act(() => root.render(<JoinScreen />));
  expect(mocks.access.mock.lastCall![0]).toBe("ABC123");
  expect(document.body.textContent).toContain(
    "3 of 8 players for the next session",
  );
  expect(document.body.textContent).toContain("It starts right away");
  expect(document.body.textContent).toContain("Join the line");
});

test("failed join reads recover on retry or a new code without registering", () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  const show = () => act(() => root.render(<JoinScreen />));
  try {
    mocks.params.mockReturnValue({ code: "ABC123" });
    mocks.joinCode.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    show();
    expect(document.body.textContent).toContain(
      "Couldn’t check this event code",
    );
    expect(document.body.textContent).not.toMatch(
      /private diagnostic|Code not found/,
    );
    mocks.joinCode.mockReturnValue({ state: "loading" });
    act(() => button("Retry").click());
    expect(document.body.textContent).toContain("Checking event code");
    mocks.joinCode.mockReturnValue({ state: "resolved", publicCode: "ABC123" });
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
    mocks.joinCode.mockReturnValue({ state: "notFound" });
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
      settings: { enabled: true, inApp: all, push: all },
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

const qualifier = {
  ...event,
  tournament: {
    ...event.tournament,
    visibility: "private",
    registrationFields: { publisher: "optional", eligibility: "required" },
  },
  joinAccess: { invited: true, canClaim: false },
};
function showJoin() {
  act(() => root.render(<JoinScreen />));
}
test("a private join draft survives only the same verified viewer and submits with the invitation revision", async () => {
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: qualifier,
    registration: {
      _id: "previous",
      entryStatus: "cancelled",
      admissionRevision: "rev2",
    },
  });
  showJoin();
  const publisher = () =>
    document.querySelector<HTMLInputElement>(
      'input[aria-label="Publisher ID"]',
    );
  const check = () => document.querySelector<HTMLElement>('[role="checkbox"]');
  act(() => {
    const field = publisher()!;
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, " A-PRIVATE ");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  act(() => check()!.click());
  network(false);
  mocks.joinCode.mockReturnValueOnce({ state: "unverified" });
  mocks.access.mockReturnValueOnce({ state: "unverified", event: null });
  showJoin();
  expect(button("Back to tournaments")).toBeTruthy();
  expect(publisher()).toBeNull();
  expect(check()).toBeNull();
  expect(document.body.textContent).not.toMatch(
    /Fixture|Register for this event/,
  );
  network(true);
  showJoin();
  expect(publisher()?.value).toBe(" A-PRIVATE ");
  expect(check()?.textContent).toContain("☑");
  expect(mocks.write).not.toHaveBeenCalled();
  mocks.write.mockRejectedValueOnce(new Error("Check the latest entry"));
  await act(async () => button("Register for this event").click());
  expect(mocks.write).toHaveBeenCalledOnce();
  expect(getFunctionName(mocks.write.mock.calls[0][0])).toBe(
    "tournaments/registrations:registerSelf",
  );
  expect(mocks.write.mock.calls[0][1]).toEqual({
    tournamentId: "event",
    inviteCode: "ABCDEFGHJK",
    expectedRevision: "rev2",
    answers: { publisherId: "A-PRIVATE", eligible: true },
  });
  expect(mocks.open).not.toHaveBeenCalled();
  expect(publisher()?.value).toBe(" A-PRIVATE ");
  network(false);
  showJoin();
  network(false, null, "b");
  showJoin();
  expect(document.querySelector("input")).toBeNull();
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: qualifier,
    registration: null,
  });
  network(true, "other", "b");
  showJoin();
  expect(publisher()?.value).toBe("");
  expect(check()?.textContent).toContain("☐");
  expect(mocks.write).toHaveBeenCalledOnce();
});

test("private answers and confirmations close across gaps, revoked reads and viewer changes", async () => {
  const roster = {
    ...qualifier,
    tournament: { ...qualifier.tournament, format: "registration only" },
  };
  mocks.access.mockReturnValue({
    state: "ready",
    event: roster,
    registration: {
      _id: "seat",
      entryStatus: "confirmed",
      participationStatus: "active",
    },
  });
  const record = {
    answerId: "answer",
    revision: 1,
    answers: { publisherId: "PRIVATE-A" },
    shared: false,
  };
  mocks.settings.mockReturnValue(record);
  showJoin();
  await act(async () => button("My registration details").click());
  expect(document.body.textContent).toContain("PRIVATE-A");
  await act(async () => button("Delete answers").click());
  expect(button("Confirm deletion")).toBeTruthy();
  mocks.settings.mockClear();
  network(false);
  showJoin();
  expect(document.body.textContent).not.toMatch(
    /PRIVATE-A|registered|Confirm deletion|Cancel registration|Share with/,
  );
  expect(mocks.settings).not.toHaveBeenCalled();
  network(true);
  showJoin();
  expect(document.body.textContent).not.toMatch(/PRIVATE-A|Confirm deletion/);
  await act(async () => button("My registration details").click());
  expect(document.body.textContent).toContain("PRIVATE-A");
  mocks.settings.mockReturnValue(null);
  showJoin();
  expect(document.body.textContent).not.toMatch(
    /PRIVATE-A|registration details|Share with/,
  );
  mocks.settings.mockReturnValue({
    ...record,
    answerId: "new-answer",
    answers: { publisherId: "PRIVATE-NEW" },
  });
  showJoin();
  expect(button("My registration details")).toBeTruthy();
  expect(document.body.textContent).not.toContain("PRIVATE-NEW");
  network(false, null, "b");
  showJoin();
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: roster,
    registration: null,
  });
  network(true, "other", "b");
  showJoin();
  expect(document.body.textContent).not.toMatch(
    /PRIVATE-A|PRIVATE-NEW|My registration details|Hide registration details|Cancel registration/,
  );
  expect(
    document.querySelector<HTMLInputElement>('input[aria-label="Publisher ID"]')
      ?.value,
  ).toBe("");
  expect(mocks.write).not.toHaveBeenCalled();
});

test("a new admission revision and a revoked Claim cannot reuse a stale join decision", () => {
  const cancelled = (admissionRevision: string) =>
    mocks.access.mockReturnValue({
      state: "notRegistered",
      event: qualifier,
      registration: {
        _id: "same",
        entryStatus: "cancelled",
        admissionRevision,
      },
    });
  cancelled("v1");
  showJoin();
  const check = () => document.querySelector<HTMLElement>('[role="checkbox"]');
  act(() => check()!.click());
  expect(check()?.textContent).toContain("☑");
  network(false);
  showJoin();
  cancelled("v2");
  network(true);
  showJoin();
  expect(check()?.textContent).toContain("☐");
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: { ...qualifier, joinAccess: { invited: true, canClaim: true } },
    registration: null,
  });
  showJoin();
  expect(button("Claim your seat")).toBeTruthy();
  network(false);
  showJoin();
  expect(document.body.textContent).not.toContain("Claim your seat");
  mocks.access.mockReturnValue({ state: "notFound" });
  network(true);
  showJoin();
  expect(document.body.textContent).toContain("Code not found");
  expect(document.body.textContent).not.toMatch(
    /Claim your seat|Fixture|Register for this event/,
  );
  expect(mocks.write).not.toHaveBeenCalled();
});

test("a failed private read drops the deletion prompt and never repeats a decision across sessions", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.access.mockReturnValue({
      state: "ready",
      event: {
        ...qualifier,
        tournament: { ...qualifier.tournament, format: "registration only" },
      },
      registration: {
        _id: "seat",
        entryStatus: "confirmed",
        admissionRevision: "v1",
      },
    });
    const record = {
      answerId: "answer",
      revision: 1,
      answers: { publisherId: "PRIVATE-A" },
      shared: false,
    };
    mocks.settings.mockReturnValue(record);
    showJoin();
    await act(async () => button("My registration details").click());
    await act(async () => button("Delete answers").click());
    expect(document.body.textContent).toContain("PRIVATE-A");
    expect(button("Confirm deletion")).toBeTruthy();
    mocks.settings.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    showJoin();
    expect(document.body.textContent).not.toMatch(
      /PRIVATE-A|private diagnostic|Confirm deletion/,
    );
    expect(button("Cancel registration")).toBeTruthy();
    mocks.settings.mockReturnValue(undefined);
    await act(async () => button("Check saved answers").click());
    expect(document.body.textContent).toContain("Checking for saved answers");
    mocks.settings.mockReturnValue(record);
    showJoin();
    expect(document.body.textContent).not.toMatch(/PRIVATE-A|Confirm deletion/);
    await act(async () => button("My registration details").click());
    const pending = Promise.withResolvers<void>();
    mocks.write.mockReturnValueOnce(pending.promise);
    await act(async () => button("Share with organization owners").click());
    expect(mocks.write).toHaveBeenCalledOnce();
    expect(mocks.write.mock.calls[0][1]).toEqual({
      registrationId: "seat",
      answerId: "answer",
      revision: 1,
      decision: "share",
    });
    network(true, "new-session", "a");
    showJoin();
    expect(document.body.textContent).not.toMatch(
      /PRIVATE-A|Hide registration details|Confirm deletion/,
    );
    await act(async () => pending.reject(new Error("late refusal")));
    expect(document.body.textContent).not.toMatch(
      /PRIVATE-A|late refusal|Could not update details/,
    );
    expect(mocks.write).toHaveBeenCalledOnce();
  } finally {
    quiet.mockRestore();
  }
});

test("a device permission failure survives a same-session refresh while the device list stays hidden", async () => {
  mocks.notificationCode.mockReturnValue(undefined);
  mocks.settings.mockImplementation((query, args) =>
    getFunctionName(query) === "push:devices" && args !== "skip"
      ? [{ id: "phone", current: true, environment: "private-fixture" }]
      : undefined,
  );
  const show = () => act(async () => root.render(<NotificationsScreen />));
  await show();
  expect(document.body.textContent).toContain("private-fixture");
  let fail!: () => void;
  mocks.syncDevice.mockReturnValueOnce(
    new Promise((_, reject) => {
      fail = () => reject(new Error("fixture"));
    }),
  );
  await act(async () => button("Enable on this phone").click());
  mocks.connection.mockReturnValue({
    scope: "session",
    subject: "a",
    live: false,
    status: "checking",
  });
  await show();
  await act(async () => fail());
  expect(document.body.textContent).not.toMatch(
    /private-fixture|Enable on this phone|Could not update/,
  );
  network(true);
  await show();
  expect(document.body.textContent).toContain("Could not update this device");
  expect(mocks.syncDevice).toHaveBeenCalledOnce();
  network(true, "other", "b");
  await show();
  expect(document.body.textContent).not.toContain(
    "Could not update this device",
  );
});

test("free registration sends the cancelled Guest filing shown at review", async () => {
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: {
      ...qualifier,
      joinAccess: {
        ...qualifier.joinAccess,
        cancelledGuestFiling: "guest-review",
      },
    },
    registration: null,
  });
  showJoin();
  act(() => document.querySelector<HTMLElement>('[role="checkbox"]')!.click());
  await act(async () => button("Register for this event").click());
  expect(mocks.write.mock.calls[0][1]).toMatchObject({
    expectedCancelledFiling: "guest-review",
    answers: { eligible: true },
  });
});
