import {
  type BroadcastFileKind,
  fileProblem,
  layerFiles,
  MAX_SPONSORS,
  templateProblem,
  themeProblem,
  withAddresses,
  type Layer,
} from "@paper-pairings/shared/broadcast-look";
import { type Infer, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  broadcastLayerValidator,
  type broadcastPaletteValidator,
  broadcastThemeColorsValidator,
} from "../validators";
import {
  broadcastOutputs,
  cleanLabel,
  organizationBroadcasts,
  requireBroadcastPermission,
} from "./broadcasts";
import { userError } from "./errors";
import { requireUnusedUpload } from "./uploads";

// How an organization's overlays look (docs/broadcast.md "Your own design"):
// uploaded files, themes for the built-in layouts, and templates that replace
// them. A save reaches every open overlay that uses it.

const MAX_FILES = 60;
const MAX_THEMES = 20;
const MAX_TEMPLATES = 40;

type Organization = Id<"organizations">;
type FileId = Id<"broadcastFiles">;
type StoredLook = NonNullable<Doc<"broadcastOutputs">["look"]>;
export type Look =
  | { kind: "palette"; palette: Infer<typeof broadcastPaletteValidator> }
  | StoredLook;

const CHANGED =
  "Someone else saved this first. Reload the page to see their version.";

export async function organizationFiles(ctx: QueryCtx, id: Organization) {
  return await ctx.db
    .query("broadcastFiles")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", id))
    .take(MAX_FILES);
}

export async function organizationThemes(ctx: QueryCtx, id: Organization) {
  return await ctx.db
    .query("broadcastThemes")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", id))
    .take(MAX_THEMES);
}

export async function organizationTemplates(ctx: QueryCtx, id: Organization) {
  return await ctx.db
    .query("broadcastTemplates")
    .withIndex("by_organizationId", (q) => q.eq("organizationId", id))
    .take(MAX_TEMPLATES);
}

async function requireFile(ctx: QueryCtx, fileId: FileId) {
  const file = await ctx.db.get("broadcastFiles", fileId);
  if (!file) throw new Error("File not found");
  await requireBroadcastPermission(ctx, file.organizationId);
  return file;
}

export async function requireTheme(
  ctx: QueryCtx,
  themeId: Id<"broadcastThemes">,
) {
  const theme = await ctx.db.get("broadcastThemes", themeId);
  if (!theme) throw new Error("Theme not found");
  await requireBroadcastPermission(ctx, theme.organizationId);
  return theme;
}

export async function requireTemplate(
  ctx: QueryCtx,
  templateId: Id<"broadcastTemplates">,
) {
  const template = await ctx.db.get("broadcastTemplates", templateId);
  if (!template) throw new Error("Template not found");
  await requireBroadcastPermission(ctx, template.organizationId);
  return template;
}

export async function addFile(
  ctx: MutationCtx,
  organizationId: Organization,
  {
    kind,
    name,
    storageId,
  }: { kind: BroadcastFileKind; name: string; storageId: Id<"_storage"> },
) {
  const metadata = await ctx.db.system.get("_storage", storageId);
  if (!metadata) throw new Error("Uploaded file was not found");
  await requireUnusedUpload(ctx, storageId);
  const problem = fileProblem(kind, {
    size: metadata.size,
    type: metadata.contentType,
  });
  if (problem) throw userError(problem);
  if ((await organizationFiles(ctx, organizationId)).length >= MAX_FILES)
    throw userError(
      `An organization can have ${MAX_FILES} files. Delete one first.`,
    );
  return await ctx.db.insert("broadcastFiles", {
    organizationId,
    name: cleanLabel(name.slice(0, 100), "File name", 100),
    kind,
    storageId,
  });
}

export async function removeFile(ctx: MutationCtx, fileId: FileId) {
  const { organizationId, storageId } = await requireFile(ctx, fileId);
  const themes = await organizationThemes(ctx, organizationId);
  const templates = await organizationTemplates(ctx, organizationId);
  const user =
    themes.find((theme) => themeFiles(theme).includes(fileId)) ??
    templates.find(({ layers }) => {
      const { fonts, images } = layerFiles(layers);
      return [...fonts, ...images].includes(fileId);
    });
  if (user)
    throw userError(`“${user.name}” uses this file. Take it out there first.`);
  await ctx.db.delete("broadcastFiles", fileId);
  await ctx.storage.delete(storageId);
}

const themeFiles = ({
  backgroundId,
  fontId,
  logoId,
  sponsorIds,
}: Pick<
  Doc<"broadcastThemes">,
  "backgroundId" | "fontId" | "logoId" | "sponsorIds"
>) => [backgroundId, fontId, logoId, ...sponsorIds].filter((id) => id !== null);

