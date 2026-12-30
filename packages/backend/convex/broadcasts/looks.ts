import { v } from "convex/values";

import type { Doc } from "../_generated/dataModel";
import { mutation, type QueryCtx, query } from "../_generated/server";
import { requireCurrentUser } from "../model/access";
import * as looks from "../model/broadcastLooks";
import {
  broadcastOutputs,
  requireBroadcast,
  requireBroadcastPermission,
  requireOutput,
} from "../model/broadcasts";
import { enforceRateLimit } from "../rateLimits";
import {
  broadcastLayerValidator,
  broadcastPaletteValidator,
  broadcastStoredLookValidator,
  broadcastTemplateKindValidator,
  broadcastThemeColorsValidator,
} from "../validators";

// Uploads, themes and templates, for the organization's setup page.

const fileId = v.id("broadcastFiles");
const layers = v.array(broadcastLayerValidator(fileId));
const fileKind = v.union(v.literal("image"), v.literal("font"));
const themeFields = {
  name: v.string(),
  colors: broadcastThemeColorsValidator,
  fontId: v.union(fileId, v.null()),
  logoId: v.union(fileId, v.null()),
  sponsorIds: v.array(fileId),
  backgroundId: v.union(fileId, v.null()),
};
const fileValidator = v.object({
  fileId,
  name: v.string(),
  kind: fileKind,
  url: v.string(),
});

async function filesOf(
  ctx: QueryCtx,
  organizationId: Doc<"organizations">["_id"],
) {
  const files = [];
  for (const file of await looks.organizationFiles(ctx, organizationId)) {
    const url = await ctx.storage.getUrl(file.storageId);
    if (url)
      files.push({ fileId: file._id, name: file.name, kind: file.kind, url });
  }
  return files;
}

export const list = query({
  args: { organizationId: v.id("organizations") },
  returns: v.object({
    files: v.array(fileValidator),
    themes: v.array(
      v.object({
        themeId: v.id("broadcastThemes"),
        ...themeFields,
        revision: v.number(),
      }),
    ),
    templates: v.array(
      v.object({
        templateId: v.id("broadcastTemplates"),
        name: v.string(),
        kind: broadcastTemplateKindValidator,
      }),
    ),
  }),
  handler: async (ctx, { organizationId }) => {
    await requireBroadcastPermission(ctx, organizationId);
    const themes = await looks.organizationThemes(ctx, organizationId);
    const templates = await looks.organizationTemplates(ctx, organizationId);
    return {
      files: await filesOf(ctx, organizationId),
      themes: themes.map((theme) => ({
        themeId: theme._id,
        name: theme.name,
        colors: theme.colors,
        fontId: theme.fontId,
        logoId: theme.logoId,
        sponsorIds: theme.sponsorIds,
        backgroundId: theme.backgroundId,
        revision: theme.revision,
      })),
      templates: templates.map(({ _id, kind, name }) => ({
        templateId: _id,
        name,
        kind,
      })),
    };
  },
});

// Everything the editor needs. Null once it is deleted.
export const template = query({
  // From the page's address, so it can be anything.
  args: { templateId: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      organizationId: v.id("organizations"),
      templateId: v.id("broadcastTemplates"),
      name: v.string(),
      kind: broadcastTemplateKindValidator,
      layers,
      revision: v.number(),
      files: v.array(fileValidator),
    }),
  ),
  handler: async (ctx, { templateId }) => {
    await requireCurrentUser(ctx);
    const id = ctx.db.normalizeId("broadcastTemplates", templateId);
    const row = id && (await ctx.db.get("broadcastTemplates", id));
    if (!row) return null;
    await requireBroadcastPermission(ctx, row.organizationId);
    return {
      organizationId: row.organizationId,
      templateId: row._id,
      name: row.name,
      kind: row.kind,
      layers: row.layers,
      revision: row.revision,
      files: await filesOf(ctx, row.organizationId),
    };
  },
});

export const generateUploadUrl = mutation({
  args: { organizationId: v.id("organizations") },
  returns: v.string(),
  handler: async (ctx, { organizationId }) => {
    await enforceRateLimit(ctx, "broadcastUpload");
    await requireBroadcastPermission(ctx, organizationId);
    return await ctx.storage.generateUploadUrl();
  },
});

