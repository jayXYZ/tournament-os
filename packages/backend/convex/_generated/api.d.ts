/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as auth from "../auth.js";
import type * as broadcasts_cards from "../broadcasts/cards.js";
import type * as broadcasts_desk from "../broadcasts/desk.js";
import type * as broadcasts_looks from "../broadcasts/looks.js";
import type * as broadcasts_outputs from "../broadcasts/outputs.js";
import type * as broadcasts_setup from "../broadcasts/setup.js";
import type * as broadcasts_tracker from "../broadcasts/tracker.js";
import type * as cardCatalog from "../cardCatalog.js";
import type * as cardImages from "../cardImages.js";
import type * as catalogRefresh from "../catalogRefresh.js";
import type * as conductValues from "../conductValues.js";
import type * as conventions_auditLog from "../conventions/auditLog.js";
import type * as conventions_badgeReview from "../conventions/badgeReview.js";
import type * as conventions_events from "../conventions/events.js";
import type * as conventions_invites from "../conventions/invites.js";
import type * as conventions_lifecycle from "../conventions/lifecycle.js";
import type * as conventions_registrations from "../conventions/registrations.js";
import type * as conventions_ticketTypes from "../conventions/ticketTypes.js";
import type * as crons from "../crons.js";
import type * as devSeed from "../devSeed.js";
import type * as http from "../http.js";
import type * as invitationEmail from "../invitationEmail.js";
import type * as maintenance from "../maintenance.js";
import type * as model_access from "../model/access.js";
import type * as model_adjudication from "../model/adjudication.js";
import type * as model_attendance from "../model/attendance.js";
import type * as model_auditLog from "../model/auditLog.js";
import type * as model_badgeReview from "../model/badgeReview.js";
import type * as model_batching from "../model/batching.js";
import type * as model_broadcastCards from "../model/broadcastCards.js";
import type * as model_broadcastLooks from "../model/broadcastLooks.js";
import type * as model_broadcastOutputs from "../model/broadcastOutputs.js";
import type * as model_broadcastScreens from "../model/broadcastScreens.js";
import type * as model_broadcasts from "../model/broadcasts.js";
import type * as model_cardImages from "../model/cardImages.js";
import type * as model_chargeFees from "../model/chargeFees.js";
import type * as model_cloneTournament from "../model/cloneTournament.js";
import type * as model_codes from "../model/codes.js";
import type * as model_conduct from "../model/conduct.js";
import type * as model_conductOutcomes from "../model/conductOutcomes.js";
import type * as model_conductRetention from "../model/conductRetention.js";
import type * as model_conventions from "../model/conventions.js";
import type * as model_cutoffs from "../model/cutoffs.js";
import type * as model_deckChecks from "../model/deckChecks.js";
import type * as model_decklists from "../model/decklists.js";
import type * as model_deletion from "../model/deletion.js";
import type * as model_delivery from "../model/delivery.js";
import type * as model_discovery from "../model/discovery.js";
import type * as model_draft from "../model/draft.js";
import type * as model_entrantCsv from "../model/entrantCsv.js";
import type * as model_entrantImport from "../model/entrantImport.js";
import type * as model_errors from "../model/errors.js";
import type * as model_eventStaff from "../model/eventStaff.js";
import type * as model_favorites from "../model/favorites.js";
import type * as model_featureTables from "../model/featureTables.js";
import type * as model_fixedTables from "../model/fixedTables.js";
import type * as model_invitationMail from "../model/invitationMail.js";
import type * as model_invites from "../model/invites.js";
import type * as model_lateEntry from "../model/lateEntry.js";
import type * as model_latestStanding from "../model/latestStanding.js";
import type * as model_manualEvent from "../model/manualEvent.js";
import type * as model_manualPairing from "../model/manualPairing.js";
import type * as model_matchResults from "../model/matchResults.js";
import type * as model_nameStamps from "../model/nameStamps.js";
import type * as model_nextStep from "../model/nextStep.js";
import type * as model_outbox from "../model/outbox.js";
import type * as model_pagination from "../model/pagination.js";
import type * as model_paidEventOwner from "../model/paidEventOwner.js";
import type * as model_paidEvents from "../model/paidEvents.js";
import type * as model_pairing from "../model/pairing.js";
import type * as model_participants from "../model/participants.js";
import type * as model_participation from "../model/participation.js";
import type * as model_paymentExceptions from "../model/paymentExceptions.js";
import type * as model_payments from "../model/payments.js";
import type * as model_personalInvitations from "../model/personalInvitations.js";
import type * as model_phases from "../model/phases.js";
import type * as model_playerResults from "../model/playerResults.js";
import type * as model_playerView from "../model/playerView.js";
import type * as model_progression from "../model/progression.js";
import type * as model_publicCodes from "../model/publicCodes.js";
import type * as model_publicResults from "../model/publicResults.js";
import type * as model_publication from "../model/publication.js";
import type * as model_push from "../model/push.js";
import type * as model_pushProvider from "../model/pushProvider.js";
import type * as model_random from "../model/random.js";
import type * as model_registrationFields from "../model/registrationFields.js";
import type * as model_registrations from "../model/registrations.js";
import type * as model_reminders from "../model/reminders.js";
import type * as model_roster from "../model/roster.js";
import type * as model_roundPrint from "../model/roundPrint.js";
import type * as model_scryfall from "../model/scryfall.js";
import type * as model_singleElimination from "../model/singleElimination.js";
import type * as model_staffTables from "../model/staffTables.js";
import type * as model_standings from "../model/standings.js";
import type * as model_standingsCsv from "../model/standingsCsv.js";
import type * as model_startingTable from "../model/startingTable.js";
import type * as model_stripeAccounts from "../model/stripeAccounts.js";
import type * as model_tableTrackers from "../model/tableTrackers.js";
import type * as model_testing from "../model/testing.js";
import type * as model_ticketTypes from "../model/ticketTypes.js";
import type * as model_timer from "../model/timer.js";
import type * as model_tournaments from "../model/tournaments.js";
import type * as model_uploads from "../model/uploads.js";
import type * as model_users from "../model/users.js";
import type * as model_venues from "../model/venues.js";
import type * as model_views from "../model/views.js";
import type * as model_waitlist from "../model/waitlist.js";
import type * as organizations from "../organizations.js";
import type * as outbox from "../outbox.js";
import type * as outboxValues from "../outboxValues.js";
import type * as payments_checkout from "../payments/checkout.js";
import type * as payments_connect from "../payments/connect.js";
import type * as payments_fees from "../payments/fees.js";
import type * as payments_payouts from "../payments/payouts.js";
import type * as payments_queries from "../payments/queries.js";
import type * as payments_refunds from "../payments/refunds.js";
import type * as payments_webhooks from "../payments/webhooks.js";
import type * as personalInvitations from "../personalInvitations.js";
import type * as push from "../push.js";
import type * as pushValues from "../pushValues.js";
import type * as rateLimits from "../rateLimits.js";
import type * as registrationValues from "../registrationValues.js";
import type * as specHelpers from "../specHelpers.js";
import type * as stripe_chargeFee from "../stripe/chargeFee.js";
import type * as stripe_client from "../stripe/client.js";
import type * as stripe_config from "../stripe/config.js";
import type * as stripe_errors from "../stripe/errors.js";
import type * as tournaments_adjudication from "../tournaments/adjudication.js";
import type * as tournaments_auditLog from "../tournaments/auditLog.js";
import type * as tournaments_conduct from "../tournaments/conduct.js";
import type * as tournaments_decklists from "../tournaments/decklists.js";
import type * as tournaments_draft from "../tournaments/draft.js";
import type * as tournaments_entrantImport from "../tournaments/entrantImport.js";
import type * as tournaments_eventStaff from "../tournaments/eventStaff.js";
import type * as tournaments_invites from "../tournaments/invites.js";
import type * as tournaments_lifecycle from "../tournaments/lifecycle.js";
import type * as tournaments_player from "../tournaments/player.js";
import type * as tournaments_playerMeeting from "../tournaments/playerMeeting.js";
import type * as tournaments_publicResults from "../tournaments/publicResults.js";
import type * as tournaments_registrationFields from "../tournaments/registrationFields.js";
import type * as tournaments_registrations from "../tournaments/registrations.js";
import type * as tournaments_rounds from "../tournaments/rounds.js";
import type * as tournaments_testing from "../tournaments/testing.js";
import type * as tournaments_timer from "../tournaments/timer.js";
import type * as users from "../users.js";
import type * as validators from "../validators.js";
import type * as venues from "../venues.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  "broadcasts/cards": typeof broadcasts_cards;
  "broadcasts/desk": typeof broadcasts_desk;
  "broadcasts/looks": typeof broadcasts_looks;
  "broadcasts/outputs": typeof broadcasts_outputs;
  "broadcasts/setup": typeof broadcasts_setup;
  "broadcasts/tracker": typeof broadcasts_tracker;
  cardCatalog: typeof cardCatalog;
  cardImages: typeof cardImages;
  catalogRefresh: typeof catalogRefresh;
  conductValues: typeof conductValues;
  "conventions/auditLog": typeof conventions_auditLog;
  "conventions/badgeReview": typeof conventions_badgeReview;
  "conventions/events": typeof conventions_events;
  "conventions/invites": typeof conventions_invites;
  "conventions/lifecycle": typeof conventions_lifecycle;
  "conventions/registrations": typeof conventions_registrations;
  "conventions/ticketTypes": typeof conventions_ticketTypes;
  crons: typeof crons;
  devSeed: typeof devSeed;
  http: typeof http;
  invitationEmail: typeof invitationEmail;
  maintenance: typeof maintenance;
  "model/access": typeof model_access;
  "model/adjudication": typeof model_adjudication;
  "model/attendance": typeof model_attendance;
  "model/auditLog": typeof model_auditLog;
  "model/badgeReview": typeof model_badgeReview;
  "model/batching": typeof model_batching;
  "model/broadcastCards": typeof model_broadcastCards;
  "model/broadcastLooks": typeof model_broadcastLooks;
  "model/broadcastOutputs": typeof model_broadcastOutputs;
  "model/broadcastScreens": typeof model_broadcastScreens;
  "model/broadcasts": typeof model_broadcasts;
  "model/cardImages": typeof model_cardImages;
  "model/chargeFees": typeof model_chargeFees;
  "model/cloneTournament": typeof model_cloneTournament;
  "model/codes": typeof model_codes;
  "model/conduct": typeof model_conduct;
  "model/conductOutcomes": typeof model_conductOutcomes;
  "model/conductRetention": typeof model_conductRetention;
  "model/conventions": typeof model_conventions;
  "model/cutoffs": typeof model_cutoffs;
  "model/deckChecks": typeof model_deckChecks;
  "model/decklists": typeof model_decklists;
  "model/deletion": typeof model_deletion;
  "model/delivery": typeof model_delivery;
  "model/discovery": typeof model_discovery;
  "model/draft": typeof model_draft;
  "model/entrantCsv": typeof model_entrantCsv;
  "model/entrantImport": typeof model_entrantImport;
  "model/errors": typeof model_errors;
  "model/eventStaff": typeof model_eventStaff;
  "model/favorites": typeof model_favorites;
  "model/featureTables": typeof model_featureTables;
  "model/fixedTables": typeof model_fixedTables;
  "model/invitationMail": typeof model_invitationMail;
  "model/invites": typeof model_invites;
  "model/lateEntry": typeof model_lateEntry;
  "model/latestStanding": typeof model_latestStanding;
  "model/manualEvent": typeof model_manualEvent;
  "model/manualPairing": typeof model_manualPairing;
  "model/matchResults": typeof model_matchResults;
  "model/nameStamps": typeof model_nameStamps;
  "model/nextStep": typeof model_nextStep;
  "model/outbox": typeof model_outbox;
  "model/pagination": typeof model_pagination;
  "model/paidEventOwner": typeof model_paidEventOwner;
  "model/paidEvents": typeof model_paidEvents;
  "model/pairing": typeof model_pairing;
  "model/participants": typeof model_participants;
  "model/participation": typeof model_participation;
  "model/paymentExceptions": typeof model_paymentExceptions;
  "model/payments": typeof model_payments;
  "model/personalInvitations": typeof model_personalInvitations;
  "model/phases": typeof model_phases;
  "model/playerResults": typeof model_playerResults;
  "model/playerView": typeof model_playerView;
  "model/progression": typeof model_progression;
  "model/publicCodes": typeof model_publicCodes;
  "model/publicResults": typeof model_publicResults;
  "model/publication": typeof model_publication;
  "model/push": typeof model_push;
  "model/pushProvider": typeof model_pushProvider;
  "model/random": typeof model_random;
  "model/registrationFields": typeof model_registrationFields;
  "model/registrations": typeof model_registrations;
  "model/reminders": typeof model_reminders;
  "model/roster": typeof model_roster;
  "model/roundPrint": typeof model_roundPrint;
  "model/scryfall": typeof model_scryfall;
  "model/singleElimination": typeof model_singleElimination;
  "model/staffTables": typeof model_staffTables;
  "model/standings": typeof model_standings;
  "model/standingsCsv": typeof model_standingsCsv;
  "model/startingTable": typeof model_startingTable;
  "model/stripeAccounts": typeof model_stripeAccounts;
  "model/tableTrackers": typeof model_tableTrackers;
  "model/testing": typeof model_testing;
  "model/ticketTypes": typeof model_ticketTypes;
  "model/timer": typeof model_timer;
  "model/tournaments": typeof model_tournaments;
  "model/uploads": typeof model_uploads;
  "model/users": typeof model_users;
  "model/venues": typeof model_venues;
  "model/views": typeof model_views;
  "model/waitlist": typeof model_waitlist;
  organizations: typeof organizations;
  outbox: typeof outbox;
  outboxValues: typeof outboxValues;
  "payments/checkout": typeof payments_checkout;
  "payments/connect": typeof payments_connect;
  "payments/fees": typeof payments_fees;
  "payments/payouts": typeof payments_payouts;
  "payments/queries": typeof payments_queries;
  "payments/refunds": typeof payments_refunds;
  "payments/webhooks": typeof payments_webhooks;
  personalInvitations: typeof personalInvitations;
  push: typeof push;
  pushValues: typeof pushValues;
  rateLimits: typeof rateLimits;
  registrationValues: typeof registrationValues;
  specHelpers: typeof specHelpers;
  "stripe/chargeFee": typeof stripe_chargeFee;
  "stripe/client": typeof stripe_client;
  "stripe/config": typeof stripe_config;
  "stripe/errors": typeof stripe_errors;
  "tournaments/adjudication": typeof tournaments_adjudication;
  "tournaments/auditLog": typeof tournaments_auditLog;
  "tournaments/conduct": typeof tournaments_conduct;
  "tournaments/decklists": typeof tournaments_decklists;
  "tournaments/draft": typeof tournaments_draft;
  "tournaments/entrantImport": typeof tournaments_entrantImport;
  "tournaments/eventStaff": typeof tournaments_eventStaff;
  "tournaments/invites": typeof tournaments_invites;
  "tournaments/lifecycle": typeof tournaments_lifecycle;
  "tournaments/player": typeof tournaments_player;
  "tournaments/playerMeeting": typeof tournaments_playerMeeting;
  "tournaments/publicResults": typeof tournaments_publicResults;
  "tournaments/registrationFields": typeof tournaments_registrationFields;
  "tournaments/registrations": typeof tournaments_registrations;
  "tournaments/rounds": typeof tournaments_rounds;
  "tournaments/testing": typeof tournaments_testing;
  "tournaments/timer": typeof tournaments_timer;
  users: typeof users;
  validators: typeof validators;
  venues: typeof venues;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
