import {
  constructedFormats,
  companionFlag,
  isConstructed,
  isCatalogDelayed,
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
    | "companion"
    | "notCompanion"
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
  restriction?: string;
  limit?: number;
};
export type DecklistCheck = DecklistPolicy & {
  revision: number;
  dataVersion: string;
  status: CheckStatus;
  issues: DecklistIssue[];
};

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
      ? isCatalogDelayed(catalog, now)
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
  const declared = boards.companion;
  const constructed = isConstructed(format);
  const minimum = constructed ? 60 : 40;
  if (main < minimum)
    issues.push({ rule: "minimum", main, side, limit: minimum });
  if (constructed && side > 15) issues.push({ rule: "sideboard", main, side });
  const sizeViolation = issues.length > 0;
  if (sizeViolation) result.status = "illegal";
  const available =
    catalog &&
    (policy.dataVersion === undefined ||
      policy.dataVersion === catalog.version);
  if (declared) {
    const row = available
      ? catalog.cards.get(cardNameKey(declared))
      : undefined;
    issues.push({
      rule: row && companionFlag(row) === "-" ? "notCompanion" : "companion",
      card: row?.[3] ?? row?.[0] ?? declared,
      restriction: row?.[4],
      main,
      side,
    });
  }
  if (!constructed) issues.push({ rule: "pool", main, side });
  else if (!available) issues.push({ rule: "unavailable", main, side });
  else checkCards(boards, constructedFormats.indexOf(format), catalog, issues);

  if (!issues.length) result.status = "legal";
  if (sizeViolation || !available) return result;

  const cardIssues = issues.filter(
    (issue) => issue.rule !== "companion" && issue.rule !== "pool",
  );
  if (cardIssues.length && isCatalogDelayed(catalog, now))
    issues.unshift({ rule: "delayed", main, side });
  else if (cardIssues.some((issue) => issue.rule !== "unknown"))
    result.status = "illegal";
  return result;
}

// Why staff must look at a saved list. Stored with it, so finding flagged
// lists needs no card data. Time alone never changes a stored flag: a card
// violation is confirmed only while the catalog is current, and flaggedStatus
// applies that on read.
export const reviewFlags = ["cards", "size", "unverified"] as const;
export type ReviewFlag = (typeof reviewFlags)[number];

export function reviewFlag(
  boards: Boards,
  policy: DecklistPolicy,
  catalog: Catalog | null,
): ReviewFlag | undefined {
  const { status, issues } = checkDecklist(
    boards,
    policy,
    0,
    catalog?.updatedAt ?? 0,
    catalog && { ...catalog, delayed: undefined },
  );
  if (status === "legal") return undefined;
  if (status === "unverified") return "unverified";
  return issues.some(({ rule }) => rule === "minimum" || rule === "sideboard")
    ? "size"
    : "cards";
}

export function flaggedStatus(flag: ReviewFlag, delayed: boolean): CheckStatus {
  return flag === "unverified" || (flag === "cards" && delayed)
    ? "unverified"
    : "illegal";
}

function checkCards(
  boards: Boards,
  position: number,
  catalog: Catalog,
  issues: DecklistIssue[],
) {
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
}

export function issueText({
  rule,
  card,
  main,
  side,
  limit,
  restriction,
}: DecklistIssue) {
  const copies = `${card} (${main} main, ${side} side)`;
  switch (rule) {
    case "companion":
      if (restriction)
        return `Declared Companion · ${card}. Staff must verify this starting deck restriction. ${restriction}`;
      return `Declared Companion · ${card}. Staff must verify the ability and its restriction against the starting deck.`;
    case "notCompanion":
      return `${card} does not have the Companion ability. Clear the declaration or choose another sideboard card.`;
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
