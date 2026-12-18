# QR entry and native payment follow-ups

[PR #51](https://github.com/jayXYZ/tournament-os/pull/51) merged at
`66d4cd72`. The [original plan](https://github.com/jayXYZ/tournament-os/blob/0d7e775b3c06445a068f9fd9ae995383b04317a5/docs/plans/qr-join.md)
used PR numbers for stages within that work. Older comments and verification
records use these labels.

| Stage | Merged behavior                                                                                                                                                                                 |
| ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PR 0  | [Random event codes](../../packages/backend/convex/model/publicCodes.ts) identify events. Private events use a separate Invite Link for admission.                                              |
| PR 1  | Organizers can [show, download and print a Join QR](../../apps/web/src/components/organizer-workspace/tournament-manager/join-qr-dialog.tsx).                                                   |
| PR 2a | The [native join screen](../../apps/native/src/components/join-event-view.tsx) handles free entry and approval requests. Payment opens the web event page when `EXPO_PUBLIC_WEB_ORIGIN` is set. |
| PR 2b | The [scanner](../../apps/native/src/app/%28tabs%29/%28home%29/scan.tsx) accepts a scanned or typed code. It never opens an arbitrary scanned URL.                                               |
| PR 3  | Both clients use the [shared registration decision](../../packages/tournament-core/src/join-action.ts).                                                                                         |

The [glossary](../../CONTEXT.md) defines Public Code, Invite Link and Join QR.
See the [roadmap](../../TODO.md#8-event-day-outputs-and-client-parity) for
merge status. The proposals below still need implementation and verification.

## Claim and private entry checks

On both clients, check that a signed-in player with an unmerged confirmed
Guest seat can use **Claim your seat** when registration is full, closed
or requires a badge. The existing seat should appear without checkout.
For a private event, open the public code as staff with no entry. Expect
**Invite required**. Follow a live Invite Link to see the usual registration
options. Rotate the link and check that the old code no longer grants entry.

## Open in the app

Stage PR 2c adds **Open in the app** below the event title at widths
under 768 px. Follow `/join/<code>` and check that only a tap opens
`paperpairings://join/<code>`. The link uses the normalized Public Code
or Invite Link code that opened the event. A revoked invite loses the
button even if the viewer still has access.

The join redirect marks the browser history entry. Decklist selection
preserves it. A copied event URL or a fresh navigation after sign-in can
lack that marker and still works on the web. The existing `?invite`
parameter carries the grant through sign-in and registration. Keep the
browser open to register without the app.

## Native payment return

Stage PR 4 has an isolated, disabled-by-default implementation. See
[configuration and behavior](../payments.md#native-tournament-checkout)
and [physical verification](../pilot-device-checks.md#native-tournament-checkout).
Keep the current web handoff available. The release criteria remain open.

- Verify browser behavior and wallet availability in test mode. Let
  `createEntryCheckout` accept an optional `returnTo: 'app'` and build both
  redirect URLs from the configured origin. Never accept a caller-supplied
  redirect URL. Keep badge Checkout and default web URLs unchanged.
- Offer **Return to the app** on the web payment page for both outcomes.
  Link to `paperpairings://tournaments/<code>/payment` with a cancellation
  hint when appropriate. The button must work without an automatic redirect.
- Share payment status handling across clients. Treat redirect and browser
  dismissal as hints. The server order determines whether payment succeeded.
  If still awaiting payment after cancellation or dismissal, offer retry
  and a way back to the event. Handle a late webhook without another charge.
- Test success, cancellation via Stripe, manual dismissal, delayed webhooks,
  duplicate returns and retry on physical iOS and Android devices. Check
  Android Back after a Custom Tab and race foregrounding against a deep
  link. Open one payment screen and clear listeners on exit.
- Cover URL construction, session creation and status handling in tests.
  Update the payments guide when this ships.

## Universal links

Stage PR 5 needs the custom domain, Apple Team ID and Android signing
certificate. Serve the Apple and Android association files under
`/.well-known/` as JSON without redirects. Configure associated domains
and verified Android intent filters for `/join/*` only. Organizer links to
`/tournaments/*` must still open on the web.

Before printing permanent posters, use the canonical domain instead of a
preview origin. Test existing codes with and without the app installed,
including rotated or disabled invites, changed visibility, sign-in and
manual code entry. Complete the [physical camera checks](../pilot-device-checks.md#camera-if-using-qr-entry)
and record the build and results in [delivery status](../delivery-status.md).