// Files of this organization, of the right kind.
async function checkFiles(
  ctx: QueryCtx,
  organizationId: Organization,
  used: { images: FileId[]; fonts: FileId[] },
) {
  for (const [kind, ids] of [
    ["image", used.images],
    ["font", used.fonts],
  ] as const)
    for (const id of new Set(ids)) {
      const file = await ctx.db.get("broadcastFiles", id);
      if (file?.organizationId !== organizationId || file.kind !== kind)
        throw userError("A file it uses was deleted. Choose another.");
    }
}

type EnteredTheme = Pick<
  Doc<"broadcastThemes">,
  "backgroundId" | "colors" | "fontId" | "logoId" | "name" | "sponsorIds"
>;

async function checkTheme(
  ctx: QueryCtx,
  organizationId: Organization,
  theme: EnteredTheme,
) {
  const { backgroundId, colors, fontId, logoId, sponsorIds } = theme;
  const problem = themeProblem(colors);
  if (problem) throw userError(problem);
  if (sponsorIds.length > MAX_SPONSORS)
    throw userError(`A theme can have ${MAX_SPONSORS} sponsor images`);
  await checkFiles(ctx, organizationId, {
    images: [backgroundId, logoId, ...sponsorIds].filter((id) => id !== null),
    fonts: fontId ? [fontId] : [],
  });
  return { ...theme, name: cleanLabel(theme.name, "Name") };
}

export async function createTheme(
  ctx: MutationCtx,
  organizationId: Organization,
  entered: EnteredTheme,
) {
  const theme = await checkTheme(ctx, organizationId, entered);
  if ((await organizationThemes(ctx, organizationId)).length >= MAX_THEMES)
    throw userError(
      `An organization can have ${MAX_THEMES} themes. Delete one first.`,
    );
  return await ctx.db.insert("broadcastThemes", {
    organizationId,
    ...theme,
    revision: 0,
  });
}

export async function saveTheme(
  ctx: MutationCtx,
  current: Doc<"broadcastThemes">,
  entered: EnteredTheme,
  revision: number,
) {
  if (current.revision !== revision) throw userError(CHANGED);
  await ctx.db.patch("broadcastThemes", current._id, {
    ...(await checkTheme(ctx, current.organizationId, entered)),
    revision: revision + 1,
  });
}

export async function createTemplate(
  ctx: MutationCtx,
  organizationId: Organization,
  {
    kind,
    layers,
    name,
  }: Pick<Doc<"broadcastTemplates">, "kind" | "layers" | "name">,
) {
  const existing = await organizationTemplates(ctx, organizationId);
  if (existing.length >= MAX_TEMPLATES)
    throw userError(
      `An organization can have ${MAX_TEMPLATES} templates. Delete one first.`,
    );
  return await ctx.db.insert("broadcastTemplates", {
    organizationId,
    name: cleanLabel(name, "Name"),
    kind,
    layers,
    revision: 0,
  });
}

export async function saveTemplate(
  ctx: MutationCtx,
  template: Doc<"broadcastTemplates">,
  {
    layers,
    name,
    revision,
  }: Pick<Doc<"broadcastTemplates">, "layers" | "name" | "revision">,
) {
  if (template.revision !== revision) throw userError(CHANGED);
  const problem = templateProblem(template.kind, layers);
  if (problem) throw userError(problem);
  await checkFiles(ctx, template.organizationId, layerFiles(layers));
  await ctx.db.patch("broadcastTemplates", template._id, {
    layers,
    name: cleanLabel(name, "Name"),
    revision: revision + 1,
  });
}

// An overlay never loses its look while OBS shows it.
async function requireUnused(
  ctx: QueryCtx,
  organizationId: Organization,
  uses: (look: StoredLook) => boolean,
) {
  for (const { _id, name } of await organizationBroadcasts(ctx, organizationId))
    for (const { label, look } of await broadcastOutputs(ctx, _id))
      if (look && uses(look))
        throw userError(
          `${label} on ${name} uses this. Choose another look there first.`,
        );
}

export async function removeTheme(
  ctx: MutationCtx,
  { _id, organizationId }: Doc<"broadcastThemes">,
) {
  await requireUnused(
    ctx,
    organizationId,
    (look) => look.kind === "theme" && look.themeId === _id,
  );
  await ctx.db.delete("broadcastThemes", _id);
}

export async function removeTemplate(
  ctx: MutationCtx,
  { _id, organizationId }: Doc<"broadcastTemplates">,
) {
  await requireUnused(
    ctx,
    organizationId,
    (look) => look.kind === "template" && look.templateId === _id,
  );
  await ctx.db.delete("broadcastTemplates", _id);
}

