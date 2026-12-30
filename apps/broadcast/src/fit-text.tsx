import { useLayoutEffect, useRef } from "react";
import type { CSSProperties } from "react";

// One line that shrinks to its box, then ends in an ellipsis. Player and deck
// names have no length limit a layout can rely on.
export function FitText({
  children,
  max,
  min,
  style,
}: {
  children: string;
  max: number;
  min: number;
  style?: CSSProperties;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const box = ref.current!;
    box.style.fontSize = `${max}px`;
    if (box.scrollWidth > box.clientWidth)
      box.style.fontSize = `${Math.max(min, Math.floor((max * box.clientWidth) / box.scrollWidth))}px`;
    // On every render, since a neighbor coming or going changes the box too.
  });
  return (
    <div
      ref={ref}
      style={{
        // Until it is fitted, so a neighbor measures its real size.
        fontSize: max,
        maxWidth: "100%",
        overflow: "hidden",
        textOverflow: "ellipsis",
        whiteSpace: "nowrap",
        ...style,
      }}
    >
      {children}
    </div>
  );
}
