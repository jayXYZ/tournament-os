import { useState } from "react";
import { layerFiles } from "@paper-pairings/shared/broadcast-look";
import { usePictures } from "./use-pictures";
import type { Look } from "./data";

export const BUILT_IN: Look = { kind: "palette" };

const files = (look: Look) => {
  if (look.kind === "template") return layerFiles(look.layers);
  if (look.kind === "palette") return { images: [], fonts: [] };
  const { background, font, logo, sponsors } = look;
  return { images: [background, logo, ...sponsors], fonts: [font] };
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
export function useLook(look: Look | null): Shown | null {
  // After a refresh the first is the saved one. It goes up before a newer one
  // starts to load, because that may never finish.
  const [first, setFirst] = useState(look);
  const [started, setStarted] = useState(false);
  if (look && !first) setFirst(look);
  const next = usePictures(
    look && !started ? (first ?? look) : look,
    (value) => files(value).images,
    (value) => files(value).fonts,
  );
  if (next && !started) setStarted(true);
  const [last, setLast] = useState<Shown | null>(null);
  const whole = look && (next && isWhole(next) ? next : last);
  if (whole !== last) setLast(whole);
  return whole ?? (next && PLAIN);
}
