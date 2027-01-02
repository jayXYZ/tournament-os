import { foregroundBehavior, observePlayerView } from "@/lib/foreground";
import type { MyCurrentMatch } from "@paper-pairings/core";
import { beforeEach, expect, test, vi } from "vitest";
import { notificationLink, syncDevice } from "@/lib/notification-device";
const mocks = vi.hoisted(() => ({
  data: null as string | null,
  grant: false,
  request: vi.fn(),
  mutate: vi.fn(),
  getToken: vi.fn(),
  getDeviceToken: vi.fn(),
}));
vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));
vi.mock("expo-notifications", () => ({
  getPermissionsAsync: async () => ({
    granted: mocks.grant,
    status: mocks.grant ? "granted" : "denied",
    canAskAgain: true,
  }),
  IosAuthorizationStatus: { PROVISIONAL: 3 },
  requestPermissionsAsync: mocks.request,
  getDevicePushTokenAsync: mocks.getDeviceToken,
  getExpoPushTokenAsync: mocks.getToken,
}));
vi.mock("expo-crypto", () => ({
  randomUUID: () => "de58ba27-7e85-401b-9545-c50b2fe106eb",
}));
vi.mock("@/lib/convex", () => ({ convex: { mutation: mocks.mutate } }));
vi.mock("expo-secure-store", () => ({
  getItemAsync: () => mocks.data,
  setItemAsync: (_: string, data: string) => {
    mocks.data = data;
  },
  deleteItemAsync: () => {
    mocks.data = null;
  },
}));
beforeEach(async () => {
  // Forget the last test's account and registration.
  await syncDevice(null);
  mocks.data = null;
  mocks.grant = false;
  vi.clearAllMocks();
  mocks.getToken.mockResolvedValue({ data: "synthetic" });
  mocks.getDeviceToken.mockResolvedValue(device);
});
const device = { type: "ios" as const, data: "device" };
const rotated = { type: "ios" as const, data: "rotated" };
test("resume does not prompt, denial recovers in Settings and rotation does not take priority", async () => {
  await syncDevice("first");
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.mutate).not.toHaveBeenCalled();
  await syncDevice("first", "enable");
  expect(mocks.request).toHaveBeenCalledOnce();
  expect(mocks.mutate.mock.calls[0][1]).toMatchObject({
    permission: "denied",
    token: undefined,
  });
  mocks.grant = true;
  const token = { type: "ios" as const, data: "new" };
  await syncDevice("first", "refresh", token);
  expect(mocks.getToken).toHaveBeenCalledWith(
    expect.objectContaining({ devicePushToken: token }),
  );
  expect(mocks.mutate.mock.calls[1][1]).toMatchObject({
    token: "synthetic",
    prefer: false,
  });
  mocks.grant = false;
  await syncDevice("first");
  expect(mocks.mutate.mock.calls[2][1]).toMatchObject({
    permission: "denied",
    token: undefined,
  });
  expect(mocks.request).toHaveBeenCalledOnce();
});
test("an unchanged device sends nothing until its token, permission or hour changes", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    mocks.grant = true;
    await syncDevice("first", "enable");
    // The listener call that reading the device token causes, then a resume.
    await syncDevice("first", "refresh", device);
    await syncDevice("first");
    expect(mocks.getDeviceToken).toHaveBeenCalledOnce();
    expect(mocks.getToken).toHaveBeenCalledOnce();
    expect(mocks.mutate).toHaveBeenCalledOnce();

    await syncDevice("first", "refresh", rotated);
    expect(mocks.mutate).toHaveBeenCalledTimes(2);
    await syncDevice("first");
    expect(mocks.mutate).toHaveBeenCalledTimes(2);

    mocks.grant = false;
    await syncDevice("first");
    await syncDevice("first");
    expect(mocks.mutate).toHaveBeenCalledTimes(3);

    vi.setSystemTime(Date.now() + 61 * 60 * 1000);
    await syncDevice("first");
    expect(mocks.mutate).toHaveBeenCalledTimes(4);

    vi.setSystemTime(Date.now() - 2 * 60 * 60 * 1000);
    await syncDevice("first");
    expect(mocks.mutate).toHaveBeenCalledTimes(5);

    // The player's own tap always registers.
    await syncDevice("first", "enable");
    expect(mocks.mutate).toHaveBeenCalledTimes(6);
  } finally {
    vi.useRealTimers();
  }
});
test("a registration the server never accepted is tried again", async () => {
  mocks.grant = true;
  mocks.mutate.mockRejectedValueOnce(new Error("offline"));
  await expect(syncDevice("first", "enable")).rejects.toThrow();
  await syncDevice("first");
  expect(mocks.mutate).toHaveBeenCalledTimes(2);
});
test("a rotated token that could not register is tried on the next refresh", async () => {
  mocks.grant = true;
  await syncDevice("first", "enable");
  mocks.getDeviceToken.mockResolvedValue(rotated);

  mocks.getToken.mockRejectedValueOnce(new Error("offline"));
  await expect(syncDevice("first", "refresh", rotated)).rejects.toThrow();
  expect(mocks.mutate).toHaveBeenCalledOnce();
  await syncDevice("first");
  expect(mocks.mutate).toHaveBeenCalledTimes(2);

  // Rotated back while the session was being confirmed.
  mocks.getDeviceToken.mockResolvedValue(device);
  await syncDevice("first", "verify", device);
  expect(mocks.mutate).toHaveBeenCalledTimes(2);
  await syncDevice("first");
  expect(mocks.mutate).toHaveBeenCalledTimes(3);
  expect(mocks.getToken).toHaveBeenLastCalledWith(
    expect.objectContaining({ devicePushToken: device }),
  );
});
test("a token that rotates during a registration is registered next", async () => {
  mocks.grant = true;
  await syncDevice("first", "enable");
  mocks.mutate.mockImplementationOnce(() =>
    syncDevice("first", "verify", rotated),
  );
  await syncDevice("first", "enable");
  mocks.getDeviceToken.mockResolvedValue(rotated);
  await syncDevice("first");
  expect(mocks.mutate).toHaveBeenCalledTimes(3);
});
test("signing back in registers again if sign-out left the binding stored", async () => {
  mocks.grant = true;
  await syncDevice("first", "enable");
  const stored = mocks.data;
  await syncDevice(null);
  mocks.data = stored;
  await syncDevice("first");
  expect(mocks.mutate).toHaveBeenCalledTimes(3);
});
test("sign-out and account switch detach even after a failed provider refresh", async () => {
  mocks.grant = true;
  await syncDevice("first", "enable");
  const { installation } = mocks.mutate.mock.calls[0][1];
  mocks.getToken.mockRejectedValueOnce(new Error("offline"));
  await expect(syncDevice("first", "refresh", rotated)).rejects.toThrow();
  await syncDevice("second");
  expect(mocks.mutate.mock.calls[1][1]).toEqual({ installation });
  expect(mocks.data).toBeNull();
  await syncDevice("second", "enable");
  await syncDevice(null);
  expect(mocks.data).toBeNull();
  expect(mocks.mutate).toHaveBeenCalledTimes(4);
});
test("only an opaque reference reaches the signed-in resolver", () => {
  expect(notificationLink({ url: "/tournaments/private" })).toBeNull();
  const reference = "de58ba27-7e85-401b-9545-c50b2fe106eb";
  expect(
    notificationLink({
      reference,
      matchId: "other",
      code: "hidden",
      destination: "convention",
    }),
  ).toEqual({ pathname: "/notice", params: { reference } });
  expect(Object.values(foregroundBehavior(null)).every((value) => !value)).toBe(
    true,
  );
});

