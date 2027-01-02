# Registrations belong to Participants; Guests auto-claim by verified email

Guest enrollment, invitations, organizer favorites, and judge conduct history
all need a competitor identity that can exist without an authenticated account
and survive individual registrations, so registrations now point at a durable
`participants` row instead of a `users` row. A Participant carries an optional
linked user (exactly one Participant per account, created lazily), and a Guest
is a Participant without one, holding an organizer-provided display name and a
normalized contact email. Test players are seeded as Guests, which replaces
the synthetic `users` rows test tournaments used to fabricate.

Claiming is automatic and happens at sign-in, mirroring how organization
invitations are accepted: every Guest whose contact email matches the
account's verified email is merged into the account holder's Participant —
registrations repointed, the Guest row deleted. We chose whole-guest merges
over partial ones: when the Guest and the claiming Participant are both
registered in the same tournament, the Guest stays unclaimed entirely, because
moving its registrations would break the one-registration-per-Participant-
per-tournament invariant, and the two entries genuinely were two entrants in
that event's record. An explicit claim UI was the alternative; automatic
merging won because the email is already verified by the identity provider and
a Guest's history appearing on first sign-in is the experience organizers
enroll guests for.

Decided 2026-08-15.

## Amendment: email enrollment, player details, and event-local names

Decided 2026-10-27, with the organizer enrollment redesign.

The organizer's direct admission is split into two explicit actions: "Enroll
player" asks only for an email; "Add guest" asks only for a name. Both admit
the player at once — a confirmed, counted entry, exempt from in-app entry
payment (`entryFeeExempt` rides on the row through Claims and organizer
reinstatements) — and neither creates a login account.

Three concerns that the first design folded together are now separate:
admission, a usable display name, and account association.

- **An email enrollment always seats a Guest**, the one already carrying the
  address or a new one, even when an account holds it. Linking the account
  at enrollment would have shown the organizer the account's name and
  avatar, making the form an account-lookup endpoint; instead every email
  enrollment starts in the same organizer-visible state, "Awaiting player
  details", and the Claim links the account the next time its holder uses
  the app. The Claim already runs on every authenticated mutation, so an
  existing account holder resolves it by opening the app — no fresh sign-in
  — which is the accepted cost of hiding account existence. The account is
  consulted only to preserve one registration per person per event: if it
  already holds a row in the event, the enrollment acts on that row
  (re-entering a cancelled one, refusing every other status) with the same
  nameless refusals the Guest's own row gets.
- **Readiness is a property of the registration, not the Participant.** An
  entry is ready when its player-safe `playerName` stamp is present. The
  Claim stamps each entry it moves from the account's name; a Guest added
  by name is ready from the start. Readiness never derives from a cached
  account or from another
  event's name for the same Guest, and play preparation — `startTournament`
  and `startPlayerMeeting` — refuses while any active entrant is unready.
  The organizer board lists them with the three resolutions: the player
  signs in with a name, the organizer names them, or the entry is removed.
