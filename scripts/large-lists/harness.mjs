import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build } from "vite";

// Build in memory without the app config, credentials or a server.
const [bundle] = await build({
  root: resolve("apps/web"),
  configFile: false,
  envFile: false,
  logLevel: "error",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: [
      { find: "@", replacement: resolve("apps/web/src") },
      {
        find: "convex/react",
        replacement: resolve("scripts/large-lists/convex.js"),
      },
    ],
  },
  build: {
    write: false,
    lib: {
      entry: resolve("scripts/large-lists/fixture.jsx"),
      formats: ["es"],
    },
    rolldownOptions: { output: { codeSplitting: false } },
  },
});
const css = bundle.output.find((o) => o.fileName.endsWith(".css")).source;
const js = bundle.output.find((o) => o.isEntry).code;

export async function mount(browser, viewport) {
  const page = await browser.newPage({ viewport });
  page.errors = [];
  page.on("pageerror", (error) => page.errors.push(error));
  await page.route("**/*", (route) => route.abort());
  await page.setContent(
    `<!doctype html><html style="--safe-top:24px;--safe-bottom:20px;--sticky-height:72px;--footer-height:80px">
      <body><main id="root" class="px-4 pb-24"></main></body></html>`,
  );
  await page.addStyleTag({ content: css });
  await page.addScriptTag({ type: "module", content: js });
  await page.waitForFunction(() => window.ready);
  return page;
}