export const addFile = mutation({
  args: {
    organizationId: v.id("organizations"),
    kind: fileKind,
    name: v.string(),
    storageId: v.id("_storage"),
  },
  returns: fileId,
  handler: async (ctx, { organizationId, ...file }) => {
    await requireBroadcastPermission(ctx, organizationId);
    return await looks.addFile(ctx, organizationId, file);
  },
});

export const removeFile = mutation({
  args: { fileId },
  returns: v.null(),
  handler: async (ctx, args) => {
    await looks.removeFile(ctx, args.fileId);
    return null;
  },
});

export const createTheme = mutation({
  args: { organizationId: v.id("organizations"), ...themeFields },
  returns: v.id("broadcastThemes"),
  handler: async (ctx, { organizationId, ...theme }) => {
    await requireBroadcastPermission(ctx, organizationId);
    return await looks.createTheme(ctx, organizationId, theme);
  },
});

export const saveTheme = mutation({
  args: {
    themeId: v.id("broadcastThemes"),
    ...themeFields,
    revision: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { themeId, revision, ...entered }) => {
    const current = await looks.requireTheme(ctx, themeId);
    await looks.saveTheme(ctx, current, entered, revision);
    return null;
  },
});

export const removeTheme = mutation({
  args: { themeId: v.id("broadcastThemes") },
  returns: v.null(),
  handler: async (ctx, { themeId }) => {
    await looks.removeTheme(ctx, await looks.requireTheme(ctx, themeId));
    return null;
  },
});

export const createTemplate = mutation({
  args: {
    organizationId: v.id("organizations"),
    name: v.string(),
    kind: broadcastTemplateKindValidator,
  },
  returns: v.id("broadcastTemplates"),
  handler: async (ctx, { organizationId, ...template }) => {
    await requireBroadcastPermission(ctx, organizationId);
    return await looks.createTemplate(ctx, organizationId, {
      ...template,
      layers: [],
    });
  },
});

// A copy can be changed while the original is on stream.
export const copyTemplate = mutation({
  args: { templateId: v.id("broadcastTemplates") },
  returns: v.id("broadcastTemplates"),
  handler: async (ctx, { templateId }) => {
    const { kind, layers, name, organizationId } = await looks.requireTemplate(
      ctx,
      templateId,
    );
    return await looks.createTemplate(ctx, organizationId, {
      kind,
      layers,
      name: `${name.slice(0, 55)} copy`,
    });
  },
});

export const saveTemplate = mutation({
  args: {
    templateId: v.id("broadcastTemplates"),
    name: v.string(),
    layers,
    revision: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, { templateId, ...entered }) => {
    const row = await looks.requireTemplate(ctx, templateId);
    await looks.saveTemplate(ctx, row, entered);
    return null;
  },
});

export const removeTemplate = mutation({
  args: { templateId: v.id("broadcastTemplates") },
  returns: v.null(),
  handler: async (ctx, { templateId }) => {
    const row = await looks.requireTemplate(ctx, templateId);
    await looks.removeTemplate(ctx, row);
    return null;
  },
});

const palette = v.object({
  kind: v.literal("palette"),
  palette: broadcastPaletteValidator,
});
export const setLook = mutation({
  args: {
    outputId: v.id("broadcastOutputs"),
    look: v.union(palette, broadcastStoredLookValidator),
  },
  returns: v.null(),
  handler: async (ctx, { look, outputId }) => {
    const output = await requireOutput(ctx, outputId);
    const broadcast = await requireBroadcast(ctx, output.broadcastId);
    await looks.setLook(ctx, broadcast, [output], look);
    return null;
  },
});

const theme = v.object({
  kind: v.literal("theme"),
  themeId: v.id("broadcastThemes"),
});

// A template fits one kind, so it is never offered for all of them.
export const setEveryLook = mutation({
  args: { broadcastId: v.id("broadcasts"), look: v.union(palette, theme) },
  returns: v.null(),
  handler: async (ctx, { broadcastId, look }) => {
    const broadcast = await requireBroadcast(ctx, broadcastId);
    const outputs = await broadcastOutputs(ctx, broadcastId);
    await looks.setLook(ctx, broadcast, outputs, look);
    return null;
  },
});
