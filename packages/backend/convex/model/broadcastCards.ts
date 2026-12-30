import { cardNameKey } from "@paper-pairings/shared/decklist";
import { isConstructed } from "@paper-pairings/shared/decklist-coverage";
import { type Infer, v } from "convex/values";

import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import {
  cardFaceValidator,
  type cardPrintingValidator,
  featureTableSideValidator,
} from "../validators";
import {
  broadcastOutputs,
  broadcastTables,
  MOVED,
  requireOutput,
} from "./broadcasts";
import { type CardFace, cardImages, cardImageUrl } from "./cardImages";
import { decklistForRegistration } from "./decklists";
import { listsOutdated } from "./draft";
import { userError } from "./errors";
import { assignedMatch, shown } from "./featureTables";
import { publicPlayerName } from "./publicResults";

// The card and deck overlays, and the desk's controls for them. Pictures come
// from the weekly export (model/cardImages.ts). Only choosing another printing
// asks Scryfall (broadcasts/cards.ts).

type Content = Doc<"broadcastOutputs">["content"];
type DeckContent = Extract<Content, { kind: "deck" }>;
type Printing = Infer<typeof cardPrintingValidator>;

const deckCardValidator = v.object({
  name: v.string(),
  count: v.number(),
  // Null when the catalog has no picture of it.
  image: v.union(v.string(), v.null()),
});
type DeckCard = Infer<typeof deckCardValidator>;

export const deckValidator = v.object({
  player: v.union(v.string(), v.null()),
  name: v.union(v.string(), v.null()),
  companion: v.union(v.null(), deckCardValidator),
  main: v.array(deckCardValidator),
  // Without the companion.
  side: v.array(deckCardValidator),
});

// The order cards are laid out in. A card with two of these types goes with
// the first, except that anything that is a land goes last.
const TYPES = [
  "Creature",
  "Planeswalker",
  "Battle",
  "Instant",
  "Sorcery",
  "Artifact",
  "Enchantment",
];

function typeOrder(type: string) {
  const words = type.split(" ");
  if (words.includes("Land"))
    return TYPES.length + (words.includes("Basic") ? 2 : 1);
  const found = TYPES.findIndex((name) => words.includes(name));
  return found < 0 ? TYPES.length : found;
}

type Entry = Doc<"tournamentDecklists">["maindeck"][number];
const cardName = ({ catalogName, name }: Entry) => catalogName ?? name;

// Copies by card, since a list can hold one card under two spellings.
function byCard(entries: Entry[]) {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const name = cardName(entry);
    counts.set(name, (counts.get(name) ?? 0) + entry.quantity);
  }
  return counts;
}

// The list of whoever sits on one side of a feature table. Null without a
// match and after a later draft, when lists name old decks. "none" when the
// player has no list.
export async function deckScreen(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
  { featureTableId, side: seat }: Pick<DeckContent, "featureTableId" | "side">,
): Promise<Infer<typeof deckValidator> | "none" | null> {
  const table = await ctx.db.get("featureTables", featureTableId);
  // Not featureMatch, which would read all of this again for every life change.
  const assigned = table && (await assignedMatch(ctx, broadcast, table));
  if (!assigned || listsOutdated(assigned.phases, assigned.phase)) return null;
  const { display, player, registrationId } =
    assigned.seats[seat === "left" ? 0 : 1];
  const list = await decklistForRegistration(ctx, registrationId);
  if (!list) return "none";
  const registration = await ctx.db.get(
    "tournamentRegistrations",
    registrationId,
  );
  const { match } = assigned;
  const tournament = (await ctx.db.get("tournaments", match.tournamentId))!;
  const { companion: declared, sideboard } = list;
  const companion = declared
    ? sideboard.find(({ name }) => cardNameKey(name) === cardNameKey(declared))
    : undefined;
  // In draft and sealed it is the rest of the pool.
  const sideCards = isConstructed(tournament.format)
    ? sideboard.flatMap((entry) =>
        entry !== companion
          ? [entry]
          : entry.quantity > 1
            ? [{ ...entry, quantity: entry.quantity - 1 }]
            : [],
      )
    : [];
  const main = byCard(list.maindeck);
  const side = byCard(sideCards);
  const images = await cardImages(ctx, [
    ...main.keys(),
    ...side.keys(),
    ...(companion ? [cardName(companion)] : []),
  ]);
  const draw = (cards: Map<string, number>): DeckCard[] =>
    Array.from(cards, ([name, count]) => ({
      name,
      count,
      row: images.get(cardNameKey(name)),
    }))
      .sort(
        (a, b) =>
          typeOrder(a.row?.[1] ?? "") - typeOrder(b.row?.[1] ?? "") ||
          (a.row?.[2] ?? 0) - (b.row?.[2] ?? 0) ||
          a.name.localeCompare(b.name),
      )
      .map(({ count, name, row }) => ({
        name,
        count,
        image: row ? cardImageUrl(row[3], "front", "deck") : null,
      }));
  return {
    player: shown(display.name, publicPlayerName(player.playerName)),
    name: shown(display.deck, registration?.deckName?.trim() || null),
    companion: companion ? draw(new Map([[cardName(companion), 1]]))[0] : null,
    main: draw(main),
    side: draw(side),
  };
}

