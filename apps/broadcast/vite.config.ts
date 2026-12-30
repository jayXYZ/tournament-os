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
    generateBundle: {
      // After Vite has added index.html.
      order: "post",
      handler(_options, bundle) {
        const files = Object.keys(bundle)
          .filter((file) => !file.endsWith(".html") && !file.endsWith(".map"))
          .map((file) => `/${file}`)
          .sort();
        const html = bundle["index.html"];
        if (html.type !== "asset") this.error("index.html is missing");
        // File names carry their content's hash, and the page has no hash.
        const version = createHash("sha256")
          .update(files.join())
          .update(html.source)
          .digest("hex")
          .slice(0, 12);
        const values: Record<string, unknown> = {
          __FILES__: files,
          __VERSION__: version,
        };
        const source = readFileSync(
          new URL("src/service-worker.js", import.meta.url),
          "utf8",
        ).replace(/__(FILES|VERSION)__/g, (name) =>
          JSON.stringify(values[name]),
        );
        this.emitFile({ type: "asset", fileName: "service-worker.js", source });
      },
    },
  };
}

export default defineConfig({
  // The size check must not pick up a developer's own settings.
  ...(process.env.PP_BUNDLE_CHECK === "1" && { envDir: false }),
  server: { port: 3001 },
  // OBS 33 embeds Chromium 150, well above Vite's default target.
  build: { modulePreload: { polyfill: false } },
  plugins: [viteReact(), serviceWorker()],
});
