import { useQuery } from "convex/react";
import type { OptionalRestArgsOrSkip } from "convex/react";
import { getFunctionName, type FunctionReference } from "convex/server";
import { useState } from "react";

// useQuery for a result that stops changing, such as a finished event's
// standings. While `settled` is false this is a live subscription. Once it is
// true, the next answer `isFinal` accepts is kept and the subscription ends,
// so an idle page holds nothing open and a reconnect doesn't send the whole
// table again. `settled` turning false, or any change of arguments, goes back
// to the live query.
//
// The caller must watch who may read the result through another live query and
// unmount this when access ends: a kept answer cannot notice. `isFinal` also
// decides on an empty (null) answer. It must turn that down where null can be a
// refusal, as the default does.
export function useSettledQuery<TQuery extends FunctionReference<"query">>(
  query: TQuery,
  args: TQuery["_args"] | "skip",
  settled: boolean,
  isFinal: (result: TQuery["_returnType"]) => boolean = (result) =>
    result !== null,
): TQuery["_returnType"] | undefined {
  const key =
    settled && args !== "skip"
      ? JSON.stringify([getFunctionName(query), args])
      : null;
  const [kept, setKept] = useState<{
    key: string;
    result: TQuery["_returnType"];
  } | null>(null);
  const hit = key !== null && kept?.key === key ? kept : null;
  const live = useQuery(
    query,
    ...([hit ? "skip" : args] as OptionalRestArgsOrSkip<TQuery>),
  );
  if (hit) return hit.result;
  if (key === null) {
    if (kept) setKept(null);
  } else if (live !== undefined && isFinal(live)) {
    setKept({ key, result: live });
  }
  return live;
}

// Nothing competitive changes once an event has ended: a Rewind, a result and
// a drop all need it under way. A player's name still can.
export function isEnded(lifecycle: string) {
  return lifecycle === "completed" || lifecycle === "cancelled";
}

// Staff can still release reviewed standings after the event completes. Until
// then the table on show is a provisional one, or none. A cancelled event's can
// no longer be released.
export function standingsAreFinal(
  lifecycle: string,
  standings: { final?: boolean } | null | undefined,
) {
  return (
    lifecycle === "cancelled" || (!!standings && standings.final !== false)
  );
}
