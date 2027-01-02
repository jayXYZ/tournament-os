import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { androidSymbols } from "@/lib/android-symbols";

// Code points in the font's format 4 character map.
function codePoints(font: Buffer) {
  const tables = Array.from({ length: font.readUInt16BE(4) }, (_, i) => {
    const at = 12 + i * 16;
    return [font.toString("latin1", at, at + 4), font.readUInt32BE(at + 8)];
  });
  const cmap = Number(Object.fromEntries(tables).cmap);
  const codes = new Set<number>();
  for (let i = 0; i < font.readUInt16BE(cmap + 2); i++) {
    const map = cmap + font.readUInt32BE(cmap + 8 + i * 8);
    if (font.readUInt16BE(map) !== 4) continue;
    const size = font.readUInt16BE(map + 6);
    for (let at = map + 14; at < map + 14 + size; at += 2)
      for (
        let code = font.readUInt16BE(at + size + 2);
        code <= font.readUInt16BE(at) && code < 0xffff;
        code++
      )
        codes.add(code);
  }
  return codes;
}

test("the Android icon font has every icon the app names", () => {
  const font = readFileSync(
    join(import.meta.dirname, "../assets/fonts/material-symbols.ttf"),
  );
  expect([...codePoints(font)].sort()).toEqual(
    Object.values(androidSymbols).sort(),
  );
});
