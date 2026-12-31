# F31 · Broadcast overlays for OBS

**Phases 1 to 3 are built. The later phases are proposals.** It rebuilds
[ManaStream](https://github.com/jayXYZ/manastream) inside Paper Pairings. The
owner settled the [decisions](#decisions) on 2026-12-29.

I read Paper Pairings at `964c5969`, checked it again at `f3fa2b8c`, and read
ManaStream at `cafa933`. I ran neither app for this proposal. File paths in the
[last section](#what-i-would-change-from-the-original) refer to the ManaStream
repository. Its `canvas-editor` and `dev-svg-renderer` branches exist only on the
owner's computer.

## Recommendation

Split the work by who is looking at the screen.

- **The control desk goes in `apps/web`.** Producers need sign-in,
  organization access and the tournament they are already managing. All of
  that exists there.
- **The pages OBS loads go in a new `apps/broadcast`,** a static Vite app on
  its own subdomain, such as `overlay.<domain>`. It has no Clerk, server
  rendering or app theme.
- **The table life tracker is the native app's.** A signed-in organization
  member connects it to a Feature Table. We build no second tracker.
- **All three use the existing Convex backend.** There is no second database and
  no sync job.

OBS keeps scenes, transitions, cameras, audio and encoding. Paper Pairings
supplies browser sources with stable URLs and the data inside them.

ManaStream's hardest code copies a tournament out of Melee. Here the
tournament is already in the database, so that code has no replacement. What
remains is a small live-game model, a desk and a set of renderers.

### Why a separate app for the OBS pages

| Concern    | Route inside `apps/web`                                                                                                                                                                             | `apps/broadcast`                                    |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Page load  | [The root route](../../../apps/web/src/routes/__root.tsx) calls Clerk on navigation and wraps every page in auth, theme and safe-area providers. Its error pages print text, which would go on air. | A blank transparent page and one Convex connection. |
| Size       | Entry CSS is 193,247 of 195,000 bytes. All client code is 2,659,389 of 2,780,000 ([budgets](../../performance.md#budgets)). Broadcast fonts and layouts would use up the remaining room.            | Its own, much smaller budget.                       |
| Styling    | Global CSS sets a body background and theme.                                                                                                                                                        | No global styles beyond a transparent body.         |
| Releases   | Every web release also ships the overlays.                                                                                                                                                          | A producer can hold overlay releases during a show. |
| Operations | Nothing new.                                                                                                                                                                                        | One more Vercel project, domain and CI job.         |

The last row is the real cost. It is worth paying because the root route would
otherwise need an exception for auth, theme, errors and budgets.

Putting the desk in the new app as well would be worse. It would need a second
Clerk setup and copies of the organizer components.

### What stays the same

- One OBS browser source per overlay, on a 1920×1080 canvas. Card overlays keep
  the 745×1040 canvas.
- Producers paste a URL once and control its contents from a dashboard.
- Match, card, deck, standings, bracket and commentary overlays.
- A shared device between the players for life totals.
- OBS decides what viewers see. Changes on the desk reach their browser source
  at once, and producers prepare content in a scene that is not live.
- Every Braun Dark overlay, in both the Dark and Maroon palettes.

## How it fits together

```text
 apps/web (Clerk)            apps/native (Clerk)       apps/broadcast (no sign-in)
 ┌─────────────────────┐     ┌──────────────────┐      ┌────────────────────┐
 │ Broadcast desk      │     │ Life tracker,    │      │ /o/<kind>/<code>   │──▶ OBS
 │ matches, cards,     │     │ connected to a   │      │ read-only          │
 │ outputs, themes     │     │ Feature Table    │      │                    │
 └──────────┬──────────┘     └────────┬─────────┘      └─────────┬──────────┘
            │ organization members    │ organization members     │ secret code
            ▼                         ▼                          ▼
      ┌──────────────────────────────────────────────────────────────┐
      │ packages/backend                                             │
      │ broadcasts, outputs, feature tables, live games              │
      │ tournaments, rounds, matches, standings, decklists           │
      └──────────────────────────────────────────────────────────────┘
```

### Terms

These are defined in [CONTEXT.md](../../../CONTEXT.md#broadcast).

- **Broadcast.** An organization's stream setup. It holds outputs, feature
  tables and commentators, and points at one tournament at a time.
- **Output.** One browser source. It has a kind, a secret URL and settings.
- **Feature Table.** A physical table with cameras. Matches move through it.
  This is separate from a match's assigned table number and from a player's
  fixed table.
- **Live Game.** The life totals and game count currently shown for a Feature
  Table. It is never the official result.

A Broadcast belongs to the organization, not the event. OBS scenes then survive
from one event to the next, and a convention stream can move between its
tournaments. An organization running two streams creates two Broadcasts. A
Broadcast can have several outputs of one kind, such as two card overlays in
separate scenes.

## Data model

The tables are in [schema.ts](../../../packages/backend/convex/schema.ts), with
logic in `model/broadcasts.ts`, `model/featureTables.ts`,
`model/tableTrackers.ts`, `model/broadcastScreens.ts`, `model/broadcastCards.ts`,
`model/broadcastLooks.ts` and `model/broadcastOutputs.ts`.

```ts
broadcasts: {
  organizationId, name,
  tournamentId?: Id<"tournaments">,          // what the stream covers now
  commentators: { name, detail? }[],         // at most 4
}

broadcastOutputs: {
  broadcastId, label,
  code: string,                              // secret, unique, replaceable
  palette: "dark" | "maroon",
  look?: { kind: "theme", themeId } | { kind: "template", templateId },
  content:                                   // discriminated by kind
    | { kind: "match", featureTableId }
    | { kind: "timer" }
    | { kind: "commentary", layout: "bar" | "nameplates" }
    | { kind: "standings", page, timed, showDecks }
    | { kind: "bracket", page, timed }       // pages of a top 32 or larger
    | { kind: "deck", featureTableId, side: "left" | "right" }
    | { kind: "card", card: { name, printingId, face, twoSided } | null }
}

featureTables: {
  broadcastId, label,                        // "Table A"
  assignment: null | {
    matchId,
    seats: {                                 // left, then right on camera
      registrationId,
      display: { name?, deck?, record? },    // typed over the live value
    }[],
  },
  assignmentRevision: number,
}

liveGames: {                                 // one per feature table
  featureTableId, gameNumber,
  players: { registrationId, life, gamesWon }[],
}

tableTrackers: {                             // the device counting life, if any
  featureTableId, lastSequence, seenAt,      // survives a new match
}

broadcastConnections: {                      // last contact from OBS
  outputId, seenAt,
}

cardImageBuckets: { number, contents }       // from the weekly catalog build
cardImageReleases: { updatedAt, complete }   // the export they came from
cardPrintings: { key, printings, fetchedAt } // other printings, looked up
```

Five choices matter here.

1. **Live state is keyed by registration, never by left and right.** Swapping
   sides changes `seats` only. Life and games cannot end up on the wrong player.
2. **Life is stored apart from the assignment.** A life tap reruns only the
   queries that show life.
3. **Secrets stay out of the tournament document.** Player and public queries
   return parts of that document. [Invite links](../../../packages/backend/convex/model/invites.ts)
   already use a separate table for this reason.
4. **Typed text is per field.** A missing field means "use the live value". A
   blank one hides that field. It belongs to the assignment, so the next match
   starts from live values.
5. **Connection times have their own table.** Otherwise each check-in would
   rerun the overlay's own query.

The app is pre-production, so this needs no migration. Event deletion and reset
must clear assignments and live games for that tournament. Deletion also clears
`broadcasts.tournamentId`. Both need an index by tournament. The Broadcast and
its outputs survive, which keeps OBS working. `maintenance:wipeAll` covers new
tables by itself.

### Data we already have

| Overlay needs             | Source in Paper Pairings                                                                                                                              |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| Round clock and extension | `tournaments.roundTimer`, `match.timeExtension` and [`useRoundTimer`](../../../packages/tournament-core/src/use-round-timer.ts). See the limits below |
| Names                     | The match's stored names through [`publicPlayerName`](../../../packages/backend/convex/model/publicResults.ts)                                        |
| Archetype                 | `deckName` on the registration, unless outdated                                                                                                       |
| Record, rank, points      | `roundStandings` for the latest completed round                                                                                                       |
| Best-of and round name    | The phase and round                                                                                                                                   |
| Bracket                   | `bracketSeat` on elimination matches, for any cut size                                                                                                |
| Decklists                 | `tournamentDecklists`, unless outdated                                                                                                                |
| Card names for search     | The compressed card catalog already cached by the web app                                                                                             |
| Card images, types, costs | [`cardImages.ts`](../../../packages/backend/convex/model/cardImages.ts), built with the card catalog                                                  |

Two of these sources can describe something other than the match on camera.

- **The clock.** A tournament has one clock, which moves on to the next round or
  to Deck Building. A match overlay shows it only while `roundTimer.roundId` is
  its own round, and adds the extension only while the match is unfinished. The
  separate timer output follows the tournament, so it also shows Deck Building,
  with that label.
- **Decks after a later draft.** Lists are collected once, before play.
  [`listsOutdated`](../../../packages/backend/convex/model/draft.ts) says when
  players have since drafted new decks. Overlays then leave the archetype and
  list empty, and the desk says why. The producer can type an archetype.

## Behavior

### Output queries

Write one public query per output kind. The kind is in the URL, so the page
knows which one to call. Each takes the output code and returns only what that
kind draws. For example, the match query returns this and nothing else:

```ts
{
  palette, event, commentators,
  match: null | {
    round, bestOf, clock, extensionMs,
    players: [{ name, deck, record, life, gamesWon }, …],  // left, right
  },
}
```

It returns no document IDs or account data. The deck query returns the list it
is showing. An unknown or replaced code returns `null` after one index read. So
does a code of another kind, or one whose organization is archived. Every read
has a fixed bound, because the
[rate limiter](../../../packages/backend/convex/rateLimits.ts) cannot meter
queries. Standings and the bracket are read a page at a time. When pages turn by
themselves, the query sends all of them, at most eight, and the overlay picks one
from the clock. It keeps turning them while offline.

### What may go on air

Producers decide. Overlays read live tournament data and ignore the event's
publication settings. There is no on-air switch and no approval step.

- A producer can show any decklist, held pairings and standings that staff have
  not released yet. Producers are organization members, who can already see all
  of it.
- Standings, records and brackets update as soon as the tournament does. The
  desk marks a round or standings **Not released yet** so the producer knows what
  viewers will learn. The label blocks nothing.
- Email-shaped names are withheld, as on public pages. A producer can type a
  display name.

This applies to broadcast outputs only. The event page, Player View and the
public results functions keep their current release rules.

### Changing matches

The desk lists the current round's two-player matches, including a round staff
are still holding. Choosing one puts it on the Feature Table at once. The
producer then checks who sits on the left and swaps the sides if needed.
Assigning resets the Live Game and raises `assignmentRevision`.
Pointing the Broadcast at another tournament clears every assignment. The
tournament must belong to the same organization and have rounds, so
registration-only events are not offered.

When the next round is paired, the old match stays on air until the producer
replaces it. The desk shows a prompt. Automatic switching would change the
picture during a post-match interview.

A rewind [deletes the matches in the removed round](../../../packages/backend/convex/model/progression.ts).
If an assigned match disappears or its players change, the overlay keeps its
frame and event name, blanks both nameplates, and the desk shows an alert. It
never shows an error or, while connected, a stale pairing. If a rewind reopens
the earlier round, its match can be assigned again.

### Life totals from the native app

Built in phase 2. The [native tracker](../../../apps/native/src/app/%28tabs%29/life-tracker.tsx)
already handled simultaneous taps, history, saved games and a wake lock.
Broadcast adds a connection. The [guide](../../broadcast.md#count-life-on-a-tablet)
covers using it.

1. An organization member opens the tracker menu and chooses **Connect to
   broadcast**. The item appears only for members of an organization that has a
   Broadcast. They pick a Feature Table.
2. The tracker saves the personal game and opens a separate one for the table.
   It shows both players' names and lets the member flip which player is at
   which end.
3. When the producer assigns another match, the tracker archives the old game
   and shows the new players. Nobody needs to touch the device between rounds.
4. **Disconnect** returns to the personal game.

Taps go to the device first, then to the server as changes rather than totals:

```ts
send({
  trackerId, // the connection, replaced when another device takes over
  sequence,
  assignmentRevision,
  gameNumber,
  action, // life changes for either player, or the end of the game
});
```

- The device sends one request at a time, in order, and groups taps made while it
  waits. The server applies only the next sequence. It answers a repeat without
  applying it and refuses a gap.
- The server returns the totals together with the last sequence they include. The
  device adds what it has not sent yet, using the
  [same rules](../../../packages/shared/src/live-game.ts). Any other difference is
  a correction from the desk.
- The connection and its sequence carry on through a new match, a new game and an
  app restart. The unsent changes and the sequence are saved together.
- The server drops a change for an earlier match or game and moves past its
  sequence. A delayed tap cannot alter a fresh game or block later taps.
- Unsent changes stay on the device through a restart or dropped connection.
- The desk can correct life and games. The correction reaches the tracker and
  appears in its history as a correction.
- One device controls a table. Connecting another takes over, after a warning.
  The server then refuses changes from the first.
- **Reset** asks who won the game, or whether it was drawn. The request names
  the game number, so a double tap records one win. It uses the same queue and
  sequence as life changes, so taps for the next game cannot arrive first.

History stays on the device. The server keeps only the current totals, and
there is no undo button. The opposite tap already does that.

This needs its own send queue. The app's existing [player
writes](../../../packages/tournament-core/src/player-writes.ts) refuse to send
after a disconnection, which is right for match results and wrong for life
taps.

The device between the players is signed in as staff. The native app has no
tournament controls today, but it does open that person's account. Use a staff
account kept for the table, with Guided Access on iOS or app pinning on Android.
If the native app gains organizer tools later, a connected tracker must lock
itself.

Live Games never write official results. When a match gets an official result,
the overlay shows that score. If it differs from the Live Game, the desk says
so.

### On-air behavior

- The page is transparent until its first data arrives. It never prints
  "loading", "not found" or placeholder player names. OBS usually loads sources
  early, so this mainly matters after a refresh.
- On a dropped connection it keeps the last picture. The timer continues from
  its stored deadline.
- It survives a refresh with no internet. A service worker saves the page, and
  the browser saves the last data under each output code. The [OBS trial](../../obs-trial.md)
  showed why. Without this, a source refreshed offline goes blank and can stay
  blank after the network returns. With it, an offline refresh was blank for one
  to one and a half seconds.
- When a page loads, it ignores saved data if it was last connected more than ten
  minutes ago. A picture already showing stays. The page renews the saved time
  while it is connected, because an unchanged overlay receives nothing new. When
  the server sends `null` or clears a match, the saved copy goes too.
- An offline page cannot hear about a new match, a rewind or a replaced code. It
  keeps its last picture until it reconnects. A producer can hide the source in
  OBS.
- The clock is calculated from the deadline on every tick. OBS slows timers in
  hidden sources, so counting ticks would drift.
- Each page reports that it is connected, at most once a minute. The server
  ignores extra reports for the same output, because these calls have no signed-in
  user to limit. The desk compares the saved time with its own clock and shows the
  state per output, without any OBS integration.
- Fonts, logos and textures come from the app or Convex storage. Text waits for
  its font before appearing.
- Camera areas are transparent. `?guides=1` draws their outlines and pixel
  positions for setup.
- A new card image or deck loads fully before it replaces the old one.
- A failed renderer clears itself and reports to Sentry. It must not leave an
  error message on stream. Output codes are removed from reports first, as
  [invite codes](../../../apps/web/src/lib/redact-invite-codes.ts) are.
- OBS animates between scenes. Overlays animate only their own changes, such as
  a life total or a new card.
- A later entrance animation can use [`obsSourceActiveChanged`](https://github.com/obsproject/obs-browser#available-events)
  to replay when a source goes live. Phase 1 has none.

### Who can operate it

Only active members of the organization. Owners, Admins and Staff can all run
the desk and connect a tracker. Put this in one `canRunBroadcast(role)` check
beside the [other role checks](../../../packages/shared/src/organizer-utils.ts),
so tightening it later is one edit. Every desk and tracker call starts with
[`requireActiveMembership`](../../../packages/backend/convex/model/access.ts),
which also refuses an archived organization. It then checks that the tournament,
match, output and Feature Table all belong to that Broadcast's organization.

[Visiting Coverage](../../event-staff.md) is an existing role for a helper
outside the organization who is assigned to one event. It stays read-only and
gets no broadcast access. An outside producer therefore has to join the
organization as Staff, which also opens its other events.

An OBS source has no account. Its code can read one output and report that it is
connected.

### Custom looks

The goal is that an organization can bring its own design. I looked at the
three earlier attempts before choosing.

| Approach                                    | Verdict                                                                                                                                                                    |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Full drawing editor, `canvas-editor` branch | No. Shapes, zoom, fonts, layers and serialization amount to a second product, and designers already have better tools.                                                     |
| SVG upload, `dev-svg-renderer` branch       | No. Design tools export positioned text without its alignment. The branch had to guess alignment from where the text sat on the canvas, and long names still need fitting. |
| Images plus placed data fields              | **Yes, for most people.** The LC26 match overlay already works this way, with full-canvas PNG layers and text on top. Only the positions are stuck in code.                |
| Uploading HTML or JavaScript                | No. We would host strangers' code on our domain.                                                                                                                           |
| A designer's own web page reading our data  | **Yes, for developers.** OBS can load a page from anywhere. We supply the data and an example.                                                                             |

That gives three levels.

1. **Themes.** Built-in Braun Dark layouts with an organization's colors, fonts,
   logos and sponsor images. These cover every overlay kind.
2. **Templates.** A designer exports transparent 1920×1080 images from Figma or
   Photoshop and uploads them. In the web app they place fields over the image,
   such as left player's name, life, deck, record, games won, clock and round.
   Each field has a box, font, size, color, alignment and shrink-to-fit. The
   editor fills them with awkward sample data, including very long names.
   Templates suit match, commentary, timer and card overlays. Decks, standings
   and brackets have too many repeated parts to place by hand, so they take a
   theme with a custom background.
3. **Your own page.** A documented script subscribes to one output code and
   returns the same data our renderer uses. The designer hosts the page.

A template is stored as an ordered list, not markup. Its kind fixes its size:

```ts
broadcastFiles: { organizationId, name, kind: "image" | "font", storageId }

broadcastThemes: {
  organizationId, name, revision,
  colors: { background, text, muted, accent },
  fontId, logoId, sponsorIds, backgroundId,
}

broadcastTemplates: {
  organizationId, name, kind, revision,
  layers: (                                  // back to front
    | { type: "image", file, box }
    | { type: "text", field, text, box, font, size, weight, lines, color,
        align, uppercase, spacing, shadow }
    | { type: "box", box, fill, border }
    | { type: "games", side, box, color, won, lost }
    | { type: "card", box }
  )[],
}
```

Phase 1 prepares for this by giving each overlay kind one small, fixed data
object. Built-in layouts and templates both draw from it.

## Delivery

Each phase ends with something usable. Phase 1 alone can run a simple stream.
This work should not delay the [pilot priorities](../../../TODO.md#next-priorities).

### Phase 0: decisions and an OBS trial

Done. The trial [passed on one Mac](../../obs-trial.md) with OBS 33.0.3. The
owner will update every overlay computer to that version. Windows gets its first
run in the phase 1 rehearsal.

1. Record the [decisions](#decisions) in ADR 0005, including the app split and
   the rule that broadcasts ignore publication settings.
2. Load a static test page in the OBS version used for shows. Check
   transparency, fonts, `obsstudio` events, clock accuracy and behavior when
   the network drops. Record the OBS and Chromium versions, then set Vite's
   build target from them.
3. Add the terms above to [CONTEXT.md](../../../CONTEXT.md) and F31 to
   [TODO.md](../../../TODO.md).

**Done when** the test page survives a scene change, an OBS restart and a
disconnected network without showing text or a background.

### Phase 1: one live match

Built. See the [setup guide](../../broadcast.md) and
[delivery record](../../delivery-status.md#f31-broadcast-overlays-in-obs-2026-12-30).
The Vercel project, the subdomain, the first Windows run, a run against a
deployed backend and a real tablet are still to do.

1. Add the tables, access rules and tests.
2. Create `apps/broadcast` with the match and timer outputs in Braun Dark.
3. Add the desk in two places. `/admin/broadcasts` lists the organization's
   Broadcasts and covers setup, output URLs and which tournament each one
   follows. `/admin/tournaments/$tournamentId/broadcast` runs the Broadcasts
   following that event, with match assignment, side swap, life, games and
   display names. Support two Feature Tables from the start, because larger shows
   film two matches at once. (Changed on 2026-12-31: the desk moved to
   `/admin/broadcasts/$broadcastId`, with links and looks on its Setup tab. The
   tournament links to it.)
4. Add the Vercel project, subdomain, CI job and size budget.

**Done when** a producer can run three rounds of a test event from the desk,
including one rewind, without touching the OBS source URL.

### Phase 2: native life tracker

Built. See the
[delivery record](../../delivery-status.md#f31-life-tracker-on-tablets-2026-12-30).
A real iPad, a real Android tablet, a tablet in the automated device tests and the
iPad store screenshots are still to do.

1. Add the connection, table game, send queue and winner prompt to the native
   tracker. Extend the saved format so history can hold a correction.
2. Show tracker connection state on the desk.
3. Support tablets across the native app.
   - Set `supportsTablet` for iOS in
     [app.config.ts](../../../apps/native/app.config.ts). Without it an iPad runs
     the phone version.
   - The app is locked to portrait, but recent iPad and Android versions can
     ignore that lock on large screens. The tracker must work in landscape and
     in a resized window.
   - Check every other screen at tablet width, because the setting applies to
     the whole app. Limit line length and form width where they stretch.
   - Add a tablet to the device tests and prepare iPad store screenshots.

**Done when**, on an iPad and an Android tablet, both players can tap at once, the
device can lose its connection
for a minute and restart, and the overlay still ends on the same totals as the
tracker. Personal life totals must be unchanged after disconnecting.

### Phase 3: remaining event overlays

Built. See the [setup guide](../../broadcast.md#commentary-standings-and-the-bracket)
and [delivery record](../../delivery-status.md#f31-commentary-standings-and-bracket-2026-12-30).
A theme's logo takes the place of the original's center logo in the commentary
bar.

1. Add solo and duo commentary in Braun Dark.
2. Add standings with pages and optional timed page changes.
3. Add a bracket for every supported cut size, drawn from `bracketSeat`. Leave
   future opponents blank until their round is paired.

**Done when** a Swiss event with a cut can be covered from round one to the
final.

### Phase 4: cards and decks

Built. See the [setup guide](../../broadcast.md#decks-and-cards) and
[delivery record](../../delivery-status.md#f31-cards-and-decks-2026-12-30).
Three things differ from ManaStream. The first two follow Scryfall's image rules.
The number of copies sits on the art, since it used to cover the artist line.
Sideboard cards no longer overlap. The usual printing is the oldest one with a
black border and a frame from 2003 or later, because the names on older ones
cannot be read at the size a deck shows them.

1. Extend the [weekly catalog build](../../../packages/backend/convex/model/scryfall.ts)
   with a separate image table. Store type, mana value, one preferred printing
   and image links for each face. Leave the legality rows as they are.
2. Add a server action for other printings of one card, with a cache.
3. Build card search on the desk from the cached card names, with printing and
   face choice. Port the Braun Dark card overlay.
4. Port the Braun Dark deck overlay. It follows a Feature Table and side, so it
   changes with the match. Include companion and sideboard.

Follow [Scryfall's image rules](https://scryfall.com/docs/api/images). Show the
whole card, including the artist and copyright line, without stretching,
recoloring or adding a logo. Send the same `User-Agent` as the
[catalog refresh](../../../packages/backend/convex/catalogRefresh.ts).

**Done when** a double-faced card, a split card and an 80-card deck with a
companion render correctly with Scryfall's API blocked.

### Phase 5: themes and templates

Built. See the [setup guide](../../broadcast.md#your-own-design) and
[delivery record](../../delivery-status.md#f31-themes-and-templates-2026-12-30).

1. Add themes and uploads for logos, sponsor images and fonts. Store files the
   way [organization images](../../../packages/shared/src/organization-profile-image.ts)
   do. Fonts need their own type and size checks, because those accept images
   only.
2. Add image templates for the match overlay. Put the renderer in a small shared
   package so the editor and OBS draw identically.
3. Extend templates to commentary, timer and card overlays.

**Done when** someone can rebuild the LC26 match overlay, with one background
color, from its PNG files and without a code change.

### Phase 6: bring your own page

Built. See the [developer guide](../../broadcast-own-page.md) and
[delivery record](../../delivery-status.md#f31-your-own-page-2026-12-30).

Publish the script, field reference and one example page. After this, output
fields are a public contract. Adding one is safe. Removing one needs notice.

### Later, only if a show needs it

- **OBS control.** ManaStream PR #15 has a bridge that runs beside OBS, because
  a cloud backend cannot reach `obs-websocket` on a local machine. The existing
  [`domainEvents`](../../outbox.md) already record round starts, publication and
  timer changes, so it could react to those. It should request scene changes,
  never own them.
- **Feature match suggestions** by points and archetype, ported from the
  pairings page.
- **Metagame breakdown** graphic from submitted deck names.
- **Player notice.** Tell featured players where to sit through existing alerts.
- **Use this score** to fill in an official result from the Live Game.
- **Template backgrounds that follow the deck,** as LC26 did by color.

## Testing

| Risk                        | Check                                                                                                                                                                                                                                                                                     |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Data from the wrong place   | Convex specs that a code reads only its own output, that replaced codes, other kinds and archived organizations return nothing, and that email-shaped names are withheld. Compare the exact returned object. Confirm that public results still hide held rounds and unreleased standings. |
| Wrong life or games         | Specs for repeated, reordered and late changes, desk corrections during taps, takeover by another device, side swap, game end and reassignment.                                                                                                                                           |
| Lost personal life game     | Native tests that connect, restart the app and disconnect without changing the personal game or its history.                                                                                                                                                                              |
| Event changes during a show | Specs for rewind, drops, disqualification, reset, deletion and completion while a match is assigned. Include a second draft and its Deck Building clock.                                                                                                                                  |
| Wrong operator              | Specs for each role, another organization, a former member, and visiting Coverage. Assign another organization's tournament or match and expect a refusal.                                                                                                                                |
| Visual breakage             | Playwright screenshots at 1920×1080 from fixed data: long and non-Latin names, missing deck, three-digit life, overtime, best of five, full deck. Check that camera areas have zero alpha.                                                                                                |
| Slow or heavy pages         | A bundle budget in CI and a two-hour soak in OBS with every output open.                                                                                                                                                                                                                  |

Seed backend specs through `specHelpers.ts`. Public functions need return
validators for the existing contract test. Record the OBS rehearsal in
[delivery records](../../delivery-status.md) with the build and OBS version.

## Deployment

- `apps/broadcast` is a second Vercel project with `apps/broadcast` as its root.
  It only builds static files. The web project's build stays the **only** one
  that runs `convex deploy`, and the new project gets no deploy key.
- It needs `VITE_CONVEX_URL` and optional Sentry settings. The web app needs
  `VITE_BROADCAST_ORIGIN` to build output links. Add these to
  [environment.md](../../environment.md).
- Send `noindex` and `Referrer-Policy: no-referrer`. Refuse framing, and allow it
  for the web origin only if the desk gains thumbnails.
- OBS keeps a page open for days, so an old overlay can talk to a new backend.
  Add fields to output queries before removing any, ship the backend before the
  renderer, and do not deploy either during a show. Pre-production status does
  not remove this constraint.
- The production domain is still [unverified](../../../TODO.md#0-delivery-guardrails).
  Phase 1 can use a preview URL. Pasting permanent URLs into OBS should wait for
  the subdomain.

## Decisions

Settled by the owner on 2026-12-29.

1. Overlays live on a separate subdomain.
2. A Broadcast belongs to the organization.
3. Producers may show anything at any time, including private decklists, held
   pairings and unreleased standings. The owner accepts the possible effect on
   competitive integrity in exchange for a better show. The app adds no notice
   to players about it.
4. Only organization members can operate a broadcast.
5. All Braun Dark overlays are ported. No other ManaStream look is.
6. The feature covers Paper Pairings events only.
7. The native life tracker feeds the overlay, usually from an iPad or another
   tablet. There is no web tracker, undo button, preview and take step, or
   on-air switch.
8. Custom designs use image templates first, then "your own page".

## What I would change from the original

### Remove

| Original                                                                                                              | Reason                                                                          |
| --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| Melee sync, polling, player matching and saved Melee credentials, including the 1,786-line `convex/tournamentSync.ts` | The tournament is already here.                                                 |
| Reading bracket rounds from names such as "Quarterfinals"                                                             | Elimination matches store their bracket seat.                                   |
| The separate manual timer and both timer hooks                                                                        | The round clock already handles pause, overtime and match extensions.           |
| Manual mode for typed-in events                                                                                       | A test event with guest players covers it. Per-field overrides handle the rest. |
| Player table editing, 1,206 lines in `app/dashboard/players/page.tsx`                                                 | The roster owns this. Overrides affect only the overlay.                        |
| Lobstercon, Duress Crew and LC26 as separate components                                                               | Templates can rebuild them.                                                     |
| The unused `templates` table and `fabric` dependency                                                                  | Nothing uses them.                                                              |

### Fix

1. **Life updates can be lost or land in the wrong game.**
   `app/lifetracker/health.tsx:98` waits two seconds, then writes a total. It
   drops a pending change when the screen closes. The native tracker sends
   changes tied to a game.
2. **Desk corrections do not reach the tracker.** It keeps its own state after
   loading. Both now follow the server.
3. **Swapping players leaves life and games behind.** `swapPlayers` at
   `convex/overlays/match.ts:148` moves names and decks only.
4. **A repeated tap can add a second game win.** `incrementGamesWon` at line 109
   has no way to recognize a retry.
5. **Refreshing while paused shows the wrong time.** `getTournamentInfo` in
   `convex/tournaments.ts` leaves out `manualTimerPausedAt`.
6. **Editing one display field freezes the rest.** The match dialog saves every
   displayed value as an override, including "N/A".
7. **Double-faced cards save an empty image.** `card-controller.tsx:57` reads
   the image from the card, but those images are stored on each face.
8. **Camera guides appear on air.** Crosshairs and coordinates are now a setup
   option.
9. **Overlays depend on Google Fonts at show time.** Fonts ship with the app.
10. **A leaked overlay URL is permanent.** Output codes can be replaced.
11. **"Overlay not found" appears while a page loads.** This is minor, because
    OBS loads sources ahead of time. `app/overlay/[public_id]/page.tsx:89`
    treats loading as missing. The new pages stay transparent.

### Redesign

- Separate the match on camera, the live game and the browser source. ManaStream
  stores all three in one overlay row.
- Let one organization run several broadcasts with shared operators. ManaStream
  allows one tournament per account.
- Return a small, exact object per output in place of one large query for every
  overlay type. A match overlay then loads no decklists, which also keeps it
  light.
- Use the native app as the table tracker in place of the `/lifetracker` web
  app.
- Replace the "Edit Tournament" dialog and its series of separate saves with a
  desk where each action is one mutation.

### Add

- A broadcast connection in the native life tracker, using its existing history.
- Tablet support in the native app.
- Custom templates from uploaded images, plus themes with event and sponsor
  logos.
- A documented data feed for people who build their own overlay page.
- A connection light for every OBS source and tracker.
- Match time extensions and "+0:45" overtime on the match clock.
- Best-of-five, any supported cut size and drawn games.
- A warning when the live score and the official result disagree.
- Several operators on one broadcast.
- Timed standings pages.
- Screenshot tests and a recorded OBS rehearsal.
