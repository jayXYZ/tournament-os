import { useRouter } from "expo-router";

import { Button } from "@/components/button";

// To the list of an event's sessions (CONTEXT.md "Series"), which the join
// screen shows for the series' code or its invite.
export function SeriesLink({ code }: { code: string }) {
  const router = useRouter();
  return (
    <Button
      label="See all sessions"
      variant="outline"
      onPress={() =>
        router.push({ pathname: "/join/[code]", params: { code } })
      }
    />
  );
}
