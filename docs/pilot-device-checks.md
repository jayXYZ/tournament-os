# Pilot checks on physical devices

Use an unlisted test event with a player account and a separate organizer
account. Keep the phone and web app on the same deployment. Record the
date, device, OS, app build, deployed revision and outcome in
[delivery status](delivery-status.md#recording-the-next-verification).
Leave any untested combinations open.

## Player workflow

Repeat on an iPhone and Android phone. Start at normal text size, then
increase text size and use VoiceOver or TalkBack. For the web comparison,
see the [player decklist rehearsal](pilot-player-decks.md).

- [ ] Open a Standard event collecting decklists. Enter 60 Forests and one
      sideboard Island. Check that each name and quantity has a spoken
      label identifying the board and row. Remove and re-add the Island.
      Check that focus stays in the editor and the keyboard dismisses on
      drag and on tab change.
- [ ] With the draft open, change the system text size, then restore it.
      Check that the app stays on Deck with both boards intact and the tab
      labels readable. Record any unexpected restart or sign-in error.
- [ ] Switch to Standings and back. Confirm both boards survive. Submit,
      briefly disconnect, reconnect and compare with web. Remove the Island,
      resubmit and check the saved boards on both screens.
- [ ] Have the organizer publish pairings with a time extension. Check the
      opponent, table and clock. Enter a partial result, switch tabs and
      return. Open and cancel a draw confirmation. Check the announcement
      and where focus returns.
- [ ] In an event sharing lists from start, pair two players with eligible
      submissions. During a hold, check that only the directory offers
      lists. Release the round, enter a partial score and open **View
      opponent’s decklist** on Match. Compare both boards with web after
      a staff correction. Check that the reason stays private and the
      score survives closing the reader. Reopen it and rewind the unscored
      round. Confirm it closes and stays closed after new pairings.
- [ ] With the next pairings held, open the drop confirmation in History.
      Check that the warning explains the concession without naming an
      opponent. Cancel and verify the player remains active.
- [ ] Check scrolling to the last action, touch targets, keyboard clearance
      and safe areas around the camera cutout and home indicator. Turn the
      phone sideways and back. The app requests portrait orientation.

## Organizer confirmation and venue time

- [ ] Click once or tap Enter or Space to review advancement and timer reset.
      Check the action, event and round, then cancel and check focus returns.
      Repeat with voice control and a screen reader. Change the target from a
      second session and confirm that the old dialog closes without acting.
- [ ] In Registrations, open **Drop player**. From a second test session,
      start play, replace a held pairing or make the player ineligible.
      Check each change closes the original dialog without submitting it.
      Restore eligibility and verify the dialog stays closed. Reopen it
      and check the player, cancellation or refund, and concession warning
      before confirming. Repeat with a private ruling draft open and check
      that the draft and fixed table request survive the pairing change.
- [ ] Finish a hold and release outside the button. Once the next action
      is ready, activate it once with a screen reader. Check that the first
      activation opens its confirmation without executing the action.
- [ ] Schedule a tournament from another time zone. Select the venue zone
      and enter the advertised wall time. Verify the organizer view, public
      listing, printed poster and native join screen agree. Check dates on
      both sides of a daylight saving change. For a start across midnight,
      filter the listing by the date shown under “Your time” and confirm the
      venue date is still visible. The editor rejects skipped
      and repeated times. Changing the zone preserves the start wall time
      and leaves untouched deadlines at their existing instants.
- [ ] On physical iOS and Android phones set to a different time zone, compare
      the printed poster's address and time with Join, Your tournaments and
      the Deck deadline. Scan the printed code. Record both builds and the
      configured origin.
- [ ] Reuse that venue on a convention. Check admission and sale windows and
      the refund cutoff on mobile web across a clock change. Override a
      child's venue and confirm its own city, time and address before and
      after changing the parent. Combine city, format and date while paging.

## Camera, if using QR entry

- [ ] Deny camera access, enter a code by hand, then grant access.
      After a permanent refusal, enable access in Settings and return to
      the scanner without relaunching the app.
- [ ] Verify `VITE_WEB_APP_ORIGIN` points to the stable HTTPS site for this
      database in the preview and release builds.
- [ ] Print a Join QR from a preview. Check the canonical HTTPS URL and
      scan it on iOS and Android after the preview expires. Keep it in frame and verify only one screen opens.
      Go back, move the code out of frame and scan again. Check haptics,
      torch and camera shutdown when leaving the scanner.
- [ ] Scan an unrelated QR code. Confirm the app refuses it and stays ready
      to scan a valid code.

## Native tournament Checkout

This rehearsal needs separate authorization. Follow the
[sandbox setup](payments.md#native-tournament-checkout) on both a physical
iPhone and Android phone. Use synthetic players and an unlisted paid
sandbox fixture. Events marked as test events cannot charge. Record the
sandbox name, deployed revisions, browser versions, wallet availability,
build identifiers and outcomes. Omit secrets and checkout URLs.

- [ ] Start with both switches off. Verify web handoff and default web
      entry and badge returns. Enable only in isolation. Check direct,
      private and post-approval entry. Verify a claimed seat needs no payment.
- [ ] File required answers once. Confirm they stay out of links and
      retries. Check an active waitlist offer, its deadline and a stale
      retry after withdrawal. Verify that any convention conflict warning
      appears without naming the other event or blocking payment.
- [ ] Go offline during the account check. Reconnect under another player
      and verify no stale order, queued payment or browser launch. Return
      under the original player and check the total and refund warning.
- [ ] Complete hosted card Checkout and check Apple Pay on iOS and Google
      Pay on Android with eligible sandbox wallets. Record availability
      and actual outcomes independently. Missing or untested wallet paths
      remain open.
- [ ] Check **Return to the app** after payment and Stripe cancellation
      while signed out on the web. Verify both URLs omit invite, account,
      order and Stripe identifiers. Repeat after terminating the app.
- [ ] Close Safari manually. Use Android Back from a Custom Tab. Race the
      return against foregrounding in both orders. Repeat taps, replay an
      old return during a retry and after Back, and switch accounts and
      events. Check one screen, one active attempt and no unexpected reopen.
      After a scanned or typed join, check that Back reaches the event
      and then home without turning the camera on again.
      In Android split-screen, close the Custom Tab without backgrounding
      the app. Tap **Check payment status** and confirm no new checkout.
- [ ] On Android, switch to a password manager or a sandbox bank app
      during 3D Secure authentication. Check whether the Custom Tab
      survives, whether authentication can finish and whether the app
      recovers the current order without starting another payment.
      Resolve any lost authentication flow before enabling checkout.
- [ ] Delay the webhook and disconnect. Confirm no premature success,
      retry while a payment is processing and check only one charge.
      Restore delivery and check the live seat update. Repeat with a
      genuinely abandoned order and verify explicit retry works. Verify
      failed seating and cancellation past the deadline separately.

## Physical printing

- [ ] Use the system print dialog on Letter and A4. Print pairings by
      surname and table, result slips and completed standings. Check page
      breaks, repeated headers, margins, contrast and legibility.
- [ ] For 17 players, expect 17 names, eight tables, one bye and eight
      slips. Check the posted held Top 8 against what players see after
      publication. Mark superseded copies so they cannot be posted.

## Fixed accessible tables

See the [local rehearsal and results](pilot-hall-rehearsal.md) for staff
recovery, player visibility and print comparisons.

In **Registrations**, open the confirmed player's **Manage** menu and
choose **Set fixed table**. Confirm the actual table and route with the
player privately. Enter a whole number from 1 to 9999. The number can
exceed the remaining match count after a cut. Use **Edit fixed table**
to change it or **Clear request** to stop reserving it. Clearing a request
leaves a valid current assignment in place. Changes after release take
effect on the next draw. Any score or award, including a drop concession
or DQ loss, locks that table even during a hold. If a request would move it, arrange another
suitable table or set the request after release for the next round.

Only the number is saved. Leave out personal details and reasons. The
number stays on the staff roster until cleared. Staff can still clear
requests for inactive players or after completion or cancellation. This
leaves historical tables intact.

A refused draw stays visible while you navigate to Registrations. Search
by name or #tag. A changed or cleared request applies until staff update
it again. For a one-match change, restore the original request after
release. The reminder lists affected #tags in this open workspace only.
It disappears on dismissal, reload or leaving the event. Confirm any
outstanding changes with the next scorekeeper before handing over.

- [ ] Use separate staff and player accounts. Give two players on different
      held tables the same number. Check the refusal, find the players by
      name or #tag in Registrations and choose distinct accessible tables.
      For opponents needing different tables, agree on one suitable table
      with both players and update their requests before retrying the draw
      or edit. Review the requests again before the next round.
- [ ] Print held and released lists in both orders and cut the slips. After
      moving a held table, replace every superseded copy. Compare the new
      assignment and opponent with the actual table sign, player web view,
      iPhone and Android. Check the spoken announcements. No sheet, slip,
      public page or player screen should label the accommodation.
- [ ] Break and remake a Swiss pairing, rewind an untouched round and
      progress through a cut. Verify the same number for each contested
      match. A bye or walkover has no table or slip. Check that the
      accessible route remains open as other tables are removed.

## Shared halls and table changes

The [loopback rehearsal](pilot-hall-rehearsal.md) covers moves, swaps,
replacement sheets and advancement by bracket seat.

1. Agree on separate ranges with other scorekeepers. In **Settings** under
   **Pairing publication**, save the **Starting table** before drawing.
   Numbers run from 1 to 9999. The app checks occupancy within this round.
   For automatic convention events it also checks other
   [convention events](convention-schedules.md#number-tables-across-events).
   Verify signs, fixed requests and meeting seats against the hall
   plan. Leave room for manual Swiss pairings beyond the initial draw.
   **Copy event** carries the starting number into the new draft. Recheck
   the hall plan and add any fixed requests to the new registrations.
2. Turn off **Publish pairings automatically** before generating a round
   you want to edit. Confirm the starting table in the draw review. Saving
   a different start affects future draws, including a redraw after rewind.
3. In **Pairings**, select **Change table**. Enter the current and
   destination numbers. Check both player names at each occupied number.
   Choose **Move match** for a free number or **Swap tables** for an
   occupied one. Neither action changes opponents. For a fixed table,
   first [review the request](#fixed-accessible-tables) privately.
4. Replace old lists and slips before publishing. Confirm the final
   assignment in Player View. Published tables stay locked even when
   reopened. If a released draw needs replacement, follow the Rewind
   rules, tell players to wait and check the new pairings after release.
   Never erase a score to move a match.

- [ ] Start at 101. Move a held match and swap two others. Check that a
      second staff screen with an old print preview, score entry or release
      confirmation requires review. Print both lists and slips again.
- [ ] During the hold, verify that neither player sees a table or opponent.
      Release and compare the new assignments on web, iPhone and Android
      with the paper. Check the single live announcement and any opted-in
      pairing alert. Reconnect and check that the alert stays dismissed.
- [ ] Try a bye, walkover, fixed table, entered score and awarded result.
      Confirm none moves. Swap two held bracket matches, advance the
      winners and check the next opponents by bracket seat.
