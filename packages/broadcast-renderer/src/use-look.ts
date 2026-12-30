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

// Whether every file of a look is here, so it can be drawn again offline.
export const isWhole = (look: Look, loaded: ReadonlyMap<string, unknown>) => {
  const { fonts, images } = files(look);
  return [...fonts, ...images].every((url) => url === null || loaded.has(url));
};

// The look to draw. A new one waits for its files behind the last one, and the
// match, clock and life totals keep moving meanwhile.
export const useLook = (look: Look | null) =>
  usePictures(
    look,
    (next) => files(next).images,
    (next) => files(next).fonts,
  );
