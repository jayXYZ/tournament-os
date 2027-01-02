// Exercise the actual route and editor with DOM-backed native primitives.
// This checks state, labels and actions. Device geometry and gestures still
// need the Maestro runs.
import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { fixtureCatalog } from "../../../packages/shared/src/decklist.fixture";
import { reviewAfter } from "@paper-pairings/shared/decklist-coverage";
import { getFunctionName, type FunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Action } from "@/components/player/controls";
import { previewDecklist } from "@/lib/decklist";
import TournamentScreen, {
  EventScreen,
} from "@/app/(tabs)/(home)/tournaments/[code]";

vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => mocks.network(),
}));
const mocks = vi.hoisted(() => ({
  network: vi.fn(),
  register: vi.fn(),
  cancel: vi.fn(),
  seat: vi.fn(),
  dimensions: { width: 390, fontScale: 1 },
  access: vi.fn(),
  shared: vi.fn(),
  params: vi.fn(),
  publishTabTournament: vi.fn(),
  setParams: vi.fn(),
  dismissTo: vi.fn(),
  push: vi.fn(),
  appAuth: vi.fn(),
  connection: vi.fn(),
  focused: vi.fn(),
  pill: vi.fn(),
  announce: vi.fn(),
  setOptions: vi.fn(),
  auth: vi.fn(),
  current: vi.fn(),
  saved: vi.fn(),
  pages: vi.fn(),
  previous: vi.fn(),
  catalog: vi.fn(),
  standings: vi.fn(),
  history: vi.fn(),
  submit: vi.fn(),
  drop: vi.fn(),
  report: vi.fn(),
  clock: vi.fn(),
}));
vi.mock("convex/react", async (original) => ({
  ...(await original<typeof import("convex/react")>()),
  useConvexConnectionState: mocks.connection,
  useConvexAuth: () => ({ isAuthenticated: true }),
  usePaginatedQuery: mocks.pages,
  useQuery: (query: FunctionReference<"query">, args: unknown) => {
    const name = getFunctionName(query);
    if (name === "cardCatalog:latest") return mocks.catalog();
    if (name === "tournaments/decklists:getMyPreviousDecklist")
      return args === "skip" ? undefined : mocks.previous(args);
    if (
      name !== "tournaments/publicResults:listPublicDecklists" &&
      name !== "tournaments/player:getOpponentDecklist" &&
      name !== "tournaments/publicResults:getPublicDecklist"
    )
      throw new Error("Unexpected query " + name);
    return mocks.shared(query, args);
  },
}));
vi.mock("react-native", async (original) => ({
  ...(await original<typeof import("react-native")>()),
  useWindowDimensions: () => mocks.dimensions,
  Platform: {
    ...(await original<typeof import("react-native")>()).Platform,
    OS: "ios",
  },
  AccessibilityInfo: { announceForAccessibility: mocks.announce },
}));
vi.mock("@clerk/expo", () => ({ useAuth: mocks.auth }));
vi.mock("expo-router", () => ({
  useIsFocused: mocks.focused,
  useLocalSearchParams: mocks.params,
  useRouter: () => ({
    setParams: mocks.setParams,
    dismissTo: mocks.dismissTo,
    push: mocks.push,
  }),
  useNavigation: () => ({ setOptions: mocks.setOptions }),
}));
vi.mock("@/lib/tab-tournament", () => ({
  usePublishTabTournament: mocks.publishTabTournament,
}));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: mocks.appAuth }));
vi.mock("@/lib/client-clock", async () => {
  const { createClock, useDeckClock } = await import("@paper-pairings/core");
  const clock = createClock({
    isVisible: () => true,
    subscribe: () => () => {},
  });
  return {
    useClientClock: mocks.clock,
    useDeckClock: () => useDeckClock(clock, mocks.clock()),
  };
});
vi.mock("expo-web-browser", () => ({ openBrowserAsync: vi.fn() }));
vi.mock("@/components/join-event-view", async (original) => {
  const { JoinEventView } =
    await original<typeof import("@/components/join-event-view")>();
  return {
    JoinEventView: (props: React.ComponentProps<typeof JoinEventView>) =>
      props.event.tournament.format === "registration only" ? (
        <JoinEventView {...props} />
      ) : (
        <div>Join</div>
      ),
  };
});
vi.mock("@/components/sign-in-button", () => ({
  SignInButton: ({ label = "Sign in" }: { label?: string }) => (
    <button>{label}</button>
  ),
}));
vi.mock("@/components/unverified-viewer-shell", () => ({
  UnverifiedViewerShell: () => null,
}));
vi.mock("@/components/round-timer-pill", () => ({
  RoundTimerPill: mocks.pill,
}));
vi.mock("@/components/toast", () => ({
  Toast: () => null,
  useToast: () => ({ show: vi.fn() }),
}));
vi.mock("@/components/player/controls", async (original) => {
  const controls =
    await original<typeof import("@/components/player/controls")>();
  return { ...controls, Action: vi.fn(controls.Action) };
});
vi.mock("@/lib/decklist", async (original) => {
  const decklist = await original<typeof import("@/lib/decklist")>();
  return {
    ...decklist,
    previewDecklist: vi.fn(decklist.previewDecklist),
  };
});
vi.mock("@/lib/typography", () => ({ useNumeralFont: () => null }));
vi.mock("@/components/hold-button", () => ({
  HoldButton: ({
    disabled,
    onConfirm,
    label,
  }: {
    disabled: boolean;
    onConfirm: () => Promise<void>;
    label: string;
  }) => (
    <button
      role="button"
      disabled={disabled}
      onClick={() => void onConfirm().catch(() => undefined)}
    >
      {label}
    </button>
  ),
}));
vi.mock("@paper-pairings/core", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@paper-pairings/core")>()),
  useFeePreview: () => null,
  useMyEntryOrder: () => null,
  useMySeat: () => mocks.seat(),
  useMissedCheckIn: () => null,
  useMyRegistration: () => ({ _id: "reg", admissionRevision: "r1" }),
  usePlayerTournamentAccess: mocks.access,
  useMyCurrentMatch: mocks.current,
  useMyDecklist: mocks.saved,
  useLatestStandings: mocks.standings,
  useMyMatchHistory: mocks.history,
}));
vi.mock("@paper-pairings/core/card-catalog", () => ({
  createPreviewCache: vi.fn(),
  useCardCatalog: mocks.catalog,
}));
vi.mock("@paper-pairings/core/player-writes", () => ({
  useLivePlayerWrite:
    () => (mutation: FunctionReference<"mutation">, args: unknown) => {
      const name = getFunctionName(mutation);
      if (name === "tournaments/registrations:registerSelf")
        return mocks.register(args);
      if (name === "tournaments/registrations:cancelMyRegistration")
        return mocks.cancel(args);
      throw new Error("Unexpected write " + name);
    },
  useDropSelf: () => mocks.drop,
  useReportResult: () => mocks.report,
  // A new function each render, as in the app.
  useSubmitMyDecklist:
    () =>
    (...args: unknown[]) =>
      mocks.submit(...args),
}));

let root: Root;
const access = {
  state: "ready",
  registration: { _id: "reg" },
  event: {
    tournament: {
      _id: "event",
      startDate: Date.parse("2027-03-14T14:30Z"),
      timeZone: "America/New_York",
      venue: {
        name: "Library",
        street: "1 Elm",
        city: "Rye",
        region: "NY",
        postalCode: "",
        country: "US",
      },
      publicCode: "ABC123",
      decklistRequired: true,
      lifecycle: "upcoming",
      registration: "open",
    },
    publication: {
      pairings: true,
      standings: true,
      standingsOpen: true,
      decklists: { timing: "completion", audience: "event", canView: false },
    },
  },
};
const match = {
  kind: "match",
  tournament: { lifecycle: "in_progress" },
  myRegistrationId: "reg",
  myRegistrationStatus: "active",
  match: { _id: "m1", bestOf: 3, allowDraws: true, matchStatus: "upcoming" },
  me: { isBye: false },
  round: { roundName: "Round 1" },
  dropToken: "first",
  dropWouldConcede: true,
};
const saved = {
  format: "standard",
  dataVersion: fixtureCatalog.version,
  enforceDecklistLegality: true,
  check: null,
  registrationId: "reg",
  decklist: null,
  revision: 0,
  submissionOpen: true,
  deadline: 1000,
  timeZone: "America/New_York",
};

