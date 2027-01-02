import { SymbolView, type SFSymbol, type SymbolViewProps } from "expo-symbols";
import type { AndroidSymbol } from "@/lib/android-symbols";

export type SymbolName = { ios?: SFSymbol; android: AndroidSymbol };

export type ControlSymbolProps = Pick<
  SymbolViewProps,
  "tintColor" | "fallback" | "weight"
> & { name: SymbolName; size: number };

// SF Symbols on iOS. Android has its own file.
export function ControlSymbol(props: ControlSymbolProps) {
  return <SymbolView {...props} />;
}
