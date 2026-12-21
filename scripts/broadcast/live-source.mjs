// Run with FIELD_BACKEND pointing at convex-local-backend. No cloud selector,
// injected functions, credentials or existing database. The two anonymous
// subscriptions remain active through rotation and shutdown.
import assert from "node:assert/strict";
import { EventEmitter, on } from "node:events";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { isolated } from "../field-size/local.mjs";

const { broadcast, lifecycle } = api.tournaments;

await isolated(async ({ client, live }) => {
  const owner = client("Staff");
  const { organizationId } = await owner.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Source rehearsal" },
  );
  const tournamentId = await owner.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Synthetic event",
      format: "standard",
      playerCapacity: 16,
      startDate: Date.now() + 3600000,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 3 }],
    },
  );
  const event = { tournamentId };
  await owner.mutation(lifecycle.publishTournament, event);
  await owner.mutation(broadcast.enable, { ...event, expected: null });
  const timers = AbortSignal.timeout(30_000);
  const cleanup = [];
  async function watch() {
    const { source, draftRevision } = await owner.query(
      broadcast.console,
      event,
    );
    const events = new EventEmitter();
    const frames = on(events, "graphic", { signal: timers });
    const received = [];
    const stop = live.onUpdate(
      broadcast.source,
      { sourceKey: source.sourceKey, nonce: "local" },
      (frame) => {
        received.push(frame.kind);
        events.emit("graphic", frame);
      },
      () => events.emit("error", new Error("Anonymous source query failed")),
    );
    cleanup.push(() => {
      stop();
      void frames.return();
    });
    async function next(kind) {
      const {
        value: [frame],
      } = await frames.next();
      assert.deepEqual(frame, { kind });
    }
    await next("blank");
    const target = { ...event, sourceId: source.sourceId };
    const staged = await owner.mutation(broadcast.stageGraphic, {
      ...target,
      draftRevision,
      choice: { kind: "test" },
    });
    await owner.mutation(broadcast.take, {
      ...target,
      ...staged,
      programRevision: source.programRevision,
    });
    await next("test");
    return { target, next, received };
  }
  try {
    const first = await watch();
    await owner.mutation(broadcast.rotateSource, first.target);
    await first.next("blank");
    const replacement = await watch();
    await owner.mutation(broadcast.disable, replacement.target);
    await replacement.next("blank");
    for (const subscription of [first, replacement]) {
      assert.deepEqual(subscription.received, ["blank", "test", "blank"]);
    }
    console.log(
      "Two anonymous subscriptions observed blank → test → blank through rotation and shutdown.",
    );
  } finally {
    for (const stop of cleanup) stop();
  }
});
