import { requiredGameWins } from "@paper-pairings/shared/match-structure";
import { formatTimeExtension } from "@paper-pairings/shared/timer-utils";

import { Clock } from "./clock";
import { FitText } from "./fit-text";
import { Guides } from "./guides";
import { FONT, palettes } from "./palettes";
import type { Zone } from "./guides";
import type { Palette } from "./palettes";
import type { MatchData } from "./output";
import type { CSSProperties, ReactNode } from "react";

// Braun Dark match overlay, ported from ManaStream. Camera areas are real
// holes, so cameras go underneath this source in OBS.
const WIDTH = 1920;
const HEIGHT = 1080;
const TOP_BAR = 120;
const BOTTOM_BAR = 48;
const SIDE = 24;
const GUTTER = 32;
const COLUMN = 300;
const CARD_HEIGHT = Math.round(COLUMN * (1040 / 745));
// Distance from a camera to the line drawn around it.
const FRAME_INSET = 6;

const top = TOP_BAR + GUTTER;
const height = HEIGHT - BOTTOM_BAR - GUTTER - top;
const playerHeight = height - CARD_HEIGHT - GUTTER;
const mainX = SIDE + COLUMN + GUTTER;
const rightX = WIDTH - SIDE - COLUMN;

export const cameras: Array<Zone> = [
  { label: "Left player", x: SIDE, y: top, w: COLUMN, h: playerHeight },
  {
    label: "Table",
    x: mainX,
    y: top,
    w: rightX - GUTTER - mainX,
    h: height,
  },
  { label: "Right player", x: rightX, y: top, w: COLUMN, h: playerHeight },
];

// The whole canvas with each camera cut out of it.
const cutout = [
  `M0 0H${WIDTH}V${HEIGHT}H0Z`,
  ...cameras.map(({ h, w, x, y }) => `M${x} ${y}h${w}v${h}h${-w}Z`),
].join("");

type Player = NonNullable<MatchData["match"]>["players"][number];

export function MatchOverlay({
  data,
  guides,
}: {
  data: MatchData;
  guides: boolean;
}) {
  const palette = palettes[data.palette];
  const { match } = data;
  const [left, right] = match?.players ?? [];
  const wins = match ? requiredGameWins(match.bestOf) : 0;
  const rule = `1px solid ${palette.rule}`;
  return (
    <div
      style={{
        position: "relative",
        width: WIDTH,
        height: HEIGHT,
        overflow: "hidden",
        color: palette.text,
        fontFamily: FONT,
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          background: palette.surface,
          clipPath: `path(evenodd, "${cutout}")`,
        }}
      />
      {cameras.map(({ h, label, w, x, y }) => (
        <div
          key={label}
          style={{
            position: "absolute",
            boxSizing: "border-box",
            left: x - FRAME_INSET,
            top: y - FRAME_INSET,
            width: w + FRAME_INSET * 2,
            height: h + FRAME_INSET * 2,
            border: `1px solid ${palette.frame}`,
          }}
        />
      ))}

      <div
        style={{
          position: "absolute",
          inset: "0 0 auto",
          display: "flex",
          boxSizing: "border-box",
          height: TOP_BAR,
          borderBottom: rule,
        }}
      >
        <Life palette={palette} player={left} />
        <Wins palette={palette} player={left} wins={wins} />
        <Nameplate palette={palette} player={left} />
        <Cell
          style={{
            flexDirection: "column",
            width: 280,
            borderInline: rule,
            padding: "0 12px",
          }}
        >
          {match && (
            <>
              <FitText
                max={14}
                min={10}
                style={{
                  marginBottom: 2,
                  color: palette.muted,
                  fontWeight: 500,
                  letterSpacing: "0.15em",
                  textTransform: "uppercase",
                }}
              >
                {match.extensionMs
                  ? `${match.round} ${formatTimeExtension(match.extensionMs)}`
                  : match.round}
              </FitText>
              {match.clock && (
                <div
                  style={{
                    fontSize: 48,
                    fontWeight: 600,
                    letterSpacing: "-0.02em",
                    lineHeight: 1,
                  }}
                >
                  <Clock clock={match.clock} palette={palette} />
                </div>
              )}
              <div
                style={{
                  width: 24,
                  height: 2,
                  marginTop: 8,
                  borderRadius: 1,
                  background: palette.accent,
                }}
              />
            </>
          )}
        </Cell>
        <Nameplate mirrored palette={palette} player={right} />
        <Wins mirrored palette={palette} player={right} wins={wins} />
        <Life mirrored palette={palette} player={right} />
      </div>

      <div
        style={{
          position: "absolute",
          inset: "auto 0 0",
          display: "flex",
          alignItems: "center",
          gap: 32,
          boxSizing: "border-box",
          height: BOTTOM_BAR,
          padding: "0 40px",
          borderTop: rule,
          color: palette.muted,
        }}
      >
        {data.commentators.length > 0 && (
          <div
            style={{
              display: "flex",
              flex: "0 1 auto",
              alignItems: "center",
              gap: 8,
              minWidth: 0,
            }}
          >
            <Microphone color={palette.accent} />
            <FitText max={14} min={11} style={{ letterSpacing: "0.02em" }}>
              {list(data.commentators)}
            </FitText>
          </div>
        )}
        {data.event && (
          <FitText
            max={10}
            min={8}
            style={{
              flex: "0 1 auto",
              marginLeft: "auto",
              fontWeight: 500,
              letterSpacing: "0.25em",
              textTransform: "uppercase",
            }}
          >
            {data.event}
          </FitText>
        )}
      </div>
      {guides && <Guides zones={cameras} />}
    </div>
  );
}

