import { ConnectionStatus } from "@/components/connection-status";
import { RetryBoundary } from "@/components/player/controls";
import { usePlayerConnection } from "@/lib/player-connection";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import {
  paymentReturnState,
  unconfirmedEntryPayment,
  unpaidEntry,
  scheduleWarningText,
} from "@paper-pairings/core";
import { useConvexConnectionState, useQuery } from "convex/react";
import {
  Redirect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import { useEffect, useId, useRef } from "react";
import { Platform, ScrollView, StyleSheet, Text } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "@/components/button";
import { SignInButton } from "@/components/sign-in-button";
import { UnverifiedViewerShell } from "@/components/unverified-viewer-shell";
import {
  nativeCheckoutEnabled,
  useCheckoutBrowser,
} from "@/lib/checkout-browser";
import { formatCents, repeatCancellationWarning } from "@/lib/format";
import { palette } from "@/lib/palette";
import { onDemandRegistration } from "@paper-pairings/shared/event-start";
import { useClientClock } from "@/lib/client-clock";
import { useEntryCheckout, useOfferExpired } from "@/lib/use-entry-checkout";

const blocked = {
  full: "This tournament is full. Check the event for available places.",
  closed: "Registration is closed.",
  over: "Registration is closed.",
  early: "Registration isn’t open yet. Check the event for its day.",
  badge: "Check your convention badge before paying.",
  included: "Your badge includes this event. Return to the event to register.",
  review: "Review your registration at the event before paying.",
  expired:
    "This payment offer has expired. Check your registration at the event.",
};

const messages = {
  loading: "Checking your payment…",
  missing:
    "No payment found. Check that you’re signed in with the account you used to pay.",
  awaiting:
    "Waiting for payment confirmation. If you paid, wait here for the update.",
  required: "Payment isn’t confirmed. If you just paid, wait for the update.",
  confirmed: "Payment received. Your seat is confirmed.",
  held: "Your seat is confirmed. Your card is on hold, and you’ll be charged when play starts.",
  unconfirmed: unconfirmedEntryPayment,
  unpaid: unpaidEntry,
  refunded: "Your payment was refunded in full.",
  partially_refunded:
    "Your payment was partially refunded. Contact the organizer if you have questions about the amount.",
  disputed: "This payment is under dispute.",
  incomplete:
    "Payment was not completed. Return to the event to check your registration.",
};

export default function PaymentScreen() {
  const { code, invite } = useLocalSearchParams<{
    code: string;
    invite?: string;
  }>();
  const event = {
    pathname: "/tournaments/[code]",
    params: { code, ...(invite && { invite }) },
  } as const;
  const router = useRouter();
  const focused = useIsFocused();
  const { live, scope, subject, status } = usePlayerConnection();
  const { browser } = useCheckoutBrowser();
  const owner = useRef<object | null>(null);
  useEffect(() => {
    if (!focused || browser?.code !== code) return;
    if (browser.subject !== subject || status === "unverified") {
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
  }, [focused, browser, code, subject, status]);
  const valid =
    typeof code === "string" && /^[0-9A-HJKMNP-TV-Z]{6}$/.test(code);
  const enabled = nativeCheckoutEnabled() && valid;
  if (enabled && status === "unverified") return <UnverifiedViewerShell />;
  return (
    <SafeAreaView style={styles.page} edges={["left", "right", "bottom"]}>
      <ScrollView contentContainerStyle={styles.content}>
        {!enabled ? (
          <Text style={styles.text}>App checkout isn’t available.</Text>
        ) : !live ? (
          <ConnectionStatus />
        ) : focused ? (
          <RetryBoundary
            key={JSON.stringify([code, scope])}
            fallback={(retry) => (
              <>
                <Text accessibilityRole="alert" style={styles.text}>
                  Couldn’t check this event. Check your connection and try
                  again.
                </Text>
                <Button label="Check event" onPress={retry} />
              </>
            )}
          >
            <ReturnGate code={code} subject={subject} />
          </RetryBoundary>
        ) : (
          <Text style={styles.text}>Checking your account…</Text>
        )}
        <Button
          variant="outline"
          label={valid ? "Back to event" : "Back to home"}
          onPress={() => router.dismissTo(valid ? event : "/")}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

function ReturnGate({
  code,
  subject,
}: {
  code: string;
  subject: string | null;
}) {
  const event = useQuery(api.tournaments.lifecycle.getPublicTournament, {
    publicCode: code,
  });
  if (event === undefined)
    return (
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        Checking the event…
      </Text>
    );
  if (event?.tournament.format === "registration only")
    return (
      <Redirect href={{ pathname: "/tournaments/[code]", params: { code } }} />
    );
  if (!subject)
    return (
      <SignInButton
        label={
          event ? "Sign in to check your payment" : "Sign in to view the event"
        }
      />
    );
  if (!event)
    return (
      <Text accessibilityRole="alert" style={styles.text}>
        Event unavailable for this account.
      </Text>
    );
  // Keep event access live while the order reader waits for a manual retry.
  return (
    <RetryBoundary
      fallback={(retry) => (
        <>
          <Text accessibilityRole="alert" style={styles.text}>
            Couldn’t check your payment. If you just paid, check the status
            before trying to pay again.
          </Text>
          <Button label="Check payment status" onPress={retry} />
        </>
      )}
    >
      <Order code={code} subject={subject} />
    </RetryBoundary>
  );
}

function Order({ code, subject }: { code: string; subject: string }) {
  const { isWebSocketConnected, connectionCount } = useConvexConnectionState();
  const { browser, revision } = useCheckoutBrowser();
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
  const order = event?.order;
  const state = paymentReturnState(order, event?.confirmed);
  const now = useClientClock({ enabled: !!event?.onDemandDay });
  const window = onDemandRegistration(
    { lifecycle: "registration", onDemand: event?.onDemandDay },
    now,
  );
  const block = useOfferExpired(order?.offerExpiresAt)
    ? "expired"
    : (event?.retryBlocked ?? (window === "open" ? undefined : window));
  const pending = state === "awaiting" || state === "required";
  const checkout = useEntryCheckout(
    code,
    pending && order && !block
      ? {
          orderId: order.orderId,
          offerExpiresAt: order.offerExpiresAt,
          admissionRevision: event?.admissionRevision,
        }
      : null,
    true,
  );
  if (!isWebSocketConnected)
    return <Text style={styles.text}>Reconnect to check your payment.</Text>;
  if (browser)
    return (
      <>
        <Text style={styles.text}>Checkout is open in your browser.</Text>
        {Platform.OS === "android" &&
          browser.code === code &&
          browser.subject === subject && (
            <>
              <Text style={styles.text}>Already closed the browser?</Text>
              <Button
                label="Check payment status"
                onPress={() => browser.close(false)}
              />
            </>
          )}
      </>
    );
  if (event === null)
    return (
      <Text accessibilityRole="alert" style={styles.text}>
        Event unavailable for this account.
      </Text>
    );
  const warning = scheduleWarningText(event ?? null);
  return (
    <>
      {event && <Text style={styles.title}>{event.name}</Text>}
      <Text accessibilityLiveRegion="polite" style={styles.text}>
        {state === "missing" && event?.confirmed
          ? "Your seat is confirmed. There’s no payment linked to this seat."
          : messages[state]}
      </Text>
      {pending && block && <Text style={styles.text}>{blocked[block]}</Text>}
      {event && order && pending && !block && (
        <>
          {warning && (
            <Text accessibilityLiveRegion="polite" style={styles.text}>
              {warning}
            </Text>
          )}
          {order.offerExpiresAt && (
            <Text style={styles.text}>
              Pay by {new Date(order.offerExpiresAt).toLocaleString()}. Your
              seat is confirmed only after payment.
            </Text>
          )}
          {event.repeatDropFeesKept && (
            <Text style={styles.text}>{repeatCancellationWarning}</Text>
          )}
          {/* The event may have changed since the player first paid. */}
          <Text style={styles.text}>
            {event.onDemandDay
              ? "Your card is held now and charged when play starts. Cancel on the web before then and you won’t be charged."
              : "Your card is charged when you pay."}
          </Text>
          <Button
            label={`Retry payment · ${formatCents(order.totalCents)}`}
            busy={checkout.busy}
            disabled={checkout.disabled}
            onPress={() =>
              void checkout.pay({
                tournamentId: event.tournamentId,
                expectedOrderId: order.orderId,
                expectedRevision: event.admissionRevision,
                expectedHoldDay: event.onDemandDay?.closesAt ?? null,
              })
            }
          />
          {checkout.error && (
            <Text accessibilityRole="alert" style={styles.text}>
              {checkout.error}
            </Text>
          )}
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
