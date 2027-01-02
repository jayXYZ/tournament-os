import { usePlayerConnection } from "@/lib/player-connection";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { convex } from "@/lib/convex";
import { foregroundBehavior } from "@/lib/foreground";
import { onForegroundReturn } from "@/lib/foreground-return";
import { useAuth } from "@clerk/expo";
import { useConvexAuth } from "convex/react";
import { useEffect } from "react";
import { Platform } from "react-native";
import * as Notifications from "expo-notifications";
import { router } from "expo-router";
import { notificationLink, syncDevice } from "@/lib/notification-device";

let foregroundSession: symbol | null = null;

// Resolve under current access, without putting event or account details
// into the provider payload. Fail closed if access cannot be verified within
// Expo's foreground handler deadline.
if (Platform.OS !== "web")
  Notifications.setNotificationHandler({
    handleNotification: async ({ request }) => {
      const link = notificationLink(request.content.data ?? {});
      const session = foregroundSession;
      if (!link || !session || !convex.connectionState().isWebSocketConnected)
        return foregroundBehavior(null);
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const target = await Promise.race([
          convex.query(api.push.resolve, link.params),
          new Promise<null>((resolve) => {
            timeout = setTimeout(() => resolve(null), 2000);
          }),
        ]);
        return foregroundBehavior(
          session === foregroundSession &&
            convex.connectionState().isWebSocketConnected
            ? (target?.foreground ?? null)
            : null,
        );
      } catch {
        return foregroundBehavior(null);
      } finally {
        clearTimeout(timeout);
      }
    },
  });

export function NotificationBridge() {
  const { isLoaded, userId } = useAuth();
  const { isAuthenticated } = useConvexAuth();
  const { live, rechecking, scope } = usePlayerConnection();
  useEffect(() => {
    if (live && !rechecking && isAuthenticated) foregroundSession = Symbol();
    return () => {
      foregroundSession = null;
    };
  }, [live, rechecking, scope, isAuthenticated]);
  useEffect(() => {
    if (!isLoaded || Platform.OS === "web") return;
    const refresh = (token?: Notifications.DevicePushToken) => {
      void syncDevice(
        userId ?? null,
        isAuthenticated ? "refresh" : "verify",
        token,
      ).catch(() => {});
    };
    refresh();
    // Picks up a permission changed in system settings.
    const stop = onForegroundReturn(refresh);
    const rotation = Notifications.addPushTokenListener(refresh);
    return () => {
      stop();
      rotation.remove();
    };
  }, [isLoaded, userId, isAuthenticated]);

  useEffect(() => {
    if (Platform.OS === "web") return;
    let last: string | undefined;
    function open(response: Notifications.NotificationResponse | null) {
      if (
        !response ||
        response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER
      )
        return;
      const { identifier, content } = response.notification.request;
      const link = notificationLink(content.data ?? {});
      if (!link || identifier === last) return;
      last = identifier;
      router.push(link);
      Notifications.clearLastNotificationResponse();
    }
    const taps = Notifications.addNotificationResponseReceivedListener(open);
    open(Notifications.getLastNotificationResponse());
    return () => taps.remove();
  }, []);
  return null;
}
