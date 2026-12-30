export type Zone = {
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
};

// Setup help behind ?guides=1: where to put each camera, in OBS's own units.
export function Guides({ zones }: { zones: Array<Zone> }) {
  return zones.map(({ h, label, w, x, y }) => (
    <div
      key={label}
      style={{
        position: "absolute",
        display: "grid",
        placeContent: "center",
        boxSizing: "border-box",
        left: x,
        top: y,
        width: w,
        height: h,
        border: "2px dashed #fff",
        background: "rgba(0, 0, 0, 0.55)",
        color: "#fff",
        font: "500 18px/1.5 sans-serif",
        textAlign: "center",
      }}
    >
      <strong>{label}</strong>
      <span>
        Position {x}, {y}
      </span>
      <span>
        Size {w} × {h}
      </span>
    </div>
  ));
}
