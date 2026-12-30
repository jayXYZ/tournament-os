// How a broadcast output looks: an organization's theme colors, or a template
// that places live data over its own images. The backend checks saved looks
// with this and the web editor shows the same problem before saving.

export const TEMPLATE_SIZES = {
  match: { width: 1920, height: 1080 },
  commentary: { width: 1920, height: 1080 },
  timer: { width: 640, height: 240 },
  card: { width: 757, height: 1052 },
} as const;
export type TemplateKind = keyof typeof TEMPLATE_SIZES;
export const TEMPLATE_KINDS = Object.keys(TEMPLATE_SIZES) as TemplateKind[];

// "text" is typed by the designer. Everything else follows the event.
export const TEMPLATE_FIELDS = {
  text: "Fixed text",
  event: "Event",
  round: "Round",
  clock: "Clock",
  commentators: "All commentators",
  commentator1: "Commentator 1",
  commentator2: "Commentator 2",
  commentator3: "Commentator 3",
  commentator4: "Commentator 4",
  detail1: "Line under commentator 1",
  detail2: "Line under commentator 2",
  detail3: "Line under commentator 3",
  detail4: "Line under commentator 4",
  leftName: "Left player",
  leftDeck: "Left deck",
  leftRecord: "Left record",
  leftDeckAndRecord: "Left deck and record",
  leftLife: "Left life",
  rightName: "Right player",
  rightDeck: "Right deck",
  rightRecord: "Right record",
  rightDeckAndRecord: "Right deck and record",
  rightLife: "Right life",
  cardName: "Card name",
} as const;
export type TemplateField = keyof typeof TEMPLATE_FIELDS;

export const FIELDS_BY_KIND: Record<TemplateKind, readonly TemplateField[]> = {
  match: [
    "text",
    "leftName",
    "leftDeck",
    "leftRecord",
    "leftDeckAndRecord",
    "leftLife",
    "rightName",
    "rightDeck",
    "rightRecord",
    "rightDeckAndRecord",
    "rightLife",
    "round",
    "clock",
    "event",
    "commentators",
    "commentator1",
    "commentator2",
    "commentator3",
    "commentator4",
  ],
  commentary: [
    "text",
    "commentators",
    "commentator1",
    "detail1",
    "commentator2",
    "detail2",
    "commentator3",
    "detail3",
    "commentator4",
    "detail4",
    "round",
    "event",
  ],
  timer: ["text", "clock", "round"],
  card: ["text", "cardName"],
};

export type Box = { x: number; y: number; w: number; h: number };
export type TextLayer<TFile> = {
  type: "text";
  field: TemplateField;
  // Only shown for the field "text".
  text: string;
  box: Box;
  // Null is the built-in font.
  font: TFile | null;
  size: number;
  weight: number;
  // Wraps to this many, then shrinks.
  lines: number;
  color: string;
  align: "left" | "center" | "right";
  uppercase: boolean;
  // Between letters, in ems.
  spacing: number;
  shadow: { color: string; offset: number } | null;
};
// TFile is a stored file's id in the database and its address in an overlay.
export type Layer<TFile> =
  | TextLayer<TFile>
  | { type: "image"; file: TFile; box: Box }
  | {
      type: "box";
      box: Box;
      fill: string | null;
      border: { color: string; width: number } | null;
    }
  // One mark for each game needed to win. Without images, dots in the color.
  | {
      type: "games";
      side: "left" | "right";
      box: Box;
      color: string;
      won: TFile | null;
      lost: TFile | null;
    }
  | { type: "card"; box: Box };

export type ThemeColors = {
  background: string;
  text: string;
  muted: string;
  accent: string;
};

export const MAX_LAYERS = 40;
export const MAX_SPONSORS = 8;
const MAX_TEXT = 120;

const isColor = (value: string) =>
  /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value);
const between = (value: number, least: number, most: number) =>
  Number.isFinite(value) && value >= least && value <= most;

