import { getFunctionName, type FunctionReference } from "convex/server";
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => ({ live: true, scope: "fixture", subject: "a" }),
}));
vi.mock("expo-router", () => ({ useIsFocused: () => true }));
vi.mock("@/components/unverified-viewer-actions", () => ({
  UnverifiedViewerActions: () => null,
}));
import type { PlayerTournamentEvent } from "@paper-pairings/core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { JoinEventView } from "@/components/join-event-view";

const register = vi.hoisted(() => vi.fn());
vi.mock("@paper-pairings/core", async (original) => ({
  ...(await original<typeof import("@paper-pairings/core")>()),
  useMyEntryOrder: () => null,
  useFeePreview: () => null,
}));
vi.mock("@paper-pairings/core/player-writes", () => ({
  useLivePlayerWrite:
    () => (mutation: FunctionReference<"mutation">, args: unknown) => {
      const name = getFunctionName(mutation);
      if (name === "tournaments/registrations:registerSelf")
        return register(args);

      throw new Error("Unexpected write " + name);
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
});
function render(details: PlayerTournamentEvent) {
  act(() =>
    root.render(
      <JoinEventView
        event={details}
        signedIn
        registration={null}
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
    "Registration opens Friday, March 6, 2099 at 12:00 AM UTC.",
  );
  expect(on(0, Date.UTC(2099, 0, 1))?.textContent).toBe(
    "Register for this event",
  );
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
