// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { fitDeck } from "./deck-overlay";
import { themePalette } from "./palettes";
import { BUILT_IN, useLook } from "./use-look";
import { usePictures } from "./use-pictures";
import type { Root } from "react-dom/client";
import type { Look, ThemeLook } from "./data";

const loads: Array<{ url: string; done: () => void; fail: () => void }> = [];
let root: Root;
let box: HTMLElement;

function Picture({ urls }: { urls: Array<string> | null }) {
  const shown = usePictures(urls, (value) => value);
  return (
    <p>
      {shown?.value.map((url) => (shown.loaded.has(url) ? url : "name")).join()}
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

test("a new look waits for its font behind the last one", async () => {
  const fonts: Array<{ url: string; size: string; done: () => void }> = [];
  const add = vi.fn();
  // Every character one em wide, and "+0:00:00" has room for 4.8.
  const measureText = (text: string) => ({ width: text.length * 100 });
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    measureText,
  } as unknown as null);
  vi.stubGlobal(
    "FontFace",
    class {
      constructor(
        _name: string,
        private url: string,
        private settings: { sizeAdjust: string },
      ) {}
      load() {
        const { settings, url } = this;
        return new Promise<void>((done) =>
          fonts.push({ url, size: settings.sizeAdjust, done }),
        );
      }
    },
  );
  Object.assign(document, { fonts: { add, delete: vi.fn() } });
  const theme: ThemeLook = {
    kind: "theme",
    colors: { background: "#000000", text: "#ffffff", muted: "", accent: "" },
    font: "https://files.test/title",
    logo: "logo",
    sponsors: [],
    background: null,
  };
  function Styled({ look }: { look: Look }) {
    const shown = useLook(look, null);
    if (shown?.value.kind !== "theme") return <p>{shown?.value.kind}</p>;
    const { font, logo } = themePalette(shown.value, shown.loaded);
    return <p>{`${font.split(",")[0]} ${logo}`}</p>;
  }
  const wear = (look: Look) =>
    act(async () => {
      root.render(<Styled look={look} />);
      await vi.advanceTimersByTimeAsync(0);
    });
  await wear(BUILT_IN);
  expect(box.textContent).toBe("palette");
  await wear(theme);
  await settle("logo");
  // A change while the font loads does not ask for it again.
  await wear({ ...theme, sponsors: ["logo"] });
  await settle("logo");
  expect(fonts).toHaveLength(1);
  expect(box.textContent).toBe("palette");
  const arrive = (index: number) =>
    act(async () => {
      fonts[index].done();
      await vi.advanceTimersByTimeAsync(0);
    });
  await arrive(0);
  // It is too wide for the clock, so it is opened again at a size that fits.
  expect(box.textContent).toBe("palette");
  await arrive(1);
  expect(fonts.map(({ size }) => parseFloat(size))).toEqual([
    100,
    expect.closeTo(60, 1),
  ]);
  expect(add).toHaveBeenCalledTimes(2);
  expect(box.textContent).toBe("'upload-https-files-test-title-theme' logo");
  // The next theme with the same font loads it only once.
  await wear({ ...theme, logo: null });
  expect(fonts).toHaveLength(2);
  expect(box.textContent).toContain("null");
});

test("a look with a missing file never replaces one that is whole", async () => {
  const frame = (file: string): Look => ({
    kind: "template",
    layers: [{ type: "image", file, box: { x: 0, y: 0, w: 1, h: 1 } }],
  });
  function Worn({ look, saved }: { look: Look | null; saved?: Look }) {
    const shown = useLook(look, saved ?? null);
    return (
      <p>
        {shown?.value.kind === "template"
          ? [...shown.loaded.keys()].join()
          : shown?.value.kind}
      </p>
    );
  }
  const wear = (look: Look | null) =>
    act(() => root.render(<Worn look={look} />));
  wear(frame("first"));
  expect(box.textContent).toBe("");
  await settle("first", "fail");
  expect(box.textContent).toBe("palette");
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  await settle("first");
  expect(box.textContent).toBe("first");
  wear(frame("second"));
  await settle("second", "fail");
  expect(box.textContent).toBe("first");
  await act(() => vi.advanceTimersByTimeAsync(15_000));
  expect(box.textContent).toBe("first");
  await settle("second");
  expect(box.textContent).toBe("second");
  wear(null);
  expect(box.textContent).toBe("");

  // A refreshed source hears of the new look before its saved one is drawn.
  const live = (look: Look, saved?: Look) =>
    act(() =>
      root.render(<Worn key={String(!saved)} look={look} saved={saved} />),
    );
  const saved = frame("saved");
  live(saved, saved);
  live(frame("never"), saved);
  await settle("saved");
  expect(box.textContent).toBe("saved");
  await settle("never", "fail");
  expect(box.textContent).toBe("saved");

  // Without a saved one, a new source never waits for a look that was replaced.
  live(frame("stuck"));
  live(BUILT_IN);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(box.textContent).toBe("palette");

  // Nor does saving a stuck one again and again keep the source blank.
  act(() => root.render(null));
  for (const file of ["1", "2", "3"]) {
    live(frame(file));
    expect(box.textContent).toBe("");
    await act(() => vi.advanceTimersByTimeAsync(3000));
  }
  live(frame("4"));
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(box.textContent).toBe("palette");
  await settle("4");
  expect(box.textContent).toBe("4");
});
