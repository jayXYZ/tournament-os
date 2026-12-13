// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { expect, test, vi } from "vitest";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { gzipSync, strToU8 } from "fflate";
import { useCardCatalog } from "./hooks";

const { client, metadata } = vi.hoisted(() => ({
  client: { query: vi.fn() },
  metadata: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useConvex: () => client,
  useQuery: metadata,
}));

test("a signed-out preview tracks freshness without downloading again or showing another hash", async () => {
  const json = strToU8(JSON.stringify([["Island", "LLLLLL", 0]]));
  const contentHash = bytesToHex(sha256(json));
  client.query
    .mockResolvedValueOnce(gzipSync(json).slice().buffer)
    .mockResolvedValueOnce(null);
  const latest = { version: "first", updatedAt: 1, contentHash };
  const container = document.createElement("div");
  const root = createRoot(container);
  function Probe() {
    const catalog = useCardCatalog();
    return catalog
      ? [
          catalog.version,
          catalog.updatedAt,
          !!catalog.delayed,
          catalog.cards.size,
        ].join("/")
      : "unavailable";
  }
  async function render(release: unknown) {
    metadata.mockReturnValue(release);
    await act(async () => root.render(createElement(Probe)));
    return container.textContent;
  }
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    expect(await render(latest)).toBe("first/1/false/1");
    expect(await render({ ...latest, delayed: true })).toBe("first/1/true/1");
    expect(await render({ ...latest, version: "new", updatedAt: 2 })).toBe(
      "new/2/false/1",
    );
    expect(client.query).toHaveBeenCalledOnce();
    const [query, args] = client.query.mock.calls[0];
    expect(getFunctionName(query)).toBe("cardCatalog:preview");
    expect(args).toEqual({ contentHash });
    expect(await render({ ...latest, contentHash: "changed" })).toBe(
      "unavailable",
    );
    expect(client.query).toHaveBeenCalledTimes(2);
    expect(await render(null)).toBe("unavailable");
    for (const [ref, args] of metadata.mock.calls) {
      expect(getFunctionName(ref)).toBe("cardCatalog:latest");
      expect(args).toEqual({});
    }
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
