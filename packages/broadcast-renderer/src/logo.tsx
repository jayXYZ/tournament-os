import { usePage } from "./use-page";
import type { CSSProperties } from "react";

const TURN = { seconds: 10, startedAt: 0 };

// One picture, whole and unstretched. Several take turns, by the time, so two
// sources in one scene never show different sponsors.
export function Logo({
  images,
  style,
}: {
  images: Array<string>;
  style: CSSProperties;
}) {
  const page = usePage(images.length > 1 ? TURN : null, images.length);
  if (images.length === 0) return null;
  return (
    <img
      alt=""
      decoding="sync"
      src={images[page]}
      style={{ objectFit: "contain", ...style }}
    />
  );
}
