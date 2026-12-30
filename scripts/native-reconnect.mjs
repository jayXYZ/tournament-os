import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { ConvexHttpClient } from "convex/browser";
import { api } from "../packages/backend/convex/_generated/api.js";
import { instrumentDeck, seedDeck, deckStatus } from "./native-deck.mjs";
import { seedLife } from "./native-life.mjs";
import { approveOrganization, isolated } from "./field-size/local.mjs";

// Use the WebSocket implementation installed with the Convex client.
const require = createRequire(import.meta.url);
const { WebSocket, WebSocketServer } = createRequire(require.resolve("convex"))(
  "ws",
);
assert.equal(process.env.FIELD_PORT, "49901");
const { lifecycle, registrations, rounds, player } = api.tournaments;
const deck = process.argv.includes("--deck");
const life = process.argv.includes("--life");
assert.ok(!life || !deck);
const subject = "Player1";
const issuer = "https://field.invalid";
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
function encode(object) {
  return Buffer.from(JSON.stringify(object)).toString("base64url");
}
function token(subject = "Player1") {
  const iat = Math.floor(Date.now() / 1000);
  const body =
    encode({ alg: "RS256", kid: "audit", typ: "JWT" }) +
    "." +
    encode({
      iss: issuer,
      sub: subject,
      aud: "convex",
      iat,
      exp: iat + 900,
      name: subject,
      email: subject + "@field.invalid",
      email_verified: true,
    });
  return (
    body +
    "." +
    sign("sha256", Buffer.from(body), privateKey).toString("base64url")
  );
}
function instrument(dir) {
  if (deck) instrumentDeck(dir);
  const keys = [
    {
      ...publicKey.export({ format: "jwk" }),
      kid: "audit",
      alg: "RS256",
      use: "sig",
    },
  ];
  const jwks =
    "data:application/json;base64," +
    Buffer.from(JSON.stringify({ keys })).toString("base64");
  const providers = [
    {
      type: "customJwt",
      issuer,
      algorithm: "RS256",
      applicationID: "convex",
      jwks,
    },
  ];
  writeFileSync(
    dir + "/auth.config.ts",
    "export default " + JSON.stringify({ providers }),
  );
}

async function seed(client, url) {
  const staff = client("Staff");
  const { organizationId } = await staff.mutation(
    api.organizations.createOrganizerOrganization,
    { name: "Socket audit" },
  );
  await approveOrganization(staff, organizationId);
  const tournamentId = await staff.mutation(
    lifecycle.createTournamentWithPhases,
    {
      organizationId,
      name: "Loopback Cup",
      format: "standard",
      decklistRequired: deck,
      playerCapacity: 4,
      startDate: Date.now() + 3600000,
      phases: [{ phaseOrder: 1, phaseRoundMode: "fixed", phaseTotalRounds: 2 }],
    },
  );
  const event = { tournamentId };
  await staff.mutation(lifecycle.publishTournament, event);
  for (const name of [subject, "Player2", "Player3", "Player4"]) {
    await client(name).mutation(registrations.registerSelf, event);
  }
  const board = () => staff.query(rounds.getPairingsBoard, event);
  const code = (await board()).tournament.publicCode;
  if (deck) return seedDeck(client, event, code);
  const roundId = await staff.mutation(rounds.startTournament, event);
  await staff.mutation(rounds.publishPairings, { roundId });
  const viewer = new ConvexHttpClient(url, { auth: token() });
  assert.equal(
    await viewer.query(api.users.viewerSubject, { observation: 1 }),
    subject,
  );
  if (life) return seedLife(client, organizationId, event, code, viewer);
  const current = () => viewer.query(player.getMyCurrentMatch, event);
  const initial = await current();
  assert.equal(initial.kind, "match");
  async function next() {
    for (const {
      match,
      players: [a, b],
    } of await staff.query(rounds.listRoundPairings, { roundId })) {
      await staff.mutation(rounds.recordMatchResult, {
        matchId: match._id,
        playerOneRegistrationId: a.playerId,
        playerTwoRegistrationId: b.playerId,
        playerOneGameWins: 2,
        playerTwoGameWins: 0,
        expectedResultRevisionId: null,
      });
    }
    await staff.mutation(rounds.completeRound, { roundId });
    await staff.mutation(rounds.advance, {
      ...event,
      expectedTarget: (await board()).advanceTarget,
    });
    const second = await staff.query(rounds.getCurrentRound, event);
    await staff.mutation(rounds.publishPairings, { roundId: second._id });
    assert.notEqual((await current()).match._id, initial.match._id);
  }
  return { code, current, next };
}