export function themeProblem(colors: ThemeColors) {
  return Object.values(colors).every((color) => /^#[0-9a-f]{6}$/i.test(color))
    ? null
    : "Choose every color.";
}

function layerProblem<TFile>(kind: TemplateKind, layer: Layer<TFile>) {
  const { width, height } = TEMPLATE_SIZES[kind];
  const { h, w, x, y } = layer.box;
  if (
    ![x, y, w, h].every(Number.isInteger) ||
    x < 0 ||
    y < 0 ||
    w < 1 ||
    h < 1 ||
    x + w > width ||
    y + h > height
  )
    return `must fit inside ${width} × ${height}`;
  switch (layer.type) {
    case "text":
      if (!FIELDS_BY_KIND[kind].includes(layer.field))
        return "shows something this overlay does not have";
      if (layer.text.length > MAX_TEXT)
        return `must be ${MAX_TEXT} characters or fewer`;
      if (!between(layer.size, 6, 600)) return "needs a size from 6 to 600";
      if (!between(layer.weight, 100, 900)) return "needs a weight";
      if (!Number.isInteger(layer.lines) || !between(layer.lines, 1, 6))
        return "needs 1 to 6 lines";
      if (!between(layer.spacing, -0.2, 1))
        return "needs letter spacing from -0.2 to 1";
      if (
        layer.shadow &&
        (!isColor(layer.shadow.color) || !between(layer.shadow.offset, 0, 40))
      )
        return "needs a shadow from 0 to 40 pixels";
      return isColor(layer.color) ? null : "needs a color";
    case "box":
      if (layer.fill !== null && !isColor(layer.fill)) return "needs a color";
      return layer.border &&
        (!isColor(layer.border.color) || !between(layer.border.width, 1, 100))
        ? "needs a border from 1 to 100 pixels"
        : null;
    case "games":
      if (kind !== "match") return "only works on a match overlay";
      return isColor(layer.color) ? null : "needs a color";
    case "card":
      return kind === "card" ? null : "only works on a card overlay";
    case "image":
      return null;
  }
}

// What is wrong with a template, or null.
export function templateProblem<TFile>(
  kind: TemplateKind,
  layers: readonly Layer<TFile>[],
) {
  if (layers.length > MAX_LAYERS)
    return `A template can have ${MAX_LAYERS} layers.`;
  if (layers.filter(({ type }) => type === "card").length > 1)
    return "A template can have one card picture.";
  for (const [index, layer] of layers.entries()) {
    const problem = layerProblem(kind, layer);
    if (problem) return `Layer ${index + 1} ${problem}.`;
  }
  return null;
}

// Every stored file a template uses.
export function layerFiles<TFile>(layers: readonly Layer<TFile>[]) {
  const images: TFile[] = [];
  const fonts: TFile[] = [];
  for (const layer of layers) {
    if (layer.type === "image") images.push(layer.file);
    if (layer.type === "text" && layer.font !== null) fonts.push(layer.font);
    if (layer.type === "games")
      images.push(...[layer.won, layer.lost].filter((file) => file !== null));
  }
  return { images, fonts };
}

// The layers to draw, with an address for each file. An image without one is
// left out, and text without one uses the built-in font.
export function withAddresses<TFile>(
  layers: readonly Layer<TFile>[],
  addressOf: (file: TFile) => string | undefined,
) {
  const address = (file: TFile | null) =>
    file === null ? null : (addressOf(file) ?? null);
  return layers.flatMap((layer): Layer<string>[] => {
    switch (layer.type) {
      case "image": {
        const file = address(layer.file);
        return file === null ? [] : [{ ...layer, file }];
      }
      case "text":
        return [
          {
            ...layer,
            font: address(layer.font),
            // Typed before the layer followed the event, and never drawn.
            text: layer.field === "text" ? layer.text : "",
          },
        ];
      case "games":
        return [
          { ...layer, won: address(layer.won), lost: address(layer.lost) },
        ];
      default:
        return [layer];
    }
  });
}

export type BroadcastFileKind = "image" | "font";
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
// Browsers name font files in many ways, so the upload is labelled by its
// ending.
const FONT_TYPES: Record<string, string> = {
  woff2: "font/woff2",
  woff: "font/woff",
  ttf: "font/ttf",
  otf: "font/otf",
};
export const FILE_ACCEPT: Record<BroadcastFileKind, string> = {
  image: IMAGE_TYPES.join(),
  font: Object.keys(FONT_TYPES)
    .map((ending) => `.${ending}`)
    .join(),
};
const MEGABYTE = 1024 * 1024;
const MAX_BYTES: Record<BroadcastFileKind, number> = {
  image: 10 * MEGABYTE,
  font: 5 * MEGABYTE,
};
// Far past any canvas, and small enough for OBS to decode.
export const MAX_IMAGE_SIDE = 4096;

export function uploadType(
  kind: BroadcastFileKind,
  file: { name: string; type: string },
) {
  return kind === "image"
    ? file.type
    : (FONT_TYPES[/\.(\w+)$/.exec(file.name)?.[1].toLowerCase() ?? ""] ?? "");
}

export function fileProblem(
  kind: BroadcastFileKind,
  { size, type }: { size: number; type?: string },
) {
  if (kind === "image" && !IMAGE_TYPES.includes(type ?? ""))
    return "Upload a PNG, JPEG or WebP image.";
  if (kind === "font" && !Object.values(FONT_TYPES).includes(type ?? ""))
    return "Upload a WOFF2, WOFF, TTF or OTF font.";
  if (size > MAX_BYTES[kind])
    return `${kind === "image" ? "Images" : "Fonts"} must be ${MAX_BYTES[kind] / MEGABYTE} MB or smaller.`;
  return null;
}
