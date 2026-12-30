import { tanstackConfig } from "@tanstack/eslint-config";
import { defineConfig, globalIgnores } from "eslint/config";

export default defineConfig([
  ...tanstackConfig,
  globalIgnores(["dist", "src/service-worker.js"]),
]);
