import { CardPicture } from "./card-picture";
import { usePictures } from "./use-pictures";
import type { CardData } from "./data";
import type { Palette } from "./palettes";

// One card in Braun Dark's thin frame, ported from ManaStream. The source is
// the card's own size, and the picture behind shows around it.
const WIDTH = 757;
const HEIGHT = 1052;
const FRAME = 6;

export function CardOverlay({
  data,
  palette,
}: {
  data: CardData;
  palette: Palette;
}) {
  const shown = usePictures(data.card, ({ image }) => [image]);
  if (!shown) return null;
  return (
    <div
      style={{
        boxSizing: "border-box",
        width: WIDTH,
        height: HEIGHT,
        padding: FRAME - 1,
        border: `1px solid ${palette.frame}`,
        fontFamily: palette.font,
      }}
    >
      <CardPicture
        image={shown.value.image}
        loaded={shown.loaded}
        name={shown.value.name}
        palette={palette}
        width={WIDTH - FRAME * 2}
      />
    </div>
  );
}
