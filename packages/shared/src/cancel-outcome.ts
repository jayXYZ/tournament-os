// What cancelling a paid entry does with its money, up to and including the
// refund cutoff and after it. Without a cutoff the two never differ.
type CancelOutcomes<Outcome> = {
  before: Outcome;
  after: Outcome;
  cutoff?: number;
};

type Outcome<Order extends { cancelOutcomes: unknown }> =
  Order["cancelOutcomes"] extends CancelOutcomes<infer T> | null ? T : never;

// The order as it stands at `now`. The payment queries return both sides of
// the cutoff so that passing time changes the answer without another read.
// The cancel mutation makes the same comparison against its own clock.
export function orderAt<
  Order extends { cancelOutcomes: CancelOutcomes<unknown> | null },
>(
  { cancelOutcomes: outcomes, ...order }: Order,
  now: number,
): Omit<Order, "cancelOutcomes"> & { cancelOutcome: Outcome<Order> | null } {
  const past = outcomes?.cutoff !== undefined && now > outcomes.cutoff;
  const cancelOutcome = outcomes && (past ? outcomes.after : outcomes.before);
  return { ...order, cancelOutcome: cancelOutcome as Outcome<Order> | null };
}
