# Native player recovery

These checks use local fixtures, simulated provider responses and DOM-backed
native controls in [the native tests](../apps/native/tests). Run them with
`VITEST_MAX_WORKERS=2 pnpm --filter @paper-pairings/native test`. See also
[what the app retains while offline](native-reconnect.md).

| Workflow              | Cases checked locally                                                                                                                                                                        | Test file                |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Home and navigation   | Failed list keeps Scan available. Sparse and loading pages stay distinct from an exhausted list. Lost event access clears the tab selection.                                                 | `life-tracker`, `player` |
| Sign-in               | A mismatched identity needs fresh verification. A failed sign-in sheet can close or retry. A failed enrollment check leaves navigation mounted and waits for explicit setup retry.           | `player-connection`      |
| Scanner               | Failed permission checks, requests, preview mounting and Settings handoff. Late grants lose to a newer denial. Typed codes still open Join.                                                  | `scanner`                |
| Join                  | Pending resolution, missing code, cancelled registration, failed access and a different code. Retrying a lookup never registers the player.                                                  | `offline-actions`        |
| Event and Match       | Private link sign-in, failed access, a changed seat and a replaced notification pairing. A failed match read cancels drop confirmation. Pending submissions stay locked through panel retry. | `player`                 |
| Standings and History | Loading, failed reads, no released round, an empty round and an empty match log. Retry reloads the affected panel.                                                                           | `player`                 |
| Deck                  | Pending, no submission, unavailable seat, draft retention on failed reads, pending saves and shared list revocation.                                                                         | `player`                 |
| Notifications         | Failed, pending and empty device lists leave account edits intact. Lost registration clears event edits.                                                                                     | `offline-actions`        |

## Remaining checks

Verify on isolated iOS and Android builds that large text, screen readers,
keyboard movement, safe areas, camera permissions and stack dismissal work
together. Exercise Clerk’s native sign-in and iOS profile sheets, real socket
timing and notification links on those builds. React error boundaries can
handle render failures but cannot recover from a native process crash.
No device, hosted service, payment or push delivery was used for this record.

## Local verification on 2026-12-18

Implementation `c9d687ec17b332714f888355c161b772107d1074` builds on the pinned
reconnect commit `f424bbe958eb65750c765bf76361350b0bb4e827`. The targeted
native suite passed all 122 tests. `VITEST_MAX_WORKERS=2 pnpm check` passed
dependency, formatting, type and lint checks and all 2,355 tests (174 shared,
1,081 backend, 505 core, 122 native and 473 web).
