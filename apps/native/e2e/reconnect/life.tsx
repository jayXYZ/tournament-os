import { registerRootComponent } from "expo";
import { ConvexReactClient } from "convex/react";
import { ConvexClerkAuthProvider } from "@paper-pairings/core";
import { useEffect, useState } from "react";
import { Button, Text, View } from "react-native";
import {
  SafeAreaProvider,
  SafeAreaView,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import { EventScreen } from "../../src/app/(tabs)/(home)/tournaments/[code]";
import LifeTracker from "../../src/app/(tabs)/life-tracker";
import Settings from "../../src/app/(tabs)/(settings)/settings";
import Notifications from "../../src/app/(tabs)/(settings)/notifications";
import {
  PlayerConnectionProvider,
  usePlayerConnection,
} from "../../src/lib/player-connection";
import { TabTournamentProvider } from "../../src/lib/tab-tournament";
import {
  TrackerMenuContext,
  type TrackerMenuSide,
} from "../../src/lib/tracker-menu";
import { Route, loadFixture, url, useAuth, type Params } from "./fixture";

const client = new ConvexReactClient(url, { unsavedChangesWarning: false });

function Screens({ first, second }: { first: string; second: string }) {
  const [code, select] = useState(first);
  const [tab, show] = useState<"match" | "life" | "settings">("match");
  const [side, menu] = useState<TrackerMenuSide>(null);
  const [playing, setPlaying] = useState(false);
  const { bottom } = useSafeAreaInsets();
  // Match the tab layout, which resets the tracker when the player leaves it.
  if (tab !== "life" && (playing || side)) {
    setPlaying(false);
    menu(null);
  }
  const [editor, open] = useState<Params>();
  const router = {
    navigate: ({ params }: { params: Params }) => open(params),
    canGoBack: () => true,
    back: () => show("match"),
  };
  function match(code: string) {
    select(code);
    show("match");
  }
  return (
    <TabTournamentProvider>
      <View style={{ flexDirection: "row", justifyContent: "space-evenly" }}>
        <Button title="First" onPress={() => match(first)} />
        <Button title="Second" onPress={() => match(second)} />
        <Button title="Life" onPress={() => show("life")} />
        <Button title="Prefs" onPress={() => show("settings")} />
        {editor && tab === "settings" && (
          <Button title="Back" onPress={() => open(undefined)} />
        )}
      </View>
      <Route value={{ router, params: {} }}>
        {tab === "match" && <EventScreen key={code} code={code} />}
        {tab === "life" && (
          <TrackerMenuContext
            value={{
              side,
              select: menu,
              playing,
              play: () => setPlaying(true),
              bottomInset: bottom,
            }}
          >
            <LifeTracker />
          </TrackerMenuContext>
        )}
        {tab === "settings" && !editor && <Settings />}
      </Route>
      {/* Keep the open Settings route mounted across tournament tab changes. */}
      {editor && (
        <View
          style={{ flex: 1, display: tab === "settings" ? "flex" : "none" }}
        >
          <Route value={{ router, params: editor }}>
            <Notifications />
          </Route>
        </View>
      )}
    </TabTournamentProvider>
  );
}

function Connected() {
  const { scope, status } = usePlayerConnection();
  const [events, setEvents] = useState<{ first: string; second: string }>();
  useEffect(() => {
    void loadFixture().then(({ code, secondCode }) => {
      if (!secondCode) throw Error("Start the relay with --life");
      setEvents({ first: code, second: secondCode });
    });
  }, []);
  return (
    <>
      <Text style={{ color: "white" }}>Life audit · {status}</Text>
      {scope && events && <Screens key={scope} {...events} />}
    </>
  );
}

function Audit() {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: "black" }}>
        <ConvexClerkAuthProvider client={client} useAuth={useAuth}>
          <PlayerConnectionProvider>
            <Connected />
          </PlayerConnectionProvider>
        </ConvexClerkAuthProvider>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
registerRootComponent(Audit);
