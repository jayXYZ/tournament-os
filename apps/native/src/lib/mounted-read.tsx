import { createContext, useContext, useState, type ReactNode } from "react";

// A skipped query during auth recovery is not a revocation. Preserve the
// already mounted route until it resolves. A held route can never grant live
// access, even if the root identity observation resolves before this query.
// The enclosing route is keyed by session and event or link.
export const WaitingForRead = createContext(false);

export function MountedRead<T>({
  value,
  pending,
  children,
}: {
  value: T;
  pending: boolean;
  children: (read: T) => ReactNode;
}) {
  const waiting = useContext(WaitingForRead);
  const [last, setLast] = useState<{ value: T }>();
  if (!pending && (!last || last.value !== value)) setLast({ value });
  const held = pending && last;
  return (
    <WaitingForRead value={waiting || !!held}>
      {children(held ? held.value : value)}
    </WaitingForRead>
  );
}
