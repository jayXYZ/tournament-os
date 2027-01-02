import { useRouter } from "expo-router";

import { Button } from "@/components/button";

// To the list of an event's sessions (CONTEXT.md "Series"), which the join
// screen shows for the series' code or its invite.
export function SeriesLink({
  code,
  label = "See all sessions",
}: {
  code: string;
  label?: string;
}) {
  const router = useRouter();
  return (
    <Button
      label={label}
      variant="outline"
      onPress={() =>
        router.push({ pathname: "/join/[code]", params: { code } })
      }
    />
  );
}
