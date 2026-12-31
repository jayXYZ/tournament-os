import { BOTTOM_BAR, BottomBar } from "./bottom-bar";
import { FitText } from "./fit-text";
import { backdrop } from "./palettes";
import { usePage } from "./use-page";
import type { BracketData } from "./data";
import type { Palette } from "./palettes";
import type { CSSProperties } from "react";

// Braun Dark bracket, ported from ManaStream and drawn for one to four rounds.
// Covers the whole picture.
const HEADER = 34;
// Room for four digits, the largest field there is.
const RANKS = 96;

// A fourth round doubles the matches in the first column, so its rows are
// tighter.
const roomy = { slot: 78, gap: 34, space: 70, name: 28, deck: 19, score: 72 };
const tight = { slot: 46, gap: 16, space: 44, name: 22, deck: 14, score: 48 };
const COLUMN_WIDTHS = [
  [760],
  [620, 620],
  [620, 406, 406],
  [390, 390, 390, 390],
];
type Sizes = typeof roomy;

type Bracket = NonNullable<BracketData["bracket"]>;
type Match = Bracket["pages"][number][number][number];
type Player = NonNullable<Match["players"][number]>;

export function BracketOverlay({
  data,
  palette,
}: {
  data: BracketData;
  palette: Palette;
}) {
  return (
    <div
      style={{
        position: "relative",
        width: 1920,
        height: 1080,
        overflow: "hidden",
        ...backdrop(palette),
        color: palette.text,
        fontFamily: palette.font,
      }}
    >
      {data.bracket && <Rounds bracket={data.bracket} palette={palette} />}
      <BottomBar
        commentators={data.commentators}
        event={data.event}
        images={[palette.logo, ...palette.sponsors].filter(
          (url) => url !== null,
        )}
        palette={palette}
      />
    </div>
  );
}

