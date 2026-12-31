# Running a broadcast

Shows live tournament data in OBS. This covers setup, running an event and
deploying the overlay site. The reasons behind it are in
[ADR 0005](adr/0005-broadcast-app-reads-live-data.md), and what comes next is in
the [F31 plan](plans/features/F31-broadcast-overlays.md).

## Set up once

1. In Admin, open **Broadcasts** and create one for each stream you run at the
   same time, up to three. Each has its own links for two feature tables, the
   round clock, commentary, standings, the bracket, the deck on each side of both
   tables, and a card. They are on its **Setup** tab.
2. In OBS, add a Browser source for each link you will use. The clock is
   640 × 240, the card is 757 × 1052 and the rest are 1920 × 1080.
3. Put match and commentary overlays above your cameras. Standings, brackets and
   decks fill the whole picture, so give each its own scene. Put the card
   anywhere and scale it in OBS. **Camera positions** opens the
   overlay with the exact position and size of each camera area.
4. Leave **Shutdown source when not visible** and **Refresh browser when scene
   becomes active** off. The [OBS trial](obs-trial.md) shows what they do.

The links stay the same between events. Anyone who has one can see what it
shows, including pairings you have not published. **Replace link** makes the old
one go blank.

Use OBS 33.0.3 or later on every overlay computer. Restart a newly installed OBS
once before adding sources.

## Run an event

Open the broadcast. Its **Live** tab has every control used during a show. Only
members of the organization can run one. Visiting staff cannot.

1. Choose **Choose event**. A broadcast shows one event at a time, and two can
   show the same event. **Change event** moves it to the next one. You can also
   start from the event: **Broadcast** on its overview puts it on a broadcast, and
   later becomes a link to it.
2. **Choose match** lists the current round, including pairings players cannot
   see yet. The overlay shows the match at once.
3. Check who sits on the left on camera and use **Swap sides** if needed.
4. Change life as it happens. **Won game** or **Drawn game** starts the next game
   at 20 life. After the deciding game, the final life totals stay up.
5. Check **Commentators**, up to four. The line under a name, such as a handle or
   pronouns, shows on commentary overlays only. The names stay when a broadcast
   moves to another event, but save them first: names you are still typing are
   cleared.
6. When the next round is paired, the old match stays until you change it.

A card shown before you choose an event stays up when you choose one. Changing or
stopping an event takes its card down.

The pencil beside a player changes their name, deck or record on the overlay for
this match only. An empty box hides that field.

### An event you run somewhere else

You can use the overlays without an event from here. Leave **Choose event** alone
and type in what they show.

1. Under **Event details**, type the event's name and the round, choose the match
   length and press **Save details**. Both tables, the commentary overlays and the
   round clock follow them.
2. **Enter match** on a table takes each player's name, deck and record. The overlay
   shows them at once, at 20 life. The pencil beside a player corrects them.
3. **Start clock** starts the clock on the match overlays and the round clock. If
   the round is already running, type the minutes it has left.
4. Life, games, **Swap sides**, the life tracker, cards and commentators work as
   they do with an event.
5. For the next round, change the round and **Save details**, press **Remove clock**
   and start a new one, then **Change match**. A match already on a table shows the
   new round and match length too. Making matches longer sends a finished one on to
   its next game at 20 life, so change its match first if it is still on screen. A
   shorter length is refused while it would end a match still being played, or leave
   both players with enough wins.

Standings, the bracket and the deck overlays stay empty, because they need an
event's players, results and lists. Choosing an event replaces everything typed in
except the commentators and the card.

### Commentary, standings and the bracket

Use whichever commentary link suits the shot. **Commentary bar** is one bar
across the bottom. **Commentary nameplates** puts the first name bottom left and
the second bottom right, with more stacked above. Both work with one name and
show nothing without any.

**Standings** shows the latest completed round, 16 players to a page. **Next
page** and **Previous page** change it at once. To let it run, set the last page,
at most page 8, and the seconds for each, then choose **Turn pages
automatically**. **Stay on this page** stops it. Turn **Show decks** off to leave
decks out.

