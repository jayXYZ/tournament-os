import { expect, test } from "vitest";
import {
  FIELDS_BY_KIND,
  fileProblem,
  layerFiles,
  TEMPLATE_FIELDS,
  templateProblem,
  uploadType,
} from "./broadcast-look";

test("every field a template can show has a name for the editor", () => {
  for (const fields of Object.values(FIELDS_BY_KIND))
    for (const field of fields) expect(TEMPLATE_FIELDS[field]).toBeTruthy();
});

test("a font is known by its ending, whatever the browser calls it", () => {
  expect(uploadType("font", { name: "Goudy.Bold.TTF", type: "" })).toBe(
    "font/ttf",
  );
  expect(uploadType("font", { name: "logo.png", type: "image/png" })).toBe("");
  expect(uploadType("image", { name: "logo", type: "image/png" })).toBe(
    "image/png",
  );
});

test("an upload is an image or font within its size", () => {
  const megabytes = (count: number) => count * 1024 * 1024;
  const image = { size: megabytes(10), type: "image/png" };
  expect(fileProblem("image", image)).toBeNull();
  expect(fileProblem("image", { ...image, size: image.size + 1 })).toContain(
    "10 MB",
  );
  expect(fileProblem("image", { size: 1 })).toContain("PNG");
  expect(fileProblem("font", image)).toContain("WOFF2");
});

test("a template lists each file it uses and names a broken layer", () => {
  const box = { x: 0, y: 0, w: 10, h: 10 };
  const dots = { type: "games", side: "left", box, color: "#ffffff" } as const;
  expect(
    layerFiles([
      { type: "image", file: "a", box },
      { ...dots, won: "b", lost: null },
    ]),
  ).toEqual({ images: ["a", "b"], fonts: [] });
  expect(
    templateProblem("match", [
      { ...dots, won: null, lost: null },
      { type: "image", file: "a", box: { ...box, w: 2000 } },
    ]),
  ).toBe("Layer 2 must fit inside 1920 × 1080.");
});
