import { ConnectionStatus } from "@/components/connection-status";
import { usePlayerConnection } from "@/lib/player-connection";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { RegistrationInputs, RegistrationPrivacy } from "./registration-fields";
import type { Doc } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  awaitsOnDemandStart,
  formatOnDemandDay,
  onDemandDay,
  formatVenue,
} from "@paper-pairings/shared";
import {
  decklistSharingLabel,
  scheduleWarningText,
  deriveJoinAction,
  mutationErrorMessage,
  useLivePlayerWrite,
  useFeePreview,
  useMyEntryOrder,
  useMyRefundFlag,
} from "@paper-pairings/core";
import type {
  JoinAction,
  PlayerRegistration,
  PlayerTournamentEvent,
} from "@paper-pairings/core";
import { useRouter } from "expo-router";
import * as WebBrowser from "expo-web-browser";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { BackToTournaments, EventMessage } from "@/components/event-recovery";
import { nativeCheckoutEnabled } from "@/lib/checkout-browser";
import { useEntryCheckout, useOfferExpired } from "@/lib/use-entry-checkout";
import { PublicDecklists } from "@/components/public-decklists";
import { Badge } from "@/components/badge";
import { Button } from "@/components/button";
import { SignInButton } from "@/components/sign-in-button";
import { Toast, useToast } from "@/components/toast";
import { useClientClock } from "@/lib/client-clock";
import {
  formatCents,
  formatEventDate,
  formatEventStart,
  repeatCancellationWarning,
} from "@/lib/format";
import { palette } from "@/lib/palette";
import { webConventionUrl, webEventUrl } from "@/lib/web-links";

// The join screen's body (docs/plans/qr-join.md PR 2a): the event summary
// and the one action deriveJoinAction picks for this viewer. It backs both
// /join/<code> and an event page whose viewer holds no confirmed seat.
// Status copy is the web RegistrationPanel's, word for word, until the
// player-side copy is settled (see the plan's Decisions).
type JoinProps = {
  decklist?: string;
  event: PlayerTournamentEvent;
  signedIn: boolean;
  // undefined while it loads; ignored when signed out.
  registration: PlayerRegistration | null | undefined;
  // From a private event's Invite Link: registerSelf needs it to admit a
  // first-time player, and the web hand-off carries it along.
  inviteCode?: string;
  // Leaves for the event's own page. Called on registration and before
  // opening payment status, and offered on an existing seat. Omitted where the caller
  // is the event page, which switches to the match view by itself.
  onOpenEvent?: () => void;
};
type Answers = Doc<"registrationAnswers">["answers"];

export function JoinEventView(props: JoinProps) {
  const { scope } = usePlayerConnection();
  if (!scope)
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  const { tournament } = props.event;
  return (
    <JoinDraft
      key={JSON.stringify([
        scope,
        tournament._id,
        props.inviteCode,
        tournament.registrationFields,
      ])}
      {...props}
    />
  );
}

function reviewedCancellation({
  registration,
  event,
}: Pick<JoinProps, "registration" | "event">) {
  return registration === null
    ? event.joinAccess.cancelledGuestFiling
    : registration?.cancelledFiling;
}

// Only the local form survives a connection gap. Close private reads,
// confirmations and in-flight navigation with the live subtree.
function JoinDraft(props: JoinProps) {
  const { live } = usePlayerConnection();
  const [answers, setAnswers] = useState<Answers>();
  // A re-entry can reuse the same registration row. Clear its form without
  // remounting the navigation callback for an accepted registration.
  const admission = JSON.stringify([
    props.registration?._id,
    props.registration?.admissionRevision,
    reviewedCancellation(props),
  ]);
  const [previous, setPrevious] = useState(admission);
  if (previous !== admission) {
    setPrevious(admission);
    setAnswers(undefined);
  }
  if (!live)
    return (
      <EventMessage>
        <ConnectionStatus />
      </EventMessage>
    );
  return <ConnectedJoin {...props} answers={answers} setAnswers={setAnswers} />;
}

type DraftProps = JoinProps & {
  answers?: Answers;
  setAnswers: (value: Answers | undefined) => void;
};

