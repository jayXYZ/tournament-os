import {
  createContext,
  createRef,
  useCallback,
  useContext,
  useState,
  type ComponentRef,
  type RefObject,
} from "react";
import { Animated, type View } from "react-native";

// True while BootScreen covers the navigator. A screen underneath must not
// announce itself or start the camera.
const Booting = createContext(false);
export const BootingProvider = Booting.Provider;
export const useBooting = () => useContext(Booting);

// How BootScreen hands over to a screen showing the brand lockup, which puts
// `mark` on its own mark for BootScreen's to fly to. `progress` stays at 0
// until BootScreen leaves, then runs to 1 and drives both sides, so they can't
// drift apart. The lockup is hidden below 1, so never interrupt the run: the
// native driver would report where it stopped after any value set here.
export type Arrival = {
  progress: Animated.Value;
  mark: RefObject<ComponentRef<typeof View> | null>;
};
export const createArrival = (progress: number): Arrival => ({
  progress: new Animated.Value(progress),
  mark: createRef<ComponentRef<typeof View>>(),
});
const ArrivalContext = createContext(createArrival(1));
export const ArrivalProvider = ArrivalContext.Provider;
export const useArrival = () => useContext(ArrivalContext);

// Outlives the root layout, which expo-router unmounts while it shows an
// unmatched link. Coming back is not another boot.
let booted = false;

export function useBoot() {
  const [needed] = useState(!booted);
  const [booting, setBooting] = useState(needed);
  const [arrival] = useState(() => createArrival(needed ? 0 : 1));
  const finish = useCallback(() => {
    booted = true;
    setBooting(false);
  }, []);
  return { needed, booting, finish, arrival };
}
