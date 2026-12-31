import { SymbolView, type SymbolViewProps } from "expo-symbols";
import { Platform, useWindowDimensions } from "react-native";

// Expo renders Android symbols as scalable text inside a fixed-size box.
// Keep the glyph inside its box as system text gets larger.
export function ControlSymbol({
  size,
  ...props
}: Pick<SymbolViewProps, "name" | "tintColor" | "fallback"> & {
  size: number;
}) {
  const { fontScale } = useWindowDimensions();
  if (Platform.OS !== "android") return <SymbolView {...props} size={size} />;
  return (
    <SymbolView
      {...props}
      size={size / fontScale}
      style={{
        width: size + 2,
        height: size + 2,
        alignItems: "center",
        justifyContent: "center",
      }}
    />
  );
}