function render() {
  act(() => root.render(<TournamentScreen />));
}
function button(label: string) {
  const el = Array.from(
    document.querySelectorAll<HTMLElement>("[role=button],[role=tab]"),
  ).find((el) => el.textContent === label);
  if (!el)
    throw new Error("Missing " + label + " in " + document.body.textContent);
  return el;
}
async function tap(label: string) {
  await act(async () => button(label).click());
}
const initialDraw = "Submit intentional draw (0–0–3)";
async function enterWin() {
  const stepper = document.querySelector('[aria-label="Game wins for You"]');
  // The last two children are the upper and lower touch targets.
  const increment = stepper?.lastElementChild?.previousElementSibling;
  if (!(increment instanceof HTMLElement))
    throw new Error("Missing win control");
  await act(async () => increment.click());
  expect(document.body.textContent).toContain("1–0–0");
}
function input(name: string) {
  const field = document.querySelector<HTMLInputElement>(
    'input[aria-label="' + name + '"]',
  );
  if (!field) throw new Error("Missing input " + name);
  return field;
}
function type(name: string, value: string) {
  const field = input(name);
  act(() => {
    Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )!.set!.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => {
  vi.resetAllMocks();
  mocks.network.mockReturnValue({
    live: true,
    scope: "test-session",
    subject: "a",
    status: "live",
  });
  mocks.dimensions.fontScale = 1;
  mocks.focused.mockReturnValue(true);
  mocks.pill.mockReturnValue(null);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
  mocks.connection.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: true,
  });
  mocks.auth.mockReturnValue({ userId: "a" });
  mocks.params.mockReturnValue({ code: "ABC123" });
  mocks.appAuth.mockReturnValue({ user: {}, loading: false });
  mocks.access.mockReturnValue(access);
  mocks.current.mockReturnValue(match);
  mocks.catalog.mockReturnValue(fixtureCatalog);
  mocks.saved.mockReturnValue(saved);
  mocks.clock.mockReturnValue(500);
  mocks.standings.mockReturnValue(null);
  mocks.history.mockReturnValue([]);
  render();
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

test("a released round with no ranked players is distinct from a hold", async () => {
  await tap("Standings");
  expect(document.body.textContent).toContain("No standings yet");
  mocks.standings.mockReturnValue({ roundNumber: 2, rows: [] });
  render();
  expect(document.body.textContent).toContain("After round 2");
  expect(document.body.textContent).toContain("No players hold a placement.");
  expect(document.body.textContent).not.toContain("No standings yet");
  disconnect();
  expect(document.body.textContent).toContain("Offline");
  expect(document.body.textContent).not.toMatch(
    /After round 2|No players hold a placement|No standings yet/,
  );
  mocks.standings.mockReturnValue(undefined);
  reconnect();
  expect(document.body.textContent).toContain("Loading standings");
  expect(document.body.textContent).not.toMatch(
    /After round 2|No players hold a placement|No standings yet/,
  );
  mocks.standings.mockReturnValue(null);
  render();
  expect(document.body.textContent).toContain("No standings yet");
  expect(document.body.textContent).not.toContain("After round 2");
});

test("all player panels share the registered tournament with native tabs", async () => {
  expect(mocks.publishTabTournament).toHaveBeenLastCalledWith("ABC123");
  await tap("Standings");
  expect(mocks.publishTabTournament).toHaveBeenLastCalledWith("ABC123");
  mocks.access.mockReturnValue({ state: "notFound" });
  render();
  expect(mocks.publishTabTournament).toHaveBeenLastCalledWith(undefined);
});

test("the same table appears on Match after each release and stays hidden during holds", () => {
  for (const number of [4, 5]) {
    const current = {
      ...match,
      round: { roundNumber: number, roundName: `Round ${number}` },
      match: { ...match.match, _id: `new-${number}`, tableNumber: 37 },
    };
    mocks.current.mockReturnValue({ ...current, kind: "pairings_pending" });
    render();
    expect(document.body.textContent).not.toContain("Table 37");
    mocks.current.mockReturnValue(current);
    render();
    expect(document.body.textContent).toContain("Table 37");
    expect(document.body.textContent).not.toMatch(
      /fixed table|accessible|reservation/i,
    );
    expect(mocks.announce).toHaveBeenLastCalledWith(
      `Round ${number} · Table 37`,
    );
  }
});

test("a live release reaches Standings once, opens Match and retires on account change", async () => {
  expect(mocks.announce).not.toHaveBeenCalled();
  await tap("Standings");
  const published = {
    ...match,
    round: { roundNumber: 4, roundName: "Round 4" },
    match: { ...match.match, _id: "new", tableNumber: 7 },
  };
  mocks.current.mockReturnValue({
    ...published,
    kind: "pairings_pending",
    match: { ...published.match, tableNumber: 101 },
  });
  render();
  expect(document.body.textContent).not.toContain("Table 101");
  expect(mocks.announce).not.toHaveBeenCalled();
  mocks.current.mockReturnValue({ ...published, kind: "pairings_pending" });
  render();
  expect(document.body.textContent).not.toContain("View match");
  mocks.current.mockReturnValue(published);
  render();
  expect(mocks.announce).toHaveBeenCalledExactlyOnceWith("Round 4 · Table 7");
  expect(document.body.textContent).toContain("Round 4 · Table 7");
  await tap("View match");
  expect(document.body.textContent).not.toContain("No standings yet");
  await tap("Standings");
  expect(document.body.textContent).not.toContain("View match");
  mocks.current.mockReturnValue({
    ...published,
    me: { isBye: true },
    match: { ...published.match, _id: "bye", matchStatus: "completed" },
  });
  render();
  expect(mocks.announce).toHaveBeenCalledTimes(2);
  expect(mocks.announce).toHaveBeenLastCalledWith("Round 4 · You have a bye");
  mocks.auth.mockReturnValue({ userId: "b" });
  render();
  expect(document.body.textContent).not.toContain("View match");
  expect(mocks.announce).toHaveBeenCalledTimes(2);
});

test("a fresh observation after reconnect keeps the same score form and never replays an alert", async () => {
  await enterWin();
  const form = button("Hold to submit result");
  // The life tracker passes the same arguments to share this subscription.
  expect(mocks.current).toHaveBeenLastCalledWith("event", 1);
  mocks.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 2,
  });
  mocks.current.mockReturnValue(undefined);
  render();
  expect(mocks.current).toHaveBeenLastCalledWith("event", 2);
  expect(button("Hold to submit result")).toBe(form);
  mocks.current.mockReturnValue(match);
  render();
  expect(button("Hold to submit result")).toBe(form);
  expect(document.body.textContent).toContain("1–0–0");
  expect(mocks.announce).not.toHaveBeenCalled();
});

test("a failed match subscription leaves Standings in place and offers retry on Match", async () => {
  await tap("Standings");
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.current.mockImplementation(() => {
      throw new ConvexError("Refresh match");
    });
    render();
    expect(document.body.textContent).toContain("No standings yet");
    expect(document.body.textContent).not.toContain("Refresh match");
    await tap("Match");
    expect(document.body.textContent).toContain("Refresh match");
    mocks.current.mockReturnValue(match);
    await tap("Retry");
    expect(document.body.textContent).toContain(initialDraw);
  } finally {
    quiet.mockRestore();
  }
});

test("tab changes preserve scores only for the same match and show released results", async () => {
  await enterWin();
  await tap("Standings");
  expect(document.body.textContent).toContain("No standings yet");
  const row = {
    matchPoints: 3,
    matchWins: 1,
    matchLosses: 0,
    matchDraws: 0,
    opponentMatchWinPct: 0.5,
    gameWinPct: 1,
    opponentGameWinPct: 0.75,
  };
  mocks.standings.mockReturnValue({
    roundNumber: 1,
    rows: [
      { ...row, rank: 1, name: "Alice" },
      {
        ...row,
        rank: 2,
        name: "Bob",
        isMe: true,
        playoffStatus: "eliminated",
        eliminatedInRoundNumber: 4,
      },
    ],
  });
  render();
  await tap("Find my row");
  expect(document.body.textContent).toContain("After round 1");
  expect(document.body.textContent).toContain("#2 · Bob (you)");
  expect(document.body.textContent).toContain("Bob (you) · Eliminated R4");
  expect(document.body.textContent).not.toContain("Missed cut");
  expect(document.body.textContent).not.toContain("Alice");
  mocks.history.mockReturnValue([
    { roundNumber: 1, result: "pending" },
    {
      roundNumber: 2,
      result: "loss",
      resultKind: "concession",
      myGameLosses: 2,
    },
  ]);
  await tap("History");
  expect(document.body.textContent).toContain("Unreported");
  expect(document.body.textContent).toContain("Loss · 0–2 · You conceded");
  await tap("Match");
  expect(document.body.textContent).toContain("1–0–0");
  mocks.current.mockReturnValue({
    ...match,
    match: { ...match.match, _id: "m2" },
  });
  render();
  expect(document.body.textContent).toContain(initialDraw);
});

test("cancel, changed warning and double activation require a fresh drop decision", async () => {
  await tap("History");
  await tap("Drop from event");
  expect(document.body.textContent).toContain("report the real result first");
  await tap("Stay in");
  await tap("Drop from event");
  mocks.current.mockReturnValue({
    ...match,
    kind: "pairings_pending",
    dropToken: "held",
  });
  render();
  expect(document.body.textContent).not.toContain("Confirm drop");
  expect(mocks.drop).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Your event changed.");
  await tap("Drop from event");
  expect(document.body.textContent).toContain("dropping now concedes it");
  expect(document.body.textContent).not.toContain(
    "report the real result first",
  );
  await tap("Confirm drop");
  await tap("Match");
  await tap("History");
  await retryMatch({ ...match, kind: "pairings_pending", dropToken: "held" });
  await tap("Dropping…");
  expect(mocks.drop).toHaveBeenCalledExactlyOnceWith({
    tournamentId: "event",
    expectedDropToken: "held",
  });
});

test("a stale drop warning clears when the event ends", async () => {
  await tap("History");
  await tap("Drop from event");
  mocks.current.mockReturnValue({ ...match, dropToken: "replacement" });
  render();
  expect(document.body.textContent).toContain("Your event changed.");

  mocks.current.mockReturnValue({
    ...match,
    kind: "between_rounds",
    tournament: { lifecycle: "completed" },
    dropToken: undefined,
  });
  render();
  expect(document.body.textContent).not.toContain("Your event changed.");
  expect(document.body.textContent).not.toContain("Drop from event");
  expect(mocks.drop).not.toHaveBeenCalled();
});

async function build() {
  await tap("Deck");
  await tap("Build decklist");
  await tap("Add maindeck card");
  type("Maindeck card 1 name", "Forest");
  type("Maindeck card 1 quantity", "60");
  await tap("Add sideboard card");
  type("Sideboard card 1 name", "Island");
}

// Whether the Deck panel is mounted, and so holding its subscriptions.
function readsDeck() {
  mocks.saved.mockClear();
  render();
  return mocks.saved.mock.calls.length > 0;
}

test("leaving Deck ends its reads unless a draft would be lost", async () => {
  await tap("Deck");
  expect(readsDeck()).toBe(true);
  await tap("Match");
  expect(readsDeck()).toBe(false);
  await tap("Deck");
  mocks.focused.mockReturnValue(false);
  render();
  expect(readsDeck()).toBe(false);
  mocks.focused.mockReturnValue(true);
  render();
  expect(readsDeck()).toBe(true);

  await build();
  await tap("Match");
  expect(readsDeck()).toBe(true);
  // The draft opens offline too, where the saved version can't be read again.
  disconnect();
  mocks.saved.mockReturnValue(undefined);
  render();
  await tap("Deck");
  expect(input("Maindeck card 1 name").value).toBe("Forest");
  mocks.saved.mockReturnValue(saved);
  reconnect();

  // A save started here finishes on another tab, then lets the panel go.
  let finish!: () => void;
  mocks.submit.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await tap("Submit decklist");
  await tap("Match");
  await act(async () => finish());
  expect(readsDeck()).toBe(true);
  mocks.saved.mockReturnValue({
    ...saved,
    revision: 1,
    decklist: { maindeck: [{ name: "Forest", quantity: 60 }], sideboard: [] },
  });
  render();
  expect(readsDeck()).toBe(false);
  await tap("Deck");
  expect(document.body.textContent).toContain("Saved decklist");
});

test("another native tab pauses standings, history and the round clock, and keeps entries", async () => {
  await enterWin();
  await build();
  await tap("Match");
  expect(mocks.pill.mock.lastCall?.[0].visible).toBe(true);
  await tap("Standings");
  expect(mocks.pill.mock.lastCall?.[0].visible).toBe(false);
  mocks.focused.mockReturnValue(false);
  render();
  mocks.standings.mockClear();
  render();
  expect(mocks.standings).not.toHaveBeenCalled();
  mocks.focused.mockReturnValue(true);
  render();
  expect(mocks.standings).toHaveBeenCalled();
  await tap("History");
  mocks.focused.mockReturnValue(false);
  render();
  mocks.history.mockClear();
  render();
  expect(mocks.history).not.toHaveBeenCalled();
  mocks.focused.mockReturnValue(true);
  render();
  expect(mocks.history).toHaveBeenCalled();
  await tap("Match");
  expect(document.body.textContent).toContain("1–0–0");
  mocks.focused.mockReturnValue(false);
  render();
  expect(mocks.pill.mock.lastCall?.[0].visible).toBe(false);
  mocks.focused.mockReturnValue(true);
  render();
  await tap("Deck");
  expect(input("Maindeck card 1 name").value).toBe("Forest");
});

