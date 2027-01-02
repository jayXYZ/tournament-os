# Paper Pairings — Competitive Engine

Shared language for the tournament engine — pairing, scoring, standings, and
progression — plus the container tier above it (conventions and the events
they hold). The Magic: The Gathering Tournament Rules (MTR) are the normative
standard — where this glossary does not record a deliberate deviation, MTR
behavior is the intended behavior.

This glossary defines the intended competitive rules. For payment mechanics,
organization permissions and decklist validation, see [payments](docs/payments.md),
[organization roles](TODO.md#5-judge-operations-and-player-conduct) and
[decklist legality](docs/decklist-legality.md). See [delivery records](docs/delivery-status.md)
for checks on specific builds.

## Language

### Scoring and tiebreakers

**Match Points**:
The primary ranking value: 3 for a match win or Bye, 1 for a match draw, 0 for
a match loss. Fixed platform-wide across all formats.
_Avoid_: score

**Game Points**:
The per-game value feeding percentage tiebreakers: 3 for a game win, 1 for a
game draw, 0 for a game loss.

**Match-Win Percentage (MWP)**:
A player's match points divided by the total match points possible in the
rounds they played (3 × rounds), floored at 0.33. Only ever an input to an
opponent's tiebreakers — never ranks the player directly.

**Game-Win Percentage (GWP)**:
A player's game points divided by the total game points possible in the games
they played (3 × games), floored at 0.33. Drawn games count toward both sides
of the division.

**Tiebreakers**:
Standings order is decided by, in order: Match Points, Opponents' Match-Win
Percentage, Game-Win Percentage, Opponents' Game-Win Percentage. Percentages
compare as exact values, so the order a player met their opponents never
changes their Opponents' percentages. A remaining perfect tie is broken by a
random value fixed per player for the tournament (derived from the
tournament's seed), so recomputation never reorders it.

**Bye**:
An awarded round with no opponent, counted as a match win at the Match
Structure's required game wins to zero (2–0 in best-of-3: 3 match points and
6 game points). A player's byes are ignored when their percentages feed an
opponent's tiebreakers. The bye goes to the lowest-ranked player who has never
had one; second byes exist only once every player in the field has had one.
(Our rule — the MTR is silent on assignment.)

**Rematch Avoidance**:
No two players are paired against each other twice across all of a
tournament's Swiss rounds, in any phase; unavoidable rematches are minimized,
never a pairing failure. After assigning any Bye, automatic pairing maximizes
the number of fresh opponents before considering score proximity. It tries
opponents in bracket order and repairs pairings from the lower tables first.
It then brings opponents closer in that order where a two-table swap
preserves the minimum and keeps both pairings free of repeats.
In a drafted phase only opponents met since that phase's Draft count: a new pod
may repeat a pairing from an earlier one.
(Our rule — the MTR is silent on rematches.)

**Reported Result**:
A match result entered by a player or organizer. It
counts immediately toward standings and round completion. Organizers can correct it while the round
is open. During entry, the three numbers show each side’s game wins followed
by games drawn. A played result requires at least one game. An unreported
match has no score.

In Swiss, record an intentional draw agreed before play as 0–0–3. This is
an ordinary drawn match with three drawn games for tiebreakers. Counts
alone never establish intent. A game still unfinished after extra turns
counts as drawn. If players split two games and never start a third, enter
1–1–0. If game three ends in a draw, enter 1–1–1. The best-of-three editor
suggests the latter. The clock never determines the score.
_Avoid_: confirmed result

**Awarded Result**:
A match outcome recorded without play: Byes, Walkovers, Concessions,
Forfeits, No-Shows, Double Losses, DQ losses, and Missed Rounds. The winning side is
recorded with the Match Structure's required game wins and zero losses (2–0
in best-of-3); a double loss records zero wins for both players.

**Round Standings**:
The ranks, records and tiebreakers as they stood when a round ended. They
are a snapshot: a later drop, reinstatement or cut changes nothing in them.
Only a Disqualification, a Late Entry's Missed Rounds and a current name
reach the latest completed round's table, and a Rewind that makes an earlier
round current again applies the ones it missed.
Player and public standings show playoff results from bracket play
(**Champion**, **Still active**, **Missed cut**, **Eliminated R5**) and never a
Participation Status. Staff standings add who dropped or was cut, read live
from the registration.
_Avoid_: live standings (for what players see)

### Structure

**Phase**:
One stage of a tournament with its own pairing structure (Swiss or single
elimination). In a draft event a phase can start with a **Draft**. A tournament is a short ordered list of
phases; a single-elimination phase is always the last, because it ends with
one player.

**Structure**:
A ready-made set of phases an organizer picks when creating a tournament:
Draft, Swiss only, Swiss + Top 8 or 2-Day event. It only fills in the
settings, which stay editable until play begins. Draft also fixes the format
and a capacity of 8 until the organizer switches to Advanced.
_Avoid_: template, event type (an Event may be a convention)

**Match Structure**:
A phase's match length — best-of-1, -3, or -5 (default 3), configurable
pre-start like other phase settings. "Best of X" is shorthand for first to
⌈X/2⌉ game wins; a match that ends before either player gets there goes to
whichever player has more game wins, and equal game wins is a match draw
(never allowed in single elimination). Drawn games are always possible and
never count toward X (at most three are recordable per match); non-drawn
games never exceed X.
_Avoid_: best-of-3 as a fixed platform rule

**Cut**:
A phase's final act: eliminating every player not moving on and handing the
surviving field to the next phase — the top N players, or everyone clearing a
match-point bar, regardless of what the next phase is. Between Swiss phases
the default is no cut; into a single-elimination phase the default is a top-N
cut.
_Avoid_: top-8 cut (as a distinct concept)

**Bracket**:
A single-elimination phase's structure: the smallest power of two that fits
the entering field, standard-seeded (1v8, 4v5, 2v7, 3v6 generalized) from the
previous phase's final standings — or by the tournament's random seed when it
is the first phase. A short field never skips the phase: the highest seeds
receive first-round Byes. A one-player field is never played; the tournament
completes instead. Reinstatement cannot add a seat once the bracket is
paired. A player who dropped before seeding has no match in the opening
round and is recorded as out when that round completes. If there was no
cut, those standings show them as **Eliminated** without a round number,
reinstated or not. **Missed cut** is reserved for players excluded by a cut.
Staff standings show **Dropped** instead while the drop stands.

Bracket entrants rank by advancement, then by the cumulative tiebreakers
within each group. Everyone outside the bracket follows in their relative
order from the final Swiss standings. Their opponents' playoff results can
change the displayed percentages but cannot reorder them.

**Fixed Table**:
An organization member can record a table number on a confirmed event
registration. A contested match uses that table after Swiss opponents or bracket seats
are decided. Both opponents may request the same table. Different tables
for one match or the same table for separate matches block the draw or
edit until staff resolve the requests. A Bye, Walkover or missed round
uses no table. Player Meeting seats ignore these requests, and Draft seats
are numbered within their pod.

