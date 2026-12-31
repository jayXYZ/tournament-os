import type { Layer } from "@paper-pairings/shared/broadcast-look";
import { expect, test } from "vitest";

import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  organizerIdentity,
  playerIdentity,
  rawSeed,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

// Uploads, themes and templates (model/broadcastLooks.ts), driven through the
// public functions.

const { looks, outputs, setup } = api.broadcasts;
const COLORS = {
  background: "#101010",
  text: "#fafafa",
  muted: "#aaaaaa",
  accent: "#ff8800",
};
const BOX = { x: 0, y: 0, w: 100, h: 50 };
const NAME = {
  type: "text" as const,
  field: "leftName" as const,
  text: "",
  box: BOX,
  font: null,
  size: 40,
  weight: 600,
  lines: 1,
  color: "#ffffff",
  align: "left" as const,
  uppercase: false,
  spacing: 0,
  shadow: null,
};

async function studio() {
  const t = createConvexTest();
  await seedTournamentWithPlayers(t, { name: "Regional", playerCount: 2 });
  const owner = t.withIdentity(organizerIdentity);
  const [{ organization }] = await owner.query(api.organizations.listMine, {});
  const org = { organizationId: organization._id };
  const broadcastId = await owner.mutation(setup.create, {
    ...org,
    name: "Main stream",
  });
  const { outputs: sources } = (await owner.query(setup.get, { broadcastId }))!;
  const source = (label: string) => sources.find((row) => row.label === label)!;
  const store = (type: string, size = 8) =>
    rawSeed(t, "convex-test has no upload route", async (ctx) => {
      const id = await ctx.storage.store(new Blob(["x".repeat(size)]));
      // Only the runtime sets a file's type.
      await (
        ctx.db as unknown as {
          patch: (id: Id<"_storage">, value: object) => Promise<void>;
        }
      ).patch(id, { contentType: type });
      return id;
    });
  const add = async (kind: "image" | "font", name: string, type?: string) =>
    await owner.mutation(looks.addFile, {
      ...org,
      kind,
      name,
      storageId: await store(
        type ?? (kind === "image" ? "image/png" : "font/woff2"),
      ),
    });
  const look = (label: string) => {
    const { code, kind } = source(label);
    return t.query(outputs.look, { code, kind });
  };
  return { t, owner, org, broadcastId, source, store, add, look };
}

const theme = {
  name: "Harvest",
  colors: COLORS,
  fontId: null,
  logoId: null,
  sponsorIds: [],
  backgroundId: null,
};

test("a theme restyles every overlay and OBS gets addresses, not ids", async () => {
  const { add, broadcastId, look, org, owner, source } = await studio();
  const logoId = await add("image", "Logo.png");
  const fontId = await add("font", "Title.woff2");
  const themeId = await owner.mutation(looks.createTheme, {
    ...org,
    ...theme,
    logoId,
    fontId,
    sponsorIds: [logoId],
    backgroundId: await add("image", "Leaves.png"),
  });
  expect(await look("Standings")).toEqual({ kind: "palette" });
  await owner.mutation(looks.setEveryLook, {
    broadcastId,
    look: { kind: "theme", themeId },
  });
  const { files } = await owner.query(looks.list, org);
  const url = (name: string) => files.find((file) => file.name === name)!.url;
  // Each link gets only the images its layout has a place for.
  const logo = url("Logo.png");
  const drawn = {
    kind: "theme",
    colors: COLORS,
    font: url("Title.woff2"),
    logo,
    sponsors: [logo],
    background: url("Leaves.png"),
  };
  expect(await look("Standings")).toEqual(drawn);
  expect(await look("Table A match")).toEqual({ ...drawn, background: null });
  const plain = { ...drawn, sponsors: [], background: null };
  expect(await look("Commentary bar")).toEqual(plain);
  for (const label of ["Commentary nameplates", "Card"])
    expect(await look(label)).toEqual({ ...plain, logo: null });
  // One link can go back to a built-in look.
  await owner.mutation(looks.setLook, {
    outputId: source("Card").outputId,
    look: { kind: "palette", palette: "maroon" },
  });
  expect(await look("Card")).toEqual({ kind: "palette" });
  const { outputs: sources } = (await owner.query(setup.get, { broadcastId }))!;
  expect(sources.find(({ label }) => label === "Card")).toMatchObject({
    palette: "maroon",
    look: null,
  });
});