test("an iOS text size change keeps the unsaved deck and card entries", async () => {
  await build();
  type("Deck name", "Travel deck");
  const field = input("Deck name");
  mocks.dimensions.fontScale = 2;
  render();
  expect(input("Deck name")).not.toBe(field);
  expect(input("Deck name").value).toBe("Travel deck");
  expect(input("Maindeck card 1 name").value).toBe("Forest");
  expect(input("Maindeck card 1 quantity").value).toBe("60");
  expect(input("Sideboard card 1 name").value).toBe("Island");
  expect(mocks.submit).not.toHaveBeenCalled();
});

test("typing in one card row re-renders no other row", async () => {
  await build();
  act(() => button("Add maindeck card").click());
  const action = vi.mocked(Action).mockClear();
  type("Maindeck card 2 name", "Plains");
  const rows = action.mock.calls.map(([props]) => props.accessibilityLabel);
  expect(rows).toContain("Remove Maindeck card 2");
  expect(rows).not.toContain("Remove Maindeck card 1");
  expect(rows).not.toContain("Remove Sideboard card 1");
  expect(input("Maindeck card 2 name").value).toBe("Plains");
});

test("a keystroke checks the list once, after the letter shows", async () => {
  await build();
  const check = vi.mocked(previewDecklist).mockClear();
  type("Sideboard card 1 name", "Islands");
  expect(check).toHaveBeenCalledOnce();
  expect(check.mock.calls[0][0].sideboard[0].name).toBe("Islands");
  type("Deck name", "Travel deck");
  expect(check).toHaveBeenCalledOnce();
});

