# F6 · Clarify draws, reported results and staff invitations

**Draft for review · Milestone 1 · Audit workflow 13 and scoring policy**

For Swiss matches, make the most likely draw easy to report and show the
exact score before saving it. The three numbers mean each side's game wins
followed by games drawn. Apply the same flow to web players, native players
and staff entering a new result.

## When the score is 0–0

1. Default the action to **Submit intentional draw (0–0–3)**. Tapping or
   holding it opens a confirmation. Ask “Did you agree to draw without
   playing any games?” Show that the match counts as a draw and the three
   drawn games affect tiebreakers. Only confirmation submits 0–0–3.
2. Choosing **No, we played** sends nothing. Reveal the editable **Games
   drawn** control, starting at one. Keep the score editable. Dismissing
   a dialog never submits. Provide an accessible way to return to the
   intentional draw option.
3. For **0–0–1**, ask “Did game one go to time and end in a draw?” Confirm
   only after the players have finished the end-of-match procedure. Let
   them return to editing if that is wrong. For multiple drawn games, show
   the actual count and confirm the score without inferring intent.
4. **Never accept 0–0–0.** Enforce this for played results on the server
   as well as in every editor, including a request that omits drawn games.
   No result yet is a separate state.

## When the score is 1–1

In a best-of-three Swiss match, suggest **1–1–1** when the players reach
one win each and have not set a draw count. Show the suggested count and
ask whether a game ended in a draw. Let them edit it before saving.

Choosing zero requires explicit confirmation that the players split two
games and no game ended in a draw. For example, time was called during
game two, the player who lost game one won game two in extra turns, and
game three never started. **1–1–0 is valid** in that case. If game three
instead remained unfinished after extra turns, record **1–1–1**.

Under [Magic Tournament Rules §§2.1, 2.4 and 2.5](https://media.wizards.com/ContentResources/WPN/MTG_MTR_2026_Feb27_EN.pdf#page=11),
players finish the game in progress under the end-of-match procedure
and do not start another after time. An unfinished game at the end of
extra turns is drawn. Equal wins in Swiss give a drawn match. The 0–0–3
shortcut follows EventLink's convention for a no-game intentional draw.
The 1–1–1 suggestion is a UI default, never an automatic scoring rule.

## Editing and validation

- If a player passes through 1–1 while entering 2–1, discard the untouched
  suggestion. Preserve any manually entered draw count when wins change.
  Keep the count editable within the [match structure limits](../../../packages/shared/src/match-structure.ts).
  Never derive a result from the clock.
- In other Swiss structures, preserve actual played counts and offer the
  same 0–0 flow. Do not suggest a third-game draw at 1–1 in best-of-five.
  Single elimination still requires a winner. Disable draw shortcuts there.
- Corrections open with saved counts intact. Never reinterpret a saved
  0–0–3 as proof that no games were played. Keep the ordinary drawn-match
  result and revision path. Preserve [scoring](../../../CONTEXT.md#scoring-and-tiebreakers),
  the correction window and all automatic or awarded outcomes.
- Clear pending confirmations when the match or score changes. Provide an
  accessible alternative to holding a button. Update shared validation,
  fixtures and the glossary alongside the clients.

## Organizer copy

Use **Player-reported results** on Overview. Show the reporter, explain
that reports count immediately and offer correction while the round is
open. Remove obsolete opponent-confirmation wording and component names.

When an [Owner or Admin](F7-permissions.md) invites someone as Admin or
Staff, show **Invitation pending**
and explain that the person must sign in with the invited address. Do not
claim email delivery. [F15](../../../TODO.md#milestone-3--publication-and-communications)
owns future email delivery.

## Acceptance tests

- [ ] Confirm, decline and dismiss the intentional draw prompt on all three
      entry surfaces. Declining exposes the draw count, 0–0–1 requires its
      own confirmation and no cancellation writes a result.
- [ ] Reject 0–0–0, including omitted draws, in player and organizer writes.
      A prior 2–0 win followed by 0–0–3 gives 9 game points out of 15 (60%).
      With 0–0–1 instead, it gives 7 out of 9 (77.78%). Both add one match point.
- [ ] Check the 1–1–1 suggestion, an explicit 1–1–0, multiple played draws,
      entering 2–1 via 1–1, and a correction to a saved 1–1–0. Verify
      best-of-one, best-of-five and elimination restrictions.
- [ ] Exercise simultaneous reports, retry, native tab switching, history,
      audit and Overview counts. Check pending, revoked and accepted staff
      invitations without sending email.
