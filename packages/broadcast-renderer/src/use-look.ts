import { useEffect, useState } from "react";
import { layerFiles } from "@paper-pairings/shared/broadcast-look";
import { themeFont } from "./palettes";
import { LONGEST_WAIT_MS, usePictures } from "./use-pictures";
import type { Look } from "./data";

export const BUILT_IN: Look = { kind: "palette" };

const files = (look: Look) => {
  if (look.kind === "template") return layerFiles(look.layers);
  if (look.kind === "palette") return { images: [], fonts: [] };
  const { background, font, logo, sponsors } = look;
  return { images: [background, logo, ...sponsors], fonts: [themeFont(font)] };
};

type Shown = { value: Look; loaded: ReadonlyMap<string, unknown> };
const PLAIN: Shown = { value: BUILT_IN, loaded: new Map() };

const isWhole = ({ loaded, value }: Shown) => {
  const { fonts, images } = files(value);
  return [...fonts, ...images].every((url) => url === null || loaded.has(url));
};

// The look to draw. A new one goes up only with all its files, and a missing
// one is tried again behind the last look, so a failed download never leaves a
// hole on stream. Without a last look, the built-in one stands in.
export function useLook(look: Look | null, saved: Look | null): Shown | null {
  // After a refresh, the saved one goes up before the live one starts to load,
  // because that may never finish.
  const [started, setStarted] = useState(false);
  const next = usePictures(
    look && saved && !started ? saved : look,
    (value) => files(value).images,
    (value) => files(value).fonts,
  );
  if (next && !started) setStarted(true);
  const [last, setLast] = useState<Shown | null>(null);
  const whole = look && (next && isWhole(next) ? next : last);
  if (whole !== last) setLast(whole);
  // Its own limit, since every new look starts the one for its files again.
  const waiting = look !== null && !whole;
  const [late, setLate] = useState(false);
  useEffect(() => {
    if (!waiting) return;
    const limit = setTimeout(() => setLate(true), LONGEST_WAIT_MS);
    return () => {
      clearTimeout(limit);
      setLate(false);
    };
  }, [waiting]);
  return whole ?? (look && (next || late) ? PLAIN : null);
}
