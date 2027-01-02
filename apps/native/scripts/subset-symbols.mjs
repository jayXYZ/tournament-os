// Writes the icon font Android uses, keeping only the glyphs listed in
// src/lib/android-symbols.ts. Needs hb-subset (`brew install harfbuzz`).
// Material Symbols is licensed under Apache 2.0.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { join } from "node:path";
import { androidSymbols } from "../src/lib/android-symbols.ts";

const root = join(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const font =
  require.resolve("@expo-google-fonts/material-symbols/400Regular/MaterialSymbols_400Regular.ttf");
execFileSync(
  "hb-subset",
  [
    font,
    `--unicodes=${Object.values(androidSymbols)
      .map((code) => code.toString(16))
      .join(",")}`,
    `--output-file=${join(root, "assets/fonts/material-symbols.ttf")}`,
  ],
  { stdio: "inherit" },
);
