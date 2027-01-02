import { useFonts } from "expo-font";
import { Text, View } from "react-native";
import { androidSymbols } from "@/lib/android-symbols";
import type { ControlSymbolProps } from "./control-symbol";

const font = "PaperPairingsSymbols";
const fonts = { [font]: require("../../assets/fonts/material-symbols.ttf") };

// Draws the same Material Symbols glyphs as expo-symbols, from a font with
// only the icons this app uses. The glyph ignores the system text size, so it
// stays inside its box.
export function ControlSymbol({
  name,
  size,
  tintColor,
  fallback,
}: ControlSymbolProps) {
  const [loaded, error] = useFonts(fonts);
  if (error) return fallback;
  return (
    <View style={{ width: size, height: size }}>
      {loaded && (
        <Text
          aria-hidden
          allowFontScaling={false}
          style={{
            fontFamily: font,
            color: tintColor,
            fontSize: size,
            lineHeight: size,
          }}
        >
          {String.fromCharCode(androidSymbols[name.android])}
        </Text>
      )}
    </View>
  );
}
