import type { OutputData } from "./output";

// ManaStream's Braun Dark colors.
export const palettes: Record<
  OutputData["palette"],
  {
    surface: string;
    raised: string;
    text: string;
    muted: string;
    accent: string;
    rule: string;
    stripe: string;
    frame: string;
  }
> = {
  dark: {
    surface: "#1C1B19",
    raised: "#222120",
    text: "#D4CFC5",
    muted: "#918A84",
    accent: "#E8642C",
    rule: "rgba(210,200,185,0.18)",
    stripe: "rgba(210,200,185,0.025)",
    frame: "#8A8378",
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
  },
};
export type Palette = (typeof palettes)["dark"];

export const FONT = "'Instrument Sans Variable', 'Helvetica Neue', sans-serif";
