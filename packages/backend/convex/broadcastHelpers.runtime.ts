import { api } from "./_generated/api";
import { organizerIdentity, seedTournamentWithPlayers } from "./specHelpers";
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
  return { t, organizer, registrationIds, tournamentId, event, desk, enable };
}
