import { coverage, standardVersion } from "./decklist-coverage";
import manifest from "./standard-manifest.json";
import { boardCardCount, cardNameKey as key, type Boards } from "./decklist";
import type { TournamentFormat } from "./tournament-creation-utils";
import snapshot from "./standard-snapshot.json";

export { standardVersion, standardExpiry } from "./decklist-coverage";

export type DecklistPolicy = {
  format: TournamentFormat;
  enforceDecklistLegality: boolean;
};
export type CheckStatus = "legal" | "illegal" | "unverified";
export type DecklistIssue = {
  rule:
    | "minimum"
    | "sideboard"
    | "copies"
    | "banned"
    | "ineligible"
    | "unknown"
    | "unsupported"
    | "expired"
    | "unavailable";
  main: number;
  side: number;
  card?: string;
};
export type DecklistCheck = DecklistPolicy & {
  revision: number;
  dataVersion: string;
  status: CheckStatus;
  issues: DecklistIssue[];
};

function buildIndex() {
  if (snapshot.version !== standardVersion) return null;
  const identities = new Map<string, string>();
  const banned = new Set(manifest.banned);
  const unlimited = new Set(manifest.unlimited);
  const ineligible = new Set(
    snapshot.ineligible.flatMap((group) => group.split("|").map(key)),
  );
  for (const name of [
    ...snapshot.legal.flatMap((group) => group.split("|")),
    ...banned,
    ...unlimited,
  ]) {
    identities.set(key(name), name);
  }
  for (const [alias, name] of snapshot.aliases) {
    if (identities.has(key(alias)) && identities.get(key(alias)) !== name)
      return null;
    if (identities.get(key(name)) !== name) return null;
    identities.set(key(alias), name);
  }
  return { identities, banned, unlimited, ineligible };
}

let index: ReturnType<typeof buildIndex> | undefined;
// Pure, synchronous and identical on both clients and the server. Callers
// supply canonical boards. The server always supplies its own policy and time.
export function checkDecklist(
  boards: Boards,
  policy: DecklistPolicy & { dataVersion?: string },
  revision: number,
  now: number,
): DecklistCheck {
  const result: DecklistCheck = {
    format: policy.format,
    enforceDecklistLegality: policy.enforceDecklistLegality,
    revision,
    dataVersion: standardVersion,
    status: "unverified",
    issues: [],
  };
  const { issues } = result;
  const main = boardCardCount(boards.maindeck);
  const side = boardCardCount(boards.sideboard);
  const gap =
    policy.dataVersion !== undefined && policy.dataVersion !== standardVersion
      ? "unavailable"
      : coverage(policy.format, now);
  if (gap) {
    issues.push({ rule: gap, main, side });
    return result;
  }
  if (index === undefined) index = buildIndex();
  if (!index) {
    issues.push({ rule: "unavailable", main, side });
    return result;
  }
  if (main < 60) issues.push({ rule: "minimum", main, side });
  if (side > 15) issues.push({ rule: "sideboard", main, side });
  const counts = new Map<
    string,
    { card: string; main: number; side: number }
  >();
  for (const board of ["maindeck", "sideboard"] as const) {
    for (const { name, quantity } of boards[board]) {
      const card = index.identities.get(key(name)) ?? name;
      const count = counts.get(key(card)) ?? { card, main: 0, side: 0 };
      count[board === "maindeck" ? "main" : "side"] += quantity;
      counts.set(key(card), count);
    }
  }
  for (const [id, count] of counts) {
    if (!index.identities.has(id)) {
      issues.push({
        ...count,
        rule: index.ineligible.has(id) ? "ineligible" : "unknown",
      });
    } else if (index.banned.has(count.card)) {
      issues.push({ ...count, rule: "banned" });
    } else if (
      !index.unlimited.has(count.card) &&
      count.main + count.side > 4
    ) {
      issues.push({ ...count, rule: "copies" });
    }
  }
  // An unknown card cannot undo a proven violation on either board.
  if (!issues.length) result.status = "legal";
  else if (issues.some((issue) => issue.rule !== "unknown"))
    result.status = "illegal";
  return result;
}

export function issueText({ rule, card, main, side }: DecklistIssue) {
  const copies = `${card} (${main} main, ${side} side)`;
  switch (rule) {
    case "minimum":
      return `Maindeck has ${main} cards. Add ${60 - main} to reach 60.`;
    case "sideboard":
      return `Sideboard has ${side} cards. Remove ${side - 15} to reach 15.`;
    case "copies":
      return `${copies} exceeds four copies across both boards.`;
    case "banned":
      return `${copies} is banned in Standard.`;
    case "ineligible":
      return `${copies} is outside Standard.`;
    case "unknown":
      return `Could not verify ${copies}. Check the English card name or contact staff.`;
    case "unsupported":
      return "Automatic checks cover Standard only. Contact staff for manual review.";
    case "expired":
      return "Card data has expired. Retry after the next update or contact staff.";
    case "unavailable":
      return "Card data is unavailable. Retry later or contact staff.";
  }
}
