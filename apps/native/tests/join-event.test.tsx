import { getFunctionName, type FunctionReference } from "convex/server";
vi.mock("@/lib/player-connection", () => ({
  usePlayerConnection: () => ({ live: true, scope: "fixture", subject: "a" }),
}));
const push = vi.hoisted(() => vi.fn());
vi.mock("expo-router", () => ({
  useIsFocused: () => true,
  useRouter: () => ({ push }),
}));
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
  useLivePlayerWrite:
    () => (mutation: FunctionReference<"mutation">, args: unknown) => {
      const name = getFunctionName(mutation);
      if (name === "tournaments/registrations:registerSelf")
        return register(args);

      throw new Error("Unexpected write " + name);
    },
  useMyEntryOrder: () => null,
  useFeePreview: () => null,
}));
vi.mock("react-native-safe-area-context", async () => ({
  SafeAreaView: (await import("react-native")).View,
}));
vi.mock("expo-web-browser", () => ({ openBrowserAsync: vi.fn() }));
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
    lifecycle: "registration",
    visibility: "private",
    startDate: 1000,
    timeZone: "UTC",
    playerCapacity: 8,
    format: "modern",
    isTestEvent: false,
    decklistRequired: false,
    registrationRequiresApproval: false,
  },
  publication: { pairings: false, standings: false },
  registeredCount: 1,
  organizationName: null,
  convention: null,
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

test("an on-demand event waits for its day, then takes entries", () => {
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
    "Registration opens on Friday, March 6, 2099.",
  );
  expect(on(0, Date.UTC(2099, 0, 1))?.textContent).toBe(
    "Register for this event",
  );
});

test("a full on-demand event opens the next one with the same invite", () => {
  const button = render({
    ...event,
    registeredCount: 8,
    joinAccess: { invited: true, canClaim: false },
    nextEvent: {
      name: "Friday Modern #2",
      publicCode: "NEXT22",
      registeredCount: 1,
      playerCapacity: 8,
    },
  });
  expect(document.body.textContent).toContain(
    "Friday Modern #2 is next: 1 of 8 registered.",
  );
  expect(button?.textContent).toBe("Go to next event");
  act(() => button?.click());
  expect(push).toHaveBeenCalledWith({
    pathname: "/tournaments/[code]",
    params: { code: "NEXT22", invite: "ABCDEFGHJK" },
  });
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
        lifecycle: gate === "closed" ? "in_progress" : "registration",
      },
      registeredCount: gate === "full" ? 8 : 1,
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
      myBadgeCompsThisEvent: false,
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