type ActionProps = DraftProps & {
  order: ReturnType<typeof useMyEntryOrder>;
  action: JoinAction;
};

function ConnectedJoin(props: DraftProps) {
  const { event, signedIn, registration } = props;
  const { tournament, convention } = event;
  const isPaid = (tournament.entryFeeCents ?? 0) > 0;
  // Rounded up, as on the web: the order's cancel outcome reads as a
  // promise, so its clock never runs behind the server's. The order is the
  // clock's only reader here, so where it is skipped (a free event, a
  // signed-out viewer) the clock stands still rather than re-rendering the
  // whole view once a minute.
  const wantsOrder = isPaid && signedIn;
  const now = useClientClock({ round: "up", enabled: wantsOrder });
  const order = useMyEntryOrder(wantsOrder ? tournament._id : null, now);
  // Registration for an on-demand event opens and closes with its day.
  const today = useClientClock({ enabled: awaitsOnDemandStart(tournament) });
  const action = deriveJoinAction({
    tournament,
    now: today,
    signedIn,
    joinAccess: event.joinAccess,
    registration,
    order,
    badgeGate: event.badgeGate,
    badgeCompsThisEvent: convention?.myBadgeCompsThisEvent ?? false,
    spotsLeft: Math.max(tournament.playerCapacity - event.registeredCount, 0),
  });

  if (nativeCheckoutEnabled() && wantsOrder)
    return <SandboxJoin {...props} order={order} action={action} />;
  return (
    <LiveJoin
      {...props}
      order={order}
      action={action}
      offerExpired={order?.offerRetired}
    />
  );
}

// Keep the request alive as a new filing becomes a pending order.
function SandboxJoin(props: ActionProps) {
  const { tournament } = props.event;
  const offerExpiresAt =
    props.action.kind === "completePayment"
      ? props.order?.offerExpiresAt
      : undefined;
  const offerExpired =
    useOfferExpired(offerExpiresAt) || !!props.order?.offerRetired;
  // Never treat a still-open checkout as the previous, closed order of a
  // new filing while the registration and order reads are catching up.
  const canFile =
    props.action.kind === "pay" &&
    props.order !== undefined &&
    props.order?.status !== "requires_payment" &&
    props.order?.status !== "awaiting_payment";
  const checkout = useEntryCheckout(
    tournament.publicCode,
    canFile || (props.action.kind === "completePayment" && !offerExpired)
      ? {
          offerExpiresAt,
          previousOrderId:
            props.action.kind === "pay" ? props.order?.orderId : undefined,
          cancelledFiling: reviewedCancellation(props),
          orderId:
            props.action.kind === "completePayment"
              ? props.order?.orderId
              : undefined,
          admissionRevision: props.registration?.admissionRevision,
        }
      : null,
  );
  const refundFlag = useMyRefundFlag(tournament._id);
  return (
    <LiveJoin
      {...props}
      checkout={checkout}
      offerExpired={offerExpired}
      refundFlag={refundFlag}
    />
  );
}

// A repeating on-demand event that filled or started points at the open one.
export function NextEvent({
  next,
  inviteCode,
  variant,
}: {
  next: NonNullable<PlayerTournamentEvent["nextEvent"]>;
  inviteCode?: string;
  variant?: "outline";
}) {
  const router = useRouter();
  return (
    <View style={styles.card}>
      <Text style={styles.detailValue}>
        {next.name} is next: {next.registeredCount} of {next.playerCapacity}{" "}
        registered.
      </Text>
      <Button
        label="Go to next event"
        variant={variant}
        onPress={() =>
          router.push({
            pathname: "/tournaments/[code]",
            params: {
              code: next.publicCode,
              ...(inviteCode && { invite: inviteCode }),
            },
          })
        }
      />
    </View>
  );
}

