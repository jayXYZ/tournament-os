import { api } from "@paper-pairings/backend/convex/_generated/api";
import * as Notifications from "expo-notifications";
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
  const state = await Notifications.getPermissionsAsync();
  if (
    state.granted ||
    state.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL
  ) {
    if (
      Platform.OS === "android" &&
      (await Notifications.getNotificationChannelAsync("tournaments"))
        ?.importance === Notifications.AndroidImportance.NONE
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

export function syncDevice(
  subject: string | null,
  mode: "enable" | "refresh" | "detach" | "verify" = "refresh",
  devicePushToken?: Notifications.DevicePushToken,
) {
  const platform = Platform.OS;
  if (platform !== "android" && platform !== "ios") return Promise.resolve();
  if (subject !== owner || mode === "detach") {
    generation++;
    owner = subject;
    refreshes = Promise.resolve();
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
      await Notifications.setNotificationChannelAsync("tournaments", {
        name: "Tournaments",
        importance: Notifications.AndroidImportance.HIGH,
      });
    if (
      mode === "enable" &&
      (await Notifications.getPermissionsAsync()).canAskAgain
    )
      await Notifications.requestPermissionsAsync();
    const status = await permission();
    const environment =
      process.env.EXPO_PUBLIC_PUSH_ENVIRONMENT === "production"
        ? "production"
        : "development";
    const token =
      status === "allowed"
        ? (
            await Notifications.getExpoPushTokenAsync({
              projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID,
              devicePushToken,
            })
          ).data
        : undefined;
    if (epoch !== generation) return;
    await convex.mutation(api.push.register, {
      ...current,
      platform,
      environment,
      token,
      permission: status,
      prefer: mode === "enable",
    });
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
