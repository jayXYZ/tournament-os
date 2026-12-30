import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.cron(
  "Refresh tabletop card legality",
  // Thursday at 12:17 UTC, ahead of weekend events and off the busy hour.
  "17 12 * * 4",
  internal.catalogRefresh.refresh,
  {},
);
crons.interval(
  "Purge expired conduct history",
  { hours: 1 },
  internal.tournaments.conduct.purgeExpired,
  {},
);
crons.interval(
  "Recover outbox work",
  { seconds: 15 },
  internal.outbox.sweep,
  {},
);
export default crons;
