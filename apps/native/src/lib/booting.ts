import { createContext, useContext } from "react";

// True while BootScreen covers the navigator, so a screen underneath does not
// announce itself.
const Booting = createContext(false);
export const BootingProvider = Booting.Provider;
export const useBooting = () => useContext(Booting);
