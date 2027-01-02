// Decklist cards and player writes have their own entry points,
// @paper-pairings/core/card-catalog and /player-writes. They carry gzip,
// hashing, IndexedDB and HTTP client code that few pages need.
export {
  useNotificationSettings,
  type NotificationOwner,
} from "./notifications";
export {
  ALERT_MS,
  useLiveAlert,
  usePairingAlert,
  useMatchDuringReconnect,
} from "./pairing-alert";
export {
  isEnded,
  standingsAreFinal,
  useKeptResult,
  useSettledQuery,
} from "./use-settled-query";
export { useMyAlerts } from "./my-alerts";
export {
  useCancelMyRegistration,
  useFeePreview,
  useLatestStandings,
  useMyBadge,
  useMyBadgeOrder,
  useMyBadgeRefundFlag,
  useMyCurrentMatch,
  useMyDecklist,
  useMyDecklistStatus,
  usePreviousDecklists,
  useCatalogClock,
  useDeckClock,
  useStaffDecklist,
  useMyEntryOrder,
  useMyMatchHistory,
  useMyRefundFlag,
  useMyRegistration,
  useMyTournaments,
  useEventPages,
  useCheckInSelf,
  useMissedCheckIn,
  useMySeat,
  useRegisterSelf,
  type MySeat,
  type EntryOrder,
} from "./hooks";
export {
  TOKEN_VALIDATION_GRACE_MS,
  useAuthedQueryArgs,
  useConvexAuthReadiness,
  useViewerAuthGate,
  viewerAuthGate,
} from "./auth-readiness";
export type {
  AppAuthSnapshot,
  ConvexAuthReadiness,
  ViewerAuthGate,
} from "./auth-readiness";
export {
  ConvexClerkAuthProvider,
  useRestartConvexAuth,
} from "./convex-clerk-auth";
export type { ClerkUseAuth } from "./convex-clerk-auth";
export {
  ACCOUNT_SETUP_FAILED_MESSAGE,
  useEnsureUserRow,
} from "./ensure-user-row";
export {
  CLIENT_CLOCK_RESOLUTION_MS,
  roundedClock,
  useClientClock,
  useHasPassed,
} from "./client-clock";
export type { ClientClockOptions } from "./client-clock";
export { createClock } from "./clock";
export type { Clock, ClockHost } from "./clock";
export {
  decklistSharingLabel,
  scheduleWarningText,
  displayPlayerName,
  formatGameScoreline,
  formatPercent,
  formatRecord,
  matchResultKindLabel,
  standingStatusLabel,
} from "./format";
export { deriveJoinAction, deriveRegistrationAction } from "./join-action";
export type {
  BadgeGate,
  JoinAction,
  JoinActionInput,
  PaymentBlock,
  RegistrationAction,
  RegistrationActionInput,
  SeatAction,
} from "./join-action";
export { useJoinCode } from "./join-code";
export type { JoinCodeResolution } from "./join-code";
export {
  lineCardHold,
  lineCount,
  lineRules,
  missedCheckInText,
  placeInLine,
  seatStatus,
} from "./line";
export type { Line, MissedCheckIn } from "./line";
export { describeSession, suspendedSessions, useSeriesPage } from "./series";
export type { SeriesPage, SeriesSession } from "./series";
export { mutationErrorMessage, userErrorMessage } from "./mutation-error";
export { usePlayerTournamentAccess } from "./player-access";
export type {
  PlayerRegistration,
  PlayerTournamentAccess,
  PlayerTournamentEvent,
} from "./player-access";
export {
  describeCurrentMatch,
  describeDropConfirmation,
  describeHeaderBadge,
  describeResultPreview,
  myMatchTimeExtension,
  reportAction,
} from "./player-view";
export type {
  BadgeTone,
  CurrentMatchAction,
  CurrentMatchDescription,
  DraftTable,
  PlayerBadge,
} from "./player-view";
export {
  useNeedsPlayerNames,
  usePlayerNamesForm,
  type PlayerNamesForm,
} from "./player-names";
export { useRoundTimer } from "./use-round-timer";
export type {
  LatestStandings,
  MyAlertEvent,
  MyActiveMatch,
  MyCurrentMatch,
  MyMatchHistory,
  MyPlayerMeeting,
  RoundTimer,
  StandingRow,
} from "./types";
export {
  savePlayerDecklist,
  type DecklistSubmission,
} from "./decklist-submission";
export {
  useScoreEntry,
  useControlledScoreEntry,
  type ScoreDraft,
  type GameScore,
} from "./score-entry";
export {
  beginDeckEntry,
  deckRows,
  addCard,
  editCard,
  reviewBoard,
} from "./deck-entry";
export type { DeckEntry, Board, CardInput, PlayerDeck } from "./deck-entry";
export {
  usePublicDecklists,
  useOpponentDecklist,
  opponentDecklistLink,
  type OpponentDecklistLink,
  type DecklistReaderProps,
} from "./public-decklists";
export {
  cancelOutcomeNote,
  paymentReturnState,
  unconfirmedEntryPayment,
  unpaidEntry,
  paymentAppLink,
} from "./payment-return";
