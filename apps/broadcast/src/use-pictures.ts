import { useEffect, useState } from "react";

// Long enough for a deck over a venue's internet. Past it, what has arrived
// goes up and the rest shows names.
const LONGEST_WAIT_MS = 10_000;
const RETRY_MS = 15_000;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Keeps the last picture up until every image of the next one is here, so a
// card or a deck never appears half drawn. Null clears at once.
export function usePictures<TValue>(
  next: TValue | null,
  imagesOf: (value: TValue) => Array<string | null>,
) {
  const [shown, setShown] = useState<{
    value: TValue;
    // Kept, so the browser has no reason to fetch them again.
    images: Map<string, HTMLImageElement>;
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
    const images = new Map<string, HTMLImageElement>();
    const show = () => {
      if (!current) return;
      started = true;
      setShown({ value: next, images: new Map(images) });
    };
    const load = async (url: string) => {
      const image = new Image();
      image.src = url;
      try {
        await image.decode();
      } catch {
        void wait(RETRY_MS).then(() => {
          if (current) void load(url);
        });
        return;
      }
      images.set(url, image);
      // It came late, so its name is already up.
      if (started) show();
    };
    const urls = new Set(imagesOf(next).filter((url) => url !== null));
    void Promise.race([
      Promise.all([...urls].map(load)),
      wait(LONGEST_WAIT_MS),
    ]).then(show);
    return () => {
      current = false;
    };
  }, [key]);
  return next && shown;
}