test("a new catalog changes the preview and saved read within the current minute", async () => {
  const released = fixtureCatalog.updatedAt;
  const minute = Math.floor(released / 60000) * 60000;
  vi.useFakeTimers();
  try {
    vi.setSystemTime(released + 1000);
    mocks.clock.mockReturnValue(minute);
    mocks.saved.mockReturnValue({ ...saved, deadline: minute + 60000 });
    mocks.catalog.mockReturnValue(null);
    await build();
    type("Sideboard card 1 name", "Badgermole Cub");
    expect(document.body.textContent).toContain("Card data is unavailable");
    mocks.catalog.mockReturnValue(fixtureCatalog);
    render();
    expect(document.body.textContent).toContain("Correct these violations");
    expect(document.body.textContent).not.toContain("Card updates are delayed");
    expect(mocks.saved).toHaveBeenLastCalledWith("event", released);
    expect(input("Sideboard card 1 name").value).toBe("Badgermole Cub");
    expect(mocks.submit).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("the preview expires mid-minute without closing submissions early", async () => {
  const expires = fixtureCatalog.updatedAt + reviewAfter;
  const minute = Math.floor(expires / 60000) * 60000;
  vi.useFakeTimers();
  try {
    vi.setSystemTime(expires - 1000);
    mocks.clock.mockReturnValue(minute);
    mocks.saved.mockReturnValue({ ...saved, deadline: minute + 60000 });
    await build();
    type("Sideboard card 1 name", "Badgermole Cub");
    expect(document.body.textContent).toContain("Correct these violations");
    act(() => {
      vi.advanceTimersByTime(1001);
    });
    expect(document.body.textContent).toContain("Card updates are delayed");
    expect(document.body.textContent).toContain("Submissions open");
    expect(mocks.saved).toHaveBeenLastCalledWith("event", expires);
    expect(mocks.submit).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test.each(["failure", "age", "policy"])(
  "legality refusals clear without edits after a %s change",
  async (change) => {
    const delayed = fixtureCatalog.updatedAt + reviewAfter;
    mocks.clock.mockReturnValue(delayed - 60000);
    const current = { ...saved, deadline: delayed + 60000 };
    mocks.saved.mockReturnValue(current);
    await build();
    type("Sideboard card 1 name", "Badgermole Cub");
    expect(document.body.textContent).toContain("is banned in this format");
    mocks.submit.mockRejectedValueOnce(
      new ConvexError({
        code: "DECKLIST_REFUSED",
        status: "illegal",
        rules: ["banned"],
      }),
    );
    await tap("Submit decklist");
    expect(document.body.textContent).toContain("Submission blocked");
    if (change === "age") mocks.clock.mockReturnValue(delayed);
    if (change === "failure")
      mocks.catalog.mockReturnValue({ ...fixtureCatalog, delayed: true });
    if (change === "policy")
      mocks.saved.mockReturnValue({
        ...current,
        enforceDecklistLegality: false,
      });
    render();
    expect(document.body.textContent).not.toContain("Submission blocked");
    if (change !== "policy")
      expect(document.body.textContent).toContain("Card updates are delayed");
    expect(document.body.textContent).toContain(
      "submit this list for staff review",
    );
    expect(input("Sideboard card 1 name").value).toBe("Badgermole Cub");
    await tap("Submit decklist");
    expect(mocks.submit).toHaveBeenCalledTimes(2);
    expect(mocks.submit.mock.calls[1]).toEqual(mocks.submit.mock.calls[0]);
    expect(document.body.textContent).toContain("Saving…");
  },
);

async function selectPreviousDeck() {
  mocks.pages.mockReturnValue({
    results: [
      {
        registrationId: "old",
        tournamentName: "Winter Cup",
        format: "modern",
        startDate: 1,
        timeZone: "UTC",
      },
    ],
    status: "Exhausted",
  });
  await tap("Use a previous decklist");
  const choice = Array.from(
    document.querySelectorAll<HTMLElement>("[role=button]"),
  ).find((el) => el.textContent.includes("Winter Cup"))!;
  await tap(choice.textContent);
}

test("a corrected previous list becomes an editable private draft, isolated across accounts", async () => {
  const companion = "Keruga, the Macrosage";
  const source = {
    deckName: "Travel deck",
    corrected: true,
    maindeck: [{ name: "Island", quantity: 60 }],
    companion,
    sideboard: [
      { name: "Badgermole Cub", quantity: 1 },
      { name: companion, quantity: 2 },
    ],
  };
  mocks.previous.mockReturnValue(source);
  await tap("Deck");
  await selectPreviousDeck();
  expect(mocks.previous).toHaveBeenCalledWith(
    expect.objectContaining({ destinationId: "reg", sourceId: "old" }),
  );
  expect(document.body.textContent).toContain("Includes staff corrections");
  await tap("Copy to draft");
  expect(mocks.submit).not.toHaveBeenCalled();
  expect(input("Deck name").value).toBe("Travel deck");
  expect(document.body.textContent).not.toContain("Use a previous decklist");
  expect(document.body.textContent).toContain("is banned in this format");
  expect(document.body.textContent).toContain("mana value 3");
  expect(input("Sideboard card 2 quantity").value).toBe("2");
  mocks.submit.mockRejectedValueOnce(
    new ConvexError({
      code: "DECKLIST_REFUSED",
      status: "illegal",
      rules: ["banned"],
    }),
  );
  await tap("Submit decklist");
  expect(document.body.textContent).toContain("Submission blocked");
  expect(mocks.submit.mock.calls[0][0]).toMatchObject({
    companion,
    sideboard: source.sideboard,
  });
  expect(mocks.submit.mock.calls[0][0].rawText).toBeUndefined();
  expect(input("Sideboard card 1 name").value).toBe("Badgermole Cub");
  // Removing the preceding row must keep the declaration on the same card.
  await act(async () =>
    document
      .querySelector<HTMLElement>('[aria-label="Remove Sideboard card 1"]')!
      .click(),
  );
  expect(input("Sideboard card 1 name").value).toBe(companion);
  type("Sideboard card 1 quantity", "3");
  expect(source.sideboard[1].quantity).toBe(2);
  expect(source.sideboard[0].name).toBe("Badgermole Cub");
  mocks.submit.mockRejectedValueOnce(new ConvexError("Closed"));
  await tap("Submit decklist");
  expect(mocks.submit.mock.calls[1][0]).toEqual({
    expectedRegistrationId: "reg",
    tournamentId: "event",
    expectedRevision: 0,
    deckName: "Travel deck",
    maindeck: source.maindeck,
    companion,
    sideboard: [{ name: companion, quantity: 3 }],
  });
  await act(async () =>
    document
      .querySelector<HTMLElement>('[aria-label="Remove Sideboard card 1"]')!
      .click(),
  );
  expect(document.body.textContent).not.toContain("Declared Companion");
  await tap("Submit decklist");
  expect(mocks.submit.mock.calls[2][0].companion).toBeUndefined();
  expect(mocks.submit.mock.calls[2][0].sideboard).toEqual([]);
  mocks.auth.mockReturnValue({ userId: "b" });
  render();
  await tap("Deck");
  expect(document.body.textContent).toContain("No decklist submitted yet.");
  expect(document.querySelector("input[value=Island]")).toBeNull();
});

test("a clean native copy leaves the current submission on file until resubmission", async () => {
  mocks.saved.mockReturnValue({
    ...saved,
    revision: 4,
    decklist: { maindeck: [{ name: "Forest", quantity: 60 }], sideboard: [] },
  });
  mocks.previous.mockReturnValue({
    maindeck: [{ name: "Island", quantity: 60 }],
    sideboard: [],
  });
  await tap("Deck");
  await selectPreviousDeck();
  expect(document.body.textContent).toContain(
    "Submitting it will replace your list on file.",
  );
  await tap("Copy to draft");
  expect(input("Maindeck card 1 name").value).toBe("Island");
  await tap("Review saved version");
  expect(document.body.textContent).toContain("60 × Forest");
  expect(mocks.submit).not.toHaveBeenCalled();
  await tap("Return to draft");
  await tap("Resubmit decklist");
  expect(mocks.submit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      expectedRevision: 4,
      maindeck: [{ name: "Island", quantity: 60 }],
    }),
  );
});

test("native requires discard before reuse and blocks a revoked source or a closed destination", async () => {
  await build();
  await tap("Review saved version");
  await tap("Discard draft");
  await tap("Keep editing");
  expect(input("Maindeck card 1 name").value).toBe("Forest");
  expect(document.body.textContent).not.toContain("Use a previous decklist");
  await tap("Review saved version");
  await tap("Discard draft");
  await tap("Confirm discard");
  mocks.previous.mockReturnValue({
    maindeck: [{ name: "Island", quantity: 60 }],
    sideboard: [],
  });
  await selectPreviousDeck();
  expect(document.body.textContent).toContain("Copy to draft");
  mocks.previous.mockReturnValue(null);
  render();
  expect(document.body.textContent).toContain("This decklist is unavailable.");
  expect(document.body.textContent).not.toContain("Copy to draft");
  mocks.saved.mockReturnValue({ ...saved, submissionOpen: false });
  render();
  expect(document.body.textContent).not.toContain("Winter Cup");
  expect(document.body.textContent).not.toContain("Use a previous decklist");
  expect(mocks.submit).not.toHaveBeenCalled();
});

test("refused submissions retain both boards, and staff edits require reviewing that specific revision", async () => {
  await build();
  await tap("History");
  await tap("Deck");
  mocks.submit.mockRejectedValueOnce(new ConvexError("Card data unavailable"));
  await tap("Submit decklist");
  expect(document.body.textContent).toContain("Card data unavailable");
  expect(mocks.submit).toHaveBeenCalledWith(
    expect.objectContaining({
      expectedRevision: 0,
      maindeck: [{ name: "Forest", quantity: 60 }],
      sideboard: [{ name: "Island", quantity: 1 }],
    }),
  );
  const next = {
    ...saved,
    revision: 1,
    decklist: {
      maindeck: [{ name: "Swamp", quantity: 60 }],
      sideboard: [],
      corrected: true,
    },
  };
  mocks.saved.mockReturnValue(next);
  render();
  await tap("Review saved version");
  expect(document.body.textContent).toContain("Swamp");
  mocks.saved.mockReturnValue({ ...next, revision: 2 });
  render();
  expect(input("Maindeck card 1 name").value).toBe("Forest");
  await tap("Resubmit decklist");
  expect(mocks.submit).toHaveBeenCalledTimes(1);
  await tap("Review latest version");
  await tap("Keep my draft to replace this version");
  await tap("Resubmit decklist");
  expect(mocks.submit).toHaveBeenLastCalledWith(
    expect.objectContaining({ expectedRevision: 2 }),
  );
  expect(document.body.textContent).toContain("Saving…");
  mocks.saved.mockReturnValue({ ...next, revision: 3 });
  render();
  expect(document.body.textContent).toContain("Saved decklist");
});

test.each(["switch", "sign-out", "seat loss"])(
  "deadline freezes draft and %s clears it",
  async (reason) => {
    await build();
    mocks.clock.mockReturnValue(1000);
    render();
    expect(input("Sideboard card 1 name").value).toBe("Island");
    expect(input("Sideboard card 1 name").readOnly).toBe(true);
    await tap("Submit decklist");
    expect(mocks.submit).not.toHaveBeenCalled();
    if (reason === "switch") mocks.auth.mockReturnValue({ userId: "b" });
    else
      mocks.access.mockReturnValue({
        ...access,
        state: reason === "sign-out" ? "signedOut" : "notRegistered",
      });
    render();
    mocks.access.mockReturnValue(access);
    render();
    await tap("Deck");
    expect(document.body.textContent).toContain("No decklist submitted yet.");
    expect(document.querySelector("input[value=Forest]")).toBeNull();
  },
);

test("read-only states keep saved boards and exceptions visible", async () => {
  mocks.saved.mockReturnValue({
    ...saved,
    submissionOpen: false,
    exception: "paper",
  });
  await tap("Deck");
  expect(document.body.textContent).toContain("Paper decklist on file");
  expect(document.body.textContent).not.toContain("Build decklist");
  mocks.saved.mockReturnValue({
    ...saved,
    submissionOpen: false,
    decklist: { maindeck: [{ name: "Island", quantity: 60 }], sideboard: [] },
  });
  render();
  expect(document.body.textContent).toContain("60 × Island");
  expect(document.body.textContent).not.toContain("Edit decklist");
});

test("a recovered feed shows current violations on a closed saved deck", async () => {
  const closed = {
    ...saved,
    submissionOpen: false,
    decklist: {
      maindeck: [{ name: "Badgermole Cub", quantity: 1 }],
      sideboard: [],
    },
  };
  mocks.saved.mockReturnValue({
    ...closed,
    check: {
      status: "unverified",
      issues: [{ rule: "unavailable", main: 1, side: 0 }],
    },
  });
  await tap("Deck");
  expect(document.body.textContent).toContain("Saved for staff review");
  mocks.saved.mockReturnValue({
    ...closed,
    check: {
      status: "illegal",
      issues: [{ rule: "banned", card: "Badgermole Cub", main: 1, side: 0 }],
    },
  });
  render();
  expect(document.body.textContent).toContain("Currently illegal");
  expect(document.body.textContent).toContain("still on file");
  expect(document.body.textContent).toContain("is banned in this format");
  expect(document.body.textContent).not.toContain("Edit decklist");
});

test("the deck query can fail and retry without discarding the draft", async () => {
  await build();
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.saved.mockImplementation(() => {
      throw new ConvexError("Try again later");
    });
    render();
    expect(document.body.textContent).toContain("Try again later");
    mocks.saved.mockReturnValue(saved);
    await tap("Retry");
    expect(input("Maindeck card 1 name").value).toBe("Forest");
  } finally {
    quiet.mockRestore();
  }
});

test("a pending deck save stays locked across query failure and retry", async () => {
  await build();
  let finish!: () => void;
  mocks.submit.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await tap("Submit decklist");
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.saved.mockImplementation(() => {
      throw new Error("unavailable");
    });
    render();
    mocks.saved.mockReturnValue(saved);
    await tap("Retry");
    expect(input("Maindeck card 1 name").readOnly).toBe(true);
    await tap("Saving…");
    expect(mocks.submit).toHaveBeenCalledTimes(1);
    await act(async () => finish());
    expect(input("Maindeck card 1 name").readOnly).toBe(true);
    mocks.saved.mockReturnValue({
      ...saved,
      revision: 1,
      decklist: { maindeck: [{ name: "Forest", quantity: 60 }], sideboard: [] },
    });
    render();
    expect(document.body.textContent).toContain("Saved decklist");
  } finally {
    quiet.mockRestore();
  }
});

test("report errors survive hidden tabs and an accepted report locks until the live result", async () => {
  let fail!: (cause: Error) => void;
  mocks.report.mockReturnValueOnce(
    new Promise<void>((_, reject) => {
      fail = reject;
    }),
  );
  await enterWin();
  await tap("Hold to submit result");
  await tap("History");
  await act(async () => fail(new Error("Check the latest result.")));
  expect(document.body.textContent).toContain("Drop from event");
  await tap("Match");
  expect(document.body.textContent).toContain("Check the latest result.");
  await tap("Hold to submit result");
  expect(document.body.textContent).not.toContain("Check the latest result.");
  expect((button("Hold to submit result") as HTMLButtonElement).disabled).toBe(
    true,
  );
  await tap("Hold to submit result");
  expect(mocks.report).toHaveBeenCalledTimes(2);
  mocks.current.mockReturnValue({
    ...match,
    match: { ...match.match, matchStatus: "completed" },
    me: { gameWins: 2, gameLosses: 0, outcome: "win" },
  });
  render();
  expect(document.body.textContent).toContain("You win 2–0");
});

async function retryMatch(next: typeof match = match) {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.current.mockImplementation(() => {
      throw new ConvexError("Refresh match");
    });
    render();
    expect(document.body.textContent).toContain("Refresh match");
    mocks.current.mockReturnValue(next);
    await tap("Retry");
  } finally {
    quiet.mockRestore();
  }
}

test("match retries keep the entry and lock through a delayed report, then clear on a structure change", async () => {
  await enterWin();
  await retryMatch();
  expect(document.body.textContent).toContain("1–0–0");
  let finish!: () => void;
  mocks.report.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await tap("Hold to submit result");
  await retryMatch();
  await tap("Hold to submit result");
  expect(mocks.report).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  await retryMatch();
  expect((button("Hold to submit result") as HTMLButtonElement).disabled).toBe(
    true,
  );
  mocks.current.mockReturnValue({
    ...match,
    match: { ...match.match, bestOf: 5 },
  });
  render();
  expect(document.body.textContent).toContain(initialDraw);
  expect(button(initialDraw).getAttribute("aria-disabled") === "true").toBe(
    false,
  );
});

test("past deck submissions stay readable after collection stops before the first visit", async () => {
  const event = {
    tournament: { ...access.event.tournament, decklistRequired: false },
    publication: { pairings: true, standings: true },
  };
  mocks.access.mockReturnValue({ ...access, event });
  render();
  expect(document.body.textContent).not.toContain("Deck");
  mocks.access.mockReturnValue({
    ...access,
    event,
    registration: { ...access.registration, decklistRevision: 1 },
  });
  mocks.saved.mockReturnValue({
    ...saved,
    submissionOpen: false,
    revision: 1,
    decklist: { maindeck: [{ name: "Island", quantity: 60 }], sideboard: [] },
  });
  render();
  await tap("Deck");
  expect(document.body.textContent).toContain("60 × Island");
  expect(document.body.textContent).not.toContain("Edit decklist");
});

test("History cannot start a drop before a delayed report reaches the live match", async () => {
  let finish!: () => void;
  mocks.report.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      finish = resolve;
    }),
  );
  await enterWin();
  await tap("Hold to submit result");
  await tap("History");
  expect(document.body.textContent).toContain("Waiting for your match result");
  expect(document.body.textContent).not.toContain("Drop from event");
  await act(async () => finish());
  await retryMatch();
  expect(document.body.textContent).not.toContain("Drop from event");
  expect(mocks.drop).not.toHaveBeenCalled();
  mocks.current.mockReturnValue({
    ...match,
    dropToken: "reported",
    dropWouldConcede: false,
    match: { ...match.match, matchStatus: "completed" },
    me: { gameWins: 2, gameLosses: 0, outcome: "win" },
  });
  render();
  await tap("Drop from event");
  expect(document.body.textContent).not.toContain("dropping now concedes it");
  await tap("Confirm drop");
  expect(mocks.drop).toHaveBeenCalledExactlyOnceWith({
    tournamentId: "event",
    expectedDropToken: "reported",
  });
});

test("an acknowledged drop blocks reporting until the live event catches up", async () => {
  await tap("History");
  await tap("Drop from event");
  await tap("Confirm drop");
  await tap("Match");
  expect(document.body.textContent).toContain("Dropping from event");
  expect(document.body.textContent).not.toContain(initialDraw);
  expect(mocks.report).not.toHaveBeenCalled();
});

test("a same-frame duplicate refusal cannot unlock the first pending save", async () => {
  await build();
  let finish!: () => void;
  mocks.submit
    .mockReturnValueOnce(
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    )
    .mockRejectedValueOnce(new Error("Already submitting."));
  const save = button("Submit decklist");
  await act(async () => {
    save.click();
    save.click();
  });
  expect(document.body.textContent).not.toContain("Already submitting.");
  expect(input("Sideboard card 1 name").readOnly).toBe(true);
  await act(async () => finish());
  expect(document.body.textContent).toContain("Saving…");
});

