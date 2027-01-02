import { ConnectionStatus } from "@/components/connection-status";
import { usePlayerConnection } from "@/lib/player-connection";
import { api } from "@paper-pairings/backend/convex/_generated/api";
import { RegistrationInputs, RegistrationPrivacy } from "./registration-fields";
import type { Doc } from "@paper-pairings/backend/convex/_generated/dataModel";
import {
  awaitsOnDemandStart,
  entryLimit,
  formatOpening,
  hasOpenSeat,
  onDemandHours,
  formatVenue,
  registrationClosing,
} from "@paper-pairings/shared";
import {
  decklistSharingLabel,
  scheduleWarningText,
  deriveJoinAction,
  lineCardHold,
  mutationErrorMessage,
  useFeePreview,
  useMyEntryOrder,
  useMyRefundFlag,
  useMissedCheckIn,
  useMySeat,
} from "@paper-pairings/core";
import { useLivePlayerWrite } from "@paper-pairings/core/player-writes";
import type {
  JoinAction,
  MySeat,
  PlayerRegistration,
  PlayerTournamentEvent,
} from "@paper-pairings/core";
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
import {
  LeaveEntry,
  LineSessions,
  LineStatus,
  MissedSeat,
  SeatCard,
} from "@/components/on-demand";
import { Deck } from "@/components/player/deck";
import { TabBar } from "@/components/player/tab-bar";
import { SeriesLink } from "@/components/series-link";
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
  const key = JSON.stringify([
    scope,
    tournament._id,
    props.inviteCode,
    tournament.registrationFields,
  ]);
  return tournament.onDemand && tournament.decklistRequired ? (
    <LineTabs key={key} {...props} />
  ) : (
    <JoinDraft key={key} {...props} />
  );
}

