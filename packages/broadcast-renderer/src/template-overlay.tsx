import { TEMPLATE_SIZES } from "@paper-pairings/shared/broadcast-look";
import { Fragment, useLayoutEffect, useRef } from "react";
import { CARD_RATIO, CardPicture } from "./card-picture";
import { useClock } from "./clock";
import { FONT, fontFamily, palettes } from "./palettes";
import { templateContent } from "./template-content";
import { usePictures } from "./use-pictures";
import type { ClockData } from "./clock";
import type { TemplateData } from "./template-content";
import type {
  Box,
  Layer,
  TextLayer,
} from "@paper-pairings/shared/broadcast-look";
import type { CSSProperties, ReactNode } from "react";

const LINE = 1.2;
// How far a long name shrinks before it ends in an ellipsis.
const SMALLEST = 0.5;

const place = ({ h, w, x, y }: Box): CSSProperties => ({
  position: "absolute",
  boxSizing: "border-box",
  left: x,
  top: y,
  width: w,
  height: h,
});

// Live data over an organization's own images. The web editor draws its stage
// with this too, so what a designer sees is what OBS shows.
export function TemplateOverlay({
  layers,
  loaded,
  shows,
}: {
  layers: ReadonlyArray<Layer<string>>;
  // The images and fonts that are ready to draw.
  loaded: ReadonlyMap<string, unknown>;
  shows: TemplateData;
}) {
  // Without its picture there is nothing for the card's name to wait for.
  const pictured =
    shows.kind === "card" && layers.some(({ type }) => type === "card");
  const card = usePictures(pictured ? shows.data.card : null, ({ image }) => [
    image,
  ]);
  const content = templateContent(
    pictured
      ? { ...shows, data: { ...shows.data, card: card && card.value } }
      : shows,
  );
  if (!content) return null;
  const draw = (layer: Layer<string>): ReactNode => {
    const { box } = layer;
    switch (layer.type) {
      case "image":
        return (
          loaded.has(layer.file) && (
            <img
              alt=""
              decoding="sync"
              src={layer.file}
              style={{ ...place(box), objectFit: "contain" }}
            />
          )
        );
      case "box":
        return (
          <div
            style={{
              ...place(box),
              background: layer.fill ?? undefined,
              // A CSS border wider than the box would make the box larger.
              boxShadow:
                layer.border !== null
                  ? `inset 0 0 0 ${layer.border.width}px ${layer.border.color}`
                  : undefined,
            }}
          />
        );
      case "games":
        return (
          content.games && (
            <Games
              layer={layer}
              loaded={loaded}
              total={content.games.wins}
              wins={content.games[layer.side]}
            />
          )
        );
      case "card":
        return (
          content.card && (
            <div style={{ ...place(box), ...centered, fontFamily: FONT }}>
              <CardPicture
                image={content.card.image}
                loaded={card!.loaded}
                name={content.card.name}
                palette={palettes[shows.data.palette]}
                width={Math.min(box.w, box.h / CARD_RATIO)}
              />
            </div>
          )
        );
      case "text": {
        if (layer.field === "clock")
          return (
            content.clock && <ClockText clock={content.clock} layer={layer} />
          );
        const text =
          layer.field === "text" ? layer.text : content.text[layer.field];
        return text && <Text layer={layer}>{text}</Text>;
      }
    }
  };
  // Scryfall's rules forbid covering a card, so its picture is always on top.
  const order = [
    ...layers.filter(({ type }) => type !== "card"),
    ...layers.filter(({ type }) => type === "card"),
  ];
  return (
    <div
      style={{
        position: "relative",
        overflow: "hidden",
        ...TEMPLATE_SIZES[shows.kind],
      }}
    >
      {order.map((layer, index) => (
        <Fragment key={index}>{draw(layer)}</Fragment>
      ))}
    </div>
  );
}

const centered = {
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
} as const;

function ClockText({
  clock,
  layer,
}: {
  clock: NonNullable<ClockData>;
  layer: TextLayer<string>;
}) {
  return <Text layer={layer}>{useClock(clock)!.text}</Text>;
}

function Games({
  layer: { box, color, lost, won },
  loaded,
  total,
  wins,
}: {
  layer: Extract<Layer<string>, { type: "games" }>;
  loaded: ReadonlyMap<string, unknown>;
  total: number;
  wins: number;
}) {
  const tall = box.h > box.w;
  const size = Math.min(box.w, box.h, Math.max(box.w, box.h) / total);
  return (
    <div
      style={{
        ...place(box),
        ...centered,
        flexDirection: tall ? "column" : "row",
        justifyContent: "space-around",
      }}
    >
      {Array.from({ length: total }, (_, game) => {
        const image = game < wins ? won : lost;
        const mark = { flex: "none", width: size, height: size };
        return won || lost ? (
          <div key={game} style={mark}>
            {image && loaded.has(image) && (
              <img
                alt=""
                decoding="sync"
                src={image}
                style={{ width: "100%", height: "100%", objectFit: "contain" }}
              />
            )}
          </div>
        ) : (
          <div
            key={game}
            style={{
              ...mark,
              boxSizing: "border-box",
              border: `${Math.max(1, size / 12)}px solid ${color}`,
              borderRadius: "50%",
              background: game < wins ? color : undefined,
            }}
          />
        );
      })}
    </div>
  );
}

// Wraps to the lines it may use, then shrinks to its box, then ends in an
// ellipsis. The shadow is on the outside, where the ellipsis cannot cut it.
function Text({
  children,
  layer: {
    align,
    box,
    color,
    font,
    lines,
    shadow,
    size,
    spacing,
    uppercase,
    weight,
  },
}: {
  children: string;
  layer: TextLayer<string>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const text = ref.current!;
    const fits = (fontSize: number) => {
      text.style.fontSize = `${fontSize}px`;
      const rows = Math.max(
        1,
        Math.min(lines, Math.floor(box.h / (fontSize * LINE))),
      );
      text.style.webkitLineClamp = String(rows);
      return (
        text.scrollWidth <= text.clientWidth &&
        // A tall font reaches past its last line, but never by a whole one.
        text.scrollHeight < (rows + 1) * fontSize * LINE - 1
      );
    };
    // On every render, since a font can arrive after its text.
    const least = Math.round(size * SMALLEST);
    text.style.overflowWrap = "normal";
    let next = size;
    while (!fits(next)) {
      if (next <= least) {
        // Only a word too long even now breaks in the middle.
        text.style.overflowWrap = "anywhere";
        fits(least);
        break;
      }
      next = Math.max(least, next - Math.max(1, size / 50));
    }
  });
  return (
    <div
      style={{
        ...place(box),
        ...centered,
        filter: shadow
          ? `drop-shadow(${shadow.offset}px ${shadow.offset}px 1px ${shadow.color})`
          : undefined,
      }}
    >
      <div
        ref={ref}
        style={{
          ...(lines > 1
            ? { display: "-webkit-box", WebkitBoxOrient: "vertical" }
            : { textOverflow: "ellipsis", whiteSpace: "nowrap" }),
          width: "100%",
          overflow: "hidden",
          color,
          fontFamily: fontFamily(font),
          fontVariantNumeric: "tabular-nums",
          fontWeight: weight,
          letterSpacing: `${spacing}em`,
          lineHeight: LINE,
          textAlign: align,
          textTransform: uppercase ? "uppercase" : undefined,
        }}
      >
        {children}
      </div>
    </div>
  );
}