test("deck sharing follows the server and an account switch removes the player tabs", async () => {
  await tap("Deck");
  expect(document.body.textContent).toContain(
    "event page visitors at tournament completion",
  );
  mocks.access.mockReturnValue({
    ...access,
    event: {
      ...access.event,
      publication: {
        ...access.event.publication,
        decklists: {
          timing: "private",
          audience: "registered",
          canView: false,
        },
      },
    },
  });
  render();
  expect(document.body.textContent).toContain("Decklists stay private");
  expect(document.body.textContent).toContain(
    "Organizers can change sharing before play starts",
  );
  mocks.auth.mockReturnValue({ userId: "other" });
  mocks.access.mockReturnValue({
    ...access,
    state: "notRegistered",
    registration: null,
  });
  render();
  expect(document.body.textContent).toContain("Join");
  expect(document.querySelector("[role=tab]")).toBeNull();
  expect(document.body.textContent).not.toContain("Decklists stay private");
});

test("in-app opt-out leaves reporting available and starts and reminders never replay pairing", async () => {
  const alerts = {
    inApp: { pairing: false, round: true, reminder: true, tournament: true },
    clockStarted: false,
    reminder: false,
  };
  const current = {
    ...match,
    alerts,
    match: { ...match.match, _id: "different", tableNumber: 7 },
  };
  mocks.current.mockReturnValue(current);
  render();
  expect(mocks.announce).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Either player can report");
  mocks.current.mockReturnValue({
    ...current,
    alerts: { ...alerts, clockStarted: true },
  });
  render();
  render();
  expect(mocks.announce).toHaveBeenCalledExactlyOnceWith(
    "The round clock has started.",
  );
  mocks.current.mockReturnValue({
    ...current,
    alerts: { ...alerts, clockStarted: true, reminder: true },
  });
  render();
  render();
  expect(mocks.announce).toHaveBeenCalledTimes(2);
  expect(mocks.announce).toHaveBeenLastCalledWith(
    "Your match still needs a result.",
  );
});

test("leaving the authorized event clears its private navigation title", () => {
  mocks.access.mockReturnValue({
    ...access,
    event: {
      ...access.event,
      tournament: { ...access.event.tournament, name: "Private event" },
    },
  });
  render();
  expect(mocks.setOptions).toHaveBeenLastCalledWith({ title: "Private event" });
  act(() => root.render(null));
  expect(mocks.setOptions).toHaveBeenLastCalledWith({ title: "Tournament" });
});

test("shared lists show totals and disappear on rewind without replacing a private draft", async () => {
  await build();
  const published = {
    ...access.event,
    tournament: {
      ...access.event.tournament,
      publicCode: "ABC123",
      lifecycle: "in_progress",
    },
    publication: {
      ...access.event.publication,
      decklists: { timing: "start", audience: "event", canView: true },
    },
  };
  mocks.access.mockReturnValue({ ...access, event: published });
  mocks.saved.mockReturnValue({ ...saved, submissionOpen: false });
  mocks.shared.mockImplementation((_, args) =>
    args === "skip"
      ? undefined
      : args.code
        ? {
            name: "Alex",
            maindeck: [
              { name: "Mountain", quantity: 40 },
              { name: "Island", quantity: 20 },
            ],
            sideboard: [{ name: "Keruga, the Macrosage", quantity: 2 }],
            companion: "Keruga, the Macrosage",
          }
        : [{ code: "key", name: "Alex" }],
  );
  render();
  await tap("Decklists");
  expect(mocks.announce).toHaveBeenCalledWith("1 decklist");
  await tap("Alex");
  expect(document.body.textContent).toContain("Maindeck · 60");
  expect(document.body.textContent).toContain("40 × Mountain");
  expect(document.body.textContent).toContain("Sideboard · 2");
  expect(document.body.textContent).toContain(
    "2 × Keruga, the Macrosage · 1 declared Companion",
  );
  await tap("All players");
  await tap("Alex");
  mocks.access.mockReturnValue(access);
  mocks.saved.mockReturnValue(saved);
  render();
  expect(document.body.textContent).not.toContain("Mountain");
  expect(input("Maindeck card 1 name").value).toBe("Forest");
  expect(mocks.submit).not.toHaveBeenCalled();
});

test("an unresolved event link offers sign-in without disclosing a private closed roster", () => {
  mocks.network.mockReturnValue({
    live: true,
    scope: "public",
    subject: null,
    status: "live",
  });
  mocks.auth.mockReturnValue({ userId: null });
  mocks.appAuth.mockReturnValue({ user: null, loading: false });
  mocks.access.mockReturnValue({ state: "notFound" });
  render();
  expect(document.querySelector("button")?.textContent).toBe("Sign in");
  expect(document.body.textContent).toContain("Sign in to view this event");
  expect(document.body.textContent).not.toMatch(
    /Roster|registered|decklist|not found/i,
  );
  expect(button("Back to tournaments")).toBeTruthy();
  expect(mocks.setOptions).toHaveBeenLastCalledWith({ title: "Tournament" });
  const session = { scope: "player-session", subject: "player" };
  mocks.network.mockReturnValue({ ...session, live: true, status: "live" });
  mocks.auth.mockReturnValue({ userId: "player" });
  mocks.appAuth.mockReturnValue({ user: {}, loading: false });
  mocks.access.mockReturnValue({
    state: "ready",
    event: {
      ...access.event,
      joinAccess: { invited: false, canClaim: false },
      registeredCount: 1,
      publication: { pairings: false, standings: false },
      series: null,
      badgeGate: null,
      tournament: {
        ...access.event.tournament,
        name: "Private Roster",
        playerCapacity: 8,
        visibility: "private",
        format: "registration only",
        decklistRequired: false,
        lifecycle: "completed",
      },
    },
    registration: {
      _id: "reg",
      entryStatus: "confirmed",
      participationStatus: "active",
    },
  });
  render();
  expect(document.body.textContent).toContain("Private Roster");
  expect(document.body.textContent).toContain("You’re registered");
  expect(document.body.textContent).toContain("Registration is closed");
  expect(document.body.textContent).not.toMatch(
    /Cancel registration|Standings|Decklist/i,
  );
  expect(mocks.publishTabTournament).toHaveBeenLastCalledWith(undefined);
  mocks.network.mockReturnValue({
    ...session,
    live: false,
    status: "checking",
  });
  render();
  expect(document.body.textContent).not.toMatch(
    /Private Roster|You’re registered|Registration is closed/,
  );
  expect(mocks.setOptions).toHaveBeenLastCalledWith({ title: "Tournament" });
  expect(button("Back to tournaments")).toBeTruthy();
  mocks.network.mockReturnValue({ ...session, live: true, status: "live" });
  mocks.access.mockReturnValue({ state: "notFound" });
  render();
  expect(document.body.textContent).toContain("Tournament not found");
  expect(document.body.textContent).not.toMatch(
    /Private Roster|You’re registered|Registration is closed/,
  );
  expect(button("Back to tournaments")).toBeTruthy();
  expect(mocks.register).not.toHaveBeenCalled();
  expect(mocks.cancel).not.toHaveBeenCalled();
});

test("a private decklist link survives sign-in and clears on dismissal", async () => {
  mocks.params.mockReturnValue({ code: "ABC123", decklist: "list-key" });
  mocks.auth.mockReturnValue({ userId: null });
  mocks.appAuth.mockReturnValue({ user: null, loading: false });
  mocks.access.mockReturnValue({ state: "notFound" });
  render();
  expect(document.querySelector("button")?.textContent).toBe("Sign in");
  expect(mocks.shared).not.toHaveBeenCalled();
  mocks.auth.mockReturnValue({ userId: "player" });
  mocks.appAuth.mockReturnValue({ user: {}, loading: false });
  mocks.access.mockReturnValue(access);
  render();
  expect(document.body.textContent).toContain(
    "This decklist is unavailable to you.",
  );
  expect(mocks.shared).not.toHaveBeenCalled();
  mocks.access.mockReturnValue({
    ...access,
    event: {
      ...access.event,
      tournament: {
        ...access.event.tournament,
        publicCode: "ABC123",
        lifecycle: "completed",
      },
      publication: {
        ...access.event.publication,
        decklists: {
          timing: "completion",
          audience: "registered",
          canView: true,
        },
      },
    },
  });
  mocks.shared.mockImplementation((_, args) =>
    args === "skip"
      ? undefined
      : {
          name: "Alex",
          maindeck: [{ name: "Island", quantity: 60 }],
          sideboard: [],
        },
  );
  render();
  expect(mocks.shared.mock.calls.map(([, args]) => args)).toContainEqual({
    publicCode: "ABC123",
    code: "list-key",
    inviteCode: undefined,
  });
  expect(document.body.textContent).toContain("60 × Island");
  mocks.shared.mockImplementation((_, args) =>
    args === "skip" ? undefined : null,
  );
  render();
  expect(mocks.announce).toHaveBeenLastCalledWith(
    "This decklist is unavailable.",
  );
  await tap("Close");
  expect(mocks.setParams).toHaveBeenCalledExactlyOnceWith({
    decklist: undefined,
  });
  expect(document.body.textContent).not.toContain(
    "This decklist is unavailable.",
  );
});

test("signed-out visitors read an event while it registers, then once its lists are released", () => {
  mocks.auth.mockReturnValue({ userId: null });
  mocks.appAuth.mockReturnValue({ user: null, loading: false });
  const show = (lifecycle: "upcoming" | "in_progress", canView = false) => {
    mocks.access.mockReturnValue({
      state: "signedOut",
      event: {
        ...access.event,
        tournament: { ...access.event.tournament, lifecycle },
        publication: {
          ...access.event.publication,
          decklists: { ...access.event.publication.decklists, canView },
        },
      },
    });
    render();
    return document.body.textContent;
  };
  expect(show("upcoming")).toContain("Join");
  expect(show("in_progress")).toContain("Sign in to view this event");
  expect(show("in_progress", true)).toContain("Join");
});

