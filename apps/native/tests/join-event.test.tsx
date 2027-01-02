import { getFunctionName, type FunctionReference } from "convex/server";
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => ({ live: true, scope: "fixture", subject: "a" }),
}));
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useRouter: () => ({ push: line.push }),
}));
vi.mock("@/lib/use-app-auth", () => ({ useAppAuth: () => ({}) }));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
import type {
  MissedCheckIn,
  MySeat,
  PlayerRegistration,
  PlayerTournamentEvent,
} from "@paper-pairings/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JoinEventView } from "@/components/join-event-view";

const register = vi.hoisted(() => vi.fn());
// What an on-demand event's line answers.
const line = vi.hoisted(() => ({
  seat: null as MySeat | null | undefined,
  missed: null as MissedCheckIn | null,
  page: undefined as object | undefined,
  order: null as object | null,
  write: vi.fn(),
  push: vi.fn(),
}));
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useMyEntryOrder: (id: string | null) => (id ? line.order : undefined),
  useMySeat: (id: string | null) => (id ? line.seat : undefined),
  useMissedCheckIn: (id: string | null) => (id ? line.missed : undefined),
  useSeriesPage: () =>
    line.page ? { state: "ready", page: line.page } : { state: "loading" },
  useFeePreview: () => null,
}));
vi.mock("@paper-pairings/core/player-writes", () => ({
  useLivePlayerWrite:
    () => (mutation: FunctionReference<"mutation">, args: unknown) => {
      const name = getFunctionName(mutation);
      if (name === "tournaments/registrations:registerSelf")
        return register(args);
      return line.write(name, args);
    },
}));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));
const web = vi.hoisted(() => ({
  open: vi.fn(async () => {}),
  origin: null as string | null,
}));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: web.open }));
vi.mock("@/lib/web-links", () => ({
  webEventUrl: () => null,
  webConventionUrl: (code: string) =>
    web.origin && `${web.origin}/conventions/${code}`,
}));
vi.mock("@/lib/client-clock", () => ({ useClientClock: () => 0 }));
vi.mock("@/components/public-decklists", () => ({
  PublicDecklists: () => null,
}));
vi.mock("@/components/player/deck", async () => {
  const { useState } = await import("react");
  const { Pressable, Text } = await import("react-native");
  return {
    Deck: ({ onDraft }: { onDraft: (drafting: boolean) => void }) => {
      const [cards, setCards] = useState(0);
      return (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setCards(cards + 1);
            onDraft(true);
          }}
        >
          <Text>{`Cards: ${cards}`}</Text>
        </Pressable>
      );
    },
  };
});
vi.mock("@/components/sign-in-button", () => ({ SignInButton: () => null }));
vi.mock("@/components/toast", () => ({
  Toast: () => null,
  useToast: () => ({ show: vi.fn() }),
}));

const event: PlayerTournamentEvent = {
  tournament: {
    _id: "event" as PlayerTournamentEvent["tournament"]["_id"],
    name: "Friday Modern",
    publicCode: "FRIDAY",
    lifecycle: "upcoming",
    registration: "open",
    visibility: "private",
    startDate: 1000,
    timeZone: "UTC",
    playerCapacity: 8,
    format: "modern",
    isTestEvent: false,
    decklistRequired: false,
    registrationRequiresApproval: false,
  },
  publication: { pairings: false, standings: false, standingsOpen: false },
  registeredCount: 1,
  organizationName: null,
  organizerReviewed: true,
  suspended: false,
  convention: null,
  series: null,
  badgeGate: null,
  joinAccess: { invited: false, canClaim: false },
};
let root: Root;
const open = vi.fn();
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  web.origin = null;
  Object.assign(line, {
    seat: null,
    missed: null,
    page: undefined,
    order: null,
  });
});
function render(
  details: PlayerTournamentEvent,
  registration: PlayerRegistration | null = null,
) {
  act(() =>
    root.render(
      <JoinEventView
        event={details}
        signedIn
        registration={registration}
        inviteCode="ABCDEFGHJK"
        onOpenEvent={open}
      />,
    ),
  );
  return document.querySelector<HTMLElement>('[role="button"]');
}

