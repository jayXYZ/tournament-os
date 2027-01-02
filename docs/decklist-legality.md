# Decklist checks

Players can submit a list even if the card feed is unavailable. The server
checks each revision in the same transaction as the deadline, registration
and tournament policy. Staff can distinguish missing lists, paper or guest
exceptions, and submitted lists needing review.

| Verdict    | Enforcement on (default)                  | Enforcement off |
| ---------- | ----------------------------------------- | --------------- |
| Legal      | Save                                      | Save            |
| Illegal    | Refuse the player save and keep the draft | Save for review |
| Unverified | Save for review                           | Save for review |

## Reuse a previous decklist

While submissions are open, choose **Use a previous decklist** in the
destination event. Pick another tournament and confirm the copy. Web asks
before replacing a draft. Finish or cancel a paste first. **Discard copied
draft** reloads the list on file or an empty editor. It cannot recover
unsaved edits you chose to replace. On native, choose a source before
editing. To start over, review the saved version and confirm that you want
to discard the draft.

The picker includes the signed-in player's confirmed entries with a list
on file, even after the source event ends or if sharing is private. It uses
the current title, cards and [Companion declaration](#declared-companion),
including staff corrections. The declared copy stays in its sideboard row
and counts once. The picker excludes the original paste, correction reason
and saved verdict. The source stays unchanged. Copying creates a private
draft in memory. Leaving the editor or switching accounts can clear it.

Review the draft under the new event's rules and explicitly submit it.
The server checks the current registration, submission window, revision,
format, enforcement policy and catalog again. A refusal leaves the draft
available for edits. Only an accepted submission can enter the destination
event's normal sharing process.

## Edits and corrections

Each successful player resubmission replaces the [current list](../packages/backend/convex/model/decklists.ts)
in place. The revision number prevents a stale draft from overwriting a
newer save. Earlier player submissions are discarded. The journal records
the submission and card counts without copying the boards.

Player edits close at actual start or an earlier configured deadline.
Staff can still correct an active player's submission during play with a
reason. The first staff correction preserves one private copy of the
player's submission. Further corrections replace the current list. A new
permitted player submission clears that copy.

A review flag never removes an accepted submission. Changes to format,
policy or the active catalog recheck saved boards. Players and staff who
open a list see the new check at once. The [staff queue](#staff-review)
follows in the background. The saved verdict still describes the list when
it was accepted.

## Check a table on the web

An active Owner, Admin or Staff member can open **Pairings** in the event
workspace. Find the table or a player's name in the live published round.
Open the table menu and choose **Check decklists**. Only unfinished matches
with two players have this action. Keep this screen facing staff.

The check and time form use the names on the pairing, even after a profile
rename. Match the short registration tag to the entry in **Registrations**
when names are similar or have changed. Check the maindeck and sideboard
counts against the physical cards. For a paper exception, retrieve the paper
list and check any declaration there. A guest exception or missing submission
supplies no digital list. If collection is off, the check distinguishes that
from a missing submission and still shows retained lists.

For each [declared Companion](#declared-companion), check the starting deck
against the displayed restriction. One copy is already in the sideboard
count. If the restriction is missing or card updates are delayed, verify the
ability and current Oracle text manually. Use roster review for exceptions
or corrections. The table shows the latest revision, including changes to
the declaration alone. It omits the original and correction reason.

Choose **Add time extension** or **Edit time extension** without closing
the check. Enter the total extra minutes for the match. Staff can also
remove an extension. The [match clock rules](../CONTEXT.md)
and audit trail apply even when a list is missing. Players see the adjusted
clock. Neither the check nor its time grant publishes any cards or notes.

If a list, declaration or exception changes, review both entries before reopening
the time form. A changed pairing or lost connection requires a fresh check
from Pairings. Verify the two registrations again even if the table number
is unchanged. Losing event access removes the staff view.

## Declared Companion

On web, choose **Declared Companion** after adding a sideboard card. On
native, use **Declare as Companion** on its row. Choose another row or
clear the declaration to change only the designation. Moving the row to
the maindeck or removing it clears the declaration. One copy of that row
counts toward sideboard size and the combined copy limit exactly once.
It never helps meet the maindeck minimum. A card with the ability can
also be registered as an ordinary card with no declaration.

Both editors accept a single `Companion` heading followed by one copy.
Use a new heading to switch boards. For example, this paste gives 60
maindeck cards and 15 sideboard cards.

```text
Companion
1 Keruga, the Macrosage

Deck
60 Island

Sideboard
14 Forest
```

If the same card appears under Sideboard too, that quantity **includes**
the declared copy. To register one declared and one ordinary copy, enter
two under Sideboard. The importer matches normalized names and aliases
when the catalog resolves them. With no catalog, use the same spelling
in both sections. Check the preview before replacing a draft. Replacement
and submission are separate actions.

Structured submissions and corrections send `companion` as the name of
a sideboard row. Omit it to clear the declaration. A dangling reference
fails even under manual review. The server checks the declaration as well
as both boards against any submitted paste. Changes to the declaration
alone require a new revision and invalidate the old paste.

### Staff review

Open **Submitted lists needing review** and select **Review**. The panel
loads only while it is open. Closed, it says **Open to check**, which
does not mean every list is fine. **Missing decklists** works the same way.

The queue loads 25 flagged lists at a time. A count such as **(25+)** means
there are more. Choose **Load more** to see them. Limited events flag every
list for a pool check, so their queue covers the whole field.

Each list stores whether it needs review. Saving a list updates that in the
same transaction. Changing the event's format, or publishing different card
data, starts a background recheck in batches of 25 lists. Until it finishes,
usually within seconds, the queue can still show the earlier result, and the
panel says it is rechecking. An event holds its recheck's ID in
`decklistRecheck`, and a newer change replaces it so the older recheck stops.
Undoing an event's start also starts one. After a catalog change,
`rechecking` on the release covers events the recheck has not reached. If a
recheck ever stops partway, the panel keeps saying so. Run the internal
mutation `tournaments/decklists:recheckActive` with
`{"lifecycle":"upcoming","cursor":null}` to recheck every active event. A field
of 2,048 took under a minute in a [local test](performance.md#card-catalog-and-decklist-review-on-2027-01-02).
New card data rechecks upcoming events and events in progress. A recheck
already running when an event finishes still completes, and after that the
event keeps its flags. Opening a list always checks it live.

Compare the declared card and the starting deck against the current Oracle text.
The checker displays the restriction when available. It does **not**
evaluate it, even for an apparently valid deck. For example, Keruga with
60 Islands and Keruga with 60 Islands plus Lightning Bolt both need review
in Modern. The Bolt violates Keruga's restriction in the starting deck.
It can remain in the sideboard. See
[Wizards' Companion rules](https://magic.wizards.com/en/news/feature/ikoria-lair-behemoths-mechanics-2020-04-02)
and [release notes](https://magic.wizards.com/en/news/feature/ikoria-lair-behemoths-and-commander-2020-edition-release-notes-2020-04-10).
A registration records one declaration. It cannot establish the player's
choice or the contents of a sideboarded starting deck for a later game.

- A declaration keeps an otherwise legal list **unverified**. Missing
  or inconsistent keyword data also leaves the ability itself for staff.
  A current catalog that explicitly excludes the Companion keyword flags
  the declaration as illegal. Delayed data follows the normal fallback.
- Independent violations still take precedence. Limited retains the
  40-card minimum and manual pool review. A declared copy belongs to the
  pool and does not introduce Constructed copy or sideboard caps.
- Staff can correct a declaration with a reason. The private original
  retains the player's declaration. There is no review sign-off state.
  A valid declaration stays in the queue while the entry is active.
  Recheck after edits, corrections or format changes.

## Shared lists

The event page and Player View use the [publication policy](../CONTEXT.md#participation)
for directory, search and direct links. Sharing starts at completion by
default. An organizer can choose start instead, or keep lists private.
A link opens the entry's current eligible list within that event. It stays
the same across consecutive eligible saves and grants no access itself.
An ineligible save revokes the link. A later eligible save gets a new link.

The submission transaction resolves names on both boards, including for
Draft and Sealed. Only a list with every name recognized and a saved
verdict of legal or unverified can appear. A list saved without a catalog
stays out until a new submission or correction resolves the names.
For eligible revisions the sideboard marks one declared copy under
the saved catalog name. A pending restriction review alone does not
block sharing. Unknown names anywhere, including the declared row, do.
A later catalog or policy change only affects the live review. It cannot
publish or withdraw an existing revision.

Confirmed entrants remain listed after a drop or elimination. Disqualified
entrants, missing lists and paper or guest exceptions are excluded. Search
uses the same redacted name as the directory. Readers see catalog spellings
and quantities, with aliases combined within each board. The deck title,
paste, verdict, player original and correction reason stay private.

### Opponent access on Match

Choose sharing at tournament start to offer **View opponent’s decklist**
on web and native. This works for either audience and for private events.
A confirmed player already qualifies for both audiences. No invite is
needed, and an invite or staff role alone cannot open the match reader.
The viewer need not have submitted a list. Completion-only sharing, private
lists and disabled collection never offer this action.

The directory can open during a pairing hold. Match waits for release and
requires two distinct, active, confirmed players at the same unreported
table in the live round. Each read checks the signed-in player's current
assignment. A result, drop, elimination, disqualification, loss of
confirmation, cancellation or rewind that removes the pairing ends this
access. The directory can still show an eligible list after a result or drop.

The in-app link binds the match and both seats to one continuous period of
list eligibility. It cannot select another player or follow a replacement
pairing, even at the same table in the same round number. An eligible
correction updates the open list. An ineligible correction retires the link,
even if a later correction restores eligibility. Both readers show the same
published cards and mark one declared Companion under its saved catalog
spelling, included in the sideboard count. Clearing the declaration leaves
that card in the sideboard unless staff also remove it. A later catalog
refresh changes live review only. The opponent reader offers no directory
search or share URL. On web, you can also open the reader inside **Report
result**. Press Escape once to return to the score. Closing the score form
discards the unsent score. See the [browser rehearsal](pilot-player-decks.md)
for a repeatable check. Disconnecting closes the opponent reader without
clearing a pending score for that pairing.

## Coverage

[Constructed formats](../packages/shared/src/decklist-coverage.ts) use
Scryfall's tabletop legality values for Standard, Modern, Pioneer, Legacy,
Vintage and Premodern. Check at least 60 maindeck cards, at most 15 sideboard
cards, and normally four copies per identity across both boards. A
[restricted card](https://magic.wizards.com/en/banned-restricted-list)
allows one copy across both boards. The importer recognizes basic lands,
unlimited-copy text, Seven Dwarves and Nazgûl. Unrecognized copy-limit text
goes to review.

The catalog uses paper identities, canonical English names, front faces,
alternate English printed names and unambiguous accent-free aliases. Meld
results cannot be registered separately. Set and collector details do not
affect counts. Unknown names go to review. A separate confirmed violation
still takes precedence.

Draft and Sealed use a 40-card minimum. A global catalog cannot prove which
cards a player opened or drafted. Staff check the pool. Constructed sideboard
and copy limits do not apply.

## Refresh and fallback

A [Convex cron](../packages/backend/convex/crons.ts) runs every Thursday
at 12:17 UTC on each deployed backend. The [refresh action](../packages/backend/convex/catalogRefresh.ts)
checks [Default Cards metadata](https://api.scryfall.com/bulk-data/default-cards)
and skips unchanged releases once the preview exists. It streams the
dated JSONL gzip, checks its size and gzip integrity, and builds a compact [name index](../packages/backend/convex/model/scryfall.ts).
The index keeps card names, aliases, eligibility codes, copy limits,
Companion keyword flags and the restriction line when available. A new
export is needed for the extra fields. A refresh that skips an unchanged
export leaves existing declarations under manual review. The audit version includes the source timestamp and a SHA-256
prefix of the archive. A separate `contentHash` is the SHA-256 of the sorted
JSON gameplay rows, including aliases. Prices, export order and timestamps
cannot invalidate it. Gzip is deterministic for a fixed compressor, but
different Node builds can encode identical rows differently. Clients
verify the uncompressed JSON.

The server keeps one row per name or alias in `cardEntries`, so a check reads
only the cards in the list. A whole catalog is too large for one transaction.
The importer writes a new generation of rows in paced batches of 2,000, and
[publication](../packages/backend/convex/cardCatalog.ts) then switches the
release to it along with a separate gzip preview. That switch is atomic, so
no check mixes two releases and a failed import changes nothing. Replaced
rows are deleted afterwards. Rows from an abandoned import are never read, and
go no later than the next release with new content. Price-only updates advance source
metadata without rewriting either index.
The preview is bounded to 1,000,000 compressed bytes and 4 MiB decoded.
Publication rejects incomplete results and ignores out-of-order writes. Each format needs at least 1,000 legal
identities and at least 60% of the last count. A large legitimate contraction
may need a guard adjustment. Neither a client build nor a repository change
is part of routine refreshes.

- Before the first import, accept structurally valid lists that meet size
  requirements and queue them for review.
- A failed refresh leaves the last good catalog in place and marks it delayed.
  On a caught failure, the importer retries up to three times, waiting one,
  six and then 24 hours between attempts. A successful manual refresh
  makes pending retries skip the download. If an older export is imported
  after a newer one failed, it stays delayed until one at least as new as the
  failed export is in place. Until then, a refresh that finds only older
  exports fails with "Scryfall release moved backwards". The weekly schedule stays fixed.
  The app also treats a catalog as delayed
  nine days after Scryfall exported it, allowing two days beyond the weekly
  interval for publication and scheduling lag. There is no submission expiry.
- While delayed, known legal lists still pass. Card-based violations become
  warnings and go to staff. Deck size, input bounds, registration, deadlines
  and revision checks remain in effect.
- Scryfall can lag an official change. If staff know an apparently current
  feed is wrong, they can disable enforcement before play to collect flagged
  lists while the feed catches up.

### Manual refresh

After a ban, rotation, set release or database reset, run these commands
from the repository root for the configured Convex deployment (normally
personal development). The refresh runs immediately and leaves Thursday's
schedule unchanged.

```sh
pnpm cards:refresh
pnpm cards:status
```

The first refresh also builds a missing preview on an existing release,
even at the same source timestamp. No database reset is required.
The refresh prints the active version. Status includes the source URL,
export time, version, gameplay hash and any failure flag. If the version
stays the same, Scryfall has no newer export. [Bulk files](https://scryfall.com/docs/api/bulk-data) can lag
an announcement. Confirm the affected card in the free preview and retry
after the next export if necessary. The Convex dashboard lists the schedule
under Cron Jobs and failures in function logs.

## Client contract

The signed-out checker and both editors subscribe to `cardCatalog.latest`
for public metadata. On a cache miss they request `cardCatalog.preview`
once with the expected hash. The query reads only the compressed document
and returns null if publication overtook the request. Concurrent readers
share the download and decoded map in each app instance.

Decoding must never freeze the screen. Browsers hash the file off the main
thread, and the app hashes it in native code. Inflating and parsing run in
slices of a few milliseconds. To allow that, `previewJson` puts a newline
between rows.

Only public gzip bytes persist in IndexedDB or Expo's cache directory.
The [client](../packages/tournament-core/src/card-preview.ts) verifies
the decoded SHA-256 before use. Stale or corrupt bytes cause a new read.
Blocked or unavailable storage falls back to memory. An open editor retries
a failed download after waits of two, ten and then 30 seconds. Closing the
editor or changing the hash cancels pending retries. Freshness and failure
state always come from live metadata. Draft checks run locally, and the web
editor suggests card names from the same download. Until it arrives, the
editor accepts names as typed. No client contacts Scryfall. Keep the
free preview available before registration and sign-in, with the
[Scryfall attribution](https://scryfall.com/docs/api) and
[fan content notice](https://company.wizards.com/en/legal/fancontentpolicy).

Player and staff views keep stable query arguments between catalog freshness
boundaries. Convex rechecks when the saved list, policy, format or release
changes. The local clock closes the displayed submission window at the
deadline without rereading card data. Every write still checks the
transaction clock, current policy, revision and the cards submitted.

A release's export time (`updatedAt`) or its nine-day limit can fall
between minute ticks. A release published well after its export needs no
special timing on arrival, but still does at nine days. Use `useDeckClock`
for anything judged against the catalog, including the `now` passed to
`useMyDecklist` and `useStaffDecklist`. It reads the shared
`cardCatalog.latest` subscription, or an `updatedAt` the view already has,
and sets one timer in the minute that contains the boundary. It never runs
ahead of the device clock. Keep `useClientClock` for screens that show no
legality verdict. The player controller is one: it reads
`getMyDecklistStatus`, which returns card counts without cards or a verdict.

Use `getMyDecklist` for policy, catalog version, revision and current
`check`. The stored `decklist.verdict` belongs to the accepted revision.
Use `savePlayerDecklist` with the revision on which editing began.
A confirmed violation under enforcement returns `DECKLIST_REFUSED` with
status, attempted revision, format, policy, data version and rule codes.
The error contains no card names or pasted text. Preserve drafts across
failures and clear paste provenance when either board or the declaration changes.

Exercise both editors through a policy change, a catalog change or outage,
a staff correction, a deadline and a rejected retry. Verify a successful
retry replaces the warning and account changes never carry drafts across
registrations.
