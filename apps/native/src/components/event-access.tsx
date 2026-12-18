import type { ReactNode } from "react";
import {
  usePlayerTournamentAccess,
  type PlayerTournamentAccess,
} from "@paper-pairings/core";
import { useAppAuth } from "@/lib/use-app-auth";
import { MountedRead } from "@/lib/mounted-read";
import { usePlayerConnection } from "@/lib/player-connection";

export function EventAccess({
  code,
  inviteCode,
  children,
}: {
  code: string;
  inviteCode?: string;
  children: (access: PlayerTournamentAccess) => ReactNode;
}) {
  const { scope, live } = usePlayerConnection();
  const access = usePlayerTournamentAccess(code, useAppAuth(), inviteCode);
  return (
    <MountedRead
      key={JSON.stringify([scope, code, inviteCode])}
      value={access}
      pending={
        access.state === "loading" || (!live && access.state === "unverified")
      }
    >
      {children}
    </MountedRead>
  );
}