test("a notification opens only its resolved match, without inheriting a decklist link", async () => {
  mocks.params.mockReturnValue({
    code: "OTHER",
    invite: "other-invite",
    decklist: "other-list",
  });
  const openNotice = () =>
    act(() =>
      root.render(
        <EventScreen
          code="ABC123"
          expectedMatch={match.match._id as Id<"tournamentMatches">}
        />,
      ),
    );
  openNotice();
  expect(mocks.access).toHaveBeenLastCalledWith(
    "ABC123",
    expect.anything(),
    undefined,
  );
  expect(document.body.textContent).toContain(initialDraw);
  expect(document.body.textContent).not.toContain(
    "This decklist is unavailable",
  );
  mocks.current.mockReturnValue(undefined);
  openNotice();
  expect(document.body.textContent).toContain("Checking this pairing");
  expect(document.body.textContent).not.toContain(initialDraw);
  mocks.current.mockReturnValue({
    ...match,
    match: { ...match.match, _id: "replacement" },
  });
  openNotice();
  expect(document.body.textContent).not.toContain("Checking this pairing");
  expect(document.body.textContent).toContain(
    "This pairing is no longer available",
  );
  expect(document.body.textContent).not.toContain(initialDraw);
  await tap("History");
  expect(document.body.textContent).toContain("Match history");
  expect(document.body.textContent).not.toMatch(
    /Drop from event|This pairing is no longer available/,
  );
  mocks.focused.mockReturnValue(false);
  openNotice();
  expect(document.body.textContent).not.toMatch(
    /Match history|This pairing is no longer available/,
  );
  mocks.focused.mockReturnValue(true);
  openNotice();
  expect(document.body.textContent).toContain("Match history");
  await tap("Match");
  await tap("Back to tournaments");
  expect(mocks.dismissTo).toHaveBeenCalledExactlyOnceWith("/");
  await tap("Standings");
  expect(document.body.textContent).not.toContain(
    "This pairing is no longer available",
  );
});

test.each([
  ["2027-03-13T15:30Z", "10:30 AM EST"],
  ["2027-03-14T14:30Z", "10:30 AM EDT"],
  ["2027-11-07T05:30Z", "1:30 AM EDT"],
  ["2027-11-07T06:30Z", "1:30 AM EST"],
])("Deck shows the venue deadline at %s", async (instant, expected) => {
  mocks.saved.mockReturnValue({ ...saved, deadline: Date.parse(instant) });
  await tap("Deck");
  expect(document.body.textContent).toContain(expected + " (America/New_York)");
});

test("registration shows the venue and local time from a direct tournament link", () => {
  expect(document.body.textContent).toContain("Library, 1 Elm, Rye, NY, US");
  expect(document.body.textContent).toContain(
    "10:30 AM EDT (America/New_York)",
  );
});

test("registration-only links stay on the roster after sign-up and close, including a stale deck link", async () => {
  mocks.params.mockReturnValue({ code: "ABC123", decklist: "stale" });
  const event = {
    ...access.event,
    joinAccess: { invited: false, canClaim: false },
    registeredCount: 1,
    publication: { pairings: false, standings: false },
    series: null,
    badgeGate: null,
    tournament: {
      ...access.event.tournament,
      decklistRequired: false,
      name: "Roster",
      detailsMarkdown: "Check in at the library entrance.",
      playerCapacity: 8,
      format: "registration only",
    },
  };
  mocks.current.mockClear();
  mocks.access.mockReturnValue({
    state: "notRegistered",
    registration: null,
    event: {
      ...event,
      tournament: {
        ...event.tournament,
        detailsMarkdown: "Only regional finalists may enter.",
        registrationFields: { publisher: "off", eligibility: "required" },
      },
    },
  });
  render();
  const copy = document.body.textContent!;
  expect(copy).toContain("Only regional finalists may enter.");
  expect(copy.indexOf("Only regional finalists")).toBeLessThan(
    copy.indexOf("I meet this event"),
  );
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: { ...event, registeredCount: 8 },
    registration: null,
  });
  render();
  expect(document.body.textContent).toContain("Event is full");
  expect(document.body.textContent).toContain(
    "Check in at the library entrance.",
  );
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event,
    registration: null,
  });
  render();
  await tap("Register for this event");
  expect(mocks.register).toHaveBeenCalledWith(
    expect.objectContaining({ tournamentId: "event" }),
  );
  mocks.access.mockReturnValue({
    state: "signedOut",
    event: {
      ...event,
      tournament: { ...event.tournament, lifecycle: "completed" },
    },
  });
  render();
  expect(document.body.textContent).toContain(
    "Sign in to check your registration",
  );
  expect(document.body.textContent).not.toMatch(
    /Sign in to register|spots? left|Claim your seat/,
  );
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: {
      ...event,
      joinAccess: { invited: true, canClaim: true },
      tournament: {
        ...event.tournament,
        lifecycle: "completed",
        registrationFields: { publisher: "required", eligibility: "required" },
      },
    },
    registration: null,
  });
  render();
  expect(document.body.textContent).not.toMatch(
    /Publisher ID|eligibility|decklist/i,
  );
  await tap("Claim your seat");
  expect(mocks.register).toHaveBeenLastCalledWith(
    expect.objectContaining({ tournamentId: "event", claimOnly: true }),
  );
  expect(mocks.register.mock.calls.at(-1)![0]).not.toHaveProperty("answers");
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: {
      ...event,
      tournament: { ...event.tournament, automaticWaitlist: true },
    },
    registration: {
      _id: "waiting",
      entryStatus: "waitlisted",
      waitlistTicket: 2,
    },
  });
  render();
  expect(document.body.textContent).toContain("Ticket 2");
  expect(document.body.textContent).not.toMatch(
    /match history|standings|decklist/i,
  );
  mocks.access.mockReturnValue({
    state: "notRegistered",
    event: {
      ...event,
      tournament: {
        ...event.tournament,
        lifecycle: "cancelled",
        automaticWaitlist: true,
      },
    },
    registration: {
      _id: "waiting",
      entryStatus: "waitlisted",
      waitlistTicket: 2,
    },
  });
  render();
  expect(document.body.textContent).toContain("This event was cancelled.");
  expect(document.body.textContent).not.toMatch(
    /waitlist|promotion|Ticket 2|Withdraw registration/i,
  );
  const seat = {
    state: "ready",
    event,
    registration: {
      _id: "seat",
      admissionRevision: "admission-1",
      entryStatus: "confirmed",
      participationStatus: "active",
    },
  };
  mocks.access.mockReturnValue(seat);
  render();
  expect(document.body.textContent).toContain("You’re registered");
  expect(document.body.textContent).toContain(
    "Check in at the library entrance.",
  );
  expect(document.body.textContent).toContain("Cancel registration");
  await tap("Cancel registration");
  expect(button("Confirm cancellation")).toBeTruthy();
  disconnect();
  expect(document.body.textContent).not.toMatch(
    /registered|Roster|Confirm cancellation|Check in at the library entrance/,
  );
  reconnect();
  expect(document.body.textContent).toContain(
    "Check in at the library entrance.",
  );
  expect(document.body.textContent).not.toContain("Confirm cancellation");
  expect(mocks.cancel).not.toHaveBeenCalled();
  await tap("Cancel registration");
  await tap("Confirm cancellation");
  expect(mocks.cancel).toHaveBeenCalledWith({
    tournamentId: "event",
    expectedRevision: "admission-1",
  });
  mocks.access.mockReturnValue({
    ...seat,
    event: {
      ...event,
      tournament: { ...event.tournament, lifecycle: "completed" },
    },
  });
  render();
  expect(document.body.textContent).toContain("Registration is closed");
  expect(document.body.textContent).toContain(
    "Check in at the library entrance.",
  );
  expect(document.body.textContent).not.toMatch(
    /Cancel registration|Match|Standings|Decklist/i,
  );
  expect(mocks.publishTabTournament).toHaveBeenLastCalledWith(undefined);
  expect(mocks.current).not.toHaveBeenCalled();
});

test("the opponent reader follows corrections and closes on replacement or loss of access without changing score entry", async () => {
  const label = "View opponent’s decklist";
  const link = { matchId: match.match._id, token: "first" };
  const assigned = { ...match, opponent: { name: "Alex", decklist: link } };
  const companion = "Keruga, the Macrosage";
  const deck = (name: string, declared = false) => ({
    name: "Alex",
    maindeck: [{ name, quantity: 60 }],
    sideboard: [{ name: companion, quantity: 2 }],
    companion: declared ? companion : undefined,
  });
  expect(document.body.textContent).not.toContain(label);
  mocks.current.mockReturnValue(assigned);
  mocks.shared.mockReturnValue(deck("Island", true));
  render();
  await enterWin();
  expect(mocks.shared).not.toHaveBeenCalled();
  await tap(label);
  expect(
    mocks.shared.mock.calls.map(([ref, args]) => [getFunctionName(ref), args]),
  ).toEqual([["tournaments/player:getOpponentDecklist", link]]);
  expect(document.body.textContent).toContain("60 × Island");
  expect(document.body.textContent).toContain(companion);
  expect(document.body.textContent.match(/1 declared Companion/g)).toHaveLength(
    1,
  );
  expect(document.body.textContent).toContain("Sideboard · 2");
  expect(document.body.textContent).not.toContain("All players");
  mocks.dimensions.fontScale = 2;
  render();
  expect(document.body.textContent).toContain("60 × Island");
  mocks.shared.mockReturnValue(deck("Forest"));
  render();
  expect(document.body.textContent).toContain("60 × Forest");
  expect(document.body.textContent).toContain(companion);
  expect(document.body.textContent).not.toContain("declared Companion");
  expect(document.body.textContent).not.toContain("Island");
  await tap("Close");
  expect(document.body.textContent).toContain("1–0–0");
  await tap(label);
  mocks.shared.mockReturnValue(null);
  render();
  expect(document.body.textContent).toContain("This decklist is unavailable.");
  expect(document.body.textContent).not.toContain(companion);
  expect(document.body.textContent).not.toContain("Forest");
  mocks.shared.mockReturnValue(deck("Forest"));
  mocks.current.mockReturnValue({
    ...assigned,
    match: { ...match.match, _id: "m2" },
    opponent: { name: "Sam", decklist: { matchId: "m2", token: "second" } },
  });
  render();
  expect(document.body.textContent).not.toContain("Forest");
  expect(document.body.textContent).not.toContain("1–0–0");
  await tap(label);
  mocks.connection.mockReturnValue({
    connectionCount: 1,
    isWebSocketConnected: false,
  });
  render();
  expect(document.body.textContent).not.toContain("Forest");
  expect(document.body.textContent).not.toContain(label);
  mocks.connection.mockReturnValue({
    connectionCount: 2,
    isWebSocketConnected: true,
  });
  mocks.current.mockReturnValue(assigned);
  render();
  await tap(label);
  mocks.current.mockReturnValue(match);
  render();
  expect(document.body.textContent).not.toContain("Forest");
  expect(document.body.textContent).not.toContain(label);
  expect(mocks.report).not.toHaveBeenCalled();
  expect(mocks.setParams).not.toHaveBeenCalled();
});