test("a template draws only its own kind, and a save reaches open overlays", async () => {
  const { add, look, org, owner, source } = await studio();
  const file = await add("image", "Frame.png");
  const font = await add("font", "Title.ttf", "font/ttf");
  const templateId = await owner.mutation(looks.createTemplate, {
    ...org,
    name: "Match",
    kind: "match",
  });
  const use = (label: string) =>
    owner.mutation(looks.setLook, {
      outputId: source(label).outputId,
      look: { kind: "template", templateId },
    });
  await use("Table A match");
  await expect(use("Card")).rejects.toThrow("another kind");
  // Until it has something to draw, the built-in layout stays up.
  expect(await look("Table A match")).toEqual({ kind: "palette" });
  const save = (saved: typeof layers, revision: number) =>
    owner.mutation(looks.saveTemplate, {
      templateId,
      name: "Match",
      layers: saved,
      revision,
    });
  const layers: Layer<Id<"broadcastFiles">>[] = [
    { type: "image", file, box: { x: 0, y: 0, w: 1920, h: 1080 } },
    { ...NAME, font, text: "Typed before it followed a player" },
    {
      type: "games",
      side: "left",
      box: BOX,
      color: "#fff000",
      won: file,
      lost: null,
    },
  ];
  await save(layers, 0);
  const { files } = await owner.query(looks.list, org);
  const [frame, title] = files.map(({ url }) => url);
  expect(await look("Table A match")).toEqual({
    kind: "template",
    layers: [
      { ...layers[0], file: frame },
      { ...NAME, font: title },
      { ...layers[2], won: frame },
    ],
  });
  // Someone else had it open since before that save.
  await expect(save([], 0)).rejects.toThrow("saved this first");
  // A copy can be changed off air.
  const copyId = await owner.mutation(looks.copyTemplate, { templateId });
  expect(
    await owner.query(looks.template, { templateId: copyId }),
  ).toMatchObject({ name: "Match copy", kind: "match", layers, revision: 0 });
  // Layers that show nothing are the same as none, and nobody waits for their
  // files.
  const unseen: typeof layers = [
    { type: "box", box: BOX, fill: null, border: null },
    { type: "box", box: BOX, fill: "#00000000", border: null },
    { ...NAME, font, field: "text", text: " " },
    {
      ...NAME,
      font,
      color: "#ffffff00",
      shadow: { color: "#000000", offset: 3 },
    },
  ];
  await save(unseen, 1);
  expect(await look("Table A match")).toEqual({ kind: "palette" });
  await save([...unseen, layers[0]], 2);
  expect(await look("Table A match")).toEqual({
    kind: "template",
    layers: [{ ...layers[0], file: frame }],
  });
});

test("a theme save based on an older version is refused", async () => {
  const { org, owner } = await studio();
  const themeId = await owner.mutation(looks.createTheme, { ...org, ...theme });
  const save = (name: string) =>
    owner.mutation(looks.saveTheme, { themeId, ...theme, name, revision: 0 });
  await save("Frost");
  await expect(save("Ember")).rejects.toThrow("saved this first");
  expect((await owner.query(looks.list, org)).themes).toMatchObject([
    { name: "Frost", revision: 1 },
  ]);
});