test("staff viewing a private event need a live invite to register", () => {
  expect(render(event)).toBeNull();
  expect(document.body.textContent).toContain("Invite required");
  expect(
    render({ ...event, joinAccess: { invited: true, canClaim: false } })
      ?.textContent,
  ).toBe("Register for this event");
});

test("the event says when registration closes", () => {
  render(event);
  expect(document.body.textContent).not.toContain("Registration closes");
  const registrationClosesAt = Date.UTC(2099, 2, 6, 18);
  render({
    ...event,
    tournament: { ...event.tournament, registrationClosesAt },
  });
  expect(document.body.textContent).toMatch(/Registration closes.*Mar.* 6/);
});

test("an on-demand event waits until it opens, then takes entries", () => {
  const opened = {
    ...event,
    joinAccess: { invited: true, canClaim: false },
  };
  const on = (opensAt: number, closesAt: number) =>
    render({
      ...opened,
      tournament: { ...event.tournament, onDemand: { opensAt, closesAt } },
    });
  expect(on(Date.UTC(2099, 2, 6), Date.UTC(2099, 2, 7) - 1)).toBeNull();
  expect(document.body.textContent).toContain(
    "The line opens Friday, March 6, 2099 at 12:00 AM UTC.",
  );
  expect(on(0, Date.UTC(2099, 0, 1))?.textContent).toBe("Join the line");
});

const wrongDay = (convention: PlayerTournamentEvent["convention"]) => ({
  ...event,
  tournament: { ...event.tournament, visibility: "public" as const },
  convention,
  badgeGate: "wrong_day" as const,
});
const summerCon = {
  name: "Summer Con",
  publicCode: "SUMCON",
  scheduleWarning: undefined,
};

test("a wrong-day badge sends the player to the convention page or the organizer", async () => {
  web.origin = "https://web.test";
  const button = render(wrongDay(summerCon));
  expect(document.body.textContent).toContain(
    "Your Summer Con badge does not cover this event’s date. Review the convention or contact the organizer.",
  );
  expect(button?.textContent).toBe("Open Summer Con on the web");
  await act(async () => button?.click());
  expect(web.open).toHaveBeenCalledExactlyOnceWith(
    "https://web.test/conventions/SUMCON",
  );
  expect(register).not.toHaveBeenCalled();
});

test("a wrong-day badge without a web address points only to the organizer", () => {
  expect(render(wrongDay(summerCon))).toBeNull();
  expect(document.body.textContent).toContain(
    "Your Summer Con badge does not cover this event’s date. Contact the organizer for help.",
  );
});

test("a wrong-day badge for a hidden convention neither names nor links it", () => {
  web.origin = "https://web.test";
  expect(render(wrongDay(null))).toBeNull();
  expect(document.body.textContent).toContain(
    "Your convention badge does not cover this event’s date. Contact the organizer for help.",
  );
});

test.each(["closed", "full", "badge"])(
  "claims a paid seat directly when %s",
  async (gate) => {
    const button = render({
      ...event,
      tournament: {
        ...event.tournament,
        entryFeeCents: 1500,
        inviteOnly: true,
        automaticWaitlist: true,
        lifecycle: gate === "closed" ? "in_progress" : "upcoming",
      },
      registeredCount: gate === "full" ? 8 : 1,
      series: null,
      badgeGate: gate === "badge" ? "missing" : null,
      joinAccess: { invited: true, canClaim: true },
    });
    expect(button?.textContent).toBe("Claim your seat");
    await act(async () => button?.click());
    expect(register).toHaveBeenCalledWith({
      tournamentId: "event",
      inviteCode: "ABCDEFGHJK",
      claimOnly: true,
    });
    expect(open).toHaveBeenCalledOnce();
  },
);

