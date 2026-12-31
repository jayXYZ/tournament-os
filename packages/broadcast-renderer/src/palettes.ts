import type { OutputData, ThemeLook } from "./data";
import type { CSSProperties } from "react";

export type Palette = {
  surface: string;
  raised: string;
  text: string;
  muted: string;
  accent: string;
  rule: string;
  stripe: string;
  frame: string;
  font: string;
  logo: string | null;
  sponsors: Array<string>;
  // Behind the overlays that cover the whole picture.
  background: string | null;
};

export const FONT = "'Instrument Sans Variable', 'Helvetica Neue', sans-serif";
const plain = { font: FONT, logo: null, sponsors: [], background: null };

// ManaStream's Braun Dark colors.
export const palettes: Record<OutputData["palette"], Palette> = {
  dark: {
    surface: "#1C1B19",
    raised: "#222120",
    text: "#D4CFC5",
    muted: "#918A84",
    accent: "#E8642C",
    rule: "rgba(210,200,185,0.18)",
    stripe: "rgba(210,200,185,0.025)",
    frame: "#8A8378",
    ...plain,
  },
  maroon: {
    surface: "#2A1416",
    raised: "#341A1D",
    text: "#ECDDD2",
    muted: "#A89189",
    accent: "#D9A64A",
    rule: "rgba(236,221,210,0.18)",
    stripe: "rgba(236,221,210,0.025)",
    frame: "#8C6B68",
    ...plain,
  },
};

// Marks the address of a font that has to fit the built-in layouts. A template
// can use the same file at its own size.
export const THEME_FONT = "#theme";
export const themeFont = (url: string | null) => url && url + THEME_FONT;

// The name an uploaded font is loaded under (use-pictures.ts).
export const fontName = (url: string) => `upload-${url.replace(/\W+/g, "-")}`;
export const fontFamily = (url: string | null) =>
  url === null ? FONT : `'${fontName(url)}', ${FONT}`;

// The lines and panels come from the four chosen colors, in Braun Dark's
// proportions. A picture that has not loaded leaves its place empty.
export function themePalette(
  { background, colors, font, logo, sponsors }: ThemeLook,
  loaded: ReadonlyMap<string, unknown>,
): Palette {
  const drawn = (url: string | null) => (url && loaded.has(url) ? url : null);
  const { accent, background: surface, muted, text } = colors;
  const mix = (share: number, into: string) =>
    `color-mix(in srgb, ${text} ${share}%, ${into})`;
  return {
    surface,
    raised: mix(3, surface),
    text,
    muted,
    accent,
    rule: mix(18, "transparent"),
    stripe: mix(2.5, "transparent"),
    frame: mix(60, surface),
    font: fontFamily(themeFont(font)),
    logo: drawn(logo),
    sponsors: sponsors.filter(drawn),
    background: drawn(background),
  };
}

export const backdrop = ({ background, surface }: Palette): CSSProperties => ({
  background: background
    ? `url("${background}") center / cover ${surface}`
    : surface,
});
