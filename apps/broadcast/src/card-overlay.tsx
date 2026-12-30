import { CardPicture } from "./card-picture";
import { FONT, palettes } from "./palettes";
import { usePictures } from "./use-pictures";
import type { CardData } from "./output";

// One card in Braun Dark's thin frame, ported from ManaStream. The source is
// the card's own size, and the picture behind shows around it.
const WIDTH = 757;
const HEIGHT = 1052;
const FRAME = 6;

export function CardOverlay({ data }: { data: CardData }) {
  const palette = palettes[data.palette];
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
        fontFamily: FONT,
      }}
    >
      <CardPicture
        image={shown.value.image}
        loaded={shown.images}
        name={shown.value.name}
        palette={palette}
        width={WIDTH - FRAME * 2}
      />
    </div>
  );
}