Requests survive pairing edits, cuts and Rewind. A change can move held
matches and invalidate printed sheets. Organization members may erase a
private request even after the event ends. Only organization members see
the request. Players and spectators see only released
assignments. Printed sheets show the ordinary match assignment.

**Table numbering and moves**:
Each Swiss or bracket draw starts numbering at the event's starting table.
Unless staff set one, that is 1 for a standalone event. A convention event
starts at the lowest run of numbers that fits its field around the tables
other running events at the convention are using. It takes that number
when its opening Player Meeting is seated, or when play starts if it has
none, and keeps it as other events start and finish. Rewinding round one
releases it.

A running event uses enough consecutive tables for its active field,
counting a table for the bye, plus any other table in its current round.
It uses none once its final round is complete. An open Player Meeting uses
its seats' tables, plus the tables for round one if staff entered a
number. Events with an open meeting count as running. If no run fits, or
more than 200 events are running, staff must enter a number before the
event can seat its meeting or start.

A Player Meeting seats two players per table from the event's starting
table, and seats already given out never move. Meetings ignore fixed
requests. Round one starts at the same number unless staff change it or
the field, counting a table for the bye, no longer fits there around other
events. It then takes the next run that fits. A meeting before a later
phase uses the event's current number. If another event is using any of
those tables, counting its table for a bye, staff must enter a number first.

New manual pairings in a round numbered automatically also skip tables other
events are using, even if staff have since set a number for later rounds.
They are refused while more than 200 events are running. Later draws do not
skip tables. A field that grows by more than
the bye's table, through late entries or reinstatements, can reach the next
event's tables. Fixed requests do not avoid other events' tables.

Numbers are whole numbers from 1 to 9999. Reserve fixed tables
at their absolute numbers first, then count up past occupied numbers.
If there is too little space, refuse the draw. Each round keeps its starting
number for held edits. New manual Swiss pairings start at that number plus
the initial count of contested matches, skipping occupied tables and
returning to the start only at the upper limit. Fixed requests take priority.

Registration-only events have no table numbers, requests or moves.
Only organization members can set the starting table or change assignments.
In the current held round, they can move an unscored match to a free
number or swap two unscored matches. A move affects only this draw.
Opponents, seeds and bracket seats stay together. Fixed tables cannot
move through this control. A recorded result or award locks the table
against any move, including displacement by a fixed request. The separate
Swiss pairing break and Rewind rules for automatic results still apply.

Replace pairing sheets and result slips after any move. Only pairing
publication reveals the final assignments and can trigger pairing alerts.
Holding or releasing standings never changes which tables can move. Released
rounds keep their table numbers, including when reopened. A redraw
after Rewind uses the current event setting and fixed requests.

