import { registerRootComponent } from "expo";
import Constants from "expo-constants";
import { Directory, File, Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { Text, View } from "react-native";
import { nativePreview } from "../../src/lib/card-preview";

async function check() {
  const { run, hash, gzip } = Constants.expoConfig?.extra ?? {};
  if (!__DEV__ || !/^[0-9a-f-]{36}$/i.test(run)) {
    throw new Error("Start the test server with a fresh PREVIEW_RUN UUID");
  }

  // This standalone JS runtime never mounts the player app. Redirect only
  // its cache root before the adapter constructs its first real Expo File.
  const cache = new Directory(Paths.cache, `preview-restart-${run}`);
  cache.create({ idempotent: true });
  Object.defineProperty(Paths, "cache", { value: cache });
  const imported = await import("expo-file-system");
  if (imported.Paths.cache.uri !== cache.uri)
    throw new Error("Unexpected cache root");
  const file = new File(cache, "card-preview-v1.gz");
  const warm = file.exists;
  const bytes = new Uint8Array(gzip);
  let pulls = 0;
  const cards = await nativePreview(hash, async () => {
    pulls++;
    return warm ? null : bytes.buffer;
  });

  // The core returns before the best-effort write completes.
  for (
    let i = 0;
    i < 100 && (!file.exists || file.size !== bytes.length);
    i++
  ) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const saved = file.exists ? await file.bytes() : new Uint8Array();
  const exact =
    saved.length === bytes.length && saved.every((b, i) => b === bytes[i]);
  const row = cards?.get("restart fixture");
  const pass =
    exact &&
    pulls === (warm ? 0 : 1) &&
    cards?.size === 1 &&
    JSON.stringify(row) === JSON.stringify(["Restart Fixture", "LLLLLL", 0]);
  return [
    `${pass ? "PASS" : "FAIL"} ${warm ? "warm" : "cold"}`,
    `Run ${run}`,
    `SHA-256 ${hash}`,
    `Before ${warm ? "present" : "absent"} · pulls ${pulls}`,
    `After ${saved.length} bytes · exact ${exact}`,
    JSON.stringify(row) ?? "Missing card",
  ].join("\n\n");
}

const result = check().catch((error) => `FAIL ${error}`);

function Restart() {
  const [report, setReport] = useState("Checking preview…");
  useEffect(() => {
    void result.then(setReport);
  }, []);
  return (
    <View
      style={{
        flex: 1,
        justifyContent: "center",
        backgroundColor: "white",
        padding: 24,
      }}
    >
      <Text style={{ color: "black", fontSize: 18 }}>{report}</Text>
    </View>
  );
}

registerRootComponent(Restart);
