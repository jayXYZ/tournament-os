import {
  DataSet,
  RegExpMatcher,
  englishRecommendedTransformers,
  pattern,
  resolveConfusablesTransformer,
  resolveLeetSpeakTransformer,
} from "obscenity";

import type { Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { userError } from "./errors";

// Only words that are slurs in almost any name. Everything else is left to
// the operator who reviews organization names, because a wrong refusal
// blocks an organizer with no way to appeal. `|` marks a word boundary, so
// "Spice", "Raccoon" and "Retardant" pass.
const slurs = new DataSet<{ originalWord: string }>().addPhrase((phrase) =>
  [
    pattern`nigger`,
    pattern`|nigga[s]|`,
    pattern`|niggaz|`,
    pattern`faggot`,
    pattern`|fag[s]|`,
    pattern`|chink[s]|`,
    pattern`|gook[s]|`,
    pattern`|spic[s]|`,
    pattern`|paki[s]|`,
    pattern`|wetback`,
    pattern`|raghead`,
    pattern`|towelhead`,
    pattern`|trany|`,
    pattern`|tranies|`,
    pattern`|retard[s]|`,
    pattern`|retarded|`,
  ].reduce(
    (added, word) => added.addPattern(word),
    phrase
      .addWhitelistedTerm("snigger")
      .addWhitelistedTerm("spic and span")
      .addWhitelistedTerm("spic & span")
      .addWhitelistedTerm("spic-and-span")
      .addWhitelistedTerm("chink in the"),
  ),
);
const slurMatcher = new RegExpMatcher({
  ...slurs.build(),
  ...englishRecommendedTransformers,
});
// Also a common Spanish nickname, so it is left to the reviewer.
const ambiguousMatcher = new RegExpMatcher({
  ...new DataSet<{ originalWord: string }>()
    .addPhrase((phrase) => phrase.addPattern(pattern`|kike[s]|`))
    .build(),
  ...englishRecommendedTransformers,
});
// The matcher reads whole words, so check letters spaced out one by one too.
const spacedSlur = new RegExp(
  ["nigger", "nigga", "faggot"]
    .map((word) => "(?<![a-z])" + [...word].join("[^a-z]+"))
    .join("|"),
  "i",
);

// The letters a reader sees: styled letters become plain ones, and accents and
// invisible characters are dropped.
function visibleText(name: string) {
  return name
    .replace(/[™℠№]/g, " ") // would become the letters TM, SM and No
    .normalize("NFKD")
    .replace(/[\p{M}\p{Cf}]/gu, "")
    .replaceAll("_", " ");
}

export function requireAllowedName(name: string, label: string) {
  const text = visibleText(name);
  if (slurMatcher.hasMatch(text) || spacedSlur.test(text))
    throw userError(`${label} contains a word that is not allowed`);
}

const confusables = resolveConfusablesTransformer();
const leetSpeak = resolveLeetSpeakTransformer();

// Two names with the same key look alike to a player: case, accents,
// punctuation, spacing, repeated letters, lookalike characters and digits
// used as letters are all ignored.
export function nameKey(name: string) {
  return [...name.normalize("NFKD")]
    .map((character) => {
      const plain = confusables.transform(character.codePointAt(0)!);
      if (plain === undefined) return "";
      const text = String.fromCodePoint(plain);
      // Punctuation such as "!" ends a name more often than it spells "i".
      const letter = /[\d@$]/.test(text) ? leetSpeak.transform(plain) : plain;
      return letter === undefined ? "" : String.fromCodePoint(letter);
    })
    .join("")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "")
    .replaceAll("i", "l")
    .replace(/(.)\1+/gu, "$1");
}

// Names an organizer is unlikely to hold. A match is a prompt to ask for
// proof, never a refusal: "Pokémon Night at Main Street" may be fine.
const KNOWN_NAMES = [
  "Wizards of the Coast",
  "Magic: The Gathering",
  "MagicCon",
  "Hasbro",
  "Dungeons & Dragons",
  "Pokémon",
  "Play! Pokémon",
  "Konami",
  "Yu-Gi-Oh",
  "Bandai",
  "Disney",
  "Lorcana",
  "Ravensburger",
  "Flesh and Blood",
  "Legend Story Studios",
  "Riot Games",
  "Star Wars",
  "Fantasy Flight",
  "Games Workshop",
  "Warhammer",
  "Star City Games",
  "ChannelFireball",
  "Card Kingdom",
  "TCGplayer",
  "Cardmarket",
  "Cool Stuff Inc",
  "Face to Face Games",
  "Gen Con",
  "Paper Pairings",
];
// Too short to look for inside a longer word.
const KNOWN_WORDS = ["WotC", "MTG", "SCG", "CFB", "WPN", "DCI", "PAX"];

const knownNames = KNOWN_NAMES.map((name) => ({ name, key: nameKey(name) }));
const knownWords = new Map(KNOWN_WORDS.map((word) => [nameKey(word), word]));

// What the operator should look at before approving `name`.
export async function nameWarnings(
  ctx: QueryCtx,
  organizationId: Id<"organizations">,
  name: string,
) {
  const key = nameKey(name);
  const warnings = knownNames
    .filter((known) => key.includes(known.key))
    .map((known) => `Resembles ${known.name}`);
  // Split at spaces too, so "M.T.G." and "P@X" stay whole.
  const words = [/[^\p{L}\p{N}\p{M}]+/u, /\s+/u].flatMap((separator) =>
    name.split(separator).map(nameKey),
  );
  for (const word of new Set(words)) {
    const known = knownWords.get(word);
    if (known) warnings.push(`Contains ${known}`);
  }
  if (ambiguousMatcher.hasMatch(visibleText(name)))
    warnings.push("Contains a word that can be a slur: Kike");
  if (!key) return ["Has no letters or digits"];
  const approved = await ctx.db
    .query("organizations")
    .withIndex("by_approvedNameKey", (q) => q.eq("approvedNameKey", key))
    .take(2);
  // Two rows are enough: at most one of them is this organization.
  if (approved.some((organization) => organization._id !== organizationId))
    warnings.push("Looks the same as an approved organization");
  return warnings;
}
