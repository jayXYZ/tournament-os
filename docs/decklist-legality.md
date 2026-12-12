# Standard decklist checks

The server checks the canonical boards in the same transaction as the
revision and deadline. Only a legal player submission passes enforcement.
With enforcement off, both illegal and unverified lists go to staff for
manual review while collection is enabled and the entry is active. Staff may
record a correction with a reason even if the new list needs review. Missing
lists and exceptions stay separate. A known violation takes precedence over
an unresolved card, with both issues shown.

## Data release for December 12, 2026

The [release manifest](../packages/shared/src/standard-manifest.json) and
[name index](../packages/shared/src/standard-snapshot.json)
pin the source URL, SHA-256, retrieval date, availability window and rules
date. The input is the December 12 [Scryfall Default Cards bulk export](https://api.scryfall.com/bulk-data/default-cards).
Unlike the single representative printing per identity in Oracle Cards,
Default Cards provides alternate English printed names. The
[bulk files](https://scryfall.com/docs/api/bulk-data) update daily and can
lag changes by 12–24 hours. [Card objects](https://scryfall.com/docs/api/cards)
supply Oracle IDs, names, layouts, paper availability and Standard legality.

The [Scryfall use guidelines](https://scryfall.com/docs/api) permit free
Magic software with added value. Keep the local Standard checker available
without payment or sign-in on the web decklist page, including before event
registration. Keep the [fan content notice](https://company.wizards.com/en/legal/fancontentpolicy)
and avoid implying endorsement. No prices, art or card text are distributed.
The import and legality paths make no requests to Scryfall. The separate
single-name autocomplete is advisory.

- [November 6 Comprehensive Rules](https://media.wizards.com/2026/downloads/MagicCompRules%2020261106.txt),
  100.2a, 100.4a, 101.1 and 201.3, and the
  [Standard format](https://magic.wizards.com/en/formats/standard) govern
  the 60-card minimum, 15-card sideboard maximum, four combined copies,
  basic lands, card text exceptions and interchangeable names.
- The [November 30 effective update](https://magic.wizards.com/en/news/announcements/banned-and-restricted-november-30-2026)
  and [Standard ban list](https://magic.wizards.com/en/banned-restricted-list)
  were checked against the 13 tabletop bans. Use the Oracle spelling
  of Proft’s Eidetic Memory. The Arena-only restriction on Leyline of
  Resonance does not apply.
- The index includes 5,459 eligible paper identities and 13 bans. Exclude
  meld results as standalone cards. Match canonical English names, front
  faces and alternate English names in the export. Include unambiguous
  accent-free aliases for Standard identities. Set suffixes identify
  printings and do not affect copy counts. Other spellings, translations,
  unavailable data and unsupported formats cannot earn a pass.
- The six eligible basic lands and five unlimited-copy exceptions are
  enumerated in the manifest and pinned by the [dated fixtures](../packages/shared/src/decklist.test.ts).
  Review new layouts and card-specific limits before each release.

## Refresh and fallback

Refresh at least weekly and before a set, rotation or ban change. Check
the release calendar for preview cards that become eligible mid-window. Shorten
the window if a rules change takes effect sooner. This snapshot expires
December 19 at 10:06 UTC. Round release boundaries inward to whole minutes to match the client clocks. If current data is unavailable, keep
enforcement on to block unverified lists or explicitly switch it off for
manual review. Never extend expiry on an old file.

1. Download the dated JSONL gzip from the bulk metadata. Check hash,
   published rules, bans, exceptions and paper coverage. Update the pins
   in [the generator](../scripts/standard-snapshot.mjs) and dated tests,
   including the version for any rule change.
2. Run `node scripts/standard-snapshot.mjs path/to/archive.jsonl.gz` from the
   root, review the generated changes and run `pnpm check`. Commit the
   manifest and derived index with the generator and fixtures. Keep the archive out of Git.
   Review any removed parser exceptions against earlier exports. Resubmissions
   reparse saved source text, including when a player only renames a deck.
3. Release the server and clients together. Reads re-evaluate current boards
   against the active rules, preserving the verdict at acceptance. No jobs
   write delayed results. Reset the pre-production database before the first
   release with the required tournament policy and verdict fields.

## Client contract

Use `getMyDecklist` for the current policy, data version, registration
revision and `check`. The stored `decklist.verdict` belongs to the submitted
revision. Use `savePlayerDecklist` with the revision on which editing began.
A successful save returns the list ID. A legality refusal carries
`DECKLIST_REFUSED`, status, attempted revision, format, policy, data version
and rule codes. No card names or pasted text enter that error. Other failures
retain their existing rate limit and user error paths. Keep the draft on
every failure and clear paste provenance when editing either board.

The native editor should use `normalizeBoard` on each board before calling
`nativeDecklistActions`. Show structural errors separately from the format
preview and keep invalid drafts editable. The server repeats normalization.

For F5, exercise the mounted native editor and web editor together against a
policy change, a snapshot change or expiry, a staff correction, a deadline
and a rejected retry. Confirm that both preserve drafts and base revisions,
that a successful retry replaces the warning, and that switching registration
or account never carries over a draft.
