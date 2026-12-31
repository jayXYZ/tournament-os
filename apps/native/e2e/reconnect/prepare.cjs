/* global __dirname */
const { writeFileSync } = require("node:fs");
const life = process.argv.includes("--life");
const modules = [
  ...(life
    ? [
        "expo-file-system",
        "expo-keep-awake",
        "expo-font",
        "expo-symbols",
        "react-native-gesture-handler",
      ]
    : []),
  "expo",
  "react",
  "react-native",
  "expo-dev-client",
  "expo-web-browser",
  "expo-linking",
  "react-native-safe-area-context",
];
writeFileSync(
  __dirname + "/package.json",
  JSON.stringify(
    {
      name: "socket-audit",
      private: true,
      version: "1.0.0",
      main: life ? "life.tsx" : "index.tsx",
      dependencies: Object.fromEntries(
        modules.map((n) => [
          n,
          require("../../../../node_modules/" + n + "/package.json").version,
        ]),
      ),
    },
    null,
    2,
  ) + "\n",
  { flag: "wx" },
);
