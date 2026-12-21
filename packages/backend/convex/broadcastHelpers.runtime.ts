import { api } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

export const broadcast = api.tournaments.broadcast;

export async function broadcastFixture(
  options: Partial<Parameters<typeof seedTournamentWithPlayers>[1]> = {},
) {
  const t = createConvexTest();
  const { tournamentId, registrationIds } = await seedTournamentWithPlayers(t, {
    name: "Open invitational",
    playerCount: 4,
    ...options,
  });
  const organizer = t.withIdentity(organizerIdentity);
  const event = { tournamentId };
  const desk = () => organizer.query(broadcast.console, event);
  async function enable() {
    const expected = (await desk()).configuration;
    const { sourceId } = await organizer.mutation(broadcast.enable, {
      ...event,
      expected,
    });
    const source = (await desk()).source!;
    const input = { sourceKey: source.sourceKey, nonce: "test" };
    const read = () => t.query(broadcast.source, input);
    return { target: { tournamentId, sourceId }, sourceId, input, read };
  }
  async function visit(
    role: "coverage" | "judge" | "scorekeeper" = "coverage",
    number = 99,
  ) {
    const visitor = t.withIdentity(playerIdentity(number));
    const userId = await visitor.mutation(api.users.upsertMe, {});
    const code = await visitor.mutation(
      api.tournaments.eventStaff.issueCode,
      {},
    );
    const staffId = await organizer.mutation(
      api.tournaments.eventStaff.assign,
      { ...event, code, role },
    );
    const link = (await t.run((ctx) => ctx.db.get(staffId)))!.link;
    return { visitor, userId, staffId, link };
  }
  return {
    t,
    organizer,
    registrationIds,
    tournamentId,
    event,
    desk,
    enable,
    visit,
  };
}