test("a template that cannot be drawn is refused", async () => {
  const { add, org, owner } = await studio();
  const image = await add("image", "Frame.png");
  const make = async (kind: "match" | "card" | "timer", layers: object[]) =>
    await owner.mutation(looks.saveTemplate, {
      templateId: await owner.mutation(looks.createTemplate, {
        ...org,
        name: "Draft",
        kind,
      }),
      name: "Draft",
      layers: layers as never,
      revision: 0,
    });
  const refused: [Parameters<typeof make>[0], object, string][] = [
    ["match", { ...NAME, box: { ...BOX, x: 1900 } }, "fit inside 1920"],
    ["match", { ...NAME, box: { ...BOX, w: 0 } }, "fit inside"],
    ["match", { ...NAME, box: { ...BOX, y: 0.5 } }, "fit inside"],
    ["match", { ...NAME, color: "url(https://example.com)" }, "a color"],
    ["match", { ...NAME, size: 0 }, "a size"],
    ["match", { ...NAME, lines: 9 }, "lines"],
    ["match", { ...NAME, text: "x".repeat(121) }, "characters"],
    ["match", { ...NAME, font: image }, "was deleted"],
    ["match", { type: "card", box: BOX }, "card overlay"],
    ["timer", { ...NAME }, "does not have"],
    [
      "timer",
      {
        type: "games",
        side: "left",
        box: BOX,
        color: "#ffffff",
        won: null,
        lost: null,
      },
      "match overlay",
    ],
  ];
  for (const [kind, layer, message] of refused)
    await expect(make(kind, [layer])).rejects.toThrow(message);
  await expect(
    make(
      "match",
      Array.from({ length: 41 }, () => NAME),
    ),
  ).rejects.toThrow("40 layers");
  const card = { type: "card", box: BOX };
  await make("card", [card]);
  await expect(make("card", [card, card])).rejects.toThrow("one card");
  await expect(
    owner.mutation(looks.createTheme, {
      ...org,
      ...theme,
      colors: { ...COLORS, accent: "red" },
    }),
  ).rejects.toThrow("every color");
});

test("only an image or font of a sensible size is kept, once", async () => {
  const { add, org, owner, store } = await studio();
  await expect(add("image", "Logo.svg", "image/svg+xml")).rejects.toThrow(
    "PNG, JPEG or WebP",
  );
  await expect(add("font", "Logo.png", "image/png")).rejects.toThrow("WOFF2");
  const large = await store("font/woff2", 5 * 1024 * 1024 + 1);
  const file = { ...org, kind: "font" as const, name: "Big.woff2" };
  await expect(
    owner.mutation(looks.addFile, { ...file, storageId: large }),
  ).rejects.toThrow("5 MB");
  // Deleting one would otherwise delete the other's upload.
  const storageId = await store("font/woff2");
  await owner.mutation(looks.addFile, { ...file, storageId });
  await expect(
    owner.mutation(looks.addFile, { ...file, storageId }),
  ).rejects.toThrow("already added");
});

test("a profile image and a broadcast file never share an upload", async () => {
  const { org, owner, store, t } = await studio();
  const file = { kind: "image" as const, name: "Logo.png" };
  const rival = t.withIdentity(playerIdentity(30));
  await rival.mutation(api.users.upsertMe, {});
  const { organizationId } = await rival.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Rival" },
  );
  const profile = await store("image/png");
  const setProfile = (profileImageStorageId: Id<"_storage">) =>
    owner.mutation(api.organizations.updateProfileImage, {
      ...org,
      profileImageStorageId,
    });
  await setProfile(profile);
  // Deleting the file would delete the image from the organization's page.
  for (const attempt of [
    owner.mutation(looks.addFile, { ...org, ...file, storageId: profile }),
    rival.mutation(looks.addFile, {
      organizationId,
      ...file,
      storageId: profile,
    }),
  ])
    await expect(attempt).rejects.toThrow("already added");
  const storageId = await store("image/png");
  await owner.mutation(looks.addFile, { ...org, ...file, storageId });
  await expect(setProfile(storageId)).rejects.toThrow("already added");
  const [{ organization }] = await owner.query(api.organizations.listMine, {});
  expect(organization).not.toHaveProperty("profileImageStorageId");
});

test("nothing on air can be deleted from under it", async () => {
  const { add, broadcastId, org, owner, source, t } = await studio();
  const file = await add("image", "Logo.png");
  const themeId = await owner.mutation(looks.createTheme, {
    ...org,
    ...theme,
    sponsorIds: [file],
  });
  const templateId = await owner.mutation(looks.createTemplate, {
    ...org,
    name: "Match",
    kind: "match",
  });
  const { outputId } = source("Table A match");
  await expect(
    owner.mutation(looks.removeFile, { fileId: file }),
  ).rejects.toThrow("“Harvest” uses this file");
  await owner.mutation(looks.setLook, {
    outputId,
    look: { kind: "theme", themeId },
  });
  await expect(owner.mutation(looks.removeTheme, { themeId })).rejects.toThrow(
    "Table A match on Main stream uses this",
  );
  await owner.mutation(looks.setLook, {
    outputId,
    look: { kind: "template", templateId },
  });
  await expect(
    owner.mutation(looks.removeTemplate, { templateId }),
  ).rejects.toThrow("Table A match");
  await owner.mutation(looks.removeTheme, { themeId });
  await owner.mutation(looks.removeFile, { fileId: file });
  expect(await t.run((ctx) => ctx.db.system.query("_storage").take(2))).toEqual(
    [],
  );
  // A deleted broadcast uses nothing.
  await owner.mutation(setup.remove, {
    broadcastId,
    expectedTournamentId: null,
  });
  await owner.mutation(looks.removeTemplate, { templateId });
  expect(await owner.query(looks.list, org)).toEqual({
    files: [],
    themes: [],
    templates: [],
  });
  expect(await owner.query(looks.template, { templateId })).toBeNull();
});

