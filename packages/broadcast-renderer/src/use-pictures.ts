import { useEffect, useState } from "react";
import { THEME_FONT, fontName } from "./palettes";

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

// What the built-in layouts write without shrinking it, at its widest: a clock,
// a record, a rank or life total, a mark on a card and the title over a
// sideboard. The room is in ems, and each 0 stands for the widest digit.
const FIXED_TEXT = [
  { text: "+0:00:00", room: 4.8 },
  { text: "00-00-00", room: 5.8 },
  { text: "0000", room: 3.5 },
  { text: "Companion", room: 8 },
  { text: "SIDEBOARD00", room: 9.4 },
];

// How much smaller a font must be drawn for all of that to fit.
function fontScale(name: string) {
  const context = document.createElement("canvas").getContext("2d");
  if (!context) return 1;
  context.font = `600 100px "${name}"`;
  const width = (text: string) => context.measureText(text).width;
  const digit = [..."0123456789"].reduce((widest, next) =>
    width(next) > width(widest) ? next : widest,
  );
  const scales = FIXED_TEXT.map(
    ({ room, text }) => (room * 100) / width(text.replaceAll("0", digit)),
  );
  return Math.min(1, ...scales);
}

async function loadFont(url: string) {
  const name = fontName(url);
  const open = async (scale: number) => {
    const settings = {
      // One file answers for every weight, or the browser would fake bold.
      weight: "1 1000",
      sizeAdjust: `${scale * 100}%`,
    };
    const font = new FontFace(name, `url("${url}")`, settings);
    await font.load();
    document.fonts.add(font);
    return font;
  };
  const font = await open(1);
  const scale = url.endsWith(THEME_FONT) ? fontScale(name) : 1;
  if (scale < 1) {
    document.fonts.delete(font);
    await open(scale);
  }
}

// Kept while it loads too, so a change to the theme does not ask for it again.
const fonts = new Map<string, Promise<void>>();
function openFont(url: string) {
  const known = fonts.get(url);
  if (known) return known;
  const loading = loadFont(url);
  fonts.set(url, loading);
  loading.catch(() => fonts.delete(url));
  return loading;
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