**Bracket** appears when the playoff's first round is paired, for any cut size.
The numbers beside the first column are where players finished before the
playoff. A disqualified player has no number and is never named champion, and
everyone who finished below them moves up one. Later rounds stay empty until
they are paired. Up to a top 16 fits on one screen. A larger playoff shows eight
matches to a page, with the same page controls, until its round of 16.

Both follow the event by themselves, so results, corrections and rewinds appear
as they happen. The desk says **Not released yet** when viewers can see
something players cannot, and names it. With staff review on, that includes the
champion until final standings are released. It never blocks anything. It does
not mention deck names, which the app never shows to other players. They go on
air even while decklists are private.

### Decks and cards

**Table A left deck** and the other deck links show the submitted list of whoever
sits on that side, so they change with the match and with **Swap sides**. Cards
are grouped by type, then by mana value, and a number shows the copies. A
companion comes first beside the sideboard. In a draft or sealed event the unused
pool is left out. A name or deck typed over the player shows here too.

At events that collect decklists, the desk says when a player has no list. It
also names any card that has no picture and shows its name instead.

**Card** shows one card. Under **Find a card**, type part of a name and choose
it. It goes on the overlay at once. Switch to its scene in OBS when you see the
new card there. **Show the back** turns over a double-faced card. **Other
printings** lists the newest 175. **Clear card** empties the overlay, and so does
moving the broadcast to another event. If someone else chose another card before
you press one of these, the desk says so and leaves theirs up.

A new card or deck appears when all its pictures have loaded, or after ten
seconds with names where pictures are missing.

