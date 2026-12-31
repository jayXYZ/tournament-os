import { BOTTOM_BAR, BottomBar } from "./bottom-bar";
import { FitText } from "./fit-text";
import { Logo } from "./logo";
import { backdrop } from "./palettes";
import { usePage } from "./use-page";
import type { StandingsData } from "./data";
import type { Palette } from "./palettes";
import type { ReactNode } from "react";

// Braun Dark standings, ported from ManaStream. Covers the whole picture.
const TOP_BAR = 120;
const SIDE = 140;
const ROW = 48;
const LOGO = 300;

export function StandingsOverlay({
  data,
  palette,
}: {
  data: StandingsData;
  palette: Palette;
}) {
  const { standings } = data;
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
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          gap: 20,
          boxSizing: "border-box",
          height: TOP_BAR,
          padding: `28px ${SIDE}px 0`,
          paddingRight: palette.logo ? SIDE + LOGO + 20 : SIDE,
          borderBottom: `1px solid ${palette.rule}`,
        }}
      >
        {data.event && (
          <FitText
            max={56}
            min={30}
            style={{ flex: "0 1 auto", fontWeight: 600, lineHeight: 1.15 }}
          >
            {data.event}
          </FitText>
        )}
        {standings && (
          <div
            style={{
              flex: "none",
              color: palette.accent,
              fontSize: 22,
              fontWeight: 500,
              letterSpacing: "0.18em",
              textTransform: "uppercase",
            }}
          >
            After {standings.round}
          </div>
        )}
        {palette.logo && (
          <Logo
            images={[palette.logo]}
            style={{
              position: "absolute",
              top: 16,
              right: SIDE,
              width: LOGO,
              height: TOP_BAR - 32,
              objectPosition: "right",
            }}
          />
        )}
      </div>
      {standings && (
        <Table
          palette={palette}
          showDecks={data.showDecks}
          standings={standings}
        />
      )}
      <BottomBar
        commentators={data.commentators}
        images={palette.sponsors}
        palette={palette}
      />
    </div>
  );
}

function Table({
  palette,
  showDecks,
  standings: { pages, timer },
}: {
  palette: Palette;
  showDecks: boolean;
  standings: NonNullable<StandingsData["standings"]>;
}) {
  const rows = pages[usePage(timer, pages.length)];
  const line = {
    display: "grid",
    gridTemplateColumns: showDecks
      ? "124px minmax(0, 1fr) minmax(0, 1fr) 194px"
      : "124px minmax(0, 1fr) 194px",
    alignItems: "center",
    boxSizing: "border-box",
    borderBottom: `1px solid ${palette.rule}`,
  } as const;
  return (
    <div
      style={{
        position: "absolute",
        inset: `${TOP_BAR}px ${SIDE}px ${BOTTOM_BAR}px`,
        paddingTop: 28,
      }}
    >
      <div
        style={{
          ...line,
          height: 32,
          color: palette.muted,
          fontSize: 13,
          fontWeight: 500,
          letterSpacing: "0.25em",
          textTransform: "uppercase",
        }}
      >
        <Cell>Rank</Cell>
        <Cell>Name</Cell>
        {showDecks && <Cell>Deck</Cell>}
        <Cell end>Record</Cell>
      </div>
      {rows.map(({ deck, name, rank, record }, index) => (
        <div
          key={index}
          style={{
            ...line,
            height: ROW,
            background: index % 2 === 1 ? palette.stripe : undefined,
            fontVariantNumeric: "tabular-nums",
            fontWeight: 500,
          }}
        >
          <Cell>
            <span style={{ fontSize: 28, fontWeight: 600 }}>
              {String(rank).padStart(2, "0")}
            </span>
          </Cell>
          <Cell>
            <FitText max={28} min={20} style={{ lineHeight: 1.3 }}>
              {name ?? ""}
            </FitText>
          </Cell>
          {showDecks && (
            <Cell>
              <FitText
                max={24}
                min={18}
                style={{
                  color: palette.muted,
                  fontWeight: 400,
                  letterSpacing: "0.01em",
                  lineHeight: 1.3,
                }}
              >
                {deck ?? ""}
              </FitText>
            </Cell>
          )}
          <Cell end>
            <span style={{ fontSize: 28, letterSpacing: "0.02em" }}>
              {record}
            </span>
          </Cell>
        </div>
      ))}
    </div>
  );
}

function Cell({ children, end }: { children: ReactNode; end?: boolean }) {
  return (
    <div
      style={{
        minWidth: 0,
        padding: "0 12px",
        textAlign: end ? "right" : "left",
      }}
    >
      {children}
    </div>
  );
}
