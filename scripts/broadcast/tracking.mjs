// Instrument the disposable local copy only. Compare the same writers and
// queries on small and full fields, without logging a key or writer credential.
import assert from "node:assert/strict";
import { setTimeout as pause } from "node:timers/promises";
import { readFileSync, writeFileSync } from "node:fs";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { isolated } from "../field-size/local.mjs";

const {
  broadcast: b,
  eventStaff,
  testing,
  lifecycle,
  rounds,
} = api.tournaments;

function instrument(dir) {
  const path = dir + "/tournaments/broadcast.ts";
  let code = readFileSync(path, "utf8");
  for (const [name, returns, handler] of [
    ["source", "broadcastGraphic", "projection.source"],
    ["controller", "v.union(v.null(), controllerView)", "control.controller"],
    ["observe", "acknowledgement", "observations.observe"],
  ]) {
    const match = "returns: " + returns + ",\n  handler: " + handler + ",";
    assert.equal(code.split(match).length, 2, name);
    code = code.replace(
      match,
      `returns: v.object({value:${returns},cost:v.record(v.string(),v.number())}),
   handler:async(ctx,args)=>{
     const value=await ${handler}(ctx,args);
     const cost=Object.fromEntries(Object.entries(await ctx.meta.getTransactionMetrics()).map(([k,v])=>[k,v.used]));
     return {value,cost};
   },`,
    );
  }
  writeFileSync(path, code);
}

async function measure(client, size) {
  const owner = client("Owner" + size);
  const helper = client("Visiting" + size);
  const anonymous = client();
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Rehearsal " + size },
  );
  const tournamentId = await owner.mutation(testing.createTestTournament, {
    organizationId,
    dummyPlayerCount: size,
    autoStart: true,
    seed: 27,
  });
  // Let the large fixture's registration and pairing burst leave the
  // local backend's one-second write window before running the commands.
  if (size === 2048) await pause(1500);
  const event = { tournamentId };
  const consoleView = () => owner.query(b.console, event);
  assert.ok((await consoleView()).unavailable);
  await owner.mutation(lifecycle.updateTournamentVisibility, {
    ...event,
    visibility: "public",
  });
  const { sourceId } = await owner.mutation(b.enable, {
    ...event,
    expected: null,
  });
  const target = { ...event, sourceId };
  const { source, round, draftRevision } = await consoleView();
  const { roundId, pairingRevision, rewindRevision } = round;
  if (!round.published)
    await owner.mutation(rounds.publishPairings, { roundId });
  const [{ match }] = await owner.query(rounds.listRoundPairings, { roundId });
  const { assignmentId } = await owner.mutation(b.stageMatch, {
    ...target,
    draftRevision,
    selection: {
      roundId,
      pairingRevision,
      rewindRevision,
      matchId: match._id,
      table: match.tableNumber,
    },
  });
  const preview = await consoleView();
  const permission = { appear: true, showName: true };
  const { appearanceRevision } = await owner.mutation(b.reviewAppearance, {
    ...target,
    draftRevision: preview.draftRevision,
    assignmentId,
    appearanceRevision: preview.preview.assignment.appearanceRevision,
    permissionA: permission,
    permissionB: permission,
  });
  const approved = await consoleView();
  await owner.mutation(b.take, {
    ...target,
    draftRevision: approved.draftRevision,
    programRevision: source.programRevision,
  });
  await helper.mutation(api.users.upsertMe, {});
  const code = await helper.mutation(eventStaff.issueCode, {});
  const staffId = await owner.mutation(eventStaff.assign, {
    ...event,
    code,
    role: "coverage",
  });
  const {
    page: [{ link }],
  } = await helper.query(eventStaff.mine, {
    paginationOpts: { cursor: null, numItems: 5 },
  });
  const grant = await owner.mutation(b.grantOperator, {
    ...target,
    staffId,
    assignmentId,
    appearanceRevision,
    controlRevision: approved.controlRevision,
  });
  const context = { kind: "staff", link };
  const claim = await helper.mutation(b.claimController, { ...grant, context });
  const { value: phone, cost: controller } = await helper.query(b.controller, {
    context,
    nonce: "online",
  });
  const command = {
    ...claim,
    context,
    observationRevision: phone.observationRevision,
    gameGeneration: phone.gameGeneration,
    commandId: "local_rehearsal",
    operation: { kind: "life", seatId: phone.seatA, delta: -3 },
  };
  const { value: ack, cost: observe } = await helper.mutation(
    b.observe,
    command,
  );
  assert.deepEqual((await helper.mutation(b.observe, command)).value, ack);
  const { value: frame, cost: read } = await anonymous.query(b.source, {
    sourceKey: source.sourceKey,
    nonce: "after",
  });
  assert.equal(frame.left.life, 17);
  await owner.mutation(b.takeOver, {
    ...target,
    assignmentId,
    appearanceRevision,
    controlRevision: claim.controlRevision,
  });
  assert.equal(
    (await helper.query(b.controller, { context, nonce: "handoff" })).value,
    null,
  );
  assert.equal((await consoleView()).control.assignment.observed.lifeA, 17);
  const metrics = { controller, observe, source: read };
  assert.equal(observe.documentsWritten, 1);
  assert.equal(read.documentsWritten + controller.documentsWritten, 0);
  for (const [name, cost] of Object.entries(metrics)) {
    console.log(
      size,
      name,
      cost.documentsRead,
      "documents read,",
      cost.documentsWritten,
      "written",
    );
  }
  return metrics;
}

await isolated(
  async ({ client }) => {
    const small = await measure(client, 16);
    const large = await measure(client, 2048);
    for (const key of Object.keys(small)) {
      for (const metric of [
        "documentsRead",
        "databaseQueries",
        "documentsWritten",
      ]) {
        assert.ok(Number.isInteger(small[key][metric]), metric);
        assert.equal(
          small[key][metric],
          large[key][metric],
          key + " " + metric,
        );
      }
    }
  },
  { instrument },
);
