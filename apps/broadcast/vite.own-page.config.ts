import { defineConfig } from "vite";

// The script for an organization's own page: one file at an address that never
// changes, added to the overlay site's build.
export default defineConfig({
  ...(process.env.PP_BUNDLE_CHECK === "1" && { envDir: false }),
  publicDir: false,
  build: {
    emptyOutDir: false,
    modulePreload: { polyfill: false },
    rollupOptions: {
      input: "src/own-page.ts",
      preserveEntrySignatures: "strict",
      output: { entryFileNames: "overlay.js" },
    },
  },
});