function LiveJoin({
  event,
  signedIn,
  registration,
  inviteCode,
  onOpenEvent,
  decklist,
  answers,
  setAnswers,
  checkout,
  offerExpired,
  refundFlag,
  order,
  action,
}: ActionProps & {
  offerExpired?: boolean;
  checkout?: ReturnType<typeof useEntryCheckout>;
  refundFlag?: ReturnType<typeof useMyRefundFlag>;
}) {
  // `convention` is null for a standalone event and for a parent the viewer
  // may not open; `badgeGate` holds either way (getPublicTournament).
  const {
    tournament,
    organizationName,
    registeredCount,
    convention: summary,
  } = event;
  const registrationOnly = tournament.format === "registration only";
  const convention = registrationOnly ? null : summary;
  const warning = signedIn && scheduleWarningText(convention);
  const isPaid = (tournament.entryFeeCents ?? 0) > 0;
  const spotsLeft = Math.max(tournament.playerCapacity - registeredCount, 0);

  const { subject } = usePlayerConnection();
  const feePreview = useFeePreview(isPaid ? tournament.entryFeeCents! : null);
  const write = useLivePlayerWrite(subject);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const { toast, show, dismiss } = useToast();
  const [busy, setBusy] = useState(false);

  const fields = tournament.registrationFields;
  const entering =
    fields &&
    (action.kind === "register" ||
      action.kind === "requestToRegister" ||
      action.kind === "joinQueue" ||
      (!!checkout && action.kind === "pay")) &&
    (!registration || registration.entryStatus === "cancelled");
  useEffect(() => {
    if (!entering && action.kind !== "loading") setAnswers(undefined);
  }, [action.kind, entering, setAnswers]);

  // Runs one mutation at a time and reports how it went; resolves false on
  // failure, after the toast has said why. `success` is null where the
  // outcome shows itself and this view is about to unmount.
  const run = async (
    work: () => Promise<unknown>,
    success: string | null,
    fallback: string,
  ) => {
    setBusy(true);
    try {
      await work();
      if (!mounted.current) return false;
      if (success) show(success);
      return true;
    } catch (error) {
      if (mounted.current)
        show(mutationErrorMessage(error, fallback), "destructive");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const filing =
    entering && answers
      ? {
          answers: {
            ...answers,
            publisherId: answers.publisherId?.trim() || undefined,
          },
        }
      : {};
  const register = async () => {
    // The action, not the event's approval setting, says whether this files
    // an application: an approved entry the viewer's badge now comps takes
    // its seat on an approval-mode event.
    const application = action.kind === "requestToRegister";
    // A direct registration gets no toast: the seat it takes either
    // replaces this route (onOpenEvent) or flips the event page's access
    // ladder to the match view, and this view's toast goes with it. The
    // match page itself is the confirmation.
    const ok = await run(
      () =>
        write(api.tournaments.registrations.registerSelf, {
          tournamentId: tournament._id,
          inviteCode,
          expectedRevision: registration?.admissionRevision,
          expectedCancelledFiling:
            registration === null && tournament.registrationFields
              ? event.joinAccess.cancelledGuestFiling
              : undefined,
          ...filing,
          ...(action.kind === "claim" ? { claimOnly: true } : {}),
        }),
      application ? "Registration submitted for organizer approval." : null,
      "Could not register.",
    );
    // An application stays here and turns into its live pending state.
    if (ok && !application && action.kind !== "joinQueue") {
      onOpenEvent?.();
    }
  };

  const withdraw = () =>
    void run(
      () =>
        write(api.tournaments.registrations.cancelMyRegistration, {
          tournamentId: tournament._id,
          expectedRevision: registration?.admissionRevision,
        }),
      "Your registration has been withdrawn.",
      "Could not withdraw your registration.",
    );

  const openOnWeb = async (url: string) => {
    try {
      await WebBrowser.openBrowserAsync(url);
    } catch {
      // A browser failure is the platform's error, not a server refusal
      // (mutationErrorMessage would show its raw text): one fixed message.
      show("Could not open the browser.", "destructive");
    }
  };

  const purchase =
    action.kind === "completePayment" ? order?.amountBreakdown : feePreview;
  const total = purchase ? formatCents(purchase.totalCents) : null;
  const entry = isPaid
    ? purchase
      ? `${total} (${formatCents(purchase.entryFeeCents)} entry + ${formatCents(
          purchase.platformFeeCents + purchase.processingFeeCents,
        )} fees)`
      : formatCents(tournament.entryFeeCents!)
    : "Free";

  return (
    <SafeAreaView style={styles.container} edges={["left", "right", "bottom"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          {organizationName || convention ? (
            <Text style={styles.eyebrow}>
              {[
                organizationName,
                convention ? `Part of ${convention.name}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          ) : null}
          <Text style={styles.title}>{tournament.name}</Text>
          <Detail label="Starts" value={formatEventStart(tournament)} />
          {tournament.venue && (
            <Detail label="Venue" value={formatVenue(tournament.venue)} />
          )}
          {tournament.refundDeadline !== undefined && (
            <Detail
              label="Full-refund deadline"
              value={formatEventDate(
                tournament.refundDeadline,
                tournament.timeZone,
              )}
            />
          )}
          {tournament.decklistRequired &&
            tournament.decklistDeadline !== undefined && (
              <Detail
                label="Decklist deadline"
                value={formatEventDate(
                  tournament.decklistDeadline,
                  tournament.timeZone,
                )}
              />
            )}
          <Detail label="Format" value={capitalize(tournament.format)} />
          <Detail
            label="Players"
            value={`${registeredCount} of ${tournament.playerCapacity} registered`}
          />
          <Detail label="Entry" value={entry} />
          {event.publication.decklists && (
            <Text style={styles.muted}>
              {decklistSharingLabel(
                event.publication.decklists,
                event.tournament.lifecycle,
              )}
            </Text>
          )}
          {registrationOnly && (
            <Text style={styles.muted}>
              {tournament.lifecycle === "completed"
                ? "Registration is closed. The confirmed roster is final."
                : tournament.lifecycle === "cancelled"
                  ? "This event was cancelled."
                  : "Organizers can download confirmed display names."}
            </Text>
          )}
          {tournament.registrationRequiresApproval &&
          (!registrationOnly || tournament.lifecycle === "registration") ? (
            <Text style={styles.muted}>
              The organizer approves each registration.
            </Text>
          ) : null}
        </View>

        {event.nextEvent && (
          <NextEvent next={event.nextEvent} inviteCode={inviteCode} />
        )}
        {!registrationOnly &&
          registration !== undefined &&
          (event.publication.decklists?.canView || decklist) && (
            <PublicDecklists
              canView={!!event.publication.decklists?.canView}
              publicCode={tournament.publicCode}
              inviteCode={inviteCode}
              code={decklist}
            />
          )}
        {!signedIn &&
          action.kind === "closed" &&
          event.publication.decklists?.canView && (
            <SignInButton label="Sign in as a player" />
          )}
        {signedIn && registration?.entryStatus === "cancelled" && (
          <Text accessibilityRole="alert" style={styles.muted}>
            Your previous registration was cancelled.
          </Text>
        )}
        {registrationOnly &&
          action.kind === "registered" &&
          tournament.lifecycle === "registration" && (
            <CancelRegistration
              key={JSON.stringify([
                registration?._id,
                registration?.admissionRevision,
              ])}
              busy={busy}
              withdraw={withdraw}
            />
          )}
        {action.kind === "waitlisted" && registration?.waitlistTicket ? (
          <Text style={styles.muted}>
            Ticket {registration.waitlistTicket}. Check here for promotion. No
            email is sent.
          </Text>
        ) : null}
        {!offerExpired &&
        action.kind === "completePayment" &&
        order?.offerExpiresAt ? (
          <Text style={styles.muted}>
            Pay by {new Date(order.offerExpiresAt).toLocaleString()}. Your seat
            is confirmed only after payment.
          </Text>
        ) : null}
        {(((registrationOnly || entering) &&
          tournament.detailsMarkdown?.trim()) ||
          (entering && fields.eligibility !== "off")) && (
          <View style={styles.card}>
            <Text style={styles.eyebrow}>Event details</Text>
            <Text selectable style={styles.detailValue}>
              {tournament.detailsMarkdown?.trim() ||
                "Ask the organizer for the eligibility rules before confirming."}
            </Text>
          </View>
        )}
        {entering && (
          <RegistrationInputs
            fields={fields}
            answers={answers}
            change={setAnswers}
            busy={busy || !!checkout?.busy}
          />
        )}
        {fields && signedIn && registration && (
          <RegistrationPrivacy
            key={registration._id}
            registrationId={registration._id}
          />
        )}
        {warning && (
          <Text accessibilityLiveRegion="polite" style={styles.detailValue}>
            {warning}
          </Text>
        )}
        {refundFlag?.repeatDropFeesKept &&
          (action.kind === "pay" ||
            action.kind === "completePayment" ||
            (action.kind === "joinQueue" && action.payable)) && (
            <Text style={styles.muted}>{repeatCancellationWarning}</Text>
          )}
        {awaitsOnDemandStart(tournament) &&
          (action.kind === "pay" || action.kind === "completePayment") && (
            <Text style={styles.muted}>
              Your card is held now and charged when play starts. Cancel on the
              web before then and you won’t be charged.
            </Text>
          )}
        {!awaitsOnDemandStart(tournament) &&
          action.kind === "completePayment" && (
            <Text style={styles.muted}>Your card is charged when you pay.</Text>
          )}
        <ActionSection
          registrationOnly={registrationOnly}
          onDemand={awaitsOnDemandStart(tournament)}
          timeZone={tournament.timeZone}
          action={action}
          busy={busy || !!checkout?.busy}
          offerExpired={offerExpired}
          appCheckout={
            checkout && (
              <>
                <Button
                  label={total ? `Pay ${total} with Stripe` : "Pay with Stripe"}
                  busy={checkout.busy}
                  disabled={
                    busy || checkout.disabled || !refundFlag || !purchase
                  }
                  onPress={() =>
                    void checkout.pay(
                      {
                        tournamentId: tournament._id,
                        inviteCode,
                        expectedRevision: registration?.admissionRevision,
                        expectedHoldDay:
                          onDemandDay(tournament)?.closesAt ?? null,
                        ...filing,
                        previousOrderId:
                          action.kind === "pay" ? order?.orderId : undefined,
                        expectedCancelledFiling: reviewedCancellation({
                          registration,
                          event,
                        }),
                        expectedOrderId:
                          action.kind === "completePayment"
                            ? order?.orderId
                            : undefined,
                      },
                      onOpenEvent,
                    )
                  }
                />
                {checkout.error && (
                  <Text style={styles.muted}>{checkout.error}</Text>
                )}
              </>
            )
          }
          spotsLeft={spotsLeft}
          isPaid={isPaid}
          total={total}
          conventionName={convention?.name ?? null}
          eventUrl={webEventUrl(tournament.publicCode, inviteCode)}
          conventionUrl={
            convention ? webConventionUrl(convention.publicCode) : null
          }
          onRegister={() => void register()}
          onWithdraw={withdraw}
          onOpenEvent={onOpenEvent}
          onOpenWeb={(url) => void openOnWeb(url)}
        />
        {(action.kind === "closed" ||
          action.kind === "rejected" ||
          action.kind === "full" ||
          registration?.entryStatus === "cancelled") && <BackToTournaments />}
      </ScrollView>
      <Toast toast={toast} onDismiss={dismiss} />
    </SafeAreaView>
  );
}

function CancelRegistration({
  busy,
  withdraw,
}: {
  busy: boolean;
  withdraw: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <View style={styles.section}>
      <Text style={styles.muted}>This releases your place on the roster.</Text>
      <Button
        label="Keep place"
        variant="outline"
        disabled={busy}
        onPress={() => setConfirm(false)}
      />
      <Button
        label="Confirm cancellation"
        busy={busy}
        onPress={() => {
          setConfirm(false);
          withdraw();
        }}
      />
    </View>
  ) : (
    <Button
      label="Cancel registration"
      variant="outline"
      busy={busy}
      onPress={() => setConfirm(true)}
    />
  );
}

function ActionSection({
  registrationOnly,
  onDemand,
  timeZone,
  action,
  appCheckout,
  offerExpired,
  busy,
  spotsLeft,
  isPaid,
  total,
  conventionName,
  eventUrl,
  conventionUrl,
  onRegister,
  onWithdraw,
  onOpenEvent,
  onOpenWeb,
}: {
  registrationOnly: boolean;
  // Still waiting for its field to fill.
  onDemand: boolean;
  timeZone: string;
  action: JoinAction;
  offerExpired?: boolean;
  appCheckout: React.ReactNode;
  busy: boolean;
  spotsLeft: number;
  isPaid: boolean;
  // The fee preview's total, once it loads.
  total: string | null;
  conventionName: string | null;
  // Null when the app has no web origin configured (lib/web-links.ts).
  eventUrl: string | null;
  conventionUrl: string | null;
  onRegister: () => void;
  onWithdraw: () => void;
  onOpenEvent?: () => void;
  onOpenWeb: (url: string) => void;
}) {
  const spots = spotsLeft === 1 ? "1 spot left" : `${spotsLeft} spots left`;
  const closedNote = (
    <Text style={styles.muted}>Registration is closed for this event.</Text>
  );
  const withdrawButton = (
    <Button
      label="Withdraw registration"
      variant="outline"
      busy={busy}
      onPress={onWithdraw}
    />
  );
  // Keep the web handoff available alongside the sandbox flow.
  const payOnWeb = (label: string) =>
    eventUrl ? (
      <>
        <Button
          label={label}
          disabled={busy}
          variant={appCheckout ? "outline" : "primary"}
          onPress={() => onOpenWeb(eventUrl)}
        />
        <Text style={styles.muted}>
          You’ll sign in again on the web to pay.
        </Text>
      </>
    ) : appCheckout ? null : (
      <Text style={styles.muted}>
        Paying isn’t available in the app yet. Finish on the web.
      </Text>
    );

  switch (action.kind) {
    case "loading":
      return (
        <View style={styles.loadingRow}>
          <ActivityIndicator color={palette.mutedForeground} />
          <Text style={[styles.muted, { flexShrink: 1 }]}>
            Checking your registration
          </Text>
        </View>
      );
    case "signInToCheck":
      return <SignInButton label="Sign in to check your registration" />;
    case "signIn":
      return (
        <View style={styles.section}>
          <SignInButton label="Sign in to register" />
          <Text style={styles.muted}>{spots}</Text>
        </View>
      );
    case "personalInvitationRequired":
      return (
        <Text style={styles.muted}>
          Invite only. Open your personal invitation email and sign in on the
          web with the verified address it was sent to.
        </Text>
      );
    case "joinQueue":
      return (
        <View style={styles.section}>
          <Button
            label={
              action.waiting
                ? "Join waitlist"
                : action.payable
                  ? "Request payment offer"
                  : "Register for this event"
            }
            busy={busy}
            onPress={onRegister}
          />
          <Text style={styles.muted}>
            When full, eligible entries wait in order. Check back here for
            promotion. No email is sent.
            {action.payable
              ? ` Pay ${total ?? "the entry fee"} ${onDemand ? "before the day ends" : "within 24 hours of an offer"}.`
              : action.comped
                ? " Included with your badge."
                : ""}
          </Text>
        </View>
      );
    case "inviteRequired":
      return (
        <Text style={styles.muted}>
          Invite required to register for this private event.
        </Text>
      );
    case "claim":
      return (
        <Button label="Claim your seat" busy={busy} onPress={onRegister} />
      );
    case "register":
      return (
        <View style={styles.section}>
          <Button
            label="Register for this event"
            busy={busy}
            onPress={onRegister}
          />
          <Text style={styles.muted}>
            {spots}
            {action.comped ? " · included with your convention badge" : ""}
          </Text>
          {/* The viewer already holds the pending entry this seats. */}
          {action.canWithdraw ? withdrawButton : null}
        </View>
      );
    case "requestToRegister":
      return (
        <View style={styles.section}>
          <Button
            label="Request to register"
            busy={busy}
            onPress={onRegister}
          />
          <Text style={styles.muted}>
            {spots}
            {action.comped
              ? " · included with your convention badge"
              : isPaid && total
                ? ` · ${total} due after approval`
                : ""}
          </Text>
        </View>
      );
    case "pay":
      return (
        <View style={styles.section}>
          {appCheckout}
          {payOnWeb(total ? `Pay ${total} on the web` : "Pay on the web")}
          <Text style={styles.muted}>{spots}</Text>
        </View>
      );
    case "completePayment":
      if (offerExpired)
        return (
          <View style={styles.section}>
            <Text style={styles.muted}>This payment offer has expired.</Text>
            {withdrawButton}
          </View>
        );
      return (
        <View style={styles.section}>
          <Badge tone="outline">
            {action.purpose === "post_approval"
              ? "Application approved — payment required"
              : "Payment required to finish registering"}
          </Badge>
          {appCheckout}
          {payOnWeb(
            appCheckout
              ? "Pay on the web"
              : total
                ? `Complete payment — ${total}`
                : "Complete payment",
          )}
          {withdrawButton}
        </View>
      );
    case "pendingReview":
      return (
        <View style={styles.section}>
          <Badge tone="outline">Registration pending organizer approval</Badge>
          {action.canWithdraw ? withdrawButton : closedNote}
        </View>
      );
    case "waitlisted":
      return (
        <View style={styles.section}>
          <Badge tone="outline">You’re on the waitlist</Badge>
          {action.canWithdraw ? withdrawButton : closedNote}
        </View>
      );
    case "registered":
      return (
        <View style={styles.section}>
          <Badge>You’re registered</Badge>
          {onOpenEvent ? (
            <Button label="Open the event" onPress={onOpenEvent} />
          ) : null}
        </View>
      );
    case "rejected":
      return (
        <View style={styles.section}>
          <Badge tone="destructive">Your registration was declined</Badge>
        </View>
      );
    case "full":
      return (
        <View style={styles.section}>
          <Button
            label={registrationOnly ? "Event is full" : "Tournament is full"}
            variant="outline"
            disabled
            onPress={() => {}}
          />
          {action.canWithdraw ? withdrawButton : null}
        </View>
      );
    case "closed":
      return <View style={styles.section}>{closedNote}</View>;
    case "opensLater":
      return (
        <View style={styles.section}>
          <Text style={styles.muted}>
            Registration opens on{" "}
            {formatOnDemandDay(action.day, timeZone, "long")}.
          </Text>
          {action.canWithdraw ? withdrawButton : null}
        </View>
      );
    // A parent the viewer may not open (conventionName null) is neither
    // named nor linked.
    case "badgeBlocked":
      return (
        <View style={styles.section}>
          <Text style={styles.muted}>
            {conventionName === null
              ? action.reason === "missing"
                ? "This event requires a confirmed convention badge."
                : "Your convention badge does not cover this event’s date."
              : action.reason === "missing"
                ? `This event requires a confirmed ${conventionName} badge — register for the convention first.`
                : `Your ${conventionName} badge does not cover this event’s date — upgrade your badge first.`}
          </Text>
          {conventionName !== null && conventionUrl ? (
            <Button
              label={`Open ${conventionName} on the web`}
              variant="outline"
              onPress={() => onOpenWeb(conventionUrl)}
            />
          ) : null}
          {action.canWithdraw ? withdrawButton : null}
        </View>
      );
  }
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detail}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

function capitalize(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: palette.background },
  content: { padding: 20, gap: 16 },
  card: {
    backgroundColor: palette.card,
    borderRadius: 14,
    padding: 16,
    gap: 10,
  },
  eyebrow: {
    color: palette.mutedForeground,
    fontSize: 13,
    fontWeight: "600",
  },
  title: { color: palette.foreground, fontSize: 22, fontWeight: "700" },
  detail: { gap: 2 },
  detailLabel: { color: palette.mutedForeground, fontSize: 13 },
  detailValue: { color: palette.foreground, fontSize: 16 },
  section: { gap: 12 },
  loadingRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  muted: { color: palette.mutedForeground, fontSize: 15 },
});
