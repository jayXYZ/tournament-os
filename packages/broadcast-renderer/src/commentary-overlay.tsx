import { FitText } from "./fit-text";
import { Logo } from "./logo";
import type { CommentaryData } from "./data";
import type { Palette } from "./palettes";

// Braun Dark commentary, ported from ManaStream: one bar across the bottom, or
// a nameplate in each corner. Everything else is see-through.
const MARGIN = 40;
const BAR_WIDTHS = [640, 1200, 1560, 1840];
const PLATE_WIDTH = 440;
const LOGO = 200;

type Commentator = CommentaryData["commentators"][number];

type Props = { data: CommentaryData; palette: Palette };

export function CommentaryOverlay({ data, palette }: Props) {
  if (data.commentators.length === 0) return null;
  return (
    <div
      style={{
        position: "relative",
        width: 1920,
        height: 1080,
        overflow: "hidden",
        fontFamily: palette.font,
      }}
    >
      {data.layout === "bar" ? (
        <Bar data={data} palette={palette} />
      ) : (
        <Nameplates data={data} palette={palette} />
      )}
    </div>
  );
}

function Bar({ data, palette }: Props) {
  const { length } = data.commentators;
  const width = Math.min(
    BAR_WIDTHS[3],
    BAR_WIDTHS[length - 1] + (palette.logo ? LOGO : 0),
  );
  const label = {
    color: palette.muted,
    fontWeight: 500,
    letterSpacing: "0.25em",
    textTransform: "uppercase",
  } as const;
  return (
    <div
      style={{
        position: "absolute",
        bottom: MARGIN,
        left: (1920 - width) / 2,
        boxSizing: "border-box",
        width,
        border: `1px solid ${palette.frame}`,
        background: palette.surface,
        boxShadow: "0 4px 40px rgba(0,0,0,0.5)",
      }}
    >
      <div style={{ display: "flex", height: 120 }}>
        {data.commentators.map(({ detail, name }, index) => (
          <div
            key={index}
            style={{
              display: "flex",
              flex: 1,
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              // The logo sits in the middle, with the odd name on its left.
              order: index < length / 2 ? 0 : 2,
              minWidth: 0,
              padding: "0 24px",
              borderLeft: index > 0 ? `1px solid ${palette.rule}` : undefined,
            }}
          >
            <FitText
              max={40}
              min={22}
              style={{
                color: palette.text,
                fontWeight: 500,
                letterSpacing: "-0.01em",
                lineHeight: 1.2,
              }}
            >
              {name}
            </FitText>
            {detail && (
              <FitText
                max={20}
                min={14}
                style={{ color: palette.muted, letterSpacing: "0.02em" }}
              >
                {detail}
              </FitText>
            )}
          </div>
        ))}
        {palette.logo && (
          <Logo
            images={[palette.logo]}
            style={{
              flex: "none",
              order: 1,
              boxSizing: "border-box",
              width: LOGO,
              height: 120,
              padding: 12,
              borderLeft: `1px solid ${palette.rule}`,
            }}
          />
        )}
      </div>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 32,
          height: 28,
          padding: "0 36px",
          borderTop: `1px solid ${palette.rule}`,
          background: palette.raised,
        }}
      >
        <FitText max={10} min={8} style={label}>
          {data.round ?? ""}
        </FitText>
        <FitText max={10} min={8} style={label}>
          {data.event ?? ""}
        </FitText>
      </div>
    </div>
  );
}

// The first name goes left and the second right. More stack above them.
function Nameplates({ data, palette }: Props) {
  return ([0, 1] as const).map((side) => (
    <div
      key={side}
      style={{
        position: "absolute",
        bottom: MARGIN,
        [side === 0 ? "left" : "right"]: MARGIN,
        display: "flex",
        flexDirection: "column-reverse",
        gap: 16,
      }}
    >
      {data.commentators
        .filter((_, index) => index % 2 === side)
        .map((commentator, index) => (
          <Nameplate
            key={index}
            commentator={commentator}
            mirrored={side === 1}
            palette={palette}
          />
        ))}
    </div>
  ));
}

function Nameplate({
  commentator: { detail, name },
  mirrored,
  palette,
}: {
  commentator: Commentator;
  mirrored: boolean;
  palette: Palette;
}) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        boxSizing: "border-box",
        width: PLATE_WIDTH,
        height: 100,
        border: `1px solid ${palette.frame}`,
        borderBottom: `4px solid ${palette.raised}`,
        outline: `1px solid ${palette.frame}`,
        outlineOffset: -1,
        background: palette.surface,
        boxShadow: "0 4px 24px rgba(0,0,0,0.4)",
        textAlign: mirrored ? "right" : "left",
      }}
    >
      <div
        style={{
          display: "flex",
          flexDirection: mirrored ? "row-reverse" : "row",
          alignItems: "center",
          gap: 10,
          padding: "10px 20px 2px",
        }}
      >
        <span
          style={{
            color: palette.muted,
            fontSize: 10,
            fontWeight: 500,
            letterSpacing: "0.25em",
            textTransform: "uppercase",
          }}
        >
          Commentary
        </span>
        <div style={{ flex: 1, height: 1, background: palette.accent }} />
        <div
          style={{
            width: 4,
            height: 4,
            borderRadius: "50%",
            background: palette.accent,
          }}
        />
      </div>
      <div
        style={{
          display: "flex",
          flex: 1,
          flexDirection: "column",
          justifyContent: "center",
          minWidth: 0,
          padding: "0 20px",
        }}
      >
        <FitText
          max={28}
          min={18}
          style={{
            color: palette.text,
            fontWeight: 500,
            letterSpacing: "-0.01em",
            lineHeight: 1.2,
          }}
        >
          {name}
        </FitText>
        {detail && (
          <FitText
            max={13}
            min={11}
            style={{ color: palette.muted, letterSpacing: "0.02em" }}
          >
            {detail}
          </FitText>
        )}
      </div>
    </div>
  );
}
