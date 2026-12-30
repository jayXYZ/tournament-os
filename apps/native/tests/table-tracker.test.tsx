import type { Id } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  applyTrackerAction,
  type TrackerAction,
} from "@paper-pairings/shared/live-game";
import { act, useSyncExternalStore, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import LifeTrackerScreen from "@/app/(tabs)/life-tracker";
import { TableTrackerSync } from "@/components/table-tracker-sync";
import { ledger } from "@/lib/life-history";
import { TrackerMenuContext, type TrackerMenuSide } from "@/lib/tracker-menu";

// The tracker against a small stand-in for broadcasts/tracker.ts. It applies
// the same shared rules, and each test decides what the network does.

type PlayerId = Id<"tournamentRegistrations">;
type Sent = {
  trackerId: string;
  sequence: number;
  assignmentRevision: number;
  gameNumber: number;
  action: TrackerAction<PlayerId>;
};
type Wait = { sent: Sent; resolve: () => void; reject: (e: Error) => void };

const mocks = vi.hoisted(() => ({
  files: new Map<string, string>(),
  network: vi.fn(),
  tables: vi.fn(),
  connect: vi.fn(),
  disconnect: vi.fn(),
  state: { value: undefined as unknown, listeners: new Set<() => void>() },
  waiting: [] as unknown[],
}));
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => mocks.network(),
}));
vi.mock("convex/react", async (original) => {
  const { getFunctionName } = await import("convex/server");
  const convex = {
    mutation: (reference: never, args: unknown) => {
      const name = getFunctionName(reference);
      if (name === "broadcasts/tracker:disconnect")
        return Promise.resolve(mocks.disconnect(args));
      if (name !== "broadcasts/tracker:send") return Promise.resolve(null);
      return new Promise<void>((resolve, reject) => {
        mocks.waiting.push({ sent: args, resolve, reject });
      });
    },
  };
  return {
    ...(await original<typeof import("convex/react")>()),
    useQuery: () => mocks.tables(),
    useQuery_experimental: ({ args }: { args: unknown }) => {
      const data = useSyncExternalStore(
        (listener) => {
          mocks.state.listeners.add(listener);
          return () => mocks.state.listeners.delete(listener);
        },
        () => mocks.state.value,
      );
      if (args === "skip" || data === undefined) return { status: "pending" };
      return data === "refused"
        ? { status: "error", error: new Error("Unauthorized") }
        : { status: "success", data };
    },
    useConvex: () => convex,
  };
});
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useLivePlayerWrite: () => (_: unknown, args: unknown) => mocks.connect(args),
  useMyTournaments: () => ({ results: [] }),
}));
vi.mock("expo-file-system", () => ({
  Paths: { document: "documents" },
  File: class {
    constructor(
      _directory: unknown,
      private name: string,
    ) {}
    get exists() {
      return mocks.files.has(this.name);
    }
    create() {}
    textSync() {
      return mocks.files.get(this.name);
    }
    writeSync(data: string) {
      mocks.files.set(this.name, data);
    }
    // Returns before the data is on disk, so a restart can lose it.
    write(data: string) {
      return new Promise<void>((resolve) =>
        setTimeout(() => {
          this.writeSync(data);
          resolve();
        }),
      );
    }
  },
}));
vi.mock("expo-router", () => ({
  useFocusEffect: () => {},
  useIsFocused: () => true,
  useLocalSearchParams: () => ({}),
  useNavigation: () => ({}),
  useRouter: () => ({}),
}));
vi.mock("expo-symbols", () => ({ SymbolView: () => null }));
vi.mock("expo-keep-awake", () => ({ useKeepAwake: vi.fn() }));
vi.mock("@/lib/typography", () => ({ useNumeralFont: () => null }));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("react-native-gesture-handler", async () => {
  const { Pressable, View } = await import("react-native");
  return {
    GestureHandlerRootView: View,
    useTapGesture: (config: unknown) => config,
    GestureDetector: ({
      children,
      gesture,
    }: {
      children: ReactNode;
      gesture: { onActivate: () => void };
    }) => (
      <Pressable onPress={() => gesture.onActivate()}>{children}</Pressable>
    ),
  };
});

