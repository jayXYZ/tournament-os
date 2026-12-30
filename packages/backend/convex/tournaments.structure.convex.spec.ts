// @vitest-environment node
import { readFileSync } from "node:fs";

import { expect, test } from "vitest";
import { DATABASE_IO_BATCH_SIZE, mapAsyncInBatches } from "./model/batching";
import { roundHasRecordedResult } from "./model/tournaments";

const schemaSource = readFileSync(
  new URL("./schema.ts", import.meta.url),
  "utf8",
);
const validatorsSource = readFileSync(
  new URL("./validators.ts", import.meta.url),
  "utf8",
);

const tournamentModules = {
  lifecycle: new URL("./tournaments/lifecycle.ts", import.meta.url),
  registrations: new URL("./tournaments/registrations.ts", import.meta.url),
  rounds: new URL("./tournaments/rounds.ts", import.meta.url),
  testing: new URL("./tournaments/testing.ts", import.meta.url),
};
const modelModules = {
  tournaments: new URL("./model/tournaments.ts", import.meta.url),
  registrations: new URL("./model/registrations.ts", import.meta.url),
  testing: new URL("./model/testing.ts", import.meta.url),
};

test("database I/O batches preserve order and bound concurrency", async () => {
  const inputs = Array.from(
    { length: DATABASE_IO_BATCH_SIZE + 1 },
    (_, index) => index,
  );
  let inFlight = 0;
  let maxInFlight = 0;

  const results = await mapAsyncInBatches(
    inputs,
    DATABASE_IO_BATCH_SIZE,
    async (input) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await Promise.resolve();
      inFlight -= 1;
      return input * 2;
    },
  );

  expect(results).toEqual(inputs.map((input) => input * 2));
  expect(maxInFlight).toBe(DATABASE_IO_BATCH_SIZE);
});

test("rewind result detection counts entered results, not automatic ones", () => {
  // Automatic results — a pairing-time bye, a drop's concession — don't make
  // the round "touched": the pairing or drop behind them survives a rewind.
  expect(
    roundHasRecordedResult([
      { match: { matchStatus: "completed", currentResultKind: "bye" } },
      { match: { matchStatus: "completed", currentResultKind: "concession" } },
      { match: { matchStatus: "upcoming", currentResultKind: undefined } },
    ]),
  ).toBe(false);
  expect(
    roundHasRecordedResult([
      { match: { matchStatus: "completed", currentResultKind: "played" } },
    ]),
  ).toBe(true);
});

test("tournament schema includes operational indexes and test config tables", () => {
  expect(schemaSource).toMatch(
    /\.index\("by_tournamentId_and_participantId", \[\s*"tournamentId",\s*"participantId",?\s*\]\)/,
  );
  expect(schemaSource).toMatch(
    /\.index\("by_tournamentId_and_entryStatus_and_participationStatus", \[\s*"tournamentId",\s*"entryStatus",\s*"participationStatus",?\s*\]\)/,
  );
  // A player's own registrations are read newest-event-first: the third
  // column is the denormalized start date, never participationStatus, so a
  // long history cannot bury the event they are currently in (see
  // listMyTournaments).
  expect(schemaSource).toMatch(
    /\.index\("by_participantId_and_entryStatus_and_tournamentStartDate", \[\s*"participantId",\s*"entryStatus",\s*"tournamentStartDate",?\s*\]\)/,
  );
  expect(schemaSource).not.toMatch(
    /\.index\("by_participantId_and_entryStatus_and_participationStatus"/,
  );
  expect(schemaSource).toMatch(/roundNumber: v\.number\(\)/);
  expect(schemaSource).toMatch(
    /\.index\("by_tournamentPhaseId_and_roundNumber", \[\s*"tournamentPhaseId",\s*"roundNumber",\s*\]\)/,
  );
  expect(schemaSource).toMatch(
    /\.index\("by_tournamentRoundId_and_tableNumber", \[\s*"tournamentRoundId",\s*"tableNumber",\s*\]\)/,
  );
  expect(schemaSource).toMatch(
    /phaseRoundMode: tournamentPhaseRoundModeValidator/,
  );
  expect(schemaSource).toMatch(
    /phaseTotalRounds: v\.union\(v\.number\(\), v\.null\(\)\)/,
  );
  expect(schemaSource).toMatch(/\.index\("by_playerId", \["playerId"\]\)/);
  expect(schemaSource).toMatch(
    /\.index\("by_tournamentRoundId_and_rank", \[\s*"tournamentRoundId",\s*"rank",?\s*\]\)/,
  );
  expect(schemaSource).toMatch(/tournamentTestConfigs: defineTable/);
  expect(schemaSource).toMatch(/testTournamentPlayers: defineTable/);
});

test("registration concerns use independent validators", () => {
  const entryValidator = validatorsSource.match(
    /export const tournamentEntryStatusValidator = v\.union\(([\s\S]*?)\);/,
  );
  const participationValidator = validatorsSource.match(
    /export const tournamentParticipationStatusValidator = v\.union\(([\s\S]*?)\);/,
  );

  expect(entryValidator?.[1]).toMatch(/"confirmed"/);
  expect(entryValidator?.[1]).toMatch(/"waitlisted"/);
  expect(participationValidator?.[1]).toMatch(/"dropped"/);
  expect(entryValidator?.[1]).not.toMatch(/"dropped"/);
});

test("the confirmed-field lookup is indexed and bounded", () => {
  const registrationsModel = readFileSync(modelModules.registrations, "utf8");
  expect(registrationsModel).toMatch(
    /export async function participantRegistrations[\s\S]*by_tournamentId_and_entryStatus_and_participationStatus[\s\S]*eq\("entryStatus", "confirmed"\)[\s\S]*take\(MAX_TOURNAMENT_PLAYERS\)/,
  );
});

test("tournament modules use the access helpers, avoid filters, and keep test events apart", () => {
  for (const path of Object.values(tournamentModules)) {
    const source = readFileSync(path, "utf8");

    expect(source).not.toMatch(/\.filter\(/);
    expect(source).toMatch(/requireOrganizerAccess|requireActiveMembership/);
  }

  const tournamentsModel = readFileSync(modelModules.tournaments, "utf8");
  expect(tournamentsModel).toMatch(/tournament\.isTestEvent !== true/);

  // Test players are Guest participants: the seeding model creates no user
  // rows (the old synthetic tokenIdentifier scheme is gone for good).
  const testingModel = readFileSync(modelModules.testing, "utf8");
  expect(testingModel).toMatch(/createGuestParticipant/);
  expect(testingModel).not.toMatch(/tokenIdentifier/);
});
