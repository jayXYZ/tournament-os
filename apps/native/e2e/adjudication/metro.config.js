const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
// Metro can reuse a resolution for sibling imports. Redirect the whole player
// directory so the import order of controls and results cannot select live hooks.
config.resolver.resolveRequest = (context, name, platform) => {
  if (
    /^@paper-pairings\/core(\/player-writes)?$/.test(name) &&
    path.dirname(context.originModulePath) ===
      path.resolve(__dirname, "../../src/components/player")
  ) {
    return { type: "sourceFile", filePath: path.join(__dirname, "fixture.ts") };
  }
  return context.resolveRequest(context, name, platform);
};
module.exports = config;
