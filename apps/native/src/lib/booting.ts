import { createContext, useCallback, useContext, useState } from "react";

// True while BootScreen covers the navigator. A screen underneath must not
// announce itself or start the camera.
const Booting = createContext(false);
export const BootingProvider = Booting.Provider;
export const useBooting = () => useContext(Booting);

// Outlives the root layout, which expo-router unmounts while it shows an
// unmatched link. Coming back is not another boot.
let booted = false;

export function useBoot() {
  const [needed] = useState(!booted);
  const [booting, setBooting] = useState(needed);
  const finish = useCallback(() => {
    booted = true;
    setBooting(false);
  }, []);
  return { needed, booting, finish };
}
