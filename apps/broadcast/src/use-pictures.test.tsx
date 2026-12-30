// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fitDeck } from "./deck-overlay";
import { usePictures } from "./use-pictures";
import type { Root } from "react-dom/client";

const loads: Array<{ url: string; done: () => void; fail: () => void }> = [];
let root: Root;
let box: HTMLElement;

function Picture({ urls }: { urls: Array<string> | null }) {
  const shown = usePictures(urls, (value) => value);
  return (
    <p>
      {shown?.value.map((url) => (shown.images.has(url) ? url : "name")).join()}
    </p>
  );
}
const show = (urls: Array<string> | null) =>
  act(() => root.render(<Picture urls={urls} />));
const settle = (url: string, how: "done" | "fail" = "done") =>
  act(async () => {
    loads.findLast((load) => load.url === url)![how]();
    await vi.advanceTimersByTimeAsync(0);
  });

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      decode() {
        return new Promise<void>((done, fail) => {
          loads.push({ url: this.src, done, fail: () => fail(new Error()) });
        });
      }
    },
  );
  loads.length = 0;
  box = document.createElement("div");
  root = createRoot(box);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("the last picture stays until every new image is here", async () => {
  show(["a"]);
  expect(box.textContent).toBe("");
  await settle("a");
  expect(box.textContent).toBe("a");
  show(["b", "c"]);
  await settle("b");
  expect(box.textContent).toBe("a");
  await settle("c");
  expect(box.textContent).toBe("b,c");
  // An update with the same cards loads nothing again.
  show(["b", "c"]);
  expect(loads).toHaveLength(3);
  show(null);
  expect(box.textContent).toBe("");
});

test("a replaced picture never comes back when it loads late", async () => {
  show(["slow"]);
  show(["next"]);
  await settle("next");
  await settle("slow");
  expect(box.textContent).toBe("next");
});

test("a missing image shows its name and is tried again", async () => {
  show(["a", "b"]);
  await settle("a");
  await settle("b", "fail");
  expect(box.textContent).toBe("a,name");
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  await settle("b");
  expect(box.textContent).toBe("a,b");

  // Slow internet holds a deck back for ten seconds and no longer.
  show(["c", "d"]);
  await settle("c");
  await act(() => vi.advanceTimersByTimeAsync(9000));
  expect(box.textContent).toBe("a,b");
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(box.textContent).toBe("c,name");
  await settle("d");
  expect(box.textContent).toBe("c,d");
});

test("cards are as large as the deck allows", () => {
  const room = (main: number, side: number) => {
    const { columns, sideColumns, width } = fitDeck(main, side);
    const across = (columns + sideColumns) * width;
    expect(across).toBeLessThan(1872);
    expect(Math.ceil(main / columns)).toBeLessThanOrEqual(
      Math.floor(1000 / ((width * 88) / 63)),
    );
    return width;
  };
  expect(room(1, 0)).toBe(320);
  // The title over one narrow column of sideboard needs more than its cards.
  const { columns, width } = fitDeck(45, 4);
  expect(columns * width + (columns - 1) * 8 + 160).toBeLessThanOrEqual(1784);
  expect(room(20, 8)).toBeGreaterThan(150);
  expect(room(36, 15)).toBeGreaterThan(115);
  expect(room(250, 15)).toBeGreaterThan(40);
});
