import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();
crons.cron(
  "Refresh tabletop card legality",
  "0 12 * * 4", // Thursday at noon UTC, ahead of weekend events.
  internal.catalogRefresh.refresh,
  {},
);
export default crons;