- **"Continue as guest" names an entry for one event.** The name goes on
  the registration with `organizerNamed`, which the sign-in re-stamp and
  the Claim both honor, so the entry keeps its seat, history, fee treatment,
  and contact email, a later Claim does not replace the name with the
  account's profile, and no other event's entry for the person is renamed.
  Guest Participants enrolled by email therefore carry no `displayName` of
  their own. After a Claim, the private organizer label pairs the account's
  real name with the event name. The public name stays unchanged.
  _Superseded in part 2026-12-29: the Claim now replaces the name. See
  [the amendment below](#amendment-a-claimed-entry-follows-its-account)._
- **A late entry follows the account it belongs to.** Decided 2026-12-29.
  Staff type a name because play has started and a Guest needs one at once.
  With an email that name is a stand-in without `organizerNamed`, so the
  Claim replaces it with the account's. An account readmitted to its own
  cancelled row is listed by its own name from the start. A late entry with
  no email cannot be claimed and keeps the typed name. _Later that day the
  rule was extended to every claimed entry and `organizerNamed` was removed.
  See [the amendment below](#amendment-a-claimed-entry-follows-its-account)._

- **An account always has a name.** `users.name` is required. The identity
  provider asks for a first and last name at sign-up, and `upsertUser` is
  the backend's own guarantee: a first sign-in without a usable name is
  refused with a user-facing error (the apps file an account from the names
  chosen at account setup, so they do not reach it), and a later sign-in
  without one keeps
  the stored name rather than clearing it. So a name can never be dropped
  from under a roster or standings, the only nameless entry is one enrolled
  by email that nobody has named yet, and once play starts — which the
  gates above refuse while such an entry is in the field — every row in
  play carries a name for good. The organizer-only email fallbacks the
  in-play readers (pairings, unpaired players, standings, meeting seats, the
  audit log's match-player references) used to make for a nameless row were
  removed with it. Private round views resolve the real name from the
  registration. The shared round rows keep only the player-facing name.

Personal invitations — an emailed invite the player accepts, or a pay-later
enrollment — are deliberately out of scope; the shareable Invite Link covers
the organizer who wants to email a player a way in.

### Review follow-ups, 2026-10-27

Three gaps the review of the enrollment redesign found, and the rules that
close them:

- **Opening the app is a sign-in.** "The Claim runs on every authenticated
  mutation" was only a promise while the web app ran the sign-in
  (`upsertMe`) on the settings page and in the organizer workspace; player
  pages only query, so an enrolled account holder opening their event page
  read as not registered, and the Register button could not recover — the
  sign-in inside `registerSelf` claimed the entry, the verb refused it as
  already registered, and the refusal rolled the Claim back. Both apps now
  run the sign-in once at the root, as soon as Convex verifies the viewer
  (`useEnsureUserRow` in `@paper-pairings/core`), and `registerSelf`
  returns a confirmed entry the Claim hands the player in that very call as
  their registration rather than refusing it. A second review found the
  one-time sign-in short of the promise: an organizer enrolling the player
  after their app had opened — a tab left on the event page, a phone
  resumed days later — was claimed by nothing until the next page load,
  and the page kept showing the player unregistered. So the sign-in also
  subscribes to whether a Guest carries the viewer's email
  (`hasUnclaimedGuest`) and runs again when the answer turns true: the
  entry is claimed as the enrollment lands, with no polling and no write
  while there is nothing to claim. An answer that stays true — a Guest the
  Claim leaves whole, below — runs nothing more.
- **The targeted Claim.** The sign-in's Claim can leave a Guest whole: a
  history too long to merge in one transaction waits for the scheduled
  walk, and a collision in another event keeps the Guest unclaimed. A
  self-registration or checkout that then ignored the Guest's entry in the
  event would seat the same person twice, and the seat it filed would be
  the collision that keeps the Guest unclaimed for good. So `registerSelf`
  and the entry checkout first take over the entry a Guest carrying the
  account's email holds in that event (`claimGuestEntryInTournament`),
  moved and stamped exactly as the Claim moves it; the walk skips rows the
  account now holds and carries on with the rest. The whole-guest rule
  stands for the automatic merge; this is the one row the player's own
  action is about. The checkout answers a confirmed entry either Claim
  hands the player in that call as their registration, exactly as
  `registerSelf` does: the first cut refused it as already registered, and
  the refusal rolled the hand-over back, so a paid event's page — whose one
  action is the checkout — told an enrolled player "already registered"
  while still showing them unregistered, and with a collision elsewhere
  keeping the Guest from every later sign-in, nothing could recover the
  seat. An enrolled seat has nothing to pay for; the begin commits the
  hand-over and the action reports it, and the page's live registration
  query shows the seat.
- **An organizer's name ends with the entry.** "Continue as guest" labels a
  Guest's entry for one event, and the Claim keeps that label on the live
  entry it hands to an account. It does not outlive the entry under an
  account holder: cancelling or rejecting an account holder's entry (by
  the player or the organizer) or the player's own re-entry drops
  `organizerNamed` and stamps the account's name, which the sign-in
  re-stamp then keeps current; a cancelled or rejected entry the Claim
  hands to an account takes the account's name the same way. Before this,
  a re-entered entry carried the account's name under `organizerNamed` and
  was frozen there for good. A Guest's cancelled entry keeps its name — it
  has no other, and an
  organizer reinstating it should not have to name it again. Organizers
  name guests, never account holders. _Superseded 2026-12-29: the name now
  ends at the Claim, live entries included. See
  [the amendment below](#amendment-a-claimed-entry-follows-its-account)._

The stale-cache concern the review also raised — an account whose cached
email the provider has since reassigned, re-seated by an enrollment of that
email — is closed by configuration rather than code: email addresses cannot
be changed on a profile at the identity provider, so a cached email only
goes stale through an operator action (an account deleted and re-created
under the same address, a dashboard edit), and for those the sign-in's
release of stale copies and the ambiguous-holder rule in `userByEmail`
remain the guard. The scheduled walk keeps to the same rule across its
pages: each page re-establishes that its claimer still holds the Guest's
email, and one that no longer does moves nothing and hands the walk to the
address's current holder (`continueGuestClaimWalk`).

### Sign-in retries and join panels, 2026-12-17

The root sign-in, scheduled walk or a previous click can finish the Claim
before Register or checkout runs. Each path stamps `claimedGuestSeat` on
the confirmed seat it moves. Register returns the same registration and
checkout answers `registered` without an order or payment session. Releasing
the seat clears the stamp. An organizer can also exempt an already linked
player from payment, so `entryFeeExempt` alone cannot establish a Claim.
An unchanged sign-in skips the account patch and still checks invitations
and Guest entries.

The web and native join panels offer the Claim only after page access
and only for a matching confirmed seat when the viewer holds no row.
The Claim button uses `registerSelf` with `claimOnly` so a stale view
cannot file a fresh entry. The server checks invitations independently
of the viewer's permission to open the event page.

## Amendment: a claimed entry follows its account

Decided 2026-12-29, extending the late-entry rule to every entry.

Players now choose how they are listed. Keeping a name staff typed on a
claimed entry overrode that choice for the whole event, and only for some
entries: a late entry already gave way. So a typed name is a stand-in
everywhere. "Continue as guest" and a CSV row with a name and an email name
the entry until the player claims it. The Claim then stamps the account's
listed name on the entry, whatever its status, in public and private views.

- An entry nobody claims keeps the typed name. A guest added by name alone
  has no email, so it cannot be claimed and the name is final.
- Published pairings and drawn Player Meeting seats keep the name they were
  made with. Audit entries keep the name recorded at the time.
- A typed name still belongs to one event's entry and never renames the
  person elsewhere.
- Enrollment still says nothing about whether an email has an account. The
  account's name appears only once the account holds the entry.

`organizerNamed` marked the entries whose name the Claim and the sign-in
re-stamp had to protect. No entry an account holds carries a typed name any
more, so the flag and the code that protected or dropped it are gone. The
name is a Guest's exactly while a Guest holds the entry.

The cost is that a player staff named "Jo Lee" can appear under a username
partway through an event. Organizers see the real name beside it.

## Amendment: the full sign-in runs when it has something to do

Decided 2027-01-02.

Every authenticated mutation used to refresh the account, check for other
accounts holding its email, accept invitations and claim Guests. Every page
load did the same through `upsertMe`. Almost all of those runs changed nothing.

- The apps subscribe to `signInDue` beside `hasUnclaimedGuest` and run
  `upsertMe` only when one of them has something. `signInDue` covers a missing
  or outdated account, another account holding the email, and an invitation that
  can be accepted. An ordinary page load writes nothing.
- `signInDue` answers with a key naming what is due, and a session waits
  two minutes before it signs in for the same key again. Two sessions of one
  account can hold different tokens for a minute after a change at the
  provider. Without the wait, each would keep writing its own version back.
- A mutation on something the account already holds, such as a result, a drop,
  a decklist or a cancellation, reads the account and nothing more. Without an
  account it is refused.
- A mutation that files something new (an entry, a badge, an organization)
  still runs the full sign-in if the account is missing or differs from its
  identity. Otherwise it costs one read.
- `registerSelf` and the checkout keep the targeted Claim, so an entry a Guest
  holds in the event being entered is still handed over in that call.

The Claim therefore depends on an app being open. Both apps run it at the root,
so a person who is using the app to do anything has it.
