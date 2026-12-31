// Native keeps the web theme's paper-white ink on an OLED black canvas.
// app.config.ts and scripts/render-brand-assets.mjs also read this color.
const black = "#000000";

export const palette = {
  background: black,
  foreground: "#EDE9E0",
  card: "#141414",
  secondary: "#262626",
  mutedForeground: "#B8B2A6",
  primary: "#EDE9E0",
  primaryForeground: black,
  border: "rgba(237, 233, 224, 0.16)",
  inputMuted: "rgba(237, 233, 224, 0.07)",
  destructive: "#FF6467",
  destructiveMuted: "rgba(255, 100, 103, 0.20)",
  lifeTopBackground: "#244D69",
  lifeBottomBackground: "#803B43",
} as const;