export function list(names: Array<string>) {
  return names.length < 3
    ? names.join(" & ")
    : `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`;
}

type PlayerProps = {
  mirrored?: boolean;
  palette: Palette;
  player: Player | undefined;
};

function Cell({
  children,
  style,
}: {
  children: ReactNode;
  style: CSSProperties;
}) {
  return (
    <div
      style={{
        display: "flex",
        flex: "none",
        alignItems: "center",
        justifyContent: "center",
        boxSizing: "border-box",
        ...style,
      }}
    >
      {children}
    </div>
  );
}

const inner = (mirrored: boolean | undefined, palette: Palette) => ({
  [mirrored ? "borderLeft" : "borderRight"]: `1px solid ${palette.rule}`,
});

function Life({ mirrored, palette, player }: PlayerProps) {
  return (
    <Cell
      style={{
        width: 200,
        fontSize: 72,
        fontVariantNumeric: "tabular-nums",
        fontWeight: 600,
        letterSpacing: "-0.03em",
        lineHeight: 1,
        ...inner(mirrored, palette),
      }}
    >
      {player?.life}
    </Cell>
  );
}

function Wins({
  mirrored,
  palette,
  player,
  wins,
}: PlayerProps & { wins: number }) {
  return (
    <Cell
      style={{
        flexDirection: "column",
        gap: 8,
        width: 40,
        ...inner(mirrored, palette),
      }}
    >
      {player &&
        Array.from({ length: wins }, (_, game) => {
          const won = game < player.gamesWon;
          return (
            <div
              key={game}
              style={{
                boxSizing: "border-box",
                width: 16,
                height: 16,
                border: `1.5px solid ${won ? palette.text : palette.muted}`,
                borderRadius: "50%",
                background: won ? palette.text : "transparent",
                transition: "background 0.3s ease, border-color 0.3s ease",
              }}
            />
          );
        })}
    </Cell>
  );
}

function Nameplate({ mirrored, palette, player }: PlayerProps) {
  // A record keeps its size beside a long deck name, unless a producer typed
  // something long there too.
  const deck = player?.deck && {
    text: player.deck,
    box: { flex: "0 1 auto" },
  };
  const record = player?.record && {
    text: player.record,
    box: { flex: "none", maxWidth: deck ? "60%" : "100%" },
  };
  const details = (mirrored ? [record, deck] : [deck, record]).filter(
    (detail) => !!detail,
  );
  return (
    <div
      style={{
        display: "flex",
        flex: 1,
        flexDirection: "column",
        alignItems: mirrored ? "flex-end" : "flex-start",
        justifyContent: "center",
        minWidth: 0,
        padding: mirrored ? "0 32px 0 20px" : "0 20px 0 32px",
      }}
    >
      {player?.name && (
        <FitText
          max={38}
          min={22}
          style={{
            fontWeight: 500,
            letterSpacing: "-0.01em",
            lineHeight: 1.2,
          }}
        >
          {player.name}
        </FitText>
      )}
      {details.length > 0 && (
        <div
          // Remounts so both fit again when either changes.
          key={details.map(({ text }) => text).join("|")}
          style={{
            display: "flex",
            justifyContent: mirrored ? "flex-end" : "flex-start",
            gap: 12,
            width: "100%",
            color: palette.muted,
            letterSpacing: "0.02em",
          }}
        >
          {details.map(({ box, text }, index) => (
            <div
              key={index}
              style={{
                display: "flex",
                ...box,
                alignItems: "center",
                gap: 12,
                minWidth: 0,
              }}
            >
              {index > 0 && (
                <span style={{ color: palette.accent, fontSize: 20 }}>|</span>
              )}
              <FitText max={20} min={14}>
                {text}
              </FitText>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Microphone({ color }: { color: string }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth="2"
      strokeLinecap="round"
      style={{ flex: "none" }}
    >
      <rect x="9" y="2" width="6" height="12" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v4" />
    </svg>
  );
}
