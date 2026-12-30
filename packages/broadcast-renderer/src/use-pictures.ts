import { useEffect, useState } from "react";
import { fontName } from "./palettes";

// Long enough for a deck over a venue's internet. Past it, what has arrived
// goes up and the rest shows names.
export const LONGEST_WAIT_MS = 10_000;
const RETRY_MS = 15_000;

async function openImage(url: string) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

const fonts = new Set<string>();
// One file answers for every weight, or the browser would fake bold over it.
async function openFont(url: string) {
  if (fonts.has(url)) return;
  const font = new FontFace(fontName(url), `url("${url}")`, {
    weight: "1 1000",
  });
  await font.load();
  document.fonts.add(font);
  fonts.add(url);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Keeps the last picture up until every image of the next one is here, so a
// card, a deck or a new look never appears half drawn. Null clears at once.
export function usePictures<TValue>(
  next: TValue | null,
  imagesOf: (value: TValue) => Array<string | null>,
  fontsOf: (value: TValue) => Array<string | null> = () => [],
) {
  const [shown, setShown] = useState<{
    value: TValue;
    // Kept, so the browser has no reason to fetch them again.
    loaded: ReadonlyMap<string, unknown>;
  } | null>(null);
  // Every update from the server is a new object, usually with the same cards.
  const key = JSON.stringify(next);
  useEffect(() => {
    if (!next) {
      setShown(null);
      return;
    }
    let current = true;
    let started = false;
    const loaded = new Map<string, unknown>();
    const show = () => {
      if (!current) return;
      started = true;
      setShown({ value: next, loaded: new Map(loaded) });
    };
    const load = async (url: string, open: (url: string) => unknown) => {
      try {
        loaded.set(url, await open(url));
      } catch {
        void wait(RETRY_MS).then(() => {
          if (current) void load(url, open);
        });
        return;
      }
      // It came late, so its name is already up.
      if (started) show();
    };
    const each = (urls: Array<string | null>, open: (url: string) => unknown) =>
      [...new Set(urls)]
        .filter((url): url is string => Boolean(url))
        .map((url) => load(url, open));
    void Promise.race([
      Promise.all([
        ...each(imagesOf(next), openImage),
        ...each(fontsOf(next), openFont),
      ]),
      wait(LONGEST_WAIT_MS),
    ]).then(show);
    return () => {
      current = false;
    };
  }, [key]);
  return next && shown;
}