// Changes some outputs of one broadcast. A template only fits its own kind.
export async function setLook(
  ctx: MutationCtx,
  broadcast: Doc<"broadcasts">,
  outputs: Doc<"broadcastOutputs">[],
  look: Look,
) {
  if (look.kind === "theme") {
    const theme = await ctx.db.get("broadcastThemes", look.themeId);
    if (theme?.organizationId !== broadcast.organizationId)
      throw userError("That theme was deleted. Choose another.");
  }
  if (look.kind === "template") {
    const template = await ctx.db.get("broadcastTemplates", look.templateId);
    if (template?.organizationId !== broadcast.organizationId)
      throw userError("That template was deleted. Choose another.");
    if (outputs.some(({ content }) => content.kind !== template.kind))
      throw userError("That template is for another kind of overlay");
  }
  for (const { _id } of outputs)
    await ctx.db.patch("broadcastOutputs", _id, {
      ...(look.kind === "palette"
        ? { palette: look.palette, look: undefined }
        : { look }),
      updatedAt: Date.now(),
    });
}

const url = v.union(v.string(), v.null());

export const outputLookValidator = v.union(
  // The built-in palette that comes with the data.
  v.object({ kind: v.literal("palette") }),
  v.object({
    kind: v.literal("theme"),
    colors: broadcastThemeColorsValidator,
    font: url,
    logo: url,
    sponsors: v.array(v.string()),
    background: url,
  }),
  v.object({
    kind: v.literal("template"),
    layers: v.array(broadcastLayerValidator(v.string())),
  }),
);

// The theme images a built-in layout has a place for. An overlay waits for all
// it is sent, so it gets no others.
function themeImages(content: Doc<"broadcastOutputs">["content"]) {
  switch (content.kind) {
    case "match":
      return { logo: true, sponsors: true, background: false };
    case "commentary":
      return {
        logo: content.layout === "bar",
        sponsors: false,
        background: false,
      };
    case "standings":
    case "bracket":
    case "deck":
      return { logo: true, sponsors: true, background: true };
    case "timer":
    case "card":
      return { logo: false, sponsors: false, background: false };
  }
}

// Whether any of these colors can be seen. One ending in 00 is transparent.
const isSeen = (...colors: (string | null | undefined)[]) =>
  colors.some((color) => color && !/^#.{6}00$/.test(color));

// False for a layer that shows nothing whatever happens in the match.
function isDrawn(layer: Layer<FileId>) {
  switch (layer.type) {
    case "text":
      return (
        (layer.field !== "text" || layer.text.trim() !== "") &&
        // Its shadow is cast by what is drawn, so it goes with the color.
        isSeen(layer.color)
      );
    case "box":
      return isSeen(layer.fill, layer.border?.color);
    case "games":
      return isSeen(layer.color) || layer.won !== null || layer.lost !== null;
    case "image":
    case "card":
      return true;
  }
}

// A look with the address of each file in place of its id.
export async function outputLook(
  ctx: QueryCtx,
  { content, look }: Pick<Doc<"broadcastOutputs">, "content" | "look">,
): Promise<Infer<typeof outputLookValidator>> {
  const addresses = async (ids: (FileId | null)[]) => {
    const urls = new Map<FileId, string>();
    for (const id of new Set(ids)) {
      const file = id && (await ctx.db.get("broadcastFiles", id));
      const url = file && (await ctx.storage.getUrl(file.storageId));
      if (url) urls.set(file._id, url);
    }
    return urls;
  };
  if (look?.kind === "theme") {
    const theme = await ctx.db.get("broadcastThemes", look.themeId);
    if (theme) {
      const draws = themeImages(content);
      const { colors, fontId } = theme;
      const logoId = draws.logo ? theme.logoId : null;
      const sponsorIds = draws.sponsors ? theme.sponsorIds : [];
      const backgroundId = draws.background ? theme.backgroundId : null;
      const urls = await addresses(
        themeFiles({ backgroundId, fontId, logoId, sponsorIds }),
      );
      const address = (id: FileId | null) => (id && urls.get(id)) ?? null;
      return {
        kind: "theme",
        colors,
        font: address(fontId),
        logo: address(logoId),
        sponsors: sponsorIds.map(address).filter((url) => url !== null),
        background: address(backgroundId),
      };
    }
  }
  if (look?.kind === "template") {
    const template = await ctx.db.get("broadcastTemplates", look.templateId);
    if (template) {
      // An overlay waits for every file it is sent.
      const drawn = template.layers.filter(isDrawn);
      const { fonts, images } = layerFiles(drawn);
      const urls = await addresses([...fonts, ...images]);
      const layers = withAddresses(drawn, (id) => urls.get(id));
      // One nobody has filled in yet must not blank the overlay.
      if (layers.length > 0) return { kind: "template", layers };
    }
  }
  return { kind: "palette" };
}
