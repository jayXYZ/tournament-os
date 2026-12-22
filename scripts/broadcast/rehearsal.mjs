// Disposable keys and identities for the loopback rehearsal only. The browser
// gets a short-lived viewer JWT, never the fixture runner's administrator key.
import { generateKeyPairSync, sign } from "node:crypto";
import { writeFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../../packages/backend/convex/_generated/api.js";
import { isolated } from "../field-size/local.mjs";

const issuer = "https://field.invalid";
function encoder(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export async function rehearse(run) {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const kid = "local-only";
  const keys = [
    { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" },
  ];
  const jwks =
    "data:text/plain;charset=utf-8;base64," +
    Buffer.from(JSON.stringify({ keys })).toString("base64");
  function instrument(dir) {
    const providers = [
      {
        type: "customJwt",
        applicationID: "convex",
        issuer,
        algorithm: "RS256",
        jwks,
      },
    ];
    writeFileSync(
      dir + "/auth.config.ts",
      "export default " + JSON.stringify({ providers }) + ";",
    );
  }
  function viewer(subject) {
    const now = Math.floor(Date.now() / 1000);
    const body =
      encoder({ alg: "RS256", typ: "JWT", kid }) +
      "." +
      encoder({
        iss: issuer,
        aud: "convex",
        sub: subject,
        iat: now,
        exp: now + 900,
        name: subject,
        email: subject + "@field.invalid",
        email_verified: true,
      });
    const token =
      body +
      "." +
      sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url");
    return { subject, token };
  }
  return isolated(
    async ({ url }) => {
      const signed = (identity) =>
        new ConvexHttpClient(url, { auth: identity.token, logger: false });
      const owner = viewer("Director");
      const helper = viewer("Coverage");
      const other = viewer("Standby");
      const organizer = signed(owner);
      const visitor = signed(helper);
      const { lifecycle, rounds, testing, eventStaff, broadcast } =
        api.tournaments;
      const { organizationId } = await organizer.mutation(
        api.organizations.createOrganizerOrganization,
        { name: "Tournament Club" },
      );
      const tournamentId = await organizer.mutation(
        testing.createTestTournament,
        {
          organizationId,
          name: "Winter Open",
          dummyPlayerCount: 20,
          seed: 27,
          autoStart: true,
        },
      );
      const event = { tournamentId };
      const { tournament } = await organizer.query(
        lifecycle.getTournamentSetup,
        event,
      );
      const desk = () => organizer.query(broadcast.console, event);
      if (!(await desk()).unavailable)
        throw Error("Expected the unlisted event to reject coverage");
      await organizer.mutation(lifecycle.updateTournamentVisibility, {
        ...event,
        visibility: "public",
      });
      const { phases } = await organizer.query(rounds.getPairingsBoard, event);
      const [round] = phases[0].rounds;
      const roundId = round._id;
      if (round.pairingsPublishedAt === undefined)
        await organizer.mutation(rounds.publishPairings, { roundId });
      // A second desk can change Preview while the producer is using the
      // keyboard. Also produce enough reviewed tables for a second page.
      async function previewTable(table) {
        const { source, draftRevision, round } = await desk();
        const tables = await organizer.query(rounds.listRoundPairings, {
          roundId,
        });
        const { match } = tables.find(
          ({ match }) => match.tableNumber === table,
        );
        await organizer.mutation(broadcast.stageMatch, {
          ...event,
          sourceId: source.sourceId,
          draftRevision,
          selection: {
            table,
            matchId: match._id,
            roundId,
            pairingRevision: round.pairingRevision,
            rewindRevision: round.rewindRevision,
          },
        });
      }
      async function record(winsA, winsB) {
        const row = (await desk()).preview.assignment;
        const tables = await organizer.query(rounds.listRoundPairings, {
          roundId,
        });
        const { match, players } = tables.find(
          ({ match }) => match.tableNumber === row.table,
        );
        await organizer.mutation(rounds.recordMatchResult, {
          matchId: match._id,
          playerOneRegistrationId: players.find((p) => p._id === row.seatA)
            .playerId,
          playerTwoRegistrationId: players.find((p) => p._id === row.seatB)
            .playerId,
          playerOneGameWins: winsA,
          playerTwoGameWins: winsB,
          gameDraws: 0,
          note: "Private correction note",
        });
      }
      async function startClock() {
        await organizer.mutation(api.tournaments.timer.startTimer, {
          ...event,
          durationMs: 3_000_000,
        });
      }
      await visitor.mutation(api.users.upsertMe, {});
      const code = await visitor.mutation(eventStaff.issueCode, {});
      await organizer.mutation(eventStaff.assign, {
        ...event,
        role: "coverage",
        code,
      });
      const {
        page: [{ link }],
      } = await visitor.query(eventStaff.mine, {
        paginationOpts: { cursor: null, numItems: 1 },
      });
      const rosterId = await organizer.mutation(
        lifecycle.createRegistrationEvent,
        {
          organizationId,
          name: "Guest list",
          playerCapacity: 8,
          startDate: Date.now(),
        },
      );
      const roster = await organizer.query(lifecycle.getTournamentSetup, {
        tournamentId: rosterId,
      });
      await run({
        rosterCode: roster.tournament.publicCode,
        url,
        owner,
        helper,
        other,
        link,
        publicCode: tournament.publicCode,
        record,
        previewTable,
        startClock,
        async withdrawName() {
          const { source, draftRevision, preview } = await desk();
          const row = preview.assignment;
          await organizer.mutation(broadcast.reviewAppearance, {
            ...event,
            sourceId: source.sourceId,
            draftRevision,
            assignmentId: row.assignmentId,
            appearanceRevision: row.appearanceRevision,
            permissionA: { appear: true, showName: false },
            permissionB: row.permissionB,
          });
        },
        async rotate() {
          const { source } = await desk();
          await organizer.mutation(broadcast.rotateSource, {
            ...event,
            sourceId: source.sourceId,
          });
        },
      });
    },
    { instrument },
  );
}
