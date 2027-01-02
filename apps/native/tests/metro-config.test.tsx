// @vitest-environment node
import { createRequire } from "node:module";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);

// Lazy imports inside the package crashed Android when Life Tracker opened.
it("loads Gesture Handler's native module before its root view", async () => {
  const { transformer } = require("../metro.config.js");
  const { transform } = await transformer.getTransformOptions();
  const { blockList } = transform.inlineRequires;
  const root = require.resolve("react-native-gesture-handler/package.json");
  const eager = Object.keys(blockList).map((file) =>
    file.slice(root.length - "package.json".length),
  );
  // Every file between the package entry and the module has to be eager.
  expect(eager).toEqual(
    expect.arrayContaining([
      "src/index.ts",
      "src/RNGestureHandlerModule.ts",
      "src/specs/NativeRNGestureHandlerModule.ts",
    ]),
  );
});
