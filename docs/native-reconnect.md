# Native player connectivity

Use Life Tracker while the phone reconnects. The totals and history stay on
the device, including after sign-out. Check with staff before acting on an
old table assignment. If a submission was interrupted, check the current
result, registration or saved version before trying again. A request might
have reached the server even when the phone lost its response.

## What stays available

| Surface                    | During a connection gap                                                                                                                                                                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cold start, Home and links | Show connection status instead of an empty roster or a missing event. The tab navigator stays mounted. Convex reconnects automatically. After eight seconds checking a session, offer a retry and instructions to reopen the app if account loading stalls.                                   |
| Open tournament            | A previously verified active player may see a **Last seen** round and table for an upcoming match. Hide the opponent, results, standings, history, shared lists, notification handoffs and tournament clock. A hold or Bye provides no table.                                                 |
| Report and drop            | Keep counts in memory for the same seat, pairing and match structure. Require a fresh match before reporting or dropping. Discard open confirmations. The live result confirms the score.                                                                                                     |
| Deck                       | An already open draft can use locally available card previews and the last known editing window. Hide saved versions, exceptions, deadline claims and submission controls. A known closed window stays closed. On return check the current revision, deadline and legality before submitting. |
| Join and payment           | Wait for current access, registration and order data. No offline registration, withdrawal, Claim or payment handoff. Checkout remains on the web.                                                                                                                                             |
| Settings                   | Hide account details, device records and notification controls. Keep mounted notification drafts for the same account or event registration. Device permissions remain in system settings.                                                                                                    |

Only the existing active subscriptions and mounted editors supply private
data. There is no private disk snapshot or new queue. Leaving an editor,
losing registration or changing accounts or sessions can discard work.
A sign-out or session mismatch clears access to the prior viewer's reads.
A server-side revocation made while disconnected cannot be observed until
communication resumes. The device-local life ledger and public card preview
cache follow their existing retention rules.

## How the app resumes

The installed Convex 1.42 client can retain subscription results through a
disconnect. Its socket becomes connected and increments its connection count
before server updates arrive. The app requests a new `users.viewerSubject`
observation on that same socket at startup, on reconnect, on return to the
foreground while signed in and when rechecking the session. It waits for
the authenticated subject to match Clerk, or for an anonymous answer when
signed out. The counter changes the subscription
key and grants no access. Each query still enforces its own permissions.
Ship the query with the backend before using this native build.

The Player View rules in [CONTEXT.md](../CONTEXT.md) still apply. A fresh
match observation establishes the pairing alert baseline silently.
`useMatchDuringReconnect` can retain an old score form while that
observation is pending. Only the raw observation enables reporting,
opponent access, dropping or the clock. A new assignment during normal
connected play can still announce once.

Report, drop and deck submission use the existing authenticated HTTP
preflight and server transaction. Registration, sign-in Claim and notification
preference writes also use bounded HTTP on native. They verify the caller
and wait for a new socket read after acceptance. A lost response, a timeout
or a change of connection during preflight never schedules a replay.
The existing push installation binding, refresh and detachment lifecycle
still uses Convex realtime mutations and may finish after reconnection.
External checkout and OS permission prompts have their own lifetimes.

These signals describe the app's connection to Convex. A radio outage can
precede socket failure detection. The app cannot guarantee immediate
revocation, payment completion or delivery of a request already in flight.
