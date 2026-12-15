# F4 · Paste decklists and enforce format legality

**Draft for review · Milestone 1 · Audit workflows 18–20**

A player wants to paste a list from a deck builder, correct a few lines and
submit before the deadline. Staff need to know which submissions require a
manual check. [Collection and correction](../../../packages/backend/convex/tournaments/decklists.ts)
already support deadlines, resubmissions, staff corrections and exceptions.

## Tournament setting

Add **Enforce format legality** (`enforceDecklistLegality`) beside
**Collect decklists**. Default it to **on** for new tournaments. Owner, Admin
and Staff can change it before play. Show players the selected format and policy
before they edit. Import works in all formats. Pilot automated checks with
Standard and expand with tested rule sets.

| Validation result | Enforcement on (default)                                           | Enforcement off                                                |
| ----------------- | ------------------------------------------------------------------ | -------------------------------------------------------------- |
| Legal             | Allow submission.                                                  | Allow submission.                                              |
| Illegal           | Block submission. Identify affected cards, board, counts and rule. | Show the issues and allow submission. Flag the list for staff. |
| Unable to verify  | Keep the draft and explain how to retry or contact staff.          | Allow submission with an explicit unverified status.           |

**Proposed handling of uncertainty** — Unknown cards, unavailable or stale
data and unsupported formats cannot earn a pass. Under enforcement, block
unverified submissions without labelling them illegal. Warn staff at setup
if the chosen format lacks coverage. They can explicitly switch enforcement
off for that tournament to collect lists for manual review. Never silently
disable enforcement.

Players can edit, paste and preview an incomplete or illegal draft in either
mode. The flag controls submission and resubmission. It does not require
every player to submit a list or change the start gate. Structural bounds,
deadlines, revision checks and guest or paper exceptions still apply.

## A. Import and preview

Add **Paste list** to the web player editor. Pasting creates a preview
without changing the draft or submitting it. Example input:

```text
Deck
4 Example Card (SET) 123
2x Another Card
1 Example Card

Sideboard
2 Side Card
```

- Accept one positive integer quantity and a name per line, optional `x`,
  optional trailing set and collector metadata, blank lines, and explicit
  Deck, Mainboard, Maindeck or Sideboard headings. Start in the main deck.
  Preserve punctuation and split-card names. Never guess that an unrecognized
  header starts a new board.
- Show board totals, parsed entries and line-numbered errors. The example
  previews seven main cards and two side cards. Merge case-insensitive
  duplicates within a board and preserve cards present on both boards.
  Flag malformed lines and ambiguous metadata for correction. Never silently
  discard a nonempty line.
- **Replace draft** requires a clean preview and confirmation for existing
  work. Cancel leaves the draft intact. Submit remains a separate action.
  Use a shared pure parser and the existing [server normalization and bounds](../../../packages/backend/convex/model/decklists.ts).
  Save original paste text only with its matching submission. Clear stale
  source text after manual board edits. Never log a pasted list.

## B. Check the submitted revision

Use a dated, versioned card snapshot. Evaluate Scryfall bulk data as the
first candidate since the web editor already uses Scryfall for suggestions.
Before adopting it, verify permitted use, coverage, update frequency and
fallback behavior. Record the source, retrieval date, effective rules date,
expiry policy and supported exceptions with each release of the data.
Do not send a player's full list to a third party or depend on live requests
from a save transaction.

For the pilot, evaluate Standard deck and sideboard sizes, combined copies
across boards, basic lands and card-specific exceptions, format eligibility
and bans. Resolve variants to the same card identity. Before enabling checks,
pin the relevant published rules and dated fixtures for each decision.
Autocomplete alone cannot establish eligibility.

## C. Enforce the current policy on save

Give immediate feedback in the web and [native](F5-native.md) editors.
Validate canonical boards on the server against the tournament's current
format, policy and card data before accepting a player submission. A caller
cannot turn enforcement off in the submission payload. If a save is blocked,
preserve the local draft and any last accepted revision. Show specific
fixes and keep staff corrections distinct from player submissions.

Record format, policy, data version and revision with the verdict. Log
policy changes with actor and time. Recheck existing lists after a policy,
format or data change. Flag affected lists for staff review without deleting
them. Each accepted player resubmission replaces the previous list in place.
The revision number guards against stale saves. Revalidate staff corrections
and preserve the player's original and the correction reason privately.

Keep the missing-list queue separate from submitted lists needing review.
All three [organization roles](F7-permissions.md) can inspect issues. Players see
only their own feedback. Public lists belong to F14.

## Acceptance tests

- [ ] Test line endings, whitespace, set suffixes, duplicate rows, malformed
      quantities, oversized input, split names and preview cancellation.
      Compare normalized output with direct structured entry.
- [ ] Use dated fixtures around each size limit, a combined-board copy
      violation, an allowed exception, a banned card, an unknown card and
      unsupported or expired data. Unknowns never earn a pass.
- [ ] The default blocks a banned card in pasted and hand-entered lists
      on web, native and direct requests. The same list can be submitted
      with warnings after Staff disables enforcement for that event alone.
- [ ] Exercise each table cell on first submission and resubmission. Race a
      policy change with a save. Preserve the draft and current submission
      on refusal. In both modes reject malformed, stale or late submissions
      and respect guest and paper exceptions.
- [ ] A staff correction preserves the original and reason. A subsequent
      player revision supersedes the verdict. Verify revocation and isolation
      between two players, including the same player in two events.