test("native Companion paste, declaration changes and clearing preserve the included copy", async () => {
  await tap("Deck");
  await tap("Build decklist");
  await tap("Paste list");
  const field = document.querySelector<HTMLTextAreaElement>(
    'textarea[aria-label="Paste list"]',
  )!;
  const paste = (text: string) =>
    act(() => {
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )!.set!.call(field, text);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  paste("60 Island\nCompanion\n2 Forest");
  await tap("Replace draft");
  expect(document.body.textContent).toContain("Line 3");
  const name = "Keruga, the Macrosage";
  const rawText = `Companion\n1 ${name}\nDeck\n60 Island\nSideboard\n1 ${name}\n1 Mystery`;
  paste(rawText);
  expect(document.body.textContent).toContain("Sideboard 2");
  await tap("Replace draft");
  expect(mocks.submit).not.toHaveBeenCalled();
  expect(document.body.textContent).toContain("Declared Companion · " + name);
  mocks.submit.mockRejectedValueOnce(new ConvexError("Rejected"));
  await tap("Submit decklist");
  expect(mocks.submit.mock.calls[0][0]).toMatchObject({
    rawText,
    companion: name,
  });
  await tap("Declare as Companion");
  expect(document.body.textContent).toContain("Declared Companion · Mystery");
  await tap("Clear Companion");
  expect(document.body.textContent).not.toContain("Declared Companion");
  await tap("Submit decklist");
  const revision = mocks.submit.mock.calls[1][0];
  expect(revision.companion).toBeUndefined();
  expect(revision.rawText).toBeUndefined();
  expect(revision.sideboard).toEqual([
    { name, quantity: 1 },
    { name: "Mystery", quantity: 1 },
  ]);
});

test("native preserves a saved declaration when changing quantities and clears it when removing its row", async () => {
  const companion = "Keruga, the Macrosage";
  const decklist = {
    companion,
    maindeck: [{ name: "Island", quantity: 60 }],
    sideboard: [{ name: companion, quantity: 2 }],
    rawText: `60 Island\nCompanion\n1 ${companion}\nSideboard\n2 ${companion}`,
  };
  mocks.saved.mockReturnValue({
    ...saved,
    revision: 1,
    format: "modern",
    decklist,
    check: {
      status: "unverified",
      issues: [{ rule: "companion", card: companion, main: 60, side: 2 }],
    },
  });
  await tap("Deck");
  expect(document.body.textContent).toContain(
    "2 × Keruga, the Macrosage · 1 declared Companion",
  );
  await tap("Edit decklist");
  type("Sideboard card 1 quantity", "3");
  mocks.submit.mockRejectedValueOnce(new ConvexError("Rejected"));
  await tap("Resubmit decklist");
  expect(mocks.submit.mock.calls[0][0]).toMatchObject({
    companion,
    expectedRevision: 1,
    sideboard: [{ name: companion, quantity: 3 }],
  });
  expect(mocks.submit.mock.calls[0][0].rawText).toBeUndefined();
  await act(async () =>
    document
      .querySelector<HTMLElement>('[aria-label="Remove Sideboard card 1"]')!
      .click(),
  );
  await tap("Resubmit decklist");
  expect(mocks.submit.mock.calls[1][0].companion).toBeUndefined();
  expect(mocks.submit.mock.calls[1][0].sideboard).toEqual([]);
});

function disconnect() {
  mocks.network.mockReturnValue({
    live: false,
    scope: "test-session",
    subject: "a",
    status: "offline",
  });
  mocks.connection.mockReturnValue({
    isWebSocketConnected: false,
    connectionCount: 1,
  });
  render();
}
function reconnect() {
  mocks.network.mockReturnValue({
    live: true,
    scope: "test-session",
    subject: "a",
    status: "live",
  });
  mocks.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 2,
  });
  render();
}
test("offline only the last table survives, then a pending observation cannot report or drop", async () => {
  mocks.current.mockReturnValue({
    ...match,
    match: { ...match.match, tableNumber: 37 },
    opponent: { name: "Private opponent" },
  });
  render();
  await enterWin();
  disconnect();
  expect(document.body.textContent).toContain("Offline");
  expect(document.body.textContent).toContain("Last seen · Round 1 · Table 37");
  expect(document.body.textContent).not.toMatch(
    /Private opponent|Hold to submit|Either player/,
  );
  await tap("Standings");
  expect(document.body.textContent).not.toContain("No standings");
  await tap("History");
  expect(document.body.textContent).not.toMatch(/Drop from event|No released/);
  mocks.current.mockReturnValue(undefined);
  reconnect();
  expect(document.body.textContent).not.toContain("Drop from event");
  await tap("Match");
  expect(document.body.textContent).toContain("Refreshing pairing");
  mocks.dimensions.fontScale = 2;
  render();
  expect(document.body.textContent).not.toMatch(/Private opponent|Table 37/);
  for (const side of ["You", "Opponent"]) {
    const stepper = document.querySelector(
      `[aria-label="Game wins for ${side}"]`,
    );
    // React Native Web exposes disabled on the two Pressable hit areas.
    const targets = Array.from(stepper?.children ?? []).slice(-2);
    expect(
      targets.map((target) => target.getAttribute("aria-disabled")),
    ).toEqual(["true", "true"]);
    for (const target of targets) {
      await act(async () => (target as HTMLElement).click());
    }
    expect(document.body.textContent).toContain("1–0–0");
  }
  await tap("Hold to submit result");
  expect(mocks.report).not.toHaveBeenCalled();
  mocks.current.mockReturnValue(match);
  render();
  expect(document.body.textContent).toContain("1–0–0");
  expect(mocks.announce).not.toHaveBeenCalledWith(
    expect.stringContaining("Table 37"),
  );
});
test("a drop confirmation does not resume after disconnect and revocation wins over a held table", async () => {
  await tap("History");
  await tap("Drop from event");
  disconnect();
  reconnect();
  expect(document.body.textContent).not.toContain("Confirm drop");
  disconnect();
  mocks.access.mockReturnValue({
    ...access,
    state: "notRegistered",
    registration: null,
  });
  render();
  expect(document.body.textContent).not.toContain("Join");
  reconnect();
  expect(document.body.textContent).toContain("Join");
  expect(document.body.textContent).not.toContain("Drop from event");
  expect(mocks.drop).not.toHaveBeenCalled();
});
test("an open draft can change offline, but saved lists, submission and stale deadlines stay hidden", async () => {
  await build();
  disconnect();
  expect(document.body.textContent).toContain("Local draft");
  expect(document.body.textContent).not.toMatch(
    /Submissions open|Submit decklist|Review saved version|Deadline/,
  );
  type("Deck name", "In memory");
  const offlineField = input("Deck name");
  mocks.dimensions.fontScale = 2;
  render();
  expect(input("Deck name")).not.toBe(offlineField);
  expect(input("Deck name").value).toBe("In memory");
  expect(input("Maindeck card 1 name").value).toBe("Forest");
  expect(document.body.textContent).not.toContain("Submit decklist");
  mocks.network.mockReturnValue({
    live: false,
    scope: "test-session",
    subject: "a",
    status: "checking",
  });
  render();
  expect(input("Deck name").value).toBe("In memory");
  mocks.saved.mockReturnValue({ ...saved, submissionOpen: false });
  reconnect();
  expect(input("Deck name").value).toBe("In memory");
  expect(input("Deck name").readOnly).toBe(true);
  expect(mocks.submit).not.toHaveBeenCalled();
  disconnect();
  mocks.network.mockReturnValue({
    live: false,
    scope: null,
    status: "offline",
  });
  render();
  expect(document.querySelector("input")).toBeNull();
  reconnect();
  await tap("Deck");
  expect(document.body.textContent).not.toContain("Your draft");
});

test("a report accepted during a gap stays locked until the live score replaces it", async () => {
  let accept!: () => void;
  mocks.report.mockReturnValueOnce(
    new Promise<void>((resolve) => {
      accept = resolve;
    }),
  );
  await enterWin();
  await tap("Hold to submit result");
  disconnect();
  await act(async () => accept());
  expect(document.body.textContent).not.toMatch(/Result reported|You win/);
  reconnect();
  expect(document.body.textContent).toContain("Waiting for the latest result");
  await tap("Hold to submit result");
  expect(mocks.report).toHaveBeenCalledOnce();
  mocks.current.mockReturnValue({
    ...match,
    match: { ...match.match, matchStatus: "completed" },
    me: { gameWins: 1, gameLosses: 0, outcome: "win" },
  });
  render();
  expect(document.body.textContent).toContain("You win 1–0");
  expect(document.body.textContent).not.toContain(
    "Waiting for the latest result",
  );
});

test("an event read failure clears the selected tournament and retry rechecks access", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.access.mockImplementation(() => {
      throw new Error("private diagnostic");
    });
    render();
    expect(document.body.textContent).toContain(
      "Couldn’t load this tournament",
    );
    expect(document.body.textContent).not.toContain("private diagnostic");
    expect(document.body.textContent).not.toContain(initialDraw);
    expect(mocks.publishTabTournament).toHaveBeenLastCalledWith();
    mocks.access.mockReturnValue({ state: "loading", event: null });
    await tap("Retry");
    expect(document.body.textContent).toContain("Checking tournament access");
    expect(document.body.textContent).not.toContain("Tournament not found");
    mocks.access.mockReturnValue({ state: "notFound" });
    render();
    expect(document.body.textContent).toContain("Tournament not found");
    await tap("Back to tournaments");
    expect(mocks.dismissTo).toHaveBeenCalledWith("/");
    mocks.appAuth.mockReturnValue({ user: null, loading: false });
    mocks.auth.mockReturnValue({ userId: null });
    render();
    expect(document.body.textContent).toContain("Sign in to view this event");
    expect(document.body.textContent).not.toContain("Tournament not found");
  } finally {
    quiet.mockRestore();
  }
});

test("a changed seat hides the score and cancels drop confirmation even if the old seat returns", async () => {
  await tap("History");
  await tap("Drop from event");
  mocks.current.mockReturnValue({ ...match, myRegistrationId: "other" });
  render();
  expect(document.body.textContent).toContain("Your registration changed");
  expect(document.body.textContent).not.toMatch(
    /Confirm drop|Drop from event|Submit intentional draw/,
  );
  mocks.current.mockReturnValue(match);
  render();
  expect(document.body.textContent).not.toContain("Confirm drop");
  await tap("Drop from event");
  await retryMatch();
  expect(document.body.textContent).not.toContain("Confirm drop");
  expect(mocks.drop).not.toHaveBeenCalled();
  expect(mocks.report).not.toHaveBeenCalled();
});

