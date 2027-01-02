// @vitest-environment node
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

const require = createRequire(import.meta.url);

// Each list runs from the package entry to the module that has to run early.
it.each([
  [
    // Without it, opening Life Tracker crashed Android.
    "react-native-gesture-handler",
    [
      "src/index.ts",
      "src/RNGestureHandlerModule.ts",
      "src/specs/NativeRNGestureHandlerModule.ts",
    ],
  ],
  [
    "expo-notifications",
    ["build/index.js", "build/DevicePushTokenAutoRegistration.fx.js"],
  ],
])("keeps the imports inside %s eager", async (name, files) => {
  const { transformer } = require("../metro.config.js");
  const { transform } = await transformer.getTransformOptions();
  const root = dirname(require.resolve(`${name}/package.json`));
  for (const file of files)
    expect(transform.inlineRequires.blockList).toHaveProperty([
      join(root, file),
    ]);
});