test("a stalled Expo request cannot block sign-out or reattach a signed-out device", async () => {
  mocks.grant = true;
  await syncDevice("first", "enable");
  let release!: (value: { data: string }) => void;
  let signal!: () => void;
  const started = new Promise<void>((resolve) => {
    signal = resolve;
  });
  mocks.getToken.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
        signal();
      }),
  );
  const stale = syncDevice("first", "refresh", rotated);
  await started;
  await syncDevice(null);
  expect(mocks.data).toBeNull();
  expect(mocks.mutate.mock.calls[1][1]).toEqual({
    installation: mocks.mutate.mock.calls[0][1].installation,
  });
  release({ data: "late" });
  await stale;
  expect(mocks.mutate).toHaveBeenCalledTimes(2);
});

test("only suppress the foreground banner for a focused event with the corresponding in-app notice", () => {
  const target = {
    registrationId: "seat",
    notice: "pairing" as const,
  };
  expect(foregroundBehavior(target).shouldShowBanner).toBe(true);
  const close = observePlayerView({
    myRegistrationId: "seat",
  } as MyCurrentMatch);
  expect(foregroundBehavior(target).shouldShowBanner).toBe(false);
  expect(
    foregroundBehavior({ ...target, registrationId: "other" }).shouldShowBanner,
  ).toBe(true);
  expect(
    foregroundBehavior({ ...target, notice: "reminder" }).shouldShowBanner,
  ).toBe(true);
  // A seat is lost if nobody hears it.
  expect(
    foregroundBehavior({ ...target, notice: "check_in" }).shouldShowBanner,
  ).toBe(true);
  close();
  const stop = observePlayerView({
    myRegistrationId: "seat",
    alerts: {
      inApp: {
        pairing: false,
        tournament: true,
        round: false,
        reminder: false,
      },
    },
  } as MyCurrentMatch);
  expect(foregroundBehavior(target).shouldShowBanner).toBe(true);
  expect(
    foregroundBehavior({ ...target, notice: "tournament" }).shouldShowBanner,
  ).toBe(false);
  stop();
  expect(foregroundBehavior(target).shouldShowBanner).toBe(true);
});