test("deck loading, no submission and lost access never substitute for one another", async () => {
  mocks.saved.mockReturnValue(undefined);
  await tap("Deck");
  expect(document.body.textContent).toContain("Loading decklist");
  expect(document.body.textContent).not.toMatch(
    /No decklist submitted|Build decklist|unavailable/,
  );
  mocks.saved.mockReturnValue(saved);
  render();
  expect(document.body.textContent).toContain("No decklist submitted yet");
  await tap("Build decklist");
  for (const unavailable of [null, { ...saved, registrationId: "other" }]) {
    mocks.saved.mockReturnValue(unavailable);
    render();
    expect(document.body.textContent).toContain(
      "Decklist access is unavailable",
    );
    expect(document.body.textContent).not.toMatch(
      /Your draft|Submit decklist|No decklist submitted/,
    );
  }
  await tap("Back to tournaments");
  expect(mocks.dismissTo).toHaveBeenCalledWith("/");
  expect(mocks.submit).not.toHaveBeenCalled();
});

test("standings and history distinguish loading, failed reads and released empty results", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.standings.mockReturnValue(undefined);
    await tap("Standings");
    expect(document.body.textContent).toContain("Loading standings");
    expect(document.body.textContent).not.toContain("No standings");
    mocks.standings.mockImplementation(() => {
      throw new Error("private details");
    });
    render();
    expect(document.body.textContent).toContain("Couldn’t load standings");
    expect(document.body.textContent).not.toMatch(
      /private details|No standings/,
    );
    mocks.standings.mockReturnValue({ rows: [], roundNumber: 3 });
    await tap("Retry");
    expect(document.body.textContent).toContain("After round 3");
    expect(document.body.textContent).toContain("No players hold a placement.");
    expect(document.body.textContent).not.toMatch(
      /No standings yet|Loading standings|Couldn’t load standings/,
    );
    mocks.history.mockReturnValue(undefined);
    await tap("History");
    expect(document.body.textContent).toContain("Loading history");
    expect(document.body.textContent).not.toContain("No released matches");
    mocks.history.mockImplementation(() => {
      throw new Error("private details");
    });
    render();
    expect(document.body.textContent).toContain("Couldn’t load match history");
    expect(document.body.textContent).not.toMatch(
      /private details|No released matches/,
    );
    mocks.history.mockReturnValue([]);
    await tap("Retry");
    expect(document.body.textContent).toContain("No released matches yet");
    expect(mocks.drop).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});

test("previous deck selection closes offline and cannot transfer across viewers on resume", async () => {
  mocks.previous.mockReturnValue({
    deckName: "Travel deck",
    maindeck: [{ name: "Island", quantity: 60 }],
    sideboard: [],
  });
  await tap("Deck");
  await selectPreviousDeck();
  expect(button("Copy to draft")).toBeTruthy();
  mocks.previous.mockClear();
  disconnect();
  expect(document.body.textContent).not.toMatch(
    /Winter Cup|Copy to draft|previous decklist/,
  );
  mocks.auth.mockReturnValue({ userId: "b" });
  mocks.network.mockReturnValue({
    live: false,
    scope: null,
    status: "checking",
    subject: "b",
  });
  render();
  expect(document.body.textContent).not.toMatch(/Winter Cup|Deck|Travel deck/);
  mocks.connection.mockReturnValue({
    isWebSocketConnected: true,
    connectionCount: 2,
  });
  mocks.access.mockReturnValue({ ...access, registration: { _id: "reg-b" } });
  mocks.current.mockReturnValue({ ...match, myRegistrationId: "reg-b" });
  mocks.saved.mockReturnValue({ ...saved, registrationId: "reg-b" });
  mocks.network.mockReturnValue({
    live: true,
    scope: "other",
    status: "live",
    subject: "b",
  });
  render();
  await tap("Deck");
  expect(button("Use a previous decklist")).toBeTruthy();
  expect(document.body.textContent).not.toMatch(
    /Winter Cup|Travel deck|Copy to draft/,
  );
  expect(mocks.previous).not.toHaveBeenCalled();
  expect(mocks.submit).not.toHaveBeenCalled();
});

test("skipped private subscriptions during token loss keep only the last table and mounted drafts", async () => {
  mocks.current.mockReturnValue({
    ...match,
    match: { ...match.match, tableNumber: 16 },
    opponent: { name: "Private opponent" },
  });
  render();
  await enterWin();
  await build();
  type("Deck name", "Unsaved");
  disconnect();
  mocks.access.mockReturnValue({ state: "unverified", event: null });
  mocks.current.mockReturnValue(undefined);
  mocks.saved.mockReturnValue(undefined);
  render();
  expect(input("Deck name").value).toBe("Unsaved");
  expect(document.body.textContent).not.toMatch(
    /Submit decklist|Review saved version/,
  );
  await tap("Match");
  expect(document.body.textContent).toContain("Last seen · Round 1 · Table 16");
  expect(document.body.textContent).not.toMatch(
    /Private opponent|Hold to submit/,
  );
  mocks.access.mockReturnValue({ state: "loading", event: null });
  render();
  mocks.current.mockReturnValue(match);
  mocks.access.mockReturnValue(access);
  mocks.saved.mockReturnValue(saved);
  reconnect();
  expect(document.body.textContent).toContain("1–0–0");
  await tap("Deck");
  expect(input("Deck name").value).toBe("Unsaved");
  expect(mocks.submit).not.toHaveBeenCalled();
  expect(mocks.report).not.toHaveBeenCalled();
});

test("the confirmed player sees a live convention conflict until it clears", () => {
  mocks.access.mockReturnValue({
    ...access,
    event: {
      ...access.event,
      tournament: { ...access.event.tournament, lifecycle: "in_progress" },
      convention: { scheduleWarning: "both_live" },
    },
  });
  render();
  expect(document.body.textContent).toContain("two events underway");
  disconnect();
  expect(document.body.textContent).not.toContain("Schedule conflict");
  mocks.current.mockReturnValue(undefined);
  reconnect();
  expect(document.body.textContent).not.toContain("Schedule conflict");
  mocks.current.mockReturnValue(match);
  render();
  expect(document.body.textContent).toContain("two events underway");
  mocks.access.mockReturnValue(access);
  render();
  expect(document.body.textContent).not.toContain("Schedule conflict");
});

test("a failed previous deck read leaves the current deck usable and retry starts with no selection", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    mocks.previous.mockImplementation(() => {
      throw new Error("private source diagnostic");
    });
    await tap("Deck");
    await selectPreviousDeck();
    expect(document.body.textContent).toContain(
      "Couldn’t load previous decklists",
    );
    expect(document.body.textContent).not.toMatch(
      /Winter Cup|private source|Copy to draft/,
    );
    expect(button("Build decklist")).toBeTruthy();
    mocks.pages.mockReturnValue({ status: "LoadingFirstPage", results: [] });
    await tap("Retry");
    expect(document.body.textContent).toContain("Loading decklists");
    expect(document.body.textContent).not.toContain("No previous submissions");
    mocks.pages.mockReturnValue({ status: "Exhausted", results: [] });
    render();
    expect(document.body.textContent).toContain("No previous submissions");
    await tap("Cancel");
    expect(button("Use a previous decklist")).toBeTruthy();
    expect(mocks.submit).not.toHaveBeenCalled();
  } finally {
    quiet.mockRestore();
  }
});

test("a draft shows the player's seat on a diagram of their table", () => {
  const names = ["Ada", "Bo", "Cy", "Di"];
  mocks.current.mockReturnValue({
    ...match,
    kind: "draft",
    tournament: {
      ...match.tournament,
      lifecycle: "upcoming",
      registration: "open",
    },
    draft: {
      stage: "building",
      phaseName: "Phase 1",
      podNumber: 2,
      seatNumber: 3,
      seats: names.map((name, index) => ({
        seatNumber: index + 1,
        name,
        left: name === "Bo",
      })),
    },
  });
  render();
  const text = document.body.textContent;
  expect(text).toContain("Deck building");
  expect(text).toContain("Pod 2 · Seat 3");
  expect(
    [...document.querySelectorAll('[aria-label^="Seat "]')].map((seat) =>
      seat.getAttribute("aria-label"),
    ),
  ).toEqual([
    "Seat 1, Ada",
    "Seat 2, Left the event",
    "Seat 3, You",
    "Seat 4, Di",
  ]);
});

test("a seat from a line can be checked in to or given up before play, and a place in line is no match", async () => {
  mocks.seat.mockReturnValue({
    tournamentId: "event",
    publicCode: "ABC123",
    name: "Friday Draft #3",
    lifecycle: "upcoming",
    checkIn: { done: true, waitingFor: 2 },
  });
  const tournament = { ...access.event.tournament, forming: true };
  mocks.access.mockReturnValue({
    ...access,
    event: { ...access.event, tournament },
  });
  render();
  expect(document.body.textContent).toContain(
    "You have a seat in Friday Draft #3You’re checked in. Waiting for 2 more players.",
  );
  expect(document.body.textContent).not.toContain("Session details");
  expect(document.body.textContent).not.toContain("Player meeting");
  // A Player Meeting comes before the start, and they need its table.
  mocks.current.mockReturnValue({
    ...match,
    kind: "player_meeting",
    meeting: { phaseName: "Phase 1", tableNumber: 3, seatmateName: "Bob" },
  });
  render();
  expect(document.body.textContent).toContain("You have a seat in");
  expect(document.body.textContent).toContain("Table 3");
  await act(async () => button("Give up my seat").click());
  await act(async () => button("Confirm: give up my seat").click());
  expect(mocks.cancel).toHaveBeenCalledWith({
    tournamentId: "event",
    expectedRevision: "r1",
  });
  mocks.access.mockReturnValue({
    ...access,
    event: {
      ...access.event,
      tournament: {
        ...access.event.tournament,
        onDemand: { opensAt: 0, closesAt: 1 },
      },
    },
  });
  render();
  expect(document.body.textContent).toBe("Join");
  expect(mocks.publishTabTournament).toHaveBeenLastCalledWith(undefined);
});

test("a player who is out can find another session while this one plays", async () => {
  const label = "Find another session";
  const show = (lifecycle: string, myRegistrationStatus: string) => {
    mocks.access.mockReturnValue({
      ...access,
      event: {
        ...access.event,
        series: { publicCode: "PDS234" },
        tournament: { ...access.event.tournament, lifecycle },
      },
    });
    mocks.current.mockReturnValue({
      ...match,
      kind: "between_rounds",
      tournament: { lifecycle },
      myRegistrationStatus,
    });
    render();
  };
  show("in_progress", "active");
  expect(document.body.textContent).not.toContain(label);
  for (const [lifecycle, status] of [
    ["completed", "active"],
    ["in_progress", "eliminated"],
  ]) {
    show(lifecycle, status);
    expect(document.body.textContent).toContain(label);
  }
  show("in_progress", "dropped");
  expect(document.body.textContent).toContain(label);
  // Players drop from History, so the link is there too.
  await tap("History");
  await tap(label);
  expect(mocks.push).toHaveBeenCalledWith({
    pathname: "/join/[code]",
    params: { code: "PDS234" },
  });
});
