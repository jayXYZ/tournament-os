import { AppState } from "react-native";

// Runs when the app returns from the background, including background →
// inactive → active. iOS also goes inactive for Face ID, Control Center and
// permission prompts, which don't count.
export function onForegroundReturn(run: () => void) {
  let backgrounded = AppState.currentState === "background";
  const sub = AppState.addEventListener("change", (state) => {
    if (state === "background") backgrounded = true;
    if (state === "active" && backgrounded) {
      backgrounded = false;
      run();
    }
  });
  return () => sub.remove();
}