Names and pictures come from the
[weekly card catalog](decklist-legality.md#refresh-and-fallback), so a card
released since then may be missing. Only **Other printings** needs Scryfall to
answer, and it remembers each card for a week.

### Your own design

Each link on the **Setup** tab has a **look**. **Dark** and **Maroon** are
built in. You can make your own on the Broadcasts page, and every broadcast in
the organization can use them. **Look for every link** changes them all at once.

A **theme** keeps the built-in layouts and changes their colors, font and
images. The logo goes under the left player's camera, in the middle of the
commentary bar and at the top of standings and decks. Sponsors take turns, ten
seconds each, under the right player's camera and at the bottom of full-screen
overlays. A bracket has no room at the top, so its logo joins the sponsors. A
background image fills standings, brackets and decks. The clock, nameplates and
card use the colors and font only. A font too wide for the clocks, records and
ranks is drawn smaller in all of them.

A **template** replaces the match, commentary, clock or card layout with your own
images.

1. Export the artwork as a PNG at the size shown beside the link. Leave the
   camera areas see-through and keep the sources above your cameras. If the
   artwork has no holes, put the cameras above it in OBS.
2. Choose **Create template**, open it and choose **Upload image**.
3. Add text for each name, life total or clock, and drag it into place. **Shows**
   sets what it follows. **Fixed text** never changes.
4. Check **Long names**. Long text wraps to the lines you allow, shrinks to half
   its size at most, then ends in "…". Give names a wider box or a second line if
   they get too small.
5. **Save**, then choose the template as the look of a link.

**Games won** draws a mark for each game a player needs, as dots or your own
images. **Card picture** is always in front, because Scryfall does not allow
anything over a card. A template draws nothing when the built-in layout would:
commentary without commentators, a clock that is off or no card. **Camera
positions** describes the built-in match layout only. A link whose template has
nothing to show yet keeps the built-in layout.

A save changes every overlay that uses the design at once. During a show, edit a
copy, then switch the link to it. An overlay keeps its old look until every new
file has loaded, and scores keep moving meanwhile. A download that fails is tried
again every 15 seconds. A source with no earlier look shows the built-in one if
its files take more than ten seconds. A source refreshed without internet comes
back in the last look it drew. If someone else saved first, yours is refused so
nothing is lost without you knowing. A design or file in use cannot be deleted.

Images can be PNG, JPEG or WebP, up to 10 MB and 4096 pixels a side. Fonts can be
WOFF2, WOFF, TTF or OTF, up to 5 MB. Use only fonts whose license covers
streaming and web use, because overlays download the file. An organization can
keep 60 files, 20 themes and 40 templates.

A developer can go further and draw an overlay on
[a web page of your own](broadcast-own-page.md) with the same live data.

### Count life on a tablet

The life tracker in the native app can count for a feature table. Put an iPad,
an Android tablet or a phone between the players.

1. Sign in on the device as a member of the organization. The device stays with
   the players, so use a staff account kept for this and turn on Guided Access
   (iOS) or app pinning (Android).
2. Open the life tracker, press a gear, and choose **Connect to broadcast**. Pick
   the table. If another device is counting there, you are asked before you take
   over from it.
3. Check who sits at which end. **Switch ends** turns the players around. If left
   and right are wrong on the overlay too, press **Swap sides** on the desk first,
   because it also turns the tracker.

The players then count as usual. **Reset** asks who won the game. A new match
from the desk appears by itself, so nobody needs to touch the device between
rounds. **Disconnect** brings back the device owner's own game.

The desk shows **Life tracker** and its connection beside the table. Its buttons
keep working, and a correction appears on the device and in its history. Once the
match has a winner, only the desk can change its life totals.

If the device loses its connection it keeps counting and says so. The overlay
catches up when the connection returns, even after a restart. Life changed for a
game or match that has since ended is dropped.

**Do not correct life on the desk to make up for a tracker that is offline.** Its
own changes are added when it reconnects, so the same damage would count twice.
The desk can take two and a half minutes to notice, so look at the device. If it
will not come back, connect another device to the table first. That drops what the
old one had not sent.

### What to expect

- If the deciding game went to the wrong player, correct the wins with the plus
  and minus buttons, then press **Drawn game** to start the next one.
- If the desk loses its connection it says so and its buttons stop working until
  the connection returns. The page and anything half typed stay, however long that
  takes, unless you were signed out meanwhile.
- The desk never writes a match result. Once the match has an official one, the
  overlay shows its games, and the desk says so if they differ.
- If a rewind or a pairing change removes the match, the overlay keeps its frame
  without players and the desk shows an alert.
- An event's clock shows on a match overlay only while it is timing that match's
  round. A clock you typed in shows on every match.
- After a later draft in the same event, decks are hidden, because the lists on
  file are from the earlier one.
- **Connected** means OBS or the life tracker has reported in the last two and a half minutes.

If the internet drops, the overlay keeps its last picture and the clock keeps
counting. It also survives a refresh for up to ten minutes. It cannot hear about
a new match until the connection returns, so hide the source in OBS if it is
wrong.

## Deploy the overlay site

Create a second Vercel project from this repository with `apps/broadcast` as its
root directory, and give it a subdomain. Set the variables in
[environment.md](environment.md#broadcast-overlays-appsbroadcast), then set
`VITE_BROADCAST_ORIGIN` on the web project to the subdomain and rebuild it.

A source shows a new version on the second refresh after a deploy. The first
one saves it. Refresh every source twice before the show.

OBS can keep a page open for days, so an old overlay may talk to a newer backend.
Add output fields before removing any, deploy the backend first, and deploy
neither during a show. The same goes for the fields and functions that
[other people's pages](broadcast-own-page.md#fields) use.

A backend that has never stored card pictures shows names in their place, and
**Find a card** never finishes loading. Run the
[catalog refresh](decklist-legality.md#manual-refresh) once.

## Check a change

- `pnpm perf:broadcast` builds the site, checks its size, and opens it in
  Chromium. It fails if a camera area is not see-through, text leaves its box, a
  full-screen overlay is not opaque, a card is cut off, stretched or has its
  artist line covered, an uploaded font or image is missing, or an offline
  refresh loses the picture. Run
  `node apps/broadcast/check-layout.mjs <folder>` after a build to keep the
  screenshots.
- Every overlay is drawn by `packages/broadcast-renderer`, which the web app's
  design editor also uses. `apps/broadcast` connects it to live data.
- The same check opens the example page with the script that
  [an organization's own page](broadcast-own-page.md) loads. A test compares that
  guide's field tables with what the backend sends. If it fails because a field was
  removed or changed, keep the old field. Pages outside this repository read it.
- `pnpm dev:broadcast` serves it at `http://localhost:3001`. The example page needs
  the built script, so run `build` and then `preview` in `apps/broadcast` for that.
