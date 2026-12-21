import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { Id } from "./_generated/dataModel";
import { api } from "./_generated/api";
import {
  organizerIdentity,
  playerIdentity,
  seedTournamentWithPlayers,
} from "./specHelpers";
import { createConvexTest } from "./specHelpers.runtime";

export const broadcast = api.tournaments.broadcast;
type Request = FunctionArgs<typeof broadcast.observe>;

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
  async function ownerMembership() {
    return await t.run(async (ctx) => {
      const row = (await ctx.db.get(tournamentId))!;
      return (await ctx.db
        .query("organizationMemberships")
        .withIndex("by_organizationId_and_userId_and_status", (q) =>
          q
            .eq("organizationId", row.organizationId)
            .eq("userId", row.createdBy)
            .eq("status", "active"),
        )
        .unique())!._id;
    });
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
    ownerMembership,
  };
}

export async function pairedBroadcast(
  options: Parameters<typeof broadcastFixture>[0] = {},
) {
  return await startBroadcast(await broadcastFixture(options));
}

export async function startBroadcast(
  fixture: Awaited<ReturnType<typeof broadcastFixture>>,
) {
  const { organizer, event, desk } = fixture;
  const enabled = await fixture.enable();
  const { target } = enabled;
  const roundId = await organizer.mutation(
    api.tournaments.rounds.startTournament,
    event,
  );
  async function rows(id = roundId) {
    return await organizer.query(api.tournaments.rounds.listRoundPairings, {
      roundId: id,
    });
  }
  async function edit() {
    return { ...target, draftRevision: (await desk()).draftRevision };
  }
  async function markArgs() {
    const marker = await organizer.query(broadcast.marker, event);
    return { ...target, candidateRevision: marker!.candidateRevision };
  }
  async function selection(index = 0) {
    const current = (await desk()).round!;
    const row = (await rows(current.roundId)).filter(
      (row) => row.match.tableNumber !== undefined,
    )[index];
    return {
      matchId: row.match._id,
      roundId: current.roundId,
      table: row.match.tableNumber!,
      pairingRevision: current.pairingRevision,
      rewindRevision: current.rewindRevision,
    };
  }
  async function stage(index = 0) {
    const pick = await selection(index);
    await organizer.mutation(broadcast.stageMatch, {
      ...(await edit()),
      selection: pick,
    });
    return (await desk()).preview.assignment!;
  }
  const yes = { appear: true, showName: true };
  async function approve(permissionA = yes, permissionB = yes) {
    const preview = (await desk()).preview.assignment!;
    await organizer.mutation(broadcast.reviewAppearance, {
      ...(await edit()),
      assignmentId: preview.assignmentId,
      appearanceRevision: preview.appearanceRevision,
      permissionA,
      permissionB,
    });
    return (await desk()).preview.assignment!;
  }
  const deskContext = { kind: "desk" as const, ...event };
  async function controlArgs(selected?: {
    assignmentId: Id<"broadcastAssignments">;
    appearanceRevision: number;
  }) {
    const state = await desk();
    const { assignmentId, appearanceRevision } =
      selected ?? state.preview.assignment!;
    return {
      ...target,
      assignmentId,
      appearanceRevision,
      controlRevision: state.controlRevision,
    };
  }
  function controls(
    actor: typeof organizer,
    context: Request["context"],
    session: FunctionReturnType<typeof broadcast.takeOver>,
  ) {
    const view = () =>
      actor.query(broadcast.controller, { context, nonce: "controller" });
    let next = 0;
    async function command(
      operation: Request["operation"],
      commandId = "cmd-" + ++next,
    ) {
      const { observationRevision, gameGeneration } = (await view())!;
      return {
        ...session,
        context,
        observationRevision,
        gameGeneration,
        commandId,
        operation,
      };
    }
    const send = async (op: Request["operation"]) =>
      actor.mutation(broadcast.observe, await command(op));
    return { session, actor, context, view, command, send };
  }
  async function takeOver(selected?: Parameters<typeof controlArgs>[0]) {
    const session = await organizer.mutation(
      broadcast.takeOver,
      await controlArgs(selected),
    );
    return controls(organizer, deskContext, session);
  }
  async function phone(number = 99) {
    const helper = await fixture.visit("coverage", number);
    const { visitor, staffId, link } = helper;
    const context = { kind: "staff" as const, link };
    const view = () =>
      visitor.query(broadcast.controller, { context, nonce: "phone" });
    const grant = async () =>
      organizer.mutation(broadcast.grantOperator, {
        ...(await controlArgs()),
        staffId,
      });
    async function claim() {
      const { controlRevision, writerGeneration, assignmentId } =
        (await view())!;
      const session = await visitor.mutation(broadcast.claimController, {
        context,
        controlRevision,
        writerGeneration,
        assignmentId,
      });
      return controls(visitor, context, session);
    }
    return { ...helper, context, view, grant, claim };
  }
  async function takeArgs() {
    const state = await desk();
    return {
      ...target,
      draftRevision: state.draftRevision,
      programRevision: state.source!.programRevision,
    };
  }
  async function take() {
    return await organizer.mutation(broadcast.take, await takeArgs());
  }
  return {
    ...fixture,
    ...enabled,
    roundId,
    rows,
    edit,
    markArgs,
    selection,
    stage,
    approve,
    take,
    takeArgs,
    deskContext,
    controlArgs,
    takeOver,
    phone,
  };
}