test("a guest seat replaces a qualifier form without carrying its draft into Claim or a later entry", async () => {
  const ready: PlayerTournamentEvent = {
    ...event,
    convention: {
      name: "Weekend",
      publicCode: "SUMCON",
      scheduleWarning: "same_start",
    },
    tournament: {
      ...event.tournament,
      detailsMarkdown: "Only invited finalists may enter.",
      registrationFields: { publisher: "required", eligibility: "required" },
    },
    joinAccess: { invited: true, canClaim: false },
  };
  render(ready);
  expect(document.body.textContent).toContain(
    "Only invited finalists may enter.",
  );
  const checkbox = () =>
    document.querySelector<HTMLElement>('[role="checkbox"]');
  act(() => checkbox()!.click());
  expect(checkbox()?.textContent).toContain("☑");
  const claim = render({
    ...ready,
    joinAccess: { invited: true, canClaim: true },
  });
  expect(document.querySelector("input")).toBeNull();
  expect(checkbox()).toBeNull();
  expect(claim?.textContent).toBe("Claim your seat");
  expect(document.body.textContent).toContain("Schedule conflict");
  await act(async () => claim!.click());
  expect(register.mock.calls).toEqual([
    [
      {
        tournamentId: "event",
        inviteCode: "ABCDEFGHJK",
        claimOnly: true,
      },
    ],
  ]);
  render(ready);
  expect(checkbox()?.textContent).toContain("☐");
});

test("a full paid qualifier collects its answers before queueing and never opens Checkout", async () => {
  const button = render({
    ...event,
    tournament: {
      ...event.tournament,
      automaticWaitlist: true,
      entryFeeCents: 1500,
      registrationFields: { publisher: "off", eligibility: "required" },
    },
    registeredCount: 8,
    joinAccess: { invited: true, canClaim: false },
  });
  expect(button?.textContent).toBe("Join waitlist");
  act(() => document.querySelector<HTMLElement>('[role="checkbox"]')!.click());
  await act(async () => button!.click());
  expect(register).toHaveBeenCalledWith({
    tournamentId: "event",
    inviteCode: "ABCDEFGHJK",
    answers: { eligible: true },
  });
  expect(open).not.toHaveBeenCalled();
});

const text = () => document.body.textContent;
const press = (label: string) =>
  act(async () => {
    const found = [
      ...document.querySelectorAll<HTMLElement>('[role="button"]'),
    ].find((button) => button.textContent === label);
    if (!found) throw new Error(`Missing ${label} in ${text()}`);
    found.click();
  });
const waiting: PlayerTournamentEvent = {
  ...event,
  tournament: {
    ...event.tournament,
    visibility: "public",
    onDemand: { opensAt: 0, closesAt: Date.UTC(2099, 0, 1) },
  },
  // More than one session's worth, which leaves the line open.
  registeredCount: 12,
  series: { publicCode: "SER234" } as PlayerTournamentEvent["series"],
};
const inLine = {
  _id: "entry",
  entryStatus: "confirmed",
  participationStatus: "active",
  admissionRevision: "r1",
} as PlayerRegistration;
const seat: MySeat = {
  tournamentId: "session" as MySeat["tournamentId"],
  publicCode: "POD003",
  name: "Friday Draft #3",
  lifecycle: "upcoming",
  checkIn: { by: 90_000, done: false, waitingFor: 5 },
};
const page = (registeredCount: number, place: number | null) => ({
  suspended: false,
  sessions: [],
  line: { playerCapacity: 8, registeredCount, place, checkInMinutes: 5 },
});

