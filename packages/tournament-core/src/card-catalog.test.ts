// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { getFunctionName } from "convex/server";
import { expect, test, vi } from "vitest";
import { bytesToHex } from "@noble/hashes/utils.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { gzipSync, strToU8 } from "fflate";
import { useCardCatalog } from "./card-catalog";

const { client, metadata } = vi.hoisted(() => ({
  client: { query: vi.fn() },
  metadata: vi.fn(),
}));
vi.mock("convex/react", () => ({
  useConvex: () => client,
  useQuery: metadata,
}));

// Decoding finishes on a later task than the render that started it. React
// shows the result only once its act call ends, so flush on every attempt.
const settled = (container: HTMLElement, text: string) =>
  vi.waitFor(async () => {
    await act(async () => {});
    expect(container.textContent).toBe(text);
  });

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
    await render(latest);
    await settled(container, "first/1/false/1");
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

test("an open preview recovers from a transient failure and cancels obsolete retries", async () => {
  // Node's streams need real immediates.
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const json = strToU8(JSON.stringify([["Plains", "LLLLLL", 0]]));
  const contentHash = bytesToHex(sha256(json));
  client.query
    .mockReset()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(gzipSync(json).slice().buffer)
    .mockResolvedValue(null);
  function Probe() {
    return useCardCatalog()?.cards.has("plains") ? "ready" : "unavailable";
  }
  async function render(hash: string | null) {
    metadata.mockReturnValue(
      hash && { version: "first", updatedAt: 1, contentHash: hash },
    );
    await act(async () => root.render(createElement(Probe)));
  }
  try {
    await render(contentHash);
    expect(container.textContent).toBe("unavailable");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    await settled(container, "ready");
    expect(client.query).toHaveBeenCalledTimes(2);
    await render("obsolete");
    await render(null);
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(client.query).toHaveBeenCalledTimes(3);
    await render("unavailable");
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(client.query).toHaveBeenCalledTimes(7);
    expect(container.textContent).toBe("unavailable");
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