// Players submit their decklist while they wait in line. A session can start as
// soon as it is created, which closes submissions.
function LineTabs(props: JoinProps) {
  const { event, registration } = props;
  const [tab, setTab] = useState<"Line" | "Deck">("Line");
  const waiting =
    props.signedIn && registration?.entryStatus === "confirmed"
      ? registration
      : null;
  const deck = waiting !== null && tab === "Deck";
  const [drafting, setDrafting] = useState(false);
  return (
    <View style={styles.container}>
      {waiting && <TabBar tabs={["Line", "Deck"]} tab={tab} select={setTab} />}
      <View style={deck ? styles.hidden : styles.container}>
        <JoinDraft {...props} />
      </View>
      {waiting && (deck || drafting) && (
        <View style={deck ? styles.container : styles.hidden}>
          <Deck
            key={waiting._id}
            tournamentId={event.tournament._id}
            registrationId={waiting._id}
            collects
            onDraft={setDrafting}
            sharing={
              event.publication.decklists &&
              decklistSharingLabel(
                event.publication.decklists,
                event.tournament.lifecycle,
              )
            }
          />
        </View>
      )}
    </View>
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
  // The client's clock, which an on-demand event's hours are checked against.
  today: number;
  // A seat the line gave the viewer stands in for a place in it.
  seat: MySeat | null;
};

function ConnectedJoin(props: DraftProps) {
  const { event, signedIn, registration } = props;
  const { tournament } = event;
  const isPaid = (tournament.entryFeeCents ?? 0) > 0;
  // Rounded up, as on the web: the order's cancel outcome reads as a
  // promise, so its clock never runs behind the server's. The order is the
  // clock's only reader here, so where it is skipped (a free event, a
  // signed-out viewer) the clock stands still rather than re-rendering the
  // whole view once a minute.
  const wantsOrder = isPaid && signedIn;
  const now = useClientClock({ round: "up", enabled: wantsOrder });
  const order = useMyEntryOrder(wantsOrder ? tournament._id : null, now);
  // Registration for an on-demand event opens and closes with its hours.
  const today = useClientClock({ enabled: awaitsOnDemandStart(tournament) });
  const line = tournament.onDemand !== undefined;
  const seat = useMySeat(line && signedIn ? tournament._id : null);
  const action: JoinAction =
    line && signedIn && seat !== null
      ? { kind: seat ? "registered" : "loading" }
      : deriveJoinAction({
          tournament,
          now: today,
          signedIn,
          joinAccess: event.joinAccess,
          registration,
          order,
          badgeGate: event.badgeGate,
          spotsLeft: spotsLeftIn(event),
          suspended: event.suspended,
        });
  const shared = { ...props, order, action, today, seat: seat ?? null };

  if (nativeCheckoutEnabled() && wantsOrder) return <SandboxJoin {...shared} />;
  return <LiveJoin {...shared} offerExpired={order?.offerRetired} />;
}

function spotsLeftIn({ tournament, registeredCount }: PlayerTournamentEvent) {
  return Math.max(entryLimit(tournament) - registeredCount, 0);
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
  today,
  seat,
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
    organizerReviewed,
    suspended,
    registeredCount,
    convention: summary,
  } = event;
  const registrationOnly = tournament.format === "registration only";
  const convention = registrationOnly ? null : summary;
  const warning = signedIn && scheduleWarningText(convention);
  const isPaid = (tournament.entryFeeCents ?? 0) > 0;
  const line = tournament.onDemand !== undefined;
  const missed = useMissedCheckIn(
    signedIn && (line || tournament.forming) ? tournament._id : null,
  );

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
    // An application stays here and turns into its live pending state. So does
    // a place in line, until it becomes a seat.
    if (ok && !application && !line && action.kind !== "joinQueue") {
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
  const closesAt = registrationClosing(tournament);

  return (
    <SafeAreaView style={styles.container} edges={["left", "right", "bottom"]}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          {organizationName || !organizerReviewed || convention ? (
            <Text style={styles.eyebrow}>
              {[
                organizationName,
                organizerReviewed ? null : "Unreviewed organizer",
                convention ? `Part of ${convention.name}` : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          ) : null}
          <Text style={styles.title}>{tournament.name}</Text>
          {suspended && tournament.lifecycle === "upcoming" ? (
            <Detail
              label="Suspended"
              value="No new entries. You can still withdraw until it starts."
            />
          ) : null}
          <Detail label="Starts" value={formatEventStart(tournament)} />
          {closesAt !== null && (
            <Detail
              label="Registration closes"
              value={formatEventDate(closesAt, tournament.timeZone)}
            />
          )}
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
          {line ? (
            <Detail
              label="Players per session"
              value={String(tournament.playerCapacity)}
            />
          ) : (
            <Detail
              label="Players"
              value={`${registeredCount} of ${tournament.playerCapacity} registered`}
            />
          )}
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
          (!registrationOnly || tournament.lifecycle === "upcoming") ? (
            <Text style={styles.muted}>
              The organizer approves each registration.
            </Text>
          ) : null}
          {event.series && !line && (
            <SeriesLink
              code={event.series.inviteCode ?? event.series.publicCode}
              label={
                tournament.forming
                  ? "See the line and other sessions"
                  : undefined
              }
            />
          )}
        </View>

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
        {seat && <SeatCard seat={seat} />}
        {line && event.series && tournament.lifecycle === "upcoming" && (
          <LineStatus series={event.series} />
        )}
        {missed && (
          <MissedSeat
            missed={missed}
            canRejoin={line && hasOpenSeat(tournament, registeredCount, today)}
          />
        )}
        {signedIn && !line && registration?.entryStatus === "cancelled" && (
          <Text accessibilityRole="alert" style={styles.muted}>
            Your previous registration was cancelled.
          </Text>
        )}
        {registrationOnly &&
          action.kind === "registered" &&
          tournament.lifecycle === "upcoming" && (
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
            <Text style={styles.muted}>{lineCardHold}</Text>
          )}
        {!awaitsOnDemandStart(tournament) &&
          action.kind === "completePayment" && (
            <Text style={styles.muted}>Your card is charged when you pay.</Text>
          )}
        {seat ? null : line && action.kind === "registered" && registration ? (
          <View style={styles.section}>
            <Badge>You’re in line</Badge>
            {tournament.lifecycle === "upcoming" && (
              <LeaveEntry
                key={registration.admissionRevision}
                label="Leave the line"
                keep="Stay in line"
                tournamentId={tournament._id}
                registration={registration}
                order={isPaid ? order : null}
              />
            )}
          </View>
        ) : (
          <ActionSection
            registrationOnly={registrationOnly}
            line={line}
            forming={!!tournament.forming}
            timeZone={tournament.timeZone}
            action={action}
            busy={busy || !!checkout?.busy}
            offerExpired={offerExpired}
            appCheckout={
              checkout && (
                <>
                  <Button
                    label={
                      line
                        ? `Join the line${total ? ` · ${total}` : ""}`
                        : total
                          ? `Pay ${total} with Stripe`
                          : "Pay with Stripe"
                    }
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
                            onDemandHours(tournament)?.opensAt ?? null,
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
            spotsLeft={spotsLeftIn(event)}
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
        )}
        {line && event.series && (
          <LineSessions
            series={event.series}
            closed={tournament.lifecycle === "cancelled"}
          />
        )}
        {(action.kind === "closed" ||
          action.kind === "rejected" ||
          action.kind === "full" ||
          (registration?.entryStatus === "cancelled" && !line)) && (
          <BackToTournaments />
        )}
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
  line,
  forming,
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
  // An on-demand event, or a session still taking players from one.
  line: boolean;
  forming: boolean;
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
  // A line has room for far more than anyone needs to know about.
  const spots = line
    ? null
    : spotsLeft === 1
      ? "1 spot left"
      : `${spotsLeft} spots left`;
  const spotsNote = spots && <Text style={styles.muted}>{spots}</Text>;
  const closedNote = (
    <Text style={styles.muted}>
      {line
        ? "The line is closed."
        : forming
          ? "This session takes its players from the event’s line."
          : "Registration is closed for this event."}
    </Text>
  );
  const withdrawButton = (
    <Button
      label="Withdraw registration"
      variant="outline"
      busy={busy}
      onPress={onWithdraw}
    />
  );
  // A return to the app shows this offer before it is checked again.
  const { rechecking } = usePlayerConnection();
  // Keep the web handoff available alongside the sandbox flow.
  const payOnWeb = (label: string) =>
    eventUrl ? (
      <>
        <Button
          label={label}
          disabled={busy || rechecking}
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
      return (
        <View style={styles.section}>
          {closedNote}
          <SignInButton label="Sign in to check your registration" />
        </View>
      );
    case "signIn":
      return (
        <View style={styles.section}>
          <SignInButton
            label={line ? "Sign in to join the line" : "Sign in to register"}
          />
          {spotsNote}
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
              ? ` Pay ${total ?? "the entry fee"} within 24 hours of an offer.`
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
            label={line ? "Join the line" : "Register for this event"}
            busy={busy}
            onPress={onRegister}
          />
          {spotsNote}
        </View>
      );
    case "requestToRegister":
      return (
        <View style={styles.section}>
          <Button
            label={line ? "Request to join the line" : "Request to register"}
            busy={busy}
            onPress={onRegister}
          />
          <Text style={styles.muted}>
            {[spots, isPaid && total && `${total} due after approval`]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
      );
    case "pay":
      return (
        <View style={styles.section}>
          {appCheckout}
          {payOnWeb(
            line
              ? "Join the line on the web"
              : total
                ? `Pay ${total} on the web`
                : "Pay on the web",
          )}
          {spotsNote}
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
    case "suspended":
      return (
        <View style={styles.section}>
          {action.canWithdraw ? withdrawButton : closedNote}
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
            label={
              line
                ? "The line is full"
                : registrationOnly
                  ? "Event is full"
                  : "Tournament is full"
            }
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
            {line ? "The line opens" : "Registration opens"}{" "}
            {formatOpening(action.opensAt, timeZone)}.
          </Text>
          {action.canWithdraw ? withdrawButton : null}
          {action.signIn ? (
            <SignInButton label="Sign in to check your registration" />
          ) : null}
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
                : "Your convention badge does not cover this event’s date. Contact the organizer for help."
              : action.reason === "missing"
                ? `This event requires a confirmed ${conventionName} badge — register for the convention first.`
                : `Your ${conventionName} badge does not cover this event’s date. ${conventionUrl ? "Review the convention or contact the organizer." : "Contact the organizer for help."}`}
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
  hidden: { display: "none" },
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
