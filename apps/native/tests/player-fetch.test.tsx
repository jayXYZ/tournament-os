import { afterEach, expect, test, vi } from "vitest";
import { playerFetch } from "../../../packages/tournament-core/src/player-fetch.android";

afterEach(() => vi.unstubAllGlobals());

test("Android preserves the Convex POST and aborts without falling back to Expo fetch", async () => {
  const send = vi.fn();
  const header = vi.fn();
  const open = vi.fn();
  const fallback = vi.fn();
  vi.stubGlobal("fetch", fallback);
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      open = open;
      setRequestHeader = header;
      send = send;
      onabort?: () => void;
      abort() {
        this.onabort?.();
      }
    },
  );
  const controller = new AbortController();
  const url = "https://event.convex.cloud/api/mutation";
  const pending = playerFetch(url, {
    method: "POST",
    headers: { "Convex-Client": "test", Authorization: "Bearer local" },
    body: "{}",
    signal: controller.signal,
  });
  expect(open).toHaveBeenCalledWith("POST", url, true);
  expect(header).toHaveBeenCalledWith("Convex-Client", "test");
  expect(header).toHaveBeenCalledWith("Authorization", "Bearer local");
  expect(send).toHaveBeenCalledWith("{}");
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: "AbortError" });
  expect(send).toHaveBeenCalledTimes(1);
  expect(fallback).not.toHaveBeenCalled();
  await playerFetch("https://event.convex.cloud/api/action", {
    method: "POST",
  });
  expect(fallback).toHaveBeenCalledTimes(1);
});