const ada = "ada" as PlayerId;
const bo = "bo" as PlayerId;
const seat = (registrationId: PlayerId, name: string, life = 20) => ({
  registrationId,
  name,
  life,
  gamesWon: 0,
});
const newServer = () => ({
  lastSequence: 0,
  assignmentRevision: 1,
  match: {
    bestOf: 3 as const,
    gameNumber: 1,
    players: [seat(ada, "Ada"), seat(bo, "Bo")],
  } as null | {
    bestOf: 3;
    gameNumber: number;
    players: ReturnType<typeof seat>[];
  },
});
let server: ReturnType<typeof newServer>;

function publish(value: unknown = structuredClone(server)) {
  act(() => {
    mocks.state.value = value;
    for (const listener of mocks.state.listeners) listener();
  });
}
const waiting = mocks.waiting as Wait[];

// The server handles the change on its way. Without `answer` the device never
// hears about it.
function arrive({ answer = true } = {}) {
  const { resolve, sent } = waiting.shift()!;
  if (sent.sequence === server.lastSequence + 1) {
    server.lastSequence = sent.sequence;
    if (server.match && sent.assignmentRevision === server.assignmentRevision)
      server.match = {
        ...server.match,
        ...applyTrackerAction(
          server.match,
          server.match.bestOf,
          sent.gameNumber,
          sent.action,
        ),
      };
  } else expect(sent.sequence).toBeLessThanOrEqual(server.lastSequence);
  if (!answer) return;
  publish();
  resolve();
}
function deliverAll() {
  while (waiting.length) arrive();
}
const serverLife = () => server.match!.players.map(({ life }) => life);

function online(live: boolean) {
  mocks.network.mockReturnValue({
    live,
    scope: "session",
    subject: "staff",
    status: live ? "live" : "offline",
  });
}

let root: Root;
let side: TrackerMenuSide = null;
function render() {
  act(() =>
    root.render(
      <TrackerMenuContext
        value={{
          side,
          select: (next) => {
            side = next;
            queueMicrotask(render);
          },
        }}
      >
        <TableTrackerSync />
        <LifeTrackerScreen />
      </TrackerMenuContext>,
    ),
  );
}
// Drops everything held in memory, as closing the app does.
function restart() {
  act(() => root.unmount());
  waiting.length = 0;
  side = null;
  root = createRoot(document.body.appendChild(document.createElement("div")));
  render();
}
function find(label: string) {
  return Array.from(
    document.querySelectorAll<HTMLElement>('[role="button"]'),
  ).find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === label,
  );
}
async function press(label: string) {
  const el = find(label);
  if (!el) throw new Error(`Missing ${label}`);
  await act(async () => el.click());
}
function tap(player: string, amount: number) {
  const label = `${amount > 0 ? "Increase" : "Decrease"} ${player} life`;
  for (let i = 0; i < Math.abs(amount); i++)
    act(() => {
      const el = find(label);
      if (!el) throw new Error(`Missing ${label}`);
      el.click();
    });
}
// The total between a player's two buttons.
const shown = (player: string) =>
  Number(
    find(`Increase ${player} life`)!.parentElement!.nextElementSibling!
      .firstElementChild!.textContent,
  );
async function menu(item: string) {
  await press("Player 1 settings");
  await press(item);
}
const text = () => document.body.textContent;
function savedGame(name: string) {
  const slots = [`${name}.json`, `${name}-backup.json`].flatMap((file) =>
    mocks.files.has(file) ? [JSON.parse(mocks.files.get(file)!)] : [],
  );
  return slots.sort((a, b) => b.revision - a.revision)[0].current;
}

