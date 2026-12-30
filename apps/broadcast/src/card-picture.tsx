import type { Palette } from "./palettes";
import type { ReactNode } from "react";

// Scryfall's images are whole cards. Its rules forbid covering, cropping or
// stretching the artist and copyright line at the bottom, so a mark on a card
// goes on the art (https://scryfall.com/docs/api/images).
export const CARD_RATIO = 88 / 63;
export const COMPANION = "Companion";

// A card, or its name while there is no picture of it.
export function CardPicture({
  image,
  loaded,
  mark,
  name,
  palette,
  width,
}: {
  image: string | null;
  loaded: ReadonlyMap<string, unknown>;
  mark?: ReactNode;
  name: string;
  palette: Palette;
  width: number;
}) {
  const height = width * CARD_RATIO;
  const drawn = image !== null && loaded.has(image);
  return (
    <div
      data-card={name}
      style={{ position: "relative", flex: "none", width, height }}
    >
      {drawn ? (
        <img
          alt={name}
          decoding="sync"
          src={image}
          style={{
            display: "block",
            width: "100%",
            height: "100%",
            objectFit: "contain",
            borderRadius: width * 0.048,
          }}
        />
      ) : (
        <div
          style={{
            boxSizing: "border-box",
            height: "100%",
            padding: width * 0.08,
            overflow: "hidden",
            border: `1px solid ${palette.frame}`,
            borderRadius: width * 0.048,
            background: palette.surface,
            color: palette.text,
            fontSize: Math.max(12, width * 0.085),
            fontWeight: 600,
            lineHeight: 1.2,
            overflowWrap: "anywhere",
          }}
        >
          {name}
        </div>
      )}
      {mark && (
        <div
          data-mark
          style={{
            position: "absolute",
            right: width * 0.06,
            // Clear of the name when there is no picture.
            bottom: drawn ? height * 0.47 : width * 0.06,
            boxSizing: "border-box",
            minWidth: width * 0.24,
            padding: `${width * 0.02}px ${width * 0.05}px`,
            borderRadius: 4,
            background: palette.surface,
            color: palette.text,
            boxShadow: `0 0 0 1px ${palette.frame}`,
            fontSize:
              mark === COMPANION ? width * 0.1 : Math.max(12, width * 0.14),
            fontVariantNumeric: "tabular-nums",
            fontWeight: 600,
            lineHeight: 1.2,
            textAlign: "center",
          }}
        >
          {mark}
        </div>
      )}
    </div>
  );
}
