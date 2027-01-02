import { copyFileSync, writeFileSync } from "node:fs";
import { generateKeyPairSync, sign } from "node:crypto";
import { approveOrganization, isolated } from "../field-size/local.mjs";
import { internal } from "../../packages/backend/convex/_generated/api.js";

const issuer = "https://field.invalid";
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
export async function local(
  run,
  { weekly = false, roster = false, delivery = false } = {},
) {
  if (weekly + roster + delivery > 1) throw Error("Choose one pilot fixture");
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const key = {
    ...publicKey.export({ format: "jwk" }),
    kid: "pilot",
    alg: "RS256",
    use: "sig",
  };
  const jwks =
    "data:application/json;base64," +
    Buffer.from(JSON.stringify({ keys: [key] })).toString("base64");
  function token(sub) {
    if (!sub) return null;
    const unverified = roster && sub === "Unverified";
    const iat = Math.floor(Date.now() / 1000);
    const body = [
      { alg: key.alg, kid: key.kid, typ: "JWT" },
      {
        sub,
        iss: issuer,
        aud: "convex",
        iat,
        exp: iat + 1800,
        name: sub,
        email: (unverified ? "Alpha" : sub) + "@field.invalid",
        email_verified: !unverified,
        // The disposable custom JWT provider preserves literal claim names.
        // Personal invitations check the camel-case identity field.
        ...((weekly || roster || delivery) && { emailVerified: !unverified }),
      },
    ]
      .map(encode)
      .join(".");
    return (
      body +
      "." +
      sign("RSA-SHA256", Buffer.from(body), privateKey).toString("base64url")
    );
  }
  await isolated(
    async ({ client, url, histories }) => {
      const fixture = client("Fixture");
      const actor = (sub) => {
        // No subject means the guarded local client gets no admin identity.
        const http = client();
        if (sub) http.setAuth(token(sub));
        return http;
      };
      const approve = (organizationId) =>
        approveOrganization(fixture, organizationId);
      if (weekly)
        return run({
          approve,
          actor,
          url,
          token,
          seed: (args) => client("Owner").mutation(internal.fixture.seed, args),
          activity: () => fixture.query(internal.fixture.activity, {}),
          beginOrder: (args) =>
            client("Buyer").mutation(
              internal.payments.checkout.beginEntryCheckout,
              args,
            ),
        });
      if (roster)
        return run({
          approve,
          actor,
          url,
          token,
          capture: (args) => fixture.mutation(internal.fixture.capture, args),
          membership: (args) =>
            fixture.mutation(internal.fixture.membership, args),
          counts: () => fixture.query(internal.fixture.counts, {}),
        });
      // The delivery rehearsal calls the operator functions in outbox.ts too.
      if (delivery) return run({ actor, url, token, approve, system: fixture });
      await run({
        approve,
        actor,
        url,
        token,
        histories,
        seed: (args) => fixture.mutation(internal.fixture.seed, args),
        remove: (args) => fixture.mutation(internal.fixture.remove, args),
        counts: () => fixture.query(internal.fixture.counts, {}),
      });
    },
    {
      captureMail: roster || delivery,
      instrument(dir) {
        copyFileSync(
          roster
            ? "scripts/pilot/roster-fixture.ts"
            : weekly
              ? "scripts/pilot/weekly-fixture.ts"
              : delivery
                ? "scripts/outbox/rehearsal-fixture.ts"
                : "scripts/pilot/fixture.ts",
          dir + "/fixture.ts",
        );
        writeFileSync(
          dir + "/auth.config.ts",
          "export default " +
            JSON.stringify({
              providers: [
                {
                  type: "customJwt",
                  issuer,
                  applicationID: "convex",
                  algorithm: "RS256",
                  jwks,
                },
              ],
            }),
        );
      },
    },
  );
}