function Rounds({
  bracket: { champion, pages, rounds, timer },
  palette,
}: {
  bracket: Bracket;
  palette: Palette;
}) {
  const columns = pages[usePage(timer, pages.length)];
  const sizes = columns.length > 3 ? tight : roomy;
  const widths = COLUMN_WIDTHS[columns.length - 1];
  // A bracket that opened the event has no standings to take ranks from.
  const ranks = pages.some(([first]) =>
    first.some((match) =>
      match.players.some((player) => player && player.rank !== null),
    ),
  )
    ? RANKS
    : 0;
  const matchHeight = sizes.slot * 2 + 2;
  const step = matchHeight + sizes.gap;
  const height = columns[0].length * step - sizes.gap;
  return (
    <div
      style={{
        position: "absolute",
        inset: `0 0 ${BOTTOM_BAR}px`,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: sizes.space,
      }}
    >
      {columns.map((matches, column) => {
        const inset = column === 0 ? ranks : 0;
        // Each match sits halfway between the two that feed it.
        const top = (index: number) =>
          ((2 ** column - 1) / 2 + index * 2 ** column) * step;
        return (
          <div
            key={column}
            style={{ flex: "none", width: widths[column] + inset }}
          >
            <div
              style={{
                boxSizing: "border-box",
                height: HEADER,
                marginBottom: 28,
                paddingLeft: inset,
                borderBottom: `1px solid ${palette.rule}`,
                color: palette.muted,
                fontSize: 13,
                fontWeight: 500,
                letterSpacing: "0.25em",
                textTransform: "uppercase",
              }}
            >
              {rounds[column]}
            </div>
            <div style={{ position: "relative", height }}>
              {matches.map((match, index) => (
                <div
                  key={index}
                  style={{
                    position: "absolute",
                    top: top(index),
                    left: 0,
                    right: 0,
                    display: "flex",
                  }}
                >
                  {inset > 0 && (
                    <Ranks palette={palette} match={match} sizes={sizes} />
                  )}
                  <MatchBox palette={palette} match={match} sizes={sizes} />
                </div>
              ))}
              {champion && column === columns.length - 1 && (
                <Champion
                  champion={champion}
                  left={inset}
                  palette={palette}
                  sizes={sizes}
                  top={top(0) + matchHeight + sizes.gap + 16}
                />
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Ranks({
  match,
  palette,
  sizes,
}: {
  match: Match;
  palette: Palette;
  sizes: Sizes;
}) {
  return (
    <div style={{ flex: "none", width: RANKS, paddingTop: 1 }}>
      {match.players.map((player, side) => (
        <div
          key={side}
          style={{
            height: sizes.slot,
            paddingRight: 20,
            color: palette.accent,
            fontSize: sizes.name,
            fontVariantNumeric: "tabular-nums",
            fontWeight: 600,
            lineHeight: `${sizes.slot}px`,
            textAlign: "right",
          }}
        >
          {player?.rank}
        </div>
      ))}
    </div>
  );
}

function MatchBox({
  match,
  palette,
  sizes,
}: {
  match: Match;
  palette: Palette;
  sizes: Sizes;
}) {
  return (
    <div
      style={{
        flex: 1,
        minWidth: 0,
        border: `1px solid ${palette.rule}`,
        background: palette.raised,
      }}
    >
      {match.players.map((player, side) => (
        <div
          key={side}
          style={{
            display: "flex",
            boxSizing: "border-box",
            height: sizes.slot,
            borderTop: side > 0 ? `1px solid ${palette.rule}` : undefined,
          }}
        >
          {player ? (
            <Slot palette={palette} player={player} sizes={sizes} />
          ) : (
            match.bye && (
              <div
                style={{
                  padding: "0 20px",
                  color: palette.muted,
                  fontSize: sizes.deck,
                  letterSpacing: "0.01em",
                  lineHeight: `${sizes.slot - 1}px`,
                }}
              >
                Bye
              </div>
            )
          )}
        </div>
      ))}
    </div>
  );
}

function Slot({
  palette,
  player,
  sizes,
}: {
  palette: Palette;
  player: Player;
  sizes: Sizes;
}) {
  const opacity = player.won === false ? 0.45 : 1;
  return (
    <>
      <PlayerText
        palette={palette}
        player={player}
        sizes={sizes}
        style={{ opacity }}
      />
      {player.gamesWon !== null && (
        <div
          style={{
            display: "grid",
            flex: "none",
            placeContent: "center",
            width: sizes.score,
            borderLeft: `1px solid ${palette.rule}`,
            fontSize: sizes.name,
            fontVariantNumeric: "tabular-nums",
            fontWeight: 600,
          }}
        >
          <span style={{ opacity }}>{player.gamesWon}</span>
        </div>
      )}
    </>
  );
}

function PlayerText({
  palette,
  player,
  sizes,
  style,
}: {
  palette: Palette;
  player: Pick<Player, "name" | "deck">;
  sizes: Sizes;
  style?: CSSProperties;
}) {
  return (
    <div
      style={{
        display: "flex",
        flex: 1,
        flexDirection: "column",
        justifyContent: "center",
        minWidth: 0,
        padding: "0 20px",
        ...style,
      }}
    >
      <FitText
        max={sizes.name}
        min={Math.round(sizes.name * 0.7)}
        style={{ fontWeight: 600, lineHeight: 1.15 }}
      >
        {player.name ?? ""}
      </FitText>
      {player.deck && (
        <FitText
          max={sizes.deck}
          min={Math.min(sizes.deck, 14)}
          style={{
            color: palette.muted,
            letterSpacing: "0.01em",
            lineHeight: 1.2,
          }}
        >
          {player.deck}
        </FitText>
      )}
    </div>
  );
}

function Champion({
  champion,
  left,
  palette,
  sizes,
  top,
}: {
  champion: NonNullable<Bracket["champion"]>;
  left: number;
  palette: Palette;
  sizes: Sizes;
  top: number;
}) {
  return (
    <div
      style={{
        position: "absolute",
        top,
        left,
        right: 0,
        border: `1px solid ${palette.accent}`,
        background: palette.raised,
      }}
    >
      <div
        style={{
          padding: "0 20px",
          borderBottom: `1px solid ${palette.rule}`,
          color: palette.accent,
          fontSize: 13,
          fontWeight: 500,
          letterSpacing: "0.25em",
          lineHeight: "34px",
          textTransform: "uppercase",
        }}
      >
        Champion
      </div>
      <div style={{ display: "flex", height: sizes.slot }}>
        <PlayerText palette={palette} player={champion} sizes={sizes} />
      </div>
    </div>
  );
}
