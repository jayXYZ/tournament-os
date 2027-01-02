// Writes the icon font Android uses, keeping only the glyphs listed in
// src/lib/android-symbols.ts. Needs hb-subset (`brew install harfbuzz`).
// The result is a modified Material Symbols, under the Apache 2.0 license in
// assets/fonts/LICENSE_MATERIAL_SYMBOLS.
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
