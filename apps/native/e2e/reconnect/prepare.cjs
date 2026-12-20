/* global __dirname */
const { writeFileSync } = require("node:fs");
const modules = [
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
      main: "index.tsx",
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
