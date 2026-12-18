import { useAuth } from "@clerk/expo";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  paymentReturnState,
  unconfirmedEntryPayment,
  useViewerAuthGate,
} from "@paper-pairings/core";
import { useConvexConnectionState, useQuery } from "convex/react";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useId, useRef } from "react";
import { ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/button";
import { SignInButton } from "@/components/sign-in-button";
import { UnverifiedViewerShell } from "@/components/unverified-viewer-shell";
import {
  nativeCheckoutEnabled,
  useCheckoutBrowser,
} from "@/lib/checkout-browser";
import { formatCents } from "@/lib/format";
import { palette } from "@/lib/palette";
import { useAppAuth } from "@/lib/use-app-auth";
import { useEntryCheckout } from "@/lib/use-entry-checkout";

const messages = {
  loading: "Checking your payment…",
  missing:
    "No payment found. Check that you’re signed in with the account you used to pay.",
  awaiting:
    "Waiting for payment confirmation. If you paid, wait here for the update.",
  required: "Payment isn’t confirmed. If you just paid, wait for the update.",
  confirmed: "Payment received. Your seat is confirmed.",
  unconfirmed: unconfirmedEntryPayment,
  refunded: "Your payment was refunded in full.",
  partially_refunded:
    "Your payment was partially refunded. Contact the organizer if you have questions about the amount.",
  disputed: "This payment is under dispute.",
  incomplete:
    "Payment was not completed. Return to the event to check your registration.",
};

export default function PaymentScreen() {
  const { code } = useLocalSearchParams<{ code: string }>();
  const router = useRouter();
  const focused = useIsFocused();
  const { userId, sessionId } = useAuth();
  const gate = useViewerAuthGate(useAppAuth());
  const { browser } = useCheckoutBrowser();
  const owner = useRef<object | null>(null);
  useEffect(() => {
    if (!focused || browser?.code !== code) return;
    if (browser.subject !== userId) {
      browser.close(true);
      return;
    }
    const lease = {};
    owner.current = lease;
    return () => {
      // Strict Mode immediately reattaches the same screen during mount.
      queueMicrotask(() => {
        if (owner.current === lease) browser.close(true);
      });
    };
  }, [focused, browser, code, userId, sessionId]);
  const valid =
    typeof code === "string" && /^[0-9A-HJKMNP-TV-Z]{6}$/.test(code);
  const enabled = nativeCheckoutEnabled() && valid;
  if (enabled && gate === "unverified") return <UnverifiedViewerShell />;
  return (
    <SafeAreaView style={styles.page} edges={["bottom"]}>
      <ScrollView contentContainerStyle={styles.content}>
        {!enabled ? (
          <Text style={styles.text}>App checkout isn’t available.</Text>
        ) : gate === "signedOut" ? (
          <SignInButton label="Sign in to check your payment" />
        ) : gate === "ready" && userId && focused ? (
          <Order
            key={JSON.stringify([code, userId, sessionId])}
            code={code}
            subject={userId}
          />
        ) : (
          <Text style={styles.text}>Checking your account…</Text>
        )}
        <Button
          variant="outline"
          label={valid ? "Back to event" : "Back to home"}
          onPress={() =>
            router.dismissTo(
              valid
                ? { pathname: "/tournaments/[code]", params: { code } }
                : "/",
            )
          }
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function Order({ code, subject }: { code: string; subject: string }) {
  const { isWebSocketConnected, connectionCount } = useConvexConnectionState();
  const { browser, revision } = useCheckoutBrowser();
  const checkout = useEntryCheckout(code, true);
  // Re-subscribe after the browser exits. An old snapshot must not enable
  // another attempt while the transport is catching up.
  const observation = useId();
  const event = useQuery(
    api.payments.queries.getMyEntryPayment,
    isWebSocketConnected && !browser
      ? {
          publicCode: code,
          expectedSubject: subject,
          observation: JSON.stringify([observation, connectionCount, revision]),
        }
      : "skip",
  );
  if (!isWebSocketConnected)
    return <Text style={styles.text}>Reconnect to check your payment.</Text>;
  if (browser)
    return <Text style={styles.text}>Checkout is open in your browser.</Text>;
  if (event === null)
    return <Text style={styles.text}>Event unavailable for this account.</Text>;
  const state = paymentReturnState(event?.order, event?.confirmed);
  const order = event?.order;
  return (
    <>
      {event && <Text style={styles.title}>{event.name}</Text>}
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        {messages[state]}
      </Text>
      {event && order && (state === "awaiting" || state === "required") && (
        <>
          <Button
            label={`Retry payment · ${formatCents(order.totalCents)}`}
            busy={checkout.busy}
            disabled={checkout.disabled}
            onPress={() =>
              void checkout.pay({
                tournamentId: event.tournamentId,
                expectedOrderId: order.orderId,
              })
            }
          />
          {checkout.error && <Text style={styles.text}>{checkout.error}</Text>}
        </>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: palette.background },
  content: { padding: 20, gap: 16 },
  title: { fontSize: 22, fontWeight: "700", color: palette.foreground },
  text: { fontSize: 16, color: palette.foreground },
});
