import { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  AndroidImportance,
  getDevicePushTokenAsync,
  getExpoPushTokenAsync,
  getNotificationChannelAsync,
  getPermissionsAsync,
  IosAuthorizationStatus,
  requestPermissionsAsync,
  setNotificationChannelAsync,
  type DevicePushToken,
} from "expo-notifications";
import * as SecureStore from "expo-secure-store";
import { randomUUID } from "expo-crypto";
import { Platform } from "react-native";
import { convex } from "./convex";

const storageKey = "paper-pairings.push";
type Binding = { installation: string; subject: string };
export async function binding(): Promise<Binding | null> {
  const stored = await SecureStore.getItemAsync(storageKey);
  return stored ? JSON.parse(stored) : null;
}

export async function permission() {
  const state = await getPermissionsAsync();
  if (
    state.granted ||
    state.ios?.status === IosAuthorizationStatus.PROVISIONAL
  ) {
    if (
      Platform.OS === "android" &&
      (await getNotificationChannelAsync("tournaments"))?.importance ===
        AndroidImportance.NONE
    )
      return "denied";
    return "allowed";
  }
  return state.status === "undetermined" ? "undecided" : "denied";
}

// Serialize local binding changes separately from provider requests. A slow
// token fetch cannot delay revocation. On an account change, invalidate the
// entire old queue before looking up the installation in SecureStore.
let owner: string | null = null;
let generation = 0;
let bindings = Promise.resolve();
let refreshes = Promise.resolve();

// The last registration the server accepted. Expo's token follows the device
// token, and a new device token arrives through addPushTokenListener, so a
// refresh that matches needs no request. The server can drop a token on its
// own, so register again on each launch and after an hour.
let registered: { key: string; deviceToken?: string; at: number } | null = null;
// The last device token the listener reported. Remember it even if this call
// cannot register it, so the next refresh tries again.
let reported: string | null = null;
const maxAge = 60 * 60 * 1000;

export function syncDevice(
  subject: string | null,
  mode: "enable" | "refresh" | "detach" | "verify" = "refresh",
  devicePushToken?: DevicePushToken,
) {
  const platform = Platform.OS;
  if (platform !== "android" && platform !== "ios") return Promise.resolve();
  if (devicePushToken) reported = JSON.stringify(devicePushToken.data);
  if (subject !== owner || mode === "detach") {
    generation++;
    owner = subject;
    refreshes = Promise.resolve();
    registered = null;
  }
  const epoch = generation;
  const prepare = bindings.then(async () => {
    let current = await binding();
    if (current && (subject !== current.subject || mode === "detach")) {
      await convex.mutation(api.push.detach, {
        installation: current.installation,
      });
      await SecureStore.deleteItemAsync(storageKey);
      current = null;
    }
    if (
      !subject ||
      epoch !== generation ||
      mode === "detach" ||
      mode === "verify"
    )
      return null;
    if (!current && mode === "enable") {
      current = { installation: randomUUID(), subject };
      await SecureStore.setItemAsync(storageKey, JSON.stringify(current));
    }
    return current;
  });
  bindings = prepare.then(
    () => {},
    () => {},
  );
  if (!subject || mode === "detach" || mode === "verify")
    return prepare.then(() => {});
  const next = Promise.all([refreshes, prepare]).then(async ([, current]) => {
    if (!current || epoch !== generation) return;
    if (platform === "android")
      await setNotificationChannelAsync("tournaments", {
        name: "Tournaments",
        importance: AndroidImportance.HIGH,
      });
    if (mode === "enable" && (await getPermissionsAsync()).canAskAgain)
      await requestPermissionsAsync();
    const status = await permission();
    const environment =
      process.env.EXPO_PUBLIC_PUSH_ENVIRONMENT === "production"
        ? "production"
        : "development";
    const key = JSON.stringify([current, environment, status]);
    if (
      mode === "refresh" &&
      registered?.key === key &&
      // A clock set far back must not stop registration.
      Math.abs(Date.now() - registered.at) < maxAge &&
      (status !== "allowed" || !reported || reported === registered.deviceToken)
    )
      return;
    // Reading the device token also fires addPushTokenListener with the same
    // value. Keep it, so the refresh that follows matches.
    const device =
      status === "allowed"
        ? (devicePushToken ?? (await getDevicePushTokenAsync()))
        : undefined;
    const token =
      device &&
      (
        await getExpoPushTokenAsync({
          projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID,
          devicePushToken: device,
        })
      ).data;
    if (epoch !== generation) return;
    await convex.mutation(api.push.register, {
      ...current,
      platform,
      environment,
      token,
      permission: status,
      prefer: mode === "enable",
    });
    if (epoch === generation)
      registered = {
        key,
        deviceToken: device && JSON.stringify(device.data),
        at: Date.now(),
      };
  });
  refreshes = next.catch(() => {});
  return next;
}

export function notificationLink(data: Record<string, unknown>) {
  if (
    typeof data.reference !== "string" ||
    !/^[0-9a-f-]{36}$/i.test(data.reference)
  )
    return null;
  return {
    pathname: "/notice" as const,
    params: {
      reference: data.reference,
    },
  };
}