test("a player joins an on-demand event's line, sees their place and can leave", async () => {
  line.page = page(5, null);
  render(waiting);
  expect(text()).toContain("5 of 8 players for the next session");
  expect(text()).toContain("5 minutes to check in");
  expect(text()).not.toMatch(/full|spots left|See all sessions/);
  await press("Join the line");
  expect(register).toHaveBeenCalledOnce();
  // This screen is where they wait.
  expect(open).not.toHaveBeenCalled();

  line.page = page(6, 3);
  line.order = { orderId: "order", cancelOutcome: "hold_released" };
  const paid = {
    ...waiting,
    tournament: { ...waiting.tournament, entryFeeCents: 1500 },
  };
  render(paid, inLine);
  expect(text()).toContain("You’re number 3 in line.");
  expect(text()).toContain("Leaving before then releases it");
  await press("Leave the line");
  expect(line.write).not.toHaveBeenCalled();
  await press("Confirm: leave the line");
  expect(line.write).toHaveBeenCalledExactlyOnceWith(
    "tournaments/registrations:cancelMyRegistration",
    {
      tournamentId: "event",
      expectedRevision: "r1",
      expectedCancellation: { orderId: "order", outcome: "hold_released" },
    },
  );
});

test("a player submits their decklist while they wait in line", async () => {
  line.page = page(5, 3);
  const collects = {
    ...waiting,
    tournament: { ...waiting.tournament, decklistRequired: true },
  };
  render(collects);
  expect(document.querySelector('[role="tab"]')).toBeNull();
  render(collects, inLine);
  const tab = async (name: string) => {
    const found = [
      ...document.querySelectorAll<HTMLElement>('[role="tab"]'),
    ].find((item) => item.textContent === name)!;
    await act(async () => found.click());
  };
  expect(text()).toContain("You’re number 3 in line.");
  expect(text()).not.toContain("Cards");
  await tab("Deck");
  await press("Cards: 0");
  // A draft survives a look at the line.
  await tab("Line");
  await tab("Deck");
  expect(text()).toContain("Cards: 1");
  render(waiting, inLine);
  expect(document.querySelector('[role="tab"]')).toBeNull();
});

test("a seat from the line replaces joining, and a missed check-in says so", async () => {
  line.page = page(4, null);
  // Joining is never offered before the seat is known.
  line.seat = undefined;
  render(waiting);
  expect(text()).not.toContain("Join the line");
  line.seat = seat;
  render(waiting);
  expect(text()).toContain("You have a seat in Friday Draft #3");
  expect(text()).toContain("Check in within 1:30 or it goes to the next");
  expect(text()).not.toContain("Join the line");
  line.write.mockRejectedValueOnce(new Error("Your session changed."));
  await press("Check in");
  expect(line.write).toHaveBeenCalledWith("tournaments/player:checkInSelf", {
    tournamentId: "session",
  });
  expect(document.querySelector('[role="alert"]')?.textContent).toBe(
    "Your session changed.",
  );
  line.seat = { ...seat, checkIn: { done: true, waitingFor: 1 } };
  render(waiting);
  expect(text()).toContain("You’re checked in. Waiting for 1 more player.");
  await press("Session details, or give up your seat");
  expect(line.push).toHaveBeenCalledWith({
    pathname: "/tournaments/[code]",
    params: { code: "POD003" },
  });
  line.seat = { ...seat, lifecycle: "in_progress", checkIn: null };
  render(waiting);
  expect(text()).toContain("Open my player view");

  line.seat = null;
  line.missed = { session: "Friday Draft #3", held: false };
  render(waiting, { ...inLine, entryStatus: "cancelled" });
  expect(text()).toContain(
    "You missed check-in for Friday Draft #3, so you lost your seat. You can join the line again.",
  );
  expect(text()).not.toContain("previous registration was cancelled");
  expect(text()).toContain("Join the line");
});

test("a session still taking players from the line sends others back to it", () => {
  render({
    ...waiting,
    tournament: {
      ...waiting.tournament,
      onDemand: undefined,
      forming: true,
      registration: "closed",
    },
  });
  expect(text()).toContain("takes its players from the event’s line");
  expect(text()).toContain("See the line and other sessions");
});
