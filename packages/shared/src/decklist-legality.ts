import {
  constructedFormats,
  isConstructed,
  reviewAfter,
  type Catalog,
} from "./decklist-coverage";
import { boardCardCount, cardNameKey, type Boards } from "./decklist";
import type { TournamentFormat } from "./tournament-creation-utils";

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
    | "restricted"
    | "banned"
    | "ineligible"
    | "unknown"
    | "pool"
    | "delayed"
    | "unavailable";
  main: number;
  side: number;
  card?: string;
  limit?: number;
};
export type DecklistCheck = DecklistPolicy & {
  revision: number;
  dataVersion: string;
  status: CheckStatus;
  issues: DecklistIssue[];
};

function delayed(catalog: Catalog, now: number) {
  return (
    !!catalog.delayed ||
    now < catalog.updatedAt ||
    now - catalog.updatedAt >= reviewAfter
  );
}

// A refusal describes the conditions at submit time. A feed failure or
// age boundary can change enforcement without changing the source version.
export function decklistPolicyKey(
  policy: DecklistPolicy & { dataVersion: string; revision: number },
  now: number,
  catalog: Catalog | null,
) {
  return [
    policy.enforceDecklistLegality,
    policy.format,
    policy.dataVersion,
    policy.revision,
    catalog && catalog.version === policy.dataVersion
      ? delayed(catalog, now)
      : "unavailable",
  ].join("/");
}

export function checkDecklist(
  boards: Boards,
  policy: DecklistPolicy & { dataVersion?: string },
  revision: number,
  now: number,
  catalog: Catalog | null,
): DecklistCheck {
  const { format, enforceDecklistLegality } = policy;
  const result: DecklistCheck = {
    format,
    enforceDecklistLegality,
    revision,
    dataVersion: catalog?.version ?? "unavailable",
    status: "unverified",
    issues: [],
  };
  const { issues } = result;
  const main = boardCardCount(boards.maindeck);
  const side = boardCardCount(boards.sideboard);
  const minimum = isConstructed(format) ? 60 : 40;
  if (main < minimum)
    issues.push({ rule: "minimum", main, side, limit: minimum });
  if (!isConstructed(format)) {
    if (issues.length) result.status = "illegal";
    issues.push({ rule: "pool", main, side });
    return result;
  }
  if (side > 15) issues.push({ rule: "sideboard", main, side });
  const sizeViolation = issues.length > 0;
  if (sizeViolation) result.status = "illegal";
  if (
    !catalog ||
    (policy.dataVersion !== undefined && policy.dataVersion !== catalog.version)
  ) {
    issues.push({ rule: "unavailable", main, side });
    return result;
  }
  const position = constructedFormats.indexOf(format);
  const counts = new Map<
    string,
    {
      card: string;
      main: number;
      side: number;
      status?: string;
      limit?: number;
    }
  >();
  for (const board of ["maindeck", "sideboard"] as const) {
    for (const { name, quantity } of boards[board]) {
      const row = catalog.cards.get(cardNameKey(name));
      const card = row?.[3] ?? row?.[0] ?? name;
      const id = cardNameKey(card);
      const count = counts.get(id) ?? {
        card,
        main: 0,
        side: 0,
        status: row?.[1][position],
        limit: row?.[2],
      };
      count[board === "maindeck" ? "main" : "side"] += quantity;
      counts.set(id, count);
    }
  }
  for (const { status, limit, ...count } of counts.values()) {
    const total = count.main + count.side;
    if (status === "B") issues.push({ ...count, rule: "banned" });
    else if (status === "N") issues.push({ ...count, rule: "ineligible" });
    else if (status === "R" && total > 1)
      issues.push({ ...count, rule: "restricted" });
    else if (!status || limit === undefined || limit < 0)
      issues.push({ ...count, rule: "unknown" });
    else if (limit > 0 && total > limit)
      issues.push({ ...count, rule: "copies", limit });
  }
  if (!issues.length) result.status = "legal";
  else if (!sizeViolation && delayed(catalog, now))
    issues.unshift({ rule: "delayed", main, side });
  else if (issues.some((issue) => issue.rule !== "unknown"))
    result.status = "illegal";
  return result;
}

export function issueText({ rule, card, main, side, limit }: DecklistIssue) {
  const copies = `${card} (${main} main, ${side} side)`;
  switch (rule) {
    case "minimum":
      return `Maindeck has ${main} ${main === 1 ? "card" : "cards"}. Add ${(limit ?? 60) - main} to reach ${limit ?? 60}.`;
    case "sideboard":
      return `Sideboard has ${side} cards. Remove ${side - 15} to reach 15.`;
    case "copies":
      return `${copies} exceeds the limit of ${limit} across both boards.`;
    case "restricted":
      return `${copies} is restricted to one copy across both boards.`;
    case "banned":
      return `${copies} is banned in this format.`;
    case "ineligible":
      return `${copies} is outside this format.`;
    case "unknown":
      return `Could not verify ${copies}. Check the English card name.`;
    case "pool":
      return "Staff must verify the cards against your Limited pool.";
    case "delayed":
      return "Card updates are delayed. Staff will review these warnings.";
    case "unavailable":
      return "Card data is unavailable. The server will check your submission or send it for staff review.";
  }
}
