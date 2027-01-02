import { registerRootComponent } from "expo";
import { useState } from "react";
import { Text, View } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { Action, ui } from "../../src/components/player/controls";
import {
  History,
  Standings,
  useDropReview,
} from "../../src/components/player/results";
import { frames, Selected } from "./fixture";

function Replay() {
  const [step, setStep] = useState(0);
  const frame = frames[Math.floor(step / 2)];
  const review = useDropReview();
  return (
    <SafeAreaProvider>
      <SafeAreaView style={{ flex: 1, backgroundColor: "black" }}>
        <View
          style={[
            ui.row,
            { padding: 8, paddingRight: 88, justifyContent: "space-between" },
          ]}
        >
          <Action
            label="Back"
            disabled={!step}
            onPress={() => setStep(step - 1)}
          />
          <Text style={ui.text}>
            {step + 1} · {frame.label}
          </Text>
          <Action
            label="Next"
            disabled={step === frames.length * 2 - 1}
            onPress={() => setStep(step + 1)}
          />
        </View>
        <Selected.Provider value={frame}>
          {step % 2 === 0 ? (
            <History
              current={frame.current}
              tournamentId={frame.tournamentId}
              reporting={false}
              dropReview={review}
            />
          ) : (
            <Standings
              event={{
                tournament: {
                  _id: frame.tournamentId,
                  publicCode: "ABC123",
                  lifecycle: "in_progress",
                },
                publication: { standingsOpen: true },
              }}
            />
          )}
        </Selected.Provider>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
registerRootComponent(Replay);