**Rewind**:
Un-pairing the current round and reopening exactly the previous round.
Played results, Forfeits and No-Shows block Rewind. Automatic results
(Byes, drop Concessions and DQ losses) may be removed with their pairing.
The drop or DQ survives. Results are only
ever correctable while their round is open — the active round directly, or
the previous round after a Rewind reopens it (including re-drawing a cut by
rewinding the next phase's first round). Mistakes buried under completed
rounds stand, cut fields are never recomputed after the fact, and a completed
tournament is final.

**Advancing play**:
Staff can hold the progress button or activate it once to review the action
and target, then confirm or cancel. A change of event, phase, round or action
cancels a hold or closes an open review. A change to the starting table,
including to an automatic number as other convention events change, or to
automatic publication also invalidates a draw review. Moving a held table
invalidates the release review. If another organizer advances play
before the command arrives, review the new step and confirm again. Rewinding a
round or resetting its timer invalidates the earlier confirmation even when
the same action becomes available again.

**Round Timer**:
A shared informational clock for a round. Staff can generate pairings,
publish them so players can find their tables, then start the round by
starting the clock. Resuming or restarting it does not start a new round.
Rounds can run without a timer. Expiry never changes a result or blocks
reporting. During Deck Building the same clock counts down to its end, with
the same controls, and belongs to no round.

**Outstanding Result Reminder**:
An optional prompt to report a still-unresolved match. Staff set a whole
number of minutes after each table’s adjusted deadline. A paused clock or
Ghost Match suspends reminders. Each recipient can receive one per channel
for that match. The prompt has no scoring or participation effect.

**Match Time Extension**:
Extra whole minutes staff grant one match of the live round (after a judge
call, a deck check), so its players' Round Timer runs that much past the
round's. Everyone else's clock is unchanged, and like the Round Timer it is
informational: it never changes a result. An extension granted after the
round's time has run out counts from the moment of the grant, so the match
gets a fresh countdown; while the round timer is paused or not yet started
the extension waits with it. Restarting the round timer leaves the match its
extension alone, counted from the new clock. Only an unfinished, non-bye
match in a round with published pairings can be extended. Once the match has
its result, its players are back on the round's clock; the extension stays
on record and can be removed until the round completes.
_Avoid_: match timer, time adjustment (that moves the whole round's clock)

**Ghost Match**:
An unresolved two-player pairing that staff mark empty when both players
leave without reporting. Only a published table in the live round can be
marked or reopened. It still needs a result and blocks round completion,
but is excluded from active play counts and Outstanding Result Reminders.
Both players and staff retain reporting rights. The flag changes no clock, score,
standings or participation and is never evidence of a No-Show or misconduct.
A result (including a drop Concession), Rewind or cancellation retires the
flag. Staff history stays with the original match and round.

**Power Pairing**:
Pairing the final Swiss round of a phase within each match-point bracket in
tiebreaker order instead of randomly. A deliberate MTR deviation; on by
default and set per phase before play. The 2-Day structure turns it off for
its first phase, which cuts on points. Draft events never use it and have no
such setting.

**Player Meeting**:
An optional seated gathering an organizer holds before pairing a phase's
first round: the phase's player pool is seated in alphabetical display-name
order from the event's starting table (see "Table numbering and moves"), and
players see their seat only while the meeting is live. Pairing the
first round completes the meeting; rewinding that round supersedes the seat
snapshot (the cut boundary is re-drawn rather than read from the seats).
A phase that starts with a Draft has no Player Meeting.

**Draft**:
How a phase of a draft event starts. The organizer seats the field in **pods**,
starts Deck Building when every pod has finished, then pairs the first round.
The first phase always drafts. A later phase, playoff included, drafts again
unless it is set to keep decks. Sources and gaps are in
[the draft research](docs/research/mtr-draft-seating.md).

- **Pods and seats.** Pods aim for eight players and range from six to ten where
  the field allows, with at most one odd pod. Seats are random from the
  tournament's seed and run clockwise. A later draft first groups pods by
  standing. (Pod sizes and grouping are our rules.)
- **Swiss.** Automatic pairings stay inside the pod (MTR 7.6). Round one pairs
  across the table: seat 1 plays 5 in a pod of eight. Round two brings the 1/5
  winner to the 3/7 winner. Later rounds pair normally on the points earned
  since this draft. The largest pod sets a dynamic phase's round count. A later
  Swiss phase that keeps decks stays in the same pods, unless a cut comes
  between them: then the field pairs together. Staff can still pair across
  pods by hand.
- **Playoff.** One pod that fills a bracket exactly plays it by seat (MTR 10.4).
  Any other field uses the seeded Bracket.
- **Field.** The seats fix who is in the phase. Seating the first draft starts
  the event, exactly as pairing round one does elsewhere, and rules out Late
  Entry. An on-demand session seats it by itself when it starts. Applications and
  manual waitlist entries stay on file, but nobody can be let in while the
  draft stands. Leaving is a Drop from then on: the entry and its
  empty seat are kept, nothing is refunded automatically, and staff can
  reinstate the player. Nobody without a seat can be reinstated into the phase,
  or into a later one that keeps its decks. If rewinding leaves an active
  player without a seat, no round is paired until they are dropped. Staff can
  record a Formal Ruling or a Disqualification while players draft and build.
- **Decklists.** Lists are collected once, before round one is paired, so
  players can submit while they draft and build. After a later draft the
  match screen no longer links to an opponent's list and a table's deck check
  no longer shows either, because the decks have changed. A shared decklist
  directory still shows the lists as submitted.
- **Undo.** Before the first round is paired, undoing a draft removes its seats,
  and those of any later draft that rewinding left behind. Undoing the first
  one returns the event to Upcoming with registration closed.
  Rewinding the first round keeps the seats, so the event stays in progress.

_Avoid_: draft for an unpublished event or an unsent decklist

**Deck Building**:
The timed period between a Draft and its first round, 25 minutes by default
(MTR Appendix B). Staff can change the length. Like the Round Timer it is
informational: pairing the first round ends it, early or late.

### Participation

**Registration**:
Whether players can enter a tournament by themselves. It is open or closed,
apart from the tournament's lifecycle (`setup`, `upcoming`, `in_progress`,
`completed`, `cancelled`), and can be open only while the event is Upcoming.
The organizer chooses on publishing: open now, open at a set time, or stay
closed until they open it. They can open or close it until play starts.

- **While closed.** Nobody can sign themselves up, accept a Personal Invitation
  or start a checkout. Staff can still enroll players and decide applications.
  The Automatic Waitlist pauses in order and resumes on reopening. A checkout
  already underway can finish, and an approved player can still pay. Public
  lists keep showing the event.
- **Opening time.** Closed registration can carry a time at which it opens by
  itself, no later than the event's start. Opening or closing by hand, or
  starting play, clears it. An On-demand Event has none: its Line takes players
  during its hours.
- **Closing time.** An organizer can also set when registration closes, at or
  before the event's start. It is off by default and does just what closing by
  hand does, except that no player can enter after it even if that runs late. It
  is a setting, so closing early keeps it and a copy can take it.
  Reopening after it has passed clears it. An On-demand Event and a
  Registration-only Event have none.
- **Starting play** closes registration. It also ends the waitlist, Personal
  Invitations and unpaid checkouts for good. Undoing the first Draft, or
  rewinding round one of an event without one, returns the event to Upcoming
  with registration still closed. Only the organizer reopens it.
- **Leaving.** Leaving an Upcoming event is a cancellation, whether
  registration is open or closed. Leaving one in progress is a Drop.

A convention has no such setting. Its own `registration` lifecycle covers its
whole live run.
_Avoid_: registration as a stage of a tournament

**Participant**:
The durable competitor identity a registration belongs to, persisting across
tournaments. A Participant is linked to at most one user account; one without
an account is a Guest.
_Avoid_: player identity, competitor record

**Player Name**:
The username, first name and last name an account holder chooses at account
setup, with the choice of which one lists them. Setup covers the web and
native apps after a first sign-in until it is finished, and settings can
change any of it later. The listed name is the account's name everywhere
other players look: pairings, standings, rosters and the public profile.
Private organizer views and CSV downloads show the current real name
first, followed by a distinct listed name, as in “Jane Doe (Nightfall)”.
Journals keep the organizer label at the time of each action. Public
results, player views and round printouts use only the listed name. Usernames are unique whatever their
capitalization, and a changed one is free for anyone. The apps file a new
account and run its first Claim when setup is saved, so the provider's name
is never listed ahead of the player's choice. A change reaches the account's
entries and current standings at once. Pairings already made keep the
earlier name. An entry staff named follows this name once the player
claims it. No name can be an email address, whether the player or staff
enter it.
_Avoid_: display name (for the choice), handle, nickname

**Organizer favorite**:
A private star an organizer gives a Participant within one organization.
It follows that Participant across tournaments there. A Claim that moves
the entry to a different Participant leaves the star behind. The star
only filters the organizer's view and has no competitive effect. See
[organizer favorites](docs/organizer-favorites.md).

**Guest**:
A Participant with no linked user account. A Guest added by name carries
that display name and nothing else; a Guest enrolled by email carries the
contact email that keys the Claim, and the names organizers give it live on
its registrations, one per event. Guests hold registrations like any
Participant but have no profile page, take no self-serve actions (staff or
an authenticated opponent report their matches), and cannot be billed — a
Guest's seat on a paid event is always an organizer's, settled outside the
app. A Guest may stay a Guest forever: claiming is optional. Guests come
from organizer Enrollment and from test-player seeding. The backend term
covers every unclaimed Participant, including an email-addressed one; the
organizer UI's "Add guest" is the name-only Enrollment, and "Continue as
guest" names an email-enrolled entry for one event.

**Enrollment**:
An organizer seating a player directly, without the player registering
themself, in one of two forms: "Enroll player", by email alone, and "Add
guest", by name alone. Enrollment is the admission decision: it takes a
confirmed seat whatever the event's approval mode and takes no entry-fee
order, bypassing the invite and badge gates like every organizer verb;
capacity still applies, and the event must be Upcoming, with registration
open or closed. Admission, a usable
name, and account association are three separate matters: a guest added by
name is admitted and ready to play; an entry enrolled by email is admitted
but Awaiting Player Details until it has a name, and is never linked to an
account at enrollment — the Claim links it later. An email always routes to
the Guest carrying it (so a regular stays one Participant across events),
else to a new Guest keyed for the Claim, whether or not an account holds the
address; the account is consulted only to keep one registration per person
per event. Enrollment never creates a login account. The fee exemption
belongs to the entry: reinstating or re-approving it never bills it, even
after a Claim, until the player re-enters on their own. The name an
organizer types labels that event's entry only, and only until a Claim; it
never renames a reused Guest in other events.

A convention has only the "Add guest" form: a name and one Ticket Type give
a new Guest a confirmed Badge. The ticket must be on sale, with room in both
the ticket's and the convention's capacity. Visibility does not apply to
this organizer verb. A paid ticket creates no order. The badge records the
ticket price as the organizer's fee to settle outside the app, and never
whether it was paid. The Guest is not entered in any Child Event. See
[Guest badges](docs/convention-guests.md).

**CSV import** batches Enrollment for one tournament or
Registration-only Event. Before play, a row with both a name and an email enrolls by
email and immediately names the entry for this event through Continue as
guest if it needs a name. That name too lasts until the Claim. A batch never checks
anyone in. During play, every imported row follows Late Entry, including
its reviewed losses and reason. Import skips possible name collisions for
individual review. A matching name alone never links identities. Optional
and required qualifier columns follow the same rules as individual Enrollment.
Preview maps columns without displaying private answers. Neither import
nor a subsequent Claim grants sharing permission. See the
[organizer instructions](docs/entrant-import.md).

_Avoid_: guest registration (a Guest is who, Enrollment is how), manual
add, invite (an Enrollment seats; the shareable Invite Link is how a player
seats themself)

**Awaiting Player Details**:
The state of an admitted entry that has no usable name yet — one enrolled
by email that nobody has named. (An account always has a name: a first
sign-in without one is refused until the player finishes account setup, and
a later sign-in without one keeps the stored name, so no account-held entry
is ever in this state.) Ordinary pre-start email
Enrollment starts here, identically whether or not the address has an
account, so enrolling is not a way to learn that it does — with one
exception the organizer can already see: an account holding an entry in
this very event, which the enrollment acts on (re-entering a cancelled row
under its name, refusing a live one) rather than seat the person twice. It
resolves when the player next uses the app signed in with that email (the
Claim stamps the account's name onto the entry) or when an organizer names
the entry for this event with "Continue as guest" —
the same registration, seat, history, and fee treatment, the contact email
kept for a later Claim, and no other event's entry renamed. That name
stands in until the Claim, then the entry follows the account's Player
Name. An entry nobody claims keeps it. It never
resolves merely because an account exists or another event has a name for
the person. Organizer views identify such an entry by its email; no
player-facing surface ever shows the email as a name. Play preparation —
starting the event, seating a Player Meeting — waits until no entrant
included in play is in this state; the organizer resolves each by naming,
having the player sign in, or removing the entry. No deadline cancels it,
and an account is never required to play.
_Avoid_: unverified, pending player (it is confirmed and seated), invited

**Claim**:
The automatic merge, when an account holder next opens the app or already has
it open (every app runs the sign-in once the viewer is verified, has finished
account setup (see Player Name) and has a Guest under their email, and
runs it again when a Guest appears while the app
stays open), of every Guest whose contact email matches the account's
verified email into that account holder's Participant. Each moved entry takes the account's
name, whatever its status, which is how an email-enrolled entry leaves
Awaiting Player Details. A name staff typed for it, through Continue as
guest, a CSV import or a Late Entry, was only a stand-in and gives way,
publicly and in private organizer views. Pairings already published and
audit entries keep the name they recorded. A Guest whose merge would collide — both identities registered in
the same tournament — stays unclaimed, both entries explicit and intact. A
Guest whose history is too long to merge in one transaction is merged by a
scheduled walk under the same rule. One exception is targeted: a player's
own registration or checkout into an event where a Guest carrying their
email holds an entry takes that entry over first, whatever kept the Guest
unclaimed, so the player is never seated twice in one event — a confirmed
entry taken over this way simply is the registration, for the checkout as
for the registration. This also holds if a separate sign-in already claimed
that seat. Releasing it ends that guarantee. On an event page the player
can already open, “Claim your seat” links an existing confirmed seat even
when registration is full, closed or badge-gated. A Claim changes neither
admission nor fee treatment. Organizers name guests, not account
holders: no entry an account holds carries a name staff typed.

**Formal Ruling**:
A staff decision to issue a warning or penalty during play. A warning has
no competitive effect. A ruling belongs to one Participant through the
source registration. Claim moves that registration's history with it. A
correction appends an amendment or void and leaves all competitive decisions
intact. Ordinary questions, time extensions and score entry need no ruling.
See the [private history policy](docs/audit-policy.md#private-conduct-history).

**Invite Link**:
A tournament's shared join code, minted and rotated by organizers. Anyone
holding it can view the event page and register (or apply, under approval
mode) whatever the event's visibility, except that Invite Only requires a Personal Invitation to register. Rotating or disabling the link
kills every previously shared copy but never unseats a player it admitted.
It is purely an entry grant: it never overrides an entry decision (a
rejected player stays rejected), capacity, or lifecycle gates, and it opens
nothing before publication.
The sessions of a Series share one Invite Link, which opens the Series' page
and admits to every session. A tournament that joins a Series brings its link
along.
A convention has one too, managed by its organizing team. It opens the
convention page, its public and unlisted events, and its ticket types, and
lets a signed-in player take or request a first Badge while the convention is
private. Ticket sale windows, capacity and fees still apply. It grants
nothing at a Child Event: a private one stays unlisted and needs its own
Invite Link, and a badge-gated one still needs the confirmed Badge. The
link is the convention page's own URL with the code added, never a `/join`
URL. Rotating or disabling it leaves existing badges and started checkouts
alone, and any badge row, even a cancelled one, keeps that player's access.
_Avoid_: invite code (as a distinct concept — the code is the link's
URL-embedded, human-readable form)

**Personal Invitation**:
A link emailed to one address on an organizer's request while registration is
open.
Only a signed-in player with that verified address can open the event and
follow its usual admission flow. Sending one takes no seat, grants no fee
exemption and never changes a Guest or an entry decision. Resending replaces
the link. Revocation, seven days or the start of play ends access through
that link, even after rewind. Closing registration only pauses it. Shared Invite Links and Join QR codes rotate
independently.

**Invitation List**:
An organizer's private group of Personal Invitations to one tournament.
Each address has one current invitation, optionally labeled with a list and
a player name. Drafts stay private and confer no access. The name never
replaces the player's account name. List order has no admission priority.

**Acceptance**:
A verified recipient explicitly submits an entry through the personal link.
Acceptance records the first successful submission for that invitation,
including applications, waitlist entries and unpaid orders. Opening the link,
receiving email and claiming an existing seat do not count. Resend keeps the
acceptance record. A replacement after closure starts fresh. Revocation and
expiry stop future use of the link and leave filed entries intact.

**Invite Only**:
An optional tournament rule requiring a current Personal Invitation for
self-registration and re-entry. Shared links and QR codes still grant their
usual viewing access. Organizers retain Enrollment and review powers.
Guest Claim and paying an existing order do not require a new invitation.
The event schedule leaves these events out, since nobody can join from it.

**Event Schedule**:
The home page's list of public events. It holds every event from the viewer's
current day on that hasn't started: pairing the first round or seating the first
Draft takes one off, not its start time, so a late player can still join. One
nobody starts leaves at the end of its day, and keeps its visibility. A
convention stays through its last day. Each row's button says what a player can
do: register, request to register where the organizer approves entries, join the
automatic waitlist when a new entry would wait, or wait for registration or badge
sales to open at the time shown. An event whose registration is closed stays
listed and says so.
A player with a confirmed entry gets their player view instead, and one still
pending or waitlisted the event's page.
_Avoid_: upcoming events, open now

**Venue**:
An organization can save a name, street address, city, region, postal code,
country and IANA time zone together. An event takes its own copy. A new
child event defaults to its convention's venue and start. The organizer can
override them. A convention and its events share one time zone. An event's
venue must be in it, a tournament from another zone cannot be attached, and
the convention cannot change zone while it has events. Attaching, detaching
or moving the parent leaves existing events' venues and start times
unchanged. Only active
organization members can browse saved venues. Anyone allowed to view an
event can see the address assigned to it.

Enter schedule times and deadlines in the event zone. A new wall time must
identify exactly one instant. The editor rejects skipped and repeated times.
Changing zones keeps the displayed start and end wall times. Explicit ticket
windows and deadlines retain their instants unless edited. The default
convention refund cutoff follows its start. Sales without a set end close
at the admission cutoff or, if unset, the convention end. Schedule date
filters use the viewer's day, including when the venue is across midnight.
City matches the full city name ignoring case and differences in spacing.

**Tournament Copy**:
An active organizer can copy one event to a different date in its own
organization. The draft keeps the venue, local start time, visibility,
test status, entry fee, starting table, policies and phase configuration.
An automatic starting table stays automatic.
A child stays under its convention, subject to the usual attachment rules. Dynamic
round counts resolve again from the new field. The organizer reviews
registration closing time and the decklist and refund deadlines in the event
zone. Suggestions move by calendar days, so a change in UTC offset does not
shift the wall clock.

A copy begins in setup with a new Public Code. It keeps the standings
review setting and starts with no approvals or standings. Invite Links,
Personal Invitations, registrations, fixed table
requests, rounds, table moves, counters, lists, payments, results and clocks
stay with the original. Organization roles still apply.

A copy of an On-demand Event is also on demand. It takes its own hours, which can
be the original's, and starts without a decklist deadline. It begins a Series of
its own, which keeps running if the original's does. An event that runs on
several days of a convention is copied once for each, so every day has its own
hours, list entry and join code.

A Registration-only Event copy stays free and standalone. It keeps only
the name, local time and zone, venue, capacity, visibility, approval,
invitation and waitlist settings and registration field rules. The organizer
chooses the new date and writes a fresh description. Private answers,
sharing choices and tickets stay with the original.
The draft has no entries, invitations, deadlines or phases.

**Join QR**:
The QR form of a tournament's join URL, `/join/<code>`, which an organizer
shows, downloads, or prints (conventions have no join route or QR code). A
printed poster uses the configured site for the event and shows the selected
venue and start in the tournament's IANA time zone, or “Several start times”
while more than one session it opens is waiting to start. A public or unlisted
event's QR code encodes its Public Code; a private event's encodes its Invite
Link. A session of a Series uses the Series' code or Invite Link instead,
following the newest session's settings, or its Line's if it is on demand, so
one poster serves every session. An on-demand poster describes the Line, and
the event has one only while the Line is open. A scheduled one describes the
soonest session with room, passing over one whose Player Meeting is under way.
An event gets one only while it, or another session of its Series, is Upcoming:
before publication its code opens nothing, and once play starts there is
nothing left to join. While registration is closed the code opens the event
page. Revoking one depends on which code it carries: going private revokes a
public poster (for a Series, once no session is public or unlisted), and
rotating or disabling the invite revokes a private one.

**Entry Status**:
A registration's admission state (pending, waitlisted, confirmed, cancelled,
rejected). Independent of competitive state.

**Registration fields**:
A tournament may collect a publisher ID and an eligibility confirmation.
Both default off and can be optional or required. The draft locks these
settings at publication or first enrollment. Admission checks required
answers once per filing, including staff and late entry. A Claim, approval,
waitlist promotion or payment retry continues that filing. Cancellation
and rejection erase it. Restoring or re-entering requires a new filing.
A withdrawal invalidates earlier submissions, including unpaid Checkout
requests. To re-enroll by email, staff review the current cancelled entry.
Changing the intended player clears any answers in the form.
Only the account holding the entry can choose to share answers with the
organization's owners. Sharing is always optional and starts off. See
[qualifier intake and deletion](docs/registration-fields.md).

**Approval Mode**:
An event setting (`registrationRequiresApproval`) under which registering
files a pending application rather than taking a seat, and the organizer
decides each one from the Review Queue. On a paid event the player pays
after approval. A convention has the same setting for its Badges.

**Review Queue**:
The pending applications an organizer has yet to decide (approve, reject, or
waitlist). A pending entry that is instead awaiting its payment — approved on
a paid event, or filed by a direct checkout — is not in the queue.
_Avoid_: pending list (ambiguous between the queue and every pending row)

**Automatic Waitlist**:
An optional admission rule. When seats or payment offers fill the field,
direct registrations join the queue. In Approval Mode applications still
enter the Review Queue. Moving one to the automatic waitlist authorizes
promotion. The next eligible ticket takes a free seat or receives a payment
offer. Ticket numbers increase in transaction order, including on re-entry.
They show priority, not the number still ahead. Badges have no automatic
waitlist: a waitlisted Badge moves only when an organizer approves it.
Closing registration pauses the queue and keeps its order. Starting play retires
all outstanding tickets and offers, even after rewind. A Registration-only
Event must resolve all tickets before closing. Cancellation retires the
queue in either format. See the
[operating rules](docs/invitation-email.md#automatic-waitlist).

**Participation Status**:
A confirmed player's competitive state (active, dropped, eliminated,
disqualified).

**Drop**:
A player's exit from the tournament, voluntary or organizer-recorded. Their
record freezes and keeps feeding former opponents' tiebreakers. A drop during
the player's own unfinished match is a Concession of that match.
_Avoid_: withdrawal, quit

**Concession**:
A match loss taken by a player who concedes (or drops) during their own
unfinished match; the opponent wins the match as an Awarded Result. A drop
records the concession immediately — a player who actually finished their
match reports the real result before dropping, and an organizer override
fixes it afterwards otherwise.

**Forfeit**:
Staff award a match loss without play. The opponent earns three points and
the required game wins to zero. Both players keep their participation status.

**No-Show**:
Staff award a loss to an absent player. The opponent wins as for a Forfeit.
Each absent player drops by default, with an explicit option to stay in.
Correcting the result does not reinstate a dropped player.

**Double Loss**:
Both players are absent. Each takes a match loss with zero points and no
games played. Neither advances in a bracket. Their seat stays empty, or
the final ends without a winner.

**Late Entry**:
An organizer admits a named entrant after round one is paired and before
the final round of the first Swiss phase is paired. The window includes
held pairings and the interval between rounds. A bracket or a later phase
has no such window. The planned round count stays fixed. Self-registration
stays closed. A draft event has no such window either, because its field is
fixed when the first Draft is seated.

The entrant takes a confirmed, active seat under Enrollment's capacity and
fee rules. Staff supply a name so the entrant can play at once, and confirm
the losses with a reason. Email is optional. With one, the typed name stands
in until the Claim, then the entry follows the account's Player Name. An
account that already holds a cancelled entry here is listed by its own name
from the start. Without an email the typed name is final. Check-in stays
frozen. A missing decklist goes to staff review under the existing deadline.
A dropped player returns through reinstatement.

**Missed Round**:
A Late Entry receives one loss for each already generated round, including
an open round. Each loss carries zero match points, zero games won or drawn,
and the phase's required game wins against. It counts toward the player's
own record and Game-Win Percentage. Both percentages fed to opponents exclude
it. There is no match, opponent, table, slip or Bye. The player cannot be
paired manually in a missed round.

Standings include completed misses on admission. A missed open round is
already a loss. It appears in history when pairings are published and
counts in standings when the round completes.
Rewind preserves admission and removes only the deleted round's loss.
A reopened round keeps its loss, and a newly paired replacement includes
the entrant. Returning to Upcoming restores attendance review.

**Walkover**:
A bracket player receives a Bye when their scheduled opponent has left
the tournament or a Double Loss emptied the opposing seat. Seats stay
in their original positions. Walkovers can chain across rounds. A dropped
player keeps the placement of the seat they reached. Reinstatement after
a Walkover is paired leaves that Bye in place, even before publication.
_Avoid_: loser revival, loser advancement

**Disqualification (DQ)**:
Once an event has started, staff may permanently remove a confirmed entrant from
competition and all placements, even after a drop or elimination. Everyone
below moves up one place. Before a cut, the next eligible player can qualify.
A cutoff Player Meeting fixes the field when seats are assigned. A DQ
during that meeting reduces the field without backfilling it. Once the
bracket is paired, an empty seat stays in place for a Walkover.

A DQ awards a loss only in an unresolved current match with an opponent.
Existing results stand and still contribute to opponents' tiebreakers.
The profile keeps the tournament without a placement. A Rewind can remove
the automatic loss. The DQ survives even a return to Upcoming, where
the seat stays occupied and the player cannot re-enter or be reinstated.
_Avoid_: ban

**Player View**:
What a player faces in a tournament right now, always exactly one state: the
tournament not yet started, their meeting seat, their draft seat, a wait for
pairings or the next round, no match this round, or their live match. A draft
seat shows a diagram of the pod's table with the player's own seat nearest,
through the Draft and Deck Building.
During a hold, entrants can see their own eligibility in their registration
and Player View, including whether dropping would concede. They can see
that a round is pending, but its opponents and tables stay hidden. Their
standings are the Public Results standings, row for row, with their own row
marked. This holds whichever audience may read them. The mark follows the
same release rule, so it never shows a place before release.
_Avoid_: current match (as a concept name), play surface

A new live assignment appears on Match and is announced once. On another
tab, or on any other page of the website outside the organizer workspace, a
temporary alert offers **View match**. Opening Player View or reconnecting shows the current state silently.
A Bye has no table number. A Rewind can reopen a completed round without
publishing it again.

At events sharing decklists from tournament start, **View opponent’s
decklist** opens the other player's [eligible submission](docs/decklist-legality.md#shared-lists)
on Match. Both seats must be confirmed and active at the same released,
unreported table in the live round. A hold, Bye or Missed Round gives no
link. Reporting, losing either seat, ending play or replacing the pairing
closes access through Match. The directory follows its own release rules.

**Public Results**:
By default everyone who can open the Event page can see published results.
Before play, staff may separately limit pairings (including match results),
standings and collected decklists to registered players. Only a confirmed
Entry Status qualifies, regardless of Participation Status. An Invite Link
can open the page without granting those rights. Profiles respect both the
profile's privacy settings and the tournament's audiences. A placement and
record follow standings access, while a round log follows pairings access.

Collected decklists default to sharing at tournament completion. If staff
choose tournament start, sharing begins when round one is paired, even
during a hold. Rewinding that round ends access and can reopen edits.
Players may already have seen other lists. Cancelling preserves only
sharing that had begun. Pausing collection preserves the sharing settings.
The directory shows the current [eligible submission](docs/decklist-legality.md#shared-lists)
for each confirmed entrant except a disqualified player. A drop or
elimination leaves the list visible. Staff corrections replace the shared
boards without exposing the original or reason.

By default, standings update automatically after each completed round.
Before play, staff may instead choose **After staff review**. In that mode
only an explicit release of the latest completed round updates standings.
Until then, web, native, profiles and the public results API show the last approved
ranks, records, tiebreakers and playoff results, or none before the first
release. An approved table keeps those values even when a late entry changes
ranks or a player is disqualified. Staff can release a revised table for the
same round. A drop, reinstatement or cut leaves nothing to revise. Names
still follow the account.
Organization members use live standings for pairing, adjudication and
printing.

Closing the event in review mode leaves final standings pending until
staff release them, including any champion. An earlier release stays
labelled by round. Cancellation freezes publication. Neither releasing
standings nor holding them changes access to Player Meeting seats, pairings,
match history, the decklist directory or an opponent's list on Match.

Matches are listed per round, and only for rounds whose
pairings have been released to players: a round still held for the
organizer is absent, not shown as pending. Before play starts there is
nothing to show; a completed or cancelled event keeps what it reached, and
a cancelled event's record is frozen: no pairings are released and no
result is entered after the cancel. A held round's cut is held with it:
until a playoff's pairings are released, no player or public view says who
was cut, apart from each player's own status. The schedule, convention
listings, My Tournaments and event page show confirmed seats, never the
live elimination counts. Pairing seeds and random tiebreakers stay out of
these views and personal registrations. Organizers use the management
views to review the live field and held pairings. Public results follow
the same release rule for every viewer, including organizers.
A Rewind reopens a finished round in public view and revokes that round's
standings. Standings fall back to the latest earlier release, skipping
unapproved rounds. A replacement needs its own approval in review mode.
Names are the player-safe name stamps, never an email. Saving a name refuses
an email address, and a stored one is still withheld from players and the
public alike. Standings carry a player's current name,
including when an earlier round becomes current again after a Rewind.
Older rounds retain the names recorded at the time for printouts.
Private organizer views still identify accounts by their current real names.
A Guest's entry keeps the name staff typed until a Claim. An account's
entry keeps following the account after completion or cancellation. The event
page’s matches keep the name as it stood when the round was paired.
_Avoid_: spectator view, live results

**Standings CSV**:
Organization members can download a scorekeeper’s prize sheet for a
completed round with released standings. With staff review, each round
keeps its approved places and scores. Only the latest completed round
can be approved again. A later disqualification can therefore leave a
player in an earlier approved file even after a newer release excludes
them. Automatic exports and staff printouts always remove disqualified
players and close the gaps. The private CSV lists real names first where
available, with email-shaped names withheld and the printed event-local
number appended. A phase export uses the last round of a completed phase.
A final export requires completed play and released final standings.
Rewind invalidates open export previews.

### Containers

**Organization Review**:
The platform operator's decision on an organization's name. An unreviewed
organization can publish only private events, which players see marked
“Unreviewed organizer”. Approval covers one exact name, so a rename waits for
its own decision. See [organization review](docs/organization-review.md).
_Avoid_: verified, verification (approval does not confirm identity)

**Organization Suspension**:
The platform operator's stop on an organization, separate from review and
reversible. It closes management, hides the organization's events and stops new
entries, checkouts, payouts, automatic starts and new sessions of a Series. Players who entered keep access and can
withdraw. See [suspending an organization](docs/organization-review.md#suspending-an-organization).
_Avoid_: archive (an Owner's own closing of a finished workspace), ban

**Event**:
A tournament, a registration-only event or a convention. Tournaments and
conventions can sell entries. The paid-event rules (fee presence, capacity, refund window, the fee freeze)
apply to both; everything competitive belongs to tournaments alone.
_Avoid_: event as a synonym for tournament specifically

**On-demand Event**:
An event with hours but no set start. Players join its **Line** once, and it
gives them seats in sessions as enough of them arrive. It never plays itself.
Its player capacity is the size of one session, 64 at most.

Its **hours** run from an opening time to a **last start**, both set in the
event's time zone. The last start comes no later than the same time the next
day, so an event can run through the night but never for several days. It is the
last moment a session can be created, not when play ends, so organizers leave
time for a session before the venue closes.

Everyone enters within the hours, whether they join or staff add them, so there
is no pre-registration.

The event shows “On demand” and its hours in place of a start time. An event is
on demand or scheduled from its creation, and no setting turns one into the
other. A badge admits to an on-demand Child Event when the Ticket Type's
admission window overlaps the event's hours.

A paid one takes a **Card Hold** when a player joins and charges it when their
session starts. It has no refund deadline: anyone who leaves before then pays
nothing. The opening time cannot change while cards are on hold, though the last
start can. Changing the opening time closes checkouts already open, and a player
who reviewed the old one has to review the new one before Checkout opens.
_Avoid_: queue, pickup event, side event

**Line**:
The players waiting for a seat in an On-demand Event, in the order their entries
were confirmed. On the site and in code it is the event itself, the one players
join. Applications, unpaid orders and open checkouts have no place in it. It
holds at most 500.

- **Creating a session.** Once enough players are waiting to fill one, the
  first of them get seats in a new session. Unless the event keeps running, it
  creates one only when no other is waiting to start. An organizer can create
  one early with at least two players, even while another is waiting.
- **A seat is the player's** from the moment the session is created. Checking in
  sooner than others gains nothing.
- **Order.** Empty seats in sessions that haven't started fill first, oldest
  session first. Seats go strictly in order, and friends are not kept together.
  The Line passes over an entry Awaiting Player Details, or a player active in
  another session, and they keep their place.
- **One place at a time.** A player can't join while they wait in the Line or are
  active in an unfinished session of the same event. Dropping or being eliminated
  frees them at once, so they can join again while that session plays on. Staff
  add players to the Line, never straight into a session that it still fills.
  Once the Line has closed, they can enroll a player in a session that hasn't
  started, and settle any fee with the player directly.
- **Closing.** The Line closes when the organizer closes it, or after the last
  start. If the event doesn't keep running, it also closes once a session
  starts and no other is waiting to. After the last start it keeps its players
  until no session is still waiting for check-in, since one may need a
  replacement. It then lets everyone go without a charge. Sessions it created
  carry on. A closed Line can't reopen, and never counts as a finished
  tournament.

_Avoid_: queue, waitlist (an automatic waitlist is off for on-demand events)

**Session Check-in**:
How a player keeps the seat the Line gave them. Each has the time the organizer
set, five minutes by default, from when they get the seat. Players check
themselves in, and staff can do it for them or undo it.

- **Missing it** loses the seat, releases the Card Hold and gives the seat to the
  next player in the Line, who gets the full time. So does leaving, or staff
  skipping the player. The player can rejoin at the back, even for the same
  session, and the Line's page says what happened until they do.
- **Nobody to replace them.** Players who checked in keep their seats, and the
  session waits for the next player to join or for staff to start it short.
- **Turned off,** a session starts as soon as it is full, and nobody is replaced
  for not showing up.

_Avoid_: race, ready check

**Session start**:
An on-demand session starts by itself once it is full and everyone has checked
in: round one is paired in one step, or the first Draft is seated, and the audit
log records it as automatic. The organizer still runs the clock, results, Deck
Building and later rounds. They can also start one short with at least two
players.

A Player Meeting or a fixed table conflict leaves the start to the organizer. A
Player Meeting also fixes who is in the session, so the Line stops filling it.
New on-demand events release pairings automatically unless that setting is
turned off.

From its start a session is an ordinary tournament that began at that moment. The
Late Entry rules apply, and it takes nobody else from the Line. Undoing the start
doesn't change that, so it never restarts by itself. One created before the last
start keeps its full check-in time and can start after it. Cancelling a session
before it starts lets its players go rather than returning them to the Line.

**Series**:
The parent of an event that runs more than once. Every On-demand Event gets
one when it is created, which holds its Line and the sessions created from it. A
scheduled event gets one when its organizer adds start times.
Each run is a **Session**: an ordinary tournament with its own players, rounds,
payments and Public Code. The Series holds a Public Code, an Invite Link and
whether it keeps running. An on-demand one takes its name and sharing from its
Line, and a scheduled one from its newest session, passing over those that are
over while another isn't.

A Series' code always opens the page that lists its sessions: the viewer's own
seats, those with room, then the rest. Within each, sessions run soonest first,
then those already over. An on-demand one leads with its Line, where players
join, see how many more it needs and find their place. A session's code always
opens that session. Neither forwards to another. The page lists only sessions
the viewer could open.

A public list shows a Series once, however many of its sessions it holds, as
its next session: the soonest from the viewer's current day on that hasn't
started, with room for anyone if any has, or else the latest to start that wasn't
cancelled. One running late still counts. All those listed twirl down beneath it.
A list of a player's own seats, or of an organizer's events, shows every
session. A waiting on-demand event is listed at its opening time, and once it opens
it leads a public list, or its convention's events where the list shows the
convention. A player's date filter finds one that hasn't started on every day of
theirs that its hours touch; an organizer's, on the day of its last start.

An organizer repeats a scheduled event by picking its other start times. Each
time copies the settings of the session it was added from and takes the next
number in the order added. Its deadlines and registration closing time keep their
distance from its start, but a decklist deadline or closing time that would
already be over is dropped. A time can't be added if a waiting session already has it, or once 50 are waiting. Publishing one scheduled
session publishes every one with the same registration choice. A time added to
an Upcoming event takes its registration setting and opening time, so it starts
closed if that one has closed, and one added
later is open. Each starts by hand, takes payment at signup and keeps
its own settings from then on. A Series is on demand or runs to a timetable, never
both, so an on-demand one takes no start times.

While an on-demand Series **keeps running**, its Line creates another session
whenever enough players are waiting, even if an earlier one is still checking in.
Each takes the Line's settings as they are at that moment and the next number
(“Friday Draft #2”), so changing the Line changes only the sessions after it.
Turned off, the Line closes once a session starts. A Series that keeps running
can't be Invite Only. The Line creates nothing for a suspended organization, one
whose name was rejected or a finished convention, or a paid session while the
organization can't be paid. Players keep their place meanwhile, until the last
start passes.
_Avoid_: run, recurring event, Child Event (a tournament at a convention)

**Card Hold**:
The authorization a player's bank places on their card when they join the Line
of a paid On-demand Event. It takes a place without moving money, and follows
the player into their session. It ends in a charge when that session starts, or
in a release when the player leaves, misses check-in or is removed, when the
Line closes around them, or when the session is cancelled. A release is not a
refund and never counts toward the repeat-cancellation rule.
_Avoid_: deposit, pending payment

**Registration-only Event**:
A free, standalone event for collecting a roster. It uses tournament
registration and visibility rules. It has no convention, phases, play or
competitive record. An unpublished draft can be deleted but cannot be
cancelled. Its registration opens as any tournament's does, but closing it
completes the event for good. Admission decisions and withdrawals
apply only to the entry version reviewed. A new application checks the
account's entry before Claim. A cancelled Guest entry can be reused, but
a rejection still bars self-registration. Staff re-enrollment by email
requires a review of the current cancelled entry and fresh details.
An earlier enrollment cannot create another Guest after Claim and an
email change. This applies to each address staff used for the seat.
Reinstatement is competitive-only. Staff resolve all pending
and waitlisted entries before closing registration permanently. Staff must
confirm again if the confirmed count changes. The event then
appears under Completed. Confirmed entries stay on file, even those still
Awaiting Player Details. A later Claim can update the name without changing
admission. Cancellation also ends admission and disables downloads.
CSV import uses ordinary staff Enrollment while the event is Upcoming. Closing
or cancelling invalidates unconfirmed previews.
See [roster access and closure](docs/registration-only.md).

**Public Code**:
An Event's or Series' stable identifier: 6 random characters, the code in
every URL for it (`/tournaments/<code>`, `/series/<code>` or
`/conventions/<code>`; `/join/<code>` takes tournament and series codes) and the one a player types off a poster. It is never
a secret and never rotates, because bookmarks, payment records, and printed
codes all hold it. An unlisted event is kept out of the public listings and
reached by its public code — though a child event still appears on its
convention's page. Random codes keep anyone from counting
through unlisted events, but random guessing still finds them, so unlisted
means obscure, not protected. A private event's code opens it only for
the players and organizers who could already see it. For a private
tournament, everyone else needs an Invite Link or Personal Invitation.
Organizers can view the event, but need an invitation for their own first
registration under the same rules as other players. A private convention
opens only for its organizing team, its badge holders and visitors using its
Invite Link, and a first self-registered badge there takes that link, even
for an organizer. The public code alone opens nothing.
Players have a numeric public code of their own for profile URLs, which is
a different thing.
_Avoid_: tournament id (the Convex document id, which never reaches a URL)

**Convention**:
A first-class umbrella event spanning a date range: it sells Badges, holds
Child Events, and never nests inside another convention. Its lifecycle is
`setup`, `registration`, `completed`, or `cancelled`. Publication opens
registration for the whole live run; there is no separate start action.
Ticket-type sale windows govern purchases, including door sales. The organizer
completes or cancels it explicitly, and completion releases the badge-fee
payout. Once a non-test convention has any badge or payment order, staff
retain its roster and journal. Complete or cancel it to close admission.
Only test conventions and those with no admission history can be deleted
after settlement. Deletion detaches child events. See ADR 0004.
_Avoid_: umbrella event, series, meta event

**Badge**:
A Participant's registration for a convention itself, with one Ticket Type
and at most one badge per participant per convention. A badge has an Entry
Status but no competitive state. Badges are sold directly unless the
convention is in Approval Mode, where a request is pending in the Review
Queue until an organizer approves, waitlists or rejects it. A request or a
waitlisted badge holds no place and owes nothing. Approving a free badge
confirms it; approving a paid one asks for payment, and only a completed
payment confirms it. A rejected badge stays rejected until an organizer
approves it. See the [badge approval guide](docs/convention-badge-approval.md).
An organizer can give a Guest a badge by name (see Enrollment). Adding one is
the organizer's own decision, so it is confirmed even in Approval Mode, and
it is only ever removed, never reviewed. A removed Guest badge is not
restored: adding the person again makes a new Guest.
When a convention requires badges, a
confirmed badge whose admission window covers the Child Event's start is
the admission gate for self-serve registration. The gate holds even when the
viewer may not see the convention (private or unpublished): the Child Event's
page and the refusal say a badge is required without naming the convention.
A badge for other dates has no in-app upgrade (ADR 0004). The page and the
refusal say it doesn't cover the event's date and point to the organizer, and
also to the convention page when the viewer may open it.
Cancelling a badge never revokes event registrations already made, and
organizer actions bypass the gate.
_Avoid_: convention registration (in UI copy), ticket

**Ticket Type**:
A convention's badge offering, with its own price, optional capacity, sale
and admission windows. It never covers a Child Event's entry fee: to admit
someone to a paid event free, staff enroll them from its Registrations. Sale
windows determine when the type can be requested, approved and paid for;
admission windows determine which dates it covers.
Each missing admission bound is open-ended, even for child events outside
the convention dates. Types share the convention's visibility and overall attendee capacity.

**Child Event**:
A tournament held at a convention (`tournaments.conventionId`). It remains a
complete tournament — its own registration, fees, phases, rounds, and
standings — and belongs to at most one convention. Attach and detach only
touch events still in setup or Upcoming; an event that has started keeps
its convention association as history.

A signed-in player who can see the convention gets a personal
[schedule warning](docs/convention-schedules.md) for simultaneous starts
or active seats in two events already underway. Open applications and
waitlists count for start conflicts. The warning never changes admission,
payment or play. Tournaments have no guaranteed end time.
_Avoid_: sub-event, satellite
