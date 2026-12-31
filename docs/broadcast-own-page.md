# Your own overlay page

For developers. Draw an overlay any way you like on a web page of your own, with
the same live data the built-in overlays get. For colors, images and fonts without
code, use a [theme or a template](broadcast.md#your-own-design).

## Start from the example

`<overlay site>` is the site your output links start with.

1. Copy the [example](../apps/broadcast/public/example.html), which is also at
   `https://<overlay site>/example.html`, and put it on any HTTPS website. It is
   a match overlay in one file, without a build step.
2. In its `import`, write the whole address, `https://<overlay site>/overlay.js`.
3. On the broadcast's **Setup** tab, copy the link of a match output.
4. In OBS, add a 1920 × 1080 Browser source with your page's address, a `#` and
   that link:
   `https://your-site.example/overlay.html#https://<overlay site>/o/match/…`

Anyone who has an output link can see what it shows, including pairings and decks
that are not public. Keep it after the `#`, where your web host never receives it,
and out of your page's source. If it leaks, choose **Replace link** and put the new
one in OBS.

You host the page, so it needs the internet whenever OBS loads it. A built-in
overlay that was already open survives a refresh without it for up to ten minutes.

## The script

`overlay.js` is a JavaScript module. Always load it from the overlay site. A copy
would miss fixes and could stop working.

```js
import {
  clockText,
  followOutput,
  pageIndex,
} from "https://<overlay site>/overlay.js";

const stop = followOutput(link, (data) => {
  // Draw data here.
});
```

| Function                       | What it does                                                                                                                                                                     |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `followOutput(link, onChange)` | Calls `onChange` with everything the output shows, once at the start and again after every change. Returns a function that stops it at once. Throws if it is not an output link. |
| `clockText(clock)`             | What a clock reads now: `12:34`, `1:02:03`, or `+0:15` in overtime. Empty for `null`. Call it a few times a second.                                                              |
| `pageIndex(timer, pageCount)`  | Which of several pages is up now, counted from 0. Call it a few times a second.                                                                                                  |

- `onChange` gets `null` when the link was replaced or does not exist. Go blank.
- When the connection drops, nothing is called. Keep the last picture. The data
  comes again by itself when the connection returns.
- The link decides which fields you get. A page can follow several links.
- Inside OBS, the script also tells the desk that the output is **Connected**.
- Set text with `textContent`, never `innerHTML`. Players choose their own names.

## Fields

Every kind of output has its own fields. None is ever missing, except the two of a
clock that say when they are there. A field that can be `null` often is: a player
without a deck, or a table between matches. Names and decks can be long and in any
script. A producer can type over a player's name, deck and record, so none of them
has a fixed form.

These fields, and the three functions above, are kept. New ones can be added at any
time, so ignore what you do not know. Before one is removed or changes its meaning,
this page says so. What is not listed here can change without notice.

### match

| Field                      | Type                    | What it is                                                           |
| -------------------------- | ----------------------- | -------------------------------------------------------------------- |
| `event`                    | `string \| null`        | The event's name                                                     |
| `commentators`             | `string[]`              | Up to four names                                                     |
| `match`                    | `object \| null`        | `null` while the table has no match                                  |
| `match.round`              | `string`                | The round's name. Empty when a producer typed none                   |
| `match.bestOf`             | `1 \| 3 \| 5`           | The first to win `(bestOf + 1) / 2` games wins the match             |
| `match.clock`              | `object \| null`        | `null` unless a clock times this match. See [clocks](#clocks)        |
| `match.clock.kind`         | `"running" \| "paused"` |                                                                      |
| `match.clock.endsAt`       | `number`                | Only while running                                                   |
| `match.clock.remainingMs`  | `number`                | Only while paused                                                    |
| `match.extensionMs`        | `number \| null`        | Extra time given to this match in milliseconds, already in the clock |
| `match.players`            | `object[]`              | Two players, left then right                                         |
| `match.players[].name`     | `string \| null`        |                                                                      |
| `match.players[].deck`     | `string \| null`        | The deck's name                                                      |
| `match.players[].record`   | `string \| null`        | Such as `5-1` or `5-0-1`, or what the producer typed                 |
| `match.players[].life`     | `number`                | Can be negative                                                      |
| `match.players[].gamesWon` | `number`                |                                                                      |

### timer

| Field               | Type                    | What it is                                                              |
| ------------------- | ----------------------- | ----------------------------------------------------------------------- |
| `label`             | `string \| null`        | The round's name, or `Deck building`. `null` when a producer typed none |
| `clock`             | `object \| null`        | `null` while the event's clock is off. See [clocks](#clocks)            |
| `clock.kind`        | `"running" \| "paused"` |                                                                         |
| `clock.endsAt`      | `number`                | Only while running                                                      |
| `clock.remainingMs` | `number`                | Only while paused                                                       |

### commentary

| Field                   | Type                    | What it is                                |
| ----------------------- | ----------------------- | ----------------------------------------- |
| `layout`                | `"bar" \| "nameplates"` | Which of the two commentary links this is |
| `event`                 | `string \| null`        | The event's name                          |
| `round`                 | `string \| null`        | The current round's name                  |
| `commentators`          | `object[]`              | Up to four                                |
| `commentators[].name`   | `string`                |                                           |
| `commentators[].detail` | `string \| null`        | The line under the name, such as a handle |

### standings

| Field                        | Type             | What it is                                                  |
| ---------------------------- | ---------------- | ----------------------------------------------------------- |
| `event`                      | `string \| null` | The event's name                                            |
| `commentators`               | `string[]`       | Up to four names                                            |
| `showDecks`                  | `boolean`        | Whether the producer wants decks shown                      |
| `standings`                  | `object \| null` | `null` until a round is complete                            |
| `standings.round`            | `string`         | The round these standings follow                            |
| `standings.pages`            | `object[][]`     | Pages of up to 16 rows                                      |
| `standings.pages[][].rank`   | `number`         |                                                             |
| `standings.pages[][].name`   | `string \| null` |                                                             |
| `standings.pages[][].deck`   | `string \| null` | The deck's name                                             |
| `standings.pages[][].record` | `string`         | Such as `5-1` or `5-0-1`                                    |
| `standings.timer`            | `object \| null` | `null` while there is one page to show. See [pages](#pages) |
| `standings.timer.seconds`    | `number`         | How long each page stays up                                 |
| `standings.timer.startedAt`  | `number`         | When the first page went up                                 |

### bracket

| Field                                    | Type                 | What it is                                                      |
| ---------------------------------------- | -------------------- | --------------------------------------------------------------- |
| `event`                                  | `string \| null`     | The event's name                                                |
| `commentators`                           | `string[]`           | Up to four names                                                |
| `bracket`                                | `object \| null`     | `null` until the playoff's first round is paired                |
| `bracket.rounds`                         | `string[]`           | The name over each column                                       |
| `bracket.pages`                          | `object[][][]`       | Pages, then columns, then matches from top to bottom            |
| `bracket.pages[][][].bye`                | `boolean`            | Whether the one player here has no opponent                     |
| `bracket.pages[][][].players`            | `(object \| null)[]` | Two seats. `null` until its round is paired, and beside a bye   |
| `bracket.pages[][][].players[].name`     | `string \| null`     |                                                                 |
| `bracket.pages[][][].players[].deck`     | `string \| null`     | The deck's name                                                 |
| `bracket.pages[][][].players[].rank`     | `number \| null`     | The place before the playoff, in the first column only          |
| `bracket.pages[][][].players[].gamesWon` | `number \| null`     | `null` until the match has a result, and for a bye              |
| `bracket.pages[][][].players[].won`      | `boolean \| null`    | `null` until the match has a result                             |
| `bracket.timer`                          | `object \| null`     | `null` while there is one page to show. See [pages](#pages)     |
| `bracket.timer.seconds`                  | `number`             | How long each page stays up                                     |
| `bracket.timer.startedAt`                | `number`             | When the first page went up                                     |
| `bracket.champion`                       | `object \| null`     | `null` until the final is won, or if its winner is disqualified |
| `bracket.champion.name`                  | `string \| null`     |                                                                 |
| `bracket.champion.deck`                  | `string \| null`     | The deck's name                                                 |

### deck

| Field                  | Type             | What it is                                              |
| ---------------------- | ---------------- | ------------------------------------------------------- |
| `event`                | `string \| null` | The event's name                                        |
| `commentators`         | `string[]`       | Up to four names                                        |
| `deck`                 | `object \| null` | `null` while there is no list to show                   |
| `deck.player`          | `string \| null` | The player's name                                       |
| `deck.name`            | `string \| null` | The deck's name                                         |
| `deck.companion`       | `object \| null` |                                                         |
| `deck.companion.name`  | `string`         |                                                         |
| `deck.companion.count` | `number`         | Copies                                                  |
| `deck.companion.image` | `string \| null` | See [card pictures](#card-pictures)                     |
| `deck.main`            | `object[]`       | In the order to lay them out                            |
| `deck.main[].name`     | `string`         |                                                         |
| `deck.main[].count`    | `number`         | Copies                                                  |
| `deck.main[].image`    | `string \| null` | See [card pictures](#card-pictures)                     |
| `deck.side`            | `object[]`       | Without the companion. Empty in draft and sealed events |
| `deck.side[].name`     | `string`         |                                                         |
| `deck.side[].count`    | `number`         | Copies                                                  |
| `deck.side[].image`    | `string \| null` | See [card pictures](#card-pictures)                     |

### card

| Field        | Type             | What it is                          |
| ------------ | ---------------- | ----------------------------------- |
| `card`       | `object \| null` | `null` while no card is chosen      |
| `card.name`  | `string`         |                                     |
| `card.image` | `string`         | See [card pictures](#card-pictures) |

### Clocks

`endsAt` is when the clock reaches zero, in milliseconds since 1970, as in
`Date.now()`. `remainingMs` is what a paused clock had left. It is below zero in
overtime. `clockText` handles both. Work out the time on every tick instead of
counting down, because OBS slows timers in hidden sources.

### Pages

Standings and brackets can have more pages than fit on screen. When the producer
lets them turn by themselves, `pages` holds the ones to turn between, from the first
up to the last the producer chose and never more than eight, and `timer` says when.
Otherwise `pages` holds only the one to show. Either way there can be more players
than you get.

```js
const page =
  standings.pages[pageIndex(standings.timer, standings.pages.length)];
```

### Card pictures

Addresses of whole cards on Scryfall. Its
[rules](https://scryfall.com/docs/api/images) forbid cropping, stretching or
recoloring them, or covering the artist and copyright line at the bottom. Load all
of a deck's pictures before you show it, and show the name where `image` is `null`
or does not load.
