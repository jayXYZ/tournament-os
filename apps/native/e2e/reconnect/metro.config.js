const path = require("node:path");
const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);
config.resolver.resolveRequest = (context, name, platform) => {
  if (
    [
      "@clerk/expo",
      "@clerk/expo/native-components",
      "expo-router",
      "@/lib/notification-device",
    ].includes(name)
  ) {
    return { type: "sourceFile", filePath: path.join(__dirname, "fixture.ts") };
  }
  if (name.startsWith("@/"))
    name = path.resolve(__dirname, "../../src", name.slice(2));
  return context.resolveRequest(context, name, platform);
};
module.exports = config;
