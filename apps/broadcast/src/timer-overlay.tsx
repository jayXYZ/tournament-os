import { Clock } from "./clock";
import { FitText } from "./fit-text";
import { FONT, palettes } from "./palettes";
import type { TimerData } from "./output";

// The event's clock on its own, for a break screen or a corner of a wide shot.
export function TimerOverlay({ data }: { data: TimerData }) {
  if (!data.clock) return null;
  const palette = palettes[data.palette];
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        boxSizing: "border-box",
        width: 640,
        height: 240,
        padding: "0 32px",
        border: `1px solid ${palette.frame}`,
        background: palette.surface,
        fontFamily: FONT,
      }}
    >
      {data.label && (
        <FitText
          max={26}
          min={16}
          style={{
            color: palette.muted,
            fontWeight: 500,
            letterSpacing: "0.15em",
            textTransform: "uppercase",
          }}
        >
          {data.label}
        </FitText>
      )}
      <div
        style={{
          fontSize: 120,
          fontWeight: 600,
          letterSpacing: "-0.02em",
          lineHeight: 1.05,
        }}
      >
        <Clock clock={data.clock} palette={palette} />
      </div>
      <div
        style={{
          width: 48,
          height: 3,
          marginTop: 12,
          borderRadius: 1,
          background: palette.accent,
        }}
      />
    </div>
  );
}