const deskCardValidator = v.object({
  name: v.string(),
  printingId: v.string(),
  face: cardFaceValidator,
  twoSided: v.boolean(),
  image: v.string(),
});

export const deskCardsValidator = v.array(
  v.object({
    outputId: v.id("broadcastOutputs"),
    label: v.string(),
    card: v.union(v.null(), deskCardValidator),
  }),
);

export async function deskCards(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
): Promise<Infer<typeof deskCardsValidator>> {
  const outputs = await broadcastOutputs(ctx, broadcast._id);
  return outputs.flatMap(({ _id, content, label }) => {
    if (content.kind !== "card") return [];
    const { card } = content;
    return [
      {
        outputId: _id,
        label,
        card: card && {
          ...card,
          image: cardImageUrl(card.printingId, card.face, "deck"),
        },
      },
    ];
  });
}

// One for each side of a table with a match, while lists are current.
export const deskDecksValidator = v.array(
  v.object({
    featureTableId: v.id("featureTables"),
    side: featureTableSideValidator,
    hasList: v.boolean(),
    withoutPicture: v.array(v.string()),
  }),
);

export async function deskDecks(
  ctx: QueryCtx,
  broadcast: Doc<"broadcasts">,
): Promise<Infer<typeof deskDecksValidator>> {
  const decks: Infer<typeof deskDecksValidator> = [];
  for (const { _id } of await broadcastTables(ctx, broadcast._id))
    for (const side of ["left", "right"] as const) {
      const table = { featureTableId: _id, side };
      const deck = await deckScreen(ctx, broadcast, table);
      if (deck === "none")
        decks.push({ ...table, hasList: false, withoutPicture: [] });
      else if (deck) {
        const { companion, main, side: others } = deck;
        const missing = [...(companion ? [companion] : []), ...main, ...others]
          .filter(({ image }) => !image)
          .map(({ name }) => name);
        decks.push({
          ...table,
          hasList: true,
          withoutPicture: [...new Set(missing)],
        });
      }
    }
  return decks;
}

export async function cachedPrintings(ctx: QueryCtx, name: string) {
  return await ctx.db
    .query("cardPrintings")
    .withIndex("by_key", (q) => q.eq("key", cardNameKey(name)))
    .unique();
}

// The catalog's own spelling and printing of a card.
export async function requireCard(ctx: QueryCtx, name: string) {
  const row = (await cardImages(ctx, [name])).get(cardNameKey(name));
  if (!row) throw userError("There is no picture of that card");
  return row;
}

// Shows a card at once. Without a printing, it is the catalog's.
export async function setCard(
  ctx: MutationCtx,
  args: {
    outputId: Id<"broadcastOutputs">;
    // The event the producer was on, so a late press never reaches the next.
    tournamentId: Id<"tournaments">;
    card: { name: string; printingId: string | null; face: CardFace } | null;
    // The printing on the overlay that this turns over, changes or clears, so
    // a late press never undoes another producer's choice. Null to put up a
    // card whatever is there.
    replaces: string | null;
  },
) {
  const output = await requireOutput(ctx, args.outputId);
  const broadcast = await ctx.db.get("broadcasts", output.broadcastId);
  if (broadcast?.tournamentId !== args.tournamentId) throw userError(MOVED);
  if (output.content.kind !== "card")
    throw new Error("This output does not show a card");
  const current = output.content.card;
  if (args.replaces && current?.printingId !== args.replaces)
    throw userError("The card changed. Check it and try again.");
  let card: Extract<Content, { kind: "card" }>["card"] = null;
  if (args.card) {
    const { face, name, printingId } = args.card;
    // What is on the overlay stays good after a refresh stops listing it.
    if (current?.name === name && current.printingId === printingId)
      card = { ...current, face: current.twoSided ? face : "front" };
    else {
      const row = await requireCard(ctx, name);
      const listed = [
        { printingId: row[3], twoSided: row[4] === 1 },
        ...((await cachedPrintings(ctx, name))?.printings ?? []),
      ];
      const printing = printingId
        ? listed.find((known) => known.printingId === printingId)
        : listed[0];
      if (!printing) throw userError("Choose that printing again");
      card = {
        name: row[0],
        printingId: printing.printingId,
        face: printing.twoSided ? face : "front",
        twoSided: printing.twoSided,
      };
    }
  }
  await ctx.db.patch("broadcastOutputs", output._id, {
    content: { kind: "card", card },
    updatedAt: Date.now(),
  });
}

export async function savePrintings(
  ctx: MutationCtx,
  name: string,
  printings: Printing[],
) {
  const old = await cachedPrintings(ctx, name);
  const found = { printings, fetchedAt: Date.now() };
  if (old) await ctx.db.patch("cardPrintings", old._id, found);
  else
    await ctx.db.insert("cardPrintings", { key: cardNameKey(name), ...found });
}