test("only members change looks, and never with another organization's", async () => {
  const { add, broadcastId, org, owner, source, store, t } = await studio();
  const file = await add("image", "Logo.png");
  const themeId = await owner.mutation(looks.createTheme, { ...org, ...theme });
  const templateId = await owner.mutation(looks.createTemplate, {
    ...org,
    name: "Match",
    kind: "match",
  });
  const { outputId } = source("Table A match");
  const storageId = await store("image/png");
  const attempts = (client: Pick<typeof owner, "query" | "mutation">) => [
    () => client.query(looks.list, org),
    () => client.query(looks.template, { templateId }),
    () => client.mutation(looks.generateUploadUrl, org),
    () =>
      client.mutation(looks.addFile, {
        ...org,
        kind: "image",
        name: "Theirs.png",
        storageId,
      }),
    () => client.mutation(looks.createTheme, { ...org, ...theme }),
    () => client.mutation(looks.saveTheme, { themeId, ...theme, revision: 0 }),
    () =>
      client.mutation(looks.createTemplate, {
        ...org,
        name: "Match",
        kind: "match",
      }),
    () => client.mutation(looks.copyTemplate, { templateId }),
    () =>
      client.mutation(looks.saveTemplate, {
        templateId,
        name: "Match",
        layers: [],
        revision: 0,
      }),
    () =>
      client.mutation(looks.setLook, {
        outputId,
        look: { kind: "palette", palette: "dark" },
      }),
    () =>
      client.mutation(looks.setEveryLook, {
        broadcastId,
        look: { kind: "palette", palette: "dark" },
      }),
    () => client.mutation(looks.removeTheme, { themeId }),
    () => client.mutation(looks.removeTemplate, { templateId }),
    () => client.mutation(looks.removeFile, { fileId: file }),
  ];
  const rival = t.withIdentity(playerIdentity(30));
  await rival.mutation(api.users.upsertMe, {});
  for (const attempt of attempts(rival))
    await expect(attempt()).rejects.toThrow("Unauthorized");
  for (const attempt of attempts(t)) await expect(attempt()).rejects.toThrow();

  const theirs = await rival.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Rival" },
  );
  const rivalOrg = { organizationId: theirs.organizationId };
  const rivalId = await rival.mutation(setup.create, {
    ...rivalOrg,
    name: "Rival stream",
  });
  const { outputs: sources } = (await rival.query(setup.get, {
    broadcastId: rivalId,
  }))!;
  const [match] = sources;
  for (const look of [
    { kind: "theme" as const, themeId },
    { kind: "template" as const, templateId },
  ])
    await expect(
      rival.mutation(looks.setLook, { outputId: match.outputId, look }),
    ).rejects.toThrow("was deleted");
  await expect(
    rival.mutation(looks.createTheme, { ...rivalOrg, ...theme, logoId: file }),
  ).rejects.toThrow("was deleted");
  // Every one of them works for a member, in this order.
  const staff = t.withIdentity(playerIdentity(20));
  await owner.mutation(api.organizations.inviteMember, {
    ...org,
    email: playerIdentity(20).email,
    role: "staff",
  });
  await staff.mutation(api.users.upsertMe, {});
  for (const attempt of attempts(staff)) await attempt();
});

test("a look is hidden with its output", async () => {
  const { owner, source, t } = await studio();
  const { code, outputId } = source("Standings");
  expect(await t.query(outputs.look, { code, kind: "bracket" })).toBeNull();
  await owner.mutation(setup.replaceCode, { outputId, code });
  expect(await t.query(outputs.look, { code, kind: "standings" })).toBeNull();
});
