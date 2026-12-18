import { copyFileSync, writeFileSync } from "node:fs";
import { generateKeyPairSync, sign } from "node:crypto";
import { isolated } from "../field-size/local.mjs";
import { ConvexHttpClient } from "convex/browser";
import { internal } from "../../packages/backend/convex/_generated/api.js";

const issuer = "https://field.invalid";
const encode = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");
export async function local(run) {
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
        email: sub + "@field.invalid",
        email_verified: true,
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
    async ({ client, url }) => {
      const fixture = client("Fixture");
      const actor = (sub) => {
        const http = new ConvexHttpClient(url, { logger: false });
        if (sub) http.setAuth(token(sub));
        return http;
      };
      await run({
        actor,
        url,
        token,
        seed: (args) => fixture.mutation(internal.fixture.seed, args),
        remove: (args) => fixture.mutation(internal.fixture.remove, args),
        counts: () => fixture.query(internal.fixture.counts, {}),
      });
    },
    {
      instrument(dir) {
        copyFileSync("scripts/pilot/fixture.ts", dir + "/fixture.ts");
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
