import { BOTTOM_BAR, BottomBar } from "./bottom-bar";
import { CARD_RATIO, COMPANION, CardPicture } from "./card-picture";
import { FitText } from "./fit-text";
import { Logo } from "./logo";
import { backdrop } from "./palettes";
import { usePictures } from "./use-pictures";
import type { DeckData } from "./data";
import type { Palette } from "./palettes";

// Braun Dark deck, ported from ManaStream. Covers the whole picture. Every
// card is shown whole and at one size, as large as the deck allows.
const WIDTH = 1920;
const HEIGHT = 1080;
const TOP_BAR = 94;
const MARGIN = 24;
const PADDING = 16;
const TITLE = 32;
const GAP = 8;
const LARGEST = 320;
const LOGO = 260;
// What the title and count over the sideboard need.
const SIDE_LEAST = 160;

type Deck = NonNullable<DeckData["deck"]>;
type Card = Deck["main"][number] & { companion?: boolean };

const boardHeight =
  HEIGHT - TOP_BAR - BOTTOM_BAR - MARGIN * 2 - PADDING * 2 - TITLE;

// Both boards use as many rows, so the rows that give the largest card.
export function fitDeck(main: number, side: number) {
  const across =
    WIDTH - MARGIN * 2 - PADDING * 2 - (side ? MARGIN + PADDING * 2 : 0);
  let best = { columns: 1, sideColumns: 0, width: 0 };
  for (let rows = 1; rows <= Math.max(main, side, 1); rows++) {
    const columns = Math.max(1, Math.ceil(main / rows));
    const sideColumns = Math.ceil(side / rows);
    const gaps = columns - 1 + Math.max(0, sideColumns - 1);
    const width = Math.floor(
      Math.min(
        LARGEST,
        (across - gaps * GAP) / (columns + sideColumns),
        side ? (across - SIDE_LEAST - (columns - 1) * GAP) / columns : LARGEST,
        (boardHeight - (rows - 1) * GAP) / rows / CARD_RATIO,
      ),
    );
    if (width > best.width) best = { columns, sideColumns, width };
  }
  return best;
}

export function DeckOverlay({
  data,
  palette,
}: {
  data: DeckData;
  palette: Palette;
}) {
  const shown = usePictures(data.deck, ({ companion, main, side }) =>
    [...(companion ? [companion] : []), ...main, ...side].map(
      ({ image }) => image,
    ),
  );
  const deck = shown?.value;
  return (
    <div
      style={{
        position: "relative",
        width: WIDTH,
        height: HEIGHT,
        overflow: "hidden",
        ...backdrop(palette),
        color: palette.text,
        fontFamily: palette.font,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 24,
          boxSizing: "border-box",
          height: TOP_BAR,
          padding: "16px 40px 0",
          paddingRight: palette.logo ? 40 + LOGO + 24 : 40,
          borderBottom: `1px solid ${palette.rule}`,
        }}
      >
        {deck?.player && (
          <FitText
            max={52}
            min={30}
            style={{ flex: "0 1 auto", fontWeight: 600, lineHeight: 1.2 }}
          >
            {deck.player}
          </FitText>
        )}
        {deck?.name && (
          <FitText
            max={36}
            min={22}
            style={{
              flex: "0 1 auto",
              color: palette.accent,
              fontWeight: 500,
              lineHeight: 1.2,
            }}
          >
            {deck.name}
          </FitText>
        )}
        {palette.logo && (
          <Logo
            images={[palette.logo]}
            style={{
              position: "absolute",
              top: 10,
              right: 40,
              width: LOGO,
              height: TOP_BAR - 20,
              objectPosition: "right",
            }}
          />
        )}
      </div>
      {deck && <Boards deck={deck} loaded={shown.loaded} palette={palette} />}
      <BottomBar
        commentators={data.commentators}
        event={data.event}
        images={palette.sponsors}
        palette={palette}
      />
    </div>
  );
}

function Boards({
  deck: { companion, main, side },
  loaded,
  palette,
}: {
  deck: Deck;
  loaded: ReadonlyMap<string, unknown>;
  palette: Palette;
}) {
  const others: Array<Card> = companion
    ? [{ ...companion, companion: true }, ...side]
    : side;
  const { columns, sideColumns, width } = fitDeck(main.length, others.length);
  const board = { loaded, palette, width };
  return (
    <div
      style={{
        position: "absolute",
        inset: `${TOP_BAR + MARGIN}px ${MARGIN}px ${BOTTOM_BAR + MARGIN}px`,
        display: "flex",
        gap: MARGIN,
      }}
    >
      <Board {...board} cards={main} columns={columns} title="Main deck" />
      {others.length > 0 && (
        <Board
          {...board}
          cards={others}
          columns={sideColumns}
          title={side.length ? "Sideboard" : COMPANION}
        />
      )}
    </div>
  );
}

function Board({
  cards,
  columns,
  loaded,
  palette,
  title,
  width,
}: {
  cards: Array<Card>;
  columns: number;
  loaded: ReadonlyMap<string, unknown>;
  palette: Palette;
  title: string;
  width: number;
}) {
  return (
    <div
      style={{
        // The main deck takes the room the cards leave.
        flex: title === "Main deck" ? 1 : "none",
        boxSizing: "border-box",
        minWidth: SIDE_LEAST + PADDING * 2,
        padding: PADDING - 1,
        border: `1px solid ${palette.rule}`,
        background: palette.raised,
      }}
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          height: TITLE,
          color: palette.muted,
          fontSize: 14,
          fontWeight: 500,
          letterSpacing: "0.18em",
          lineHeight: "20px",
          textTransform: "uppercase",
          whiteSpace: "nowrap",
        }}
      >
        <span>{title}</span>
        {title !== COMPANION && (
          <span>{cards.reduce((total, { count }) => total + count, 0)}</span>
        )}
      </div>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: `repeat(${columns}, ${width}px)`,
          gap: GAP,
          justifyContent: "center",
        }}
      >
        {cards.map(({ companion, count, image, name }) => (
          <CardPicture
            key={`${name}${companion}`}
            image={image}
            loaded={loaded}
            mark={companion ? COMPANION : count > 1 && count}
            name={name}
            palette={palette}
            width={width}
          />
        ))}
      </div>
    </div>
  );
}