async function connected() {
  render();
  await menu("Connect to broadcast");
  await press("Main stream, Table A");
  publish();
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.files.clear();
  waiting.length = 0;
  mocks.state.value = undefined;
  server = newServer();
  side = null;
  online(true);
  mocks.connect.mockReset().mockResolvedValue("tracker");
  mocks.disconnect.mockReset();
  mocks.tables.mockReset().mockReturnValue([
    {
      broadcastId: "broadcast",
      name: "Main stream",
      organization: "Guild",
      event: "Regional",
      tables: [
        { featureTableId: "a", label: "Table A", trackerId: null },
        { featureTableId: "b", label: "Table B", trackerId: "other" },
      ],
    },
  ]);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("a player without a broadcast never sees the connection", async () => {
  mocks.tables.mockReturnValue([]);
  render();
  await press("Player 1 settings");
  expect(find("Connect to broadcast")).toBeUndefined();
});

test("a broadcast game leaves the personal one exactly as it was", async () => {
  render();
  tap("bottom", -3);
  const personal = savedGame("life-totals");
  await menu("Connect to broadcast");
  await press("Main stream, Table A");
  publish();
  expect(text()).toContain("Main stream · Table A");
  tap("Ada’s", -2);
  tap("Bo’s", 1);
  deliverAll();
  expect(serverLife()).toEqual([18, 21]);
  restart();
  expect(shown("Ada’s")).toBe(18);
  await menu("Disconnect");
  await press("Disconnect");
  expect(mocks.disconnect).toHaveBeenCalledWith({ trackerId: "tracker" });
  expect(shown("bottom")).toBe(17);
  expect(savedGame("life-totals")).toEqual(personal);
});

test("taps made offline survive a restart and each one counts once", async () => {
  await connected();
  tap("Ada’s", -1);
  // The server has this one, but the answer never arrives.
  arrive({ answer: false });
  online(false);
  render();
  tap("Ada’s", -4);
  tap("Bo’s", 2);
  tap("Bo’s", -1);
  expect(text()).toContain("Offline");
  restart();
  tap("Bo’s", -3);
  expect([shown("Ada’s"), shown("Bo’s")]).toEqual([15, 18]);
  online(true);
  render();
  publish();
  // The first is repeated, and everything that waited goes in one change.
  expect(waiting.map(({ sent }) => sent.sequence)).toEqual([1, 2]);
  deliverAll();
  expect(serverLife()).toEqual([15, 18]);
  expect([shown("Ada’s"), shown("Bo’s")]).toEqual([15, 18]);
  expect(ledger(savedGame("table-life")).at(-1)!.totals).toEqual({
    bottom: 15,
    top: 18,
  });
});

test("a failed send is repeated with the same number", async () => {
  await connected();
  tap("Ada’s", -1);
  const [{ reject, sent }] = waiting.splice(0);
  await act(async () => reject(new Error("Server error")));
  act(() => vi.advanceTimersByTime(2_000));
  expect(waiting.map((row) => row.sent)).toEqual([sent]);
  deliverAll();
  expect(serverLife()).toEqual([19, 20]);
});

test("taps past the lowest total count for nothing, as on the server", async () => {
  server.match!.players[0].life = -98;
  await connected();
  online(false);
  render();
  tap("Ada’s", -3);
  tap("Ada’s", 1);
  expect(shown("Ada’s")).toBe(-98);
  online(true);
  render();
  publish();
  deliverAll();
  expect(serverLife()).toEqual([-98, 20]);
  expect(savedGame("table-life").changes).not.toContainEqual(
    expect.objectContaining({ correction: true }),
  );
});

test("a desk correction reaches the tracker and its history during taps", async () => {
  await connected();
  tap("Ada’s", -2);
  server.match!.players[0].life += 5;
  publish();
  // Only the player's own taps flash beside the total.
  expect(text()).not.toContain("+5");
  expect(shown("Ada’s")).toBe(23);
  deliverAll();
  expect(serverLife()).toEqual([23, 20]);
  expect(shown("Ada’s")).toBe(23);
  const { changes } = savedGame("table-life");
  expect(changes).toMatchObject([
    { delta: -2, side: "bottom" },
    { delta: 5, side: "bottom", correction: true },
  ]);
  await menu("Life history");
  expect(text()).toContain("Correction");
  expect(text()).toContain("Bo");
});

test("ending a game offline queues the next game behind it", async () => {
  await connected();
  online(false);
  render();
  tap("Ada’s", -6);
  await menu("Reset");
  expect(text()).toContain("Who won game 1?");
  const won = find("Bo won")!;
  await act(async () => {
    won.click();
    won.click();
  });
  expect([shown("Ada’s"), shown("Bo’s")]).toEqual([20, 20]);
  expect(text()).toContain("1 win");
  tap("Ada’s", -1);
  restart();
  online(true);
  render();
  publish();
  deliverAll();
  expect(server).toMatchObject({
    lastSequence: 3,
    match: {
      gameNumber: 2,
      players: [
        { life: 19, gamesWon: 0 },
        { life: 20, gamesWon: 1 },
      ],
    },
  });
  await menu("Reset");
  await press("Bo won");
  deliverAll();
  // The match is over, so taps change nothing.
  tap("Ada’s", -1);
  expect(shown("Ada’s")).toBe(19);
  expect(waiting).toEqual([]);
  await menu("Reset");
  expect(text()).toContain("already has a winner");
});

test("late taps for a game the desk ended do not touch the next one", async () => {
  await connected();
  online(false);
  render();
  tap("Ada’s", -6);
  server.match = {
    ...server.match!,
    ...applyTrackerAction(server.match!, 3, 1, { kind: "finish", winner: ada }),
  };
  online(true);
  render();
  publish();
  expect(shown("Ada’s")).toBe(20);
  tap("Ada’s", -1);
  deliverAll();
  expect(serverLife()).toEqual([19, 20]);
  expect(shown("Ada’s")).toBe(19);
});

test("the next match replaces the players and archives the last game", async () => {
  await connected();
  tap("Ada’s", -7);
  deliverAll();
  server = { ...server, assignmentRevision: 2, match: null };
  publish();
  expect(text()).toContain("Waiting for the next match");
  expect(find("Decrease Ada’s life")).toBeUndefined();
  server = {
    ...server,
    assignmentRevision: 3,
    match: {
      ...newServer().match!,
      players: [seat("cy" as PlayerId, "Cy"), seat("di" as PlayerId, "Di", 14)],
    },
  };
  publish();
  expect([shown("Cy’s"), shown("Di’s")]).toEqual([20, 14]);
  await menu("Life history");
  await press("Previous game");
  expect(text()).toContain("Ada");
  expect(text()).toContain("13");
});

test("switching ends or sides keeps each total with its player", async () => {
  await connected();
  tap("Ada’s", -5);
  await menu("Switch ends");
  expect(shown("Ada’s")).toBe(15);
  expect(savedGame("table-life")).toMatchObject({
    players: { top: "Ada", bottom: "Bo" },
    changes: [{ side: "top", delta: -5 }],
  });
  deliverAll();
  server.match!.players.reverse();
  publish();
  expect(savedGame("table-life")).toMatchObject({
    players: { top: "Bo", bottom: "Ada" },
    changes: [{ side: "bottom", delta: -5 }],
  });
  tap("Ada’s", -1);
  deliverAll();
  expect(serverLife()).toEqual([20, 14]);
});

test("taking a table over needs a warning, and the first device stops", async () => {
  render();
  await menu("Connect to broadcast");
  await press("Main stream, Table B, in use");
  expect(mocks.connect).not.toHaveBeenCalled();
  expect(text()).toContain("Another device is counting life at Table B");
  await press("Take over");
  expect(mocks.connect).toHaveBeenCalledWith({
    featureTableId: "b",
    replacing: "other",
  });
  publish();
  tap("Ada’s", -1);
  publish(null);
  expect(text()).toContain("Another device took over this table");
  expect(find("Decrease Ada’s life")).toBeUndefined();
});

test("closing the menu gives up a connection that is still on its way", async () => {
  let answer = (_: string) => {};
  mocks.connect.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  render();
  await menu("Connect to broadcast");
  await press("Main stream, Table A");
  await press("Close settings");
  mocks.connect.mockResolvedValue("second");
  await menu("Connect to broadcast");
  await press("Main stream, Table A");
  publish();
  tap("Ada’s", -1);
  await act(async () => answer("first"));
  expect(mocks.disconnect.mock.calls).toEqual([[{ trackerId: "first" }]]);
  expect(shown("Ada’s")).toBe(19);
});

test("a winner's button stays with the player when the desk swaps sides", async () => {
  await connected();
  await menu("Reset");
  const held = find("Ada won")!;
  server.match!.players.reverse();
  publish();
  await act(async () => held.click());
  deliverAll();
  expect(server.match!.players).toMatchObject([
    { name: "Bo", gamesWon: 0 },
    { name: "Ada", gamesWon: 1 },
  ]);
});

test("an account that cannot run the broadcast is told so and keeps its taps", async () => {
  await connected();
  publish("refused");
  expect(text()).toContain("Sign in as a member of the organization");
  tap("Ada’s", -2);
  publish();
  deliverAll();
  expect(serverLife()).toEqual([18, 20]);
});