async function audit({ client, url }) {
  const { code, secondCode, current, next, command, verify } = await seed(
    client,
    url,
  );
  let mode = "up",
    fault,
    connections = 0;
  const counts = {
    queries: 0,
    mutations: 0,
    accepted: 0,
    realtimeWrites: 0,
    control: 0,
  };
  const interruptions = [];
  const deckRequests = [];
  const sockets = new WebSocketServer({ noServer: true });
  function down() {
    mode = "down";
    for (const socket of sockets.clients) socket.terminate();
  }
  async function handle(req, res) {
    if (req.method === "POST" && req.url === "/control") {
      for await (const _ of req) {
        /* consume the probe */
      }
      if (++counts.control === 2) return res.destroy();
      return res.end("ok");
    }
    if (
      req.method === "POST" &&
      (req.url === "/fixture" || (deck && req.url === "/fixture/2"))
    ) {
      res.setHeader("Cache-Control", "no-store");
      return res.end(
        JSON.stringify({
          code,
          secondCode,
          deck,
          token: token(req.url === "/fixture/2" ? "Player2" : subject),
        }),
      );
    }
    if (
      req.method !== "POST" ||
      !["/api/query", "/api/mutation"].includes(req.url)
    ) {
      res.writeHead(404).end();
      return;
    }
    const query = req.url === "/api/query";
    counts[query ? "queries" : "mutations"]++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    const { path } = JSON.parse(body);
    console.log(path, counts);
    const response = await fetch(url + req.url, {
      method: "POST",
      body,
      headers: {
        "Content-Type": "application/json",
        Authorization: req.headers.authorization ?? "",
        "Convex-Client": req.headers["convex-client"] ?? "",
      },
      redirect: "error",
    });
    const data = await response.text();
    const { status, errorData } = JSON.parse(data);
    if (deck) deckRequests.push([path, status, errorData?.code]);
    console.log("backend", status);
    if (!query && status === "success") counts.accepted++;
    if (fault === (query ? "preflight" : "loss")) {
      interruptions.push({ fault, path, status, connections });
      fault = undefined;
      down();
      if (!query) return res.destroy();
      await sleep(2000);
    }
    res
      .writeHead(response.status, { "Content-Type": "application/json" })
      .end(data);
  }
  const server = createServer(
    (req, res) => void handle(req, res).catch(() => res.destroy()),
  );
  server.on("upgrade", (req, socket, head) => {
    if (mode === "down" || !/^\/api\/[^/]+\/sync/.test(req.url))
      return socket.destroy();
    sockets.handleUpgrade(req, socket, head, (device) => {
      console.log("socket", ++connections, mode);
      const upstream = new WebSocket(url.replace("http:", "ws:") + req.url);
      device.pause();
      upstream.on("open", () => {
        if (mode === "hold") upstream.pause();
        device.resume();
      });
      for (const [from, to] of [
        [upstream, device],
        [device, upstream],
      ]) {
        from.on("error", () => from.terminate());
        from.on("close", () => to.terminate());
        from.on("message", (data, binary) => {
          if (from === device) {
            try {
              if (["Mutation", "Action"].includes(JSON.parse(data).type))
                counts.realtimeWrites++;
            } catch {
              console.error("Unrecognized client frame");
              process.exitCode = 1;
              return device.terminate();
            }
          }
          if (to.readyState === WebSocket.OPEN) to.send(data, { binary });
        });
      }
      device.on("release", () => upstream.resume());
    });
  });
  server.listen(49903, "127.0.0.1");
  await once(server, "listening");
  const lines = createInterface({ input: process.stdin });
  const stop = () => lines.close();
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  try {
    console.log(
      life
        ? "Ready: start | extend | pause | resume | restart | expire | status | override | defaults | verify | quit"
        : deck
          ? "Ready: down | hold | up | preflight | loss | catalog | correct | deadline | relax | close | reopen | status | verify | quit"
          : "Ready: down | hold | up | preflight | next | loss | status | verify | quit",
    );
    for await (const cmd of lines) {
      if (cmd === "quit") break;
      if (life) {
        assert.ok(sockets.clients.size > 0);
        await command(cmd, counts);
        continue;
      }
      if (cmd === "down") down();
      if (cmd === "hold" && mode === "down") mode = "hold";
      if (cmd === "up") {
        mode = "up";
        for (const socket of sockets.clients) socket.emit("release");
      }
      if (cmd === "preflight" || cmd === "loss") fault = cmd;
      if (deck) await command(cmd);
      else if (cmd === "next" && mode === "down") await next();
      const view = await current();
      if (deck) {
        console.log(
          { mode, fault, connections, ...counts },
          JSON.stringify(deckStatus(view)),
        );
        if (cmd === "verify") {
          assert.equal(mode, "up");
          assert.ok(sockets.clients.size > 0);
          assert.equal(fault, undefined);
          verify(view, counts, interruptions, connections, deckRequests);
        }
        continue;
      }
      if (cmd === "verify") {
        assert.equal(interruptions.length, 2);
        const [read, write] = interruptions;
        assert.equal(read.fault, "preflight");
        assert.equal(read.path, "tournaments/player:getMyCurrentMatch");
        assert.equal(read.status, "success");
        assert.equal(write.fault, "loss");
        assert.equal(write.path, "tournaments/player:reportMyMatchResult");
        assert.equal(write.status, "success");
        assert.ok(
          read.connections < write.connections &&
            write.connections < connections,
        );
        assert.ok(sockets.clients.size > 0);
        assert.equal(mode, "up");
        assert.equal(fault, undefined);
        assert.equal(view.myRegistrationStatus, "active");
        assert.equal(view.match.matchStatus, "completed");
        assert.equal(counts.queries, 2);
        assert.equal(counts.mutations, 1);
        assert.equal(counts.accepted, 1);
        assert.equal(counts.realtimeWrites, 0);
        console.log("Verified one accepted report without replay");
      }
      console.log({
        mode,
        fault,
        connections,
        ...counts,
        seat: view.myRegistrationStatus,
        round: view.round.roundName,
        match: view.match.matchStatus,
      });
    }
  } finally {
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
    lines.close();
    down();
    sockets.close();
    server.close();
    server.closeAllConnections();
  }
}
await isolated(audit, { instrument });
