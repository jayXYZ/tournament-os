import { xhrFetch as xhr } from "../../../../packages/tournament-core/src/xhr-fetch";
import { registerRootComponent } from "expo";
import { ConvexReactClient } from "convex/react";
import { ConvexClerkAuthProvider } from "@paper-pairings/core";
import { useEffect, useState } from "react";
import { Button, Text } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { EventScreen } from "../../src/app/(tabs)/(home)/tournaments/[code]";
import {
  PlayerConnectionProvider,
  usePlayerConnection,
} from "../../src/lib/player-connection";
import { Player, loadFixture, url, useAuth } from "./fixture";

const client = new ConvexReactClient(url, { unsavedChangesWarning: false });

function AuditEvent({ switchPlayer }: { switchPlayer: () => void }) {
  const [deck, setDeck] = useState(false);
  const { userId } = useAuth();
  const [code, setCode] = useState<string>();
  const { scope, status } = usePlayerConnection();
  useEffect(() => {
    void loadFixture().then(async ({ code, deck }) => {
      // Warm the XHR pool. Only the second unrelated POST loses its reply.
      const control = () =>
        xhr(url + "/control", { method: "POST", body: "probe" });
      await control();
      await control().catch(() => null);
      setDeck(deck);
      setCode(code);
    });
  }, []);
  return (
    <>
      <Text style={{ color: "white" }}>Socket audit · {status}</Text>
      {deck && (
        <Button title={userId + " · Switch player"} onPress={switchPlayer} />
      )}
      {scope && code && <EventScreen key={scope} code={code} />}
    </>
  );
}

function Audit() {
  const [player, setPlayer] = useState(1);
  return (
    <SafeAreaProvider>
      <SafeAreaView
        edges={["top"]}
        style={{ flex: 1, backgroundColor: "black" }}
      >
        <Player value={player}>
          <ConvexClerkAuthProvider client={client} useAuth={useAuth}>
            <PlayerConnectionProvider>
              <AuditEvent switchPlayer={() => setPlayer((p) => 3 - p)} />
            </PlayerConnectionProvider>
          </ConvexClerkAuthProvider>
        </Player>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
registerRootComponent(Audit);
