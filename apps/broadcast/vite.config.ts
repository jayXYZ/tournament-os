import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import type { Plugin } from "vite";

// Lists every built file in the service worker, so a source that OBS
// refreshes with no internet still finds the whole page (docs/obs-trial.md).
function serviceWorker(): Plugin {
  return {
    name: "overlay-service-worker",
    apply: "build",
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle)
        .filter((file) => !file.endsWith(".html") && !file.endsWith(".map"))
        .map((file) => `/${file}`)
        .sort();
      const version = createHash("sha256")
        .update(files.join())
        .digest("hex")
        .slice(0, 12);
      const values: Record<string, unknown> = {
        __FILES__: files,
        __VERSION__: version,
      };
      const source = readFileSync(
        new URL("src/service-worker.js", import.meta.url),
        "utf8",
      ).replace(/__(FILES|VERSION)__/g, (name) => JSON.stringify(values[name]));
      this.emitFile({ type: "asset", fileName: "service-worker.js", source });
    },
  };
}

export default defineConfig({
  server: { port: 3001 },
  // OBS 33 embeds Chromium 150, well above Vite's default target.
  build: { modulePreload: { polyfill: false } },
  plugins: [viteReact(), serviceWorker()],
});
