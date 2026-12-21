# History and standings after adjudication

## Local check on December 19, 2026

The first comparison used integrated pilot source at
`d351bf02d2ec3be4011dd69440e9d21446ac5aa0` and found the missing DQ
marker on web. Repeated the comparison with the fix and a double loss
entered during a hold at `7d820f18e4cec80870b18d98fc903441b864dcbd`
(pilot base `6fc12c9e`). The steps and counts below refer to this second
pass with the [standalone Expo project](../apps/native/e2e/adjudication).

Used the installed Layout Audit development clients (`com.layoutc4bf.audit`,
binary source revisions unknown) on the iPhone 17 Pro simulator, iOS 26.5,
and PaperPairings_API_36 emulator, Android 16. Expo SDK 56 served the
checkout's JS locally. The web comparison rendered MoreTab and StandingsList
in jsdom, expanding every row. It covered the merged web source and the
local fix. Neither the clients nor these results establish a deployment.

The [Convex test](../packages/backend/convex/playerParity.convex.spec.ts)
ran organizer mutations in memory and captured 18 sets of authenticated
player query results. Both devices rendered the same inputs through History
and Standings. Compared accessibility snapshots for all 36 screens per
device and spot-checked screenshots. The 21 history entries and 22 placement
rows across those states agreed with the corrected web output, including
rank, own-row markers, points, records and all three percentages. Pending
on web reads **Unreported** on native.

| Steps | What appeared                                                                                                                                                                                                                          |
| ----- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1–4   | Held round one showed empty history and standings. Publication revealed Player 2 with a pending result.                                                                                                                                |
| 5–10  | In a fresh event staff entered both absences during the hold and kept both players in. History and standings stayed empty. Publication revealed **Double loss**. After completion both had 0 points and 0–1–0.                         |
| 11–16 | The entered no-show blocked a direct rewind. Rewinding untouched round two reopened round one. The loss remained and standings disappeared. A played 2–1 win replaced the loss. Completing again gave Player 1 three points and 1–0–0. |
| 17–20 | In another event a late entrant joined during held round two. Only round one's **Missed round**, a 0–2 loss without an opponent, appeared. Late Guest ranked third. Player 1 led with three points.                                    |
| 21–22 | A DQ during the hold immediately removed Player 1 from placements and moved the other two up. The player's notice appeared without a drop action. The earlier win stayed. No second result appeared.                                   |
| 23–28 | Release added the second missed loss and the DQ award, 0–2 for Player 1 and 2–0 for Player 2. Standings still reflected round one.                                                                                                     |
| 29–32 | Rewinding round two removed its miss and DQ loss. The first miss, prior win and disqualification survived. Round one reopened with no completed standings.                                                                             |
| 33–36 | In a separate run completing round two instead, Player 2 led with three points and 1–1–0. Late Guest had 0 points and 0–2–0. Player 1 had no placement or own-row control.                                                             |

Web originally showed the awarded score without the **DQ** marker on
either side. Both regression cases failed before the fix and passed after.
The marker comes from the released history entry. A later DQ leaves a
played score unmarked. No synthetic contact email, admission reason, DQ
reason or correction note appeared in the captured player results or
rendered views. The hold hid the new pairing and table, while earlier
opponents and standings names remained visible.

This checks individual rendered states. It does not exercise navigation,
live subscriptions or transitions, real accounts, provider calls, a browser
layout, physical devices, VoiceOver or TalkBack. The fixture replaces the
two read hooks and disables writes. Notifications are omitted on web.
Single no-shows, forfeits and concessions were outside this comparison.

## Reproduce locally

Use Node 24 and pnpm from the repository root after installing dependencies.
Generate fresh synthetic frames before starting Metro. The web test prints
the corresponding DOM text, including expanded tiebreakers.

```sh
PLAYER_PARITY=1 pnpm --filter @paper-pairings/backend exec vitest run playerParity
PLAYER_PARITY=1 pnpm --filter @paper-pairings/web exec vitest run player-parity --disableConsoleIntercept
NODE_OPTIONS=--dns-result-order=ipv4first EXPO_NO_METRO_LAZY=1 CI=1 \
  EXPO_OFFLINE=1 EXPO_NO_TELEMETRY=1 EXPO_NO_DOTENV=1 \
  pnpm --filter @paper-pairings/native exec expo start e2e/adjudication \
  --localhost --dev-client --scheme exp+layoutc4bf --port 8176 --max-workers 2
```

1. Use a free port and an idle, isolated development client built for the checked-out Expo SDK.
   Substitute its app ID, registered scheme and port throughout. Use one
   virtual device at a time. In T3, for example, list devices, open the
   chosen device and use its pinned agent-device command for all
   interaction. Leave other sessions untouched.
2. For Android only, inspect `adb -s <serial> reverse --list` and add
   `adb -s <serial> reverse --no-rebind tcp:8176 tcp:8176` if free.
3. Open `com.layoutc4bf.audit` with
   `exp+layoutc4bf://expo-development-client/?url=http%3A%2F%2F127.0.0.1%3A8176`.
   Use `--launch-url` on iOS and a positional URL with `--no-test-ime`
   on Android. Dismiss any Expo menu. Start at **1 · Held** and press
   **Next** through **36 · DQ scored**. Odd steps are History, even
   steps Standings. Compare each pair with the matching web output above.
4. Close only your audit session. Remove only the reverse you added with
   `adb -s <serial> reverse --remove tcp:8176`. Preserve boot state.
   Stop Metro after both runs and remove the generated
   `apps/native/e2e/adjudication/frames.json`. Normal tests do not need it.
