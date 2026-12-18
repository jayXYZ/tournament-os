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
policy or the active catalog recheck saved boards on read. The saved
verdict still describes the list when it was accepted.

## Check a table on the web

An active Owner, Admin or Staff member can open **Pairings** in the event
workspace. Find the table or a player's name in the live published round.
Open the table menu and choose **Check decklists**. Only unfinished matches
with two players have this action. Keep this screen facing staff.

The check and time form use the names on the pairing, even after a profile
rename. Match the short registration tag to the entry in **Registrations**
when names are similar or have changed. Check the maindeck and sideboard
counts against the physical cards. A staff correction
replaces the displayed boards and shows its revision. For a paper exception,
retrieve the paper list. A guest exception or a missing submission supplies
no digital list. Use the roster review for corrections and exceptions.

Choose **Add time extension** or **Edit time extension** without closing
the check. Enter the total extra minutes for the match. Staff can also
remove an extension. The [match clock rules](../CONTEXT.md)
and audit trail apply even when a list is missing. Players see the adjusted
clock. Neither the check nor its time grant publishes any cards or notes.

If a list or exception changes, review the updated entries before reopening
the time form. A changed pairing or lost connection requires a fresh check
from Pairings. Verify the two registrations again even if the table number
is unchanged. Losing event access removes the staff view.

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
A later catalog or policy change only affects the live review. It cannot
publish or withdraw an existing revision.

Confirmed entrants remain listed after a drop or elimination. Disqualified
entrants, missing lists and paper or guest exceptions are excluded. Search
uses the same redacted name as the directory. Readers see catalog spellings
and quantities, with aliases combined within each board. The deck title,
paste, verdict, player original and correction reason stay private.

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
at 12:00 UTC on each deployed backend. The [refresh action](../packages/backend/convex/catalogRefresh.ts)
checks [Default Cards metadata](https://api.scryfall.com/bulk-data/default-cards)
and skips unchanged releases once the preview exists. It streams the
dated JSONL gzip, checks its size and gzip integrity, and builds a compact [name index](../packages/backend/convex/model/scryfall.ts).
Only card names, aliases, eligibility codes, copy limits and release metadata
are stored. The audit version includes the source timestamp and a SHA-256
prefix of the archive. A separate `contentHash` is the SHA-256 of the sorted
JSON gameplay rows, including aliases. Prices, export order and timestamps
cannot invalidate it. Gzip is deterministic for a fixed compressor, but
different Node builds can encode identical rows differently. Clients
verify the uncompressed JSON.

[Publication](../packages/backend/convex/cardCatalog.ts) replaces the
release, changed name buckets and a separate gzip preview atomically.
Price-only updates advance source metadata without rewriting either index.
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
  makes pending retries skip the download. The weekly schedule stays fixed.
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

Only public gzip bytes persist in IndexedDB or Expo's cache directory.
The [client](../packages/tournament-core/src/card-preview.ts) verifies
the decoded SHA-256 before use. Stale or corrupt bytes cause a new read.
Blocked or unavailable storage falls back to memory. An open editor retries
a failed download after waits of two, ten and then 30 seconds. Closing the
editor or changing the hash cancels pending retries. Freshness and failure
state always come from live metadata. Draft checks run locally. Neither
the preview nor submission sends a list to Scryfall. The separate single-name autocomplete is advisory. Keep the
free preview available before registration and sign-in, with the
[Scryfall attribution](https://scryfall.com/docs/api) and
[fan content notice](https://company.wizards.com/en/legal/fancontentpolicy).

Player and staff views keep stable query arguments between catalog freshness
boundaries. Convex rechecks when the saved list, policy, format or release
changes. The local clock closes the displayed submission window at the
deadline without rereading card buckets. Every write still checks the
transaction clock, current policy, revision and relevant buckets.

Use `getMyDecklist` for policy, catalog version, revision and current
`check`. The stored `decklist.verdict` belongs to the accepted revision.
Use `savePlayerDecklist` with the revision on which editing began.
A confirmed violation under enforcement returns `DECKLIST_REFUSED` with
status, attempted revision, format, policy, data version and rule codes.
The error contains no card names or pasted text. Preserve drafts across
failures and clear paste provenance when either board changes.

Exercise both editors through a policy change, a catalog change or outage,
a staff correction, a deadline and a rejected retry. Verify a successful
retry replaces the warning and account changes never carry drafts across
registrations.
