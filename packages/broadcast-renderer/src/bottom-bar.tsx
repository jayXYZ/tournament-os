import { FitText } from "./fit-text";
import { Logo } from "./logo";
import type { Palette } from "./palettes";

export const BOTTOM_BAR = 48;

// Who is talking on the left, then the event and the sponsors on the right.
export function BottomBar({
  commentators,
  event = null,
  images = [],
  palette,
}: {
  commentators: Array<string>;
  event?: string | null;
  images?: Array<string>;
  palette: Palette;
}) {
  return (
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
        borderTop: `1px solid ${palette.rule}`,
        color: palette.muted,
      }}
    >
      {commentators.length > 0 && (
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
            {list(commentators)}
          </FitText>
        </div>
      )}
      {event && (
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
          {event}
        </FitText>
      )}
      <Logo
        images={images}
        style={{
          flex: "none",
          width: 160,
          height: 36,
          marginLeft: event ? undefined : "auto",
          objectPosition: "right",
        }}
      />
    </div>
  );
}

export function list(names: Array<string>) {
  return names.length < 3
    ? names.join(" & ")
    : `${names.slice(0, -1).join(", ")} & ${names.at(-1)}`;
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
