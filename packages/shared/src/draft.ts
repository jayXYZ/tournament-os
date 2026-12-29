// Draft rules shared by the backend and both clients (CONTEXT.md "Draft").
// Sources: docs/research/mtr-draft-seating.md.

// MTR Appendix B: 25 minutes for deck registration and construction.
export const DEFAULT_BUILD_DURATION_MS = 25 * 60_000;

// Whether a phase opens with a draft. The tournament's format decides it, so
// changing the format never has to rewrite its phases. The first phase of a
// draft event always drafts. A later one does unless players keep their decks.
export function phaseDrafts(
  tournament: { format: string },
  phase: { phaseOrder: number; keepDecks?: boolean },
): boolean {
  return (
    tournament.format === "draft" &&
    (phase.phaseOrder === 1 || phase.keepDecks !== true)
  );
}

// Eight is the standard pod. Pods of six to ten still draft and pair well.
const POD_SIZE = 8;
const MIN_POD_SIZE = 6;
const MAX_POD_SIZE = 10;

// Splits a field into pods of roughly equal size (MTR 7.6). Players are dealt
// out two at a time, so an even field never has an odd pod (and its bye), and
// an odd field has exactly one.
export function podSizes(playerCount: number): number[] {
  const split = (podCount: number) => {
    const pairs = Math.floor(playerCount / 2);
    const sizes = Array.from(
      { length: podCount },
      (_, index) =>
        2 * (Math.floor(pairs / podCount) + (index < pairs % podCount ? 1 : 0)),
    );
    sizes[podCount - 1] += playerCount % 2;
    return sizes;
  };
  const podCount = Math.max(1, Math.ceil(playerCount / POD_SIZE));
  const sizes = split(podCount);
  if (podCount === 1 || Math.min(...sizes) >= MIN_POD_SIZE) return sizes;
  const fewer = split(podCount - 1);
  return Math.max(...fewer) <= MAX_POD_SIZE ? fewer : sizes;
}

export type SeatPosition = { x: number; y: number };

// Where each seat sits around a round table, in seat order, as offsets from
// its centre between -1 and 1 (y grows downward). Seat numbers run clockwise,
// so passing left moves a pack to the next seat number. The viewer's seat is
// at the bottom, where they are looking from.
export function tableSeatPositions(
  seatCount: number,
  bottomSeat = 1,
): SeatPosition[] {
  return Array.from({ length: seatCount }, (_, index) => {
    const turn = (index + 1 - bottomSeat) / seatCount;
    const angle = Math.PI / 2 + turn * 2 * Math.PI;
    return { x: Math.cos(angle), y: Math.sin(angle) };
  });
}
