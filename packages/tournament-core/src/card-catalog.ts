import type { Catalog } from "@paper-pairings/shared/decklist-coverage";
import { useConvex, useQuery } from "convex/react";
import { useEffect, useMemo, useState } from "react";

import { api } from "@paper-pairings/backend/convex/_generated/api";

import { webPreview } from "./card-preview";

export { createPreviewCache } from "./card-preview";

const previewRetryDelays = [2000, 10000, 30000];

// Only public card data crosses the wire. Drafts stay local until submitted.
export function useCardCatalog(
  enabled = true,
  load = webPreview,
): Catalog | null {
  const client = useConvex();
  const release = useQuery(api.cardCatalog.latest, enabled ? {} : "skip");
  const contentHash = release?.contentHash;
  const [index, setIndex] = useState<{
    contentHash: string;
    cards: Catalog["cards"];
  }>();
  useEffect(() => {
    if (!contentHash) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = async (attempt: number) => {
      const cards = await load(contentHash, () =>
        client.query(api.cardCatalog.preview, { contentHash }),
      );
      if (!active) return;
      if (cards) setIndex({ contentHash, cards });
      else if (attempt < previewRetryDelays.length)
        timer = setTimeout(
          () => void request(attempt + 1),
          previewRetryDelays[attempt],
        );
    };
    void request(0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [client, contentHash, load]);
  return useMemo(() => {
    if (!release || !index || index.contentHash !== release.contentHash)
      return null;
    const { version, delayed, updatedAt } = release;
    return { version, delayed, updatedAt, cards: index.cards };
  }, [release, index]);
}
